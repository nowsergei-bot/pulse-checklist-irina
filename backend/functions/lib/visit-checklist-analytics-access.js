'use strict';

const { matchesAllowlistedIdentity, normalizeAllowlistEmail } = require('./identity-allowlist');

/** Хорошилов, Майсурадзе, Новожилов, Зенькович, Костюкович — аналитика чек-листа. */
const VISIT_CHECKLIST_ANALYTICS_PEOPLE = [
  {
    key: 'khoroshilov',
    emails: ['khoroshilov@primakov.school', 'horoshilov@primakov.school'],
    display_name: 'Хорошилов Алексей Александрович',
    full_names: [
      'хорошилов алексей александрович',
      'алексей александрович хорошилов',
      'хорошилов алексей',
      'алексей хорошилов',
    ],
  },
  {
    key: 'maisuradze',
    emails: ['maysuradze@primakov.school', 'maisuradze@primakov.school'],
    display_name: 'Майсурадзе Майя Отариевна',
    full_names: [
      'майсурадзе майя отариевна',
      'майя отариевна майсурадзе',
      'майсурадзе майя',
      'майя майсурадзе',
    ],
  },
  {
    key: 'novozhilov',
    emails: ['sergey.novogilov@primakov.school', 'novozhilov@primakov.school'],
    display_name: 'Новожилов Сергей Валерьевич',
    full_names: [
      'новожилов сергей валерьевич',
      'сергей валерьевич новожилов',
      'новожилов сергей',
      'сергей новожилов',
    ],
  },
  {
    key: 'primakova',
    emails: ['marianna.primakova@primakov.school', 'primakova@primakov.school'],
    display_name: 'Примакова Марианна Николаевна',
    full_names: [
      'примакова марианна николаевна',
      'марианна николаевна примакова',
      'примакова марианна',
      'марианна примакова',
    ],
  },
  {
    key: 'zenkovich',
    emails: ['zenkovich@primakov.school', 'n.zenkovich@primakov.school'],
    display_name: 'Зенькович Наталья Владимировна',
    full_names: [
      'зенькович наталья владимировна',
      'наталья владимировна зенькович',
      'зенькович наталья',
      'наталья зенькович',
    ],
  },
  {
    key: 'basovsky',
    emails: ['basovsky@primakov.school', 'basovskiy@primakov.school'],
    display_name: 'Басовский Виталий Валерьевич',
    full_names: [
      'басовский виталий валерьевич',
      'виталий валерьевич басовский',
      'басовский виталий',
      'виталий басовский',
    ],
  },
  {
    key: 'kostyukovich',
    emails: ['kostyukovich@primakov.school', 'kostukovich@primakov.school'],
    display_name: 'Костюкович Ирина Сергеевна',
    full_names: [
      'костюкович ирина сергеевна',
      'ирина сергеевна костюкович',
      'костюкович ирина',
      'ирина костюкович',
      'костюкович и.с.',
      'костюкович и. с.',
    ],
  },
];

function findVisitChecklistAnalyticsPerson(user, extraName) {
  if (!user && !extraName) return null;
  for (const person of VISIT_CHECKLIST_ANALYTICS_PEOPLE) {
    if (matchesAllowlistedIdentity(user, extraName, person)) return person;
  }
  return null;
}

function canViewSharedVisitChecklistAnalytics(user, extraName) {
  return Boolean(user?.permissions?.includes('*')||user?.permissions?.includes('pulse.analytics.all')||user?.permissions?.includes('pulse.director.checklist')||findVisitChecklistAnalyticsPerson(user, extraName));
}

function visitChecklistAnalyticsActor(user, sessionUser) {
  return sessionUser || user || null;
}

