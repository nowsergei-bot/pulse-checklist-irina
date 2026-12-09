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
