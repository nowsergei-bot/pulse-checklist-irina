// Загрузка из PROspeaking. Сначала читаются все страницы, затем всё записывается одним запросом SQL:
// при сбое в любой точке прежние данные и отметка updated_since остаются как были.

const { fetchStudents, ProspeakingError } = require('./client.cjs');
const { buildIndex, isOurSchool, matchProfile, profileOf } = require('./match.cjs');
const { taskContent, taskNumber } = require('./tasks.cjs');

const OVERLAP_MS = 10 * 60 * 1000;             // запас на расхождение часов серверов
const FULL_EVERY_MS = 24 * 60 * 60 * 1000;     // раз в сутки полная загрузка: истёкшие записи не меняют updated_at
const STUCK = '30 minutes';

async function pulseStudents(db) {
  const cols = (await db.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'pulse_read' AND table_name IN ('students', 'classes')`,
  )).rows;
  const has = (t, c) => cols.some(r => r.table_name === t && r.column_name === c);
  const label = ['code_display', 'title', 'name', 'code'].find(c => has('classes', c));
  const withClass = has('students', 'class_id') && has('classes', 'id') && label;
  const rows = (await db.query(
    withClass
      ? `SELECT DISTINCT ON (s.id) s.id, s.full_name, c.${label} AS cls
         FROM pulse_read.students s LEFT JOIN pulse_read.classes c ON c.id = s.class_id
         WHERE s.full_name IS NOT NULL ORDER BY s.id, c.${label} NULLS LAST`
      : 'SELECT DISTINCT ON (id) id, full_name, NULL AS cls FROM pulse_read.students WHERE full_name IS NOT NULL ORDER BY id',
  )).rows;
  return rows.map(r => ({ id: Number(r.id), full_name: r.full_name, cls: r.cls }));
}

const iso = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ProspeakingError('bad_response');
  return d.toISOString();
};
const id = (v) => {
  if (!Number.isSafeInteger(v)) throw new ProspeakingError('bad_response');
  return v;
};
const text = (v, max = 300) => (v === null || v === undefined ? null : String(v).slice(0, max));

// Новые решения по учётным записям. Сделанные раньше связи не пересматриваются: ключ связи номер, а не имя.
function decide(rows, links, students) {
  const index = buildIndex(students);
  const known = new Map(links.map(l => [Number(l.external_id), l]));
  const taken = new Map();
  for (const l of links) if (l.status === 'linked') taken.set(Number(l.student_id), Number(l.external_id));
  const out = [];
  const wanted = new Map();
  let skipped = 0;
  for (const row of rows) {
    const old = known.get(row.id);
    if (old && old.status !== 'pending') continue;
    const profile = profileOf(row);
    const found = matchProfile(profile, index);
    // Чужая школа не загружается совсем. Пустая школа: только если похожий ученик в Пульсе есть.
    const ours = profile.school ? isOurSchool(profile.school) : Boolean(found.candidates && found.candidates.length);
    if (!ours) { if (!old) skipped += 1; else out.push({ row, profile, drop: true }); continue; }
    const locked = old && old.reason === 'unlinked';
    const d = { row, profile, studentId: locked ? null : found.studentId || null, reason: locked ? 'unlinked' : found.reason || null };
    if (d.studentId) wanted.set(d.studentId, (wanted.get(d.studentId) || 0) + 1);
    out.push(d);
  }
  // Две учётные записи на одного ученика: ни одну не привязываем сами.
  for (const d of out) {
    if (d.studentId && (taken.has(d.studentId) || wanted.get(d.studentId) > 1)) { d.studentId = null; d.reason = 'account'; }
  }
  return { decisions: out, skipped };
}

const SAVE_SQL = `
WITH input AS (SELECT $1::jsonb AS j),
dropped AS (
  DELETE FROM monitoring.prospeaking_links l USING input, jsonb_array_elements_text(input.j->'drop') x
  WHERE l.external_id = x::bigint AND l.status = 'pending' RETURNING 1
), links AS (
  INSERT INTO monitoring.prospeaking_links (external_id, student_id, status, how, reason, profile_name, profile_class, profile_school)
  SELECT x.external_id, x.student_id, x.status, x.how, x.reason, x.profile_name, x.profile_class, x.profile_school
  FROM input, jsonb_to_recordset(input.j->'links') AS x(external_id bigint, student_id integer, status text, how text, reason text,
    profile_name text, profile_class text, profile_school text)
  ON CONFLICT (external_id) DO UPDATE SET student_id = EXCLUDED.student_id, status = EXCLUDED.status, how = EXCLUDED.how,
    reason = EXCLUDED.reason, profile_name = EXCLUDED.profile_name, profile_class = EXCLUDED.profile_class,
    profile_school = EXCLUDED.profile_school, decided_at = now()
  WHERE monitoring.prospeaking_links.status = 'pending'
  RETURNING 1
), attempts AS (
  INSERT INTO monitoring.prospeaking_attempts AS t (id, external_id, kind, variant_id, variant_title, exam_type, started_at, finished_at, updated_at)
  SELECT x.id, x.external_id, x.kind, x.variant_id, x.variant_title, x.exam_type, x.started_at, x.finished_at, x.updated_at
  FROM input, jsonb_to_recordset(input.j->'attempts') AS x(id bigint, external_id bigint, kind text, variant_id bigint, variant_title text,
    exam_type text, started_at timestamptz, finished_at timestamptz, updated_at timestamptz)
  ON CONFLICT (id) DO UPDATE SET external_id = EXCLUDED.external_id, kind = EXCLUDED.kind, variant_id = EXCLUDED.variant_id,
    variant_title = EXCLUDED.variant_title, exam_type = EXCLUDED.exam_type, started_at = EXCLUDED.started_at,
    finished_at = EXCLUDED.finished_at, updated_at = EXCLUDED.updated_at
  WHERE EXCLUDED.updated_at >= t.updated_at
  RETURNING 1
), answers AS (
  INSERT INTO monitoring.prospeaking_answers AS a (id, attempt_id, task_id, task_type, task_title, task_number, audio_url, created_at, updated_at)
  SELECT x.id, x.attempt_id, x.task_id, x.task_type, x.task_title, x.task_number, x.audio_url, x.created_at, x.updated_at
  FROM input, jsonb_to_recordset(input.j->'answers') AS x(id bigint, attempt_id bigint, task_id bigint, task_type text, task_title text,
    task_number smallint, audio_url text, created_at timestamptz, updated_at timestamptz)
  ON CONFLICT (id) DO UPDATE SET attempt_id = EXCLUDED.attempt_id, task_id = EXCLUDED.task_id, task_type = EXCLUDED.task_type,
    task_title = EXCLUDED.task_title, task_number = EXCLUDED.task_number, audio_url = EXCLUDED.audio_url,
    created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at
  WHERE EXCLUDED.updated_at >= a.updated_at
  RETURNING 1
), tasks AS (
  INSERT INTO monitoring.prospeaking_tasks AS k (id, description, body, questions, images, audio, audio_questions)
  SELECT x.id, x.description, x.body, x.questions, x.images, x.audio, x.audio_questions
  FROM input, jsonb_to_recordset(input.j->'tasks') AS x(id bigint, description text, body text, questions jsonb, images jsonb, audio text, audio_questions jsonb)
  ON CONFLICT (id) DO UPDATE SET description = EXCLUDED.description, body = EXCLUDED.body, questions = EXCLUDED.questions,
    images = EXCLUDED.images, audio = EXCLUDED.audio, audio_questions = EXCLUDED.audio_questions
  WHERE k IS DISTINCT FROM EXCLUDED
  RETURNING 1
)
UPDATE monitoring.prospeaking_state s SET
  synced_through = $2::timestamptz, last_success_at = now(), last_full_at = CASE WHEN $3 THEN now() ELSE s.last_full_at END,
  running_since = NULL, last_error = NULL, last_error_at = NULL, counts = $4::jsonb
WHERE s.id = 1 AND s.running_since = $5::timestamptz
RETURNING (SELECT count(*) FROM links)::int AS links, (SELECT count(*) FROM attempts)::int AS attempts,
  (SELECT count(*) FROM answers)::int AS answers, (SELECT count(*) FROM dropped)::int AS dropped`;

function collect(rows, decisions, links) {
  const linked = new Set(links.filter(l => l.status === 'linked').map(l => Number(l.external_id)));
  const input = { drop: [], links: [], attempts: [], answers: [], tasks: [] };
  for (const d of decisions) {
    if (d.drop) { input.drop.push(d.row.id); continue; }
    if (d.studentId) linked.add(d.row.id);
    input.links.push({
      external_id: d.row.id, student_id: d.studentId, status: d.studentId ? 'linked' : 'pending', how: d.studentId ? 'auto' : null, reason: d.reason,
      // После привязки анкета в Пульсе не нужна: дальше работает номер.
      profile_name: d.studentId ? null : d.profile.name, profile_class: d.studentId ? null : d.profile.cls, profile_school: d.studentId ? null : d.profile.school,
    });
  }
  // Попытки и ответы сохраняются только у привязанных учеников.
  const attempts = new Map();
  const answers = new Map();
  const tasks = new Map();
  for (const row of rows) {
    if (!linked.has(row.id)) continue;
    for (const a of row.attempts || []) {
      attempts.set(id(a.id), {
        id: a.id, external_id: row.id, kind: text(a.type, 40), variant_id: a.variant_id ?? null, variant_title: text(a.variant_title),
        exam_type: text(a.exam_type, 40), started_at: iso(a.started_at), finished_at: iso(a.finished_at), updated_at: iso(a.updated_at || a.finished_at || a.started_at || row.updated_at),
      });
      for (const w of a.answers || []) {
        if (w.task) tasks.set(id(w.task.id), taskContent(w.task));
        answers.set(id(w.id), {
          id: w.id, attempt_id: a.id, task_id: w.task_id ?? (w.task ? w.task.id : null), task_type: text(w.task && w.task.type, 60), task_title: text(w.task && w.task.title),
          task_number: taskNumber(a.exam_type, w.task), audio_url: w.audio_url ? String(w.audio_url) : null,
          created_at: iso(w.created_at), updated_at: iso(w.updated_at || w.created_at || a.updated_at),
        });
      }
    }
  }
  input.attempts = [...attempts.values()];
  input.answers = [...answers.values()];
  input.tasks = [...tasks.values()];
  if (input.attempts.some(a => !a.updated_at) || input.answers.some(a => !a.updated_at)) throw new ProspeakingError('bad_response');
  return input;
}

async function runSync({ db, config, fetch, now = () => new Date(), retryMs }) {
  if (!config.baseUrl) return { status: 503, body: { error: 'no_base_url', message: 'Адрес PROspeaking на сервере не задан' } };
  if (!config.apiKey) return { status: 503, body: { error: 'no_key', message: 'Ключ PROspeaking на сервере не задан' } };
  // Одна загрузка за раз; зависшая дольше 30 минут не мешает следующей.
  // needs_full снимается при старте: если связь подтвердят во время загрузки, отметка появится снова и не потеряется.
  const started = (await db.query(
    `WITH old AS (
       SELECT needs_full OR running_since IS NOT NULL AS was_full FROM monitoring.prospeaking_state
       WHERE id = 1 AND (running_since IS NULL OR running_since < now() - interval '${STUCK}') FOR UPDATE
     )
     UPDATE monitoring.prospeaking_state s SET running_since = date_trunc('milliseconds', clock_timestamp()), needs_full = false
     FROM old WHERE s.id = 1
     RETURNING s.running_since, s.synced_through, s.last_full_at, old.was_full AS needs_full`,
  )).rows[0];
  if (!started) return { status: 409, body: { error: 'running', message: 'Загрузка уже идёт' } };
  const startedAt = now();
  try {
    const students = await pulseStudents(db);
    const links = (await db.query('SELECT external_id, student_id, status, reason, profile_name, profile_class, profile_school FROM monitoring.prospeaking_links')).rows;
    // Ученика завели или перевели в Пульсе: анкета теперь подходит, а в PROspeaking она не менялась. Нужна полная загрузка.
    const index = buildIndex(students);
    const ripe = links.some(l => l.status === 'pending' && !['unlinked', 'account'].includes(l.reason)
      && matchProfile({ name: l.profile_name, complete: Boolean(l.profile_name && l.profile_name.includes(' ')), cls: l.profile_class, school: l.profile_school }, index).studentId);
    const full = started.needs_full || ripe || !started.synced_through || !started.last_full_at || startedAt - new Date(started.last_full_at) > FULL_EVERY_MS;
    const since = full ? null : new Date(started.synced_through).toISOString();
    const rows = await fetchStudents({ config, fetch, since, retryMs });
    const { decisions, skipped } = decide(rows, links, students);
    const input = collect(rows, decisions, links);
    const counts = { full, received: rows.length, skipped, attempts: input.attempts.length, answers: input.answers.length };
    const saved = (await db.query(SAVE_SQL, [
      JSON.stringify(input), new Date(startedAt.getTime() - OVERLAP_MS).toISOString(), full, JSON.stringify(counts), started.running_since,
    ])).rows[0];
    if (!saved) throw new ProspeakingError('interrupted');
    return { status: 200, body: { done: true, ...counts } };
  } catch (e) {
    const code = e instanceof ProspeakingError ? e.code : 'internal';
    await db.query(
      'UPDATE monitoring.prospeaking_state SET running_since = NULL, needs_full = needs_full OR $3, last_error = $1, last_error_at = now() WHERE id = 1 AND running_since = $2::timestamptz',
      [code, started.running_since, started.needs_full],
    );
    return { status: 502, body: { error: code, message: 'Не удалось загрузить данные PROspeaking. Прежние данные сохранены.' } };
  }
}

module.exports = { runSync, decide, pulseStudents, OVERLAP_MS };
