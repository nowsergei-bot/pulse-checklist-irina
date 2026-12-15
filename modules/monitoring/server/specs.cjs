// Спецификации и схемы баллов: только data_admin (проверка в routes.cjs).
// Лист «Спецификация» разбирается в браузере, сервер заново проверяет ячейки.

const { parseSpecSheet, matchFrame, frameRowsFromTasks, splitParts, FIRST_ROW, LAST_ROW, ROW_COLUMNS } = require('./lib/spec.cjs');

// Ячейки шаблона: C3-C6 и строки заданий B9:H108.
const CELL = /^(C[3-6]|([B-H])(\d{1,3}))$/;
const templateCell = (address) => {
  const m = address.match(CELL);
  if (!m) return false;
  if (!m[2]) return true;
  const row = Number(m[3]);
  return ROW_COLUMNS.includes(m[2]) && row >= FIRST_ROW && row <= LAST_ROW;
};
const MAX_FILE = 3 * 1024 * 1024;

const bad = (message, status = 400) => ({ status, body: { error: 'bad_request', message } });

// Ячейки приходят от клиента: берём только адреса шаблона и простые значения.
function cellReader(cells) {
  const safe = {};
  if (cells && typeof cells === 'object') {
    for (const [address, value] of Object.entries(cells)) {
      if (templateCell(address) && (typeof value === 'string' || typeof value === 'number')) safe[address] = String(value).slice(0, 500);
    }
  }
  return (address) => safe[address];
}

async function loadType(db, typeId) {
  const r = await db.query('SELECT id, code, name FROM monitoring.assessment_types WHERE id = $1 AND active', [Number(typeId)]);
  return r.rows[0] || null;
}

async function loadFrames(db, typeId) {
  const r = await db.query(
    `SELECT f.id, f.name, coalesce(json_agg(json_build_object('section', r.section, 'level', r.level, 'points', r.points)) FILTER (WHERE r.frame_id IS NOT NULL), '[]'::json) AS rows
     FROM monitoring.frames f LEFT JOIN monitoring.frame_rows r ON r.frame_id = f.id
     WHERE f.type_id = $1 AND f.active
     GROUP BY f.id, f.name ORDER BY f.id`,
    [typeId],
  );
  return r.rows;
}

function specTitle(parsed) {
  const hint = parsed.class_hint;
  if (!hint) return parsed.title;
  return /класс/i.test(hint) ? `${parsed.title}, ${hint}` : `${parsed.title}, ${hint} класс`;
}

function suggestedFrameName(parsed) {
  const hint = parsed.class_hint;
  if (!hint) return parsed.title;
  return /класс/i.test(hint) ? `${hint}, ${parsed.title}` : `${hint} класс, ${parsed.title}`;
}

// Разбор, проверки и подбор схемы. Общий для просмотра, новой схемы и сохранения.
async function analyse(db, data) {
  const type = await loadType(db, data.type_id);
  if (!type) return { error: bad('Выберите вид работы') };
  const parsed = parseSpecSheet(cellReader(data.cells));
  const parts = splitParts(parsed.tasks, type.code);
  const frames = await loadFrames(db, type.id);
  const match = parsed.tasks.length ? matchFrame(parsed.tasks, frames) : { frame: null, matched: false, diffs: [] };
  return { type, parsed, parts, match };
}

function previewBody({ type, parsed, parts, match }) {
  const partOf = (t) => (type.code === 'module' && t.section === 'Writing' ? 'writing' : 'test');
  return {
    type: { id: type.id, name: type.name },
    title: parsed.title,
    spec_title: parsed.title ? specTitle(parsed) : '',
    class_hint: parsed.class_hint,
    dates: parsed.dates,
    tasks: parsed.tasks.map(t => ({ ...t, part: parts.find(p => p.code === partOf(t))?.name || '' })),
    max_points: parsed.max_points,
    errors: parsed.errors,
    frame: match.frame ? { id: match.frame.id, name: match.frame.name } : null,
    matched: match.matched,
    diffs: match.diffs.map(d => d.text),
    suggested_frame_name: parsed.title ? suggestedFrameName(parsed) : '',
  };
}

async function preview(db, data) {
  const a = await analyse(db, data);
  if (a.error) return a.error;
  return { status: 200, body: previewBody(a) };
}

