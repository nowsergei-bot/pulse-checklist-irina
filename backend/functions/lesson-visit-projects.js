const { randomUUID } = require('crypto');
const { json } = require('./lib/http');
const { parseAllowedBody } = require('./lib/validation');
const {
  VISIT_CHECKLIST_TITLE,
  displayVisitChecklistTitle,
  normalizeSavedChecklist,
  resolvePublicLessonVisitDirectory,
  pickLatestSharedVisitChecklist,
  buildTeacherUnitMap,
  sanitizeNewTeacherIds,
  applyTeacherAliases,
  ordinaryChecklistPause,
} = require('./lib/lesson-visit-checklist');
const { buildProjectGetPayload } = require('./lib/project-get-payload');
const { resolveProjectOwner } = require('./lib/resolve-project-owner');
const {
  canViewSharedVisitChecklistAnalytics,
  canUseDirectorSummary,
  canViewVisitDynamics,
  visitReportPdfAccess,
  visitChecklistAnalyticsActor,
  canDownloadTeacherSummary,
} = require('./lib/visit-checklist-analytics-access');
const { effectiveGrants } = require('./lib/visit-checklist-department-access');
const { maybeNotifyKhoroshilovVisitChecklist } = require('./lib/khoroshilov-activity-notify');
const { applyResponseToSnapshot, rebuildProjectSnapshot } = require('./lib/visit-checklist-cloud-snapshot');
const phenomenonLib = require('./lib/lesson-visit-checklist').phenomenon;
const responseEditLib = require('./lib/lesson-visit-checklist').responseEdit;
const tutorLib = require('./lib/lesson-visit-checklist').tutor;
const {
  PHENOMENON_FORM_TOKEN,
  isPhenomenonDraft,
  isPhenomenonToken,
  ensurePhenomenonProject,
  validatePhenomenonSubmission,
} = phenomenonLib;

const PHENOMENON_CLOSED_MESSAGE = 'Раздел пока недоступен';

function emptyDraft(title) {
  return {
    v: 1,
    title: title || VISIT_CHECKLIST_TITLE,
    updatedAt: new Date().toISOString(),
    checklist: null,
    directory: { departments: [], teachers: [] },
    allowMultipleResponses: true,
    lessonAnalyticsProjectId: null,
  };
}

function requireAccess(user, viaAdminKey, sessionUser) {
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  if (!scope.ok) {
    return json(403, {
      error: 'Forbidden',
      message: 'Нужна сессия или X-Api-Key.',
    });
  }
  return null;
}

/** PostgreSQL: 42P01 — нет таблицы, 42703 — нет колонки (миграции 030 / 025). */
function schemaErrorResponse(err) {
  if (!err || !err.code) return null;
  const detail = String(err.message || '');
  if (err.code === '42P01') {
    if (/lesson_visit/i.test(detail)) {
      return json(503, {
        error: 'База данных не обновлена',
        message:
          'Нет таблиц чек-листа посещения урока. В Neon SQL Editor выполните backend/db/migrations/030_lesson_visit_projects.sql.',
      });
    }
    if (/lesson_analytics_projects/i.test(detail)) {
      return json(503, {
        error: 'База данных не обновлена',
        message:
          'Нет таблицы lesson_analytics_projects. Выполните backend/db/migrations/021_lesson_analytics_projects.sql.',
      });
    }
    return json(503, {
      error: 'База данных не обновлена',
      message: 'Отсутствует таблица в БД. Примените миграции из backend/db/migrations/, начиная с 030_lesson_visit_projects.sql.',
    });
  }
  if (err.code === '42703') {
    if (/director_share_token/i.test(detail) && /lesson_analytics/i.test(detail)) {
      return json(503, {
        error: 'База данных не обновлена',
        message:
          'В lesson_analytics_projects нет director_share_token. Выполните backend/db/migrations/025_director_share_analytics_projects.sql.',
      });
    }
    return json(503, {
      error: 'База данных не обновлена',
      message:
        'В таблице проектов не хватает колонок. Проверьте миграции 025 и 030 в backend/db/migrations/.',
    });
  }
  return null;
}

/** Экран «Сводка для директора» и список новых учителей: только по почте серверной сессии, ключ API не подходит. */
function isDirectorSummaryUser(viaAdminKey, user, sessionUser) {
  return !viaAdminKey && canUseDirectorSummary(visitChecklistAnalyticsActor(user, sessionUser));
}

function isSharedVisitViewer(user, sessionUser) {
  return canViewSharedVisitChecklistAnalytics(visitChecklistAnalyticsActor(user, sessionUser));
}

/**
 * Только чтение общего проекта (список проектов, проект, ответы): группа аналитики или запись экрана
 * «Доступ к разделам» на просмотр «Аналитики посещений» или «Сводки для директора» (ТЗ 1, 23.12.2026).
 * Действия (карточки, ИИ, пересборка, шаблоны PDF, листы тьюторов, правка) по-прежнему проверяют isSharedVisitViewer и свои списки.
 */
async function isSharedVisitReader(pool, user, viaAdminKey, sessionUser) {
  if (isSharedVisitViewer(user, sessionUser)) return true;
  if (viaAdminKey) return false;
  const { sectionViewGranted } = require('./lib/visit-report-delivery');
  const actor = visitChecklistAnalyticsActor(user, sessionUser);
  return (await sectionViewGranted(pool, actor, viaAdminKey, 'analytics')) || sectionViewGranted(pool, actor, viaAdminKey, 'director');
}

async function assertScope(pool, projectId, scope, opts) {
  const r = await pool.query(`SELECT id, user_id FROM lesson_visit_projects WHERE id = $1`, [projectId]);
  if (!r.rows.length) return { ok: false, code: 404 };
  const row = r.rows[0];
  if (scope.apiKey === true) {
    if (row.user_id == null) return { ok: true, row };
    return { ok: false, code: 404 };
  }
  if (row.user_id != null && Number(row.user_id) === Number(scope.userId)) return { ok: true, row };
  if (opts?.readShared && row.user_id == null) return { ok: true, row };
  return { ok: false, code: 404 };
}

