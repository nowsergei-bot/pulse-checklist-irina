'use strict';

const { randomUUID } = require('crypto');

/**
 * Отправка отчёта по уроку учителю (раздел «Отчёты по урокам кафедры», ТЗ 15.12.2026).
 * Выключена с 09.11.2026. Чтобы включить, поставить true здесь и в frontend/src/api/visitReportDelivery.ts.
 * Просмотр отчётов, статусы и уже отправленные отчёты работают и при выключенной отправке.
 */
const TEACHER_FEEDBACK_SENDING_ENABLED = true;
const TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE = 'Отправка обратной связи учителям временно недоступна';
/** Прежняя отправка через «урок v3» (сырые ответы, баллы, ФИО, комментарий) закрыта навсегда. */
const LEGACY_SENDING_CLOSED_MESSAGE = 'Отчёт учителю отправляется из раздела «Отчёты по урокам кафедры»';

function problem(status, message) {
  const error = new Error(message);
  error.httpStatus = status;
  error.publicError = message;
  return error;
}

/** Data comes exclusively from the shared accepted-assessment reader, never from a request body. */
function createDeliveryService({ repository, readLesson, authorize, canonicalHash }) {
  async function context(db, actor, lessonId, action) {
    const lesson = await readLesson(db, actor, lessonId);
    if (!lesson) throw problem(404, 'Урок не найден');
    await authorize(db, actor, action, lesson);
    if (!lesson.teacher_user_id) throw problem(409, 'Учитель урока не связан с ID пользователя');
    if (!lesson.aggregation_version || !Array.isArray(lesson.assessment_ids)) {
      throw problem(503, 'Не сформирован единый контекст оценивания');
    }
    return lesson;
  }
  function content(lesson, comment) {
    // Explicit allowlist prevents a teacher report from including other teachers' rankings.
    const metadata = lesson.lesson;
    return JSON.parse(JSON.stringify({
      lesson: Object.fromEntries(['id','date','teacher_id','teacher_label','department','department_id','class_name','subject','topic','adjustment','adjustment_reason']
        .filter(key => metadata[key] !== undefined).map(key => [key,metadata[key]])),
      teacher_user_id: lesson.teacher_user_id,
      recipient_name: lesson.recipient_name,
      aggregation_version: lesson.aggregation_version,
      assessment_ids: lesson.assessment_ids,
      checklists: lesson.checklists.map(record => Object.fromEntries(['checklist','results','assessment_id','assessment_policy_version','author','format','created_at','result','comparison']
        .filter(key => record[key] !== undefined).map(key => [key,record[key]]))),
      result: lesson.result,
      attention: lesson.attention,
      manager_comment: comment,
    }));
  }
  return {
    async preview(db, actor, lessonId, comment = '') {
      if (typeof comment !== 'string') throw problem(400, 'Комментарий должен быть текстом');
      const lesson = await context(db, actor, lessonId, 'send');
      const snapshot = content(lesson, comment);
      const row = await repository.savePreview(db, {
        snapshot_id: randomUUID(), lesson_id: String(lessonId), sender_user_id: actor.id,
        recipient_user_id: lesson.teacher_user_id, content_hash: canonicalHash(snapshot),
        aggregation_version: lesson.aggregation_version, snapshot,
      });
      return row;
    },
    async send(db, actor, snapshotId, requestKey) {
      // Старый путь отдаёт учителю сырые ответы с баллами и ФИО: не открывается даже при включённой отправке.
      throw problem(403, LEGACY_SENDING_CLOSED_MESSAGE);
      if (typeof requestKey !== 'string' || !requestKey.trim() || requestKey.length > 200) {
        throw problem(400, 'Требуется ключ отправки');
      }
      await repository.startAttempt?.(db,actor,snapshotId,requestKey);
      try { return await repository.transaction(db, async (tx) => {
        async function delivered(report) {await repository.finishAttempt?.(tx,actor,requestKey,'delivered');return report;}
        await repository.lockRequest?.(tx,actor.id,requestKey);
        const preview = await repository.getPreview(tx, snapshotId, actor.id);
        if (!preview) throw problem(404, 'Предпросмотр не найден');
        await repository.lockLesson(tx, preview.lesson_id);
        const lesson = await context(tx, actor, preview.lesson_id, 'send');
        const retry = await repository.findRequest(tx, actor.id, requestKey);
        if (retry) {
          if (retry.content_hash !== preview.content_hash || String(retry.lesson_id) !== String(preview.lesson_id)) {
            throw problem(409, 'Ключ отправки уже использован для другого отчёта');
          }
          return delivered(retry);
        }
        // Repeat of an already sent snapshot returns its exact immutable report, including after later edits.
        const sent = await repository.findContent(tx, preview.lesson_id, preview.recipient_user_id, preview.content_hash);
        if (sent) {
          await repository.saveRequest(tx, actor.id, requestKey, sent.snapshot_id);
          return delivered(sent);
        }
        if (canonicalHash(content(lesson, preview.snapshot.manager_comment)) !== preview.content_hash) {
          throw problem(409, 'Данные изменились. Требуется новый предпросмотр отчёта');
        }
        const delivery = await repository.publish(tx, preview, actor);
        await repository.saveRequest(tx, actor.id, requestKey, delivery.snapshot_id);
        // Notification and immutable snapshot commit together; no SMTP or AI side effects.
        await repository.notify(tx, delivery);
        return delivered(delivery);
      }); } catch(error) {
        await repository.finishAttempt?.(db,actor,requestKey,'failed',error.publicError || (error.httpStatus ? error.message : 'Не удалось отправить отчёт'));
        throw error;
      }
    },
    async mine(db, actor) {
      return repository.listMine(db, actor.id);
    },
    async open(db, actor, snapshotId) {
      return repository.transaction(db, async (tx) => {
        const report = await repository.getMine(tx, actor.id, snapshotId);
        if (!report) throw problem(404, 'Отчёт не найден');
        return repository.markOpened(tx, actor.id, snapshotId);
      });
    },
    async status(db, actor, lessonId) {
      const lesson = await context(db, actor, lessonId, 'view');
      const last = await repository.latest(db, lessonId, lesson.teacher_user_id);
      const attempt = await repository.latestAttempt?.(db,lessonId,lesson.teacher_user_id);
      if (attempt && !attempt.delivered && attempt.status==='sending' && Date.now()-new Date(attempt.started_at).getTime()<5*60*1000) {
        return {...(last || {}),status:'Отправляется'};
      }
      if (last && canonicalHash(content(lesson,last.snapshot.manager_comment))!==last.content_hash) {
        return {...last,status:'Есть обновление',error:attempt && !attempt.delivered ? attempt.error : undefined};
      }
      if (attempt && !attempt.delivered) return {...(last || {}),status:'Ошибка отправки',error:attempt.error || 'Попытка отправки не завершена'};
      if (!last) return { status: 'Не отправлено' };
      const current = content(lesson, last.snapshot.manager_comment);
      return { ...last, status: canonicalHash(current) !== last.content_hash
        ? 'Есть обновление' : last.opened_at ? 'Открыто учителем' : 'Отправлено' };
    },
  };
}

/* ───────────── «Отчёты по урокам кафедры» и отправка учителю (ТЗ 15.12.2026) ───────────── */

/**
 * Хранение без миграций: одна строка lesson_visit_teacher_cards на урок основного проекта,
 * teacher_key = 'lesson-report:' + ключ урока (учитель|дата|предмет|класс, как в аналитике),
 * status = 'lesson_report', published_payload = { lesson, viewed, deliveries }.
 * Обычные карточки учителей эти строки не видят (фильтр по префиксу в visit-checklist-cloud-snapshot).
 * Формат отчёта для учителя и журнал переключений: lesson_visit_projects.state_json.teacherReport.
 */
const LESSON_REPORT_KEY_PREFIX = 'lesson-report:';
const LESSON_REPORT_STATUS = 'lesson_report';
const LESSON_REPORT_FORMATS = Object.freeze({ no_scores: 'без баллов', with_scores: 'с баллами' });
const DEFAULT_LESSON_REPORT_FORMAT = 'no_scores';
const LESSON_REPORT_SECTION_PATH = '/cabinet/feedback/me?section=department';
const MY_LESSON_REPORTS_PATH = '/cabinet/feedback/me';
/** Для тестов: включение отправки без смены константы. */
const lessonReportSending = { enabled: TEACHER_FEEDBACK_SENDING_ENABLED };

const OBSERVER_LABEL = /^Наблюдатель \d{1,2}$/;
const LEVEL_WORDS = ['очень низкий', 'низкий', 'средний', 'высокий', 'очень высокий', 'нет оценки'];
const BLOCK_GRADES = ['сильная сторона', 'норма', 'зона роста', 'не оценивался'];
const SELF_ANALYSIS_RE = /само[\s-]?анализ|самооценка|^self(?:$|[ -])|^samoanaliz$/i;

const collapse = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const personKey = (v) => require('./english-assessment-match').normalizePersonName(v);

