'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  VISIT_CHECKLIST_TITLE,
  displayVisitChecklistTitle,
  ensureVisitFormatSelfAnalysis,
  ensureSubjectSelectFromSeed,
  normalizeSavedChecklist,
  resolvePublicLessonVisitDirectory,
  buildTeacherUnitMap,
  sanitizeNewTeacherIds,
  loadSeedDirectory,
  applyTeacherAliases,
  teacherAliasKey,
  ordinaryChecklistPause,
} = require('./lesson-visit-checklist');

test('ordinary checklist pause follows Moscow calendar boundaries and provides the special form link', () => {
  assert.equal(ordinaryChecklistPause(Date.parse('2026-11-15T23:59:59.999+03:00')), null);
  const pause = ordinaryChecklistPause(Date.parse('2026-11-16T00:00:00+03:00'));
  assert.equal(pause.form_url, '/view/lesson-visit/phenomenon-lesson-2026');
  assert.equal(pause.resumes_at, '2026-11-18T21:00:00.000Z');
  assert.equal(ordinaryChecklistPause(Date.parse('2026-11-18T23:59:59.999+03:00')).error, pause.error);
  assert.equal(ordinaryChecklistPause(Date.parse('2026-11-19T00:00:00+03:00')), null);
});

test('displayVisitChecklistTitle strips 4.0 from user-visible names', () => {
  assert.equal(displayVisitChecklistTitle('Чек-лист 4.0'), VISIT_CHECKLIST_TITLE);
  assert.equal(displayVisitChecklistTitle('Чек-лист посещения урока 4.0'), 'Чек-лист посещения урока');
  assert.equal(displayVisitChecklistTitle('Чек-лист посещения урока'), 'Чек-лист посещения урока');
  assert.equal(displayVisitChecklistTitle(''), VISIT_CHECKLIST_TITLE);
});

test('ensureSubjectSelectFromSeed upgrades stale text subject to seed select options', () => {
  const stale = {
    v: 1,
    generalFields: [{ id: 'subject', label: 'Предмет', type: 'text', required: true }],
    sections: [],
  };
  const patched = ensureSubjectSelectFromSeed(stale);
  const subject = patched.generalFields.find((f) => f.id === 'subject');
  assert.equal(subject.type, 'select');
  assert.ok(Array.isArray(subject.options));
  assert.ok(subject.options.length >= 35);
  assert.ok(subject.options.includes('Алгебра'));
  assert.ok(subject.options.includes('Информатика'));
});

test('normalizeSavedChecklist patches visit format and subject together', () => {
  const stale = {
    v: 1,
    generalFields: [
      { id: 'visit_format', label: 'Формат посещения урока', type: 'radio', options: ['очно', 'онлайн'] },
      { id: 'subject', label: 'Предмет', type: 'text', required: true },
    ],
    sections: [],
  };
  const patched = normalizeSavedChecklist(stale);
  assert.ok(patched.generalFields.find((f) => f.id === 'visit_format').options.includes('Самоанализ'));
  assert.equal(patched.generalFields.find((f) => f.id === 'subject').type, 'select');
});

test('resolvePublicLessonVisitDirectory prefers seed roster over stale DB snapshot', () => {
  const stale = {
    departments: [{ id: 'dept_old', name: 'Старая кафедра' }],
    teachers: [{ id: 'teacher_old', name: 'Старый Педагог', departmentId: 'dept_old' }],
  };
  const seed = {
    departments: [{ id: 'dept_9', name: 'Международный департамент' }],
    teachers: [{ id: 'teacher_1', name: 'Паньокколо Даниэль Фрэнсис', departmentId: 'dept_9' }],
  };
  const resolved = resolvePublicLessonVisitDirectory(stale, seed);
  assert.equal(resolved.teachers[0].name, 'Паньокколо Даниэль Фрэнсис');
  assert.equal(resolved.departments[0].id, 'dept_9');
});

test('ensureVisitFormatSelfAnalysis adds Самоанализ without duplicating', () => {
  const patched = ensureVisitFormatSelfAnalysis({
    v: 1,
    generalFields: [{ id: 'visit_format', label: 'Формат посещения урока', type: 'radio', options: ['очно', 'онлайн'] }],
    sections: [],
  });
  assert.deepEqual(patched.generalFields[0].options, ['очно', 'онлайн', 'Самоанализ']);
  const again = ensureVisitFormatSelfAnalysis(patched);
  assert.deepEqual(again.generalFields[0].options, ['очно', 'онлайн', 'Самоанализ']);
});

function draftWith(sections, options, extra = {}) {
  return {
    state_json: {
      draft: {
        checklist: {
          generalFields: [{ id: 'visit_format', options }],
          sections: Array.from({ length: sections }, (_, i) => ({ id: `s${i + 1}` })),
        },
      },
    },
    ...extra,
  };
}

test('pickLatestSharedVisitChecklist prefers 10-block rubric over a newer 9-block', () => {
  const { pickLatestSharedVisitChecklist } = require('./lesson-visit-checklist');
  const nine = draftWith(9, ['очно', 'онлайн', 'Самоанализ'], {
    id: 9,
    form_token: 'old9',
    created_at: '2026-09-08T00:00:00.000Z',
    updated_at: '2026-09-08T12:00:00.000Z',
  });
  const ten = draftWith(10, ['очно', 'онлайн', 'Самоанализ'], {
    id: 3,
    form_token: 'new10',
    created_at: '2026-09-07T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
  });
  const picked = pickLatestSharedVisitChecklist([nine, ten]);
  assert.equal(picked.form_token, 'new10');
  assert.equal(picked.id, 3);
});

test('pickLatestSharedVisitChecklist uses created_at then id, not updated_at', () => {
  const { pickLatestSharedVisitChecklist } = require('./lesson-visit-checklist');
  const older = draftWith(10, ['очно', 'онлайн', 'Самоанализ'], {
    id: 2,
    form_token: 'older',
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-08T00:00:00.000Z',
  });
  const newer = draftWith(10, ['очно', 'онлайн', 'Самоанализ'], {
    id: 4,
    form_token: 'newer',
    created_at: '2026-09-07T00:00:00.000Z',
    updated_at: '2026-09-07T00:00:00.000Z',
  });
  assert.equal(pickLatestSharedVisitChecklist([older, newer]).form_token, 'newer');
  const sameTimeLow = draftWith(10, ['очно', 'онлайн', 'Самоанализ'], {
    id: 5,
    form_token: 'low',
    created_at: '2026-09-07T00:00:00.000Z',
  });
  const sameTimeHigh = draftWith(10, ['очно', 'онлайн', 'Самоанализ'], {
    id: 8,
    form_token: 'high',
    created_at: '2026-09-07T00:00:00.000Z',
  });
  assert.equal(pickLatestSharedVisitChecklist([sameTimeLow, sameTimeHigh]).form_token, 'high');
});

test('buildTeacherUnitMap matches staff by normalized name and keeps every unit', () => {
  const teachers = [
    { id: 't1', name: 'Учитель Первый' },
    { id: 't2', name: 'Учёный Второй' },
    { id: 't3', name: 'Учитель Третий' },
    { id: 't4', name: 'Учитель Четвёртый' },
  ];
  const staff = [
    { full_name: '  учитель  первый ', department: 'Подразделение A' },
    { full_name: 'Ученый Второй', department: 'Подразделение B' },
    { full_name: 'Ученый Второй', department: 'Подразделение A' },
    { full_name: 'Ученый Второй', department: 'Подразделение A' },
    { full_name: 'Учитель Четвертый', department: '' },
    { full_name: '', department: 'Подразделение C' },
  ];
  assert.deepEqual(buildTeacherUnitMap(staff, teachers), {
    t1: ['Подразделение A'],
    t2: ['Подразделение A', 'Подразделение B'],
    t3: [],
    t4: [],
  });
});

test('buildTeacherUnitMap tolerates empty input', () => {
  assert.deepEqual(buildTeacherUnitMap(null, null), {});
  assert.deepEqual(buildTeacherUnitMap([], [{ id: 1, name: 'Учитель' }]), { 1: [] });
});

test('sanitizeNewTeacherIds keeps known ids once, sorted, and rejects bad shapes', () => {
  const teachers = [{ id: 'teacher_2' }, { id: 'teacher_10' }, { id: 'teacher_3' }];
  assert.deepEqual(
    sanitizeNewTeacherIds([' teacher_10', 'teacher_2', 'teacher_2', 'unknown'], teachers),
    ['teacher_2', 'teacher_10'],
  );
  assert.deepEqual(sanitizeNewTeacherIds([], teachers), []);
  assert.equal(sanitizeNewTeacherIds('teacher_2', teachers), null);
  assert.equal(sanitizeNewTeacherIds([1], teachers), null);
  assert.equal(sanitizeNewTeacherIds([''], teachers), null);
  assert.equal(sanitizeNewTeacherIds(['x'.repeat(65)], teachers), null);
  assert.equal(sanitizeNewTeacherIds(new Array(501).fill('teacher_2'), teachers), null);
  assert.deepEqual(sanitizeNewTeacherIds(['teacher_2'], null), []);
});

// --- PUT patch.newTeacherIds: серверная проверка прав ---------------------------------
const Module = require('module');
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'nodemailer') return { createTransport: () => ({ sendMail: async () => ({}) }) };
  return originalLoad.call(this, request, ...rest);
};
const projects = require('../lesson-visit-projects');
Module._load = originalLoad;

const access = require('./visit-checklist-analytics-access');

// Условные адреса: настоящие почты в тестах не используются.
const DIRECTOR_MAIL = 'director.test@example.test';
const OTHER_MAIL = 'other.test@example.test';

function patchPool(ownerId, storedList) {
  const calls = [];
  const seedIds = loadSeedDirectory().teachers.slice(0, 3).map((t) => t.id);
  const draft = { directory: { departments: [], teachers: [] } };
  if (storedList) draft.newTeacherIds = storedList;
  return {
    calls,
    seedIds,
    async query(sql, args) {
      calls.push({ sql, args });
      if (sql.includes('SELECT id, user_id FROM lesson_visit_projects')) return { rows: [{ id: 7, user_id: ownerId }] };
      if (sql.includes('SELECT id, title, state_json, created_at')) {
        return { rows: [{ id: 7, title: 'T', state_json: { draft }, form_token: 'f', director_share_token: 'd' }] };
      }
      if (sql.includes('SELECT id, title, state_json')) return { rows: [{ id: 7, title: 'T', state_json: { draft } }] };
      if (sql.includes('COUNT(*)')) return { rows: [{ c: 0 }] };
      if (sql.startsWith('UPDATE')) return { rows: [{ id: 7, form_token: 'f', director_share_token: 'd' }] };
      throw new Error(`unexpected sql: ${sql}`);
    },
  };
}
const writes = (pool) => pool.calls.filter((c) => c.sql.trimStart().startsWith('UPDATE'));
const putBody = (value) => ({ body: JSON.stringify(value) });
const director = { id: 12, email: DIRECTOR_MAIL.toUpperCase(), permissions: ['pulse.analytics.all'] };
const analyst = { id: 14, email: OTHER_MAIL, permissions: ['pulse.analytics.all'] };
const plainUser = { id: 13, email: 'plain.test@example.test', permissions: [] };

function withDirectorAccess(fn) {
  return async () => {
    access.DIRECTOR_SUMMARY_ACCESS.emails.push(DIRECTOR_MAIL);
    try {
      await fn();
    } finally {
      access.DIRECTOR_SUMMARY_ACCESS.emails.length = 0;
    }
  };
}

test('canUseDirectorSummary: by session email only, closed by default', () => {
  const { canUseDirectorSummary, VISIT_CHECKLIST_ANALYTICS_PEOPLE } = access;
  const listed = { personKeys: [], emails: ['Director.Test@Example.test'] };
  assert.equal(canUseDirectorSummary({ email: DIRECTOR_MAIL }, listed), true);
  assert.equal(canUseDirectorSummary({ email: `  ${DIRECTOR_MAIL.toUpperCase()} ` }, listed), true);
  assert.equal(canUseDirectorSummary({ email: OTHER_MAIL }, listed), false);
  assert.equal(canUseDirectorSummary(null, listed), false);
  assert.equal(canUseDirectorSummary({}, listed), false);
  assert.equal(canUseDirectorSummary({ email: '' }, { personKeys: [], emails: [''] }), false);
  // право аналитики, ФИО и id доступа не дают
  assert.equal(canUseDirectorSummary({ id: 12, permissions: ['pulse.analytics.all', 'pulse.director.checklist'], display_name: 'Director Test' }, listed), false);
  // право «*» (полный доступ администратора) открывает экран и без списков
  assert.equal(canUseDirectorSummary({ id: 12, permissions: ['*'] }, { personKeys: [], emails: [], userIds: [] }), true);
  assert.equal(canUseDirectorSummary({ permissions: ['x', '*'] }, { personKeys: [], emails: [] }), true);
  assert.equal(canUseDirectorSummary({ permissions: '*' }, { personKeys: [], emails: [] }), false);
  // по умолчанию открыто только двум записям из файла, по их почте; чужая почта и права аналитики не помогают
  assert.deepEqual(access.DIRECTOR_SUMMARY_ACCESS.personKeys, ['maisuradze', 'kostyukovich']);
  assert.deepEqual(access.DIRECTOR_SUMMARY_ACCESS.emails, []);
  assert.deepEqual(access.DIRECTOR_SUMMARY_ACCESS.userIds, [52, 97, 30]);
  assert.equal(canUseDirectorSummary({ id: 52 }), true);
  assert.equal(canUseDirectorSummary({ id: '52' }), true);
  assert.equal(canUseDirectorSummary({ id: 97 }), true);
  assert.equal(canUseDirectorSummary({ id: 98, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }), false);
  assert.equal(canUseDirectorSummary({ id: 98, permissions: ['*'] }), true);
  assert.equal(canUseDirectorSummary({ id: 53, permissions: ['pulse.director.checklist'] }), false);
  assert.equal(canUseDirectorSummary({ email: DIRECTOR_MAIL, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }), false);
  const byEmail = (key) => VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === key).emails;
  for (const key of ['maisuradze', 'kostyukovich']) {
    for (const email of byEmail(key)) assert.equal(canUseDirectorSummary({ email }), true, email);
  }
  for (const key of VISIT_CHECKLIST_ANALYTICS_PEOPLE.map((p) => p.key).filter((k) => !['maisuradze', 'kostyukovich'].includes(k))) {
    for (const email of byEmail(key)) assert.equal(canUseDirectorSummary({ email, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }), false, key);
  }
  // номер учётной записи работает отдельно от почты и не путается с другими номерами
  const byId = { personKeys: [], emails: [], userIds: [4242] };
  assert.equal(canUseDirectorSummary({ id: 4242, email: OTHER_MAIL }, byId), true);
  assert.equal(canUseDirectorSummary({ id: '4242' }, byId), true);
  assert.equal(canUseDirectorSummary({ id: 4243, permissions: ['pulse.director.checklist'] }, byId), false);
  assert.equal(canUseDirectorSummary({ id: null }, byId), false);
  assert.equal(canUseDirectorSummary({ id: 4242 }, { personKeys: [], emails: [] }), false);
  const names = VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === 'maisuradze').full_names;
  assert.equal(canUseDirectorSummary({ display_name: names[0], permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }), false);
  // ключ записи из файла даёт только её почты, не ФИО
  const person = VISIT_CHECKLIST_ANALYTICS_PEOPLE[0];
  const byKey = { personKeys: [person.key], emails: [] };
  assert.equal(canUseDirectorSummary({ email: person.emails[0] }, byKey), true);
  assert.equal(canUseDirectorSummary({ display_name: person.full_names[0] }, byKey), false);
  assert.equal(canUseDirectorSummary({ email: VISIT_CHECKLIST_ANALYTICS_PEOPLE[1].emails[0] }, byKey), false);
});

