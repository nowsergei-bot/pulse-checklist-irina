// Кабинет учителя PROspeaking.
// Кто слышит записи (решение от 21.12): учитель только в своих группах (назначения те же, что во всём модуле:
// lib/groups.cjs), data_admin во всех текущих группах. Завуч и заведующая без своей группы записей не слышат.
// Ручная проверка совпадений и запуск загрузки: только data_admin.

const { teacherGroupIds, rosterAtSql } = require('../lib/groups.cjs');
const { authorName } = require('../roster-import.cjs');
const { readConfig } = require('./config.cjs');
const { fetchMedia, ProspeakingError } = require('./client.cjs');
const { REASONS, buildIndex, matchProfile } = require('./match.cjs');
const { EGE_NAMES } = require('./tasks.cjs');
const { runSync, pulseStudents } = require('./sync.cjs');

const NO_STORE = { 'Cache-Control': 'no-store' };
const ok = (body) => ({ status: 200, headers: NO_STORE, body });
const fail = (status, error, message) => ({ status, headers: NO_STORE, body: message ? { error, message } : { error } });
const notFound = () => fail(404, 'not_found');
const forbidden = () => fail(403, 'forbidden');

const MEDIA_MESSAGES = {
  media_gone: [410, 'Файл больше не хранится в PROspeaking'],
  media_closed: [502, 'PROspeaking не отдал файл: ссылка закрыта или устарела'],
  media_address: [502, 'Файл лежит на сервере, которого нет в списке разрешённых'],
  media_type: [502, 'PROspeaking прислал файл другого вида'],
  media_size: [502, 'Файл слишком большой'],
  unavailable: [502, 'PROspeaking сейчас не отвечает, попробуйте позже'],
};

// Какие части раздела показывать во вкладках.
function visible(caps, config = readConfig()) {
  return config.enabled ? { groups: Boolean(caps.editOwnGroups || caps.manage), admin: Boolean(caps.manage) } : null;
}

const CURRENT_GROUP = "g.archived_at IS NULL AND g.academic_year_id IN (SELECT y.id FROM pulse_read.academic_years y WHERE y.is_current)";

// Группы, где пользователь может слушать: data_admin все текущие, учитель свои.
async function canListen(db, userId, caps, groupId) {
  if (caps.manage) return (await db.query(`SELECT 1 FROM pulse_read.groups g WHERE g.id = $1 AND ${CURRENT_GROUP} LIMIT 1`, [groupId])).rows.length > 0;
  return caps.editOwnGroups && (await teacherGroupIds(db, userId)).includes(groupId);
}

async function groupList(db, userId, caps) {
  const own = caps.editOwnGroups ? await teacherGroupIds(db, userId) : [];
  const rows = (await db.query(
    `SELECT g.id, coalesce(g.title, g.code) AS title, g.parallel, g.campus = 'digital' AS digital,
            count(DISTINCT r.student_id)::int AS students,
            count(DISTINCT l.student_id) FILTER (WHERE t.id IS NOT NULL)::int AS with_attempts,
            max(coalesce(t.finished_at, t.started_at)) AS last_at
     FROM pulse_read.groups g
     LEFT JOIN LATERAL ${rosterAtSql('g.id', 'current_date')} r ON true
     LEFT JOIN monitoring.prospeaking_links l ON l.student_id = r.student_id AND l.status = 'linked'
     LEFT JOIN monitoring.prospeaking_attempts t ON t.external_id = l.external_id
     WHERE g.id = ANY($1::int[]) OR ($2 AND ${CURRENT_GROUP})
     GROUP BY g.id, g.title, g.code, g.parallel, g.campus
     ORDER BY g.parallel NULLS LAST, g.campus = 'digital', coalesce(g.title, g.code)`,
    [own, Boolean(caps.manage)],
  )).rows;
  const state = (await db.query('SELECT last_success_at FROM monitoring.prospeaking_state WHERE id = 1')).rows[0];
  return ok({ groups: rows.map(g => ({ ...g, id: Number(g.id), own: own.includes(Number(g.id)) })), updated_at: state ? state.last_success_at : null });
}

async function groupInfo(db, groupId) {
  const g = (await db.query("SELECT id, coalesce(title, code) AS title, parallel, campus = 'digital' AS digital FROM pulse_read.groups WHERE id = $1", [groupId])).rows[0];
  return g && { ...g, id: Number(g.id) };
}

