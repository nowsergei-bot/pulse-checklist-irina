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

/**
 * Только просмотр «Динамики» (ТЗ 1, 23.12.2026): ключ из кода или действующая запись экрана «Доступ к разделам».
 * Остальные места, которые открывает canViewVisitDynamics, на записи экрана не смотрят.
 * screenEntries: activeSectionEntries(state, user.id, 'dynamics').
 */
function canViewDynamicsSection(sessionUser, viaAdminKey, screenEntries = []) {
  if (viaAdminKey || !sessionUser) return false;
  if (visitDynamicsViewerKey(sessionUser)) return true;
  return (Array.isArray(screenEntries) ? screenEntries : []).some((e) => e && e.section === 'dynamics' && e.right === 'view');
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
 * «Доступ к разделам» (ТЗ 1, 23.12.2026): кому виден раздел, решается в самом Пульсе.
 * Экран меняет только Костюкович И.С.; Хорошилов и Новожилов видят экран и журнал без изменений.
 * Остальным, ключу API и праву «*» экран закрыт (404). Управляющий список остаётся здесь, в коде.
 */
const SECTION_ACCESS_MANAGER_KEYS = ['kostyukovich'];
const SECTION_ACCESS_VIEWER_KEYS = ['khoroshilov', 'novozhilov'];

/**
 * Разделы экрана одной таблицей: следующий раздел добавляется одной записью.
 * configurable: выдаётся с экрана в этом выпуске; остальные пока только показываются («как сейчас»).
 * departments: при выдаче выбираются кафедры формы (dept_0 …) или «все кафедры».
 * link: раздел с собственной настройкой доступа; экран показывает только ссылку.
 */
const SECTION_ACCESS_SECTIONS = Object.freeze([
  // Чек-листы: режим «всем» или «только выбранным» (fill). Самоанализ входит в очный чек-лист.
  { id: 'onsite', title: 'Чек-лист очного урока', configurable: true, rights: [{ id: 'fill', title: 'заполнять' }], modes: true, now: 'всем', path: '/cabinet/feedback/form' },
  { id: 'online', title: 'Чек-лист онлайн-урока', configurable: true, rights: [{ id: 'fill', title: 'заполнять' }], modes: true, now: 'всем', path: '/cabinet/feedback/form?format=online' },
  {
    id: 'tutor', title: 'Чек-лист тьютора', configurable: true, modes: true, path: '/cabinet/feedback/form?form=tutor',
    rights: [{ id: 'fill', title: 'заполнять' }, { id: 'view_sheets', title: 'видеть листы тьюторов' }],
    now: 'форма всем, листы видит группа аналитики',
  },
  {
    // «Сценарные планы» и «аналитика и отчёты» подключает ТЗ 2; сейчас запись экрана действует на чек-лист.
    id: 'phenomenon', title: 'Феноменальные уроки', configurable: true, modes: true, path: '/cabinet/feedback/form?form=phenomenon',
    rights: [{ id: 'checklist', title: 'чек-лист' }],
    now: 'форма всем, аналитика троим',
  },
  {
    id: 'department_reports', title: 'Отчёты по урокам кафедры', configurable: true, departments: true, path: '/cabinet/feedback/me?section=department',
    rights: [{ id: 'send', title: 'просмотр, Excel и отправка учителю' }, { id: 'view', title: 'просмотр и Excel' }],
    now: 'трое и назначенные руководители',
  },
  {
    // Запись экрана: только просмотр (проекты, ответы, подразделения). Действия за canViewSharedVisitChecklistAnalytics
    // (карточки учителей, ИИ, пересборка, шаблоны PDF, листы тьюторов) остаются за списком в коде и правами кабинета.
    id: 'analytics', title: 'Аналитика посещений', configurable: true, rights: [{ id: 'view', title: 'просмотр и Excel (все кафедры)' }], allDepartmentsWarning: true,
    now: 'список в коде и права кабинета', path: '/analytics/lesson-visit/dashboard',
  },
  // Запись экрана открывает только просмотр «Динамики»; PDF, «Сводку по педагогу», отчёты кафедр, отправку,
  // формат и правку чек-листов по-прежнему решают ключи в коде (canViewVisitDynamics и свои списки).
  { id: 'dynamics', title: 'Динамика', configurable: true, rights: [{ id: 'view', title: 'просмотр' }], now: 'трое', path: '/analytics/lesson-visit/dashboard?reportView=dynamics' },
  // Запись экрана: только просмотр сводки; список новых учителей меняют по-прежнему те, кто в DIRECTOR_SUMMARY_ACCESS.
  { id: 'director', title: 'Сводка для директора', configurable: true, rights: [{ id: 'view', title: 'просмотр' }], allDepartmentsWarning: true, now: 'список в коде', path: '/cabinet/visit-checklist' },
  { id: 'schedule', title: 'График посещения', link: '/cabinet/feedback/schedule', now: 'редакторов назначают владельцы графика' },
  { id: 'monitoring', title: 'Мониторинг по английскому', link: '/cabinet/monitoring/roles', now: 'экран «Роли»' },
]);
const SECTION_ACCESS_BY_ID = new Map(SECTION_ACCESS_SECTIONS.map((s) => [s.id, s]));

/** 'manager' | 'viewer' | null: только по серверной сессии; ключ API и «*» экран не открывают. */
function sectionAccessRole(sessionUser, viaAdminKey) {
  if (viaAdminKey || !sessionUser) return null;
  const person = findVisitChecklistAnalyticsPerson(sessionUser);
  if (!person) return null;
  if (SECTION_ACCESS_MANAGER_KEYS.includes(person.key)) return 'manager';
  if (SECTION_ACCESS_VIEWER_KEYS.includes(person.key)) return 'viewer';
  return null;
}

const isoDay = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const isoTime = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const moscowToday = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/**
 * state_json.sectionAccess основного проекта. Нечитаемое или отсутствующее хранение = пустое: всё работает как раньше.
 * entries: { id, section, right, userId, departments: null | [id кафедры формы], from, until, addedBy, addedAt, revokedBy, revokedAt }.
 */
function normalizeSectionAccess(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const modes = {};
  for (const s of SECTION_ACCESS_SECTIONS) {
    if (s.modes) modes[s.id] = src.modes && src.modes[s.id] === 'selected' ? 'selected' : 'all';
  }
  const entries = (Array.isArray(src.entries) ? src.entries : [])
    .filter((e) => e && typeof e.id === 'string' && SECTION_ACCESS_BY_ID.has(e.section) && Number.isFinite(Number(e.userId)))
    .map((e) => ({
      id: e.id,
      section: e.section,
      right: typeof e.right === 'string' ? e.right : '',
      userId: Number(e.userId),
      departments: e.departments === null ? null : Array.isArray(e.departments) ? e.departments.map(String).filter(Boolean) : [],
      from: isoTime(e.from),
      until: isoDay(e.until),
      addedBy: e.addedBy == null ? null : Number(e.addedBy),
      addedAt: isoTime(e.addedAt),
      revokedBy: e.revokedBy == null ? null : Number(e.revokedBy),
      revokedAt: isoTime(e.revokedAt),
    }));
  const log = (Array.isArray(src.log) ? src.log : [])
    .filter((l) => l && isoTime(l.at) && typeof l.action === 'string')
    .map((l) => ({
      at: l.at,
      by: l.by == null ? null : Number(l.by),
      action: l.action,
      entryId: typeof l.entryId === 'string' ? l.entryId : null,
      ...(SECTION_ACCESS_BY_ID.has(l.section) ? { section: l.section } : {}),
    }));
  const seen = {};
  if (src.seen && typeof src.seen === 'object') {
    for (const [uid, bySection] of Object.entries(src.seen)) {
      if (!bySection || typeof bySection !== 'object') continue;
      for (const [section, at] of Object.entries(bySection)) {
        if (SECTION_ACCESS_BY_ID.has(section) && isoTime(at)) (seen[uid] = seen[uid] || {})[section] = at;
      }
    }
  }
  return { modes, entries, log, seen };
}

/** Состояние записи: active | revoked | expired | pending (срок ещё не начался). Срок «до» включительно, по Москве. */
function sectionEntryState(entry, now = new Date()) {
  if (!entry) return 'revoked';
  if (entry.revokedAt) return 'revoked';
  if (entry.from && Date.parse(entry.from) > now.getTime()) return 'pending';
  if (entry.until && entry.until < moscowToday(now)) return 'expired';
  return 'active';
}

/** Действующие записи сотрудника на раздел (снятые и просроченные не действуют со следующего запроса). */
function activeSectionEntries(state, userId, sectionId, now = new Date()) {
  if (userId == null || !state) return [];
  return state.entries.filter(
    (e) => e.section === sectionId && Number(e.userId) === Number(userId) && sectionEntryState(e, now) === 'active',
  );
}

/**
 * «Отчёты по урокам кафедры» и кнопка «Отправить учителю» (ТЗ 15.12.2026, ТЗ 1 от 23.12.2026).
 * Все кафедры, отправка и формат отчёта для учителя: ключи VISIT_DYNAMICS_PERSON_KEYS (как «Динамика»); их не отключить.
 * Руководитель кафедры: кафедры из действующих назначений (pulse_v3.leaders, pulse_visit_report_grants), отправка своей кафедре.
 * Экран «Доступ к разделам» добавляет к ним записи (screenEntries): кафедры или «все кафедры», право send или view.
 * Формат отчёта меняют только трое. Заместители, группа аналитики, право «*» и ключ API раздел не открывают.
 * leaderGrants: [{ department_id, lesson_id }] с кафедрами формы. screenEntries: действующие записи экрана.
 * Ответ: { allowed, all, departments, canSend, sendAll, sendDepartments, canSetFormat, viewerKey }.
 */
function lessonReportsAccess(sessionUser, viaAdminKey, leaderGrants = [], screenEntries = []) {
  const closed = { allowed: false, all: false, departments: [], canSend: false, sendAll: false, sendDepartments: [], canSetFormat: false, viewerKey: null };
  if (viaAdminKey || !sessionUser) return closed;
  const key = visitDynamicsViewerKey(sessionUser);
  if (key) return { allowed: true, all: true, departments: [], canSend: true, sendAll: true, sendDepartments: [], canSetFormat: true, viewerKey: key };
  const fromLeaders = (Array.isArray(leaderGrants) ? leaderGrants : [])
    .filter((g) => g && g.lesson_id == null && g.department_id)
    .map((g) => String(g.department_id));
  const entries = (Array.isArray(screenEntries) ? screenEntries : []).filter((e) => e && (e.departments === null || (Array.isArray(e.departments) && e.departments.length)));
  const all = entries.some((e) => e.departments === null);
  const sendAll = entries.some((e) => e.departments === null && e.right === 'send');
  const fromEntries = entries.filter((e) => Array.isArray(e.departments)).flatMap((e) => e.departments.map(String));
  const departments = all ? [] : [...new Set([...fromLeaders, ...fromEntries])];
  const sendDepartments = sendAll
    ? []
    : [...new Set([...fromLeaders, ...entries.filter((e) => e.right === 'send' && Array.isArray(e.departments)).flatMap((e) => e.departments.map(String))])];
  if (!all && !departments.length) return closed;
  return {
    allowed: true,
    all,
    departments,
    canSend: sendAll || sendDepartments.length > 0,
    sendAll,
    sendDepartments,
    canSetFormat: false,
    viewerKey: null,
  };
}

/** Может ли этот доступ работать с уроком кафедры departmentId (null = кафедра не определена). */
function lessonReportsAllowDepartment(access, departmentId) {
  if (!access || !access.allowed) return false;
  if (access.all) return true;
  return departmentId != null && access.departments.includes(String(departmentId));
}

/** Может ли этот доступ отправить учителю отчёт по уроку кафедры departmentId. */
function lessonReportsCanSendDepartment(access, departmentId) {
  if (!access || !access.canSend || !lessonReportsAllowDepartment(access, departmentId)) return false;
  if (access.sendAll) return true;
  return departmentId != null && (access.sendDepartments || []).includes(String(departmentId));
}

/** «Сводка по педагогу · PDF»: только ключи VISIT_DYNAMICS_PERSON_KEYS (ТЗ 15.12.2026), как «Динамика». */
function canDownloadTeacherSummary(sessionUser, viaAdminKey) {
  return canViewVisitDynamics(sessionUser, viaAdminKey);
}

module.exports = {
  SECTION_ACCESS_MANAGER_KEYS,
  SECTION_ACCESS_VIEWER_KEYS,
  SECTION_ACCESS_SECTIONS,
  sectionAccessRole,
  normalizeSectionAccess,
  sectionEntryState,
  activeSectionEntries,
  moscowToday,
  lessonReportsAccess,
  lessonReportsAllowDepartment,
  lessonReportsCanSendDepartment,
  canDownloadTeacherSummary,
  visitReportPdfAccess,
  VISIT_DYNAMICS_PERSON_KEYS,
  visitDynamicsViewerKey,
  canViewVisitDynamics,
  canViewDynamicsSection,
  DIRECTOR_SUMMARY_ACCESS,
  canUseDirectorSummary,
  VISIT_CHECKLIST_ANALYTICS_PEOPLE,
  findVisitChecklistAnalyticsPerson,
  canViewSharedVisitChecklistAnalytics,
  visitChecklistAnalyticsActor,
};
