// Сверка составов с файлом без записи: группы основные по коду, ЦГ по учителю, состав модуля на сегодня,
// не найденные с похожими, неоднозначные, «Проверить», баллы «Модуля 2» у переходящих, права только data_admin.
// Запуск: MONITORING_TEST_DATABASE_URL=postgres://... node --test tests/
// База должна быть пустой: тест создаёт схемы monitoring и pulse_read с вымышленными данными.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const route = require('../server/routes.cjs');
const { fileSurnames, normClass, levenshtein, foldName } = require('../server/roster-check.cjs');

const url = process.env.MONITORING_TEST_DATABASE_URL;

test('фамилии учителей, классы, расстояние между именами', () => {
  assert.deepEqual(fileSurnames('Учитель А.Б., Foreign Teacher'), ['учитель']);
  assert.deepEqual(fileSurnames('Учительница Н.B.'), ['учительница']); // латинская B в инициалах
  assert.deepEqual(fileSurnames('Первый А.Б./ Второй В.Г.'), ['первый', 'второй']);
  assert.equal(normClass('8С'), '8с');
  assert.equal(normClass('8 «C»'), '8с'); // латинская C
  assert.equal(normClass('8-с'), '8с');
  assert.equal(normClass(''), '');
  assert.equal(levenshtein('ученик враа', 'ученик вера'), 2);
  assert.equal(foldName('Ученик Дeсять Foreign'), 'Ученик Десять Foreign'); // латинская e в русском слове
});

