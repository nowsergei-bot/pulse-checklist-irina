'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canViewSharedVisitChecklistAnalytics,
  findVisitChecklistAnalyticsPerson,
} = require('./visit-checklist-analytics-access');

test('grants Хорошилов, Майсурадзе, Новожилов, Зенькович, Костюкович by email or listed FIO', () => {
  assert.equal(
    findVisitChecklistAnalyticsPerson({ email: 'khoroshilov@primakov.school' })?.key,
    'khoroshilov',
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ display_name: 'Алексей Александрович Хорошилов' }),
    true,
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ display_name: 'Майсурадзе Майя Отариевна' }),
    true,
  );
  assert.equal(canViewSharedVisitChecklistAnalytics({ email: 'maisuradze@primakov.school' }), true);
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ display_name: 'Новожилов Сергей Валерьевич' }),
    true,
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ email: 'sergey.novogilov@primakov.school' }),
    true,
  );
  assert.equal(
    findVisitChecklistAnalyticsPerson({ display_name: 'Зенькович Наталья Владимировна' })?.key,
    'zenkovich',
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ email: 'zenkovich@primakov.school' }),
    true,
  );
  assert.equal(
    findVisitChecklistAnalyticsPerson({ display_name: 'Костюкович Ирина Сергеевна' })?.key,
    'kostyukovich',
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ email: 'kostyukovich@primakov.school' }),
    true,
  );
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Костюкович И.С.' }), true);
  assert.equal(
    findVisitChecklistAnalyticsPerson({ full_name: 'Басовский Виталий Валерьевич' })?.key,
    'basovsky',
  );
  assert.equal(canViewSharedVisitChecklistAnalytics({ email: 'basovsky@primakov.school' }), true);
});

test('does not grant by surname alone or to other staff', () => {
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Хорошилов' }), false);
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Хорошилов Иван' }), false);
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Майсурадзе' }), false);
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Новожилов' }), false);
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Зенькович' }), false);
  assert.equal(canViewSharedVisitChecklistAnalytics({ display_name: 'Костюкович' }), false);
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ display_name: 'Новожилов Иван Петрович' }),
    false,
  );
  assert.equal(
    canViewSharedVisitChecklistAnalytics({ display_name: 'Волкова Наталья Анатольевна' }),
    false,
  );
  assert.equal(canViewSharedVisitChecklistAnalytics({ role: 'admin' }), false);
});

test('«Динамика»: только три ключа из списка, без «*», прав аналитики и ключа API', () => {
  const access = require('./visit-checklist-analytics-access');
  const byKey = (key) => access.VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === key);
  const session = (key) => ({ id: 1000, email: byKey(key).emails[0], permissions: [] });
  const env = access.VISIT_DYNAMICS_PERSON_KEYS;
  assert.equal(access.VISIT_DYNAMICS_PERSON_KEYS.length, 3);
  for (const key of access.VISIT_DYNAMICS_PERSON_KEYS) {
    assert.ok(byKey(key), key);
    assert.equal(access.canViewVisitDynamics(session(key), false, env), true, key);
    // Ключ API не открывает раздел даже вместе с сессией из списка.
    assert.equal(access.canViewVisitDynamics(session(key), true, env), false, key);
  }
  for (const person of access.VISIT_CHECKLIST_ANALYTICS_PEOPLE.filter((p) => !access.VISIT_DYNAMICS_PERSON_KEYS.includes(p.key)))
    assert.equal(access.canViewVisitDynamics(session(person.key), false, env), false, person.key);
  // Руководитель кафедры, замдиректора, учитель, полный доступ администратора и права аналитики.
  for (const permissions of [['pulse.department.head'], ['pulse.director.checklist'], ['pulse.analytics.all'], ['*'], []])
    assert.equal(access.canViewVisitDynamics({ id: 2000, email: 'teacher@example.org', permissions }, false, env), false);
  assert.equal(access.canViewVisitDynamics(null, true, env), false);
  assert.equal(access.canViewVisitDynamics(null, false, env), false);
});