async function loadProjectByFormToken(pool, tokenRaw) {
  const token = String(tokenRaw || '').trim();
  if (!token || token.length > 80) return null;
  const r = await pool.query(
    `SELECT id, title, state_json, updated_at, form_token, director_share_token
     FROM lesson_visit_projects
     WHERE form_token = $1
     LIMIT 1`,
    [token],
  );
  if (!r.rows.length) return null;
  const row = r.rows[0];
  if (String(row.form_token || '') !== token) return null;
  return row;
}

async function loadProjectByDirectorToken(pool, tokenRaw) {
  const token = String(tokenRaw || '').trim();
  if (!token || token.length > 80) return null;
  const r = await pool.query(
    `SELECT id, title, state_json, updated_at, form_token, director_share_token
     FROM lesson_visit_projects
     WHERE director_share_token = $1
     LIMIT 1`,
    [token],
  );
  if (!r.rows.length) return null;
  const row = r.rows[0];
  if (String(row.director_share_token || '') !== token) return null;
  return row;
}

function normalizeDraft(row) {
  const state = row.state_json && typeof row.state_json === 'object' ? row.state_json : {};
  const base = state.draft && typeof state.draft === 'object' ? state.draft : emptyDraft(row.title);
  const merged = {
    ...emptyDraft(row.title),
    ...base,
    title: displayVisitChecklistTitle(base.title || row.title),
    allowMultipleResponses: base.allowMultipleResponses !== false,
    directory: resolvePublicLessonVisitDirectory(
      base.directory && typeof base.directory === 'object'
        ? {
            departments: Array.isArray(base.directory.departments) ? base.directory.departments : [],
            teachers: Array.isArray(base.directory.teachers) ? base.directory.teachers : [],
          }
        : { departments: [], teachers: [] },
    ),
  };
  // Форма феноменального урока описана во frontend и не приводится к форме основного чек-листа.
  if (merged.checklist && !isPhenomenonDraft(base) && !tutorLib.isTutorDraft(base)) {
    merged.checklist = normalizeSavedChecklist(merged.checklist);
  }
  return merged;
}

async function countResponses(pool, projectId) {
  const r = await pool.query(`SELECT COUNT(*)::int AS c FROM lesson_visit_responses WHERE project_id = $1`, [projectId]);
  return r.rows[0]?.c ?? 0;
}

async function listResponseRows(pool, projectId, limit = 5000, opts = {}) {
  const r = await pool.query(
    `SELECT id, answers_json, created_at
     FROM lesson_visit_responses
     WHERE project_id = $1
     ORDER BY created_at ASC
     LIMIT $2`,
    [projectId, limit],
  );
  // opts.nonStaff: 'exclude' убирает уроки не сотрудников, 'mark' оставляет с пометкой non_staff (только троим).
  const out = [];
  for (const row of r.rows) {
    const aj = row.answers_json && typeof row.answers_json === 'object' ? row.answers_json : {};
    const rawGeneral = aj.general && typeof aj.general === 'object' ? aj.general : {};
    const nonStaff = opts.nonStaff ? require('./lib/lesson-visit-checklist').isNonStaffGeneral(rawGeneral) : false;
    if (nonStaff && opts.nonStaff !== 'mark') continue;
    out.push({
      id: row.id,
      created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      general: applyTeacherAliases(aj.general && typeof aj.general === 'object' ? aj.general : {}),
      answers: aj.answers && typeof aj.answers === 'object' ? aj.answers : {},
      // Пометка «изменено»; история и исходная версия только тому, кто может править.
      ...responseEditLib.responseEditView(aj, opts.withHistory === true),
      ...(nonStaff ? { non_staff: true } : {}),
    });
  }
  return out;
}

/** Может ли этот запрос править отправленные чек-листы (ключ API не может). */
function canEditResponsesFor(user, viaAdminKey, sessionUser) {
  return !viaAdminKey && responseEditLib.canEditResponses(visitChecklistAnalyticsActor(user, sessionUser));
}

/**
 * Читает общий проект только по записи экрана «Доступ к разделам» (не список в коде, не ключ API).
 * Таким не отдаём ссылки директора: по публичной ссылке данные открываются без входа и не закрываются
 * кнопкой «Убрать доступ» (ТЗ 25.12.2026).
 */
function readsOnlyByScreen(user, viaAdminKey, sessionUser, reader) {
  return Boolean(reader) && !viaAdminKey && !isSharedVisitViewer(user, sessionUser);
}
const withoutDirectorTokens = (project) => {
  const { director_share_token: _d, la_director_token: _l, ...rest } = project;
  return rest;
};
const draftWithoutDirectorToken = (draft) => {
  const { lessonAnalyticsDirectorToken: _t, ...rest } = draft || {};
  return rest;
};