async function groupPage(db, groupId) {
  const students = (await db.query(
    `SELECT s.id, s.full_name, count(t.id)::int AS attempts, max(coalesce(t.finished_at, t.started_at)) AS last_at
     FROM (SELECT DISTINCT ON (st.id) st.id, st.full_name FROM ${rosterAtSql('$1', 'current_date')} r
           JOIN pulse_read.students st ON st.id = r.student_id ORDER BY st.id, st.full_name) s
     LEFT JOIN monitoring.prospeaking_links l ON l.student_id = s.id AND l.status = 'linked'
     LEFT JOIN monitoring.prospeaking_attempts t ON t.external_id = l.external_id
     GROUP BY s.id, s.full_name ORDER BY s.full_name`,
    [groupId],
  )).rows;
  return ok({ group: await groupInfo(db, groupId), students: students.map(s => ({ ...s, id: Number(s.id) })) });
}

async function studentInGroup(db, groupId, studentId) {
  const r = await db.query(
    `SELECT s.id, s.full_name FROM ${rosterAtSql('$1', 'current_date')} r JOIN pulse_read.students s ON s.id = r.student_id WHERE s.id = $2 LIMIT 1`,
    [groupId, studentId],
  );
  return r.rows[0] ? { id: Number(r.rows[0].id), full_name: r.rows[0].full_name } : null;
}

const ATTEMPT_FIELDS = 't.id, t.kind, t.variant_title, t.exam_type, t.started_at, t.finished_at';
const attemptOut = (t) => ({
  id: Number(t.id), kind: t.kind, variant: t.variant_title, exam_type: t.exam_type,
  date: t.finished_at || t.started_at, finished: Boolean(t.finished_at),
});

async function studentPage(db, groupId, student) {
  const rows = (await db.query(
    `SELECT ${ATTEMPT_FIELDS}, count(a.id) FILTER (WHERE a.audio_url IS NOT NULL)::int AS records
     FROM monitoring.prospeaking_attempts t
     JOIN monitoring.prospeaking_links l ON l.external_id = t.external_id AND l.status = 'linked' AND l.student_id = $1
     LEFT JOIN monitoring.prospeaking_answers a ON a.attempt_id = t.id
     GROUP BY t.id ORDER BY coalesce(t.finished_at, t.started_at) DESC NULLS LAST, t.id DESC`,
    [student.id],
  )).rows;
  return ok({ group: await groupInfo(db, groupId), student, attempts: rows.map(t => ({ ...attemptOut(t), records: t.records })) });
}

// Состояние ответа: ready (запись есть), expired (ответ был, но PROspeaking запись уже не отдаёт), none (ответа нет).
async function attemptPage(db, config, groupId, student, attemptId) {
  const attempt = (await db.query(
    `SELECT ${ATTEMPT_FIELDS} FROM monitoring.prospeaking_attempts t
     JOIN monitoring.prospeaking_links l ON l.external_id = t.external_id AND l.status = 'linked' AND l.student_id = $1
     WHERE t.id = $2`,
    [student.id, attemptId],
  )).rows[0];
  if (!attempt) return notFound();
  const rows = (await db.query(
    `SELECT a.id, a.task_number, a.task_title, a.created_at, a.audio_url IS NOT NULL AS ready, k.id AS task,
            k.description, k.body, k.questions, jsonb_array_length(k.images) AS images, k.audio IS NOT NULL AS has_audio,
            jsonb_array_length(k.audio_questions) AS audio_questions
     FROM monitoring.prospeaking_answers a LEFT JOIN monitoring.prospeaking_tasks k ON k.id = a.task_id
     WHERE a.attempt_id = $1 ORDER BY a.task_number NULLS LAST, a.created_at, a.id`,
    [attemptId],
  )).rows;
  const ege = attempt.exam_type === 'use';
  const answers = rows.map(a => ({
    id: Number(a.id), number: a.task_number, title: (ege && EGE_NAMES[a.task_number]) || a.task_title || null,
    created_at: a.created_at, state: a.ready ? 'ready' : 'expired',
    // Вместо адресов файлов только их количество: содержимое браузер просит у сервера Пульса.
    task: a.task ? { description: a.description, text: a.body, questions: a.questions, images: a.images, audio: a.has_audio, audio_questions: a.audio_questions } : null,
  }));
  // В экзамене ЕГЭ всегда четыре задания: пропущенное видно строкой «Нет записи».
  if (ege && attempt.kind === 'exam') {
    for (const n of [1, 2, 3, 4]) {
      if (!answers.some(a => a.number === n)) answers.push({ id: null, number: n, title: EGE_NAMES[n], created_at: null, state: 'none', task: null });
    }
    answers.sort((a, b) => (a.number || 9) - (b.number || 9));
  }
  return ok({ group: await groupInfo(db, groupId), student, attempt: attemptOut(attempt), answers, audio_enabled: config.audioEnabled });
}