test('patch.newTeacherIds: listed person may change only that field on a shared project', withDirectorAccess(async () => {
  const pool = patchPool(null);
  const ids = [pool.seedIds[1], pool.seedIds[0], pool.seedIds[0], 'not_a_teacher'];
  const r = await projects.handlePutLessonVisitProject(pool, null, false, director, 7, putBody({ patch: { newTeacherIds: ids } }));
  assert.equal(r.statusCode, 200);
  assert.deepEqual(JSON.parse(r.body).newTeacherIds, [pool.seedIds[0], pool.seedIds[1]].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
  const w = writes(pool);
  assert.equal(w.length, 1);
  assert.match(w[0].sql, /jsonb_build_object\('newTeacherIds'/);
  assert.doesNotMatch(w[0].sql, /updated_at|title|form_token|user_id/);
  assert.equal(JSON.parse(w[0].args[1]).includes('not_a_teacher'), false);
}));

test('patch.newTeacherIds: analyst, owner and plain user without the right get 403 and nothing is written', withDirectorAccess(async () => {
  for (const [who, owner] of [[analyst, null], [plainUser, 13], [plainUser, null], [analyst, 14]]) {
    const pool = patchPool(owner);
    const r = await projects.handlePutLessonVisitProject(pool, null, false, who, 7, putBody({ patch: { newTeacherIds: [] } }));
    assert.equal(r.statusCode, 403);
    assert.equal(writes(pool).length, 0);
  }
  const anonymous = await projects.handlePutLessonVisitProject(patchPool(null), null, false, null, 7, putBody({ patch: { newTeacherIds: [] } }));
  assert.equal(anonymous.statusCode, 403);
}));

test('patch.newTeacherIds: API key cannot save the list, even when a listed session is passed along', withDirectorAccess(async () => {
  const keyed = patchPool(null);
  assert.equal((await projects.handlePutLessonVisitProject(keyed, null, true, null, 7, putBody({ patch: { newTeacherIds: [] } }))).statusCode, 403);
  assert.equal((await projects.handlePutLessonVisitProject(keyed, null, true, director, 7, putBody({ patch: { newTeacherIds: [] } }))).statusCode, 403);
  assert.equal(writes(keyed).length, 0);
}));

test('patch.newTeacherIds: closed for everyone when the access list is empty, and for a listed address that does not match', async () => {
  const saved = access.DIRECTOR_SUMMARY_ACCESS.personKeys.splice(0);
  try {
    const pool = patchPool(null);
    const r = await projects.handlePutLessonVisitProject(pool, null, false, director, 7, putBody({ patch: { newTeacherIds: [] } }));
    assert.equal(r.statusCode, 403);
    assert.equal(writes(pool).length, 0);
  } finally {
    access.DIRECTOR_SUMMARY_ACCESS.personKeys.push(...saved);
  }
});

test('patch.newTeacherIds: a person listed by key passes with the address recorded in the access file', async () => {
  const email = access.VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === 'maisuradze').emails[0];
  const pool = patchPool(null);
  const r = await projects.handlePutLessonVisitProject(pool, null, false, { id: 30, email }, 7, putBody({ patch: { newTeacherIds: [] } }));
  assert.equal(r.statusCode, 200);
  const stranger = await projects.handlePutLessonVisitProject(patchPool(null), null, false, { id: 31, email: OTHER_MAIL, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }, 7, putBody({ patch: { newTeacherIds: [] } }));
  assert.equal(stranger.statusCode, 403);
});

test('patch.newTeacherIds: listed person cannot patch a project owned by another user', withDirectorAccess(async () => {
  const pool = patchPool(99);
  const r = await projects.handlePutLessonVisitProject(pool, null, false, director, 7, putBody({ patch: { newTeacherIds: [] } }));
  assert.equal(r.statusCode, 404);
  assert.equal(writes(pool).length, 0);
}));

test('patch mode accepts nothing but newTeacherIds', withDirectorAccess(async () => {
  for (const body of [
    { patch: { newTeacherIds: [], title: 'x' } },
    { patch: { title: 'x' } },
    { patch: { checklist: null } },
    { patch: {} },
    { patch: null },
    { patch: { newTeacherIds: 'teacher_1' } },
    { patch: { newTeacherIds: [] }, draft: { title: 'x' } },
    { patch: { newTeacherIds: [] }, title: 'x' },
  ]) {
    const pool = patchPool(null);
    const r = await projects.handlePutLessonVisitProject(pool, null, false, director, 7, putBody(body));
    assert.equal(r.statusCode, 400, JSON.stringify(body));
    assert.equal(writes(pool).length, 0);
  }
}));

test('analytics rights alone still do not allow a full project write', async () => {
  const pool = patchPool(null);
  const r = await projects.handlePutLessonVisitProject(pool, null, false, analyst, 7, putBody({ draft: { title: 'x' } }));
  assert.equal(r.statusCode, 404);
  assert.equal(writes(pool).length, 0);
});

test('full write keeps the stored list for everyone except the listed person', withDirectorAccess(async () => {
  const draft = { title: 'x', newTeacherIds: ['teacher_1'] };
  // владелец без права: список из тела отбрасывается, а в базе остаётся прежний
  const owned = patchPool(13, ['teacher_2']);
  const r = await projects.handlePutLessonVisitProject(owned, null, false, plainUser, 7, putBody({ draft }));
  assert.equal(r.statusCode, 200);
  assert.equal('newTeacherIds' in JSON.parse(r.body).draft, false);
  const [w] = writes(owned);
  assert.equal('newTeacherIds' in JSON.parse(w.args[2]).draft, false);
  assert.match(w.sql, /state_json->'draft'->'newTeacherIds'/);
  // ключ API ведёт себя так же
  const keyed = patchPool(null);
  await projects.handlePutLessonVisitProject(keyed, null, true, null, 7, putBody({ draft }));
  assert.match(writes(keyed)[0].sql, /state_json->'draft'->'newTeacherIds'/);
  // человек из списка пишет черновик как раньше
  const own = patchPool(12);
  const listed = await projects.handlePutLessonVisitProject(own, null, false, director, 7, putBody({ draft }));
  assert.deepEqual(JSON.parse(listed.body).draft.newTeacherIds, ['teacher_1']);
  assert.doesNotMatch(writes(own)[0].sql, /state_json->'draft'->'newTeacherIds'/);
}));

test('project GET: directorSummary flag is computed on the server and the list is hidden from others', withDirectorAccess(async () => {
  const stored = ['teacher_1', 'teacher_2'];
  const get = async (who, viaKey = false, owner = null) => {
    const r = await projects.handleGetLessonVisitProject(patchPool(owner, stored), null, viaKey, who, 7);
    assert.equal(r.statusCode, 200);
    return JSON.parse(r.body);
  };
  const forDirector = await get(director);
  assert.equal(forDirector.directorSummary, true);
  assert.deepEqual(forDirector.draft.newTeacherIds, stored);
  // собственный номер учётной записи отдаётся человеку, ключу API нет
  assert.equal(forDirector.viewerId, 12);
  assert.equal((await get(director, true)).viewerId, null);
  for (const [who, viaKey, owner] of [[analyst, false, null], [plainUser, false, 13], [null, true, null], [director, true, null]]) {
    const body = await get(who, viaKey, owner);
    assert.equal(body.directorSummary, false);
    assert.equal('newTeacherIds' in body.draft, false);
    assert.equal(JSON.stringify(body).includes('newTeacherIds'), false);
  }
}));

test('project GET and PATCH with the default list: both listed accounts are opened by number, others are not', async () => {
  const get = async (who) => {
    const r = await projects.handleGetLessonVisitProject(patchPool(null, ['teacher_1']), null, false, who, 7);
    assert.equal(r.statusCode, 200);
    return JSON.parse(r.body);
  };
  for (const id of [52, 97, 30]) {
    const body = await get({ id, email: OTHER_MAIL, permissions: ['pulse.analytics.all'] });
    assert.equal(body.directorSummary, true, String(id));
    assert.equal(body.viewerId, id);
    assert.deepEqual(body.draft.newTeacherIds, ['teacher_1']);
    const pool = patchPool(null);
    const r = await projects.handlePutLessonVisitProject(pool, null, false, { id, permissions: ['pulse.analytics.all'] }, 7, putBody({ patch: { newTeacherIds: [] } }));
    assert.equal(r.statusCode, 200, String(id));
  }
  for (const id of [51, 53, 96, 98]) {
    const body = await get({ id, email: OTHER_MAIL, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] });
    assert.equal(body.directorSummary, false, String(id));
    assert.equal(JSON.stringify(body).includes('newTeacherIds'), false);
    const pool = patchPool(null);
    const r = await projects.handlePutLessonVisitProject(pool, null, false, { id, permissions: ['pulse.analytics.all', 'pulse.director.checklist'] }, 7, putBody({ patch: { newTeacherIds: [] } }));
    assert.equal(r.statusCode, 403, String(id));
  }
  // администратор с правом «*» не из списка: экран и сохранение открыты, ключ API по-прежнему нет
  const admin = { id: 77, email: OTHER_MAIL, permissions: ['*'] };
  const adminBody = await get(admin);
  assert.equal(adminBody.directorSummary, true);
  assert.deepEqual(adminBody.draft.newTeacherIds, ['teacher_1']);
  const adminPool = patchPool(null);
  assert.equal((await projects.handlePutLessonVisitProject(adminPool, null, false, admin, 7, putBody({ patch: { newTeacherIds: [] } }))).statusCode, 200);
  const viaKey = await projects.handleGetLessonVisitProject(patchPool(null, ['teacher_1']), null, true, admin, 7);
  assert.equal(JSON.parse(viaKey.body).directorSummary, false);
});

test('project POST does not let an unlisted author set the list', withDirectorAccess(async () => {
  const create = async (who) => {
    const client = { async query(sql) { return sql.includes('INSERT INTO lesson_visit_projects') ? { rows: [{ id: 5, title: 'T', form_token: 'f', director_share_token: 'd' }] } : { rows: [{ id: 6, director_share_token: 'x' }] }; }, release() {} };
    const pool = { connect: async () => client };
    const r = await projects.handlePostLessonVisitProject(pool, null, false, who, putBody({ draft: { title: 'x', newTeacherIds: ['teacher_1'] } }));
    assert.equal(r.statusCode, 201);
    return JSON.parse(r.body).draft;
  };
  assert.equal('newTeacherIds' in (await create(analyst)), false);
  assert.deepEqual((await create(director)).newTeacherIds, ['teacher_1']);
}));

// --- Форма 4.1 (с 09.11.2026) и временное отключение отправки отчётов учителям ---
const fs = require('fs');
const path = require('path');
const { ensureChecklistFormV41 } = require('./lesson-visit-checklist');

const oldForm = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/formV4.fixture.json'), 'utf8'),
);

test('ensureChecklistFormV41 brings a saved v4 form to 4.1 and keeps question ids', () => {
  const saved = JSON.parse(JSON.stringify(oldForm));
  saved.generalFields.push({ id: 'custom_note', label: 'Своё поле', type: 'text', required: false });
  const next = ensureChecklistFormV41(saved);
  const questions = next.sections.flatMap((s) => s.questions);
  const oldId = (code) => oldForm.sections.flatMap((s) => s.questions).find((q) => q.code === code).id;
  assert.equal(next.formVersion, '4.1');
  assert.equal(next.sections.length, 12);
  assert.equal(questions.find((q) => q.code === '10.1').id, oldId('3.8'));
  assert.equal(questions.find((q) => q.code === '12.1').id, oldId('10.1'));
  assert.equal(questions.find((q) => q.code === '12.2').id, oldId('10.2'));
  assert.deepEqual(next.legacyQuestions.map((q) => [q.id, q.legacyCode]), [[oldId('10.3'), '10.3']]);
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
  assert.ok(next.generalFields.some((f) => f.id === 'custom_note'));
  assert.equal(next.generalFields.find((f) => f.id === 'lesson_type').type, 'select');
  assert.ok(next.generalFields.find((f) => f.id === 'visit_format').options.includes('Самоанализ'));
  assert.equal(ensureChecklistFormV41(next), next);
  const normalized = normalizeSavedChecklist(JSON.parse(JSON.stringify(oldForm)));
  assert.equal(normalized.formVersion, '4.1');
});

