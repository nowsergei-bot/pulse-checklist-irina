// Модуль 2 (задание Иры 08.12, миграция 017): спецификации 8, 9, 10, 10 BA и 11 загружаются из файла по шаблону
// (до 100 строк, столбцы G «Допустимые значения» и H «Номер в бланке»), допустимые значения задания проверяются
// при вводе и в базе, Модуль 2 попадает в дашборд и «Динамику». Вымышленные данные, по проверкам шага 5 задания.
// Запуск: MONITORING_TEST_DATABASE_URL=postgres://... node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const url = process.env.MONITORING_TEST_DATABASE_URL;

// Лист «Спецификация»: строки [раздел, уровень, задание, баллы, допустимые значения, номер в бланке].
function cells(classHint, rows) {
  const out = { C3: 'Модуль 2', C4: classHint };
  rows.forEach(([section, level, title, points, values, blank], i) => {
    const row = 9 + i;
    Object.assign(out, { [`B${row}`]: section, [`C${row}`]: level, [`D${row}`]: title, [`E${row}`]: points });
    if (values) out[`G${row}`] = values;
    if (blank) out[`H${row}`] = blank;
  });
  return out;
}

// 50 заданий по 1 баллу: аудирование 1-5 / 6-10, чтение 11-15 / 16-20, грамматика 21-25 / 26-35, лексика 36-40 / 41-50.
function fifty(values = () => '0 / 1', blank = () => null) {
  const rows = [];
  for (let i = 1; i <= 50; i += 1) {
    const section = i <= 10 ? 'Аудирование' : i <= 20 ? 'Чтение' : i <= 35 ? 'Грамматика' : 'Лексика';
    const basic = [[1, 5], [11, 15], [21, 25], [36, 40]].some(([a, b]) => i >= a && i <= b);
    rows.push([section, basic ? 'базовый' : 'повышенный', String(i), 1, values(i), blank(i)]);
  }
  return rows;
}

const eleven = [];
for (let i = 1; i <= 40; i += 1) {
  const section = i <= 10 ? 'Аудирование' : i <= 20 ? 'Чтение' : i <= 30 ? 'Грамматика' : 'Лексика';
  const basic = i <= 6 || (i >= 11 && i <= 15) || (i >= 21 && i <= 25) || (i >= 31 && i <= 35);
  const two = (i >= 26 && i <= 30) || i >= 36;
  eleven.push([section, basic ? 'базовый' : 'повышенный', String(i), two ? 2 : 1, two ? '0 / 2' : '0 / 1']);
}

const nine = [
  ['Аудирование', 'базовый', '1-4', 4, 'целые от 0 до 4'], ['Аудирование', 'базовый', '5', 5, 'целые от 0 до 5'],
  ['Аудирование', 'повышенный', '6-11', 6], ['Чтение', 'базовый', '12', 6], ['Чтение', 'повышенный', '13-19', 7],
  ['Грамматика', 'базовый', '20-28', 9], ['Лексика', 'повышенный', '29-34', 6], ['Письмо', 'повышенный', '35', 10],
];

