'use strict';

const { json, parseBody, parseQuery } = require('./lib/http');
const { pickAllowedFields } = require('./lib/validation');
const { resolveProjectOwner } = require('./lib/resolve-project-owner');
const {
  canViewSharedVisitChecklistAnalytics,
  visitChecklistAnalyticsActor,
} = require('./lib/visit-checklist-analytics-access');
const {
  applyResponseToSnapshot,
  fillSchoolAiIfNeeded,
  patchTeacherCard,
  readDashboard,
  readMyPublishedCards,
  readTeacherCard,
  rebuildProjectSnapshot,
  resolveDefaultSharedProject,
} = require('./lib/visit-checklist-cloud-snapshot');
const {
  generateVisitChecklistTeacherAi,
  narrativeSourceForPersist,
  shouldPreserveManualNarrative,
  teacherAiCacheHit,
} = require('./lib/visit-checklist-cloud-ai');
const { prepareVisitChecklistDashboard } = require('./lib/visit-checklist-prepare');

function schemaErrorResponse(err) {
  if (!err || !err.code) return null;
  if (err.code === '42P01' || err.code === '42703') {
    return json(503, {
      error: 'База данных не обновлена',
      message:
        'Нет таблиц облачного дашборда чек-листа. Выполните backend/db/migrations/084_lesson_visit_cloud_dashboard.sql.',
    });
  }
  return null;
}

function requireSession(user, viaAdminKey, sessionUser) {
  const scope = resolveProjectOwner(user, viaAdminKey, sessionUser);
  if (!scope.ok) {
    return json(401, { error: 'unauthorized', message: 'Нужен вход в Пульс.' });
  }
  return null;
}

function isAnalyst(user, viaAdminKey, sessionUser) {
  if (viaAdminKey) return true;
  return canViewSharedVisitChecklistAnalytics(visitChecklistAnalyticsActor(user, sessionUser));
}