test('frontend and backend seed copies are identical', () => {
  const a = fs.readFileSync(path.join(__dirname, '../data/visit-checklist-default-seed.json'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/defaultSeed.json'), 'utf8');
  assert.equal(a, b);
});

test('old v3 sending stays closed: raw answers, scores and names never go to a teacher', async () => {
  const delivery = require('./visit-report-delivery');
  assert.equal(typeof delivery.TEACHER_FEEDBACK_SENDING_ENABLED, 'boolean');
  let touched = false;
  const service = delivery.createDeliveryService({
    repository: new Proxy({}, { get: () => { touched = true; return async () => null; } }),
    readLesson: async () => { touched = true; return null; },
    authorize: async () => {},
    canonicalHash: () => 'x',
  });
  await assert.rejects(service.send({}, { id: 1 }, 'snap', 'key'), (error) => {
    assert.equal(error.httpStatus, 403);
    assert.equal(error.publicError, delivery.LEGACY_SENDING_CLOSED_MESSAGE);
    return true;
  });
  assert.equal(touched, false);
});

// --- «Отчёты по урокам кафедры» и отправка учителю (ТЗ 15.12.2026), условные данные ---------------
{
const delivery = require('./visit-report-delivery');
const snapshotLib = require('./visit-checklist-cloud-snapshot');
const { VISIT_CHECKLIST_ANALYTICS_PEOPLE, lessonReportsAccess, canDownloadTeacherSummary } = require('./visit-checklist-analytics-access');
const seed = loadSeedDirectory();
// Два учителя разных кафедр и наблюдатели из справочника (ФИО в тест не пишутся, берутся из seed).
const teacherA = seed.teachers.find((t) => t.departmentId && !(t.departmentHistory || []).length);
const teacherB = seed.teachers.find((t) => t.departmentId && t.departmentId !== teacherA.departmentId && !(t.departmentHistory || []).length);
const observers = seed.teachers.filter((t) => t !== teacherA && t !== teacherB).slice(0, 3);
const person = (key) => {
  const p = VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((x) => x.key === key);
  return { id: 900 + VISIT_CHECKLIST_ANALYTICS_PEOPLE.indexOf(p), email: p.emails[0], display_name: 'Сотрудник', permissions: [] };
};
const leaderA = { id: 501, email: 'leader-a@example.test', display_name: 'Руководитель А', permissions: [] };
const leaderB = { id: 502, email: 'leader-b@example.test', display_name: 'Руководитель Б', permissions: [] };
const leaderC = { id: 504, email: 'leader-c@example.test', display_name: 'Руководитель В', permissions: [] };
const deputy = { id: 503, email: 'deputy@example.test', display_name: 'Заместитель', permissions: ['*', 'pulse.analytics.all'] };
const teacherUserA = { id: 601, email: 'teacher-a@example.test', display_name: teacherA.name, permissions: [] };
const teacherUserB = { id: 602, email: 'teacher-b@example.test', display_name: teacherB.name, permissions: [] };

function world({ linkTeacherA = true, grants = [], leaders = null, savedDepartments = [], sectionAccess, extraUsers = [] } = {}) {
  const today = '2026-09-01';
  const project = {
    id: 7, title: 'Чек-лист', user_id: null, form_token: 'main',
    state_json: { draft: { checklist: null, directory: { departments: savedDepartments } }, pulse_v3: { leaders: leaders || [
      { user_id: '501', department_id: teacherA.departmentId, valid_from: today, valid_until: null },
      { user_id: '502', department_id: teacherB.departmentId, valid_from: today, valid_until: null },
    ] } },
  };
  if (sectionAccess !== undefined) project.state_json.sectionAccess = sectionAccess;
  const general = (teacher, observer, extra = {}) => ({ teacher_id: teacher.id, visit_date: '2026-12-02', class_name: '7А', subject: 'Предмет', visitor_name: observer.name, visit_format: 'очно', ...extra });
  const responses = [
    { id: 11, answers_json: { general: general(teacherA, observers[0]), answers: {} }, created_at: '2026-12-02T08:00:00Z' },
    { id: 12, answers_json: { general: general(teacherA, observers[1]), answers: {} }, created_at: '2026-12-02T09:00:00Z' },
    { id: 21, answers_json: { general: general(teacherB, observers[2]), answers: {} }, created_at: '2026-12-02T10:00:00Z' },
    { id: 13, answers_json: { general: general(teacherA, observers[0], { visit_format: 'Самоанализ' }), answers: {} }, created_at: '2026-12-02T11:00:00Z' },
  ];
  const users = [leaderA, leaderB, leaderC, deputy, teacherUserB, ...(linkTeacherA ? [teacherUserA] : []), ...extraUsers];
  const cards = new Map();
  const notices = [];
  const writes = [];
  // Блокировка строки проекта (SELECT … FOR UPDATE) до COMMIT, как в PostgreSQL.
  let rowLock = Promise.resolve();
  const pool = {
    async connect() {
      let unlock = null;
      const tx = {
        async query(sql, params) {
          if (/FROM lesson_visit_projects WHERE id = \$1 FOR UPDATE/.test(sql) && !unlock) {
            const prev = rowLock;
            let r;
            rowLock = new Promise((res) => { r = res; });
            await prev;
            unlock = r;
          }
          const out = await pool.query(sql, params);
          if (/^(COMMIT|ROLLBACK)/.test(sql.trim()) && unlock) { unlock(); unlock = null; }
          return out;
        },
        release() { if (unlock) { unlock(); unlock = null; } },
      };
      return tx;
    },
    async query(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ');
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(q)) return { rows: [] };
      if (/FROM lesson_visit_responses WHERE project_id = \$1 AND id = ANY/.test(q)) return { rows: responses.filter((r) => params[1].includes(r.id)) };
      if (/FROM lesson_visit_responses WHERE project_id = \$1/.test(q)) return { rows: responses };
      // Права на кафедру из pulse_visit_report_grants (активность по датам проверяет сам запрос).
      if (/SELECT DISTINCT department_id FROM pulse_visit_report_grants/.test(q)) {
        return { rows: grants.filter((g) => g.user_id === params[0] && params[1].includes(g.action) && g.department_id && !g.lesson_id).map((g) => ({ department_id: g.department_id })) };
      }
      if (/SELECT DISTINCT user_id, department_id FROM pulse_visit_report_grants/.test(q)) {
        return { rows: grants.filter((g) => g.department_id && params[0].includes(g.action) && !g.lesson_id).map((g) => ({ user_id: g.user_id, department_id: g.department_id })) };
      }
      if (/FROM pulse_visit_report_lesson_bindings/.test(q)) return { rows: [] };
      if (/FROM users WHERE id = ANY/.test(q)) return { rows: users.filter((u) => params[0].includes(u.id)) };
      if (/FROM users WHERE lower\(email\) = ANY/.test(q)) return { rows: users.filter((u) => params[0].includes(u.email.toLowerCase())) };
      if (/FROM users WHERE replace\(lower/.test(q)) {
        const needle = params[0].slice(1, -1);
        return { rows: users.filter((u) => u.display_name.toLowerCase().replace(/ё/g, 'е').includes(needle)).slice(0, 20) };
      }
      if (/FROM users/.test(q)) return { rows: users };
      if (/FROM job_description_staff/.test(q)) return { rows: [] };
      if (/INSERT INTO lesson_visit_teacher_cards/.test(q)) {
        if (!cards.has(params[1])) cards.set(params[1], { teacher_key: params[1], published_payload: JSON.parse(params[3]), published_at: null, staff_email: null });
        return { rows: [] };
      }
      if (/FROM lesson_visit_teacher_cards WHERE project_id = \$1 AND teacher_key = \$2/.test(q)) return { rows: [cards.get(params[1])].filter(Boolean).map((c) => structuredClone(c)) };
      if (/UPDATE lesson_visit_teacher_cards/.test(q)) {
        const c = cards.get(params[1]);
        c.published_payload = JSON.parse(params[2]);
        c.published_at = c.published_at || params[3];
        c.staff_email = params[4] || c.staff_email;
        return { rows: [] };
      }
      if (/FROM lesson_visit_teacher_cards WHERE project_id = \$1 AND teacher_key LIKE/.test(q)) {
        return { rows: [...cards.values()].filter((c) => !/published_at IS NOT NULL/.test(q) || c.published_at).map((c) => structuredClone(c)) };
      }
      if (/SELECT state_json FROM lesson_visit_projects/.test(q)) return { rows: [{ state_json: structuredClone(project.state_json) }] };
      if (/UPDATE lesson_visit_projects SET state_json = jsonb_set/.test(q)) {
        const key = /'\{sectionAccess\}'/.test(q) ? 'sectionAccess' : 'teacherReport';
        project.state_json[key] = JSON.parse(params[1]);
        writes.push(key);
        return { rows: [] };
      }
      if (/SELECT 1 FROM jd_notifications/.test(q)) return { rows: notices.filter((n) => n.email === params[0] && n.payload.lessonReportRef === params[1]) };
      if (/INSERT INTO jd_notifications/.test(q)) {
        notices.push({ title: params[1], body: params[2], payload: JSON.parse(params[3]), email: params[4] });
        return { rows: [] };
      }
      throw new Error(`unexpected query: ${q.slice(0, 90)}`);
    },
  };
  return { project, responses, pool, cards, notices, writes };
}

async function withWorld(opts, fn) {
  const w = world(opts);
  const before = snapshotLib.resolveDefaultSharedProject;
  const sending = delivery.lessonReportSending.enabled;
  snapshotLib.resolveDefaultSharedProject = async () => w.project;
  delivery.lessonReportSending.enabled = true;
  try {
    return await fn(w);
  } finally {
    snapshotLib.resolveDefaultSharedProject = before;
    delivery.lessonReportSending.enabled = sending;
  }
}

const deps = () => {
  const projects = require('../lesson-visit-projects');
  return { normalizeDraft: projects.normalizeDraft, listResponseRows: projects.listResponseRows };
};
const LESSON_A = 'lesson-a';
const IDS_A = [11, 12];

/** Снимок «без баллов», каким его строит интерфейс (teacherLessonReportData). */
function noScores(extra = {}) {
  return {
    format: 'no_scores', teacher: 'Учитель А', department: 'Кафедра', date: '2026-12-02', className: '7А', subject: 'Предмет',
    online: false, observerCount: 2, lessonLevel: 'средний',
    blocks: [{ n: 1, title: '1. Организационный блок', grade: 'сильная сторона', value: 3, max: 3, percent: 100 }],
    strengths: [{ code: '1.1', title: 'Готовность к уроку' }],
    growth: [{ code: '3.5', title: 'Межпредметные связи', value: 0, max: 3, answers: [{ name: 'Наблюдатель 1', answer: 'отсутствует' }, { name: 'Наблюдатель 2', answer: 'отсутствует' }] }],
    reviews: [{ name: 'Наблюдатель 1', level: 'высокий', text: 'Хороший урок.', scoreLevel: 3 }],
    manager_comment: 'не должно уйти учителю',
    observers: ['Ф И О'],
    ...extra,
  };
}

const viewed = (w, actor, key = LESSON_A, ids = IDS_A) => delivery.markLessonReportViewed(w.pool, actor, false, { lesson_key: key, response_ids: ids });
const send = (w, actor, extra = {}) => delivery.sendLessonReport(w.pool, actor, false, {
  lesson_key: LESSON_A, response_ids: IDS_A, fingerprint: '11:0,12:0', format: 'no_scores', snapshot: noScores(), request_key: `k-${Math.random()}`, ...extra,
});

test('lesson reports: department head sees only own department; teacher, deputy and API key do not open the section', async () => {
  await withWorld({}, async (w) => {
    const own = await delivery.readLessonReportsSection(w.pool, leaderA, false, deps());
    assert.deepEqual(own.responses.map((r) => r.id).sort(), [11, 12]);
    assert.equal(own.access.all, false);
    assert.equal(own.formatLog, undefined);
    const all = await delivery.readLessonReportsSection(w.pool, person('khoroshilov'), false, deps());
    assert.deepEqual(all.responses.map((r) => r.id).sort(), [11, 12, 21]);
    for (const actor of [teacherUserA, deputy]) {
      await assert.rejects(delivery.readLessonReportsSection(w.pool, actor, false, deps()), (e) => e.httpStatus === 403);
    }
    await assert.rejects(delivery.readLessonReportsSection(w.pool, person('kostyukovich'), true, deps()), (e) => e.httpStatus === 403);
  });
});

test('Excel кафедры за период: руководитель получает только свою кафедру, чужая 403; трое любую; учитель и ключ API отказ', async () => {
  await withWorld({}, async (w) => {
    const sec = (actor, department, viaKey = false) => delivery.readLessonReportsSection(w.pool, actor, viaKey, deps(), { department });
    assert.deepEqual((await sec(leaderA, teacherA.departmentId)).responses.map((r) => r.id).sort(), [11, 12]);
    await assert.rejects(sec(leaderA, teacherB.departmentId), (e) => e.httpStatus === 403);
    assert.deepEqual((await sec(person('novozhilov'), teacherB.departmentId)).responses.map((r) => r.id), [21]);
    assert.deepEqual((await sec(person('kostyukovich'), teacherA.departmentId)).responses.map((r) => r.id).sort(), [11, 12]);
    for (const actor of [teacherUserA, deputy]) {
      await assert.rejects(sec(actor, teacherA.departmentId), (e) => e.httpStatus === 403);
    }
    await assert.rejects(sec(person('kostyukovich'), teacherA.departmentId, true), (e) => e.httpStatus === 403);
    // «Посещения коллег»: только учителя запрошенной кафедры как наблюдатели, на уроках любых кафедр, без самоанализа.
    for (const dept of [teacherA.departmentId, teacherB.departmentId]) {
      const visits = (await sec(person('novozhilov'), dept)).observerVisits;
      const ids = new Set(seed.teachers.filter((t) => t.departmentId === dept).map((t) => String(t.id)));
      const expected = w.responses.filter((r) => r.answers_json.general.visit_format !== 'Самоанализ' && observers.some((o) => o.name === r.answers_json.general.visitor_name && ids.has(String(o.id))));
      assert.equal(visits.length, expected.length);
      if (dept === teacherA.departmentId) assert.ok(visits.length >= 2);
      assert.ok(visits.every((v) => ids.has(v.teacherId) && v.date === '2026-12-02'));
    }
  });
});

test('lesson reports: two observers of one lesson are one lesson; self-analysis and other lessons cannot join it', async () => {
  await withWorld({}, async (w) => {
    await viewed(w, leaderA);
    assert.equal(w.cards.size, 1);
    await assert.rejects(viewed(w, leaderA, LESSON_A, [11, 21]), (e) => e.httpStatus === 400);
    await assert.rejects(viewed(w, leaderA, LESSON_A, [11, 13]), (e) => e.httpStatus === 400);
  });
});

test('lesson reports: «Отправить учителю» works only after the report was opened', async () => {
  await withWorld({}, async (w) => {
    await assert.rejects(send(w, leaderA), (e) => e.httpStatus === 409 && e.publicError === 'Сначала просмотрите отчёт');
    await viewed(w, leaderA);
    const sent = await send(w, leaderA);
    assert.equal(sent.version, 1);
  });
});

test('lesson reports: own department head and the three keys send; deputy and other department head are refused', async () => {
  await withWorld({}, async (w) => {
    for (const actor of [leaderB, deputy]) {
      await assert.rejects(viewed(w, actor), (e) => e.httpStatus === 403);
      await assert.rejects(send(w, actor), (e) => e.httpStatus === 403);
    }
    for (const key of ['kostyukovich', 'khoroshilov', 'novozhilov']) {
      assert.equal(lessonReportsAccess(person(key), false).canSend, true);
    }
    assert.equal(lessonReportsAccess(deputy, false).allowed, false);
    await viewed(w, person('novozhilov'));
    assert.equal((await send(w, person('novozhilov'))).version, 1);
  });
});

test('lesson reports: teacher snapshot keeps only allowed fields, no scores, no observer names, no manager comment', async () => {
  await withWorld({}, async (w) => {
    await viewed(w, leaderA);
    await send(w, leaderA);
    const stored = [...w.cards.values()][0].published_payload.deliveries[0].snapshot;
    const numbers = [];
    const walk = (v, path) => {
      if (typeof v === 'number') numbers.push(path);
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}.${i}`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(stored, '');
    assert.deepEqual(numbers.map((p) => p.replace(/\d+/g, 'N')), ['.observerCount', '.blocks.N.n']);
    assert.equal('manager_comment' in stored, false);
    assert.equal('observers' in stored, false);
    const text = JSON.stringify(stored);
    for (const o of observers.slice(0, 2)) assert.equal(text.includes(o.name), false);
    // Имя наблюдателя в структурированных полях отклоняется, в тексте отзыва допускается (руководитель видит предупреждение).
    const surname = observers[0].name.split(' ').slice(0, 2).join(' ');
    assert.throws(
      () => delivery.sanitizeTeacherLessonReport(noScores({ growth: [{ code: '3.5', title: 'Пункт', answers: [{ name: surname, answer: 'да' }] }] }), { format: 'no_scores', observerNames: [observers[0].name] }),
      (e) => e.httpStatus === 400,
    );
    assert.throws(
      () => delivery.sanitizeTeacherLessonReport(noScores({ strengths: [{ code: '1.1', title: `отметил ${surname}` }] }), { format: 'no_scores', observerNames: [observers[0].name] }),
      (e) => e.publicError === 'В отчёте для учителя найдено имя наблюдателя',
    );
    const withText = delivery.sanitizeTeacherLessonReport(noScores({ reviews: [{ name: 'Наблюдатель 1', level: 'средний', text: `${surname} отметил` }] }), { format: 'no_scores', observerNames: [observers[0].name] });
    assert.equal(withText.reviews[0].text.startsWith(surname), true);
  });
});

test('lesson reports: repeated click does not send twice; edited checklist gives «Есть обновление» and version 2', async () => {
  await withWorld({}, async (w) => {
    await viewed(w, leaderA);
    const first = await send(w, leaderA, { request_key: 'same' });
    const again = await send(w, leaderA, { request_key: 'same' });
    const unchanged = await send(w, leaderA);
    assert.equal(again.id, first.id);
    assert.equal(unchanged.id, first.id);
    assert.equal([...w.cards.values()][0].published_payload.deliveries.length, 1);
    w.responses[0].answers_json.edit = { count: 1, edited_at: '2026-12-03T10:00:00Z' };
    await assert.rejects(send(w, leaderA), (e) => e.httpStatus === 409);
    const section = await delivery.readLessonReportsSection(w.pool, leaderA, false, deps());
    assert.notEqual(section.lessons[LESSON_A].deliveries[0].fingerprint, '11:1,12:0');
    const update = await send(w, leaderA, { fingerprint: '11:1,12:0' });
    assert.equal(update.version, 2);
  });
});

test('lesson reports: teacher sees only own reports; another report does not open; first opening is recorded', async () => {
  await withWorld({}, async (w) => {
    await viewed(w, leaderA);
    const sent = await send(w, leaderA);
    assert.equal(w.notices.some((n) => n.email === teacherUserA.email && /\/cabinet\/feedback\/me/.test(n.payload.href)), true);
    const mine = await delivery.readMyLessonReports(w.pool, teacherUserA);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].opened_at, null);
    assert.deepEqual(await delivery.readMyLessonReports(w.pool, teacherUserB), []);
    await assert.rejects(delivery.openMyLessonReport(w.pool, teacherUserB, sent.id), (e) => e.httpStatus === 404);
    const opened = await delivery.openMyLessonReport(w.pool, teacherUserA, sent.id);
    const second = await delivery.openMyLessonReport(w.pool, teacherUserA, sent.id);
    assert.equal(second.opened_at, opened.opened_at);
    const section = await delivery.readLessonReportsSection(w.pool, leaderA, false, deps());
    assert.equal(section.lessons[LESSON_A].deliveries[0].opened_at, opened.opened_at);
  });
});

test('lesson reports: «Сводка по педагогу · PDF» only for the three keys', () => {
  for (const p of VISIT_CHECKLIST_ANALYTICS_PEOPLE) {
    assert.equal(canDownloadTeacherSummary(person(p.key), false), ['kostyukovich', 'khoroshilov', 'novozhilov'].includes(p.key), p.key);
  }
  assert.equal(canDownloadTeacherSummary(deputy, false), false);
  assert.equal(canDownloadTeacherSummary(leaderA, false), false);
  assert.equal(canDownloadTeacherSummary(person('kostyukovich'), true), false);
});

test('lesson reports: teacher without an account cannot receive a report, the section still works', async () => {
  await withWorld({ linkTeacherA: false }, async (w) => {
    const section = await delivery.readLessonReportsSection(w.pool, leaderA, false, deps());
    assert.equal(section.linkedTeachers[teacherA.id], false);
    await viewed(w, leaderA);
    await assert.rejects(send(w, leaderA), (e) => e.httpStatus === 409 && e.publicError === 'Учитель не связан с учётной записью');
  });
});

test('lesson reports: format switch only for the three keys, applies to new sendings, old ones keep their format', async () => {
  await withWorld({}, async (w) => {
    await assert.rejects(delivery.setLessonReportFormat(w.pool, leaderA, false, { format: 'with_scores' }), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.setLessonReportFormat(w.pool, deputy, false, { format: 'with_scores' }), (e) => e.httpStatus === 403);
    await viewed(w, leaderA);
    await send(w, leaderA);
    const changed = await delivery.setLessonReportFormat(w.pool, person('khoroshilov'), false, { format: 'with_scores' });
    assert.equal(changed.format, 'with_scores');
    assert.equal(changed.formatLog.length, 1);
    assert.equal(changed.formatLog[0].value, 'with_scores');
    // Нажатие со старым форматом: отказ, интерфейс перестраивает отчёт в новом формате.
    w.responses[1].answers_json.edit = { count: 1 };
    await assert.rejects(send(w, leaderA, { fingerprint: '11:0,12:1' }), (e) => e.httpStatus === 409 && e.details.format === 'with_scores');
    const withScores = {
      format: 'with_scores', teacher: 'Учитель А', department: 'Кафедра', date: '2026-12-02', className: '7А', subject: 'Предмет', online: false,
      observerCount: 2, lessonLevel: 'средний', observers: ['Наблюдатель 1', 'Наблюдатель 2'], total: 78, max: 100, percent: 78, preliminary: false,
      scoreLevel: 3, observerLevels: [3, 2], observerLowest: 2, limit: [], blocks: [{ n: 1, title: 'Блок', values: [3, 3], mean: 3, max: 3, percent: 100 }],
      totalRow: { values: [82, 74], mean: 78, max: 100, percent: 78 }, strengths: [], weak: [], reviews: [{ name: 'Наблюдатель 1', scoreLevel: 3, observerLevel: 3, text: '', practice: '' }],
    };
    const second = await send(w, leaderA, { fingerprint: '11:0,12:1', format: 'with_scores', snapshot: withScores });
    const list = [...w.cards.values()][0].published_payload.deliveries;
    assert.deepEqual(list.map((d) => d.format), ['no_scores', 'with_scores']);
    assert.equal(second.format, 'with_scores');
    assert.equal(list[0].snapshot.format, 'no_scores');
    assert.equal(JSON.stringify(list[1].snapshot).includes(observers[0].name), false);
  });
});

test('lesson reports: department head gets one Pulse notice per lesson, self-analysis gives none', async () => {
  await withWorld({}, async (w) => {
    const directory = require('../lesson-visit-projects').normalizeDraft(w.project).directory;
    assert.equal(await delivery.notifyLessonReportLeaders(w.pool, w.project, w.responses[0].answers_json.general, directory), 1);
    assert.equal(await delivery.notifyLessonReportLeaders(w.pool, w.project, w.responses[1].answers_json.general, directory), 0);
    assert.equal(await delivery.notifyLessonReportLeaders(w.pool, w.project, w.responses[3].answers_json.general, directory), 0);
    assert.equal(w.notices.length, 1);
    assert.equal(w.notices[0].email, leaderA.email);
  });
});

test('lesson reports: руководитель, назначенный правом на кафедру (без связи «руководитель»), открывает раздел и получает уведомление', async () => {
  const grants = [
    { user_id: 504, action: 'view', department_id: teacherB.departmentId, lesson_id: null },
    { user_id: 504, action: 'send', department_id: teacherA.departmentId, lesson_id: 'lesson:x' }, // право на один урок кафедру не открывает
  ];
  await withWorld({ grants }, async (w) => {
    const sec = await delivery.readLessonReportsSection(w.pool, leaderC, false, deps());
    assert.deepEqual(sec.responses.map((r) => r.id), [21]);
    assert.equal(sec.access.canSend, true);
    assert.deepEqual(await delivery.lessonReportsMenuAccess(w.pool, leaderC, false), { allowed: true, all: false });
    const directory = require('../lesson-visit-projects').normalizeDraft(w.project).directory;
    await delivery.notifyLessonReportLeaders(w.pool, w.project, w.responses[2].answers_json.general, directory);
    assert.deepEqual(w.notices.map((n) => n.email).sort(), [leaderB.email, leaderC.email].sort());
  });
  await withWorld({}, async (w) => {
    assert.deepEqual(await delivery.lessonReportsMenuAccess(w.pool, leaderC, false), { allowed: false, all: false });
  });
});

test('lesson reports: кафедра назначения с другим номером в справочнике базы находится по названию', async () => {
  const deptB = seed.departments.find((d) => d.id === teacherB.departmentId);
  const leaders = [{ user_id: '504', department_id: 'db-dept-42', valid_from: '2026-09-01', valid_until: null }];
  await withWorld({ leaders, savedDepartments: [{ id: 'db-dept-42', name: ` ${deptB.name.toUpperCase()} ` }] }, async (w) => {
    const sec = await delivery.readLessonReportsSection(w.pool, leaderC, false, deps());
    assert.deepEqual(sec.responses.map((r) => r.id), [21]);
    const directory = require('../lesson-visit-projects').normalizeDraft(w.project).directory;
    await delivery.notifyLessonReportLeaders(w.pool, w.project, w.responses[2].answers_json.general, directory);
    assert.deepEqual(w.notices.map((n) => n.email), [leaderC.email]);
  });
  // «Кафедра искусства и технологии» в базе = «Кафедра искусства и культуры» в форме.
  const arts = seed.departments.find((d) => /искусства и культуры/i.test(d.name));
  await withWorld({ leaders, savedDepartments: [{ id: 'db-dept-42', name: 'Кафедра искусства и технологии' }] }, async (w) => {
    const ctx = await delivery.readLessonReportsSection(w.pool, leaderC, false, deps());
    assert.deepEqual(ctx.access.departments, [arts.id]);
  });
  // Кафедры с таким названием в форме нет: чужие уроки не открываются.
  await withWorld({ leaders, savedDepartments: [{ id: 'db-dept-42', name: 'Несуществующая кафедра' }] }, async (w) => {
    assert.deepEqual((await delivery.readLessonReportsSection(w.pool, leaderC, false, deps())).responses, []);
  });
});

/* ── «Доступ к разделам» (ТЗ 1, 23.12.2026) ── */
const manager = () => person('kostyukovich');
const staffD = { id: 505, email: 'staff-d@example.test', display_name: 'Тестова Анна', permissions: [] };
const staffD2 = { id: 506, email: 'staff-d2@example.test', display_name: 'Тестова Анна', permissions: [] };
const grantTo = (w, actor, extra) => delivery.changeSectionAccess(w.pool, manager(), false, { action: 'add', section: 'department_reports', right: 'send', user_id: actor.id, ...extra });

test('доступ к разделам: без записи 403 и нет данных; запись на кафедру открывает только её уроки, урок другой кафедры 403', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    await assert.rejects(delivery.readLessonReportsSection(w.pool, staffD, false, deps()), (e) => e.httpStatus === 403 && e.message === delivery.SECTION_CLOSED_MESSAGE);
    assert.deepEqual(await delivery.lessonReportsMenuAccess(w.pool, staffD, false), { allowed: false, all: false });
    await grantTo(w, staffD, { departments: [teacherB.departmentId] });
    const sec = await delivery.readLessonReportsSection(w.pool, staffD, false, deps());
    assert.deepEqual(sec.responses.map((r) => r.id), [21]);
    assert.equal(sec.access.all, false);
    assert.equal(sec.access.canSetFormat, false);
    await assert.rejects(viewed(w, staffD), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.readLessonReportsSection(w.pool, staffD, false, deps(), { department: teacherA.departmentId }), (e) => e.httpStatus === 403);
    assert.deepEqual((await delivery.mySections(w.pool, staffD, false)).sections.department_reports, { allowed: true, all: false });
    assert.equal((await delivery.mySections(w.pool, staffD, false)).user_id, staffD.id);
  });
});

test('доступ к разделам: «просмотр и Excel» не даёт отправку; «все кафедры» только явным выбором, пустой список отклоняется', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    await assert.rejects(grantTo(w, staffD, { departments: [] }), (e) => e.httpStatus === 400);
    await assert.rejects(grantTo(w, staffD, {}), (e) => e.httpStatus === 400);
    await assert.rejects(grantTo(w, staffD, { departments: ['dept_404'] }), (e) => e.httpStatus === 400);
    await assert.rejects(grantTo(w, staffD, { departments: [teacherA.departmentId], until: '2020-01-01' }), (e) => e.httpStatus === 400);
    await grantTo(w, staffD, { right: 'view', departments: [teacherA.departmentId] });
    await viewed(w, staffD);
    await assert.rejects(send(w, staffD), (e) => e.httpStatus === 403);
    await grantTo(w, staffD, { right: 'view', all_departments: true });
    const sec = await delivery.readLessonReportsSection(w.pool, staffD, false, deps());
    assert.deepEqual(sec.responses.map((r) => r.id).sort(), [11, 12, 21]);
    assert.equal(sec.access.all, true);
    assert.equal(sec.access.canSend, false);
    assert.equal(sec.access.canSetFormat, false);
  });
});

test('доступ к разделам: снятая и просроченная записи не действуют, запись остаётся в журнале', async () => {
  const old = { id: 'e-old', section: 'department_reports', right: 'send', userId: staffD.id, departments: [teacherA.departmentId], from: '2026-09-01T00:00:00Z', until: '2026-10-01', addedBy: 1, addedAt: '2026-09-01T00:00:00Z' };
  await withWorld({ extraUsers: [staffD], sectionAccess: { entries: [old] } }, async (w) => {
    await assert.rejects(delivery.readLessonReportsSection(w.pool, staffD, false, deps()), (e) => e.httpStatus === 403);
    const check = await delivery.readSectionAccessScreen(w.pool, manager(), false, { check: String(staffD.id) });
    assert.equal(check.notSees.find((x) => x.section === 'department_reports').reason, 'срок закончился');
    const { entry } = await grantTo(w, staffD, { departments: [teacherA.departmentId] });
    assert.equal((await delivery.readLessonReportsSection(w.pool, staffD, false, deps())).responses.length, 2);
    await delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: entry.id });
    await assert.rejects(delivery.readLessonReportsSection(w.pool, staffD, false, deps()), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: entry.id }), (e) => e.httpStatus === 404);
    const screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.deepEqual(screen.log.map((l) => l.action), ['revoke', 'add']);
    assert.equal(screen.entries.some((e) => e.id === entry.id), false);
    assert.equal(w.project.state_json.sectionAccess.entries.find((e) => e.id === entry.id).revokedBy, manager().id);
  });
});

test('доступ к разделам: прежние доступы работают как раньше, и вместе с записями экрана', async () => {
  await withWorld({ extraUsers: [staffD], sectionAccess: { entries: 'испорчено', modes: 7 } }, async (w) => {
    assert.deepEqual((await delivery.readLessonReportsSection(w.pool, leaderA, false, deps())).responses.map((r) => r.id).sort(), [11, 12]);
    assert.equal((await delivery.readLessonReportsSection(w.pool, person('novozhilov'), false, deps())).access.all, true);
    await grantTo(w, leaderA, { departments: [teacherB.departmentId] });
    const both = await delivery.readLessonReportsSection(w.pool, leaderA, false, deps());
    assert.deepEqual(both.responses.map((r) => r.id).sort(), [11, 12, 21]);
    const screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.deepEqual(screen.assigned.map((a) => a.user.id).sort(), [501, 502]);
  });
});

test('доступ к разделам: не управляющий не добавляет, не снимает и не ищет; ключ API и «*» получают 404', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    const add = (actor, via = false) => delivery.changeSectionAccess(w.pool, actor, via, { action: 'add', section: 'department_reports', right: 'send', user_id: staffD.id, all_departments: true });
    for (const actor of [leaderA, deputy, teacherUserA, person('maisuradze')]) {
      await assert.rejects(delivery.readSectionAccessScreen(w.pool, actor, false, {}), (e) => e.httpStatus === 404);
      await assert.rejects(add(actor), (e) => e.httpStatus === 404);
      await assert.rejects(delivery.readSectionAccessScreen(w.pool, actor, false, { q: 'тест' }), (e) => e.httpStatus === 404);
    }
    await assert.rejects(delivery.readSectionAccessScreen(w.pool, manager(), true, {}), (e) => e.httpStatus === 404);
    await assert.rejects(add(manager(), true), (e) => e.httpStatus === 404);
    const viewer = person('khoroshilov');
    assert.equal((await delivery.readSectionAccessScreen(w.pool, viewer, false, {})).role, 'viewer');
    await assert.rejects(add(viewer), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.readSectionAccessScreen(w.pool, viewer, false, { q: 'тест' }), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.changeSectionAccess(w.pool, viewer, false, { action: 'revoke', entry_id: 'x' }), (e) => e.httpStatus === 403);
    assert.deepEqual(w.writes, []);
    assert.equal((await delivery.mySections(w.pool, viewer, false)).section_access, 'viewer');
    assert.equal((await delivery.mySections(w.pool, leaderA, false)).section_access, null);
  });
});

test('доступ к разделам: поиск по фамилии от двух букв, две учётные записи помечены', async () => {
  await withWorld({ extraUsers: [staffD, staffD2] }, async (w) => {
    await assert.rejects(delivery.readSectionAccessScreen(w.pool, manager(), false, { q: 'т' }), (e) => e.httpStatus === 400);
    const { people } = await delivery.readSectionAccessScreen(w.pool, manager(), false, { q: 'тестова' });
    assert.deepEqual(people.map((p) => [p.id, p.email, p.twoAccounts]), [[505, staffD.email, true], [506, staffD2.email, true]]);
  });
});

test('доступ к разделам: троих из кода нельзя отключить', async () => {
  const three = ['kostyukovich', 'khoroshilov', 'novozhilov'].map(person);
  const revoked = three.map((p, i) => ({ id: `r${i}`, section: 'department_reports', right: 'view', userId: p.id, departments: [teacherA.departmentId], from: '2026-09-01T00:00:00Z', until: '2026-09-02', revokedAt: '2026-09-02T00:00:00Z', revokedBy: 1 }));
  await withWorld({ sectionAccess: { entries: revoked } }, async (w) => {
    for (const p of three) {
      const sec = await delivery.readLessonReportsSection(w.pool, p, false, deps());
      assert.equal(sec.access.all, true);
      assert.equal(sec.access.canSetFormat, true);
    }
    await assert.rejects(delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: 'kostyukovich' }), (e) => e.httpStatus === 404);
  });
});

test('доступ к разделам: две одновременные записи не затирают друг друга', async () => {
  await withWorld({ extraUsers: [staffD, staffD2] }, async (w) => {
    await Promise.all([
      grantTo(w, staffD, { departments: [teacherA.departmentId] }),
      grantTo(w, staffD2, { departments: [teacherB.departmentId] }),
      delivery.setLessonReportFormat(w.pool, person('kostyukovich'), false, { format: 'with_scores' }),
    ]);
    assert.deepEqual(w.project.state_json.sectionAccess.entries.map((e) => e.userId).sort(), [505, 506]);
    assert.equal(w.project.state_json.sectionAccess.log.length, 2);
    assert.equal(w.project.state_json.teacherReport.format, 'with_scores');
  });
});

test('доступ к разделам: запись экрана не открывает формат, «Сводку по педагогу», «Динамику» и другие разделы', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    await grantTo(w, staffD, { all_departments: true });
    await assert.rejects(delivery.setLessonReportFormat(w.pool, staffD, false, { format: 'with_scores' }), (e) => e.httpStatus === 403);
    const { canViewVisitDynamics, canViewSharedVisitChecklistAnalytics } = require('./visit-checklist-analytics-access');
    assert.equal(canDownloadTeacherSummary(staffD, false), false);
    assert.equal(canViewVisitDynamics(staffD, false), false);
    assert.equal(canViewSharedVisitChecklistAnalytics(staffD), false);
    for (const section of ['onsite', 'monitoring', 'schedule']) {
      await assert.rejects(grantTo(w, staffD, { section, right: 'view' }), (e) => e.httpStatus === 400);
    }
  });
});

test('доступ к разделам: «Динамика» с экрана только просмотр: не открывает PDF, «Сводку по педагогу», отчёты кафедр, отправку, формат и правку', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    assert.deepEqual((await delivery.mySections(w.pool, staffD, false)).sections.dynamics, { allowed: false, byCode: false });
    await assert.rejects(grantTo(w, staffD, { section: 'dynamics', right: 'send' }), (e) => e.httpStatus === 400);
    // Без «Аналитики посещений» запись не создаётся: нужно подтвердить открытие обоих разделов (решение Иры 24.12.2026).
    await assert.rejects(grantTo(w, staffD, { section: 'dynamics', right: 'view' }), (e) => e.httpStatus === 409 && e.details.needs_analytics === true);
    assert.equal((w.project.state_json.sectionAccess || { entries: [] }).entries.length, 0);
    const { entry: dynEntry, analyticsEntry } = await grantTo(w, staffD, { section: 'dynamics', right: 'view', with_analytics: true });
    assert.equal(analyticsEntry.section, 'analytics');
    assert.equal(analyticsEntry.right, 'view');
    assert.deepEqual((await delivery.mySections(w.pool, staffD, false)).sections.dynamics, { allowed: true, byCode: false });
    assert.deepEqual(delivery.dynamicsAccessFor(w.project, staffD, true), { allowed: false, byCode: false });
    const access = require('./visit-checklist-analytics-access');
    const { canEditResponses } = require('./lesson-visit-checklist').responseEdit;
    assert.equal(access.canViewVisitDynamics(staffD, false), false);
    assert.equal(access.canDownloadTeacherSummary(staffD, false), false);
    assert.deepEqual(access.visitReportPdfAccess(staffD, false, []), { allowed: false, departments: [] });
    assert.equal(canEditResponses(staffD), false);
    await assert.rejects(delivery.readLessonReportsSection(w.pool, staffD, false, deps()), (e) => e.httpStatus === 403);
    await assert.rejects(send(w, staffD), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.setLessonReportFormat(w.pool, staffD, false, { format: 'with_scores' }), (e) => e.httpStatus === 403);
    const check = await delivery.readSectionAccessScreen(w.pool, manager(), false, { check: String(staffD.id) });
    assert.equal(check.sees.find((x) => x.section === 'dynamics').detail, 'просмотр');
    // Убрали аналитику: «Динамика» тоже закрывается, проверка называет причину.
    await delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: analyticsEntry.id });
    assert.equal(delivery.dynamicsAccessFor(w.project, staffD, false).allowed, false);
    const after = await delivery.readSectionAccessScreen(w.pool, manager(), false, { check: String(staffD.id) });
    assert.equal(after.notSees.find((x) => x.section === 'dynamics').reason, 'нет доступа к аналитике посещений');
    // Аналитика уже есть: «Динамика» выдаётся одной записью, без вопроса.
    await grantTo(w, staffD, { section: 'analytics', right: 'view' });
    assert.equal(delivery.dynamicsAccessFor(w.project, staffD, false).allowed, true);
    await delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: dynEntry.id });
    assert.equal(delivery.dynamicsAccessFor(w.project, staffD, false).allowed, false);
    const { analyticsEntry: none } = await grantTo(w, staffD, { section: 'dynamics', right: 'view' });
    assert.equal(none, undefined);
    // Трое из кода видят «Динамику» без записи и вместе с остальным.
    assert.deepEqual(delivery.dynamicsAccessFor(w.project, person('khoroshilov'), false), { allowed: true, byCode: true });
  });
});

test('доступ к разделам: «Аналитика посещений» и «Сводка для директора» с экрана только просмотр, действия закрыты', async () => {
  await withWorld({ extraUsers: [staffD, staffD2] }, async (w) => {
    const access = require('./visit-checklist-analytics-access');
    const lib = require('./lesson-visit-checklist');
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, false, 'analytics'), false);
    const { entry } = await grantTo(w, staffD, { section: 'analytics', right: 'view' });
    await grantTo(w, staffD2, { section: 'director', right: 'view' });
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, false, 'analytics'), true);
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, true, 'analytics'), false); // ключ API
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, false, 'director'), false);
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD2, false, 'director'), true);
    // Действия за проверкой аналитики и экрана директора остаются закрыты.
    for (const u of [staffD, staffD2]) {
      assert.equal(access.canViewSharedVisitChecklistAnalytics(u), false); // карточки, ИИ, пересборка, шаблоны PDF
      assert.equal(lib.tutor.canViewTutorResults(u), false); // листы тьюторов
      assert.equal(access.canUseDirectorSummary(u), false); // сохранение списка новых учителей
      assert.equal(access.canViewVisitDynamics(u, false), false);
      assert.deepEqual(access.visitReportPdfAccess(u, false, []), { allowed: false, departments: [] });
      assert.equal(lib.responseEdit.canEditResponses(u), false);
    }
    const mine = await delivery.mySections(w.pool, staffD, false);
    assert.deepEqual([mine.sections.analytics, mine.sections.director], [{ allowed: true }, { allowed: false }]);
    await delivery.changeSectionAccess(w.pool, manager(), false, { action: 'revoke', entry_id: entry.id });
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, false, 'analytics'), false);
  });
});

test('доступ к разделам: читающему по записи экрана ссылки директора не отдаются (список, проект, draft); «Сводка для директора» с экрана', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    const projects = require('../lesson-visit-projects');
    const draft = { directory: { departments: [], teachers: [] }, lessonAnalyticsDirectorToken: 'la-secret', newTeacherIds: [] };
    const pool = {
      async query(sql, params) {
        const q = sql.replace(/\s+/g, ' ');
        if (q.includes('SELECT id, user_id FROM lesson_visit_projects')) return { rows: [{ id: 7, user_id: null }] };
        if (q.includes('SELECT id, title, state_json, created_at')) return { rows: [{ id: 7, title: 'T', state_json: { draft }, form_token: 'f', director_share_token: 'dir-secret' }] };
        if (q.includes('COUNT(*)::int AS c')) return { rows: [{ c: 0 }] };
        if (q.includes('SELECT p.id')) return { rows: [{ id: 7, ...(q.includes('p.user_id') ? { user_id: null } : {}), title: 'T', form_token: 'f', director_share_token: 'dir-secret', la_director_token: 'la-secret', response_count: 0 }] };
        return w.pool.query(sql, params);
      },
    };
    const leak = (body) => /dir-secret|la-secret/.test(JSON.stringify(body));
    const list = async (u) => JSON.parse((await projects.handleListLessonVisitProjects(pool, null, false, u)).body);
    const get = async (u) => {
      const r = await projects.handleGetLessonVisitProject(pool, null, false, u, 7);
      assert.equal(r.statusCode, 200);
      return JSON.parse(r.body);
    };
    const analyticsRight = require('./visit-checklist-analytics-access').SECTION_ACCESS_SECTIONS.find((x) => x.id === 'analytics').rights[0].title;
    assert.equal(analyticsRight, 'просмотр и Excel (все кафедры)');
    // По записи «Аналитика посещений»: проект читается, ссылок директора нет нигде.
    await grantTo(w, staffD, { section: 'analytics', right: 'view' });
    assert.equal((await list(staffD)).projects.length, 1);
    assert.equal(leak(await list(staffD)), false);
    const forScreen = await get(staffD);
    assert.equal(leak(forScreen), false);
    assert.equal('lessonAnalyticsDirectorToken' in forScreen.draft, false);
    assert.equal(forScreen.directorSummary, false);
    // Список в коде видит ссылки, как раньше.
    const listed = person('khoroshilov');
    assert.equal(leak(await list(listed)), true);
    assert.equal(leak(await get(listed)), true);
    // «Сводка для директора» по записи экрана: страница по номеру проекта из «моих разделов», только просмотр.
    const staffE = { ...staffD, id: 506, email: 'staff-e@example.test' };
    w.project.state_json.sectionAccess.entries.push({ id: 'dir-e', section: 'director', right: 'view', userId: 506, departments: [], from: '2026-09-01T00:00:00Z', until: null });
    const mine = await delivery.mySections(w.pool, staffE, false);
    assert.equal(mine.sections.director.allowed, true);
    assert.equal(mine.project_id, w.project.id);
    const forDirector = await get(staffE);
    assert.equal(forDirector.directorSummary, true);
    assert.equal(leak(forDirector), false);
    const save = await projects.handlePutLessonVisitProject(pool, null, false, staffE, 7, { body: JSON.stringify({ patch: { newTeacherIds: [] } }) });
    assert.equal(save.statusCode, 403, 'список новых учителей сохраняет только список в коде');
  });
});

test('доступ к разделам: «Аналитика посещений» с экрана: сервер закрывает каждое действие за проверкой аналитики', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    await grantTo(w, staffD, { section: 'analytics', right: 'view' });
    assert.equal(await delivery.sectionViewGranted(w.pool, staffD, false, 'analytics'), true);
    const dash = require('../visit-checklist-dashboard');
    const pdf = require('../visit-checklist-pdf-templates');
    const touched = [];
    const pool = { async query(sql) { touched.push(sql); throw new Error('no DB access expected'); } };
    const ev = (body = {}) => ({ body: JSON.stringify(body), queryStringParameters: {}, headers: {} });
    const calls = {
      'сводный дашборд (архив)': () => dash.handleGetVisitChecklistDashboard(pool, null, false, staffD, ev()),
      'карточка учителя': () => dash.handleGetVisitChecklistDashboardTeacher(pool, null, false, staffD, ev(), 'teacher-x'),
      'публикация и выводы карточки': () => dash.handlePatchVisitChecklistDashboardTeacher(pool, null, false, staffD, ev({ publish: true }), 'teacher-x'),
      'ИИ по учителю': () => dash.handlePostVisitChecklistDashboardTeacherAi(pool, null, false, staffD, ev(), 'teacher-x'),
      'ИИ по школе': () => dash.handlePostVisitChecklistDashboardSchoolAi(pool, null, false, staffD, ev()),
      'подготовка сводки': () => dash.handlePostVisitChecklistDashboardPrepare(pool, null, false, staffD, ev()),
      'пересборка сводки': () => dash.handlePostVisitChecklistDashboardRebuild(pool, null, false, staffD, ev()),
      'шаблоны PDF: список': () => pdf.handleListTemplates(pool, null, false, staffD),
      'шаблоны PDF: открыть': () => pdf.handleGetTemplate(pool, null, false, staffD, '1'),
      'шаблоны PDF: создать': () => pdf.handlePostTemplate(pool, null, false, staffD, ev({ name: 'x' })),
      'шаблоны PDF: изменить': () => pdf.handlePutTemplate(pool, null, false, staffD, ev({ name: 'x' }), '1'),
      'шаблоны PDF: удалить': () => pdf.handleDeleteTemplate(pool, null, false, staffD, ev(), '1'),
      'шаблоны PDF: по умолчанию': () => pdf.handlePutDefault(pool, null, false, staffD, ev({ id: 1 })),
    };
    for (const [name, call] of Object.entries(calls)) {
      const r = await call();
      assert.equal(r.statusCode, 403, name);
    }
    assert.deepEqual(touched, [], 'отказ до обращения к базе');
    const lib = require('./lesson-visit-checklist');
    assert.equal(lib.tutor.canViewTutorResults(staffD), false, 'листы тьюторов');
    assert.equal(lib.phenomenon.canViewPhenomenonAnalytics(staffD), false, 'аналитика феноменальных уроков');
    assert.equal(lib.responseEdit.canEditResponses(staffD), false, 'правка чек-листов');
  });
});

test('доступ к разделам: «Последний раз открывал раздел» и проверка сотрудника из той же функции', async () => {
  await withWorld({ extraUsers: [staffD] }, async (w) => {
    let screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.equal(screen.sections.find((s) => s.id === 'department_reports').people, 0);
    let check = await delivery.readSectionAccessScreen(w.pool, manager(), false, { check: String(staffD.id) });
    assert.equal(check.notSees.find((x) => x.section === 'department_reports').reason, 'нет назначения');
    assert.ok(check.sees.some((x) => x.section === 'onsite'));
    await grantTo(w, staffD, { departments: [teacherB.departmentId] });
    check = await delivery.readSectionAccessScreen(w.pool, manager(), false, { check: String(staffD.id) });
    const dept = seed.departments.find((d) => d.id === teacherB.departmentId);
    assert.equal(check.sees.find((x) => x.section === 'department_reports').detail, dept.name.replace(/\s+/g, ' ').trim());
    screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.equal(screen.entries[0].lastOpened, null);
    await delivery.readLessonReportsSection(w.pool, staffD, false, deps());
    await delivery.readLessonReportsSection(w.pool, staffD, false, deps());
    screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.ok(screen.entries[0].lastOpened);
    assert.equal(screen.sections.find((s) => s.id === 'department_reports').people, 1);
    assert.equal(w.writes.filter((k) => k === 'sectionAccess').length, 2); // запись + одна отметка, повтор в течение часа не пишет
  });
});

test('доступ к разделам: переключение режима чек-листа только у управляющего и в журнале', async () => {
  await withWorld({}, async (w) => {
    await assert.rejects(delivery.changeSectionAccess(w.pool, person('khoroshilov'), false, { action: 'set_mode', section: 'onsite', mode: 'selected' }), (e) => e.httpStatus === 403);
    await assert.rejects(delivery.changeSectionAccess(w.pool, manager(), false, { action: 'set_mode', section: 'department_reports', mode: 'selected' }), (e) => e.httpStatus === 400);
    await delivery.changeSectionAccess(w.pool, manager(), false, { action: 'set_mode', section: 'onsite', mode: 'selected' });
    const screen = await delivery.readSectionAccessScreen(w.pool, manager(), false, {});
    assert.equal(screen.sections.find((s) => s.id === 'onsite').mode, 'selected');
    assert.equal(screen.sections.find((s) => s.id === 'online').mode, 'all');
    assert.deepEqual([screen.log[0].action, screen.log[0].section], ['mode_selected', 'onsite']);
  });
});

test('lesson report rows are not teacher cards', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, 'visit-checklist-cloud-snapshot.js'), 'utf8');
  assert.equal((src.match(/NOT LIKE 'lesson-report:%'/g) || []).length, 2);
});
test('уроки не сотрудников (25.12): ответы с пометкой только троим; группе аналитики, ключу API, директорской ссылке и разделу кафедр не отдаются', async () => {
  const checklistLib = require('./lesson-visit-checklist');
  const projects = require('../lesson-visit-projects');
  const real = checklistLib.isNonStaffGeneral;
  // Справочник с хешем условного практиканта; в seed настоящие хеши, имён в репозитории нет.
  const dir = { departments: [], teachers: [], nonStaff: [{ key: checklistLib.teacherAliasKey('Практикант Условный Тестович') }] };
  assert.equal(real({ teacher_name: 'практикант  условный тестович' }, dir), true);
  assert.equal(real({ teacher_id: 'teacher_a', teacher_name: 'Учитель А' }, dir), false);
  checklistLib.isNonStaffGeneral = (g) => real(g, dir);
  try {
    const rows = [
      { id: 1, answers_json: { general: { teacher_id: 'teacher_a', visit_date: '2026-12-02' }, answers: {} }, created_at: '2026-12-02T08:00:00Z' },
      { id: 2, answers_json: { general: { teacher_name: 'Практикант Условный Тестович', visit_date: '2026-12-03', department_id: teacherA.departmentId }, answers: { q: 'x' } }, created_at: '2026-12-03T08:00:00Z' },
    ];
    const pool = {
      async query(sql) {
        const q = sql.replace(/\s+/g, ' ');
        if (/SELECT id, user_id FROM lesson_visit_projects/.test(q)) return { rows: [{ id: 7, user_id: null }] };
        if (/SELECT form_token FROM lesson_visit_projects/.test(q)) return { rows: [{ form_token: 'main' }] };
        if (/FROM lesson_visit_projects/.test(q)) return { rows: [{ id: 7, title: 'Чек-лист', state_json: { draft: {} }, form_token: 'main', director_share_token: 'dir-token', updated_at: '2026-12-01' }] };
        if (/FROM lesson_visit_responses/.test(q)) return { rows: structuredClone(rows) };
        throw new Error(`unexpected query: ${q.slice(0, 80)}`);
      },
    };
    const list = async (u, viaKey = false) => {
      const r = await projects.handleListLessonVisitResponses(pool, u, viaKey, u, 7);
      assert.equal(r.statusCode, 200);
      return JSON.parse(r.body).responses;
    };
    for (const key of ['kostyukovich', 'khoroshilov', 'novozhilov']) {
      const got = await list(person(key));
      assert.deepEqual(got.map((r) => [r.id, r.non_staff === true]), [[1, false], [2, true]], key);
    }
    for (const u of [person('maisuradze'), deputy]) {
      assert.deepEqual((await list(u)).map((r) => r.id), [1], u.email);
    }
    assert.deepEqual((await list(null, true)).map((r) => r.id), [1], 'ключ API');
    const pub = await projects.handleGetPublicLessonVisitDirector(pool, 'dir-token');
    assert.deepEqual(JSON.parse(pub.body).responses.map((r) => r.id), [1], 'директорская ссылка');
    // Раздел «Отчёты по урокам кафедры» и Excel кафедры: урока нет даже у троих.
    await withWorld({}, async (w) => {
      w.responses.push({ id: 31, answers_json: { general: { teacher_name: 'Практикант Условный Тестович', visit_date: '2026-12-02', class_name: '7А', subject: 'Предмет', visitor_name: 'Н', visit_format: 'очно', department_id: teacherA.departmentId }, answers: {} }, created_at: '2026-12-02T12:00:00Z' });
      for (const actor of [leaderA, person('khoroshilov')]) {
        const sec = await delivery.readLessonReportsSection(w.pool, actor, false, deps());
        assert.ok(!sec.responses.some((r) => r.id === 31));
      }
      const dept = await delivery.readLessonReportsSection(w.pool, person('kostyukovich'), false, deps(), { department: teacherA.departmentId });
      assert.ok(!dept.responses.some((r) => r.id === 31));
    });
  } finally {
    checklistLib.isNonStaffGeneral = real;
  }
});
}

test('dashboard filter accepts any available maximum from 1 to 100', () => {
  const { normalizeFilters } = require('./visit-checklist-dashboard-filters');
  for (const maximum of ['100', '94', '92', '91', '89', '5']) {
    assert.equal(normalizeFilters({ maximum, period: 'all_time' }, new Date('2026-11-20T12:00:00Z')).maximum, maximum);
  }
  for (const maximum of ['0', '101', '9.5', 'abc']) {
    assert.throws(() => normalizeFilters({ maximum, period: 'all_time' }, new Date('2026-11-20T12:00:00Z')));
  }
});

// --- Чек-лист феноменального урока ------------------------------------------------
{
const {
  PHENOMENON_FORM_TOKEN,
  PHENOMENON_CHOICES,
  isPhenomenonRow,
  validatePhenomenonSubmission,
  phenomenonDraft,
} = require('./lesson-visit-checklist').phenomenon;
const phenomenonLib = require('./lesson-visit-checklist').phenomenon;
const { VISIT_CHECKLIST_ANALYTICS_PEOPLE } = require('./visit-checklist-analytics-access');

/** Временно открывает или закрывает форму для теста и возвращает прежнее значение. */
async function withOpen(open, fn) {
  const before = phenomenonLib.phenomenonAccess.openForAll;
  phenomenonLib.phenomenonAccess.openForAll = open;
  try {
    return await fn();
  } finally {
    phenomenonLib.phenomenonAccess.openForAll = before;
  }
}

/** Сотрудник из существующей записи списка аналитики, по ключу (почта берётся из кода сервера). */
function personByKey(key, extra = {}) {
  const person = VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === key);
  assert.ok(person, key);
  return { id: 900, role: 'methodist', permissions: [], email: person.emails[0], ...extra };
}
const { pickLatestSharedVisitChecklist, visitChecklistLatestScore } = require('./lesson-visit-checklist');

const MAX_ANSWERS = {
  ph_org: 'full',
  ph_objectives: 'students',
  ph_method: 'varied',
  ph_phenomenon: 'students_link',
  ph_coteaching: 'complement',
  ph_tools: 'high',
  ph_reflection: 'meaningful',
  ph_engagement: 'all',
  ph_communication: 'good',
  ph_overall: 'very_high',
  ph_mastery_1: '9',
  ph_mastery_2: '8',
};

const GENERAL = {
  date: '2026-11-16',
  observer_name: 'Наблюдатель Тестовый',
  class_name: '8А',
  students_count: '24',
  lesson_number: '3',
  teacher1_id: 't1',
  teacher1_name: 'Педагог Первый',
  teacher2_id: 't2',
  teacher2_name: 'Педагог Второй',
};

test('phenomenon submission: valid answers pass, comments optional', () => {
  const r = validatePhenomenonSubmission(GENERAL, MAX_ANSWERS);
  assert.equal(r.ok, true);
  assert.equal(r.general.kind, 'phenomenon');
  assert.equal(r.answers.ph_comments, undefined);
  const withComments = validatePhenomenonSubmission(GENERAL, { ...MAX_ANSWERS, ph_comments: '  Вывод  ' });
  assert.equal(withComments.answers.ph_comments, 'Вывод');
});

test('phenomenon submission: every required field is checked', () => {
  for (const key of ['date', 'observer_name', 'class_name', 'students_count', 'lesson_number', 'teacher1_name', 'teacher2_name']) {
    const r = validatePhenomenonSubmission({ ...GENERAL, [key]: '' }, MAX_ANSWERS);
    assert.equal(r.ok, false, key);
    assert.ok(r.missing.includes(key), key);
  }
  for (const key of Object.keys(MAX_ANSWERS)) {
    const answers = { ...MAX_ANSWERS };
    delete answers[key];
    const r = validatePhenomenonSubmission(GENERAL, answers);
    assert.equal(r.ok, false, key);
    assert.ok(r.missing.includes(key), key);
  }
  assert.equal(validatePhenomenonSubmission(GENERAL, { ...MAX_ANSWERS, ph_org: 'другое' }).ok, false);
  assert.equal(validatePhenomenonSubmission(GENERAL, { ...MAX_ANSWERS, ph_mastery_1: '11' }).ok, false);
});

test('phenomenon submission: the same teacher cannot be first and second', () => {
  const sameId = validatePhenomenonSubmission({ ...GENERAL, teacher2_id: 't1' }, MAX_ANSWERS);
  assert.equal(sameId.ok, false);
  const sameName = validatePhenomenonSubmission(
    { ...GENERAL, teacher2_id: '', teacher2_name: ' педагог  первый ' },
    MAX_ANSWERS,
  );
  assert.equal(sameName.ok, false);
});

test('phenomenon project never becomes the main shared checklist', () => {
  const row = { id: 99, form_token: PHENOMENON_FORM_TOKEN, created_at: '2026-11-16', state_json: { draft: phenomenonDraft() } };
  assert.equal(isPhenomenonRow(row), true);
  assert.equal(visitChecklistLatestScore(row.state_json.draft), 0);
  assert.equal(pickLatestSharedVisitChecklist([row]), null);
});

test('backend choice ids match the frontend form definition', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/publicForm.ts'), 'utf8');
  for (const [itemId, options] of Object.entries(PHENOMENON_CHOICES)) {
    const at = src.indexOf(`id: '${itemId}'`);
    assert.ok(at >= 0, itemId);
    const next = src.indexOf("kind: 'choice'", src.indexOf("kind: 'choice'", at) + 1);
    const block = src.slice(at, next > 0 ? next : undefined);
    const ids = [...block.matchAll(/id: '([a-z_]+)',\s*score/g)].map((m) => m[1]);
    assert.deepEqual(ids, options, itemId);
  }
  assert.match(src, new RegExp(`PHENOMENON_FORM_TOKEN = '${PHENOMENON_FORM_TOKEN}'`));
});

/** Поддельная БД: проекты и ответы в памяти, учёт обращений к аналитике основного чек-листа. */
function fakePool() {
  const projects = [
    { id: 1, user_id: null, title: 'Чек-лист посещения урока', form_token: 'main-token', director_share_token: 'd1', state_json: { draft: { checklist: null } }, updated_at: 'x' },
  ];
  const responses = [];
  const queries = [];
  return {
    projects,
    responses,
    queries,
    async query(sql, params = []) {
      queries.push(sql);
      if (/^\s*SELECT id, title, state_json, updated_at, form_token, director_share_token\s+FROM lesson_visit_projects\s+WHERE form_token = \$1/.test(sql)) {
        return { rows: projects.filter((p) => p.form_token === params[0]) };
      }
      if (/INSERT INTO lesson_visit_projects/.test(sql)) {
        if (!projects.some((p) => p.form_token === params[2])) {
          projects.push({ id: projects.length + 1, user_id: null, title: params[0], state_json: JSON.parse(params[1]), form_token: params[2], director_share_token: params[3], updated_at: 'y' });
        }
        return { rows: [] };
      }
      if (/INSERT INTO lesson_visit_responses/.test(sql)) {
        const row = { id: responses.length + 1, project_id: params[0], answers_json: JSON.parse(params[1]), created_at: '2026-11-16T10:00:00Z' };
        responses.push(row);
        return { rows: [row] };
      }
      if (/UPDATE lesson_visit_projects SET updated_at/.test(sql)) return { rows: [] };
      throw new Error(`unexpected query: ${sql}`);
    },
  };
}

test('ordinary form rejects submissions from an old tab during the pause without writing data', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-16T12:00:00+03:00'));
  const pool = fakePool();
  const response = await projects.handlePostPublicLessonVisitResponse(pool, 'main-token', putBody({
    general: { teacher_id: 'teacher-test' }, answers: {},
  }));
  assert.equal(response.statusCode, 409);
  assert.equal(JSON.parse(response.body).form_url, '/view/lesson-visit/phenomenon-lesson-2026');
  assert.equal(pool.responses.length, 0);
  assert.ok(pool.queries.every((sql) => /^\s*SELECT\b/.test(sql)));
});

test('phenomenon form: GET creates one shared project, POST stores only there and skips main analytics', (t) => withOpen(true, async () => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-16T12:00:00+03:00'));
  const handlers = require('../lesson-visit-projects');
  const pool = fakePool();

  const get1 = await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN);
  assert.equal(get1.statusCode, 200);
  const body = JSON.parse(get1.body);
  assert.equal(body.checklist.kind, 'phenomenon');
  await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN);
  assert.equal(pool.projects.length, 2, 'one extra project only');
  const ph = pool.projects.find((p) => p.form_token === PHENOMENON_FORM_TOKEN);
  assert.equal(ph.user_id, null);
  assert.equal(body.project.id, ph.id);

  const bad = await handlers.handlePostPublicLessonVisitResponse(pool, PHENOMENON_FORM_TOKEN, {
    body: JSON.stringify({ general: GENERAL, answers: { ...MAX_ANSWERS, ph_overall: '' } }),
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(pool.responses.length, 0);

  const ok = await handlers.handlePostPublicLessonVisitResponse(pool, PHENOMENON_FORM_TOKEN, {
    body: JSON.stringify({ general: GENERAL, answers: MAX_ANSWERS }),
  });
  assert.equal(ok.statusCode, 201);
  assert.equal(pool.responses.length, 1);
  assert.equal(pool.responses[0].project_id, ph.id);
  assert.notEqual(pool.responses[0].project_id, 1);
  // Ни одного обращения к таблицам аналитики основного чек-листа (v3, снимок, карточки).
  const touched = pool.queries.join('\n');
  assert.doesNotMatch(touched, /pulse_v3|lesson_visit_teacher_cards|lesson_visit_cloud|lesson_visit_v3/i);
}));

function withListQueries(pool) {
  const base = pool.query.bind(pool);
  pool.query = async (sql, params = []) => {
    if (/SELECT id, user_id FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
      return { rows: pool.projects.filter((p) => p.id === Number(params[0])).map((p) => ({ id: p.id, user_id: p.user_id })) };
    }
    // New production visibility checks load department grants and the project directory.
    if (/FROM pulse_visit_report_grants/.test(sql)) return { rows: [] };
    if (/SELECT (?:id,)?state_json FROM lesson_visit_projects WHERE id\s*=\s*\$1/.test(sql)) {
      return { rows: pool.projects.filter((p) => p.id === Number(params[0])).map((p) => ({ id: p.id, state_json: p.state_json })) };
    }
    if (/SELECT form_token FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
      return { rows: pool.projects.filter((p) => p.id === Number(params[0])).map((p) => ({ form_token: p.form_token })) };
    }
    if (/FROM lesson_visit_responses\s+WHERE project_id = \$1/.test(sql)) {
      return { rows: pool.responses.filter((r) => r.project_id === params[0]) };
    }
    return base(sql, params);
  };
  return pool;
}

test('phenomenon analytics: only three records see the results, admins with full access do not', () => withOpen(true, async () => {
  const handlers = require('../lesson-visit-projects');
  const pool = fakePool();
  await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN);
  await handlers.handlePostPublicLessonVisitResponse(pool, PHENOMENON_FORM_TOKEN, {
    body: JSON.stringify({ general: GENERAL, answers: MAX_ANSWERS }),
  });
  const ph = pool.projects.find((p) => p.form_token === PHENOMENON_FORM_TOKEN);
  withListQueries(pool);
  const list = (sessionUser) => handlers.handleListLessonVisitResponses(pool, null, false, sessionUser, ph.id);

  assert.deepEqual([...phenomenonLib.PHENOMENON_ANALYTICS_PERSON_KEYS].sort(), ['khoroshilov', 'kostyukovich', 'novozhilov']);
  assert.equal(phenomenonLib.PHENOMENON_ANALYTICS_OPEN_TO_GROUP, false, 'пока открыто только трём');
  for (const key of phenomenonLib.PHENOMENON_ANALYTICS_PERSON_KEYS) {
    assert.ok(personByKey(key), `запись ${key} есть в списке аналитики`);
    const ok = await list(personByKey(key));
    assert.equal(ok.statusCode, 200, key);
    assert.equal(JSON.parse(ok.body).responses.length, 1);
  }
  const teacher = await list({ id: 501, email: 'teacher@example.org', role: 'teacher', permissions: [] });
  assert.ok([403, 404].includes(teacher.statusCode), 'учитель не видит');
  const anon = await handlers.handleListLessonVisitResponses(pool, null, false, null, ph.id);
  assert.equal(anon.statusCode, 403);
  for (const permissions of [['pulse.analytics.all'], ['*'], ['pulse.director.checklist']]) {
    const r = await list({ id: 503, email: 'a@example.org', role: 'methodist', permissions });
    assert.equal(r.statusCode, 404, `${permissions.join()}: администратор и группа аналитики пока не видят`);
  }
  assert.equal((await list(personByKey('maisuradze'))).statusCode, 404, 'другой человек из списка аналитики пока не видит');
  // Ключ API ответы феноменального урока не открывает.
  assert.equal((await handlers.handleListLessonVisitResponses(pool, null, true, null, ph.id)).statusCode, 404);
  // Основной чек-лист ограничение не затрагивает.
  assert.equal((await handlers.handleListLessonVisitResponses(pool, null, false, { id: 503, email: 'a@example.org', permissions: ['*'] }, 1)).statusCode, 200);
  // Публичная ссылка директора не отдаёт ответы феноменального урока.
  pool.query = ((base) => async (sql, params = []) => {
    if (/WHERE director_share_token = \$1/.test(sql)) return { rows: pool.projects.filter((p) => p.director_share_token === params[0]) };
    return base(sql, params);
  })(pool.query.bind(pool));
  assert.equal((await handlers.handleGetPublicLessonVisitDirector(pool, ph.director_share_token)).statusCode, 404);

  // После включения переключателя: вся группа аналитики основного чек-листа, учителя по-прежнему нет.
  const before = phenomenonLib.phenomenonAccess.analyticsOpenToGroup;
  phenomenonLib.phenomenonAccess.analyticsOpenToGroup = true;
  try {
    for (const permissions of [['pulse.analytics.all'], ['*'], ['pulse.director.checklist']]) {
      assert.equal((await list({ id: 503, email: 'a@example.org', role: 'methodist', permissions })).statusCode, 200, permissions.join());
    }
    assert.equal((await list(personByKey('maisuradze'))).statusCode, 200);
    for (const key of phenomenonLib.PHENOMENON_ANALYTICS_PERSON_KEYS) assert.equal((await list(personByKey(key))).statusCode, 200, key);
    const t2 = await list({ id: 501, email: 'teacher@example.org', role: 'teacher', permissions: [] });
    assert.ok([403, 404].includes(t2.statusCode), 'учитель по-прежнему не видит');
    const m2 = await list({ id: 502, email: 'm@example.org', role: 'methodist', permissions: ['pulse.analytics.view'] });
    assert.ok([403, 404].includes(m2.statusCode), 'своя аналитика кафедры не открывает');
  } finally {
    phenomenonLib.phenomenonAccess.analyticsOpenToGroup = before;
  }
}));

test('phenomenon-only teachers: stored in the database, edited only by analytics people, never in the main form', () => withOpen(true, async () => {
  const handlers = require('../lesson-visit-projects');
  const pool = fakePool();
  const first = await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN);
  assert.deepEqual(JSON.parse(first.body).directory, { departments: [], teachers: [] });
  const ph = pool.projects.find((p) => p.form_token === PHENOMENON_FORM_TOKEN);
  pool.query = ((base) => async (sql, params = []) => {
    if (/SELECT id, form_token FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
      return { rows: pool.projects.filter((p) => p.id === params[0]) };
    }
    if (/jsonb_build_object\('extraTeachers'/.test(sql)) {
      const row = pool.projects.find((p) => p.id === params[0]);
      row.state_json = { ...row.state_json, draft: { ...row.state_json.draft, extraTeachers: JSON.parse(params[1]) } };
      return { rows: [] };
    }
    return base(sql, params);
  })(pool.query.bind(pool));
  const put = (sessionUser, list, viaKey = false, pid = ph.id) =>
    handlers.handlePutLessonVisitProject(pool, null, viaKey, sessionUser, pid, putBody({ patch: { phenomenonTeachers: list } }));

  const owner = personByKey('kostyukovich');
  const saved = await put(owner, [{ name: '  Тестова   Анна ' }, { name: 'тестова анна' }, { name: '' }, 'Пробный Педагог']);
  assert.equal(saved.statusCode, 200);
  const list = JSON.parse(saved.body).phenomenonTeachers;
  assert.deepEqual(list.map((t) => t.name), ['Тестова Анна', 'Пробный Педагог']);
  assert.ok(list.every((t) => /^ph_extra_[a-z0-9]+$/.test(t.id)));
  // Повторное сохранение сохраняет те же коды.
  const again = JSON.parse((await put(owner, list)).body).phenomenonTeachers;
  assert.deepEqual(again, list);

  const form = JSON.parse((await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN)).body);
  assert.deepEqual(form.directory.departments, [{ id: 'dept_ph_other', name: 'Другие сотрудники' }]);
  assert.deepEqual(form.directory.teachers.map((t) => [t.name, t.departmentId, t.coverage]), [
    ['Тестова Анна', 'dept_ph_other', false],
    ['Пробный Педагог', 'dept_ph_other', false],
  ]);

  // Остальные не меняют список: учитель, администратор, ключ API, другой человек из аналитики.
  for (const who of [
    { id: 501, email: 'teacher@example.org', role: 'teacher', permissions: [] },
    { id: 503, email: 'a@example.org', permissions: ['*'] },
    personByKey('maisuradze'),
  ]) {
    assert.equal((await put(who, [])).statusCode, 404);
  }
  assert.equal((await put(null, [], true)).statusCode, 404);
  // Основной проект через этот режим не меняется.
  assert.equal((await put(owner, [], false, 1)).statusCode, 404);
  assert.equal(pool.projects[0].state_json.draft.extraTeachers, undefined);
  assert.equal(JSON.parse((await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN)).body).directory.teachers.length, 2);
}));

test('phenomenon week overview: same access as the analytics, comments go out without names', () => withOpen(true, async () => {
  const handlers = require('../lesson-visit-projects');
  const ai = require('./visit-checklist-cloud-ai');
  const pool = fakePool();
  await handlers.handleGetPublicLessonVisitForm(pool, PHENOMENON_FORM_TOKEN);
  const post = (general, comment) =>
    handlers.handlePostPublicLessonVisitResponse(pool, PHENOMENON_FORM_TOKEN, {
      body: JSON.stringify({ general: { ...GENERAL, ...general }, answers: { ...MAX_ANSWERS, ph_comments: comment } }),
    });
  await post({}, `Педагог Первый и Педагог Второй выстроили общий маршрут, ученики сами связали эпохи. Первый хорошо вёл дискуссию.`);
  await post({ date: '2026-11-25' }, 'Вне недели');
  withListQueries(pool);
  let seen = null;
  const fake = async (input) => {
    seen = ai.buildPhenomenonWeekPayload(input);
    return { repeat: ['Общий маршрут урока'], strengthen: ['Время на вывод'], note: '', error: null, source: 'test' };
  };
  const call = (sessionUser, viaKey = false) =>
    handlers.handlePhenomenonWeekAi(pool, null, viaKey, sessionUser, { from: '2026-11-16', to: '2026-11-18' }, fake);

  assert.equal((await call({ id: 2, email: 'admin@example.org', permissions: ['*'] })).statusCode, 404);
  assert.equal((await call(null, true)).statusCode, 404, 'ключ API не подходит');
  assert.equal(seen, null, 'без доступа модель не вызывается');
  const ok = await call(personByKey('kostyukovich'));
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(JSON.parse(ok.body).phenomenon_ai.repeat, ['Общий маршрут урока']);
  assert.equal(seen.count, 1, 'только комментарии выбранной недели');
  const sent = seen.comments.join(' ');
  assert.doesNotMatch(sent, /Педагог Первый|Педагог Второй|Наблюдатель Тестовый/);
  assert.match(sent, /ученики сами связали эпохи/);
  // Ответ модели: псевдонимы убираются, пустой ответ не принимается.
  assert.deepEqual(ai.normalizePhenomenonWeek({ repeat: ['УЧ_AB12CD3 вёл дискуссию'], strengthen: [] }).repeat, ['педагог вёл дискуссию']);
  assert.equal(ai.normalizePhenomenonWeek({ repeat: [], strengthen: [] }), null);
  assert.equal((await handlers.handlePhenomenonWeekAi(pool, null, false, personByKey('kostyukovich'), { from: 'x' }, fake)).statusCode, 400);
}));

test('closed form: only the two pilot records may submit and read results, others get «Раздел пока недоступен»', () =>
  withOpen(false, async () => {
    const handlers = require('../lesson-visit-projects');
    const pool = withListQueries(fakePool());
    const realResolve = phenomenonLib.resolvePhenomenonActor;
    let actor = null;
    phenomenonLib.resolvePhenomenonActor = async () => actor;
    try {
      const post = () =>
        handlers.handlePostPublicLessonVisitResponse(pool, PHENOMENON_FORM_TOKEN, {
          body: JSON.stringify({ general: GENERAL, answers: MAX_ANSWERS }),
        });
      // Без входа, обычный учитель, администратор с полным доступом и другой человек из списка аналитики: отказ.
      for (const who of [null, { id: 1, email: 'teacher@example.org', permissions: [] }, { id: 2, email: 'admin@example.org', permissions: ['*'] }, personByKey('maisuradze')]) {
        actor = who;
        const r = await post();
        assert.equal(r.statusCode, 403, JSON.stringify(who));
        assert.equal(JSON.parse(r.body).message, 'Раздел пока недоступен');
      }
      assert.equal(pool.responses.length, 0);
      for (const key of phenomenonLib.PHENOMENON_PILOT_PERSON_KEYS) {
        actor = personByKey(key);
        assert.equal((await post()).statusCode, 201, key);
      }
      assert.equal(pool.responses.length, 2);

      const ph = pool.projects.find((p) => p.form_token === PHENOMENON_FORM_TOKEN);
      const list = (sessionUser) => handlers.handleListLessonVisitResponses(pool, null, false, sessionUser, ph.id);
      assert.equal((await list(personByKey('maisuradze'))).statusCode, 404, 'аналитика без пробного доступа не видит');
      assert.equal((await list({ id: 2, email: 'admin@example.org', permissions: ['*'] })).statusCode, 404);
      for (const key of phenomenonLib.PHENOMENON_PILOT_PERSON_KEYS) {
        assert.equal((await list(personByKey(key))).statusCode, 200, key);
      }
      // Основной чек-лист ограничение не затрагивает.
      assert.equal((await handlers.handleListLessonVisitResponses(pool, null, false, personByKey('maisuradze'), 1)).statusCode, 200);
    } finally {
      phenomenonLib.resolvePhenomenonActor = realResolve;
    }
  }));

test('the switch has the same value on the server and in the interface', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/publicForm.ts'), 'utf8');
  const m = /export const PHENOMENON_OPEN_FOR_ALL = (true|false);/.exec(src);
  assert.ok(m, 'frontend switch');
  assert.equal(m[1] === 'true', phenomenonLib.PHENOMENON_OPEN_FOR_ALL);
});

// --- Чек-лист тьютора: онлайн-урок (09.12.2026). Данные вымышленные. ---
const tutorLib = require('./lesson-visit-checklist').tutor;
const TUTOR_GENERAL = {
  visit_date: '2026-12-08',
  visit_format: 'просмотр записи',
  tutor_name: 'Тьютор Тестовый',
  class_name: '7А',
  subject: 'Английский язык',
  teacher_id: 'teacher_test',
};
const TUTOR_ANSWERS = {
  t_1_1: 'камеры включены у всех / большинства обучающихся',
  t_1_2: 'обучающиеся в кадре, сидят за рабочим местом, поза рабочая',
  t_1_3: 'оценить невозможно (камеры выключены / низкое качество изображения)',
  t_1_4: 'оценить невозможно',
  t_1_5: 'Замечаний нет.',
};

test('tutor form: fields and options come from the seed, required answers are checked', () => {
  const form = tutorLib.tutorChecklist();
  assert.equal(form.kind, 'tutor');
  assert.equal(form.title, 'Чек-лист тьютора: онлайн-урок');
  assert.deepEqual(form.sections[0].questions.map((q) => q.code), ['1.1', '1.2', '1.3', '1.4', '1.5']);
  const ok = tutorLib.validateTutorSubmission(TUTOR_GENERAL, TUTOR_ANSWERS);
  assert.equal(ok.ok, true);
  assert.equal(ok.general.kind, 'tutor');
  assert.equal(ok.answers.t_1_5, 'Замечаний нет.');
  const { t_1_5: _remarks, ...withoutRemarks } = TUTOR_ANSWERS;
  assert.equal(tutorLib.validateTutorSubmission(TUTOR_GENERAL, withoutRemarks).ok, true, 'замечания необязательны');
  const bad = tutorLib.validateTutorSubmission({ ...TUTOR_GENERAL, tutor_name: '' }, { ...TUTOR_ANSWERS, t_1_1: 'свой вариант' });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing.sort(), ['t_1_1', 'tutor_name']);
  assert.equal(tutorLib.validateTutorSubmission({ ...TUTOR_GENERAL, visit_format: 'очно' }, TUTOR_ANSWERS).ok, false);
});

test('tutor project never becomes the main shared checklist and keeps its own form', () => {
  const { visitChecklistLatestScore, pickLatestSharedVisitChecklist } = require('./lesson-visit-checklist');
  const tutorRow = { id: 9, form_token: tutorLib.TUTOR_FORM_TOKEN, state_json: { draft: tutorLib.tutorDraft() } };
  assert.equal(visitChecklistLatestScore({ checklist: tutorLib.tutorChecklist() }), 0);
  assert.equal(pickLatestSharedVisitChecklist([tutorRow]), null);
  assert.equal(tutorLib.isTutorRow(tutorRow), true);
  const form = tutorLib.tutorChecklist();
  assert.equal(normalizeSavedChecklist(form), form);
});

test('tutor form: GET creates one shared project, POST stores only there, results only for the analytics group', async () => {
  const handlers = require('../lesson-visit-projects');
  const pool = fakePool();
  const get1 = await handlers.handleGetPublicLessonVisitForm(pool, tutorLib.TUTOR_FORM_TOKEN);
  assert.equal(get1.statusCode, 200);
  const body = JSON.parse(get1.body);
  assert.equal(body.checklist.kind, 'tutor');
  await handlers.handleGetPublicLessonVisitForm(pool, tutorLib.TUTOR_FORM_TOKEN);
  const tp = pool.projects.find((p) => p.form_token === tutorLib.TUTOR_FORM_TOKEN);
  assert.equal(pool.projects.length, 2, 'one extra project only');
  assert.equal(body.project.id, tp.id);

  const bad = await handlers.handlePostPublicLessonVisitResponse(pool, tutorLib.TUTOR_FORM_TOKEN, {
    body: JSON.stringify({ general: TUTOR_GENERAL, answers: { ...TUTOR_ANSWERS, t_1_2: '' } }),
  });
  assert.equal(bad.statusCode, 400);
  const ok = await handlers.handlePostPublicLessonVisitResponse(pool, tutorLib.TUTOR_FORM_TOKEN, {
    body: JSON.stringify({ general: TUTOR_GENERAL, answers: TUTOR_ANSWERS }),
  });
  assert.equal(ok.statusCode, 201);
  assert.equal(pool.responses.length, 1);
  assert.equal(pool.responses[0].project_id, tp.id);
  // В аналитику посещений, снимок и v3 ответ тьютора не попадает.
  assert.doesNotMatch(pool.queries.join('\n'), /pulse_v3|lesson_visit_teacher_cards|lesson_visit_cloud|lesson_visit_v3/i);

  withListQueries(pool);
  const list = (sessionUser) => handlers.handleListLessonVisitResponses(pool, null, false, sessionUser, tp.id);
  const analyst = VISIT_CHECKLIST_ANALYTICS_PEOPLE[0];
  assert.equal((await list(personByKey(analyst.key))).statusCode, 200);
  assert.equal((await list({ id: 777, email: 'teacher@example.org', permissions: [] })).statusCode, 404);
});

test('доступ к разделам: «только выбранным» закрывает форму постороннему и по публичной ссылке, выбранный отправляет; листы тьюторов по записи', async () => {
  const handlers = require('../lesson-visit-projects');
  const outsider = { id: 801, email: 'outsider@example.test', display_name: 'Посторонний', permissions: [] };
  const chosen = { id: 802, email: 'chosen@example.test', display_name: 'Выбранный', permissions: [] };
  const entry = (section, right, userId) => ({ id: `${section}-${right}-${userId}`, section, right, userId, departments: [], from: '2026-09-01T00:00:00Z', until: null });
  const shared = { id: 7, state_json: { sectionAccess: { modes: { tutor: 'selected', onsite: 'selected' }, entries: [entry('tutor', 'fill', 802), entry('onsite', 'fill', 802), entry('tutor', 'view_sheets', 802)] } } };
  const snapshotLib = require('./visit-checklist-cloud-snapshot');
  const beforeProject = snapshotLib.resolveDefaultSharedProject;
  const beforeActor = phenomenonLib.resolvePhenomenonActor;
  let actor = null;
  snapshotLib.resolveDefaultSharedProject = async () => shared;
  phenomenonLib.resolvePhenomenonActor = async () => actor;
  try {
    const pool = fakePool();
    await handlers.handleGetPublicLessonVisitForm(pool, tutorLib.TUTOR_FORM_TOKEN);
    const tp = pool.projects.find((p) => p.form_token === tutorLib.TUTOR_FORM_TOKEN);
    const post = () => handlers.handlePostPublicLessonVisitResponse(pool, tutorLib.TUTOR_FORM_TOKEN, { body: JSON.stringify({ general: TUTOR_GENERAL, answers: TUTOR_ANSWERS }) });
    // Публичная ссылка без входа: просим войти; посторонний из кабинета: форма закрыта.
    actor = null;
    const anon = await post();
    assert.equal(anon.statusCode, 403);
    assert.equal(JSON.parse(anon.body).message, 'Войдите в Пульс, чтобы заполнить чек-лист');
    actor = outsider;
    const closed = await post();
    assert.equal(closed.statusCode, 403);
    assert.equal(JSON.parse(closed.body).message, 'Форма пока недоступна. Доступ назначает И.С. Костюкович');
    assert.equal(pool.responses.length, 0);
    actor = chosen;
    assert.equal((await post()).statusCode, 201);
    actor = personByKey(VISIT_CHECKLIST_ANALYTICS_PEOPLE[0].key); // список в коде видит всегда
    assert.equal((await post()).statusCode, 201);
    // Очный чек-лист закрыт, онлайн («всем») открыт: решение по формату урока, до записи в базу.
    actor = outsider;
    const delivery = require('./visit-report-delivery');
    assert.equal(delivery.formIdForGeneral({ visit_format: 'онлайн (подключение к трансляции)' }), 'online');
    assert.equal(delivery.formIdForGeneral({ visit_format: 'Самоанализ' }), 'onsite');
    assert.deepEqual(await delivery.formAccessFor(pool, outsider, 'online'), { mode: 'all', allowed: true });
    assert.deepEqual(await delivery.formAccessFor(pool, outsider, 'onsite'), { mode: 'selected', allowed: false });
    assert.deepEqual(await delivery.formAccessFor(pool, chosen, 'onsite'), { mode: 'selected', allowed: true });
    // Листы тьюторов: запись «видеть листы тьюторов» открывает только проект тьютора.
    withListQueries(pool);
    const list = (u, id = tp.id) => handlers.handleListLessonVisitResponses(pool, null, false, u, id);
    assert.equal((await list(chosen)).statusCode, 200);
    assert.equal((await list(outsider)).statusCode, 404);
    // Без записи о режиме (sectionAccess нет) всё как сегодня.
    shared.state_json = {};
    actor = null;
    assert.equal((await post()).statusCode, 201);
  } finally {
    snapshotLib.resolveDefaultSharedProject = beforeProject;
    phenomenonLib.resolvePhenomenonActor = beforeActor;
  }
});

test('«только выбранным» с настоящей сессией: запрос как со страницы формы (Bearer), очный, онлайн и тьютор', async () => {
  const handlers = require('../lesson-visit-projects');
  const { tokenHash } = require('./passwords');
  const fs = require('fs');
  const path = require('path');
  // Страница отправляет очный, онлайн- и тьюторский чек-лист одной функцией, и та идёт с сессией.
  const api = fs.readFileSync(path.join(__dirname, '../../../frontend/src/api/visitChecklist.ts'), 'utf8');
  assert.match(api, /publicResponseRequest\(body, withSession, \{ bearer: resolveStaffBearer\(\), csrf: getStaffCsrf\(\) \}\)/);
  const page = fs.readFileSync(path.join(__dirname, '../../../frontend/src/pages/LessonVisitChecklistPublicPage.tsx'), 'utf8');
  assert.match(page, /\{ withSession: sendWithSession \}/);
  assert.equal((page.match(/postPublicLessonVisitResponse\(/g) || []).length, 1);
  const users = {
    'tok-chosen': { id: 802, email: 'chosen@example.test', role: 'methodist', display_name: 'Выбранный', rbac_role_id: 5, account_status: 'active' },
    'tok-outsider': { id: 801, email: 'outsider@example.test', role: 'methodist', display_name: 'Посторонний', rbac_role_id: 5, account_status: 'active' },
  };
  const byHash = new Map(Object.entries(users).map(([t, u]) => [tokenHash(t), u]));
  const entry = (section, userId) => ({ id: `${section}-${userId}`, section, right: 'fill', userId, departments: [], from: '2026-09-01T00:00:00Z', until: null });
  const shared = { id: 7, state_json: { sectionAccess: {
    modes: { tutor: 'selected', onsite: 'selected', online: 'selected' },
    entries: [entry('tutor', 802), entry('onsite', 802), entry('online', 802)],
  } } };
  const snapshotLib = require('./visit-checklist-cloud-snapshot');
  const beforeProject = snapshotLib.resolveDefaultSharedProject;
  snapshotLib.resolveDefaultSharedProject = async () => shared;
  try {
    const pool = fakePool();
    const inner = pool.query.bind(pool);
    pool.query = async (sql, params) => {
      if (/FROM user_sessions/.test(sql)) return { rows: [byHash.get(params[0])].filter(Boolean) };
      // Остальные запросы проверки сессии (роль, права, назначения) в этом мире пустые.
      if (/FROM roles|FROM users|role_permissions|user_permissions|pulse_access_assignments|pulse_visit_report_grants|CREATE TABLE/i.test(sql)) return { rows: [] };
      return inner(sql, params);
    };
    await handlers.handleGetPublicLessonVisitForm(pool, tutorLib.TUTOR_FORM_TOKEN);
    // Заголовки как у publicResponseRequest(body, true, { bearer }) во frontend.
    const event = (token, body) => ({
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const tutor = (token) => handlers.handlePostPublicLessonVisitResponse(pool, tutorLib.TUTOR_FORM_TOKEN, event(token, { general: TUTOR_GENERAL, answers: TUTOR_ANSWERS }));
    assert.equal((await tutor('tok-chosen')).statusCode, 201, 'тьютор: выбранный с сессией');
    assert.equal((await tutor('tok-outsider')).statusCode, 403, 'тьютор: посторонний');
    const anon = await tutor(null);
    assert.deepEqual([anon.statusCode, JSON.parse(anon.body).message], [403, 'Войдите в Пульс, чтобы заполнить чек-лист']);
    // Очный и онлайн: тот же отказ до записи в базу; решение по формату из анкеты с той же сессией.
    const delivery = require('./visit-report-delivery');
    const projects = require('../lesson-visit-projects');
    for (const format of ['очно', 'онлайн (подключение к трансляции)']) {
      const formId = delivery.formIdForGeneral({ visit_format: format });
      const actorFor = async (token) => require('./lesson-visit-checklist').phenomenon.resolvePhenomenonActor(pool, event(token, {}));
      assert.equal((await delivery.formAccessFor(pool, await actorFor('tok-chosen'), formId)).allowed, true, format);
      assert.equal((await delivery.formAccessFor(pool, await actorFor('tok-outsider'), formId)).allowed, false, format);
      assert.equal(await actorFor(null), null, format);
    }
    // Обычная отправка очного и онлайн-чек-листа: посторонний и аноним получают отказ до записи в базу.
    for (const format of ['очно', 'онлайн (подключение к трансляции)']) {
      const main = (token) => projects.handlePostPublicLessonVisitResponse(pool, 'main-token', event(token, { general: { teacher_id: 'teacher-test', visit_format: format }, answers: {} }));
      const before = pool.responses.length;
      const out = await main('tok-outsider');
      assert.deepEqual([out.statusCode, JSON.parse(out.body).message], [403, 'Форма пока недоступна. Доступ назначает И.С. Костюкович'], format);
      const anon = await main(null);
      assert.deepEqual([anon.statusCode, JSON.parse(anon.body).message], [403, 'Войдите в Пульс, чтобы заполнить чек-лист'], format);
      assert.equal(pool.responses.length, before, format);
    }
    // Режим «всем»: без входа отправка работает как раньше.
    shared.state_json.sectionAccess.modes.tutor = 'all';
    assert.equal((await tutor(null)).statusCode, 201, 'тьютор: «всем» без входа');
  } finally {
    snapshotLib.resolveDefaultSharedProject = beforeProject;
  }
});

test('tutor token and form switch match the interface', () => {
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/publicForm.ts'), 'utf8');
  assert.match(src, new RegExp(`TUTOR_FORM_TOKEN = '${tutorLib.TUTOR_FORM_TOKEN}'`));
});

test('online checklist: format options, two optional fields before the lesson number and online questions from the seed', () => {
  const stored = {
    v: 1,
    formVersion: '4.1',
    generalFields: [
      { id: 'visit_format', label: 'Формат посещения урока', type: 'radio', options: ['очно', 'онлайн', 'Самоанализ'] },
      { id: 'lesson_number', label: '№ урока', type: 'text' },
    ],
    sections: [{ id: 's', code: '1', title: 'Организационный блок', questions: [] }],
  };
  const out = normalizeSavedChecklist(stored);
  assert.deepEqual(out.generalFields.find((f) => f.id === 'visit_format').options, [
    'очно',
    'онлайн (подключение к трансляции)',
    'просмотр записи',
    'Самоанализ',
  ]);
  assert.deepEqual(out.generalFields.map((f) => f.id), ['visit_format', 'lesson_record_link', 'lesson_module', 'lesson_number']);
  assert.ok(out.generalFields.filter((f) => f.onlyFor === 'online').every((f) => !f.required));
  assert.equal(out.onlineSections.length, 11);
  assert.deepEqual(out.sections, stored.sections, 'форма 4.1 не меняется');
  // Правка отправленного онлайн-чек-листа принимает варианты онлайн-формы.
  const responseEdit = require('./lesson-visit-checklist').responseEdit;
  const q = out.onlineSections.flatMap((s) => s.questions).find((x) => x.code === '5.2');
  const edited = responseEdit.applyResponseEdit(
    { general: {}, answers: { [q.id]: q.options[0] } },
    { response_id: 1, answers: { [q.id]: q.options[2] }, reason: 'Проверка', expected_count: 0 },
    { checklist: out, editorKey: 'test' },
  );
  assert.equal(edited.ok, true, edited.message);
});
}

// Чистка справочника: старые ответы на убранных и склеенных учителей. Данные обезличены.
const ALIAS_DIRECTORY = {
  departments: [{ id: 'dept_q', name: 'Кафедра Q' }],
  teachers: [{ id: 'teacher_a', name: 'Учитель Первый Тестович', departmentId: 'dept_q' }],
  retiredTeachers: [{ id: 'teacher_gone', name: 'Учитель Ушедший Тестович', departmentId: 'dept_q' }],
  teacherAliases: [{ key: teacherAliasKey('First Teacher'), teacherId: 'teacher_a' }],
};

test('applyTeacherAliases shows a retired teacher by name and keeps the old code', () => {
  const general = { teacher_id: 'teacher_gone', visit_date: '2026-10-01' };
  const out = applyTeacherAliases(general, ALIAS_DIRECTORY);
  assert.equal(out.teacher_id, 'Учитель Ушедший Тестович');
  assert.equal(out.teacher_name, 'Учитель Ушедший Тестович');
  assert.equal(out.legacy_teacher_id, 'teacher_gone');
  assert.equal(out.department_id, 'dept_q');
  assert.equal(out.visit_date, '2026-10-01');
  assert.deepEqual(general, { teacher_id: 'teacher_gone', visit_date: '2026-10-01' });
});

test('applyTeacherAliases merges an old spelling into the directory record', () => {
  for (const general of [
    { teacher_id: 'First  Teacher' },
    { teacher_id: '', teacher_name: 'first teacher' },
    { teacher: 'FIRST TEACHER' },
  ]) {
    const out = applyTeacherAliases(general, ALIAS_DIRECTORY);
    assert.equal(out.teacher_id, 'teacher_a');
    assert.equal(out.teacher_name, 'Учитель Первый Тестович');
  }
  const active = { teacher_id: 'teacher_a', teacher_name: 'First Teacher' };
  assert.equal(applyTeacherAliases(active, ALIAS_DIRECTORY), active);
  const other = { teacher_id: 'Другой Учитель' };
  assert.equal(applyTeacherAliases(other, ALIAS_DIRECTORY), other);
});

test('seed directory keeps every removed and merged teacher resolvable', () => {
  const dir = loadSeedDirectory();
  const active = new Set(dir.teachers.map((t) => t.id));
  assert.ok(dir.retiredTeachers.length > 0);
  for (const gone of dir.retiredTeachers) {
    assert.equal(active.has(gone.id), false);
    assert.ok(String(gone.name || '').trim());
    const out = applyTeacherAliases({ teacher_id: gone.id });
    assert.equal(out.teacher_name, gone.name);
    assert.equal(out.legacy_teacher_id, gone.id);
  }
  const keys = new Set();
  for (const alias of dir.teacherAliases) {
    assert.match(alias.key, /^[0-9a-f]{16}$/);
    assert.ok(active.has(alias.teacherId));
    assert.equal(keys.has(alias.key), false);
    keys.add(alias.key);
  }
  for (const teacher of dir.teachers) {
    assert.equal(keys.has(teacherAliasKey(teacher.name)), false);
  }
});

// --- Правка отправленных чек-листов (ТЗ 26.11.2026) -----------------------------------------
const responseEditLib = require('./lesson-visit-checklist').responseEdit;
const editPh = require('./lesson-visit-checklist').phenomenon;
const { VISIT_CHECKLIST_ANALYTICS_PEOPLE: EDIT_PEOPLE } = require('./visit-checklist-analytics-access');
/** Сотрудник из существующей записи списка аналитики, по ключу (почта берётся из кода сервера). */
function editPerson(key) {
  const person = EDIT_PEOPLE.find((p) => p.key === key);
  assert.ok(person, key);
  return { id: 900, role: 'methodist', permissions: [], email: person.emails[0] };
}
const EDIT_PH_ANSWERS = {
  ph_org: 'full', ph_objectives: 'students', ph_method: 'varied', ph_phenomenon: 'students_link', ph_coteaching: 'complement',
  ph_tools: 'high', ph_reflection: 'meaningful', ph_engagement: 'all', ph_communication: 'good', ph_overall: 'very_high',
  ph_mastery_1: '9', ph_mastery_2: '8',
};
const EDIT_PH_GENERAL = { date: '2026-11-16', observer_name: 'Наблюдатель Тестовый', class_name: '8А', teacher1_name: 'Педагог Первый', teacher2_name: 'Педагог Второй' };
const editSeed = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/defaultSeed.json'), 'utf8'),
);
const editChecklist = { v: 1, formVersion: editSeed.formVersion, generalFields: editSeed.generalFields, sections: editSeed.sections, legacyQuestions: editSeed.legacyQuestions };
const q91 = editSeed.sections.flatMap((s) => s.questions).find((q) => q.code === '9.1');
const q122 = editSeed.sections.flatMap((s) => s.questions).find((q) => q.code === '12.2');
const EDIT_GENERAL = { visit_date: '2026-11-20', visitor_name: 'Наблюдатель Тестовый', class_name: '7А', teacher_id: 'teacher_1', subject: 'Математика' };

/** Поддельная БД для правки: основной проект 1 и феноменальный 2, по одному ответу. */
function editPool() {
  const projectsRows = [
    { id: 1, user_id: null, title: 'Чек-лист', form_token: 'main-token', state_json: { draft: { checklist: editChecklist } } },
    { id: 2, user_id: null, title: 'Феномен', form_token: editPh.PHENOMENON_FORM_TOKEN, state_json: { draft: editPh.phenomenonDraft() } },
    { id: 3, user_id: 77, title: 'Личный', form_token: 'own', state_json: { draft: { checklist: editChecklist } } },
  ];
  const responses = [
    { id: 10, project_id: 1, created_at: '2026-11-20T10:00:00Z', answers_json: { general: EDIT_GENERAL, answers: { [q91.id]: q91.options[0], [q122.id]: 'Исходный вывод с опечаткой' } } },
    { id: 20, project_id: 2, created_at: '2026-11-17T10:00:00Z', answers_json: { general: { ...EDIT_PH_GENERAL, kind: 'phenomenon' }, answers: { ...EDIT_PH_ANSWERS } } },
  ];
  const calls = [];
  return {
    projectsRows,
    responses,
    calls,
    async query(sql, params = []) {
      calls.push(sql);
      if (/SELECT id, user_id, title, state_json, form_token FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
        return { rows: projectsRows.filter((p) => p.id === params[0]) };
      }
      if (/SELECT id, answers_json, created_at FROM lesson_visit_responses WHERE id = \$1 AND project_id = \$2/.test(sql)) {
        return { rows: responses.filter((r) => r.id === params[0] && r.project_id === params[1]) };
      }
      if (/UPDATE lesson_visit_responses SET answers_json/.test(sql)) {
        const row = responses.find((r) => r.id === params[0] && r.project_id === params[1]);
        if (!row || (Number(row.answers_json.edit && row.answers_json.edit.count) || 0) !== params[3]) return { rows: [] };
        row.answers_json = JSON.parse(params[2]);
        return { rows: [row] };
      }
      if (/SELECT id, user_id FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
        return { rows: projectsRows.filter((p) => p.id === Number(params[0])).map((p) => ({ id: p.id, user_id: p.user_id })) };
      }
      if (/SELECT form_token FROM lesson_visit_projects WHERE id = \$1/.test(sql)) {
        return { rows: projectsRows.filter((p) => p.id === Number(params[0])).map((p) => ({ form_token: p.form_token })) };
      }
      if (/FROM lesson_visit_responses\s+WHERE project_id = \$1/.test(sql)) {
        return { rows: responses.filter((r) => r.project_id === params[0]) };
      }
      // Пересборка снимка аналитики (в фоне): в тесте не нужна.
      return { rows: [] };
    },
  };
}
const editPut = (pool, sessionUser, pid, editResponse, viaKey = false) =>
  projects.handlePutLessonVisitProject(pool, null, viaKey, sessionUser, pid, putBody({ patch: { editResponse } }));

test('response edit: conclusions text is corrected, observer original and history are kept, general untouched', async () => {
  const pool = editPool();
  const ira = editPerson('kostyukovich');
  const r = await editPut(pool, ira, 1, { response_id: 10, answers: { [q122.id]: 'Исправленный вывод' }, reason: 'Опечатка в выводах' });
  assert.equal(r.statusCode, 200, r.body);
  const aj = pool.responses[0].answers_json;
  assert.equal(aj.answers[q122.id], 'Исправленный вывод');
  assert.equal(aj.original.answers[q122.id], 'Исходный вывод с опечаткой');
  assert.deepEqual(aj.general, EDIT_GENERAL);
  assert.deepEqual(aj.original.general, EDIT_GENERAL);
  assert.equal(aj.edit.count, 1);
  assert.equal(aj.edit_history[0].reason, 'Опечатка в выводах');
  assert.deepEqual(aj.edit_history[0].changes, [{ id: q122.id, before: 'Исходный вывод с опечаткой', after: 'Исправленный вывод' }]);
  // Вторая правка: исходная версия наблюдателя не перезаписывается.
  const r2 = await editPut(pool, ira, 1, { response_id: 10, answers: { [q91.id]: q91.options[2] }, reason: 'Наблюдатель ошибся в 9.1', expected_count: 1 });
  assert.equal(r2.statusCode, 200, r2.body);
  assert.equal(pool.responses[0].answers_json.original.answers[q122.id], 'Исходный вывод с опечаткой');
  assert.equal(pool.responses[0].answers_json.original.answers[q91.id], q91.options[0]);
  assert.equal(pool.responses[0].answers_json.answers[q91.id], q91.options[2]);
  assert.equal(pool.responses[0].answers_json.edit_history.length, 2);
  // Устаревшая страница: правка поверх чужой не проходит.
  const stale = await editPut(pool, ira, 1, { response_id: 10, answers: { [q91.id]: q91.options[1] }, reason: 'x', expected_count: 1 });
  assert.equal(stale.statusCode, 409);
});

test('response edit: only listed options, a reason is required, date/class/teacher/observer cannot change', async () => {
  const pool = editPool();
  const ira = editPerson('kostyukovich');
  const before = JSON.stringify(pool.responses);
  const cases = [
    [{ response_id: 10, answers: { [q91.id]: 'Свой вариант' }, reason: 'x' }, 400, /только вариант/],
    [{ response_id: 10, answers: { [q91.id]: q91.options[2] }, reason: '   ' }, 400, /причину/],
    [{ response_id: 10, answers: { [q91.id]: q91.options[2] } }, 400, /причину/],
    [{ response_id: 10, general: { visit_date: '2026-11-01' }, answers: {}, reason: 'x' }, 400, /Дату, класс, учителя, наблюдателя/],
    [{ response_id: 10, answers: { visit_date: '2026-11-01' }, reason: 'x' }, 400, /только вариант/],
    [{ response_id: 10, answers: { teacher_id: 'teacher_2', visitor_name: 'Другой' }, reason: 'x' }, 400, /только вариант/],
    [{ response_id: 10, answers: { [q91.id]: q91.options[0] }, reason: 'x' }, 400, /Нет изменений/],
    [{ response_id: 20, answers: { [q91.id]: q91.options[2] }, reason: 'x' }, 404, /Not found/],
  ];
  for (const [edit, status, msg] of cases) {
    const r = await editPut(pool, ira, 1, edit);
    assert.equal(r.statusCode, status, JSON.stringify(edit));
    assert.match(r.body, msg);
  }
  // Лишние поля в patch и смена черновика вместе с правкой тоже не проходят.
  assert.equal((await projects.handlePutLessonVisitProject(pool, null, false, ira, 1, putBody({ patch: { editResponse: { response_id: 10 }, newTeacherIds: [] } }))).statusCode, 400);
  assert.equal((await editPut(pool, ira, 3, { response_id: 10, answers: { [q91.id]: q91.options[2] }, reason: 'x' })).statusCode, 404, 'личные проекты не правятся');
  assert.equal(JSON.stringify(pool.responses), before, 'ничего не записано');
});

test('response edit: nobody else may edit, including full-access admins and the API key', async () => {
  const pool = editPool();
  const before = JSON.stringify(pool.responses);
  const edit = { response_id: 10, answers: { [q91.id]: q91.options[2] }, reason: 'x' };
  const others = [
    { id: 2, email: 'admin@example.org', role: 'admin', permissions: ['*'] },
    { id: 3, email: 'a@example.org', permissions: ['pulse.analytics.all', 'pulse.director.checklist'] },
    { id: 501, email: 'teacher@example.org', role: 'teacher', permissions: [] },
    editPerson('khoroshilov'),
    editPerson('novozhilov'),
    editPerson('maisuradze'),
  ];
  for (const who of others) {
    const r = await editPut(pool, who, 1, edit);
    assert.equal(r.statusCode, 403, who.email);
    assert.match(JSON.parse(r.body).message, /может только ответственный/);
    assert.equal((await editPut(pool, who, 2, { response_id: 20, answers: { ph_org: 'none' }, reason: 'x' })).statusCode, 403);
  }
  assert.equal((await editPut(pool, null, 1, edit, true)).statusCode, 403, 'ключ API');
  assert.equal((await editPut(pool, null, 1, edit)).statusCode, 403, 'без сессии');
  assert.equal(JSON.stringify(pool.responses), before);
  assert.deepEqual(responseEditLib.RESPONSE_EDITOR_PERSON_KEYS, ['kostyukovich']);
});

test('response edit: everyone sees the «изменено» mark, only the editor sees history and the original', async () => {
  const pool = editPool();
  const ira = editPerson('kostyukovich');
  await editPut(pool, ira, 1, { response_id: 10, answers: { [q122.id]: 'Новый текст' }, reason: 'Формулировка' });
  const admin = { id: 2, email: 'admin@example.org', role: 'admin', permissions: ['*'] };
  const listed = async (who) => JSON.parse((await projects.handleListLessonVisitResponses(pool, null, false, who, 1)).body);
  const forAdmin = await listed(admin);
  assert.equal(forAdmin.can_edit_responses, false);
  assert.equal(forAdmin.responses[0].answers[q122.id], 'Новый текст');
  assert.equal(forAdmin.responses[0].edit.count, 1);
  assert.match(forAdmin.responses[0].edit.edited_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(forAdmin.responses[0].edit_history, undefined);
  assert.equal(forAdmin.responses[0].original, undefined);
  assert.doesNotMatch(JSON.stringify(forAdmin), /Исходный вывод/);
  const forIra = await listed(ira);
  assert.equal(forIra.can_edit_responses, true);
  assert.equal(forIra.responses[0].original.answers[q122.id], 'Исходный вывод с опечаткой');
  assert.equal(forIra.responses[0].edit_history[0].reason, 'Формулировка');
  assert.equal(forIra.responses[0].edit_history[0].by, undefined, 'кто правил: в базе, на экран не отдаём');
});

test('response edit: phenomenon checklist takes only its own options and mastery 1-10', async () => {
  const pool = editPool();
  const ira = editPerson('kostyukovich');
  const put = (answers, extra = {}) => editPut(pool, ira, 2, { response_id: 20, answers, reason: 'Проверка', ...extra });
  assert.equal((await put({ ph_org: 'bogus' })).statusCode, 400);
  assert.equal((await put({ ph_mastery_1: '11' })).statusCode, 400);
  assert.equal((await put({ ph_mastery_2: '0' })).statusCode, 400);
  assert.equal((await put({ [q91.id]: q91.options[1] })).statusCode, 400, 'пункты основного чек-листа не подходят');
  const ok = await put({ ph_org: 'partly', ph_overall: 'average', ph_mastery_1: '6', ph_comments: 'Общие выводы после правки' });
  assert.equal(ok.statusCode, 200, ok.body);
  const aj = pool.responses[1].answers_json;
  assert.equal(aj.answers.ph_org, 'partly');
  assert.equal(aj.answers.ph_mastery_1, '6');
  assert.equal(aj.answers.ph_comments, 'Общие выводы после правки');
  assert.equal(aj.original.answers.ph_org, 'full');
  assert.equal(aj.general.teacher1_name, 'Педагог Первый');
  // Снимок основной аналитики феноменальная правка не трогает.
  assert.ok(pool.calls.every((sql) => !/lesson_visit_teacher_stats|lesson_visit_dashboard/.test(sql)));
});

test('response edit: old checklists may take the wording of the rules before 09.11', () => {
  const old = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../frontend/src/lib/lessonVisitChecklist/pulseV6Rubric.json'), 'utf8'));
  const old91 = old.criteria.find((c) => c.code === '9.1');
  const label = old91.options[2].label;
  assert.ok(!q91.options.includes(label), 'формулировки до 09.11 нет в форме 4.1');
  const r = responseEditLib.applyResponseEdit(
    { general: { visit_date: '2026-10-20' }, answers: { [q91.id]: [old91.options[0].label] } },
    { answers: { [q91.id]: [label] }, reason: 'Старый чек-лист' },
    { checklist: editChecklist, editorKey: 'k', now: new Date('2026-11-26T10:00:00Z') },
  );
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(r.answersJson.answers[q91.id], [label]);
  assert.equal(r.answersJson.edit.edited_at, '2026-11-26T10:00:00.000Z');
});