// Ответ отдаётся только после проверки: доступ к группе, ученик в этой группе сейчас, ответ этого ученика.
const ANSWER_IN_GROUP = `FROM monitoring.prospeaking_answers a
     JOIN monitoring.prospeaking_attempts t ON t.id = a.attempt_id
     JOIN monitoring.prospeaking_links l ON l.external_id = t.external_id AND l.status = 'linked'
     LEFT JOIN monitoring.prospeaking_tasks k ON k.id = a.task_id
     WHERE a.id = $2 AND l.student_id IN (SELECT r.student_id FROM ${rosterAtSql('$1', 'current_date')} r)`;

async function sendMedia(config, fetch, url, kind) {
  try {
    const file = await fetchMedia({ config, fetch, url, kind });
    return ok({ media_type: file.mediaType, content_base64: file.content.toString('base64') });
  } catch (e) {
    if (!(e instanceof ProspeakingError)) throw e;
    const [status, message] = MEDIA_MESSAGES[e.code] || MEDIA_MESSAGES.unavailable;
    return fail(status, e.code, message);
  }
}

async function answerAudio(db, config, fetch, groupId, answerId) {
  const row = (await db.query(`SELECT a.audio_url ${ANSWER_IN_GROUP}`, [groupId, answerId])).rows[0];
  if (!row) return notFound();
  if (!row.audio_url) return fail(410, 'media_gone', 'Запись больше не хранится в PROspeaking');
  if (!config.audioEnabled) return fail(503, 'audio_off', 'Прослушивание пока не включено');
  return sendMedia(config, fetch, row.audio_url, 'audio');
}

// Файлы задания: картинка, вступление интервью, вопрос интервью. Права те же, что у ответа.
async function taskFile(db, config, fetch, groupId, answerId, what, n) {
  const row = (await db.query(`SELECT k.images, k.audio, k.audio_questions ${ANSWER_IN_GROUP}`, [groupId, answerId])).rows[0];
  if (!row) return notFound();
  const url = what === 'intro' ? (n === 0 && row.audio) : ((what === 'images' ? row.images : row.audio_questions) || [])[n];
  return url ? sendMedia(config, fetch, url, what === 'images' ? 'image' : 'audio') : notFound();
}

async function adminPage(db, config) {
  const state = (await db.query(
    'SELECT last_success_at, last_full_at, running_since, last_error, last_error_at, counts FROM monitoring.prospeaking_state WHERE id = 1',
  )).rows[0];
  const rows = (await db.query(
    `SELECT external_id, status, how, reason, student_id, profile_name, profile_class, profile_school, decided_by_name, decided_at
     FROM monitoring.prospeaking_links ORDER BY profile_name NULLS LAST, external_id`,
  )).rows;
  const students = await pulseStudents(db);
  const byId = new Map(students.map(s => [s.id, s]));
  const index = buildIndex(students);
  const person = (sid) => { const s = byId.get(Number(sid)); return s ? { id: s.id, full_name: s.full_name, cls: s.cls } : null; };
  const pending = [];
  const linked = [];
  const rejected = [];
  for (const r of rows) {
    const base = { external_id: Number(r.external_id), decided_at: r.decided_at, decided_by: r.decided_by_name };
    if (r.status === 'linked') { linked.push({ ...base, how: r.how, student: person(r.student_id) }); continue; }
    const profile = { name: r.profile_name, cls: r.profile_class, school: r.profile_school };
    if (r.status === 'rejected') { rejected.push({ ...base, profile }); continue; }
    const m = matchProfile({ ...profile, complete: Boolean(r.profile_name && r.profile_name.includes(' ')) }, index);
    const candidates = m.studentId ? [m.studentId] : m.candidates;
    pending.push({ ...base, profile, reason: REASONS[r.reason] || '', candidates: candidates.map(person).filter(Boolean) });
  }
  return ok({ key_set: Boolean(config.apiKey), audio_enabled: config.audioEnabled, state, pending, linked, rejected });
}

