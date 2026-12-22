// Кабинет учителя PROspeaking: сопоставление, загрузка, права на записи. Все данные вымышленные.
// Запуск: MONITORING_TEST_DATABASE_URL=postgres://... node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { taskContent, taskNumber } = require('../server/prospeaking/tasks.cjs');
const { buildIndex, matchProfile, isOurSchool } = require('../server/prospeaking/match.cjs');
const { fetchMedia, fetchStudents } = require('../server/prospeaking/client.cjs');
const { runSync } = require('../server/prospeaking/sync.cjs');
const { readConfig } = require('../server/prospeaking/config.cjs');
const prospeaking = require('../server/prospeaking/index.cjs');
const { capabilities } = require('../server/lib/access.cjs');

const KEY = 'test-key-not-real';
const config = readConfig({ PROSPEAKING_ENABLED: 'on', PROSPEAKING_AUDIO_ENABLED: 'on', PROSPEAKING_PULSE_API_KEY: KEY, PROSPEAKING_BASE_URL: 'https://ps.invalid' });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('номер задания: по типу и названию, не по порядку и не по task_id', () => {
  const n = (type, title, exam = 'use') => taskNumber(exam, { id: 77, type, title });
  assert.deepEqual([n('reading'), n('picture_question'), n('audio_interview'), n('pictures_compare')], [1, 2, 3, 4]);
  assert.equal(n('unknown', 'Задание 3'), 3);
  assert.equal(n('reading', 'Task 2'), null, 'данные противоречат друг другу: не угадываем');
  assert.equal(n('pictures_compare', '', 'bse'), null, 'ОГЭ: только явный номер');
  assert.equal(n('pictures_compare', 'Задание 3', 'bse'), 3);
  assert.equal(taskNumber('use', null), null);
});

test('материалы задания: вопросы объектами и строками, пустое не мешает', () => {
  const c = taskContent({ id: 5, description: ' Ask four questions ', text: null, questions: [{ question: 'price' }, 'location', { question: '' }, null], images: null, audio: null });
  assert.deepEqual(c, { id: 5, description: 'Ask four questions', body: null, questions: ['price', 'location'], images: [], audio: null, audio_questions: [] });
});

test('сопоставление: только однозначное ФИО + школа + класс', () => {
  const index = buildIndex([
    { id: 1, full_name: 'Берёзкина Анна Ивановна', cls: '10А' }, { id: 2, full_name: 'Дубов Пётр Олегович', cls: '10 «Б»' },
    { id: 3, full_name: 'Клёнов Иван Петрович', cls: '9А' }, { id: 4, full_name: 'Клёнов Иван Петрович', cls: '9А' },
    { id: 5, full_name: 'Липова Мария', cls: '11А' },
  ]);
  const m = (name, cls, school = 'Гимназия Примакова') => matchProfile({ name, cls, school, complete: name.includes(' ') }, index);
  assert.equal(m('березкина  анна ивановна', '10 а').studentId, 1);
  assert.equal(m('Дубов Пётр Олегович', '10-Б').studentId, 2);
  assert.equal(m('Липова Мария Андреевна', '11А').studentId, 5, 'в Пульсе нет отчества');
  assert.deepEqual(m('Берёзкина Анна', '10А'), { reason: 'patronymic', candidates: [1] });
  assert.deepEqual(m('Берёзкина Анна Ивановна', '10Б'), { reason: 'class', candidates: [1] });
  assert.equal(m('Клёнов Иван Петрович', '9А').reason, 'several');
  assert.equal(m('Осинов Лев Львович', '9А').reason, 'not_found');
  assert.equal(m('Берёзкина Анна Ивановна', null).reason, 'incomplete');
  assert.ok(isOurSchool('АНОО «Областная гимназия им. Е.М. Примакова»'));
  assert.ok(!isOurSchool('Школа 5'));
});