test('«Динамика»: список ключей меняется в одном месте', () => {
  const access = require('./visit-checklist-analytics-access');
  const [first, second] = access.VISIT_DYNAMICS_PERSON_KEYS;
  const session = (key) => ({ email: access.VISIT_CHECKLIST_ANALYTICS_PEOPLE.find((p) => p.key === key).emails[0] });
  assert.equal(access.canViewVisitDynamics(session(first), false, [first]), true);
  assert.equal(access.canViewVisitDynamics(session(second), false, [first]), false);
  assert.equal(access.canViewVisitDynamics(session(first), false, []), false);
});

test('PDF «Отчёт по уроку» и «Сводка по педагогу»: администрация все кафедры, руководитель своя, учитель и ключ API нет', () => {
  const { visitReportPdfAccess } = require('./visit-checklist-analytics-access');
  const closed = { allowed: false, departments: [] };
  // Учитель: нет прав, нет назначений, нет в списках.
  assert.deepEqual(visitReportPdfAccess({ id: 501, email: 'teacher@example.test', permissions: [] }, false, []), closed);
  // Без сессии и по ключу API отчёты закрыты.
  assert.deepEqual(visitReportPdfAccess(null, false, []), closed);
  assert.deepEqual(visitReportPdfAccess({ id: 1, permissions: ['*'] }, true, []), closed);
  // Группа аналитики, «*», право аналитики: все кафедры.
  // Группа аналитики по своему списку: проверяем через сам список, без почт и ФИО в тесте.
  const { VISIT_CHECKLIST_ANALYTICS_PEOPLE } = require('./visit-checklist-analytics-access');
  assert.deepEqual(visitReportPdfAccess({ id: 2, email: VISIT_CHECKLIST_ANALYTICS_PEOPLE[0].emails[0] }, false), {
    allowed: true,
    departments: null,
  });
  assert.deepEqual(visitReportPdfAccess({ id: 5, permissions: ['pulse.director.checklist'] }, false), { allowed: true, departments: null });
  assert.deepEqual(visitReportPdfAccess({ id: 3, permissions: ['*'] }, false), { allowed: true, departments: null });
  assert.deepEqual(visitReportPdfAccess({ id: 4, permissions: ['pulse.analytics.all'] }, false), { allowed: true, departments: null });
  // Руководитель кафедры: только кафедры из действующих назначений; назначение на урок кафедру не открывает.
  assert.deepEqual(
    visitReportPdfAccess({ id: 6, permissions: [] }, false, [
      { department_id: 'dept_2', lesson_id: null },
      { department_id: 'dept_2', lesson_id: null },
      { department_id: 'dept_5', lesson_id: 'L1' },
    ]),
    { allowed: true, departments: ['dept_2'] },
  );
  // Назначение без кафедры: все кафедры.
  assert.deepEqual(visitReportPdfAccess({ id: 7, permissions: [] }, false, [{ department_id: null, lesson_id: null }]), {
    allowed: true,
    departments: null,
  });
});

test('GET проекта отдаёт reportPdf, решение принимает сервер по сессии', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lesson-visit-projects.js'), 'utf8');
  assert.match(src, /\.\.\.\(await reportPdfAccessFor\(pool, user, viaAdminKey, sessionUser, pid, row\.state_json\)\)/);
  // «Сводка по педагогу · PDF» отдельным признаком: только трое из списка «Динамики».
  assert.match(src, /teacherSummary: canDownloadTeacherSummary\(visitChecklistAnalyticsActor\(user, sessionUser\), viaAdminKey\)/);
  assert.match(src, /effectiveGrants\(pool, actor\.id, 'export', pid/);
  // Пока только список «Динамики» (тот же список, та же проверка).
  assert.match(src, /if \(!canViewVisitDynamics\(actor, viaAdminKey\)\) return \{ allowed: false, departments: \[\] \};/);
});