test('Модуль 2 в базе', { skip: !url && 'нет MONITORING_TEST_DATABASE_URL' }, async (t) => {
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
    INSERT INTO pulse_read.groups VALUES (1, '8 А', '8A', 'main', 8, 1, NULL), (2, '9 А', '9A', 'main', 9, 1, NULL),
      (3, '10 А', '10A', 'main', 10, 1, NULL), (4, '10 BA', '10BA', 'main', 10, 1, NULL), (5, '11 А', '11A', 'main', 11, 1, NULL);
    INSERT INTO pulse_read.english_teachers VALUES (1, 101, 'Учитель 1', NULL);
    INSERT INTO pulse_read.users VALUES (1, 'Администратор'), (101, 'Учитель 1'), (104, 'Заведующая');
    INSERT INTO pulse_read.group_teachers VALUES (1, 1), (1, 2), (1, 3), (1, 4), (1, 5);
    INSERT INTO pulse_read.students SELECT i, 'Ученик ' || i FROM generate_series(1, 9) i;
    -- 8 А: 1; 9 А: 2, 3, 4; 10 А: 5; 10 BA: 6; 11 А: 7.
    INSERT INTO pulse_read.group_memberships VALUES (1, 1, 1), (2, 2, 2), (3, 3, 2), (4, 4, 2), (5, 5, 3), (6, 6, 4), (7, 7, 5);
  `);
  await db.query('DROP SCHEMA IF EXISTS monitoring CASCADE; CREATE SCHEMA monitoring');
  const dir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    await db.query(fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  await db.query("INSERT INTO monitoring.user_roles (user_id, role) VALUES (1, 'data_admin'), (104, 'department_head'), (101, 'teacher') ON CONFLICT DO NOTHING");
  const route = require('../server/routes.cjs');
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const call = (userId, p, method = 'GET', query = {}, body = null) => route({ path: p, method, query, body, user: { id: userId }, db });
  const type = await one("SELECT id FROM monitoring.assessment_types WHERE code = 'module'");
  const scale = await one('SELECT id FROM monitoring.grade_scales WHERE is_default');
  const file = { filename: 'modul2.xlsx', content_base64: Buffer.from('fictional').toString('base64') };

  // Загрузка как со страницы «Спецификации»: просмотр, при необходимости новая схема, сохранение, утверждение.
  const upload = async (hint, rows) => {
    const body = { type_id: type.id, cells: cells(hint, rows) };
    const p = await call(1, '/specs/preview', 'POST', {}, body);
    assert.deepEqual(p.body.errors, [], hint);
    if (!p.body.matched) assert.equal((await call(1, '/specs/frames', 'POST', {}, { ...body, name: `${hint} класс, Модуль 2` })).status, 200);
    const s = await call(1, '/specs', 'POST', {}, { ...body, file });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const id = s.body.version.id;
    assert.equal((await call(1, `/specs/versions/${id}/approve`, 'POST', {}, {})).status, 200);
    return { id, tasks: (await call(1, `/specs/versions/${id}`)).body.tasks };
  };
  const spec8 = await upload('8', fifty(i => ((i >= 26 && i <= 30) || i >= 46 ? '0 / 0,5 / 1' : '0 / 1')));
  const spec9 = await upload('9', nine);
  const spec10 = await upload('10', fifty());
  const spec10ba = await upload('10 класс, группа 10 BA', fifty(() => '0 / 1', i => (i >= 26 && i <= 35 ? `Grammar Task 2, ${i - 25}` : null)));
  const spec11 = await upload('11', eleven);

  await t.test('1. максимумы: 50 и 53, базовый и повышенный 20/30, у 11 класса 21/29', async () => {
    const sum = (s, level) => s.tasks.filter(x => !level || x.level === level).reduce((a, x) => a + x.max_points, 0);
    for (const s of [spec8, spec10, spec10ba]) assert.deepEqual([s.tasks.length, sum(s), sum(s, 'basic'), sum(s, 'advanced')], [50, 50, 20, 30]);
    assert.deepEqual([spec11.tasks.length, sum(spec11), sum(spec11, 'basic'), sum(spec11, 'advanced')], [40, 50, 21, 29]);
    assert.deepEqual([spec9.tasks.length, sum(spec9), sum(spec9, 'basic'), sum(spec9, 'advanced')], [8, 53, 24, 29]);
    const bySection = {};
    for (const x of spec9.tasks) bySection[x.section] = (bySection[x.section] || 0) + x.max_points;
    assert.deepEqual(bySection, { Listening: 15, Reading: 13, Grammar: 9, Vocabulary: 6, Writing: 10 });
    assert.deepEqual([...new Set(spec9.tasks.map(x => x.part))].sort(), ['Письмо', 'Тест'], 'письмо 9 класса отдельной частью');
    const list = (await call(1, '/specs')).body.specs.map(s => s.title).filter(x => x.startsWith('Модуль 2')).sort();
    assert.deepEqual(list, ['Модуль 2, 10 класс', 'Модуль 2, 10 класс, группа 10 BA', 'Модуль 2, 11 класс', 'Модуль 2, 8 класс', 'Модуль 2, 9 класс']);
  });

  await t.test('допустимые значения из столбца G и номер в бланке из H', async () => {
    assert.deepEqual(spec8.tasks.filter(x => x.half).map(x => x.title), ['26', '27', '28', '29', '30', '46', '47', '48', '49', '50']);
    assert.equal(spec8.tasks.filter(x => x.zero_or_max).length, 0);
    assert.deepEqual(spec11.tasks.filter(x => x.zero_or_max).map(x => x.title), ['26', '27', '28', '29', '30', '36', '37', '38', '39', '40']);
    assert.equal(spec11.tasks.filter(x => x.half).length, 0);
    assert.equal(spec10ba.tasks.find(x => x.title === '32').blank_label, 'Grammar Task 2, 7');
    assert.equal(spec10.tasks.find(x => x.title === '32').blank_label, null);
  });

  // 9 класс без отметки (правка Иры 08.12, миграция 018): «Шкала отметок: без отметки».
  const work = async (parallel, versionId, groups, noMark = false) => {
    const r = await call(1, '/works', 'POST', {}, {
      type_id: type.id, title: 'Модуль 2', academic_year_id: 1, parallels: [parallel], spec_version_id: versionId,
      scale_id: noMark ? null : scale.id, no_mark: noMark,
      status: 'open', groups, dates: { test: '2026-12-10', writing: '2026-12-09' },
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.created[0];
  };
  const w8 = await work(8, spec8.id, [1]);
  assert.equal((await call(1, '/works', 'POST', {}, { type_id: type.id, title: 'Модуль 2', academic_year_id: 1, parallels: [9], spec_version_id: spec9.id, scale_id: null, status: 'open', groups: [2] })).status, 400, 'без шкалы только явно: «без отметки»');
  const w9 = await work(9, spec9.id, [2], true);
  const w10Body = { type_id: type.id, title: 'Модуль 2', academic_year_id: 1, spec_version_id: spec10.id, scale_id: scale.id, status: 'open', groups: [3, 4], dates: { test: '2026-12-10' } };
  const w10 = (await call(1, '/works', 'POST', {}, { ...w10Body, parallels: [10] })).body.created[0];
  const w11 = await work(11, spec11.id, [5]);
  const save = (w, group, student, tasks, values) => call(1, `/works/${w}/sheet`, 'POST', {}, {
    group_id: group, changes: values.map((score, i) => ({ student_id: student, task_id: tasks[i].id, score })),
  });
  const result = (r, id) => r.body.students.find(s => Number(s.id) === id).result;

  await t.test('2. 8 класс: 0,5 в задании 27 и 1 в остальных: 49,5 из 50, 99 %, «5»; 0,5 в задании 31 не сохраняется', async () => {
    const r = await save(w8, 1, 1, spec8.tasks, spec8.tasks.map(x => (x.title === '27' ? 0.5 : 1)));
    assert.deepEqual(r.body.errors, []);
    assert.deepEqual([result(r, 1).total, result(r, 1).percent, result(r, 1).mark], [49.5, 99, '5']);
    const t31 = spec8.tasks.find(x => x.title === '31');
    const bad = await save(w8, 1, 1, [t31], [0.5]);
    assert.deepEqual(bad.body.errors, ['Задание 31: целое число от 0 до 1']);
    await assert.rejects(db.query('UPDATE monitoring.task_scores SET score = 0.5 WHERE work_id = $1 AND task_id = $2', [w8, t31.id]), /Задание 31: балл только целый/);
  });

  await t.test('3. 11 класс: 1 в задании 26 не сохраняется, 2 сохраняется; 0,5 нигде нельзя', async () => {
    const t26 = spec11.tasks.find(x => x.title === '26');
    assert.deepEqual((await save(w11, 5, 7, [t26], [1])).body.errors, ['Задание 26: только 0 или 2']);
    assert.deepEqual((await save(w11, 5, 7, [t26], [0.5])).body.errors, ['Задание 26: только 0 или 2']);
    assert.deepEqual((await save(w11, 5, 7, [spec11.tasks[0]], [0.5])).body.errors, ['Задание 1: целое число от 0 до 1']);
    const ok = await save(w11, 5, 7, [t26], [2]);
    assert.deepEqual(ok.body.errors, []);
    assert.equal((await one('SELECT score FROM monitoring.task_scores WHERE work_id = $1 AND task_id = $2', [w11, t26.id])).score, 2);
    await assert.rejects(db.query('UPDATE monitoring.task_scores SET score = 1 WHERE work_id = $1 AND task_id = $2', [w11, t26.id]), /Задание 26: можно только 0 или 2/);
    // Остальные задания: ученик набирает 50 из 50.
    const full = await save(w11, 5, 7, spec11.tasks, spec11.tasks.map(x => x.max_points));
    assert.deepEqual([result(full, 7).total, result(full, 7).percent, result(full, 7).mark], [50, 100, '5']);
  });

  await t.test('4. 9 класс по блокам без отметки: 48 из 53 = 91 %, 39 = 74 %, 26 = 49 %; больше максимума блока нельзя', async () => {
    // Блоки: 4, 5, 6, 6, 7, 9, 6, 10.
    const a = await save(w9, 2, 2, spec9.tasks, [4, 5, 6, 6, 7, 9, 6, 5]);
    const b = await save(w9, 2, 3, spec9.tasks, [3, 4, 5, 5, 5, 7, 4, 6]);
    const c = await save(w9, 2, 4, spec9.tasks, [2, 3, 3, 3, 4, 5, 2, 4]);
    for (const [r, id, want] of [[a, 2, [48, 91]], [b, 3, [39, 74]], [c, 4, [26, 49]]]) {
      assert.deepEqual(r.body.errors, []);
      assert.deepEqual([result(r, id).total, result(r, id).percent], want);
      assert.equal(result(r, id).mark, undefined, 'отметки нет');
    }
    const writing = spec9.tasks.find(x => x.section === 'Writing');
    assert.deepEqual((await save(w9, 2, 4, [writing], [11])).body.errors, ['Задание 35: целое число от 0 до 10']);
    assert.deepEqual((await save(w9, 2, 4, [spec9.tasks[0]], [2.5])).body.errors, ['Задания 1-4: целое число от 0 до 4']);
    const sheet = (await call(1, `/works/${w9}/sheet`, 'GET', { group: '2' })).body;
    assert.deepEqual(sheet.parts.map(p => p.name).sort(), ['Письмо', 'Тест']);
    assert.equal(sheet.work.max_points, 53);
    assert.equal(sheet.work.graded, false);
    assert.equal(sheet.scale, undefined, 'шкалы на экране нет');
    const w = (await call(1, `/works/${w9}`)).body.work;
    assert.equal(w.scale_id, null);
    // Если работу 9 класса уже создали со шкалой: «без отметки» ставится и при внесённых баллах, и обратно.
    const body = { type_id: type.id, title: 'Модуль 2', academic_year_id: 1, spec_version_id: spec9.id, status: 'open', groups: [2], dates: { test: '2026-12-10' } };
    assert.equal((await call(1, `/works/${w9}`, 'POST', {}, { ...body, scale_id: scale.id })).status, 200);
    assert.equal((await call(1, `/works/${w9}/sheet`, 'GET', { group: '2' })).body.students.find(x => Number(x.id) === 2).result.mark, '5');
    assert.equal((await call(1, `/works/${w9}`, 'POST', {}, { ...body, scale_id: null, no_mark: true })).status, 200);
    assert.equal((await call(1, `/works/${w9}/sheet`, 'GET', { group: '2' })).body.students.find(x => Number(x.id) === 2).result.mark, undefined);
  });

  await t.test('5. группа 10 BA видит свою спецификацию, 10 А спецификацию «10»', async () => {
    const r = await call(1, `/works/${w10}`, 'POST', {}, { ...w10Body, group_specs: { 4: spec10ba.id } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ba = (await call(1, `/works/${w10}/sheet`, 'GET', { group: '4' })).body;
    assert.deepEqual([ba.work.spec_title, ba.work.own_spec, ba.work.max_points], ['Модуль 2, 10 класс, группа 10 BA', true, 50]);
    assert.equal(ba.tasks.find(x => x.title === '32').blank_label, 'Grammar Task 2, 7');
    const a = (await call(1, `/works/${w10}/sheet`, 'GET', { group: '3' })).body;
    assert.deepEqual([a.work.spec_title, a.work.own_spec], ['Модуль 2, 10 класс', false]);
    assert.equal(a.tasks.find(x => x.title === '32').blank_label, null);
    const s = await save(w10, 4, 6, ba.tasks, ba.tasks.map((x, i) => (i < 40 ? 1 : 0)));
    assert.deepEqual([result(s, 6).total, result(s, 6).percent, result(s, 6).mark], [40, 80, '4']);
    const s5 = await save(w10, 3, 5, a.tasks, a.tasks.map((x, i) => (i < 30 ? 1 : 0)));
    assert.deepEqual([result(s5, 5).total, result(s5, 5).percent, result(s5, 5).mark], [30, 60, '3']);
  });

  await t.test('6. Модуль 2 в дашборде (выбор работы, «Получили «2»», разделы с письмом) и в «Динамике»', async () => {
    const d = (await call(104, '/dashboard', 'GET', { work: 'Модуль 2' })).body;
    assert.ok(d.works.some(w => w.title === 'Модуль 2'));
    assert.deepEqual([d.work.title, d.work.graded], ['Модуль 2', true]);
    assert.deepEqual(d.low.students.map(s => s.full_name), [], '9 класс (26 из 53, 49 %) не в «Получили «2»»');
    assert.equal(d.low.kind, 'two');
    assert.ok(d.columns.sections.some(c => c.key === 's:Writing'), 'колонка письма есть');
    const p8 = d.parallels.find(p => p.parallel === 8);
    const p9 = d.parallels.find(p => p.parallel === 9);
    assert.equal(p8.cells.sections['s:Writing'], undefined, 'у 8 класса письма нет: пусто, не 0');
    assert.equal(p9.cells.sections['s:Writing'], 50, '(5 + 6 + 4) из 30');
    assert.deepEqual(d.parallels.map(p => [p.parallel, p.avg_percent]), [[8, 99], [9, 71], [10, 70], [11, 100]]);
    assert.deepEqual([p9.avg_mark, p9.quality, p9.success, p9.twos, p9.marks], [null, null, null, null, null], 'у 9 класса прочерки, не 0');
    assert.deepEqual([p8.avg_mark, p8.marks], [5, { 5: 1, 4: 0, 3: 0, 2: 0 }], 'у 8 класса отметки на месте');
    const g9 = d.groups.find(g => g.group_id === 2);
    assert.deepEqual([g9.avg_percent, g9.avg_mark, g9.twos], [71, null, null]);
    // Школа: отметки только параллелей с отметкой (8, 10, 11), процент по всем.
    assert.equal(d.school.avg_percent, 79, '(99 + 91 + 74 + 49 + 80 + 60 + 100) / 7');
    assert.deepEqual(d.school.marks, { 5: 2, 4: 1, 3: 1, 2: 0 });
    const g = (await call(104, '/dashboard/group', 'GET', { work: 'Модуль 2', group: '2' })).body;
    assert.equal(g.work.graded, false);
    assert.deepEqual(g.students.map(x => [x.total, x.percent, x.mark]), [[48, 91, null], [39, 74, null], [26, 49, null]]);
    const dyn = (await call(104, '/progress/dynamics', 'GET', { parallel: '9', work: 'Модуль 2' })).body;
    assert.ok(dyn.points.some(p => p.title === 'Модуль 2'));
    assert.equal(dyn.work, dyn.points.find(p => p.title === 'Модуль 2').key);
  });

  await t.test('страница спецификации: допустимые значения меняются, но не против уже внесённых баллов', async () => {
    const t26 = spec11.tasks.find(x => x.title === '26');
    const t1 = spec11.tasks[0];
    assert.equal((await call(1, `/specs/tasks/${t1.id}/values`, 'POST', {}, { values: 'zero_or_max' })).status, 400, 'в задании на 1 балл не нужно');
    assert.equal((await call(104, `/specs/tasks/${t26.id}/values`, 'POST', {}, { values: 'int' })).status, 403, 'только data_admin');
    assert.equal((await call(1, `/specs/tasks/${t26.id}/values`, 'POST', {}, { values: 'int' })).status, 200);
    assert.deepEqual((await save(w11, 5, 7, [t26], [1])).body.errors, [], 'теперь 1 можно');
    assert.equal((await call(1, `/specs/tasks/${t26.id}/values`, 'POST', {}, { values: 'zero_or_max' })).status, 400, 'внесена 1');
    await save(w11, 5, 7, [t26], [2]);
    assert.equal((await call(1, `/specs/tasks/${t26.id}/values`, 'POST', {}, { values: 'zero_or_max' })).status, 200);
    assert.equal((await call(1, `/specs/tasks/${t26.id}/values`, 'POST', {}, { values: 'half' })).status, 200);
    const got = (await call(1, `/specs/versions/${spec11.id}`)).body.tasks.find(x => x.id === t26.id);
    assert.deepEqual([got.half, got.zero_or_max], [true, false], 'одно правило у задания');
    const t27 = spec8.tasks.find(x => x.title === '27');
    assert.equal((await call(1, `/specs/tasks/${t27.id}/values`, 'POST', {}, { values: 'int' })).status, 400, 'в 8 классе уже внесено 0,5');
  });
});
