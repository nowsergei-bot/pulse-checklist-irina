// Снять группу с работы, сохранив её баллы (задание Иры 15.12: в 10 и 11 классах по две работы «Модуль 2»,
// группа внесла баллы в чужую работу). Вымышленные данные: 10 А и 10 Б в работе «Модуль 2», 3 задания по 1 баллу.
// 10 А: ученики 1, 2 внесены полностью, 10 Б: ученик 4 внесён, ученик 5 отсутствовал.
// Запуск: MONITORING_TEST_DATABASE_URL=postgres://... node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const url = process.env.MONITORING_TEST_DATABASE_URL;

test('снять группу с работы, баллы сохранить', { skip: !url && 'нет MONITORING_TEST_DATABASE_URL' }, async (t) => {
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
    INSERT INTO pulse_read.groups VALUES (1, '10 А', '10A', 'main', 10, 1, NULL), (2, '10 Б', '10B', 'main', 10, 1, NULL);
    INSERT INTO pulse_read.english_teachers VALUES (1, 101, 'Учитель 1', NULL), (2, 102, 'Учитель 2', NULL);
    INSERT INTO pulse_read.users VALUES (1, 'Администратор'), (101, 'Учитель 1'), (102, 'Учитель 2');
    INSERT INTO pulse_read.group_teachers VALUES (1, 1), (2, 2);
    INSERT INTO pulse_read.students SELECT i, 'Ученик ' || i FROM generate_series(1, 6) i;
    INSERT INTO pulse_read.group_memberships VALUES (1, 1, 1), (2, 2, 1), (3, 3, 1), (4, 4, 2), (5, 5, 2), (6, 6, 2);
  `);
  await db.query('DROP SCHEMA IF EXISTS monitoring CASCADE; CREATE SCHEMA monitoring');
  const dir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    await db.query(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  await db.query(`INSERT INTO monitoring.user_roles (user_id, role) VALUES (1, 'data_admin'), (101, 'teacher'), (102, 'teacher') ON CONFLICT DO NOTHING`);
  const route = require('../server/routes.cjs');
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const call = (userId, p, method = 'GET', query = {}, body = null) => route({ path: p, method, query, body, user: { id: userId }, db });

  const type = await one("SELECT id FROM monitoring.assessment_types WHERE code = 'module'");
  const frame = await one('SELECT id FROM monitoring.frames LIMIT 1');
  const scale = await one('SELECT id FROM monitoring.grade_scales WHERE is_default');
  const spec = await one('INSERT INTO monitoring.specs (type_id, title) VALUES ($1, $2) RETURNING id', [type.id, 'Модуль 2, 10 класс']);
  const v = await one('INSERT INTO monitoring.spec_versions (spec_id, version, frame_id, max_points) VALUES ($1, 1, $2, 3) RETURNING id', [spec.id, frame.id]);
  const part = await one("INSERT INTO monitoring.spec_parts (version_id, code, name, sort) VALUES ($1, 'test', 'Тест', 1) RETURNING id", [v.id]);
  const tasks = [];
  for (const [i, section] of ['Listening', 'Reading', 'Grammar'].entries()) {
    tasks.push((await one('INSERT INTO monitoring.spec_tasks (version_id, part_id, sort, section, level, title, max_points) VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id',
      [v.id, part.id, i + 1, section, 'basic', `Задание ${i + 1}`])).id);
  }
  await db.query("UPDATE monitoring.spec_versions SET status = 'approved' WHERE id = $1", [v.id]);
  const { createWorks } = require('../server/works.cjs');
  const body = { type_id: type.id, title: 'Модуль 2', academic_year_id: 1, parallels: [10], spec_version_id: v.id, scale_id: scale.id, status: 'open', groups: [1, 2], dates: { test: '2026-12-10' } };
  const w = (await createWorks(db, 1, body)).body.created[0];
  const edit = (extra) => call(1, `/works/${w}`, 'POST', {}, { ...body, parallels: undefined, ...extra });
  const save = (user, group, student, values) => call(user, `/works/${w}/sheet`, 'POST', {}, { group_id: group, changes: values.map((score, i) => ({ student_id: student, task_id: tasks[i], score })) });
  await save(101, 1, 1, [1, 1, 1]);
  await save(101, 1, 2, [1, 0, 1]);
  await save(102, 2, 4, [1, 1, 0]);
  await call(102, `/works/${w}/sheet`, 'POST', {}, { group_id: 2, changes: [{ student_id: 5, part_id: part.id, absent: true }] });
  const before = await one('SELECT count(*)::int AS n FROM monitoring.task_scores WHERE work_id = $1', [w]);

  await t.test('в форме работы видно, сколько учеников с баллами у каждой группы', async () => {
    const got = (await call(1, `/works/${w}`)).body.work;
    assert.deepEqual(got.group_scores, { 1: 2, 2: 2 });
    assert.deepEqual(got.removed_with_scores, []);
  });

  await t.test('без подтверждения группу с баллами снять нельзя, как раньше', async () => {
    assert.equal((await edit({ groups: [1] })).status, 409);
  });

  await t.test('с подтверждением группа снята, баллы остались в базе', async () => {
    const r = await edit({ groups: [1], keep_scores: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await one('SELECT count(*)::int AS n FROM monitoring.task_scores WHERE work_id = $1', [w]);
    assert.equal(after.n, before.n, 'ни один балл не удалён');
    assert.equal((await one("SELECT count(*)::int AS n FROM monitoring.part_status WHERE work_id = $1 AND group_id = 2", [w])).n, 1);
    const got = (await call(1, `/works/${w}`)).body.work;
    assert.deepEqual(got.groups, [1]);
    assert.deepEqual(got.group_scores, { 1: 2 });
    assert.deepEqual(got.removed_with_scores, [{ id: 2, title: '10 Б', digital: false, students: 2 }]);
  });

  await t.test('учитель снятой группы работу не видит, таблица группы закрыта', async () => {
    const list = (await call(102, '/works')).body.works;
    assert.equal(list.length, 0);
    assert.notEqual((await call(102, `/works/${w}/sheet`, 'GET', { group: '2' })).status, 200);
  });

  await t.test('баллы снятой группы не считаются в динамике и на дашборде', async () => {
    const { workResults } = require('../server/progress.cjs');
    const work = await one('SELECT w.*, v.max_points FROM monitoring.works w JOIN monitoring.spec_versions v ON v.id = w.spec_version_id WHERE w.id = $1', [w]);
    const res = (await workResults(db, work)).results;
    assert.deepEqual([...res.keys()].sort(), [1, 2], 'только 10 А');
  });

  await t.test('группу можно вернуть: баллы снова в работе', async () => {
    assert.equal((await edit({ groups: [1, 2] })).status, 200);
    const got = (await call(1, `/works/${w}`)).body.work;
    assert.deepEqual(got.group_scores, { 1: 2, 2: 2 });
    assert.deepEqual(got.removed_with_scores, []);
  });
  await db.query('SELECT pg_advisory_unlock(73001)');
});