/** Кафедра записи справочника на дату урока (как departmentIdOn в аналитике). */
function teacherDepartmentOn(teacher, date) {
  const history = (Array.isArray(teacher && teacher.departmentHistory) ? teacher.departmentHistory : [])
    .filter((h) => h && h.departmentId && /^\d{4}-\d{2}-\d{2}$/.test(h.until || ''))
    .sort((a, b) => a.until.localeCompare(b.until));
  if (!history.length) return (teacher && teacher.departmentId) || '';
  if (!date) return history[0].departmentId;
  const past = history.find((h) => date < h.until);
  return past ? past.departmentId : (teacher && teacher.departmentId) || '';
}

/** Учитель, дата и кафедра чек-листа по общим полям ответа и справочнику проекта. */
function responseLessonInfo(general, directory) {
  const { applyTeacherAliases } = require('./lesson-visit-checklist');
  const g = applyTeacherAliases(general && typeof general === 'object' ? general : {});
  const get = (...keys) => keys.map((k) => collapse(g[k])).find(Boolean) || '';
  const teachers = [
    ...((directory && directory.teachers) || []),
    ...((directory && directory.retiredTeachers) || []),
  ];
  const id = get('teacher_id');
  const named = get('teacher_name', 'teacher') || (/\s/.test(id) ? id : '');
  const teacher =
    teachers.find((t) => String(t.id) === id) ||
    (named ? teachers.find((t) => personKey(t.name) === personKey(named)) : null) ||
    null;
  const rawDate = get('visit_date', 'date').slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
  const format = get('visit_format', 'format', 'visitFormat', 'lesson_format');
  return {
    teacherId: teacher ? String(teacher.id) : '',
    teacherName: teacher ? collapse(teacher.name) : named,
    teacherKey: personKey(teacher ? teacher.name : named),
    departmentId: teacher ? teacherDepartmentOn(teacher, date) || null : collapse(g.department_id) || null,
    date,
    className: get('class_name', 'class', 'className'),
    subject: get('subject', 'lesson_subject', 'discipline'),
    observer: get('visitor_name', 'visitor', 'observer'),
    self: SELF_ANALYSIS_RE.test(format),
  };
}

/** Отпечаток данных урока: номера чек-листов и число их правок (так же считает интерфейс). */
function lessonReportFingerprint(rows) {
  return [...rows]
    .map((r) => `${Number(r.id)}:${Number((r.edit && r.edit.count) || (r.answers_json && r.answers_json.edit && r.answers_json.edit.count) || 0)}`)
    .sort((a, b) => Number(a.split(':')[0]) - Number(b.split(':')[0]))
    .join(',');
}

/** Формат отчёта для учителя из state_json проекта. */
function lessonReportSettings(stateJson) {
  const raw = stateJson && stateJson.teacherReport && typeof stateJson.teacherReport === 'object' ? stateJson.teacherReport : {};
  const format = Object.hasOwn(LESSON_REPORT_FORMATS, raw.format) ? raw.format : DEFAULT_LESSON_REPORT_FORMAT;
  const log = Array.isArray(raw.log) ? raw.log.slice(-200) : [];
  return { format, log };
}

/* ── Белый список снимка для учителя ── */

function plainText(value, max = 20000) {
  if (value == null) return '';
  if (typeof value !== 'string') throw problem(400, 'Отчёт для учителя: ожидался текст');
  return value.slice(0, max);
}
function smallInt(value, max = 100) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) throw problem(400, 'Отчёт для учителя: неверное число');
  return n;
}
function oneOf(value, list) {
  if (!list.includes(value)) throw problem(400, 'Отчёт для учителя: неизвестное значение');
  return value;
}
function observerLabel(value) {
  if (typeof value !== 'string' || !OBSERVER_LABEL.test(value)) {
    throw problem(400, 'Отчёт для учителя: вместо имени наблюдателя должно стоять «Наблюдатель N»');
  }
  return value;
}
function num(value) {
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw problem(400, 'Отчёт для учителя: неверное число');
  return n;
}
function list(value, mapItem, max = 200) {
  if (!Array.isArray(value)) throw problem(400, 'Отчёт для учителя: ожидался список');
  return value.slice(0, max).map(mapItem);
}
const answersOf = (a) => list(a, (x) => ({ name: observerLabel(x && x.name), answer: plainText(x && x.answer, 2000) }), 20);
const levelIndex = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < -1 || n > 4) throw problem(400, 'Отчёт для учителя: неверный уровень');
  return n;
};

/**
 * Снимок отчёта для учителя: собирается заново только из разрешённых полей (лишние поля отбрасываются).
 * Формат «без баллов»: ни одного числа, кроме номера блока и числа наблюдателей.
 * Оба формата: наблюдатели только «Наблюдатель N»; ФИО наблюдателей урока (observerNames) нигде,
 * кроме текста отзывов (там руководитель видит предупреждение, текст не вырезается).
 */
