// Шаг 2 в блоках (задание Иры 15.12, миграция 021): в общей работе «Модуль 2» 11 класса блоки
// «Grammar, повышенный, 26-30» и «Vocabulary, повышенный, 36-40» по 2 балла за задание, допустимы только 0, 2, 4, 6, 8, 10.
// Правило ставится из столбца G файла или data_admin на странице спецификации; не ставится, пока внесены нечётные баллы,
// и тогда в ответе группы с количеством. Вымышленные данные.
// Запуск: MONITORING_TEST_DATABASE_URL=postgres://... node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { valuesRule } = require('../server/lib/spec.cjs');
const { scoreError, valuesText } = require('../server/lib/values.cjs');

const url = process.env.MONITORING_TEST_DATABASE_URL;

test('столбец G: «0 / 2 / 4 / 6 / 8 / 10» и «чётные» значат шаг 2', () => {
  assert.equal(valuesRule('0 / 2 / 4 / 6 / 8 / 10', 10), 'step2');
  assert.equal(valuesRule('чётные', 10), 'step2');
  assert.equal(valuesRule('четные от 0 до 10', 10), 'step2');
  assert.equal(valuesRule('0 / 2', 2), 'zero_or_max', 'на 2 балла это «0 или 2»');
  assert.equal(valuesRule('0 / 2 / 4', 5), null, 'нечётный максимум');
  assert.equal(valuesRule('чётные', 9), null);
});

test('проверка балла с шагом 2 и понятное сообщение', () => {
  const block = { title: 'Task 2', section: 'Grammar', blank_label: '26-30', max_points: 10, step: 2 };
  assert.equal(valuesText(block), 'только чётные: 0, 2, 4, 6, 8 или 10');
  for (const v of [0, 2, 4, 6, 8, 10, null]) assert.equal(scoreError(block, v), null, String(v));
  assert.equal(scoreError(block, 7), 'Grammar, Task 2, 26-30: только чётные: 0, 2, 4, 6, 8 или 10');
  assert.ok(scoreError(block, 12));
  assert.ok(scoreError(block, 2.5));
  assert.equal(scoreError({ title: '5', max_points: 10 }, 7), null, 'без шага 7 можно');
});

// Блоки 11 класса, 50 баллов: 8 блоков.
const BLOCKS = [
  ['Аудирование', 'базовый', 'Task 1', 6, '', '1-6'], ['Аудирование', 'повышенный', 'Task 2', 4, '', '7-10'],
  ['Чтение', 'базовый', 'Task 1', 5, '', '11-15'], ['Чтение', 'повышенный', 'Task 2', 5, '', '16-20'],
  ['Грамматика', 'базовый', 'Task 1', 5, '', '21-25'], ['Грамматика', 'повышенный', 'Task 2', 10, '0 / 2 / 4 / 6 / 8 / 10', '26-30'],
  ['Лексика', 'базовый', 'Task 1', 5, '', '31-35'], ['Лексика', 'повышенный', 'Task 2', 10, '', '36-40'],
];