test('сверка составов с файлом', { skip: !url && 'нет MONITORING_TEST_DATABASE_URL' }, async (t) => {
  const { Client } = require('pg');
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(() => db.end());
  await db.query('SELECT pg_advisory_lock(73001)');

  await db.query(`
    DROP SCHEMA IF EXISTS pulse_read CASCADE; CREATE SCHEMA pulse_read;
    CREATE TABLE pulse_read.academic_years (id int, label text, is_current boolean, starts_on date);
    CREATE TABLE pulse_read.groups (id int, title text, code text, campus text, parallel int, academic_year_id int, archived_at timestamptz, level_code text);
    CREATE TABLE pulse_read.english_teachers (id int, user_id int, full_name text, archived_at timestamptz);
    CREATE TABLE pulse_read.group_teachers (teacher_id int, group_id int);
    CREATE TABLE pulse_read.students (id int, group_id int, full_name text, class_id int);
    CREATE TABLE pulse_read.classes (id int, code_display text);
    CREATE TABLE pulse_read.group_memberships (id int, student_id int, group_id int);
    CREATE TABLE pulse_read.users (id int, full_name text);
    INSERT INTO pulse_read.academic_years VALUES (1, '2026/2027', true, '2026-09-01');
    INSERT INTO pulse_read.groups (id, title, code, campus, parallel, academic_year_id) VALUES
      (1, '5 AA', '5AA', 'main', 5, 1), (2, '5 AB', '5AB', 'main', 5, 1),
      (3, '5 ЦГ-1', '5D1', 'digital', 5, 1), (4, '5 ЦГ-2', '5D2', 'digital', 5, 1), (5, '6 AA', '6AA', 'main', 6, 1);
    INSERT INTO pulse_read.users VALUES (100, 'Администратор 1'), (101, 'Учитель Первый Тестович'), (102, 'Учительница Вторая Тестовна'), (103, 'Педагог Третий Тестович');
    INSERT INTO pulse_read.english_teachers VALUES (1, 101, 'Учитель Первый Тестович', NULL), (2, 102, 'Учительница Вторая Тестовна', NULL), (3, 103, 'Педагог Третий Тестович', NULL);
    INSERT INTO pulse_read.group_teachers VALUES (1, 1), (3, 2), (1, 3), (2, 4), (3, 5);
    INSERT INTO pulse_read.classes VALUES (1, '5А'), (2, '5Б'), (3, '6А');
    INSERT INTO pulse_read.students VALUES
      (1, 1, 'Ученик Один Тестович', 1), (2, 1, 'Ученик Два Тестович', 1), (3, 2, 'Ученик Три Тестович', 2),
      (4, 2, 'Ученица Вера Тестовна', 2), (5, 3, 'Ученик Пять Тестович', 1), (6, 4, 'Ученик Шесть Тестович', 2),
      (7, 1, 'Ученик Близнец Первович', 1), (8, 2, 'Ученик Близнец Вторович', 2), (9, 5, 'Ученик Близнец Третьевич', 3),
      (10, 1, 'Ученик Десять Тестович', 1), (11, 2, 'Однофамилец Анна', 2), (12, 2, 'Однофамилец Борис', 2),
      (13, 1, 'Ученик Тринадцать Тестович', 1);
    INSERT INTO pulse_read.group_memberships VALUES
      (1, 1, 1), (2, 2, 1), (3, 3, 2), (4, 4, 2), (5, 5, 3), (6, 6, 4), (7, 7, 1), (8, 8, 2), (9, 9, 5),
      (10, 10, 1), (11, 11, 2), (12, 12, 2), (13, 1, 3), (14, 13, 1);
  `);
  await db.query('DROP SCHEMA IF EXISTS monitoring CASCADE; CREATE SCHEMA monitoring');
  const dir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    await db.query(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  await db.query(`INSERT INTO monitoring.user_roles (user_id, role) VALUES (100, 'data_admin'), (101, 'teacher') ON CONFLICT DO NOTHING`);

  // Ученик 10 уже переведён поправкой из 5 AA в 5 AB; ученик 13 переводится только с будущей даты.
  await db.query(`INSERT INTO monitoring.roster_overrides (group_id, student_id, action, kind, from_date, created_by) VALUES
    (1, 10, 'remove', 'transfer', current_date - 1, 100), (2, 10, 'add', 'transfer', current_date - 1, 100),
    (1, 13, 'remove', 'transfer', current_date + 30, 100)`);

  // Работа «Модуль 2» 5 параллели: ученику 2 внесены баллы в 5 AA, ученику 1 тоже (он остаётся в 5 AA).
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const type = await one("SELECT id FROM monitoring.assessment_types WHERE code = 'module'");
  const frame = await one('SELECT id FROM monitoring.frames LIMIT 1');
  const scale = await one('SELECT id FROM monitoring.grade_scales WHERE is_default');
  const spec = await one('INSERT INTO monitoring.specs (type_id, title) VALUES ($1, $2) RETURNING id', [type.id, 'Модуль 2, вымышленный']);
  const v = await one('INSERT INTO monitoring.spec_versions (spec_id, version, frame_id, max_points) VALUES ($1, 1, $2, 10) RETURNING id', [spec.id, frame.id]);
  const part = await one("INSERT INTO monitoring.spec_parts (version_id, code, name, sort) VALUES ($1, 'test', 'Тест', 1) RETURNING id", [v.id]);
  const t1 = await one("INSERT INTO monitoring.spec_tasks (version_id, part_id, sort, section, level, title, max_points) VALUES ($1, $2, 1, 'Reading', 'basic', 'R1', 5) RETURNING id", [v.id, part.id]);
  const t2 = await one("INSERT INTO monitoring.spec_tasks (version_id, part_id, sort, section, level, title, max_points) VALUES ($1, $2, 2, 'Reading', 'basic', 'R2', 5) RETURNING id", [v.id, part.id]);
  await db.query("UPDATE monitoring.spec_versions SET status = 'approved' WHERE id = $1", [v.id]);
  const work = (await one(
    "INSERT INTO monitoring.works (type_id, title, academic_year_id, parallel, spec_version_id, scale_id, status, created_by) VALUES ($1, 'Модуль 2', 1, 5, $2, $3, 'open', 100) RETURNING id",
    [type.id, v.id, scale.id],
  )).id;
  await db.query('INSERT INTO monitoring.work_groups (work_id, group_id) VALUES ($1, 1), ($1, 2)', [work]);
  await db.query(`INSERT INTO monitoring.task_scores (work_id, task_id, student_id, group_id, score, updated_by) VALUES
    ($1, $2, 2, 1, 3, 101), ($1, $3, 2, 1, 4, 101), ($1, $2, 1, 1, 5, 101)`, [work, t1.id, t2.id]);

  const call = (user, body) => route({ path: '/rosters/check', method: 'POST', query: {}, body, user, db });
  // Строки файла: параллель, группа, тип, учитель, ученик для сопоставления, класс, «Проверить», как в списке.
  const rows = [
    ['5', 'AA', 'основная', 'Учитель П.Т., Foreign Teacher', 'Ученик Один Тестович', '', '', ''],
    ['5', 'AA', 'основная', 'Учитель П.Т., Foreign Teacher', 'Ученик Три', '', '', ''],
    ['5', 'AA', 'основная', 'Учитель П.Т., Foreign Teacher', 'Ученик Близнец', '5А', '', ''],
    ['5', 'AA', 'основная', 'Учитель П.Т., Foreign Teacher', 'Ученик Тринадцать', '', '', ''],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Ученик Два Тестович', '', '', ''],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Ученица Вера', '5Б', 'опечатка: «Враа»', 'Ученица Враа'],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Ученик Близнец', '', '', ''],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Однофамилец', '', 'только фамилия', ''],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Ученик Дeсять', '', '', ''],
    ['5', 'AB', 'основная', 'Педагог Т.Т.', 'Ученик Тpидцать', '', '', ''],
    ['5', 'IA', 'ЦГ', 'Учительница В.Т.', 'Ученик Пять', '', '', ''],
    ['5', 'IA', 'ЦГ', 'Учительница В.Т.', 'Ученик Один Тестович', '', '', ''],
    ['5', 'IB', 'ЦГ', 'Учитель П.B.', 'Ученик Шесть', '', '', ''],
    ['5', 'ZZ', 'основная', 'Никто Н.Н.', 'Ученик Шесть', '', '', ''],
  ];

  await t.test('только data_admin', async () => {
    assert.equal((await call({ id: 101 }, { rows })).status, 403);
  });

  await t.test('отчёт без записи', async () => {
    const before = (await one('SELECT (SELECT count(*) FROM monitoring.roster_imports) + (SELECT count(*) FROM monitoring.roster_overrides) AS n')).n;
    const r = await call({ id: 100, full_name: 'Администратор 1' }, { rows });
    assert.equal(r.status, 200);
    const rep = r.body;
    // ЦГ по учителю, а не по коду: IA (учительница) -> 5 ЦГ-2, IB (учитель, латинская B) -> 5 ЦГ-1.
    assert.deepEqual(rep.digital_map.map(d => [d.file, d.pulse]), [['5 IA (ЦГ)', '5 ЦГ-2 (ЦГ)'], ['5 IB (ЦГ)', '5 ЦГ-1 (ЦГ)']]);
    assert.deepEqual(rep.unresolved_groups.map(u => u.file), ['5 ZZ']);
    assert.deepEqual(rep.groups.map(g => [g.title, g.now, g.stay, g.come, g.leave, g.unmatched, g.total]), [
      ['5 AA', 4, 3, 1, 1, 0, 4],
      ['5 AB', 6, 3, 1, 3, 2, 6],
      ['5 ЦГ-1 (ЦГ)', 2, 0, 1, 2, 0, 1],
      ['5 ЦГ-2 (ЦГ)', 1, 0, 2, 1, 0, 2],
    ]);
    // Ученик 13 переводится только с будущей даты: сегодня он ещё в 5 AA и остаётся там по файлу.
    assert.ok(rep.groups[0].come_list.every(c => c.full_name !== 'Ученик Тринадцать Тестович'));
    // Учитель 5 AB в Пульсе другой.
    assert.deepEqual(rep.groups.map(g => g.teacher_differs), [false, false, false, false]);
    // Не найден: показаны похожие имена, сначала из той же параллели.
    assert.deepEqual(rep.not_found.map(n => [n.name, n.near.length > 0]), [['Ученик Тридцать', true]]);
    assert.deepEqual(rep.ambiguous.map(a => [a.name, a.candidates.map(c => c.full_name)]), [['Однофамилец', ['Однофамилец Анна', 'Однофамилец Борис']]]);
    assert.deepEqual(rep.moves.map(m => [m.full_name, m.from, m.to]), [
      ['Ученик Два Тестович', ['5 AA'], '5 AB'],
      ['Ученик Один Тестович', ['5 AA', '5 ЦГ-1 (ЦГ)'], '5 ЦГ-2 (ЦГ)'],
      ['Ученик Пять Тестович', ['5 ЦГ-1 (ЦГ)'], '5 ЦГ-2 (ЦГ)'],
      ['Ученик Три Тестович', ['5 AB'], '5 AA'],
      ['Ученик Шесть Тестович', ['5 ЦГ-2 (ЦГ)'], '5 ЦГ-1 (ЦГ)'],
    ]);
    // Класс сужает выбор: «Ученик Близнец» с классом 5А в 5 AA это Первович, без класса в 5 AB это Вторович (он там сейчас).
    const placedIn = (name) => rep.groups.filter(g => g.come_list.some(c => c.full_name === name)).map(g => g.title);
    assert.deepEqual(placedIn('Ученик Три Тестович'), ['5 AA']);
    assert.deepEqual(placedIn('Ученик Шесть Тестович'), ['5 ЦГ-1 (ЦГ)']);
    assert.ok(rep.short_matches.some(s => s.name === 'Ученик Близнец' && s.full_name === 'Ученик Близнец Первович'));
    assert.ok(rep.short_matches.some(s => s.name === 'Ученик Близнец' && s.full_name === 'Ученик Близнец Вторович'));
    // «Проверить»: опечатка исправлена во втором столбце, ученица найдена; только фамилия: несколько.
    assert.deepEqual(rep.checks.map(c => [c.listed, c.outcome, c.found.map(f => f.full_name)]), [
      ['Ученица Враа', 'найден', ['Ученица Вера Тестовна']],
      ['Однофамилец', 'несколько', ['Однофамилец Анна', 'Однофамилец Борис']],
    ]);
    // Нет ни в одной группе файла: Однофамильцы (неоднозначны), Близнец Третьевич (6 AA нет в файле).
    assert.deepEqual(rep.missing.map(m => m.full_name), ['Однофамилец Анна', 'Однофамилец Борис', 'Ученик Близнец Третьевич']);
    assert.deepEqual(rep.untouched_groups.map(g => g.title), ['6 AA']);
    // Ученик 1 в двух группах и по файлу, и сейчас.
    assert.deepEqual(rep.two_in_file.map(m => [m.full_name, m.groups]), [['Ученик Один Тестович', ['5 AA', '5 ЦГ-2 (ЦГ)']]]);
    assert.deepEqual(rep.two_now.map(m => m.full_name), ['Ученик Один Тестович']);
    // «Модуль 2»: у ученика 2 два балла в 5 AA, по файлу он в 5 AB. Ученик 1 остаётся в 5 AA, его нет в списке.
    assert.deepEqual(rep.module2, [{ full_name: 'Ученик Два Тестович', work: 'Модуль 2', entered_in: '5 AA', scores: 2, to: ['5 AB'] }]);
    assert.deepEqual(rep.module2_by_group, [{ group: '5 AA', students: 1 }]);
    assert.equal(rep.summary.module2_movers, 1);
    const after = (await one('SELECT (SELECT count(*) FROM monitoring.roster_imports) + (SELECT count(*) FROM monitoring.roster_overrides) AS n')).n;
    assert.equal(after, before);
  });

  await t.test('пустой файл и неверные строки', async () => {
    assert.equal((await call({ id: 100 }, { rows: [] })).status, 400);
    assert.equal((await call({ id: 100 }, { rows: 'x' })).status, 400);
  });
});