function sanitizeTeacherLessonReport(snapshot, { format, observerNames = [], teacherName = '' } = {}) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {};
  oneOf(format, Object.keys(LESSON_REPORT_FORMATS));
  if (src.format !== format) throw problem(409, 'Формат отчёта для учителя изменился. Откройте отчёт заново');
  const head = {
    kind: 'teacher-lesson-report',
    format,
    teacher: plainText(src.teacher, 300),
    department: plainText(src.department, 300),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(src.date || '')) ? String(src.date) : '',
    className: plainText(src.className, 100),
    subject: plainText(src.subject, 200),
    online: src.online === true,
    observerCount: smallInt(src.observerCount, 20),
    lessonLevel: oneOf(src.lessonLevel, LEVEL_WORDS),
  };
  let out;
  if (format === 'no_scores') {
    out = {
      ...head,
      blocks: list(src.blocks, (b) => ({ n: smallInt(b && b.n, 20), title: plainText(b && b.title, 300), grade: oneOf(b && b.grade, BLOCK_GRADES) }), 20),
      strengths: list(src.strengths, (i) => ({ code: plainText(i && i.code, 20), title: plainText(i && i.title, 300) })),
      growth: list(src.growth, (i) => ({ code: plainText(i && i.code, 20), title: plainText(i && i.title, 300), answers: answersOf(i && i.answers) })),
      reviews: list(src.reviews, (r) => ({ name: observerLabel(r && r.name), level: oneOf(r && r.level, LEVEL_WORDS), text: plainText(r && r.text) }), 20),
    };
  } else {
    out = {
      ...head,
      observers: list(src.observers, observerLabel, 20),
      total: num(src.total),
      max: num(src.max),
      percent: num(src.percent),
      preliminary: src.preliminary === true,
      scoreLevel: levelIndex(src.scoreLevel),
      observerLevels: list(src.observerLevels, levelIndex, 20),
      observerLowest: levelIndex(src.observerLowest),
      limit: list(src.limit, (c) => plainText(c, 20), 20),
      blocks: list(src.blocks, (b) => ({
        n: smallInt(b && b.n, 20), title: plainText(b && b.title, 300), values: list(b && b.values, num, 20),
        mean: num(b && b.mean), max: num(b && b.max), percent: num(b && b.percent),
      }), 20),
      totalRow: {
        values: list(src.totalRow && src.totalRow.values, num, 20),
        mean: num(src.totalRow && src.totalRow.mean), max: num(src.totalRow && src.totalRow.max), percent: num(src.totalRow && src.totalRow.percent),
      },
      strengths: list(src.strengths, (i) => ({ code: plainText(i && i.code, 20), title: plainText(i && i.title, 300) })),
      weak: list(src.weak, (i) => ({
        code: plainText(i && i.code, 20), title: plainText(i && i.title, 300), answers: answersOf(i && i.answers),
        value: num(i && i.value), max: num(i && i.max), percent: num(i && i.percent),
      })),
      reviews: list(src.reviews, (r) => ({
        name: observerLabel(r && r.name), scoreLevel: levelIndex(r && r.scoreLevel), observerLevel: levelIndex(r && r.observerLevel),
        text: plainText(r && r.text), practice: plainText(r && r.practice),
      }), 20),
    };
  }
  // ФИО наблюдателей нигде, кроме текста отзывов (полное ФИО, «Фамилия И.О.», «Фамилия Имя»).
  const teacher = personKey(teacherName || out.teacher);
  const forms = new Set();
  for (const raw of observerNames) {
    const key = personKey(raw);
    if (!key || key === teacher) continue;
    const parts = key.split(' ');
    forms.add(key);
    if (parts.length >= 2) {
      forms.add(`${parts[0]} ${parts[1]}`);
      forms.add(`${parts[0]} ${parts.slice(1).map((p) => p[0]).join('')}`);
    }
  }
  const strings = [];
  const walk = (value, path) => {
    if (typeof value === 'string') strings.push({ value, path });
    else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}.${i}`));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
  };
  walk(out, '');
  for (const { value, path } of strings) {
    if (/^\.reviews\.\d+\.(text|practice)$/.test(path)) continue;
    const text = ` ${personKey(value)} `;
    for (const form of forms) {
      if (form.length >= 5 && text.includes(` ${form} `)) throw problem(400, 'В отчёте для учителя найдено имя наблюдателя');
    }
  }
  return out;
}

/* ── Доступ, справочник и учётные записи ── */

/**
 * Руководитель кафедры назначается двумя способами: связь «руководитель» (pulse_v3.leaders) и право на кафедру
 * в pulse_visit_report_grants (в том числе из назначения доступа в кабинете). Раздел учитывает оба;
 * право только на отдельный урок кафедру не открывает. Нет таблицы: только связи «руководитель».
 */
const DEPARTMENT_GRANT_ACTIONS = ['view', 'export', 'send'];
async function explicitDepartmentGrants(db, userId) {
  try {
    const rows = (
      await db.query(
        `SELECT DISTINCT department_id FROM pulse_visit_report_grants
         WHERE user_id = $1 AND action = ANY($2::text[]) AND department_id IS NOT NULL AND lesson_id IS NULL
           AND valid_from <= now() AND (valid_until IS NULL OR valid_until > now())`,
        [userId, DEPARTMENT_GRANT_ACTIONS],
      )
    ).rows;
    return rows.map((r) => ({ department_id: String(r.department_id), lesson_id: null }));
  } catch (err) {
    if (err && err.code !== '42P01') console.warn('department grants unavailable', err.code || (err instanceof Error ? err.message : err));
    return [];
  }
}
async function departmentLeaderIds(db, project, departmentId, today) {
  const config = (project && project.state_json && project.state_json.pulse_v3) || {};
  const toFormId = await departmentIdResolver(db, project);
  const ids = new Set(
    (config.leaders || [])
      .filter((l) => toFormId(l.department_id) === String(departmentId) && l.valid_from && l.valid_from <= today && (!l.valid_until || l.valid_until > today))
      .map((l) => Number(l.user_id))
      .filter(Number.isFinite),
  );
  try {
    const rows = (
      await db.query(
        `SELECT DISTINCT user_id, department_id FROM pulse_visit_report_grants
         WHERE action = ANY($1::text[]) AND department_id IS NOT NULL AND lesson_id IS NULL
           AND valid_from <= now() AND (valid_until IS NULL OR valid_until > now())`,
        [DEPARTMENT_GRANT_ACTIONS],
      )
    ).rows;
    for (const r of rows) if (toFormId(r.department_id) === String(departmentId) && Number.isFinite(Number(r.user_id))) ids.add(Number(r.user_id));
  } catch {
    /* нет таблицы прав: только связи «руководитель» */
  }
  return [...ids];
}

/**
 * Экран «Связи пользователей с кафедрами» берёт кафедры из справочника, сохранённого в базе (и связей уроков v3),
 * а раздел и аналитика считают по справочнику формы (seed). Номера кафедр там могут различаться,
 * поэтому кафедру назначения сопоставляем с кафедрой формы по номеру, а если номера нет, по названию.
 */
const departmentNameKey = (s) => collapse(s).toLocaleLowerCase('ru').replace(/ё/g, 'е');
/** Названия, которые в справочнике базы отличаются от формы (Ира, 22.12.2026). */
const DEPARTMENT_NAME_ALIASES = { 'кафедра искусства и технологии': 'кафедра искусства и культуры' };
const departmentFormKey = (s) => {
  const key = departmentNameKey(s);
  return DEPARTMENT_NAME_ALIASES[key] || key;
};
async function departmentIdResolver(db, project) {
  const { resolvePublicLessonVisitDirectory } = require('./lesson-visit-checklist');
  const formDepartments = (resolvePublicLessonVisitDirectory(null).departments || []).map((d) => ({ id: String(d.id), key: departmentNameKey(d.name) }));
  const formIds = new Set(formDepartments.map((d) => d.id));
  const byName = new Map(formDepartments.map((d) => [d.key, d.id]));
  const savedNames = new Map();
  const saved = (project && project.state_json && project.state_json.draft && project.state_json.draft.directory) || {};
  for (const d of Array.isArray(saved.departments) ? saved.departments : []) {
    if (d && d.id != null) savedNames.set(String(d.id), d.name || d.label || '');
  }
  try {
    const rows = (
      await db.query(`SELECT DISTINCT department_id, metadata->>'department' AS label FROM pulse_visit_report_lesson_bindings WHERE department_id IS NOT NULL`)
    ).rows;
    for (const r of rows) if (!savedNames.has(String(r.department_id)) && r.label) savedNames.set(String(r.department_id), r.label);
  } catch {
    /* нет таблицы связей уроков */
  }
  return (rawId) => {
    const id = String(rawId == null ? '' : rawId);
    if (!id) return '';
    if (formIds.has(id)) return id;
    return byName.get(departmentFormKey(savedNames.get(id) || id)) || id;
  };
}

/** Раздел закрыт: так пишет и сервер, и страница по прямой ссылке (ТЗ 1, 23.12.2026). */
const SECTION_CLOSED_MESSAGE = 'Раздел пока недоступен. Доступ назначает И.С. Костюкович';

/** Кафедры формы (dept_0 …): их выбирает экран «Доступ к разделам». */
function formDepartments() {
  const { resolvePublicLessonVisitDirectory } = require('./lesson-visit-checklist');
  return (resolvePublicLessonVisitDirectory(null).departments || []).map((d) => ({ id: String(d.id), name: collapse(d.name) }));
}

/** Записи экрана «Доступ к разделам» из state_json проекта (нет или не читается: пусто, как раньше). */
function projectSectionAccess(project) {
  const { normalizeSectionAccess } = require('./visit-checklist-analytics-access');
  try {
    return normalizeSectionAccess(project && project.state_json && project.state_json.sectionAccess);
  } catch {
    return normalizeSectionAccess(null);
  }
}

/**
 * Доступ к «Отчётам по урокам кафедры» для сотрудника user: одна функция и для открытия раздела, и для проверки на экране.
 * Складывает ключи из кода, связи «руководитель», права на кафедру и записи экрана (кафедры, которых нет в форме, не действуют).
 */
async function lessonReportAccessFor(db, project, user, viaAdminKey, now = new Date()) {
  const { activeLeaderGrants } = require('./visit-checklist-department-access');
  const { lessonReportsAccess, activeSectionEntries } = require('./visit-checklist-analytics-access');
  const config = (project.state_json && project.state_json.pulse_v3) || {};
  const toFormId = await departmentIdResolver(db, project);
  const grants = (user && user.id != null
    ? [...activeLeaderGrants(config, user.id, 'send'), ...(await explicitDepartmentGrants(db, user.id))]
    : []
  ).map((g) => ({ ...g, department_id: toFormId(g.department_id) }));
  const known = new Set(formDepartments().map((d) => d.id));
  const entries = (user && user.id != null ? activeSectionEntries(projectSectionAccess(project), user.id, 'department_reports', now) : []).map((e) => ({
    ...e,
    departments: e.departments === null ? null : e.departments.filter((id) => known.has(id)),
  }));
  return { access: lessonReportsAccess(user, viaAdminKey, grants, entries), grants };
}

/** Есть ли у сотрудника просмотр «Аналитики посещений»: группа аналитики (код и права кабинета) или запись экрана. */
function analyticsViewFromState(state, user, now = new Date()) {
  const { canViewSharedVisitChecklistAnalytics, activeSectionEntries } = require('./visit-checklist-analytics-access');
  if (!user) return false;
  if (canViewSharedVisitChecklistAnalytics(user)) return true;
  return user.id != null && activeSectionEntries(state, user.id, 'analytics', now).some((e) => e.right === 'view');
}

/**
 * «Динамика» с экрана: только просмотр (решение Иры 24.12.2026). Вкладка внутри аналитики посещений, поэтому
 * запись «Динамики» действует, только пока у сотрудника есть доступ к аналитике; убрали аналитику, закрылась и «Динамика».
 * byCode = ключ из кода (ему открыто и остальное, что за ним). noAnalytics: запись есть, а аналитики нет.
 */
function dynamicsAccessFor(project, user, viaAdminKey, now = new Date()) {
  const { canViewDynamicsSection, activeSectionEntries, visitDynamicsViewerKey } = require('./visit-checklist-analytics-access');
  const state = projectSectionAccess(project);
  const byCode = !viaAdminKey && Boolean(visitDynamicsViewerKey(user));
  const entries = user && user.id != null ? activeSectionEntries(state, user.id, 'dynamics', now) : [];
  const byEntry = canViewDynamicsSection(user, viaAdminKey, entries);
  const analytics = !viaAdminKey && analyticsViewFromState(state, user, now);
  return { allowed: byCode || (byEntry && analytics), byCode, ...(byEntry && !analytics && !byCode ? { noAnalytics: true } : {}) };
}

/**
 * Просмотр с экрана «Доступ к разделам» (analytics, director): есть ли действующая запись «просмотр».
 * Только чтение; ключ API и сотрудник без сессии не проходят. Ошибка хранения = записи нет (как раньше).
 */
async function sectionViewGranted(pool, user, viaAdminKey, sectionId, now = new Date(), right = 'view') {
  if (viaAdminKey || !user || user.id == null) return false;
  const { activeSectionEntries } = require('./visit-checklist-analytics-access');
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  try {
    const project = await resolveDefaultSharedProject(pool);
    if (!project) return false;
    return activeSectionEntries(projectSectionAccess(project), user.id, sectionId, now).some((e) => e.right === right);
  } catch {
    return false;
  }
}

/** Право, которое нужно для заполнения формы в режиме «только выбранным». */
const FORM_FILL_RIGHT = { onsite: 'fill', online: 'fill', tutor: 'fill', phenomenon: 'checklist' };
const FORM_CLOSED_MESSAGE = 'Форма пока недоступна. Доступ назначает И.С. Костюкович';
/** «Только выбранным», а человек не вошёл в Пульс (ТЗ 25.12.2026). */
const FORM_LOGIN_MESSAGE = 'Войдите в Пульс, чтобы заполнить чек-лист';

/** Онлайн-урок: «онлайн …» (и прежнее «онлайн») или «просмотр записи»; иначе очный чек-лист (в том числе самоанализ). */
function formIdForGeneral(general) {
  const f = collapse(general && general.visit_format).toLocaleLowerCase('ru').replace(/ё/g, 'е');
  return f.startsWith('онлайн') || f === 'online' || f.startsWith('просмотр записи') ? 'online' : 'onsite';
}

/**
 * Можно ли заполнить форму formId (onsite | online | tutor | phenomenon).
 * Режим «всем» (по умолчанию, и если хранение не читается): можно всем, как раньше.
 * «Только выбранным»: группа аналитики (списки в коде и права кабинета) или запись экрана с нужным правом.
 * Без сессии (публичная ссылка без входа) в режиме «только выбранным» нельзя.
 */
async function formAccessFor(pool, user, formId, now = new Date()) {
  const { canViewSharedVisitChecklistAnalytics, activeSectionEntries } = require('./visit-checklist-analytics-access');
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  let state;
  try {
    const project = await resolveDefaultSharedProject(pool);
    state = projectSectionAccess(project);
  } catch {
    return { mode: 'all', allowed: true };
  }
  const mode = state.modes[formId] === 'selected' ? 'selected' : 'all';
  if (mode === 'all') return { mode, allowed: true };
  if (!user) return { mode, allowed: false };
  if (canViewSharedVisitChecklistAnalytics(user)) return { mode, allowed: true };
  const right = FORM_FILL_RIGHT[formId];
  return { mode, allowed: user.id != null && activeSectionEntries(state, user.id, formId, now).some((e) => e.right === right) };
}

async function lessonReportContext(pool, actor, viaAdminKey) {
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  const project = await resolveDefaultSharedProject(pool);
  if (!project) throw problem(404, 'Нет общего проекта чек-листа');
  const { access } = await lessonReportAccessFor(pool, project, actor, viaAdminKey);
  return { project, access };
}

/** Учётная запись учителя справочника: почта из справочника сотрудников, иначе единственное совпадение ФИО. */
async function teacherAccountResolver(db) {
  const users = (await db.query('SELECT id, email, display_name FROM users')).rows;
  let staff = [];
  try {
    staff = (await db.query('SELECT email, full_name FROM job_description_staff WHERE COALESCE(archived, FALSE) = FALSE')).rows;
  } catch {
    staff = [];
  }
  const byEmail = new Map();
  for (const u of users) {
    const email = collapse(u.email).toLowerCase();
    if (email) byEmail.set(email, u);
  }
  return (teacherName) => {
    const key = personKey(teacherName);
    if (!key) return null;
    const fromStaff = [
      ...new Set(staff.filter((r) => personKey(r.full_name) === key).map((r) => collapse(r.email).toLowerCase()).filter(Boolean)),
    ]
      .map((email) => byEmail.get(email))
      .filter(Boolean);
    const unique = (rows) => [...new Map(rows.map((u) => [String(u.id), u])).values()];
    let hit = unique(fromStaff);
    if (hit.length !== 1) hit = unique(users.filter((u) => personKey(u.display_name) === key));
    if (hit.length !== 1) return null;
    return { user_id: Number(hit[0].id), email: collapse(hit[0].email).toLowerCase() || null };
  };
}

async function readLessonReportRows(db, projectId, opts = {}) {
  const r = await db.query(
    `SELECT teacher_key, published_payload, published_at, staff_email
     FROM lesson_visit_teacher_cards
     WHERE project_id = $1 AND teacher_key LIKE 'lesson-report:%'${opts.sentOnly ? ' AND published_at IS NOT NULL' : ''}`,
    [projectId],
  );
  return r.rows.map((row) => ({
    key: String(row.teacher_key).slice(LESSON_REPORT_KEY_PREFIX.length),
    payload: row.published_payload && typeof row.published_payload === 'object' ? row.published_payload : {},
  }));
}

/** Сведения об отправке без снимка (для списка руководителя и выгрузки). */
function deliveryMeta(d) {
  return {
    id: d.id,
    version: d.version,
    format: d.format,
    fingerprint: d.fingerprint,
    sent_at: d.sent_at,
    sent_by_name: d.sent_by_name || '',
    opened_at: d.opened_at || null,
  };
}

/** Чек-листы урока из запроса: все в основном проекте, один учитель и одна дата, не самоанализ. */
async function lessonRowsFor(db, projectId, directory, responseIds) {
  const ids = [...new Set((Array.isArray(responseIds) ? responseIds : []).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length || ids.length > 20) throw problem(400, 'Не указаны чек-листы урока');
  const rows = (
    await db.query(
      `SELECT id, answers_json, created_at FROM lesson_visit_responses WHERE project_id = $1 AND id = ANY($2::int[]) ORDER BY created_at ASC, id ASC`,
      [projectId, ids],
    )
  ).rows;
  if (rows.length !== ids.length) throw problem(404, 'Урок не найден');
  const infos = rows.map((r) => responseLessonInfo(r.answers_json && r.answers_json.general, directory));
  const first = infos[0];
  if (
    infos.some((i) => i.self) ||
    infos.some((i) => (i.teacherId || i.teacherKey) !== (first.teacherId || first.teacherKey) || i.date !== first.date)
  ) {
    throw problem(400, 'Чек-листы относятся к разным урокам');
  }
  return { rows, info: first, observers: infos.map((i) => i.observer).filter(Boolean) };
}

function validLessonKey(raw) {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key || key.length > 400) throw problem(400, 'Не указан урок');
  return key;
}

/** Строка урока под блокировкой (создаётся при первом обращении). */
async function lockLessonReportRow(tx, projectId, lessonKey, lesson) {
  await tx.query(
    `INSERT INTO lesson_visit_teacher_cards (project_id, teacher_key, status, published_payload, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (project_id, teacher_key) DO NOTHING`,
    [projectId, LESSON_REPORT_KEY_PREFIX + lessonKey, LESSON_REPORT_STATUS, JSON.stringify({ lesson, viewed: {}, deliveries: [] })],
  );
  const row = (
    await tx.query(
      `SELECT published_payload FROM lesson_visit_teacher_cards WHERE project_id = $1 AND teacher_key = $2 FOR UPDATE`,
      [projectId, LESSON_REPORT_KEY_PREFIX + lessonKey],
    )
  ).rows[0];
  const payload = row && row.published_payload && typeof row.published_payload === 'object' ? row.published_payload : {};
  return {
    lesson: { ...(payload.lesson || {}), ...lesson },
    viewed: payload.viewed && typeof payload.viewed === 'object' ? payload.viewed : {},
    deliveries: Array.isArray(payload.deliveries) ? payload.deliveries : [],
  };
}

async function saveLessonReportRow(tx, projectId, lessonKey, payload, recipientEmail) {
  const sent = payload.deliveries.length ? payload.deliveries[0].sent_at : null;
  await tx.query(
    `UPDATE lesson_visit_teacher_cards
     SET published_payload = $3::jsonb, published_at = COALESCE(published_at, $4::timestamptz),
         staff_email = COALESCE($5, staff_email), updated_at = NOW()
     WHERE project_id = $1 AND teacher_key = $2`,
    [projectId, LESSON_REPORT_KEY_PREFIX + lessonKey, JSON.stringify(payload), sent, recipientEmail || null],
  );
}

async function inTransaction(pool, fn) {
  if (typeof pool.connect !== 'function') return fn(pool);
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const out = await fn(tx);
    await tx.query('COMMIT');
    return out;
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    tx.release();
  }
}

/** Уведомление в Пульсе (без почты). */
async function insertPulseNotice(db, { email, title, body, href, payload }) {
  const { allowStaffNotification } = require('./staff-notify-policy');
  const recipient = collapse(email).toLowerCase();
  if (!recipient || !allowStaffNotification({ email: recipient }, 'lesson_visit_notice')) return false;
  await db.query(
    `INSERT INTO jd_notifications (kind, title, body, payload, recipient_staff_id, recipient_email)
     VALUES ($1,$2,$3,$4::jsonb,NULL,$5)`,
    ['lesson_visit_notice', String(title).slice(0, 300), String(body).slice(0, 4000), JSON.stringify({ ...(payload || {}), href }), recipient],
  );
  return true;
}

const dateRu = (iso) => (iso ? iso.split('-').reverse().join('.') : '');

/* ── Раздел руководителя ── */

/**
 * GET раздела: справочник, форма, чек-листы своих кафедр (наши трое: все), статусы уроков и формат.
 * deps: { normalizeDraft, listResponseRows } из lesson-visit-projects (без кругового require).
 */
async function readLessonReportsSection(pool, actor, viaAdminKey, deps, opts = {}) {
  const { project, access } = await lessonReportContext(pool, actor, viaAdminKey);
  if (!access.allowed) throw problem(403, SECTION_CLOSED_MESSAGE);
  await touchSectionSeen(pool, project, actor, 'department_reports');
  const { lessonReportsAllowDepartment: allowDepartment } = require('./visit-checklist-analytics-access');
  // «Скачать Excel кафедры за период» (ТЗ 21.12.2026): одна кафедра; чужая кафедра руководителю закрыта (403).
  const only = collapse(opts.department);
  if (only && !allowDepartment(access, only)) throw problem(403, 'Эта кафедра вам недоступна');
  const lessonReportsAllowDepartment = (a, id) => allowDepartment(a, id) && (!only || String(id) === only);
  const draft = deps.normalizeDraft(project);
  const directory = draft.directory;
  // Уроки не сотрудников в разделы кафедр не входят (ТЗ 25.12.2026).
  const rows = await deps.listResponseRows(pool, project.id, 5000, { nonStaff: 'exclude' });
  // Для Excel кафедры учитель, переведённый на эту кафедру, идёт со всеми уроками (как в «Сводке» аналитики).
  const currentDepartment = new Map((directory.teachers || []).map((t) => [String(t.id), String(t.departmentId || '')]));
  const responses = rows.filter((r) => {
    const info = responseLessonInfo(r.general, directory);
    if (info.self) return false;
    if (only && currentDepartment.get(info.teacherId) === only) return allowDepartment(access, only);
    return lessonReportsAllowDepartment(access, info.departmentId);
  });
  const resolve = await teacherAccountResolver(pool);
  const teacherIds = new Set(responses.map((r) => responseLessonInfo(r.general, directory).teacherId).filter(Boolean));
  const linked = {};
  for (const t of [...(directory.teachers || []), ...(directory.retiredTeachers || [])]) {
    if (teacherIds.has(String(t.id))) linked[String(t.id)] = Boolean(resolve(t.name));
  }
  const stored = await readLessonReportRows(pool, project.id);
  const lessons = {};
  for (const { key, payload } of stored) {
    if (!lessonReportsAllowDepartment(access, payload.lesson && payload.lesson.departmentId)) continue;
    const viewed = payload.viewed || {};
    lessons[key] = {
      viewed_by_me: actor && actor.id != null ? viewed[String(actor.id)] || null : null,
      deliveries: (payload.deliveries || []).map(deliveryMeta),
    };
  }
  // Лист «Посещения коллег»: где учителя своих кафедр были наблюдателями (уроки любых кафедр), только номер учителя и дата.
  const ownTeacherIds = new Map();
  for (const t of directory.teachers || []) {
    const dept = String(t.departmentId || '');
    if (only ? dept === only : allowDepartment(access, dept)) ownTeacherIds.set(personKey(t.name), String(t.id));
  }
  const observerVisits = [];
  for (const r of rows) {
    const info = responseLessonInfo(r.general, directory);
    const id = !info.self && info.observer ? ownTeacherIds.get(personKey(info.observer)) : null;
    if (id && id !== info.teacherId) observerVisits.push({ teacherId: id, date: info.date });
  }
  const settings = lessonReportSettings(project.state_json);
  return {
    project_id: Number(project.id),
    observerVisits,
    access: {
      all: access.all,
      departments: access.departments,
      canSend: access.canSend,
      sendAll: access.sendAll,
      sendDepartments: access.sendDepartments,
      canSetFormat: access.canSetFormat,
    },
    sendingEnabled: lessonReportSending.enabled === true,
    format: settings.format,
    formatLog: access.canSetFormat ? settings.log : undefined,
    checklist: draft.checklist,
    directory,
    responses,
    linkedTeachers: linked,
    lessons,
  };
}

/** Руководитель открыл отчёт: отметка «Просмотрен» (только своему уроку). */
async function markLessonReportViewed(pool, actor, viaAdminKey, body) {
  const { project, access } = await lessonReportContext(pool, actor, viaAdminKey);
  const { lessonReportsAllowDepartment } = require('./visit-checklist-analytics-access');
  const { normalizeDraft } = require('../lesson-visit-projects');
  if (!access.allowed || !actor || actor.id == null) throw problem(403, SECTION_CLOSED_MESSAGE);
  const lessonKey = validLessonKey(body.lesson_key);
  const { info } = await lessonRowsFor(pool, project.id, normalizeDraft(project).directory, body.response_ids);
  if (!lessonReportsAllowDepartment(access, info.departmentId)) throw problem(403, 'Урок другой кафедры');
  return inTransaction(pool, async (tx) => {
    const payload = await lockLessonReportRow(tx, project.id, lessonKey, lessonSummary(info));
    const at = payload.viewed[String(actor.id)] || new Date().toISOString();
    payload.viewed[String(actor.id)] = at;
    await saveLessonReportRow(tx, project.id, lessonKey, payload, null);
    return { ok: true, viewed_at: at };
  });
}

function lessonSummary(info) {
  return {
    teacherId: info.teacherId,
    teacherName: info.teacherName,
    departmentId: info.departmentId,
    date: info.date,
    className: info.className,
    subject: info.subject,
  };
}

/**
 * «Отправить учителю»: только своей кафедре (или трое из списка), после просмотра, в текущем формате.
 * Повтор того же нажатия или отправка без изменений не создаёт второй отправки.
 */
async function sendLessonReport(pool, actor, viaAdminKey, body) {
  if (lessonReportSending.enabled !== true) throw problem(403, TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE);
  const { project, access } = await lessonReportContext(pool, actor, viaAdminKey);
  const { lessonReportsAllowDepartment, lessonReportsCanSendDepartment } = require('./visit-checklist-analytics-access');
  const { normalizeDraft } = require('../lesson-visit-projects');
  if (!access.canSend || !actor || actor.id == null) throw problem(403, 'Отправлять отчёты учителям может руководитель кафедры');
  const lessonKey = validLessonKey(body.lesson_key);
  const requestKey = typeof body.request_key === 'string' ? body.request_key.trim() : '';
  if (!requestKey || requestKey.length > 200) throw problem(400, 'Требуется ключ отправки');
  const directory = normalizeDraft(project).directory;
  const { rows, info, observers } = await lessonRowsFor(pool, project.id, directory, body.response_ids);
  if (!lessonReportsAllowDepartment(access, info.departmentId)) throw problem(403, 'Урок другой кафедры');
  if (!lessonReportsCanSendDepartment(access, info.departmentId)) throw problem(403, 'Отправку учителю по этой кафедре вам не назначали');
  const fingerprint = lessonReportFingerprint(rows);
  return inTransaction(pool, async (tx) => {
    // Формат читается в момент нажатия под блокировкой проекта: переключатель не ломает отправку.
    const fresh = (await tx.query('SELECT state_json FROM lesson_visit_projects WHERE id = $1 FOR SHARE', [project.id])).rows[0];
    const { format } = lessonReportSettings(fresh && fresh.state_json);
    const payload = await lockLessonReportRow(tx, project.id, lessonKey, lessonSummary(info));
    const repeat = payload.deliveries.find((d) => d.request_key === requestKey && d.sent_by_id === Number(actor.id));
    if (repeat) return { ...deliveryMeta(repeat), repeated: true };
    if (!payload.viewed[String(actor.id)]) throw problem(409, 'Сначала просмотрите отчёт');
    if (String(body.fingerprint || '') !== fingerprint) throw problem(409, 'Чек-листы урока изменились. Откройте отчёт заново');
    if (body.format !== format) {
      const error = problem(409, 'Формат отчёта для учителя изменился. Откройте отчёт заново');
      error.details = { format };
      throw error;
    }
    const last = payload.deliveries[payload.deliveries.length - 1];
    if (last && last.fingerprint === fingerprint && last.format === format) return { ...deliveryMeta(last), repeated: true };
    const recipient = (await teacherAccountResolver(tx))(info.teacherName);
    if (!recipient) throw problem(409, 'Учитель не связан с учётной записью');
    const snapshot = sanitizeTeacherLessonReport(body.snapshot, { format, observerNames: observers, teacherName: info.teacherName });
    const { randomUUID: uuid } = require('crypto');
    const delivery = {
      id: uuid(),
      version: payload.deliveries.length + 1,
      format,
      fingerprint,
      response_ids: rows.map((r) => Number(r.id)),
      sent_at: new Date().toISOString(),
      sent_by_id: Number(actor.id),
      sent_by_name: collapse(actor.display_name || actor.full_name || actor.email || ''),
      recipient_user_id: recipient.user_id,
      recipient_email: recipient.email,
      request_key: requestKey,
      opened_at: null,
      snapshot,
    };
    payload.deliveries.push(delivery);
    await saveLessonReportRow(tx, project.id, lessonKey, payload, recipient.email);
    await insertPulseNotice(tx, {
      email: recipient.email,
      title: delivery.version > 1 ? 'Обновлён отчёт по уроку' : 'Новый отчёт по уроку',
      body: `Отчёт по уроку ${dateRu(info.date)} · ${info.className} · ${info.subject} в разделе «Моя обратная связь».`,
      href: `${MY_LESSON_REPORTS_PATH}?report=${encodeURIComponent(delivery.id)}`,
      payload: { lessonReportId: delivery.id },
    });
    return deliveryMeta(delivery);
  });
}

/** Переключатель «Формат отчёта для учителя»: только трое из списка, с журналом. */
async function setLessonReportFormat(pool, actor, viaAdminKey, body) {
  const { project, access } = await lessonReportContext(pool, actor, viaAdminKey);
  if (!access.canSetFormat) throw problem(403, 'Формат отчёта для учителя меняют только трое сотрудников из списка');
  const value = oneOf(body.format, Object.keys(LESSON_REPORT_FORMATS));
  return inTransaction(pool, async (tx) => {
    const row = (await tx.query('SELECT state_json FROM lesson_visit_projects WHERE id = $1 FOR UPDATE', [project.id])).rows[0];
    const settings = lessonReportSettings(row && row.state_json);
    const entry = { at: new Date().toISOString(), by: collapse(actor.display_name || actor.email || access.viewerKey), value };
    const next = { format: value, log: [...settings.log, entry] };
    await tx.query(
      `UPDATE lesson_visit_projects SET state_json = jsonb_set(COALESCE(state_json, '{}'::jsonb), '{teacherReport}', $2::jsonb, true) WHERE id = $1`,
      [project.id, JSON.stringify(next)],
    );
    return { format: value, formatLog: next.log };
  });
}

/* ── Учитель: «Моя обратная связь» ── */

function isRecipient(actor, d) {
  if (!actor) return false;
  const email = collapse(actor.email).toLowerCase();
  return (actor.id != null && Number(d.recipient_user_id) === Number(actor.id)) || Boolean(email && d.recipient_email === email);
}

/** Отчёты, полученные этим учителем (только свои), новые сверху. */
async function readMyLessonReports(pool, actor) {
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  if (!actor) return [];
  const project = await resolveDefaultSharedProject(pool);
  if (!project) return [];
  const out = [];
  for (const { key, payload } of await readLessonReportRows(pool, project.id, { sentOnly: true })) {
    const own = (payload.deliveries || []).filter((d) => isRecipient(actor, d));
    const latest = own.length ? own[own.length - 1].id : null;
    for (const d of own) {
      out.push({
        id: d.id,
        lesson_key: key,
        version: d.version,
        updated: d.version > 1,
        latest: d.id === latest,
        sent_at: d.sent_at,
        opened_at: d.opened_at || null,
        format: d.format,
        report: d.snapshot,
      });
    }
  }
  return out.sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)));
}

/** Учитель открыл свой отчёт: «Открыт учителем» при первом открытии; чужой отчёт не находится. */
async function openMyLessonReport(pool, actor, reportId) {
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  const id = typeof reportId === 'string' ? reportId.trim() : '';
  if (!actor || !id) throw problem(404, 'Отчёт не найден');
  const project = await resolveDefaultSharedProject(pool);
  if (!project) throw problem(404, 'Отчёт не найден');
  const found = (await readLessonReportRows(pool, project.id, { sentOnly: true })).find(({ payload }) =>
    (payload.deliveries || []).some((d) => d.id === id && isRecipient(actor, d)),
  );
  if (!found) throw problem(404, 'Отчёт не найден');
  return inTransaction(pool, async (tx) => {
    const payload = await lockLessonReportRow(tx, project.id, found.key, {});
    const d = payload.deliveries.find((x) => x.id === id && isRecipient(actor, x));
    if (!d) throw problem(404, 'Отчёт не найден');
    if (!d.opened_at) {
      d.opened_at = new Date().toISOString();
      await saveLessonReportRow(tx, project.id, found.key, payload, null);
    }
    return { id: d.id, opened_at: d.opened_at };
  });
}

/** Сводка для меню: есть ли раздел руководителя и сколько новых уроков (новых считает интерфейс). */
async function lessonReportsMenuAccess(pool, actor, viaAdminKey) {
  try {
    const { access } = await lessonReportContext(pool, actor, viaAdminKey);
    return { allowed: access.allowed, all: access.all };
  } catch {
    return { allowed: false, all: false };
  }
}

/**
 * Уведомление руководителям кафедры: наблюдатель отправил чек-лист по уроку кафедры (один раз на урок).
 * Самоанализ не уведомляет. Без почты. Ошибки не мешают сохранению чек-листа.
 */
async function notifyLessonReportLeaders(pool, projectRow, general, directory) {
  try {
    const info = responseLessonInfo(general, directory);
    if (info.self || !info.departmentId || !info.date) return 0;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const leaderIds = await departmentLeaderIds(pool, projectRow, info.departmentId, today);
    if (!leaderIds.length) return 0;
    const users = (await pool.query('SELECT id, email FROM users WHERE id = ANY($1::int[])', [leaderIds])).rows;
    const lessonRef = [info.teacherId || info.teacherKey, info.date, personKey(info.subject), personKey(info.className)].join('|');
    let sent = 0;
    for (const u of users) {
      const email = collapse(u.email).toLowerCase();
      if (!email) continue;
      const dup = await pool.query(
        `SELECT 1 FROM jd_notifications WHERE recipient_email = $1 AND kind = 'lesson_visit_notice' AND payload->>'lessonReportRef' = $2 LIMIT 1`,
        [email, lessonRef],
      );
      if (dup.rows.length) continue;
      if (
        await insertPulseNotice(pool, {
          email,
          title: 'Новый отчёт по уроку кафедры',
          body: `${info.teacherName || 'Учитель'} · ${dateRu(info.date)} · ${info.className} · ${info.subject}. Отчёт в разделе «Отчёты по урокам кафедры».`,
          href: LESSON_REPORT_SECTION_PATH,
          payload: { lessonReportRef: lessonRef },
        })
      )
        sent += 1;
    }
    return sent;
  } catch (err) {
    console.warn('lesson report notice failed', err instanceof Error ? err.message : err);
    return 0;
  }
}

/* ── «Доступ к разделам» (ТЗ 1, 23.12.2026) ── */

const SECTION_ACCESS_LOG_LIMIT = 500;
const SEEN_REFRESH_MS = 60 * 60 * 1000;

/** Запись в state_json.sectionAccess: в транзакции, строка проекта FOR UPDATE, меняется только свой ключ (jsonb_set). */
async function writeSectionAccess(tx, projectId, mutate) {
  const row = (await tx.query('SELECT state_json FROM lesson_visit_projects WHERE id = $1 FOR UPDATE', [projectId])).rows[0];
  if (!row) throw problem(404, 'Нет общего проекта чек-листа');
  const state = projectSectionAccess(row);
  const result = mutate(state);
  if (result === false) return { state, result };
  state.log = state.log.slice(-SECTION_ACCESS_LOG_LIMIT);
  await tx.query(
    `UPDATE lesson_visit_projects SET state_json = jsonb_set(COALESCE(state_json, '{}'::jsonb), '{sectionAccess}', $2::jsonb, true) WHERE id = $1`,
    [projectId, JSON.stringify(state)],
  );
  return { state, result };
}

/** «Последний раз открывал раздел»: не чаще раза в час на сотрудника; ошибка записи раздел не ломает. */
async function touchSectionSeen(pool, project, actor, sectionId) {
  if (!actor || actor.id == null) return;
  const uid = String(Number(actor.id));
  const last = (projectSectionAccess(project).seen[uid] || {})[sectionId];
  if (last && Date.now() - Date.parse(last) < SEEN_REFRESH_MS) return;
  try {
    await inTransaction(pool, (tx) =>
      writeSectionAccess(tx, project.id, (state) => {
        const prev = (state.seen[uid] || {})[sectionId];
        if (prev && Date.now() - Date.parse(prev) < SEEN_REFRESH_MS) return false;
        state.seen[uid] = { ...(state.seen[uid] || {}), [sectionId]: new Date().toISOString() };
        return true;
      }),
    );
  } catch (err) {
    console.warn('section seen not saved', (err && err.code) || (err instanceof Error ? err.message : err));
  }
}

async function usersByIds(db, ids) {
  const list = [...new Set([...ids].map(Number).filter(Number.isFinite))];
  if (!list.length) return new Map();
  const rows = (await db.query('SELECT id, email, display_name FROM users WHERE id = ANY($1::int[])', [list])).rows;
  return new Map(rows.map((u) => [Number(u.id), { id: Number(u.id), email: collapse(u.email).toLowerCase(), name: collapse(u.display_name) }]));
}

/** Люди из списков в коде (трое): видят «Отчёты по урокам кафедры» всегда, экраном не отключаются. */
async function codeListUsers(db) {
  const { VISIT_CHECKLIST_ANALYTICS_PEOPLE, VISIT_DYNAMICS_PERSON_KEYS } = require('./visit-checklist-analytics-access');
  const people = VISIT_CHECKLIST_ANALYTICS_PEOPLE.filter((p) => VISIT_DYNAMICS_PERSON_KEYS.includes(p.key));
  const emails = people.flatMap((p) => p.emails.map((e) => e.toLowerCase()));
  const rows = (await db.query('SELECT id, email, display_name FROM users WHERE lower(email) = ANY($1::text[])', [emails])).rows;
  return people.map((p) => {
    const u = rows.find((r) => p.emails.includes(collapse(r.email).toLowerCase()));
    return { key: p.key, userId: u ? Number(u.id) : null, name: p.display_name, email: u ? collapse(u.email).toLowerCase() : p.emails[0] };
  });
}

/** Прежние назначения руководителей (pulse_v3.leaders и права на кафедру): показываются строкой, здесь не снимаются. */
async function assignedLeaders(db, project) {
  const config = (project.state_json && project.state_json.pulse_v3) || {};
  const toFormId = await departmentIdResolver(db, project);
  const today = require('./visit-checklist-analytics-access').moscowToday();
  const byUser = new Map();
  const add = (userId, departmentId) => {
    const id = Number(userId);
    if (!Number.isFinite(id)) return;
    const set = byUser.get(id) || new Set();
    set.add(departmentId == null ? '' : toFormId(departmentId));
    byUser.set(id, set);
  };
  for (const l of config.leaders || []) {
    if (l && l.valid_from && l.valid_from <= today && (!l.valid_until || l.valid_until > today)) add(l.user_id, l.department_id);
  }
  try {
    const rows = (
      await db.query(
        `SELECT DISTINCT user_id, department_id FROM pulse_visit_report_grants
         WHERE action = ANY($1::text[]) AND department_id IS NOT NULL AND lesson_id IS NULL
           AND valid_from <= now() AND (valid_until IS NULL OR valid_until > now())`,
        [DEPARTMENT_GRANT_ACTIONS],
      )
    ).rows;
    for (const r of rows) add(r.user_id, r.department_id);
  } catch {
    /* нет таблицы прав */
  }
  return [...byUser.entries()].map(([userId, set]) => ({ userId, departments: [...set].filter(Boolean) }));
}

const searchKey = (v) => collapse(v).toLocaleLowerCase('ru').replace(/ё/g, 'е');

/** Поиск сотрудника по фамилии (от двух букв, до 20 результатов): только управляющему. */
async function searchSectionAccessStaff(db, rawQuery) {
  const q = searchKey(rawQuery);
  if (q.length < 2) throw problem(400, 'Введите не меньше двух букв фамилии');
  if (q.length > 80) throw problem(400, 'Слишком длинный запрос');
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = (
    await db.query(
      `SELECT id, email, display_name FROM users
       WHERE replace(lower(COALESCE(display_name, '')), 'ё', 'е') LIKE $1 ESCAPE '\\'
       ORDER BY display_name, id LIMIT 20`,
      [like],
    )
  ).rows;
  const people = rows.map((u) => ({ id: Number(u.id), name: collapse(u.display_name), email: collapse(u.email).toLowerCase() }));
  const count = new Map();
  for (const p of people) count.set(personKey(p.name), (count.get(personKey(p.name)) || 0) + 1);
  return people.map((p) => ({ ...p, twoAccounts: (count.get(personKey(p.name)) || 0) > 1 }));
}

const DYNAMICS_NEEDS_ANALYTICS_MESSAGE = 'Вкладка «Динамика» находится внутри аналитики посещений, у сотрудника нет к ней доступа';

/** Почему запись экрана не действует: нет назначения / срок закончился / срок ещё не начался (activeReason: запись есть, но не подошла). */
function entryReason(state, sectionId, userId, activeReason = 'нет назначения') {
  const { sectionEntryState } = require('./visit-checklist-analytics-access');
  const states = state.entries.filter((e) => e.section === sectionId && e.userId === userId).map((e) => sectionEntryState(e));
  if (states.includes('active')) return activeReason;
  if (states.includes('expired')) return 'срок закончился';
  if (states.includes('pending')) return 'срок ещё не начался';
  return 'нет назначения';
}

/** «Проверка сотрудника»: решение по «Отчётам по урокам кафедры» из той же функции, что открывает раздел. */
async function checkSectionAccessStaff(db, project, rawUserId) {
  const { SECTION_ACCESS_SECTIONS } = require('./visit-checklist-analytics-access');
  const userId = Number(rawUserId);
  if (!Number.isInteger(userId) || userId <= 0) throw problem(400, 'Не выбран сотрудник');
  const user = (await usersByIds(db, [userId])).get(userId);
  if (!user) throw problem(404, 'Сотрудник не найден');
  const state = projectSectionAccess(project);
  const departments = new Map(formDepartments().map((d) => [d.id, d.name]));
  const { access } = await lessonReportAccessFor(db, project, { id: user.id, email: user.email, display_name: user.name }, false);
  const sees = [];
  const notSees = [];
  for (const section of SECTION_ACCESS_SECTIONS) {
    if (section.id === 'department_reports') {
      if (access.allowed) {
        const where = access.all ? 'все кафедры' : access.departments.map((id) => departments.get(id) || id).join(', ');
        sees.push({ section: section.id, title: section.title, detail: access.viewerKey ? 'всегда, список в коде' : where });
        continue;
      }
      notSees.push({ section: section.id, title: section.title, reason: entryReason(state, section.id, userId, 'кафедра не найдена') });
      continue;
    }
    if (section.id === 'dynamics') {
      const dyn = dynamicsAccessFor(project, { id: user.id, email: user.email, display_name: user.name }, false);
      if (dyn.allowed) {
        sees.push({ section: section.id, title: section.title, detail: dyn.byCode ? 'всегда, список в коде' : 'просмотр' });
        continue;
      }
      notSees.push({
        section: section.id,
        title: section.title,
        reason: dyn.noAnalytics ? 'нет доступа к аналитике посещений' : entryReason(state, section.id, userId),
      });
      continue;
    }
    if (section.id === 'analytics' || section.id === 'director') {
      const { canViewSharedVisitChecklistAnalytics, canUseDirectorSummary } = require('./visit-checklist-analytics-access');
      const person = { id: user.id, email: user.email, display_name: user.name, permissions: [] };
      const byCode = section.id === 'analytics' ? canViewSharedVisitChecklistAnalytics(person) : canUseDirectorSummary(person);
      const byScreen = state.entries.some((e) => e.section === section.id && e.userId === userId && e.right === 'view' && require('./visit-checklist-analytics-access').sectionEntryState(e) === 'active');
      if (byCode || byScreen) {
        sees.push({ section: section.id, title: section.title, detail: byCode ? 'всегда, список в коде' : 'просмотр' });
        continue;
      }
      notSees.push({ section: section.id, title: section.title, reason: `${entryReason(state, section.id, userId)} (права кабинета здесь не проверяются)` });
      continue;
    }
    if (section.link) {
      notSees.push({ section: section.id, title: section.title, reason: 'доступ настраивается на своём экране', link: section.link });
      continue;
    }
    if (section.modes) {
      const { canViewSharedVisitChecklistAnalytics, activeSectionEntries } = require('./visit-checklist-analytics-access');
      const person = { id: user.id, email: user.email, display_name: user.name, permissions: [] };
      const extra = [];
      if (section.id === 'tutor') {
        const sheets = canViewSharedVisitChecklistAnalytics(person) || activeSectionEntries(state, userId, 'tutor').some((e) => e.right === 'view_sheets');
        extra.push(sheets ? 'листы тьюторов видит' : 'листы тьюторов не видит');
      }
      const fill =
        state.modes[section.id] !== 'selected'
          ? 'форма открыта всем'
          : canViewSharedVisitChecklistAnalytics(person)
            ? 'всегда, список в коде'
            : activeSectionEntries(state, userId, section.id).some((e) => e.right === FORM_FILL_RIGHT[section.id])
              ? 'заполняет'
              : null;
      if (fill) sees.push({ section: section.id, title: section.title, detail: [fill, ...extra].join(', ') });
      else notSees.push({ section: section.id, title: section.title, reason: [`только выбранным: ${entryReason(state, section.id, userId)}`, ...extra].join(', ') });
      continue;
    }
    notSees.push({ section: section.id, title: section.title, reason: 'проверка этого раздела во втором выпуске' });
  }
  return { user, sees, notSees };
}

/**
 * GET экрана «Доступ к разделам»: управляющий и двое наблюдающих; остальным 404.
 * ?q=<фамилия>: поиск сотрудника (только управляющему); ?check=<номер учётной записи>: проверка сотрудника.
 */
async function readSectionAccessScreen(pool, actor, viaAdminKey, query = {}) {
  const { sectionAccessRole, SECTION_ACCESS_SECTIONS, sectionEntryState } = require('./visit-checklist-analytics-access');
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  const role = sectionAccessRole(actor, viaAdminKey);
  if (!role) throw problem(404, 'Not found');
  if (query.q != null) {
    if (role !== 'manager') throw problem(403, 'Искать сотрудников может только И.С. Костюкович');
    return { people: await searchSectionAccessStaff(pool, query.q) };
  }
  const project = await resolveDefaultSharedProject(pool);
  if (!project) throw problem(404, 'Нет общего проекта чек-листа');
  if (query.check != null) return checkSectionAccessStaff(pool, project, query.check);
  const state = projectSectionAccess(project);
  const departments = formDepartments();
  const shown = state.entries.filter((e) => !e.revokedAt);
  const assigned = await assignedLeaders(pool, project);
  const always = await codeListUsers(pool);
  const ids = new Set([...state.entries.flatMap((e) => [e.userId, e.addedBy, e.revokedBy]), ...state.log.map((l) => l.by), ...assigned.map((a) => a.userId)]);
  const users = await usersByIds(pool, ids);
  const who = (id) => (id == null ? null : users.get(Number(id)) || { id: Number(id), name: `Учётная запись ${id}`, email: '' });
  const seenAt = (userId, sectionId) => (state.seen[String(userId)] || {})[sectionId] || null;
  const byId = new Map(state.entries.map((e) => [e.id, e]));
  return {
    role,
    sections: SECTION_ACCESS_SECTIONS.map((s) => ({
      ...s,
      mode: s.modes ? state.modes[s.id] : null,
      people: shown.filter((e) => e.section === s.id && sectionEntryState(e) === 'active').length,
    })),
    departments,
    entries: shown.map((e) => ({
      ...e,
      state: sectionEntryState(e),
      user: who(e.userId),
      addedByName: (who(e.addedBy) || {}).name || null,
      lastOpened: seenAt(e.userId, e.section),
    })),
    always: always.map((p) => ({ section: 'department_reports', ...p, lastOpened: p.userId == null ? null : seenAt(p.userId, 'department_reports') })),
    assigned: assigned.map((a) => ({ section: 'department_reports', user: who(a.userId), departments: a.departments, lastOpened: seenAt(a.userId, 'department_reports') })),
    log: state.log
      .slice(-50)
      .reverse()
      .map((l) => {
        const e = byId.get(l.entryId);
        return { ...l, byName: (who(l.by) || {}).name || null, section: e ? e.section : l.section || null, userName: e ? (who(e.userId) || {}).name : null };
      }),
  };
}

/** PATCH экрана: { action: add | revoke }. Только управляющий; двое наблюдающих 403, остальные 404. */
async function changeSectionAccess(pool, actor, viaAdminKey, body = {}) {
  const { sectionAccessRole, SECTION_ACCESS_SECTIONS, moscowToday } = require('./visit-checklist-analytics-access');
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  const role = sectionAccessRole(actor, viaAdminKey);
  if (!role) throw problem(404, 'Not found');
  if (role !== 'manager' || !actor || actor.id == null) throw problem(403, 'Менять доступ может только И.С. Костюкович');
  const project = await resolveDefaultSharedProject(pool);
  if (!project) throw problem(404, 'Нет общего проекта чек-листа');
  const at = new Date().toISOString();
  const by = Number(actor.id);
  if (body.action === 'add') {
    const section = SECTION_ACCESS_SECTIONS.find((s) => s.id === body.section);
    if (!section) throw problem(400, 'Неизвестный раздел');
    if (!section.configurable) throw problem(400, 'Этот раздел настраивается во втором выпуске');
    const right = oneOf(body.right, (section.rights || []).map((r) => r.id));
    if (!right) throw problem(400, 'Неизвестное право');
    const userId = Number(body.user_id);
    if (!Number.isInteger(userId) || userId <= 0) throw problem(400, 'Не выбран сотрудник');
    if (!(await usersByIds(pool, [userId])).has(userId)) throw problem(404, 'Сотрудник не найден');
    let departments = [];
    if (section.departments) {
      if (body.all_departments === true) departments = null;
      else {
        const known = new Set(formDepartments().map((d) => d.id));
        departments = [...new Set((Array.isArray(body.departments) ? body.departments : []).map((d) => collapse(d)).filter(Boolean))];
        if (!departments.length) throw problem(400, 'Выберите кафедры или «Все кафедры»');
        if (departments.some((d) => !known.has(d))) throw problem(400, 'Кафедра не найдена');
      }
    }
    let until = null;
    if (body.until != null && body.until !== '') {
      until = typeof body.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.until) ? body.until : null;
      if (!until) throw problem(400, 'Неверная дата окончания');
      if (until < moscowToday()) throw problem(400, 'Дата окончания уже прошла');
    }
    const entry = { id: randomUUID(), section: section.id, right, userId, departments, from: at, until, addedBy: by, addedAt: at, revokedBy: null, revokedAt: null };
    // «Динамика» без «Аналитики посещений» не видна: оба раздела открываются только с подтверждением, иначе записи нет.
    const target = (await usersByIds(pool, [userId])).get(userId);
    const person = { id: userId, email: target.email, display_name: target.name, permissions: [] };
    const addAnalytics = section.id === 'dynamics' && !analyticsViewFromState(projectSectionAccess(project), person);
    if (addAnalytics && body.with_analytics !== true) {
      const err = problem(409, DYNAMICS_NEEDS_ANALYTICS_MESSAGE);
      err.details = { needs_analytics: true };
      throw err;
    }
    const analyticsEntry = addAnalytics
      ? { ...entry, id: randomUUID(), section: 'analytics', right: 'view', departments: [] }
      : null;
    await inTransaction(pool, (tx) =>
      writeSectionAccess(tx, project.id, (state) => {
        if (analyticsEntry) {
          state.entries.push(analyticsEntry);
          state.log.push({ at, by, action: 'add', entryId: analyticsEntry.id });
        }
        state.entries.push(entry);
        state.log.push({ at, by, action: 'add', entryId: entry.id });
        return true;
      }),
    );
    return { ok: true, entry, ...(analyticsEntry ? { analyticsEntry } : {}) };
  }
  if (body.action === 'set_mode') {
    const section = SECTION_ACCESS_SECTIONS.find((s) => s.id === body.section && s.modes);
    if (!section) throw problem(400, 'Режим есть только у чек-листов');
    const mode = oneOf(body.mode, ['all', 'selected']);
    if (!mode) throw problem(400, 'Неизвестный режим');
    await inTransaction(pool, (tx) =>
      writeSectionAccess(tx, project.id, (state) => {
        if (state.modes[section.id] === mode) return false;
        state.modes[section.id] = mode;
        state.log.push({ at, by, action: mode === 'all' ? 'mode_all' : 'mode_selected', entryId: null, section: section.id });
        return true;
      }),
    );
    return { ok: true, mode };
  }
  if (body.action === 'revoke') {
    const entryId = typeof body.entry_id === 'string' ? body.entry_id : '';
    const { result } = await inTransaction(pool, (tx) =>
      writeSectionAccess(tx, project.id, (state) => {
        const entry = state.entries.find((e) => e.id === entryId && !e.revokedAt);
        if (!entry) return false;
        entry.revokedAt = at;
        entry.revokedBy = by;
        state.log.push({ at, by, action: 'revoke', entryId });
        return true;
      }),
    );
    if (result === false) throw problem(404, 'Запись не найдена или уже снята');
    return { ok: true };
  }
  throw problem(400, 'Неизвестное действие');
}

/** «Мои разделы» для меню чек-листа: один ответ на все пункты, с номером учётной записи. */
async function mySections(pool, actor, viaAdminKey) {
  const { sectionAccessRole } = require('./visit-checklist-analytics-access');
  const { resolveDefaultSharedProject } = require('./visit-checklist-cloud-snapshot');
  const reports = await lessonReportsMenuAccess(pool, actor, viaAdminKey);
  let dynamics = { allowed: false, byCode: false };
  let projectId = null;
  try {
    const project = await resolveDefaultSharedProject(pool);
    if (project) dynamics = dynamicsAccessFor(project, actor, viaAdminKey);
    if (project) projectId = Number(project.id);
  } catch {
    /* нет проекта: «Динамика» только по ключам в коде, их видит GET проекта */
  }
  const [analytics, director, tutorSheets, ...forms] = await Promise.all([
    sectionViewGranted(pool, actor, viaAdminKey, 'analytics'),
    sectionViewGranted(pool, actor, viaAdminKey, 'director'),
    sectionViewGranted(pool, actor, viaAdminKey, 'tutor', undefined, 'view_sheets'),
    ...Object.keys(FORM_FILL_RIGHT).map((id) => formAccessFor(pool, viaAdminKey ? null : actor, id)),
  ]);
  const formAccess = Object.fromEntries(Object.keys(FORM_FILL_RIGHT).map((id, i) => [id, forms[i]]));
  return {
    user_id: actor && actor.id != null ? Number(actor.id) : null,
    // Номер общего проекта: страница аналитики открывает его тем, кому сводный дашборд группы аналитики закрыт.
    project_id: analytics || director || dynamics.allowed ? projectId : null,
    sections: {
      department_reports: reports,
      dynamics,
      analytics: { allowed: analytics },
      director: { allowed: director },
      tutor_sheets: { allowed: tutorSheets },
      forms: formAccess,
    },
    section_access: sectionAccessRole(actor, viaAdminKey),
  };
}

module.exports = {
  createDeliveryService,
  problem,
  TEACHER_FEEDBACK_SENDING_ENABLED,
  TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE,
  LEGACY_SENDING_CLOSED_MESSAGE,
  LESSON_REPORT_KEY_PREFIX,
  LESSON_REPORT_FORMATS,
  DEFAULT_LESSON_REPORT_FORMAT,
  LESSON_REPORT_SECTION_PATH,
  lessonReportSending,
  teacherDepartmentOn,
  responseLessonInfo,
  lessonReportFingerprint,
  lessonReportSettings,
  sanitizeTeacherLessonReport,
  teacherAccountResolver,
  readLessonReportsSection,
  markLessonReportViewed,
  sendLessonReport,
  setLessonReportFormat,
  readMyLessonReports,
  openMyLessonReport,
  lessonReportsMenuAccess,
  notifyLessonReportLeaders,
  SECTION_CLOSED_MESSAGE,
  lessonReportAccessFor,
  dynamicsAccessFor,
  sectionViewGranted,
  formAccessFor,
  formIdForGeneral,
  FORM_CLOSED_MESSAGE,
  FORM_LOGIN_MESSAGE,
  readSectionAccessScreen,
  changeSectionAccess,
  mySections,
};