test('запись: только разрешённый сервер, без ключа интеграции, только аудио', async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response(Buffer.from('abc'), { headers: { 'content-type': 'video/webm' } }); };
  const r = await fetchMedia({ config, fetch, url: 'https://ps.invalid/storage/a.webm' });
  assert.equal(r.mediaType, 'audio/webm');
  assert.equal(r.content.toString(), 'abc');
  assert.ok(!JSON.stringify(calls[0].init).includes(KEY));
  assert.equal(calls[0].init.redirect, 'error');
  for (const url of ['https://other.invalid/a.webm', 'http://ps.invalid/a.webm', 'https://127.0.0.1/a', 'file:///etc/passwd']) {
    await assert.rejects(fetchMedia({ config, fetch, url }), { code: 'media_address' });
  }
  assert.equal(calls.length, 1);
  const html = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
  const png = async () => new Response(Buffer.from('p'), { headers: { 'content-type': 'image/png' } });
  assert.equal((await fetchMedia({ config, fetch: png, url: '/img/1.png', kind: 'image' })).mediaType, 'image/png');
  await assert.rejects(fetchMedia({ config, fetch: png, url: '/img/1.png' }), { code: 'media_type' });
  await assert.rejects(fetchMedia({ config, fetch: html, url: 'https://ps.invalid/a' }), { code: 'media_type' });
});

test('страницы: ключ в заголовке, повтор при сбое сети, 401 без повтора', async () => {
  let n = 0;
  const flaky = async (url, init) => {
    n += 1;
    assert.equal(init.headers['X-Pulse-Api-Key'], KEY);
    assert.ok(!String(url).includes(KEY));
    if (n === 1) throw new Error('network');
    return json({ data: [{ id: 1 }], meta: { last_page: 1 } });
  };
  assert.equal((await fetchStudents({ config, fetch: flaky, retryMs: 1 })).length, 1);
  assert.equal(n, 2);
  let k = 0;
  await assert.rejects(fetchStudents({ config, fetch: async () => { k += 1; return json({}, 401); }, retryMs: 1 }), { code: 'key_rejected' });
  assert.equal(k, 1);
});