// Новая схема по спецификации, которая не подошла ни к одной схеме.
async function createFrame(db, userId, data) {
  const a = await analyse(db, data);
  if (a.error) return a.error;
  if (a.parsed.errors.length) return bad('Сначала исправьте ошибки в спецификации');
  if (a.match.matched) return bad(`Спецификация уже подходит к схеме «${a.match.frame.name}»`);
  const name = String(data.name || '').trim().slice(0, 120);
  if (!name) return bad('Укажите название схемы');
  const rows = frameRowsFromTasks(a.parsed.tasks);
  try {
    const r = await db.query(
      `WITH f AS (
         INSERT INTO monitoring.frames (type_id, name, created_by) VALUES ($1, $2, $3) RETURNING id, name
       ), r AS (
         INSERT INTO monitoring.frame_rows (frame_id, section, level, points)
         SELECT f.id, x.section, x.level, x.points FROM f, json_to_recordset($4::json) AS x(section text, level text, points integer)
       )
       SELECT id, name FROM f`,
      [a.type.id, name, userId, JSON.stringify(rows)],
    );
    return { status: 200, body: { frame: r.rows[0] } };
  } catch (e) {
    if (e.code === '23505') return bad('Схема с таким названием уже есть', 409);
    throw e;
  }
}

function decodeFile(file) {
  if (!file || typeof file !== 'object' || typeof file.content_base64 !== 'string') return null;
  const content = Buffer.from(file.content_base64, 'base64');
  if (!content.length || content.length > MAX_FILE) return null;
  const filename = String(file.filename || 'specification.xlsx').replace(/[\\/]/g, '_').slice(0, 200);
  return { filename, content };
}

async function storeFile(files, user, file) {
  if (!files || typeof files.put !== 'function') return null;
  const stored = await files.put({ filename: file.filename, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content: file.content }, user);
  const id = typeof stored === 'string' ? stored : stored && (stored.id || stored.uuid);
  return id || null;
}

// Сохранение черновика новой версии: версия, части и задания одним запросом.
async function saveSpec(db, files, user, userId, data) {
  const a = await analyse(db, data);
  if (a.error) return a.error;
  if (a.parsed.errors.length) return bad('В спецификации есть ошибки, сохранить нельзя');
  if (!a.match.matched) return bad('Спецификация не подходит ни к одной схеме. Сохраните новую схему.');
  const file = decodeFile(data.file);
  if (!file) return bad('Приложите файл Excel до 3 МиБ');
  const fileId = await storeFile(files, user, file);

  const title = specTitle(a.parsed);
  const found = await db.query('SELECT id FROM monitoring.specs WHERE type_id = $1 AND title = $2 ORDER BY id LIMIT 1', [a.type.id, title]);
  const specId = found.rows.length
    ? found.rows[0].id
    : (await db.query('INSERT INTO monitoring.specs (type_id, title, created_by) VALUES ($1, $2, $3) RETURNING id', [a.type.id, title, userId])).rows[0].id;

  const partOf = (t) => (a.type.code === 'module' && t.section === 'Writing' ? 'writing' : 'test');
  const tasks = a.parsed.tasks.map((t, i) => ({ part_code: partOf(t), sort: i + 1, section: t.section, level: t.level, title: t.title, max_points: t.max_points, focus: t.focus, blank_label: t.blank_label || null, values: t.values || 'int' }));
  try {
    const r = await db.query(
      `WITH v AS (
         INSERT INTO monitoring.spec_versions (spec_id, version, frame_id, max_points, class_hint, source_file_id, created_by)
         SELECT $1, coalesce(max(version), 0) + 1, $2, $3, $4, $5, $6 FROM monitoring.spec_versions WHERE spec_id = $1
         RETURNING id, version
       ), p AS (
         INSERT INTO monitoring.spec_parts (version_id, code, name, sort)
         SELECT v.id, x.code, x.name, x.sort FROM v, json_to_recordset($7::json) AS x(code text, name text, sort integer)
         RETURNING id, code
       ), t AS (
         INSERT INTO monitoring.spec_tasks (version_id, part_id, sort, section, level, title, max_points, focus, blank_label)
         SELECT v.id, p.id, x.sort, x.section, x.level, x.title, x.max_points, x.focus, x.blank_label
         FROM v, json_to_recordset($8::json) AS x(part_code text, sort integer, section text, level text, title text, max_points integer, focus text, blank_label text)
         JOIN p ON p.code = x.part_code
       )
       SELECT id, version FROM v`,
      [specId, a.match.frame.id, a.parsed.max_points, a.parsed.class_hint, fileId, userId, JSON.stringify(a.parts), JSON.stringify(tasks)],
    );
    // Допустимые значения из столбца G: отметки «можно 0,5» и «только 0 или максимум» у заданий черновика.
    const versionId = r.rows[0].id;
    const ruled = tasks.filter(t => t.values !== 'int').map(t => ({ sort: t.sort, values: t.values }));
    if (ruled.length) {
      const name = await userName(db, userId);
      for (const [table, rule] of [['half_point_tasks', 'half'], ['zero_or_max_tasks', 'zero_or_max']]) {
        await db.query(
          `INSERT INTO monitoring.${table} (task_id, updated_by, updated_by_name)
           SELECT t.id, $3, $4 FROM monitoring.spec_tasks t JOIN json_to_recordset($2::json) AS x(sort integer, values text) ON x.sort = t.sort
           WHERE t.version_id = $1 AND x.values = $5`,
          [versionId, JSON.stringify(ruled), userId, name, rule],
        );
      }
      // «Только чётные» (021): шаг 2.
      await db.query(
        `INSERT INTO monitoring.step_tasks (task_id, step, updated_by, updated_by_name)
         SELECT t.id, 2, $3, $4 FROM monitoring.spec_tasks t JOIN json_to_recordset($2::json) AS x(sort integer, values text) ON x.sort = t.sort
         WHERE t.version_id = $1 AND x.values = 'step2'`,
        [versionId, JSON.stringify(ruled), userId, name],
      );
    }
    return { status: 200, body: { spec_id: specId, version: r.rows[0] } };
  } catch (e) {
    if (e.code === '23505') return bad('Версию уже сохранили одновременно с вами, обновите страницу', 409);
    throw e;
  }
}