// Решение по учётной записи. После привязки нужна полная загрузка: в PROspeaking анкета не менялась,
// и updated_since старые попытки этого ученика не вернёт.
async function decideLink(db, user, userId, externalId, action, data) {
  const name = await authorName(db, user, userId);
  let r;
  if (action === 'confirm') {
    const studentId = Number(data.student_id);
    if (!Number.isInteger(studentId)) return fail(400, 'bad_request', 'Выберите ученика');
    const exists = (await db.query('SELECT 1 FROM pulse_read.students WHERE id = $1 LIMIT 1', [studentId])).rows.length;
    if (!exists) return fail(400, 'bad_request', 'Такого ученика нет в Пульсе');
    r = await db.query(
      `WITH l AS (
         UPDATE monitoring.prospeaking_links SET status = 'linked', student_id = $2, how = 'manual', reason = NULL,
           profile_name = NULL, profile_class = NULL, profile_school = NULL, decided_by = $3, decided_by_name = $4, decided_at = now()
         WHERE external_id = $1 AND status <> 'linked' RETURNING 1
       ), s AS (UPDATE monitoring.prospeaking_state SET needs_full = true WHERE id = 1 AND EXISTS (SELECT 1 FROM l))
       SELECT 1 FROM l`,
      [externalId, studentId, userId, name],
    );
  } else if (action === 'reject') {
    r = await db.query(
      `UPDATE monitoring.prospeaking_links SET status = 'rejected', reason = NULL, how = 'manual', decided_by = $2, decided_by_name = $3, decided_at = now()
       WHERE external_id = $1 AND status = 'pending' RETURNING 1`,
      [externalId, userId, name],
    );
  } else {
    // Снять связь: ответы удаляются из Пульса, запись возвращается на ручную проверку и сама не привязывается.
    r = await db.query(
      `WITH l AS (
         UPDATE monitoring.prospeaking_links SET status = 'pending', student_id = NULL, how = NULL, reason = 'unlinked',
           decided_by = $2, decided_by_name = $3, decided_at = now()
         WHERE external_id = $1 AND status <> 'pending' RETURNING external_id
       ), d AS (DELETE FROM monitoring.prospeaking_attempts t USING l WHERE t.external_id = l.external_id),
       s AS (UPDATE monitoring.prospeaking_state SET needs_full = true WHERE id = 1 AND EXISTS (SELECT 1 FROM l))
       SELECT 1 FROM l`,
      [externalId, userId, name],
    );
  }
  if (!r.rows.length) return fail(409, 'conflict', 'Запись уже изменилась, обновите страницу');
  return ok({ done: true });
}

async function route({ db, user, userId, caps, path, method, data, config = readConfig(), fetch = globalThis.fetch }) {
  if (!config.enabled) return notFound();
  if (path === '/admin' || path.startsWith('/admin/')) {
    if (!caps.manage) return forbidden();
    if (path === '/admin' && method === 'GET') return adminPage(db, config);
    if (method !== 'POST') return fail(405, 'method_not_allowed');
    if (path === '/admin/sync') return { headers: NO_STORE, ...(await runSync({ db, config, fetch })) };
    const m = path.match(/^\/admin\/links\/(\d{1,15})\/(confirm|reject|unlink)$/);
    return m ? decideLink(db, user, userId, Number(m[1]), m[2], data) : notFound();
  }
  if (!caps.editOwnGroups && !caps.manage) return forbidden();
  if (method !== 'GET') return fail(405, 'method_not_allowed');
  if (path === '/groups') return groupList(db, userId, caps);
  const m = path.match(/^\/groups\/(\d{1,9})(?:\/(.+))?$/);
  if (!m) return notFound();
  const groupId = Number(m[1]);
  if (!(await canListen(db, userId, caps, groupId))) return forbidden();
  if (!m[2]) return groupPage(db, groupId);
  const audio = m[2].match(/^answers\/(\d{1,15})\/audio$/);
  if (audio) return answerAudio(db, config, fetch, groupId, Number(audio[1]));
  const file = m[2].match(/^answers\/(\d{1,15})\/task\/(images|intro|questions)\/(\d{1,2})$/);
  if (file) return taskFile(db, config, fetch, groupId, Number(file[1]), file[2], Number(file[3]));
  const s = m[2].match(/^students\/(\d{1,9})(?:\/attempts\/(\d{1,15}))?$/);
  if (!s) return notFound();
  const student = await studentInGroup(db, groupId, Number(s[1]));
  if (!student) return notFound();
  return s[2] ? attemptPage(db, config, groupId, student, Number(s[2])) : studentPage(db, groupId, student);
}

module.exports = { route, visible };