test('адрес PROspeaking только из PROSPEAKING_BASE_URL: пустой или с ошибкой выключает раздел, модуль работает', async () => {
  const teacher = capabilities(new Set(['teacher']));
  const bad = ['', '   ', 'не адрес', 'http://ps.invalid', 'ftp://ps.invalid', 'https://user:pw@ps.invalid', 'https://ps.invalid/?k=1', 'https://ps.invalid/#x', 'https://'];
  for (const value of [undefined, ...bad]) {
    const env = { PROSPEAKING_ENABLED: 'on', PROSPEAKING_AUDIO_ENABLED: 'on', PROSPEAKING_PULSE_API_KEY: KEY };
    if (value !== undefined) env.PROSPEAKING_BASE_URL = value;
    const cfg = readConfig(env);
    assert.equal(cfg.enabled, false, String(value));
    assert.equal(cfg.baseUrl, null);
    assert.deepEqual(cfg.mediaHosts, []);
    assert.equal(prospeaking.visible(teacher, cfg), null);
    const r = await prospeaking.route({ db: null, user: { id: 1 }, userId: 1, caps: teacher, path: '/groups', method: 'GET', data: {}, config: cfg });
    assert.equal(r.status, 404);
    assert.equal((await runSync({ db: null, config: cfg })).body.error, 'no_base_url');
    await assert.rejects(fetchStudents({ config: cfg, fetch: async () => { throw new Error('не должно звать'); } }), { code: 'no_base_url' });
    await assert.rejects(fetchMedia({ config: cfg, fetch: async () => { throw new Error('не должно звать'); }, url: '/a.webm' }), { code: 'media_address' });
  }
  const good = readConfig({ PROSPEAKING_ENABLED: 'on', PROSPEAKING_BASE_URL: ' https://ps.invalid/ ' });
  assert.deepEqual([good.enabled, good.baseUrl, good.mediaHosts], [true, 'https://ps.invalid', ['ps.invalid']]);
  assert.equal(readConfig({ PROSPEAKING_BASE_URL: 'https://ps.invalid' }).enabled, false, 'без PROSPEAKING_ENABLED раздел выключен');

  // Остальной «Мониторинг» при ошибочном адресе работает как раньше: /me отвечает, вкладки PROspeaking нет.
  const route = require('../server/routes.cjs');
  const saved = { ...process.env };
  Object.assign(process.env, { PROSPEAKING_ENABLED: 'on', PROSPEAKING_BASE_URL: 'не адрес' });
  try {
    const db = { query: async () => ({ rows: [{ role: 'teacher' }] }) };
    const me = await route({ path: '/me', method: 'GET', user: { id: 1, full_name: 'Учитель' }, db });
    assert.equal(me.status, 200);
    assert.equal(me.body.prospeaking, null);
    assert.equal(me.body.capabilities.editOwnGroups, true);
    assert.equal((await route({ path: '/prospeaking/groups', method: 'GET', user: { id: 1 }, db })).status, 404);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

const url = process.env.MONITORING_TEST_DATABASE_URL;

test('PROspeaking в базе', { skip: !url && 'нет MONITORING_TEST_DATABASE_URL' }, async (t) => {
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
    CREATE TABLE pulse_read.group_teachers (teacher_id int, group_id int);
    CREATE TABLE pulse_read.classes (id int, code_display text);
    CREATE TABLE pulse_read.students (id int, full_name text, class_id int);
    CREATE TABLE pulse_read.group_memberships (id int, student_id int, group_id int);
    CREATE TABLE pulse_read.users (id int, full_name text);
    INSERT INTO pulse_read.academic_years VALUES (1, '2026/2027', true, '2026-09-01');
    INSERT INTO pulse_read.groups VALUES (1, '10 AA', 'AA', 'main', 10, 1, NULL), (2, '10 AB', 'AB', 'main', 10, 1, NULL);
    INSERT INTO pulse_read.users VALUES (101, 'Учитель 1'), (102, 'Учитель 2'), (103, 'Администратор 1');
    INSERT INTO pulse_read.english_teachers VALUES (1, 101, 'Учитель 1', NULL), (2, 102, 'Учитель 2', NULL);
    INSERT INTO pulse_read.group_teachers VALUES (1, 1), (2, 2);
    INSERT INTO pulse_read.classes VALUES (1, '10А'), (2, '10Б');
    INSERT INTO pulse_read.students VALUES (11, 'Берёзкина Анна Ивановна', 1), (12, 'Дубов Пётр Олегович', 1), (21, 'Клёнов Иван Петрович', 2);
    INSERT INTO pulse_read.group_memberships VALUES (1, 11, 1), (2, 12, 1), (3, 21, 2);
  `);
  await db.query('DROP SCHEMA IF EXISTS monitoring CASCADE; CREATE SCHEMA monitoring');
  const dir = path.join(__dirname, '..', 'migrations');
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) await db.query(fs.readFileSync(path.join(dir, file), 'utf8'));

  const T = '2026-12-18T10:00:00Z';
  const TYPES = ['reading', 'picture_question', 'audio_interview', 'pictures_compare'];
  // Ответы нарочно в обратном порядке, task_id не совпадает с номером задания.
  const exam = (id, { skip = [], audio = true, title } = {}) => ({
    id, type: 'exam', variant_id: 4, variant_title: title || 'Nature and Environment', exam_type: 'use', started_at: T, finished_at: T, updated_at: T,
    answers: [4, 3, 2, 1].filter(n => !skip.includes(n)).map(n => ({
      id: id * 10 + n, task_id: 27 + n, created_at: T, updated_at: T, audio_url: audio ? `https://ps.invalid/rec/${id}-${n}.webm` : null, self_check: null,
      task: {
        id: 27 + n, type: TYPES[n - 1], title: '', description: `Task ${n}`, text: n === 1 ? 'Reading text' : null, questions: n === 2 ? [{ question: 'price' }, { question: 'location' }] : [],
        images: n === 4 ? ['https://ps.invalid/img/1.png', 'https://ps.invalid/img/2.png'] : [],
        audio: n === 3 ? 'https://ps.invalid/task/intro.mp3' : null, audio_questions: n === 3 ? ['https://ps.invalid/task/q1.mp3', 'https://ps.invalid/task/q2.mp3'] : [],
      },
    })),
  });
  const person = (id, last, first, middle, cls, attempts = [], school = 'Гимназия Примакова') => ({
    id, updated_at: T, nickname: `n${id}`, last_name: last, first_name: first, middle_name: middle, school, class_name: cls, profile_completed: true, attempts,
  });
  let feed = [
    person(1, 'Березкина', 'Анна', 'Ивановна', '10 а', [exam(500), exam(501, { skip: [3] })]),
    person(2, 'Клёнов', 'Иван', 'Петрович', '10Б', [exam(600)]),
    person(3, 'Дубов', 'Пётр', 'Олегович', '10Б', [exam(700)]),
    person(4, 'Чужой', 'Семён', 'Ильич', '10А', [exam(800)], 'Школа 5'),
    person(5, 'Неизвестный', 'Олег', null, null, [exam(900)], null),
  ];
  let calls = [];
  let breakPage = 0;
  const fetch = async (u, init) => {
    const q = new URL(u);
    if (q.pathname.startsWith('/rec/')) { calls.push(q.pathname); return new Response(Buffer.from(`звук ${q.pathname}`), { headers: { 'content-type': 'audio/webm' } }); }
    if (q.pathname.startsWith('/img/') || q.pathname.startsWith('/task/')) {
      calls.push(q.pathname);
      return new Response(Buffer.from(q.pathname), { headers: { 'content-type': q.pathname.startsWith('/img/') ? 'image/png' : 'audio/mpeg' } });
    }
    assert.equal(init.headers['X-Pulse-Api-Key'], KEY);
    const page = Number(q.searchParams.get('page'));
    const since = q.searchParams.get('updated_since');
    calls.push({ page, since });
    if (page === breakPage) return json({}, 500);
    const rows = since ? feed.filter(p => p.updated_at > since) : feed;
    const per = 2;
    return json({ data: rows.slice((page - 1) * per, page * per), meta: { current_page: page, last_page: Math.max(1, Math.ceil(rows.length / per)), per_page: per, total: rows.length } });
  };
  const sync = () => runSync({ db, config, fetch, retryMs: 1 });
  const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM monitoring.prospeaking_${table}`)).rows[0].n;
  const state = async () => (await db.query('SELECT * FROM monitoring.prospeaking_state')).rows[0];
  const teacher = capabilities(new Set(['teacher']));
  const admin = capabilities(new Set(['data_admin']));
  const call = (userId, caps, p, method = 'GET', data = {}, cfg = config) => prospeaking.route({ db, user: { id: userId }, userId, caps, path: p, method, data, config: cfg, fetch });

  await t.test('сбой на второй странице первой загрузки: ничего не записано, отметка не сдвинута', async () => {
    breakPage = 2;
    const r = await sync();
    assert.equal(r.status, 502);
    assert.equal(await count('links'), 0);
    const s = await state();
    assert.deepEqual([s.synced_through, s.running_since, s.last_error, s.needs_full], [null, null, 'unavailable', true]);
    breakPage = 0;
  });

  await t.test('полная загрузка: все страницы, лишние люди не сохраняются', async () => {
    calls = [];
    const r = await sync();
    assert.equal(r.status, 200);
    assert.deepEqual(calls.map(c => c.page), [1, 2, 3]);
    const links = (await db.query('SELECT external_id::int AS id, student_id, status, reason, profile_name FROM monitoring.prospeaking_links ORDER BY 1')).rows;
    assert.deepEqual(links, [
      { id: 1, student_id: 11, status: 'linked', reason: null, profile_name: null },
      { id: 2, student_id: 21, status: 'linked', reason: null, profile_name: null },
      { id: 3, student_id: null, status: 'pending', reason: 'class', profile_name: 'Дубов Пётр Олегович' },
    ]);
    assert.equal(await count('attempts'), 3, 'у спорной учётной записи попытки не загружены');
    assert.equal(await count('answers'), 11);
  });

  await t.test('повторная загрузка: updated_since и без дублей', async () => {
    calls = [];
    const before = await state();
    assert.equal((await sync()).status, 200);
    assert.ok(calls[0].since);
    assert.equal(calls[0].since, new Date(before.synced_through).toISOString());
    await db.query('UPDATE monitoring.prospeaking_state SET needs_full = true');
    assert.equal((await sync()).status, 200);
    assert.deepEqual([await count('links'), await count('attempts'), await count('answers')], [3, 3, 11]);
  });

  await t.test('сбой при обновлении: прежние данные и отметка целы', async () => {
    const before = await state();
    await db.query('UPDATE monitoring.prospeaking_state SET needs_full = true');
    breakPage = 3;
    assert.equal((await sync()).status, 502);
    breakPage = 0;
    const after = await state();
    assert.deepEqual([after.synced_through, after.needs_full], [before.synced_through, true]);
    assert.equal(await count('answers'), 11);
    assert.equal((await sync()).status, 200);
  });

  await t.test('одна загрузка за раз; зависшая не мешает', async () => {
    await db.query('UPDATE monitoring.prospeaking_state SET running_since = now()');
    assert.equal((await sync()).status, 409);
    await db.query("UPDATE monitoring.prospeaking_state SET running_since = now() - interval '1 hour'");
    assert.equal((await sync()).status, 200);
  });

  await t.test('назначенный учитель: группа, ученик, попытка, четыре записи по своим заданиям', async () => {
    const groups = (await call(101, teacher, '/groups')).body.groups;
    assert.deepEqual(groups.map(g => [g.title, g.students, g.with_attempts]), [['10 AA', 2, 1]]);
    const students = (await call(101, teacher, '/groups/1')).body.students;
    assert.deepEqual(students.map(s => [s.full_name, s.attempts]), [['Берёзкина Анна Ивановна', 2], ['Дубов Пётр Олегович', 0]]);
    const attempts = (await call(101, teacher, '/groups/1/students/11')).body.attempts;
    assert.deepEqual(attempts.map(a => [a.id, a.records]), [[501, 3], [500, 4]]);
    const r = await call(101, teacher, '/groups/1/students/11/attempts/500');
    assert.deepEqual(r.body.answers.map(a => [a.number, a.id, a.state]), [[1, 5001, 'ready'], [2, 5002, 'ready'], [3, 5003, 'ready'], [4, 5004, 'ready']]);
    assert.equal(r.body.attempt.variant, 'Nature and Environment');
    assert.ok(!JSON.stringify(r.body).includes('ps.invalid'), 'адрес записи в браузер не уходит');
    for (const a of r.body.answers) {
      const audio = await call(101, teacher, `/groups/1/answers/${a.id}/audio`);
      assert.equal(audio.status, 200);
      assert.equal(audio.headers['Cache-Control'], 'no-store');
      assert.equal(Buffer.from(audio.body.content_base64, 'base64').toString(), `звук /rec/500-${a.number}.webm`);
    }
  });

  await t.test('нет одной записи: строка «Нет записи», остальные на месте', async () => {
    const r = await call(101, teacher, '/groups/1/students/11/attempts/501');
    assert.deepEqual(r.body.answers.map(a => [a.number, a.state]), [[1, 'ready'], [2, 'ready'], [3, 'none'], [4, 'ready']]);
  });

  await t.test('материалы задания рядом с ответом: без адресов, файлы через сервер', async () => {
    const r = await call(101, teacher, '/groups/1/students/11/attempts/500');
    const [t1, t2, t3, t4] = r.body.answers.map(a => a.task);
    assert.equal(t1.text, 'Reading text');
    assert.deepEqual(t2.questions, ['price', 'location']);
    assert.deepEqual([t3.audio, t3.audio_questions, t4.images], [true, 2, 2]);
    const file = async (p) => { const x = await call(101, teacher, `/groups/1/answers/${p}`); return x.status === 200 ? Buffer.from(x.body.content_base64, 'base64').toString() : x.status; };
    assert.equal(await file('5004/task/images/1'), '/img/2.png');
    assert.equal(await file('5003/task/questions/0'), '/task/q1.mp3');
    assert.equal(await file('5003/task/intro/0'), '/task/intro.mp3');
    assert.equal(await file('5004/task/images/2'), 404);
    assert.equal(await file('5001/task/images/0'), 404);
    // Задание поправили в тренажёре: следующая загрузка обновляет его, строк не прибавляется.
    feed[0].attempts[0].answers.find(a => a.id === 5001).task.text = 'New text';
    feed[0].attempts[1].answers.find(a => a.id === 5011).task.text = 'New text';
    for (const p of feed) for (const x of p.attempts) for (const a of x.answers) if (a.task.id === 28) a.task.text = 'New text';
    await db.query('UPDATE monitoring.prospeaking_state SET needs_full = true');
    assert.equal((await sync()).status, 200);
    assert.equal((await call(101, teacher, '/groups/1/students/11/attempts/500')).body.answers[0].task.text, 'New text');
    assert.equal(await count('tasks'), 4);
  });

  await t.test('учитель другой группы, гость, завуч и заведующая: ничего не получают и по прямой ссылке', async () => {
    calls = [];
    for (const f of ['audio', 'task/images/0', 'task/questions/0']) {
      assert.equal((await call(102, teacher, `/groups/1/answers/5003/${f}`)).status, 403);
      assert.equal((await call(102, teacher, `/groups/2/answers/5003/${f}`)).status, 404, 'чужой ответ через свою группу');
      assert.equal((await call(null, capabilities(new Set()), `/groups/1/answers/5003/${f}`)).status, 403);
      for (const role of ['deputy', 'department_head']) assert.equal((await call(103, capabilities(new Set([role])), `/groups/1/answers/5003/${f}`)).status, 403);
    }
    assert.equal((await call(102, teacher, '/groups/2/students/11')).status, 404);
    assert.equal((await call(102, teacher, '/groups/2/students/21/attempts/500')).status, 404);
    assert.equal((await call(101, teacher, '/admin')).status, 403);
    assert.deepEqual(calls, [], 'к PROspeaking запросов не было');
  });

  await t.test('администратор данных видит и слышит все текущие группы, прошлогодние нет', async () => {
    await db.query("INSERT INTO pulse_read.academic_years VALUES (2, '2025/2026', false, '2025-09-01'); INSERT INTO pulse_read.groups VALUES (9, '9 AA', 'AA', 'main', 9, 2, NULL)");
    assert.deepEqual((await call(103, admin, '/groups')).body.groups.map(g => [g.id, g.own]), [[1, false], [2, false]]);
    assert.equal((await call(103, admin, '/groups/1/answers/5001/audio')).status, 200);
    assert.equal((await call(103, admin, '/groups/2/answers/6001/audio')).status, 200);
    assert.equal((await call(103, admin, '/groups/9')).status, 403);
    const both = capabilities(new Set(['teacher', 'data_admin']));
    assert.deepEqual((await call(101, both, '/groups')).body.groups.map(g => [g.id, g.own]), [[1, true], [2, false]]);
  });

  await t.test('ученик перешёл в другую группу: прежний учитель доступ теряет, новый получает', async () => {
    await db.query('UPDATE pulse_read.group_memberships SET group_id = 2 WHERE student_id = 11');
    assert.equal((await call(101, teacher, '/groups/1/answers/5001/audio')).status, 404);
    assert.equal((await call(102, teacher, '/groups/2/answers/5001/audio')).status, 200);
    await db.query('UPDATE pulse_read.group_memberships SET group_id = 1 WHERE student_id = 11');
  });

  await t.test('выключатели: раздел и прослушивание по умолчанию закрыты', async () => {
    const off = readConfig({});
    assert.equal((await call(101, teacher, '/groups', 'GET', {}, off)).status, 404);
    assert.equal(prospeaking.visible(teacher, off), null);
    const quiet = readConfig({ PROSPEAKING_ENABLED: 'on', PROSPEAKING_BASE_URL: 'https://ps.invalid' });
    assert.equal((await call(101, teacher, '/groups/1/answers/5001/audio', 'GET', {}, quiet)).status, 503);
    assert.equal((await call(101, teacher, '/groups/1/students/11/attempts/500', 'GET', {}, quiet)).body.audio_enabled, false);
  });

  await t.test('спорная запись: учитель её не видит, после подтверждения приходят старые попытки', async () => {
    const page = (await call(103, admin, '/admin')).body;
    assert.deepEqual(page.pending.map(p => [p.external_id, p.candidates.map(c => c.id)]), [[3, [12]]]);
    assert.ok(!JSON.stringify(page).includes(KEY));
    assert.equal((await call(103, admin, '/admin/links/3/confirm', 'POST', { student_id: 9999 })).status, 400);
    assert.equal((await call(103, admin, '/admin/links/3/confirm', 'POST', { student_id: 12 })).status, 200);
    calls = [];
    assert.equal((await call(103, admin, '/admin/sync', 'POST')).status, 200);
    assert.equal(calls[0].since, null, 'полная загрузка');
    assert.deepEqual((await call(101, teacher, '/groups/1/students/12')).body.attempts.map(a => a.id), [700]);
    // Анкету переписали под другого ученика: связь держится на номере и не меняется.
    feed[2] = { ...feed[2], last_name: 'Клёнов', first_name: 'Иван', middle_name: 'Петрович', class_name: '10Б', updated_at: new Date(Date.now() + 1000).toISOString() };
    assert.equal((await sync()).status, 200);
    assert.equal((await db.query('SELECT student_id FROM monitoring.prospeaking_links WHERE external_id = 3')).rows[0].student_id, 12);
  });

  await t.test('связь сняли: ответы удалены и сами не возвращаются', async () => {
    assert.equal((await call(103, admin, '/admin/links/3/unlink', 'POST')).status, 200);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM monitoring.prospeaking_attempts WHERE external_id = 3')).rows[0].n, 0);
    assert.equal((await sync()).status, 200);
    const l = (await db.query('SELECT status, reason FROM monitoring.prospeaking_links WHERE external_id = 3')).rows[0];
    assert.deepEqual(l, { status: 'pending', reason: 'unlinked' });
    assert.deepEqual((await call(101, teacher, '/groups/1/students/12')).body.attempts, []);
  });

  await t.test('вторая учётная запись на того же ученика не привязывается сама', async () => {
    feed.push(person(6, 'Берёзкина', 'Анна', 'Ивановна', '10А', [exam(950)]));
    feed[feed.length - 1].updated_at = new Date(Date.now() + 1000).toISOString();
    assert.equal((await sync()).status, 200);
    const l = (await db.query('SELECT status, reason FROM monitoring.prospeaking_links WHERE external_id = 6')).rows[0];
    assert.deepEqual(l, { status: 'pending', reason: 'account' });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM monitoring.prospeaking_attempts WHERE id = 950')).rows[0].n, 0);
  });

  await t.test('класс исправили в Пульсе: анкета подходит, загрузка сама становится полной', async () => {
    feed.push(person(7, 'Ясенева', 'Ольга', 'Павловна', '10Б', [exam(960)]));
    await db.query("INSERT INTO pulse_read.students VALUES (22, 'Ясенева Ольга Павловна', 1); INSERT INTO pulse_read.group_memberships VALUES (4, 22, 2)");
    await db.query('UPDATE monitoring.prospeaking_state SET needs_full = true');
    await sync();
    assert.equal((await db.query('SELECT reason FROM monitoring.prospeaking_links WHERE external_id = 7')).rows[0].reason, 'class');
    await db.query('UPDATE pulse_read.students SET class_id = 2 WHERE id = 22');
    assert.equal((await sync()).body.full, true);
    assert.deepEqual((await call(102, teacher, '/groups/2/students/22')).body.attempts.map(a => a.id), [960]);
  });

  await t.test('срок хранения истёк: запись видна как истёкшая, прежний ответ не удалён', async () => {
    feed[0] = { ...feed[0], attempts: [exam(500, { audio: false }), exam(501, { skip: [3] })] };
    await db.query('UPDATE monitoring.prospeaking_state SET needs_full = true');
    assert.equal((await sync()).status, 200);
    const r = await call(101, teacher, '/groups/1/students/11/attempts/500');
    assert.deepEqual(r.body.answers.map(a => a.state), ['expired', 'expired', 'expired', 'expired']);
    assert.equal((await call(101, teacher, '/groups/1/answers/5001/audio')).status, 410);
  });
});