async function listSpecs(db) {
  const types = await db.query('SELECT id, code, name FROM monitoring.assessment_types WHERE active ORDER BY sort, id');
  const versions = await db.query(
    `SELECT s.id AS spec_id, s.title, t.name AS type_name, v.id, v.version, v.status, v.max_points, v.class_hint,
            v.created_at, v.approved_at, f.name AS frame_name,
            (SELECT count(*) FROM monitoring.spec_tasks x WHERE x.version_id = v.id)::int AS tasks,
            (SELECT count(*) FROM monitoring.works w WHERE w.spec_version_id = v.id)::int AS works
     FROM monitoring.specs s
     JOIN monitoring.assessment_types t ON t.id = s.type_id
     JOIN monitoring.spec_versions v ON v.spec_id = s.id
     JOIN monitoring.frames f ON f.id = v.frame_id
     ORDER BY s.title, v.version DESC`,
  );
  const specs = [];
  for (const row of versions.rows) {
    let spec = specs.find(s => s.id === row.spec_id);
    if (!spec) specs.push(spec = { id: row.spec_id, title: row.title, type_name: row.type_name, versions: [] });
    spec.versions.push({
      id: row.id, version: row.version, status: row.status, max_points: row.max_points, frame_name: row.frame_name,
      tasks: row.tasks, works: row.works, created_at: row.created_at, approved_at: row.approved_at,
    });
  }
  return { status: 200, body: { types: types.rows, specs } };
}

async function versionTasks(db, versionId) {
  const r = await db.query(
    `SELECT t.id, t.sort, p.name AS part, t.section, t.level, t.title, t.max_points, t.focus, t.blank_label,
            EXISTS (SELECT 1 FROM monitoring.half_point_tasks h WHERE h.task_id = t.id) AS half,
            EXISTS (SELECT 1 FROM monitoring.zero_or_max_tasks z WHERE z.task_id = t.id) AS zero_or_max,
            (SELECT s.step FROM monitoring.step_tasks s WHERE s.task_id = t.id) AS step
     FROM monitoring.spec_tasks t JOIN monitoring.spec_parts p ON p.id = t.part_id
     WHERE t.version_id = $1 ORDER BY t.sort`,
    [versionId],
  );
  return { status: 200, body: { tasks: r.rows } };
}

// Можно ли вносить 0,5 в задание (data_admin). Это не содержание спецификации, поэтому меняется и в утверждённой версии.
// Снять нельзя, пока в задании есть баллы с половиной.
async function setHalf(db, userId, taskId, data) {
  if (typeof data.half !== 'boolean') return bad('Укажите, можно ли вносить 0,5');
  const task = (await db.query('SELECT id FROM monitoring.spec_tasks WHERE id = $1', [taskId])).rows[0];
  if (!task) return bad('Задание не найдено', 404);
  if (data.half) {
    // У задания одно правило: «0,5», «только 0 или максимум» (017) или шаг (021).
    await db.query('DELETE FROM monitoring.zero_or_max_tasks WHERE task_id = $1', [taskId]);
    await db.query('DELETE FROM monitoring.step_tasks WHERE task_id = $1', [taskId]);
    const named = await db.query('SELECT full_name FROM pulse_read.users WHERE id = $1 AND full_name IS NOT NULL LIMIT 1', [userId]);
    await db.query(
      `INSERT INTO monitoring.half_point_tasks (task_id, updated_by, updated_by_name) VALUES ($1, $2, $3)
       ON CONFLICT (task_id) DO NOTHING`,
      [taskId, userId, named.rows[0] ? named.rows[0].full_name : ''],
    );
  } else {
    const used = (await db.query('SELECT count(*)::int AS n FROM monitoring.task_scores WHERE task_id = $1 AND score <> trunc(score)', [taskId])).rows[0].n;
    if (used) return bad(`Уже внесено баллов с половиной: ${used}. Сначала исправьте их.`);
    await db.query('DELETE FROM monitoring.half_point_tasks WHERE task_id = $1', [taskId]);
  }
  return { status: 200, body: { ok: true, half: data.half } };
}