async function handleListLessonVisitProjects(pool, user, viaAdminKey, sessionUser) {
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const sharedViewer = await isSharedVisitReader(pool, user, viaAdminKey, sessionUser);
    const r =
      scope.apiKey === true
        ? await pool.query(
            `SELECT p.id, p.title, p.created_at, p.updated_at, p.form_token, p.director_share_token,
                    COALESCE((SELECT COUNT(*)::int FROM lesson_visit_responses r WHERE r.project_id = p.id), 0) AS response_count,
                    COALESCE(p.state_json->'draft'->>'lessonAnalyticsDirectorToken', '') AS la_director_token
             FROM lesson_visit_projects p
             WHERE p.user_id IS NULL
               AND p.form_token <> '${PHENOMENON_FORM_TOKEN}'
             ORDER BY p.updated_at DESC
             LIMIT 100`,
          )
        : sharedViewer
          ? await pool.query(
              `SELECT p.id, p.user_id, p.title, p.created_at, p.updated_at, p.form_token, p.director_share_token,
                      COALESCE((SELECT COUNT(*)::int FROM lesson_visit_responses r WHERE r.project_id = p.id), 0) AS response_count,
                      COALESCE(p.state_json->'draft'->>'lessonAnalyticsDirectorToken', '') AS la_director_token
               FROM lesson_visit_projects p
               WHERE (p.user_id = $1 OR p.user_id IS NULL)
                 AND p.form_token <> '${PHENOMENON_FORM_TOKEN}'
               ORDER BY p.updated_at DESC
               LIMIT 100`,
              [scope.userId],
            )
          : await pool.query(
            `SELECT p.id, p.title, p.created_at, p.updated_at, p.form_token, p.director_share_token,
                    COALESCE((SELECT COUNT(*)::int FROM lesson_visit_responses r WHERE r.project_id = p.id), 0) AS response_count,
                    COALESCE(p.state_json->'draft'->>'lessonAnalyticsDirectorToken', '') AS la_director_token
             FROM lesson_visit_projects p
             WHERE p.user_id = $1
             ORDER BY p.updated_at DESC
             LIMIT 100`,
            [scope.userId],
          );
    const screenOnly = readsOnlyByScreen(user, viaAdminKey, sessionUser, sharedViewer);
    return json(200, {
      projects: r.rows.map(({ user_id: ownerId, ...p }) => {
        const shown = { ...p, title: displayVisitChecklistTitle(p.title) };
        // Общий проект по записи экрана: без ссылок директора (свой личный проект как раньше).
        return screenOnly && ownerId == null ? withoutDirectorTokens(shown) : shown;
      }),
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePostLessonVisitProject(pool, user, viaAdminKey, sessionUser, event) {
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  const body = parseAllowedBody(event, ['title', 'draft']);
  const draftFromBody = body.draft && typeof body.draft === 'object' ? body.draft : null;
  const title = displayVisitChecklistTitle(
    String(body.title || (draftFromBody && draftFromBody.title) || VISIT_CHECKLIST_TITLE),
  ).slice(0, 500);
  const directorSummary = isDirectorSummaryUser(viaAdminKey, user, sessionUser);
  const draft = draftFromBody
    ? {
        ...emptyDraft(title),
        ...draftFromBody,
        v: 1,
        title: displayVisitChecklistTitle(String(draftFromBody.title || title)).slice(0, 500),
        updatedAt: new Date().toISOString(),
        checklist: draftFromBody.checklist
          ? normalizeSavedChecklist(draftFromBody.checklist)
          : draftFromBody.checklist,
      }
    : emptyDraft(title);
  if (!directorSummary) delete draft.newTeacherIds;

  const uidParam = scope.apiKey === true ? null : scope.userId;
  const formToken = randomUUID().replace(/-/g, '');
  const shareToken = randomUUID().replace(/-/g, '');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO lesson_visit_projects (user_id, title, state_json, form_token, director_share_token)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       RETURNING id, title, created_at, updated_at, form_token, director_share_token`,
      [uidParam, title, JSON.stringify({ draft }), formToken, shareToken],
    );
    const project = ins.rows[0];

    const laIns = await client.query(
      `INSERT INTO lesson_analytics_projects (user_id, title, state_json, director_share_token)
       VALUES ($1, $2, $3::jsonb, $4)
       RETURNING id, director_share_token`,
      [
        uidParam,
        title,
        JSON.stringify({
          draft: {
            title,
            updatedAt: new Date().toISOString(),
            excelSession: null,
            teacherBlocks: [],
          },
        }),
        randomUUID().replace(/-/g, ''),
      ],
    );
    const laId = laIns.rows[0].id;
    const laDirectorToken = laIns.rows[0].director_share_token;
    draft.lessonAnalyticsProjectId = laId;
    draft.lessonAnalyticsDirectorToken = laDirectorToken;
    await client.query(`UPDATE lesson_visit_projects SET state_json = $2::jsonb WHERE id = $1`, [
      project.id,
      JSON.stringify({ draft }),
    ]);
    await client.query('COMMIT');
    return json(201, { project: { ...project, response_count: 0 }, draft });
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* transaction may not have started */
    }
    const mapped = schemaErrorResponse(e);
    if (mapped) return mapped;
    throw e;
  } finally {
    client.release();
  }
}

const STAFF_UNITS_TIMEOUT_MS = 3000;

/** Один запрос к справочнику; на стороне БД ограничен по времени, чтобы не занимать соединение. */
async function readStaffRows(pool) {
  const sql = `SELECT full_name, department FROM job_description_staff WHERE COALESCE(archived, FALSE) = FALSE`;
  if (typeof pool.connect !== 'function') return (await pool.query(sql)).rows;
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${STAFF_UNITS_TIMEOUT_MS}`);
    const r = await client.query(sql);
    await client.query('COMMIT');
    return r.rows;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* соединение уже недоступно */
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Подразделения из справочника сотрудников (только чтение, без архивных, один запрос).
 * Только для аналитики. Сбой или задержка дольше 3 с не ломают ответ проекта: подразделений просто нет.
 */
async function loadTeacherUnits(pool, draft) {
  const teachers = draft && draft.directory && Array.isArray(draft.directory.teachers) ? draft.directory.teachers : [];
  if (!teachers.length) return {};
  let timer;
  try {
    const work = readStaffRows(pool);
    work.catch(() => {});
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), STAFF_UNITS_TIMEOUT_MS + 500);
    });
    return buildTeacherUnitMap(await Promise.race([work, limit]), teachers);
  } catch (err) {
    console.error('[lesson-visit-projects] teacher units unavailable', (err && err.code) || 'error');
    return {};
  } finally {
    clearTimeout(timer);
  }
}

/** Кнопки PDF «Отчёт по уроку» и «Сводка по педагогу»: решает сервер по сессии (ТЗ 10.12.2026). */
async function reportPdfAccessFor(pool, user, viaAdminKey, sessionUser, pid, stateJson) {
  const actor = visitChecklistAnalyticsActor(user, sessionUser);
  if (viaAdminKey || !actor) return { allowed: false, departments: [] };
  // Пока (решение Иры 10.12.2026) кнопки PDF видят только те же сотрудники, что и «Динамику»: тот же список и проверка.
  if (!canViewVisitDynamics(actor, viaAdminKey)) return { allowed: false, departments: [] };
  let grants = [];
  if (actor.id != null) {
    try {
      grants = await effectiveGrants(pool, actor.id, 'export', pid, stateJson?.pulse_v3 || {});
    } catch (err) {
      // Нет таблицы назначений или ошибка запроса: руководителю кафедры отчёты не открываем.
      console.error('[lesson-visit-projects] report grants unavailable', (err && err.code) || 'error');
    }
  }
  return visitReportPdfAccess(actor, viaAdminKey, grants);
}