function requireAnalyst(user, viaAdminKey, sessionUser) {
  const denied = requireSession(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  if (!isAnalyst(user, viaAdminKey, sessionUser)) {
    return json(403, { error: 'Forbidden', message: 'Нет доступа к аналитике чек-листа.' });
  }
  return null;
}

async function resolveProjectId(pool, raw) {
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  const row = await resolveDefaultSharedProject(pool);
  return row ? Number(row.id) : null;
}

/**
 * «Отчёты по урокам кафедры» и «Моя обратная связь» (ТЗ 15.12.2026) без новых маршрутов:
 * GET  /api/visit-checklist-dashboard/teachers/__lesson_reports__  раздел руководителя (?department=<id>: одна кафедра для Excel);
 * PATCH /api/visit-checklist-dashboard/teachers/__lesson_reports__ { action: viewed | send | set_format };
 * PATCH /api/visit-checklist-dashboard/teachers/__my_lesson_reports__ { action: opened, report_id } учитель открыл отчёт;
 * GET  /api/visit-checklist-dashboard/me  дополнительно отдаёт lesson_reports (свои отчёты) и lesson_reports_access.
 * Доступ проверяет visit-report-delivery по серверной сессии; ключ API раздел не открывает.
 */
const LESSON_REPORTS_KEY = '__lesson_reports__';
const MY_LESSON_REPORTS_KEY = '__my_lesson_reports__';
/**
 * «Доступ к разделам» (ТЗ 1, 23.12.2026), тоже без новых маршрутов:
 * GET   …/teachers/__section_access__        экран (?q=<фамилия> поиск, ?check=<номер> проверка сотрудника);
 * PATCH …/teachers/__section_access__        { action: add | revoke } только И.С. Костюкович;
 * GET   …/teachers/__my_sections__           «мои разделы» для меню чек-листа.
 * Остальным, ключу API и праву «*» экран отвечает 404.
 */
const SECTION_ACCESS_KEY = '__section_access__';
const MY_SECTIONS_KEY = '__my_sections__';
const SECTION_KEYS = [LESSON_REPORTS_KEY, MY_LESSON_REPORTS_KEY, SECTION_ACCESS_KEY, MY_SECTIONS_KEY];

function lessonReportError(err) {
  if (err && err.httpStatus) return json(err.httpStatus, { error: err.publicError || err.message, ...(err.details || {}) });
  const mapped = schemaErrorResponse(err);
  if (mapped) return mapped;
  throw err;
}

async function handleLessonReports(pool, user, viaAdminKey, sessionUser, event, key, method) {
  const denied = requireSession(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  if (viaAdminKey) return key === SECTION_ACCESS_KEY ? json(404, { error: 'Not found' }) : json(403, { error: 'Раздел открывается только по сессии пользователя.' });
  const actor = visitChecklistAnalyticsActor(user, sessionUser);
  const delivery = require('./lib/visit-report-delivery');
  try {
    if (key === SECTION_ACCESS_KEY) {
      if (method === 'GET') return json(200, await delivery.readSectionAccessScreen(pool, actor, viaAdminKey, parseQuery(event)));
      return json(200, await delivery.changeSectionAccess(pool, actor, viaAdminKey, parseBody(event) || {}));
    }
    if (key === MY_SECTIONS_KEY) {
      if (method !== 'GET') return json(405, { error: 'Method not allowed' });
      return json(200, await delivery.mySections(pool, actor, viaAdminKey));
    }
    if (key === MY_LESSON_REPORTS_KEY) {
      if (method !== 'PATCH') return json(405, { error: 'Method not allowed' });
      const body = parseBody(event) || {};
      if (body.action !== 'opened') return json(400, { error: 'Неизвестное действие' });
      return json(200, await delivery.openMyLessonReport(pool, actor, body.report_id));
    }
    if (method === 'GET') {
      const projects = require('./lesson-visit-projects');
      return json(200, await delivery.readLessonReportsSection(pool, actor, viaAdminKey, {
        normalizeDraft: projects.normalizeDraft,
        listResponseRows: projects.listResponseRows,
      }, { department: parseQuery(event).department }));
    }
    const body = parseBody(event) || {};
    if (body.action === 'viewed') return json(200, await delivery.markLessonReportViewed(pool, actor, viaAdminKey, body));
    if (body.action === 'send') return json(200, await delivery.sendLessonReport(pool, actor, viaAdminKey, body));
    if (body.action === 'set_format') return json(200, await delivery.setLessonReportFormat(pool, actor, viaAdminKey, body));
    return json(400, { error: 'Неизвестное действие' });
  } catch (err) {
    return lessonReportError(err);
  }
}

async function handleGetDashboardV3(pool, user, viaAdminKey, sessionUser, event, teacherKey) {
  const denied = requireSession(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  const actor = visitChecklistAnalyticsActor(user, sessionUser);
  try {
    const query = parseQuery(event);
    if (teacherKey === '__department_assignments__') {
      const projectId = await resolveProjectId(pool, query.project);
      if (!projectId) return json(404, {error:'Нет общего проекта чек-листа.'});
      return json(200, await require('./lib/visit-checklist-department-assignments').readAssignments(pool, actor, projectId, viaAdminKey));
    }
  if (!actor?.id) return json(401, { error: 'Нужна сессия пользователя для проверки доступа к кафедрам.' });
    if (teacherKey) { query.teacher = decodeURIComponent(String(teacherKey)); query.view = 'teacher'; }
    const projectId = await resolveProjectId(pool, query.project);
    if (!projectId) return json(404, { error: 'Нет общего проекта чек-листа.' });
    const { readDashboardV3 } = require('./lib/visit-checklist-v3-analytics');
    const data = await readDashboardV3(pool, actor, projectId, query);
    if (!data) return json(404, { error: 'Проект не найден.' });
    if (query.teacher && !data.teacher) return json(404, { error: 'Учитель недоступен в выбранном отборе.' });
    if (query.lesson && !data.lesson) return json(404, { error: 'Урок недоступен в выбранном отборе.' });
    return json(200, data);
  } catch (err) {
    if (err.httpStatus) return json(err.httpStatus, { error: err.publicError || err.message });
    if (err.code === '42P01' || err.code === '42703') return json(503, { error: 'Хранение оценок и прав v3 ещё не настроено. Нужны миграции оценивания и доставки.' });
    throw err;
  }
}

async function handleGetVisitChecklistDashboard(pool, user, viaAdminKey, sessionUser, event) {
  if (parseQuery(event).version === 'pulse-v3') return handleGetDashboardV3(pool, user, viaAdminKey, sessionUser, event);
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) {
      return json(200, {
        project: null,
        kpis: {
          response_count: 0,
          teacher_count: 0,
          agreed_count: 0,
          published_count: 0,
          department_count: 0,
          avg_score_ratio: 0,
          sections: [],
        },
        teachers: [],
        message: 'Нет общего проекта чек-листа.',
      });
    }
    const data = await readDashboard(pool, projectId);
    if (data && data.schemaMissing) {
      return json(503, {
        error: 'База данных не обновлена',
        message:
          'Нет таблиц облачного дашборда чек-листа. Выполните backend/db/migrations/084_lesson_visit_cloud_dashboard.sql.',
      });
    }
    if (!data) return json(404, { error: 'Not found' });
    return json(200, data);
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleGetVisitChecklistDashboardTeacher(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw) {
  if (SECTION_KEYS.includes(teacherKeyRaw)) {
    return handleLessonReports(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw, 'GET');
  }
  if (parseQuery(event).version === 'pulse-v3') return handleGetDashboardV3(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw);
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const card = await readTeacherCard(pool, projectId, decodeURIComponent(String(teacherKeyRaw || '')));
    if (!card) return json(404, { error: 'Not found' });
    return json(200, { project_id: projectId, card });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePatchVisitChecklistDashboardTeacher(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw) {
  if (SECTION_KEYS.includes(teacherKeyRaw)) {
    return handleLessonReports(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw, 'PATCH');
  }
  if (parseQuery(event).version === 'pulse-v3' && teacherKeyRaw === '__department_assignments__') {
    const denied = requireSession(user, viaAdminKey, sessionUser); if (denied) return denied;
    try {const pid = await resolveProjectId(pool, parseQuery(event).project); if (!pid) return json(404, {error:'Нет проекта'});
      return json(200, await require('./lib/visit-checklist-department-assignments').changeAssignment(pool, visitChecklistAnalyticsActor(user,sessionUser), pid, parseBody(event), viaAdminKey));
    } catch(err) {if(err.httpStatus)return json(err.httpStatus,{error:err.publicError||err.message});const mapped=schemaErrorResponse(err);if(mapped)return mapped;throw err;}
  }
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const body = pickAllowedFields(parseBody(event), [
      'publish',
      'ai_conclusions',
      'ai_report',
      'ai_payload_hash',
      'ai_prompt_version',
      'narrative',
      'narrative_source',
      'ai',
    ]);
    const actor = visitChecklistAnalyticsActor(user, sessionUser);
    const result = await patchTeacherCard(
      pool,
      projectId,
      decodeURIComponent(String(teacherKeyRaw || '')),
      body,
      actor,
    );
    if (!result.ok) return json(result.code || 400, { error: result.error || 'Bad request' });
    return json(200, { project_id: projectId, card: result.card });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handleGetVisitChecklistDashboardMe(pool, user, viaAdminKey, sessionUser) {
  const denied = requireSession(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const actor = visitChecklistAnalyticsActor(user, sessionUser);
    const cards = await readMyPublishedCards(pool, actor);
    // Отчёты по урокам, отправленные этому учителю, и доступ к разделу руководителя (для меню).
    const delivery = require('./lib/visit-report-delivery');
    let lessonReports = [];
    let lessonReportsAccess = { allowed: false, all: false };
    if (!viaAdminKey) {
      try {
        lessonReports = await delivery.readMyLessonReports(pool, actor);
      } catch (err) {
        console.warn('my lesson reports unavailable', (err && err.code) || (err instanceof Error ? err.message : err));
      }
      lessonReportsAccess = await delivery.lessonReportsMenuAccess(pool, actor, viaAdminKey);
    }
    return json(200, { cards, lesson_reports: lessonReports, lesson_reports_access: lessonReportsAccess });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePostVisitChecklistDashboardTeacherAi(pool, user, viaAdminKey, sessionUser, event, teacherKeyRaw) {
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const card = await readTeacherCard(pool, projectId, decodeURIComponent(String(teacherKeyRaw || '')));
    if (!card) return json(404, { error: 'Not found' });
    const body = pickAllowedFields(parseBody(event), ['force']);
    const force = q.force === '1' || body.force === true;
    const cachedNarrative = String(card.narrative || '').trim();
    if (shouldPreserveManualNarrative(card)) {
      return json(200, {
        project_id: projectId,
        card,
        narrative: card.narrative,
        conclusions: card.ai_conclusions || null,
        report: card.ai_report || null,
        source: 'manual',
        locked: true,
        error: null,
        insufficient: false,
        message: 'Текст методиста не перезаписан.',
      });
    }
    if (!force && teacherAiCacheHit(card) && cachedNarrative) {
      return json(200, {
        project_id: projectId,
        card,
        narrative: card.narrative,
        conclusions: card.ai_conclusions || null,
        report: card.ai_report || null,
        source: 'cache',
        error: null,
        insufficient: false,
      });
    }
    const generated = await generateVisitChecklistTeacherAi(card);
    if (generated.insufficient) {
      return json(200, {
        project_id: projectId,
        card,
        narrative: '',
        conclusions: generated.conclusions,
        report: null,
        source: 'insufficient',
        error: generated.error || null,
        insufficient: true,
      });
    }
    if (generated.error || generated.source === 'fallback') {
      return json(200, {
        project_id: projectId,
        card,
        narrative: generated.narrative || card.narrative,
        conclusions: generated.conclusions,
        report: generated.report || null,
        source: generated.source || 'fallback',
        error: generated.error || 'Справка ещё готовится. Нажмите «Обновить».',
        insufficient: false,
      });
    }
    const persist = await patchTeacherCard(
      pool,
      projectId,
      card.teacher_key,
      {
        narrative: generated.narrative || card.narrative,
        narrative_source: narrativeSourceForPersist(generated),
        ai_conclusions: generated.conclusions,
        ai_report: generated.report || null,
        ai_payload_hash: generated.payload_hash || null,
        ai_prompt_version: generated.prompt_version || null,
        ai: true,
      },
      visitChecklistAnalyticsActor(user, sessionUser),
    );
    const next = persist.ok
      ? persist.card
      : {
          ...card,
          narrative: generated.narrative,
          ai_conclusions: generated.conclusions,
          ai_report: generated.report || null,
        };
    try {
      await fillSchoolAiIfNeeded(pool, projectId, { force: true });
    } catch (err) {
      console.warn('visit checklist school ai after teacher-ai failed', err instanceof Error ? err.message : err);
    }
    return json(200, {
      project_id: projectId,
      card: next,
      narrative: generated.narrative,
      conclusions: generated.conclusions,
      report: generated.report || next.ai_report || null,
      source: generated.source,
      error: generated.error || null,
      insufficient: Boolean(generated.insufficient),
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePostVisitChecklistDashboardSchoolAi(pool, user, viaAdminKey, sessionUser, event) {
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const raw = parseBody(event);
    if (raw && typeof raw === 'object' && raw.phenomenon) {
      // Обзор недели феноменальных уроков: доступ и данные проверяются в lesson-visit-projects.js.
      return await require('./lesson-visit-projects').handlePhenomenonWeekAi(pool, user, viaAdminKey, sessionUser, raw.phenomenon);
    }
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const body = pickAllowedFields(parseBody(event), ['force', 'filters']);
    const force = q.force === '1' || body.force === true;
    const filters = body.filters && typeof body.filters === 'object' ? { status: body.filters.status || 'all' } : {};
    const filled = await fillSchoolAiIfNeeded(pool, projectId, { force, filters });
    if (filled.skipped === 'empty') {
      return json(200, {
        project_id: projectId,
        school_ai: filled.school_ai || null,
        source: 'insufficient',
        error: 'Недостаточно данных: в текущем срезе нет посещений.',
        insufficient: true,
      });
    }
    const record = filled.school_ai || null;
    const generated = filled.generated || null;
    return json(200, {
      project_id: projectId,
      school_ai: record,
      source: filled.skipped === 'fresh' || filled.skipped === 'manual' ? 'cache' : (generated && generated.source) || (record && record.source) || 'llm',
      error: (generated && generated.error) || (record && record.error) || null,
      insufficient: Boolean(generated && generated.insufficient),
    });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePostVisitChecklistDashboardPrepare(pool, user, viaAdminKey, sessionUser, event) {
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const prepared = await prepareVisitChecklistDashboard(
      pool,
      projectId,
      visitChecklistAnalyticsActor(user, sessionUser),
    );
    return json(200, prepared);
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

async function handlePostVisitChecklistDashboardRebuild(pool, user, viaAdminKey, sessionUser, event) {
  const denied = requireAnalyst(user, viaAdminKey, sessionUser);
  if (denied) return denied;
  try {
    const q = parseQuery(event);
    const projectId = await resolveProjectId(pool, q.project);
    if (!projectId) return json(404, { error: 'Not found' });
    const rebuilt = await rebuildProjectSnapshot(pool, projectId, { pruneMissing: true });
    const data = await readDashboard(pool, projectId);
    return json(200, { rebuilt, ...data });
  } catch (err) {
    const mapped = schemaErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  }
}

module.exports = {
  handleGetDashboardV3,
  handleGetVisitChecklistDashboard,
  handleGetVisitChecklistDashboardTeacher,
  handlePatchVisitChecklistDashboardTeacher,
  handleGetVisitChecklistDashboardMe,
  handlePostVisitChecklistDashboardTeacherAi,
  handlePostVisitChecklistDashboardSchoolAi,
  handlePostVisitChecklistDashboardPrepare,
  handlePostVisitChecklistDashboardRebuild,
  applyResponseToSnapshot,
};