async function userName(db, userId) {
  const named = await db.query('SELECT full_name FROM pulse_read.users WHERE id = $1 AND full_name IS NOT NULL LIMIT 1', [userId]);
  return named.rows[0] ? named.rows[0].full_name : '';
}

// Допустимые значения задания (data_admin): 'int' целые от 0 до максимума, 'half' шаг 0,5, 'zero_or_max' только 0 или максимум,
// 'step2' только чётные (0, 2, 4 ... максимум).
// Как и «можно 0,5», меняется и в утверждённой версии. Нельзя, если уже внесённые баллы под новое правило не подходят:
// тогда ничего не меняется, а в ответе группы и сколько баллов в каждой не подходят.
const VALUE_RULES = ['int', 'half', 'zero_or_max', 'step2'];
async function setValues(db, userId, taskId, data) {
  const rule = data && data.values;
  if (!VALUE_RULES.includes(rule)) return bad('Выберите допустимые значения');
  const task = (await db.query('SELECT id, max_points FROM monitoring.spec_tasks WHERE id = $1', [taskId])).rows[0];
  if (!task) return bad('Задание не найдено', 404);
  const max = Number(task.max_points);
  if (rule === 'zero_or_max' && max < 2) return bad('«Только 0 или максимум» нужно в заданиях от 2 баллов. В задании на 1 балл и так 0 или 1.');
  if (rule === 'step2' && (max < 4 || max % 2 !== 0)) {
    return bad(max === 2 ? 'В задании на 2 балла выберите «только 0 или 2».' : `«Только чётные» подходит, если максимум чётный. В задании максимум ${max}.`);
  }
  const wrong = rule === 'half' ? 'false'
    : rule === 'int' ? 'score <> trunc(score)'
    : rule === 'step2' ? 'mod(score::numeric, 2) <> 0'
    : 'score <> 0 AND score <> $2';
  const used = (await db.query(
    `SELECT coalesce(g.title, g.code, s.group_id::text) AS title, count(*)::int AS n
     FROM monitoring.task_scores s LEFT JOIN pulse_read.groups g ON g.id = s.group_id
     WHERE s.task_id = $1 AND s.score IS NOT NULL AND (${wrong.replace(/score/g, 's.score')}) AND $2::float8 IS NOT NULL
     GROUP BY 1 ORDER BY 1`,
    [taskId, max],
  )).rows;
  if (used.length) {
    const total = used.reduce((a, r) => a + r.n, 0);
    return bad(`Правило не изменено: уже внесено баллов, которые не подходят: ${total} (${used.map(r => `${r.title}: ${r.n}`).join(', ')}). Сначала исправьте их.`);
  }
  const name = await userName(db, userId);
  await db.query('DELETE FROM monitoring.half_point_tasks WHERE task_id = $1', [taskId]);
  await db.query('DELETE FROM monitoring.zero_or_max_tasks WHERE task_id = $1', [taskId]);
  await db.query('DELETE FROM monitoring.step_tasks WHERE task_id = $1', [taskId]);
  if (rule === 'step2') {
    await db.query('INSERT INTO monitoring.step_tasks (task_id, step, updated_by, updated_by_name) VALUES ($1, 2, $2, $3)', [taskId, userId, name]);
  } else if (rule !== 'int') {
    await db.query(`INSERT INTO monitoring.${rule === 'half' ? 'half_point_tasks' : 'zero_or_max_tasks'} (task_id, updated_by, updated_by_name) VALUES ($1, $2, $3)`, [taskId, userId, name]);
  }
  return { status: 200, body: { ok: true, values: rule } };
}

async function approveVersion(db, userId, versionId) {
  const r = await db.query(
    `UPDATE monitoring.spec_versions SET status = 'approved', approved_by = $2, approved_at = now()
     WHERE id = $1 AND status = 'draft' RETURNING id`,
    [versionId, userId],
  );
  if (!r.rows.length) return bad('Версия не найдена или уже утверждена', 404);
  return { status: 200, body: { ok: true } };
}

async function deleteDraft(db, versionId) {
  const r = await db.query("DELETE FROM monitoring.spec_versions WHERE id = $1 AND status = 'draft' RETURNING id", [versionId]);
  if (!r.rows.length) return bad('Удалить можно только черновик', 404);
  return { status: 200, body: { ok: true } };
}

module.exports = { preview, createFrame, saveSpec, listSpecs, versionTasks, setHalf, setValues, approveVersion, deleteDraft, cellReader };