/**
 * Кому открыт экран «Сводка для директора» и сохранение списка новых учителей.
 * personKeys: ключи записей из VISIT_CHECKLIST_ANALYTICS_PEOPLE (берутся только их почты, ФИО не используется).
 * emails: отдельные служебные адреса (новых адресов не добавляем).
 * userIds: числовые номера учётных записей Пульса (внутренний номер, не личные данные).
 * Кроме списков экран открыт администраторам с правом «*» (полный доступ). Право pulse.director.checklist и право аналитики экран не открывают.
 * Если все списки пусты и права «*» нет, экран закрыт.
 * Сейчас: директор (maisuradze) и, временно на время настройки, Костюкович И.С. (kostyukovich); потом её ключ убирается.
 */
const DIRECTOR_SUMMARY_ACCESS = { personKeys: ['maisuradze', 'kostyukovich'], emails: [], userIds: [52, 97, 30] };

function directorSummaryEmails(access) {
  const fromPeople = VISIT_CHECKLIST_ANALYTICS_PEOPLE
    .filter((p) => access.personKeys.includes(p.key))
    .flatMap((p) => p.emails);
  return [...fromPeople, ...access.emails].map(normalizeAllowlistEmail).filter(Boolean);
}

/** Только по номеру учётной записи, почте или праву «*» из серверной сессии; без сессии, по ФИО или по правам аналитики доступа нет. */
function canUseDirectorSummary(sessionUser, access = DIRECTOR_SUMMARY_ACCESS) {
  if (Array.isArray(sessionUser?.permissions) && sessionUser.permissions.includes('*')) return true;
  const id = sessionUser?.id;
  if (id != null && Number.isFinite(Number(id)) && (access.userIds || []).map(Number).includes(Number(id))) return true;
  const email = normalizeAllowlistEmail(sessionUser?.email);
  return Boolean(email) && directorSummaryEmails(access).includes(email);
}

/**
 * Раздел «Динамика» в аналитике посещений и лист «Динамика» в выгрузке (ТЗ 09.12.2026).
 * Видят только записи с этими ключами из VISIT_CHECKLIST_ANALYTICS_PEOPLE (совпадение по почте или ФИО серверной сессии),
 * как кнопку «Редактировать». Полный доступ администратора («*»), права аналитики и ключ API раздел не открывают.
 * Список меняется только здесь (решение Иры 09.12.2026: ключи в коде, как у кнопки «Редактировать»).
 */
const VISIT_DYNAMICS_PERSON_KEYS = ['kostyukovich', 'khoroshilov', 'novozhilov'];

/** Ключ записи того, кому открыт раздел «Динамика»; null, если раздел закрыт. */
function visitDynamicsViewerKey(sessionUser, keys = VISIT_DYNAMICS_PERSON_KEYS) {
  if (!sessionUser) return null;
  const person = findVisitChecklistAnalyticsPerson(sessionUser);
  return person && keys.includes(person.key) ? person.key : null;
}

/** Ключ API (viaAdminKey) раздел не открывает. */
function canViewVisitDynamics(sessionUser, viaAdminKey, keys = VISIT_DYNAMICS_PERSON_KEYS) {
  return !viaAdminKey && Boolean(visitDynamicsViewerKey(sessionUser, keys));
}

/**
 * PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026): только администрации, в отчётах баллы и ФИО наблюдателей.
 * Полный доступ (все кафедры): группа аналитики (VISIT_CHECKLIST_ANALYTICS_PEOPLE), заместители директора
 * (CABINET_ADMINISTRATION_DEPUTIES), право «*», pulse.analytics.all, pulse.director.checklist.
 * Руководитель кафедры: только кафедры из действующих назначений (pulse_v3.leaders и pulse_visit_report_grants);
 * назначение без кафедры даёт все кафедры. Учителю и ключу API отчёты не открываются.
 * grants: результат effectiveGrants(...) из visit-checklist-department-access ([{ department_id, lesson_id }]).
 * Ответ: { allowed, departments } где departments = null (все кафедры) или список id кафедр справочника.
 */