async function handleGetLessonVisitProject(pool, user, viaAdminKey, sessionUser, projectId) {
  const pid = Number(projectId);
  if (!Number.isFinite(pid)) return json(400, { error: 'Invalid id' });
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const reader = await isSharedVisitReader(pool, user, viaAdminKey, sessionUser);
    const check = await assertScope(pool, pid, scope, { readShared: reader });
    if (!check.ok) return json(check.code, { error: 'Not found' });

    const r = await pool.query(
      `SELECT id, title, state_json, created_at, updated_at, form_token, director_share_token
       FROM lesson_visit_projects WHERE id = $1`,
      [pid],
    );
    const row = r.rows[0];
    const draft = normalizeDraft(row);
    const response_count = await countResponses(pool, pid);
    const presented = { ...row, title: draft.title };
    // Подразделения отдаём только аналитике (сессия с правом на сводку или ключ API), не владельцу личного проекта.
    const staff_units =
      viaAdminKey || reader ? await loadTeacherUnits(pool, draft) : {};
    // Признак считает сервер по сессии; список новых учителей получает только тот, кому открыт экран директора.
    // Экран директора: список в коде или запись «просмотр» экрана «Доступ к разделам» (сохранять список она не даёт).
    const directorSummary =
      isDirectorSummaryUser(viaAdminKey, user, sessionUser) ||
      (await require('./lib/visit-report-delivery').sectionViewGranted(pool, visitChecklistAnalyticsActor(user, sessionUser), viaAdminKey, 'director'));
    const { newTeacherIds: _hidden, ...draftWithoutList } = draft;
    const listedDraft = directorSummary ? draft : draftWithoutList;
    // Общий проект по записи экрана: ни ссылки директора, ни ссылки аналитики уроков (ТЗ 25.12.2026).
    const screenOnly = readsOnlyByScreen(user, viaAdminKey, sessionUser, reader) && check.row.user_id == null;
    const visibleDraft = screenOnly ? draftWithoutDirectorToken(listedDraft) : listedDraft;
    const payload = buildProjectGetPayload(screenOnly ? withoutDirectorTokens(presented) : presented, visibleDraft);
    return json(200, {
      ...payload,
      project: { ...payload.project, form_token: row.form_token, response_count },
      staff_units,
      directorSummary,
      // Кнопка «Редактировать» у чек-листов: решает сервер по сессии.
      canEditResponses: canEditResponsesFor(user, viaAdminKey, sessionUser),
      // Раздел «Динамика» и его лист в выгрузке: решает сервер по сессии, ключ API не открывает.
      canViewDynamics: canViewVisitDynamics(visitChecklistAnalyticsActor(user, sessionUser), viaAdminKey),
      // PDF «Отчёт по уроку» и «Сводка по педагогу»: кому и по каким кафедрам (null = все).
      reportPdf: {
        ...(await reportPdfAccessFor(pool, user, viaAdminKey, sessionUser, pid, row.state_json)),
        // «Сводка по педагогу · PDF»: только трое из списка «Динамики» (ТЗ 15.12.2026).
        teacherSummary: canDownloadTeacherSummary(visitChecklistAnalyticsActor(user, sessionUser), viaAdminKey),
      },
      // Собственный номер учётной записи человека: нужен, чтобы при закрытом экране его можно было назвать администратору.
      viewerId: viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser)?.id ?? null,
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

/**
 * Узкий режим PUT: `{ patch: { newTeacherIds: [...] } }` меняет только draft.newTeacherIds.
 * Допуск: только тот, кому открыт экран директора (по почте серверной сессии), и только к своему
 * или общему проекту (как чтение). Ключ API, владелец без этого права и аналитики получают 403.
 * Другие поля, название, updated_at и остальной черновик не затрагиваются.
 */
async function patchNewTeacherIds(pool, user, viaAdminKey, sessionUser, scope, pid, body) {
  const patch = body.patch;
  const keys = patch && typeof patch === 'object' && !Array.isArray(patch) ? Object.keys(patch) : [];
  if (body.draft !== undefined || body.title !== undefined || keys.length !== 1 || keys[0] !== 'newTeacherIds') {
    return json(400, { error: 'Bad request', message: 'Разрешено менять только newTeacherIds.' });
  }
  if (!isDirectorSummaryUser(viaAdminKey, user, sessionUser)) {
    return json(403, { error: 'Forbidden', message: 'Список новых учителей может менять только директор.' });
  }
  const check = await assertScope(pool, pid, scope, { readShared: isSharedVisitViewer(user, sessionUser) });
  if (!check.ok) return json(check.code, { error: 'Not found' });
  const r = await pool.query(`SELECT id, title, state_json FROM lesson_visit_projects WHERE id = $1`, [pid]);
  if (!r.rows.length) return json(404, { error: 'Not found' });
  const ids = sanitizeNewTeacherIds(patch.newTeacherIds, normalizeDraft(r.rows[0]).directory.teachers);
  if (!ids) return json(400, { error: 'Bad request', message: 'newTeacherIds: нужен список ID учителей.' });
  await pool.query(
    `UPDATE lesson_visit_projects
     SET state_json = jsonb_set(state_json, '{draft}', COALESCE(state_json->'draft', '{}'::jsonb) || jsonb_build_object('newTeacherIds', $2::jsonb), true)
     WHERE id = $1`,
    [pid, JSON.stringify(ids)],
  );
  return json(200, { ok: true, newTeacherIds: ids });
}

/**
 * Узкий режим PUT для проекта феноменального урока: `{ patch: { phenomenonTeachers: [{ id?, name }] } }`
 * меняет только draft.extraTeachers (педагоги «Другие сотрудники» только для феноменальной формы).
 * Допуск: тот, кому открыта аналитика феноменальных уроков; ключ API и остальные получают 404.
 */
async function patchPhenomenonTeachers(pool, user, viaAdminKey, sessionUser, pid, body) {
  const patch = body.patch;
  if (body.draft !== undefined || body.title !== undefined || Object.keys(patch).length !== 1) {
    return json(400, { error: 'Bad request', message: 'Разрешено менять только phenomenonTeachers.' });
  }
  const actor = viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser);
  if (!phenomenonLib.canViewPhenomenonAnalytics(actor)) return json(404, { error: 'Not found' });
  const r = await pool.query(`SELECT id, form_token FROM lesson_visit_projects WHERE id = $1`, [pid]);
  if (!r.rows.length || !isPhenomenonToken(r.rows[0].form_token)) return json(404, { error: 'Not found' });
  const list = phenomenonLib.sanitizePhenomenonExtraTeachers(patch.phenomenonTeachers);
  if (!list) return json(400, { error: 'Bad request', message: 'phenomenonTeachers: нужен список педагогов.' });
  await pool.query(
    `UPDATE lesson_visit_projects
     SET state_json = jsonb_set(COALESCE(state_json, '{}'::jsonb), '{draft}', COALESCE(state_json->'draft', '{}'::jsonb) || jsonb_build_object('extraTeachers', $2::jsonb), true)
     WHERE id = $1`,
    [pid, JSON.stringify(list)],
  );
  return json(200, { ok: true, phenomenonTeachers: list });
}

/**
 * Узкий режим PUT: `{ patch: { editResponse: { response_id, answers, reason, expected_count } } }`
 * правит ответы одного отправленного чек-листа (основного или феноменального).
 * Допуск только по ключу записи (responseEditLib); ключ API и полный доступ администратора получают 403.
 * Общие поля (дата, класс, учитель, наблюдатель, версия) не меняются; исходная версия хранится в answers_json.original.
 */
async function patchEditResponse(pool, user, viaAdminKey, sessionUser, pid, body) {
  const patch = body.patch;
  if (body.draft !== undefined || body.title !== undefined || Object.keys(patch).length !== 1) {
    return json(400, { error: 'Bad request', message: 'Разрешено менять только ответы одного чек-листа.' });
  }
  const actor = viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser);
  const editorKey = responseEditLib.responseEditorKey(actor);
  if (!editorKey) return json(403, { error: 'Forbidden', message: responseEditLib.RESPONSE_EDIT_FORBIDDEN_MESSAGE });
  const edit = patch.editResponse && typeof patch.editResponse === 'object' ? patch.editResponse : {};
  const rid = Number(edit.response_id);
  if (!Number.isInteger(rid) || rid <= 0) return json(400, { error: 'Bad request', message: 'Не указан чек-лист.' });
  const pr = await pool.query(
    `SELECT id, user_id, title, state_json, form_token FROM lesson_visit_projects WHERE id = $1`,
    [pid],
  );
  // Правятся только общие проекты (основной чек-лист и феноменальный урок).
  if (!pr.rows.length || pr.rows[0].user_id != null) return json(404, { error: 'Not found' });
  const project = pr.rows[0];
  // Чек-листы тьютора не правятся.
  if (tutorLib.isTutorToken(project.form_token)) return json(404, { error: 'Not found' });
  const phenomenon = isPhenomenonToken(project.form_token);
  const rr = await pool.query(
    `SELECT id, answers_json, created_at FROM lesson_visit_responses WHERE id = $1 AND project_id = $2`,
    [rid, pid],
  );
  if (!rr.rows.length) return json(404, { error: 'Not found' });
  const before = rr.rows[0].answers_json && typeof rr.rows[0].answers_json === 'object' ? rr.rows[0].answers_json : {};
  const result = responseEditLib.applyResponseEdit(before, edit, {
    checklist: phenomenon ? null : normalizeDraft(project).checklist,
    phenomenon,
    editorKey,
  });
  if (!result.ok) {
    return json(result.status, { error: result.status === 409 ? 'Conflict' : 'Validation', message: result.message, fields: result.fields });
  }
  const expected = Number(before.edit && before.edit.count) || 0;
  const u = await pool.query(
    `UPDATE lesson_visit_responses SET answers_json = $3::jsonb
     WHERE id = $1 AND project_id = $2 AND COALESCE((answers_json->'edit'->>'count')::int, 0) = $4
     RETURNING id, answers_json, created_at`,
    [rid, pid, JSON.stringify(result.answersJson), expected],
  );
  if (!u.rows.length) {
    return json(409, { error: 'Conflict', message: 'Чек-лист уже изменили. Обновите страницу и повторите правку.' });
  }
  // Снимок аналитики пересобирается так же, как после удаления ответа (феноменальный урок его не использует).
  if (!phenomenon) {
    void rebuildProjectSnapshot(pool, pid, { pruneMissing: true }).catch((err) => {
      console.warn('visit checklist snapshot rebuild failed', err instanceof Error ? err.message : err);
    });
  }
  const row = u.rows[0];
  const aj = row.answers_json && typeof row.answers_json === 'object' ? row.answers_json : result.answersJson;
  return json(200, {
    ok: true,
    response: {
      id: row.id,
      created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      general: applyTeacherAliases(aj.general && typeof aj.general === 'object' ? aj.general : {}),
      answers: aj.answers && typeof aj.answers === 'object' ? aj.answers : {},
      ...responseEditLib.responseEditView(aj, true),
    },
    changes: result.changes,
  });
}