test('шаг 2 в базе', { skip: !url && 'нет MONITORING_TEST_DATABASE_URL' }, async (t) => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(() => db.end());
  await db.query('SELECT pg_advisory_lock(73001)');
  await db.query(`
    DROP SCHEMA IF EXISTS pulse_read CASCADE; CREATE SCHEMA pulse_read;
    CREATE TABLE pulse_read.academic_years (id int, label text, is_current boolean, starts_on date);
    CREATE TABLE pulse_read.groups (id int, title text, code text, campus text, parallel int, academic_year_id int, archived_at timestamptz);
    CREATE TABLE pulse_read.english_teachers (id int, user_id int, full_name text, archived_at timestamptz);
    CREATE TABLE pulse_read.users (id int, full_name text);
    CREATE TABLE pulse_read.group_teachers (teacher_id int, group_id int);
    CREATE TABLE pulse_read.students (id int, full_name text);
    CREATE TABLE pulse_read.group_memberships (id int, student_id int, group_id int);
    CREATE TABLE pulse_read.placement_sessions (id int, academic_year_id int, group_id int, spec_id text, held_on date);
    CREATE TABLE pulse_read.placement_field_scores (id serial, session_id int, student_id int, field_id text, score numeric, status text);
    CREATE TABLE pulse_read.placement_spec_uploads (spec_id text, academic_year text, spec_json jsonb, uploaded_at timestamptz, archived_at timestamptz);
    CREATE TABLE pulse_read.placement_approvals (spec_id text, status text);
    INSERT INTO pulse_read.academic_years VALUES (1, '2026/2027', true, '2026-09-01');
    INSERT INTO pulse_read.groups VALUES (5, '11 А', '11A', 'main', 11, 1, NULL), (6, '11 Б', '11B', 'main', 11, 1, NULL);
    INSERT INTO pulse_read.english_teachers VALUES (1, 101, 'Учитель 1', NULL);
    INSERT INTO pulse_read.users VALUES (1, 'Администратор'), (101, 'Учитель 1');
    INSERT INTO pulse_read.group_teachers VALUES (1, 5), (1, 6);
    INSERT INTO pulse_read.students SELECT i, 'Ученик ' || i FROM generate_series(1, 4) i;
    INSERT INTO pulse_read.group_memberships VALUES (1, 1, 5), (2, 2, 5), (3, 3, 6), (4, 4, 6);
  `);
  await db.query('DROP SCHEMA IF EXISTS monitoring CASCADE; CREATE SCHEMA monitoring');
  const dir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    await db.query(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  await db.query("INSERT INTO monitoring.user_roles (user_id, role) VALUES (1, 'data_admin'), (101, 'teacher') ON CONFLICT DO NOTHING");
  const route = require('../server/routes.cjs');
  const call = (userId, p, method = 'GET', query = {}, body = null) => route({ path: p, method, query, body, user: { id: userId }, db });
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const type = await one("SELECT id FROM monitoring.assessment_types WHERE code = 'module'");
  const scale = await one('SELECT id FROM monitoring.grade_scales WHERE is_default');
  const cells = { C3: 'Модуль 2', C4: '11' };
  BLOCKS.forEach(([section, level, title, points, values, blank], i) => {
    const row = 9 + i;
    Object.assign(cells, { [`B${row}`]: section, [`C${row}`]: level, [`D${row}`]: title, [`E${row}`]: points, [`H${row}`]: blank });
    if (values) cells[`G${row}`] = values;
  });
  const body = { type_id: type.id, cells };
  const p = await call(1, '/specs/preview', 'POST', {}, body);
  assert.deepEqual(p.body.errors, []);
  if (!p.body.matched) assert.equal((await call(1, '/specs/frames', 'POST', {}, { ...body, name: '11 класс, Модуль 2, блоки' })).status, 200);
  const s = await call(1, '/specs', 'POST', {}, { ...body, file: { filename: 'm2.xlsx', content_base64: Buffer.from('x').toString('base64') } });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const versionId = s.body.version.id;
  assert.equal((await call(1, `/specs/versions/${versionId}/approve`, 'POST', {}, {})).status, 200);
  const tasks = (await call(1, `/specs/versions/${versionId}`)).body.tasks;
  const grammar = tasks.find(x => x.blank_label === '26-30');
  const vocab = tasks.find(x => x.blank_label === '36-40');
  const w = await call(1, '/works', 'POST', {}, {
    type_id: type.id, title: 'Модуль 2', academic_year_id: 1, parallels: [11], spec_version_id: versionId,
    scale_id: scale.id, status: 'open', groups: [5, 6], dates: { test: '2026-12-10' },
  });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  const work = w.body.created[0];
  const save = (group, student, task, score) => call(1, `/works/${work}/sheet`, 'POST', {}, { group_id: group, changes: [{ student_id: student, task_id: task.id, score }] });

  await t.test('из файла: Grammar 26-30 с шагом 2, Vocabulary 36-40 без шага', async () => {
    assert.equal(grammar.step, 2);
    assert.equal(vocab.step, null);
    const sheet = (await call(101, `/works/${work}/sheet`, 'GET', { group: '5' })).body;
    assert.equal(sheet.tasks.find(x => x.id === grammar.id).step, 2, 'экран ввода получает шаг');
  });

  await t.test('нечётное в блоке с шагом не сохраняется ни на сервере, ни в базе', async () => {
    assert.deepEqual((await save(5, 1, grammar, 7)).body.errors, ['Grammar, Task 2, 26-30: только чётные: 0, 2, 4, 6, 8 или 10']);
    assert.deepEqual((await save(5, 1, grammar, 8)).body.errors, []);
    await assert.rejects(db.query('UPDATE monitoring.task_scores SET score = 7 WHERE work_id = $1 AND task_id = $2', [work, grammar.id]), /балл с шагом 2/);
  });

  await t.test('шаг 2 не ставится, пока внесены нечётные: в ответе группы и количество, правило не меняется', async () => {
    assert.deepEqual((await save(5, 2, vocab, 7)).body.errors, []);
    assert.deepEqual((await save(6, 3, vocab, 3)).body.errors, []);
    assert.deepEqual((await save(6, 4, vocab, 5)).body.errors, []);
    const r = await call(1, `/specs/tasks/${vocab.id}/values`, 'POST', {}, { values: 'step2' });
    assert.equal(r.status, 400);
    assert.match(r.body.message, /не подходят: 3 \(11 А: 1, 11 Б: 2\)/);
    assert.equal((await one('SELECT count(*)::int AS n FROM monitoring.step_tasks WHERE task_id = $1', [vocab.id])).n, 0);
    // Исправили: шаг ставится.
    await save(5, 2, vocab, 6); await save(6, 3, vocab, 2); await save(6, 4, vocab, 4);
    assert.equal((await call(1, `/specs/tasks/${vocab.id}/values`, 'POST', {}, { values: 'step2' })).status, 200);
    assert.deepEqual((await save(6, 4, vocab, 5)).body.errors, ['Vocabulary, Task 2, 36-40: только чётные: 0, 2, 4, 6, 8 или 10']);
    const got = (await call(1, `/specs/versions/${versionId}`)).body.tasks.find(x => x.id === vocab.id);
    assert.deepEqual([got.step, got.half, got.zero_or_max], [2, false, false]);
  });

  await t.test('шаг 2 только при чётном максимуме от 4; одно правило у задания', async () => {
    const odd = tasks.find(x => x.blank_label === '11-15');
    assert.equal((await call(1, `/specs/tasks/${odd.id}/values`, 'POST', {}, { values: 'step2' })).status, 400, 'максимум 5');
    assert.equal((await call(101, `/specs/tasks/${grammar.id}/values`, 'POST', {}, { values: 'int' })).status, 403, 'только data_admin');
    assert.equal((await call(1, `/specs/tasks/${grammar.id}/values`, 'POST', {}, { values: 'half' })).status, 200);
    const got = (await call(1, `/specs/versions/${versionId}`)).body.tasks.find(x => x.id === grammar.id);
    assert.deepEqual([got.step, got.half], [null, true]);
    assert.equal((await call(1, `/specs/tasks/${grammar.id}/values`, 'POST', {}, { values: 'step2' })).status, 200);
  });
});