function visitReportPdfAccess(sessionUser, viaAdminKey, grants = []) {
  const closed = { allowed: false, departments: [] };
  if (viaAdminKey || !sessionUser) return closed;
  const permissions = Array.isArray(sessionUser.permissions) ? sessionUser.permissions : [];
  const { isCabinetAdministrationDeputy } = require('./cabinet-administration-deputies');
  if (
    permissions.includes('*') ||
    permissions.includes('pulse.analytics.all') ||
    permissions.includes('pulse.director.checklist') ||
    findVisitChecklistAnalyticsPerson(sessionUser) ||
    isCabinetAdministrationDeputy(sessionUser)
  ) {
    return { allowed: true, departments: null };
  }
  const departmentGrants = (Array.isArray(grants) ? grants : []).filter((g) => g && g.lesson_id == null);
  if (departmentGrants.some((g) => g.department_id == null)) return { allowed: true, departments: null };
  const departments = [...new Set(departmentGrants.map((g) => String(g.department_id)))];
  return departments.length ? { allowed: true, departments } : closed;
}

/**
 * «Отчёты по урокам кафедры» и кнопка «Отправить учителю» (ТЗ 15.12.2026).
 * Все кафедры, отправка и формат отчёта для учителя: только ключи VISIT_DYNAMICS_PERSON_KEYS (как «Динамика»).
 * Руководитель кафедры: только кафедры из действующих назначений (pulse_v3.leaders, activeLeaderGrants), отправка своей кафедре.
 * Заместители директора, группа аналитики, право «*» и ключ API раздел не открывают и отправить не могут
 * (полный отчёт в аналитике они видят как раньше).
 * leaderGrants: activeLeaderGrants(config, actor.id, 'send') из visit-checklist-department-access.
 * Ответ: { allowed, all, departments, canSend, canSetFormat, viewerKey }.
 */
function lessonReportsAccess(sessionUser, viaAdminKey, leaderGrants = []) {
  const closed = { allowed: false, all: false, departments: [], canSend: false, canSetFormat: false, viewerKey: null };
  if (viaAdminKey || !sessionUser) return closed;
  const key = visitDynamicsViewerKey(sessionUser);
  if (key) return { allowed: true, all: true, departments: [], canSend: true, canSetFormat: true, viewerKey: key };
  const departments = [
    ...new Set(
      (Array.isArray(leaderGrants) ? leaderGrants : [])
        .filter((g) => g && g.lesson_id == null && g.department_id)
        .map((g) => String(g.department_id)),
    ),
  ];
  return departments.length
    ? { allowed: true, all: false, departments, canSend: true, canSetFormat: false, viewerKey: null }
    : closed;
}

/** Может ли этот доступ работать с уроком кафедры departmentId (null = кафедра не определена). */
function lessonReportsAllowDepartment(access, departmentId) {
  if (!access || !access.allowed) return false;
  if (access.all) return true;
  return departmentId != null && access.departments.includes(String(departmentId));
}

/** «Сводка по педагогу · PDF»: только ключи VISIT_DYNAMICS_PERSON_KEYS (ТЗ 15.12.2026), как «Динамика». */
function canDownloadTeacherSummary(sessionUser, viaAdminKey) {
  return canViewVisitDynamics(sessionUser, viaAdminKey);
}

module.exports = {
  lessonReportsAccess,
  lessonReportsAllowDepartment,
  canDownloadTeacherSummary,
  visitReportPdfAccess,
  VISIT_DYNAMICS_PERSON_KEYS,
  visitDynamicsViewerKey,
  canViewVisitDynamics,
  DIRECTOR_SUMMARY_ACCESS,
  canUseDirectorSummary,
  VISIT_CHECKLIST_ANALYTICS_PEOPLE,
  findVisitChecklistAnalyticsPerson,
  canViewSharedVisitChecklistAnalytics,
  visitChecklistAnalyticsActor,
};