/** Возвращает в записываемый черновик уже сохранённый newTeacherIds (если он там есть). */
const KEEP_STORED_NEW_TEACHER_IDS = ` || CASE WHEN jsonb_typeof(state_json->'draft'->'newTeacherIds') = 'array'
         THEN jsonb_build_object('newTeacherIds', state_json->'draft'->'newTeacherIds') ELSE '{}'::jsonb END`;

async function handlePutLessonVisitProject(pool, user, viaAdminKey, sessionUser, projectId, event) {
  const pid = Number(projectId);
  if (!Number.isFinite(pid)) return json(400, { error: 'Invalid id' });
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const body = parseAllowedBody(event, ['title', 'draft', 'patch']);
    if (body.patch && typeof body.patch === 'object' && 'editResponse' in body.patch) {
      return await patchEditResponse(pool, user, viaAdminKey, sessionUser, pid, body);
    }
    if (body.patch && typeof body.patch === 'object' && 'phenomenonTeachers' in body.patch) {
      return await patchPhenomenonTeachers(pool, user, viaAdminKey, sessionUser, pid, body);
    }
    if (body.patch !== undefined) {
      return await patchNewTeacherIds(pool, user, viaAdminKey, sessionUser, scope, pid, body);
    }
    const check = await assertScope(pool, pid, scope);
    if (!check.ok) return json(check.code, { error: 'Not found' });

    const draft = body.draft && typeof body.draft === 'object' ? body.draft : null;
    if (!draft) return json(400, { error: 'draft required' });

    const title = displayVisitChecklistTitle(
      body.title != null ? String(body.title).trim() : String(draft.title || ''),
    ).slice(0, 500);

    // Сохранённый список новых учителей меняет только директор; при обычной записи он остаётся как был.
    const keepStoredList = !isDirectorSummaryUser(viaAdminKey, user, sessionUser);
    const { newTeacherIds: _incoming, ...draftWithoutList } = draft;
    const nextDraft = {
      ...(keepStoredList ? draftWithoutList : draft),
      v: 1,
      title: displayVisitChecklistTitle(String(draft.title || title)).slice(0, 500),
      updatedAt: new Date().toISOString(),
      checklist: draft.checklist ? normalizeSavedChecklist(draft.checklist) : draft.checklist,
    };

    const updScope = scope.apiKey === true ? 'AND user_id IS NULL' : 'AND user_id = $4';
    const params =
      scope.apiKey === true
        ? [pid, title, JSON.stringify({ draft: nextDraft })]
        : [pid, title, JSON.stringify({ draft: nextDraft }), scope.userId];

    const u = await pool.query(
      `UPDATE lesson_visit_projects
       SET title = $2, state_json = jsonb_set(state_json, '{draft}', (($3::jsonb)->'draft'${keepStoredList ? KEEP_STORED_NEW_TEACHER_IDS : ''}), true), updated_at = NOW()
       WHERE id = $1 ${updScope}
       RETURNING id, form_token, director_share_token`,
      params,
    );
    if (!u.rows.length) return json(404, { error: 'Not found' });

    const response_count = await countResponses(pool, pid);
    return json(200, {
      project: {
        id: pid,
        title,
        updated_at: new Date().toISOString(),
        form_token: u.rows[0].form_token,
        director_share_token: u.rows[0].director_share_token,
        response_count,
      },
      draft: nextDraft,
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleDeleteLessonVisitProject(pool, user, viaAdminKey, sessionUser, projectId) {
  const pid = Number(projectId);
  if (!Number.isFinite(pid)) return json(400, { error: 'Invalid id' });
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const check = await assertScope(pool, pid, scope);
    if (!check.ok) return json(check.code, { error: 'Not found' });

    const delScope = scope.apiKey === true ? 'AND user_id IS NULL' : 'AND user_id = $2';
    const delParams = scope.apiKey === true ? [pid] : [pid, scope.userId];
    const d = await pool.query(
      `DELETE FROM lesson_visit_projects WHERE id = $1 ${delScope} RETURNING id`,
      delParams,
    );
    if (!d.rows.length) return json(404, { error: 'Not found' });
    return json(200, { ok: true });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleGetPublicLatestLessonVisitForm(pool) {
  try {
    const r = await pool.query(
      `SELECT id, title, created_at, form_token, state_json
       FROM lesson_visit_projects
       WHERE user_id IS NULL
         AND COALESCE(form_token, '') <> ''
       ORDER BY created_at DESC NULLS LAST, id DESC
       LIMIT 80`,
    );
    const picked = pickLatestSharedVisitChecklist(r.rows);
    if (!picked) return json(404, { error: 'Not found' });
    const draft = normalizeDraft(picked);
    return json(200, {
      form_token: picked.form_token,
      title: displayVisitChecklistTitle(draft.title || picked.title),
      id: picked.id,
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

/** Режимы форм для страницы («всем» / «только выбранным»); сессия здесь не нужна, решение о себе страница спрашивает отдельно. */
async function publicFormModes(pool, ids) {
  const { formAccessFor } = require('./lib/visit-report-delivery');
  const out = {};
  for (const id of ids) out[id] = (await formAccessFor(pool, null, id)).mode;
  return out;
}

async function handleGetPublicLessonVisitForm(pool, tokenRaw) {
  try {
    if (tutorLib.isTutorToken(tokenRaw)) {
      const tp = await tutorLib.ensureTutorProject(pool);
      const form = tutorLib.tutorChecklist();
      if (!tp || !form) return json(404, { error: 'Not found' });
      return json(200, {
        project: { id: tp.id, title: tutorLib.TUTOR_TITLE, updated_at: tp.updated_at },
        // Форма тьютора всегда из seed; справочник педагогов форма берёт из своего seed, как основная.
        checklist: form,
        directory: { departments: [], teachers: [] },
        allow_multiple_responses: true,
        access_modes: await publicFormModes(pool, ['tutor']),
      });
    }
    if (isPhenomenonToken(tokenRaw)) {
      const ph = await ensurePhenomenonProject(pool);
      if (!ph) return json(404, { error: 'Not found' });
      const phDraft = normalizeDraft(ph);
      return json(200, {
        project: { id: ph.id, title: phDraft.title, updated_at: ph.updated_at },
        checklist: phDraft.checklist,
        // Только «Другие сотрудники» из базы; основной справочник форма берёт из основного проекта.
        directory: phenomenonLib.phenomenonExtraDirectory(phDraft),
        allow_multiple_responses: true,
        access_modes: await publicFormModes(pool, ['phenomenon']),
      });
    }
    const row = await loadProjectByFormToken(pool, tokenRaw);
    if (!row) return json(404, { error: 'Not found' });
    const draft = normalizeDraft(row);
    if (!draft.checklist) return json(500, { error: 'Checklist not configured' });
    const photos =
      draft.media && Array.isArray(draft.media.photos)
        ? draft.media.photos.filter((p) => p && typeof p.src === 'string' && p.src.trim())
        : [];
    return json(200, {
      project: { id: row.id, title: draft.title, updated_at: row.updated_at },
      checklist: draft.checklist,
      directory: draft.directory,
      media: photos.length ? { photos } : undefined,
      allow_multiple_responses: draft.allowMultipleResponses !== false,
      access_modes: await publicFormModes(pool, ['onsite', 'online']),
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

/**
 * Режим формы «только выбранным» (экран «Доступ к разделам», ТЗ 1): и из кабинета, и по публичной ссылке
 * сервер проверяет сессию отправителя. Режим «всем» (по умолчанию) ничего не меняет.
 * Ответ 403 или null, если отправить можно. Уже собранные листы не меняются.
 */
async function formClosedFor(pool, event, formId) {
  const delivery = require('./lib/visit-report-delivery');
  const first = await delivery.formAccessFor(pool, null, formId);
  if (first.mode === 'all') return null;
  const actor = await phenomenonLib.resolvePhenomenonActor(pool, event);
  // Без входа в Пульс при «только выбранным»: просим войти (отправка с формы идёт с сессией).
  if (!actor) return json(403, { error: 'Forbidden', message: delivery.FORM_LOGIN_MESSAGE, needs_login: true });
  const decision = await delivery.formAccessFor(pool, actor, formId);
  return decision.allowed ? null : json(403, { error: 'Forbidden', message: delivery.FORM_CLOSED_MESSAGE });
}

/** Ответ тьютора: только сохранение, в аналитику посещений и итоги учителей не попадает. */
async function postTutorResponse(pool, event) {
  const closed = await formClosedFor(pool, event, 'tutor');
  if (closed) return closed;
  const row = await tutorLib.ensureTutorProject(pool);
  if (!row) return json(404, { error: 'Not found' });
  const body = parseAllowedBody(event, ['general', 'answers']);
  const checked = tutorLib.validateTutorSubmission(body.general, body.answers);
  if (!checked.ok) return json(400, { error: 'Validation', message: checked.message, missing: checked.missing });
  const ins = await pool.query(
    `INSERT INTO lesson_visit_responses (project_id, answers_json)
     VALUES ($1, $2::jsonb)
     RETURNING id, created_at`,
    [row.id, JSON.stringify({ general: checked.general, answers: checked.answers })],
  );
  await pool.query(`UPDATE lesson_visit_projects SET updated_at = NOW() WHERE id = $1`, [row.id]);
  return json(201, { ok: true, response: { id: ins.rows[0].id, created_at: ins.rows[0].created_at } });
}

/** Ответ феноменального урока: только сохранение, без связи с аналитикой основного чек-листа. */
async function postPhenomenonResponse(pool, event) {
  if (!phenomenonLib.phenomenonAccess.openForAll) {
    const actor = await phenomenonLib.resolvePhenomenonActor(pool, event);
    if (!phenomenonLib.canUsePhenomenon(actor)) {
      return json(403, { error: 'Forbidden', message: PHENOMENON_CLOSED_MESSAGE });
    }
  }
  const closed = await formClosedFor(pool, event, 'phenomenon');
  if (closed) return closed;
  const row = await ensurePhenomenonProject(pool);
  if (!row) return json(404, { error: 'Not found' });
  const body = parseAllowedBody(event, ['general', 'answers']);
  const checked = validatePhenomenonSubmission(body.general, body.answers);
  if (!checked.ok) return json(400, { error: 'Validation', message: checked.message, missing: checked.missing });
  const ins = await pool.query(
    `INSERT INTO lesson_visit_responses (project_id, answers_json)
     VALUES ($1, $2::jsonb)
     RETURNING id, created_at`,
    [row.id, JSON.stringify({ general: checked.general, answers: checked.answers })],
  );
  await pool.query(`UPDATE lesson_visit_projects SET updated_at = NOW() WHERE id = $1`, [row.id]);
  return json(201, { ok: true, response: { id: ins.rows[0].id, created_at: ins.rows[0].created_at } });
}

async function handlePostPublicLessonVisitResponse(pool, tokenRaw, event) {
  try {
    if (isPhenomenonToken(tokenRaw)) return await postPhenomenonResponse(pool, event);
    if (tutorLib.isTutorToken(tokenRaw)) return await postTutorResponse(pool, event);
    const row = await loadProjectByFormToken(pool, tokenRaw);
    if (!row) return json(404, { error: 'Not found' });

    const pause = ordinaryChecklistPause();
    if (pause) return json(409, pause);

    const body = parseAllowedBody(event, ['general', 'answers']);
    const general = body.general && typeof body.general === 'object' ? body.general : {};
    const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
    // «Только выбранным» с экрана «Доступ к разделам»: очный или онлайн-чек-лист по формату урока (ТЗ 1).
    const closed = await formClosedFor(pool, event, require('./lib/visit-report-delivery').formIdForGeneral(general));
    if (closed) return closed;

    const ins = await pool.query(
      `INSERT INTO lesson_visit_responses (project_id, answers_json)
       VALUES ($1, $2::jsonb)
       RETURNING id, created_at`,
      [row.id, JSON.stringify({ general, answers })],
    );

    await pool.query(`UPDATE lesson_visit_projects SET updated_at = NOW() WHERE id = $1`, [row.id]);

    const draft = normalizeDraft(row);
    let pulseV3;
    try {
      pulseV3 = await require('./lib/pulse-v3-integration').captureResponse(pool, row.id, draft.checklist, { ...ins.rows[0], answers_json: { general, answers } });
    } catch (err) {
      pulseV3 = { status: err.code === '42P01' ? 'migration_required' : 'mapping_error' };
      console.warn('pulse v3 source capture failed', err instanceof Error ? err.message : err);
    }
    try {
      await applyResponseToSnapshot(pool, row.id, ins.rows[0], row);
    } catch (err) {
      console.warn('visit checklist snapshot failed', err instanceof Error ? err.message : err);
    }
    void maybeNotifyKhoroshilovVisitChecklist(pool, {
      general,
      directory: draft.directory,
      responseId: ins.rows[0].id,
    });
    // Руководителям кафедры: уведомление в Пульсе о новом отчёте по уроку (без почты, один раз на урок).
    void require('./lib/visit-report-delivery').notifyLessonReportLeaders(pool, row, general, draft.directory);

    return json(201, {
      ok: true,
      response: {
        id: ins.rows[0].id,
        created_at: ins.rows[0].created_at,
        pulse_v3: pulseV3,
      },
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleDeleteLessonVisitResponse(pool, user, viaAdminKey, sessionUser, projectId, responseId) {
  const pid = Number(projectId);
  const rid = Number(responseId);
  if (!Number.isFinite(pid) || !Number.isFinite(rid)) return json(400, { error: 'Invalid id' });
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const check = await assertScope(pool, pid, scope);
    if (!check.ok) return json(check.code, { error: 'Not found' });

    let r;
    try {
      r = await require('./lib/pulse-v3-store').deleteResponse(pool, pid, rid);
    } catch (err) {
      if (err.code !== '42P01') throw err;
      r = await pool.query('DELETE FROM lesson_visit_responses WHERE id=$1 AND project_id=$2 RETURNING id', [rid, pid]);
    }
    if (!r.rows.length) return json(404, { error: 'Not found' });
    void rebuildProjectSnapshot(pool, pid, { pruneMissing: true }).catch((err) => {
      console.warn('visit checklist snapshot rebuild failed', err instanceof Error ? err.message : err);
    });
    return json(200, { ok: true, id: r.rows[0].id });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleListLessonVisitResponses(pool, user, viaAdminKey, sessionUser, projectId) {
  const pid = Number(projectId);
  if (!Number.isFinite(pid)) return json(400, { error: 'Invalid id' });
  const denied = requireAccess(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  try {
    const tok = await pool.query('SELECT form_token FROM lesson_visit_projects WHERE id = $1', [pid]);
    // Листы тьюторов по записи экрана «Доступ к разделам» открывают только проект тьютора, не основной чек-лист.
    const tutorSheetsByScreen =
      tutorLib.isTutorToken(tok.rows[0] && tok.rows[0].form_token) &&
      (await require('./lib/visit-report-delivery').sectionViewGranted(pool, viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser), viaAdminKey, 'tutor', undefined, 'view_sheets'));
    const check = await assertScope(pool, pid, scope, {
      readShared: tutorSheetsByScreen || (await isSharedVisitReader(pool, user, viaAdminKey, sessionUser)),
    });
    if (!check.ok) return json(check.code, { error: 'Not found' });

    // Ответы феноменального урока: только тем, кому открыта его аналитика (см. canViewPhenomenonAnalytics).
    // Ключ API и полный доступ администратора сами по себе ответы не открывают.
    if (isPhenomenonToken(tok.rows[0] && tok.rows[0].form_token)) {
      const actor = viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser);
      if (!phenomenonLib.canViewPhenomenonAnalytics(actor)) {
        return json(404, { error: 'Not found', message: PHENOMENON_CLOSED_MESSAGE });
      }
    }

    // Чек-листы тьютора: только группе аналитики основного чек-листа.
    if (tutorLib.isTutorToken(tok.rows[0] && tok.rows[0].form_token)) {
      const actor = viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser);
      if (!tutorLib.canViewTutorResults(actor) && !tutorSheetsByScreen) return json(404, { error: 'Not found' });
      const rows = await listResponseRows(pool, pid, 5000);
      return json(200, { responses: rows, can_edit_responses: false });
    }

    const canEdit = canEditResponsesFor(user, viaAdminKey, sessionUser);
    // Уроки не сотрудников (ТЗ 25.12.2026): только троим из списка «Динамики», с пометкой; остальным не отдаются.
    const nonStaffViewer = canViewVisitDynamics(visitChecklistAnalyticsActor(user, sessionUser), viaAdminKey);
    const rows = await listResponseRows(pool, pid, 5000, {
      withHistory: canEdit,
      nonStaff: nonStaffViewer ? 'mark' : 'exclude',
    });
    return json(200, { responses: rows, can_edit_responses: canEdit });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleGetPublicLessonVisitDirector(pool, tokenRaw) {
  try {
    const row = await loadProjectByDirectorToken(pool, tokenRaw);
    // Ответы феноменального урока по публичной ссылке не отдаются.
    if (!row || isPhenomenonToken(row.form_token) || tutorLib.isTutorToken(row.form_token)) {
      return json(404, { error: 'Not found' });
    }
    // Список новых учителей нужен только внутренней аналитике, по публичной ссылке его не отдаём.
    const { newTeacherIds: _hidden, ...draft } = normalizeDraft(row);
    const responses = await listResponseRows(pool, row.id, 5000, { nonStaff: 'exclude' });
    return json(200, {
      project: { id: row.id, title: draft.title, updated_at: row.updated_at },
      draft,
      responses,
      lessonAnalyticsProjectId: draft.lessonAnalyticsProjectId ?? null,
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

/**
 * Обзор недели феноменальных уроков (ИИ). Вызывается с адреса обзора обычной аналитики
 * (visit-checklist-dashboard.js) с полем phenomenon: { from, to }.
 * Доступ как к аналитике феноменальных уроков; ключ API не подходит.
 */
async function handlePhenomenonWeekAi(pool, user, viaAdminKey, sessionUser, range, generate) {
  const actor = viaAdminKey ? null : visitChecklistAnalyticsActor(user, sessionUser);
  if (!phenomenonLib.canViewPhenomenonAnalytics(actor)) return json(404, { error: 'Not found' });
  const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  const from = iso(range && range.from);
  const to = iso(range && range.to);
  if (!from || !to) return json(400, { error: 'Нужны даты недели' });
  try {
    const project = await ensurePhenomenonProject(pool);
    if (!project) return json(404, { error: 'Not found' });
    const rows = (await listResponseRows(pool, project.id)).filter((r) => {
      const d = String((r.general && r.general.date) || '').slice(0, 10);
      return d >= from && d <= to;
    });
    const comments = rows.map((r) => r.answers && r.answers.ph_comments).filter(Boolean);
    const people = new Set();
    for (const r of rows) {
      for (const k of ['teacher1_name', 'teacher2_name', 'observer_name']) if (r.general && r.general[k]) people.add(r.general[k]);
    }
    const run = generate || require('./lib/visit-checklist-cloud-ai').generatePhenomenonWeekAi;
    const result = await run({ comments, people: [...people] });
    return json(200, { phenomenon_ai: result });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

module.exports = {
  handleListLessonVisitProjects,
  handlePostLessonVisitProject,
  handleGetLessonVisitProject,
  handlePutLessonVisitProject,
  handleDeleteLessonVisitProject,
  handleGetPublicLessonVisitForm,
  handleGetPublicLatestLessonVisitForm,
  handlePostPublicLessonVisitResponse,
  handleListLessonVisitResponses,
  handleDeleteLessonVisitResponse,
  handleGetPublicLessonVisitDirector,
  handlePhenomenonWeekAi,
  emptyDraft,
  normalizeDraft,
  listResponseRows,
};
