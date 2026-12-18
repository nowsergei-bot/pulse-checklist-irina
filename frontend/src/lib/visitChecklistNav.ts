/**
 * Cabinet menu «Чек-лист посещения урока» and its nested routes.
 * Schedule and analytics live in this branch, not as top-level items.
 */

import {
  VISIT_CHECKLIST_FORM_PATH,
  isVisitChecklistCabinetFormPath,
  isOnlineChecklistFormatQuery,
  ONLINE_VISIT_FORMAT_QUERY_VALUE,
  VISIT_FORMAT_QUERY,
  phenomenonMenuVisible,
  TUTOR_MENU_VISIBLE,
} from './lessonVisitChecklist/publicForm.ts';
import { LESSON_VISIT_SCHEDULE_LEGACY_PATH, LESSON_VISIT_SCHEDULE_PATH } from './lessonVisitScheduleAccess.ts';
import { isPulseSpreadsheetsPath } from './pulseSpreadsheetsAccess.ts';
import {
  VISIT_CHECKLIST_ANALYTICS_TITLE,
  VISIT_CHECKLIST_DIRECTOR_PATH,
  VISIT_CHECKLIST_DIRECTOR_TITLE,
  isVisitChecklistAnalyticsPath,
  isVisitChecklistDirectorPath,
} from './visitChecklistAnalyticsAccess.ts';

export const VISIT_CHECKLIST_HUB_PATH = '/cabinet/feedback';
export const VISIT_CHECKLIST_ME_PATH = '/cabinet/feedback/me';
export { VISIT_CHECKLIST_FORM_PATH };
export const VISIT_CHECKLIST_NAV_TITLE = 'Чек-лист посещения урока';

/** Чек-лист феноменального урока: та же страница кабинета с параметром ?form=phenomenon. */
export const PHENOMENON_CHECKLIST_PATH = `${VISIT_CHECKLIST_FORM_PATH}?form=phenomenon`;
export const PHENOMENON_CHECKLIST_NAV_TITLE = 'Чек-лист феноменального урока';

/** Чек-лист тьютора: онлайн-урок, та же страница кабинета с параметром ?form=tutor. */
export const TUTOR_CHECKLIST_PATH = `${VISIT_CHECKLIST_FORM_PATH}?form=tutor`;
export const TUTOR_CHECKLIST_NAV_TITLE = 'Чек-лист тьютора';

/** Чек-лист онлайн-урока: та же форма с уже выбранным онлайн-форматом (?format=online). */
export const ONLINE_CHECKLIST_PATH = `${VISIT_CHECKLIST_FORM_PATH}?${VISIT_FORMAT_QUERY}=${ONLINE_VISIT_FORMAT_QUERY_VALUE}`;
export const ONLINE_CHECKLIST_NAV_TITLE = 'Чек-лист онлайн-урока';
export const ONSITE_CHECKLIST_NAV_TITLE = 'Чек-лист очного урока';

/**
 * «Отчёты по урокам кафедры» (ТЗ 15.12.2026): своих адресов у кабинета нет, раздел открывается
 * на странице «Моя обратная связь» с ?section=department. Пункт меню видят те, кому сервер открыл раздел
 * (руководители кафедр и трое из списка); меню строится без запросов, поэтому доступ и число новых
 * уроков запоминаются в браузере (localStorage, между входами), когда страницы чек-листа получают ответ сервера.
 */
export const LESSON_REPORTS_SECTION_QUERY = 'department';
export const LESSON_REPORTS_SECTION_PATH = `${VISIT_CHECKLIST_ME_PATH}?section=${LESSON_REPORTS_SECTION_QUERY}`;
export const LESSON_REPORTS_NAV_TITLE = 'Отчёты по урокам кафедры';
const LESSON_REPORTS_MENU_KEY = 'pulse.lessonReportsMenu';

export type LessonReportsMenu = { allowed: boolean; newCount: number; checkedAt: number };
/** localStorage: пункт виден сразу при следующем входе, а не только после страницы чек-листа. */
function menuStore(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}
export function readLessonReportsMenu(): LessonReportsMenu {
  try {
    const raw = menuStore()?.getItem(LESSON_REPORTS_MENU_KEY) ?? null;
    const parsed = raw ? (JSON.parse(raw) as Partial<LessonReportsMenu>) : null;
    return {
      allowed: parsed?.allowed === true,
      newCount: Math.max(0, Number(parsed?.newCount) || 0),
      checkedAt: Number(parsed?.checkedAt) || 0,
    };
  } catch {
    return { allowed: false, newCount: 0, checkedAt: 0 };
  }
}
/** Запоминает ответ сервера (и отказ тоже, с временем проверки); newCount не передан: прежнее число новых сохраняется. */
export function cacheLessonReportsMenu(next: { allowed: boolean; newCount?: number }): void {
  try {
    const store = menuStore();
    if (!store) return;
    const newCount = next.allowed ? next.newCount ?? readLessonReportsMenu().newCount : 0;
    store.setItem(LESSON_REPORTS_MENU_KEY, JSON.stringify({ allowed: next.allowed, newCount, checkedAt: Date.now() }));
  } catch {
    /* хранилище недоступно: пункт появится после открытия раздела по ссылке */
  }
}
/** «Отчёты по урокам кафедры (3)»: в скобках число новых уроков. */
export function lessonReportsNavTitle(newCount: number): string {
  return newCount > 0 ? `${LESSON_REPORTS_NAV_TITLE} (${newCount})` : LESSON_REPORTS_NAV_TITLE;
}
export function isLessonReportsLocation(pathname: string, search?: string | null): boolean {
  if (normalizeCabinetPath(pathname) !== VISIT_CHECKLIST_ME_PATH) return false;
  return new URLSearchParams(currentSearch(search)).get('section') === LESSON_REPORTS_SECTION_QUERY;
}

function currentSearch(search?: string | null): string {
  if (typeof search === 'string') return search;
  try {
    return typeof window !== 'undefined' ? window.location.search || '' : '';
  } catch {
    return '';
  }
}

export function isPhenomenonChecklistLocation(pathname: string, search?: string | null): boolean {
  if (!isVisitChecklistCabinetFormPath(pathname)) return false;
  return new URLSearchParams(currentSearch(search)).get('form') === 'phenomenon';
}

export function isTutorChecklistLocation(pathname: string, search?: string | null): boolean {
  if (!isVisitChecklistCabinetFormPath(pathname)) return false;
  return new URLSearchParams(currentSearch(search)).get('form') === 'tutor';
}

export function isOnlineChecklistLocation(pathname: string, search?: string | null): boolean {
  if (!isVisitChecklistCabinetFormPath(pathname)) return false;
  const q = new URLSearchParams(currentSearch(search));
  if (q.get('form')) return false;
  return isOnlineChecklistFormatQuery(q.get(VISIT_FORMAT_QUERY));
}

export type VisitChecklistNavItem = {
  to: string;
  title: string;
};

const lessonReportsMenu = () => readLessonReportsMenu();

export function visitChecklistNavItems(opts?: {
  analyticsPath?: string | null;
  analyticsTitle?: string | null;
  directorPath?: string | null;
  directorTitle?: string | null;
}): VisitChecklistNavItem[] {
  const items: VisitChecklistNavItem[] = [
    { to: VISIT_CHECKLIST_FORM_PATH, title: ONSITE_CHECKLIST_NAV_TITLE },
    { to: ONLINE_CHECKLIST_PATH, title: ONLINE_CHECKLIST_NAV_TITLE },
    // Пока чек-лист феноменального урока не открыт для всех, пункт видят только участники пробного доступа.
    ...(phenomenonMenuVisible() ? [{ to: PHENOMENON_CHECKLIST_PATH, title: PHENOMENON_CHECKLIST_NAV_TITLE }] : []),
    ...(TUTOR_MENU_VISIBLE ? [{ to: TUTOR_CHECKLIST_PATH, title: TUTOR_CHECKLIST_NAV_TITLE }] : []),
    { to: VISIT_CHECKLIST_ME_PATH, title: 'Моя обратная связь' },
    ...(lessonReportsMenu().allowed
      ? [{ to: LESSON_REPORTS_SECTION_PATH, title: lessonReportsNavTitle(lessonReportsMenu().newCount) }]
      : []),
    { to: LESSON_VISIT_SCHEDULE_PATH, title: 'График посещения' },
  ];
  const directorPath =
    opts?.directorPath ||
    (opts?.analyticsPath === VISIT_CHECKLIST_DIRECTOR_PATH ? VISIT_CHECKLIST_DIRECTOR_PATH : null);
  const analyticsPath =
    opts?.analyticsPath && opts.analyticsPath !== VISIT_CHECKLIST_DIRECTOR_PATH ? opts.analyticsPath : null;
  if (directorPath) {
    items.push({
      to: directorPath,
      title: opts?.directorTitle || VISIT_CHECKLIST_DIRECTOR_TITLE,
    });
  }
  if (analyticsPath) {
    items.push({
      to: analyticsPath,
      title: opts?.analyticsTitle || VISIT_CHECKLIST_ANALYTICS_TITLE,
    });
  }
  return items;
}

export function normalizeCabinetPath(pathname: string): string {
  return pathname.replace(/^\/cabinet\/as/, '/cabinet').replace(/\/+$/, '') || '/';
}

export function isVisitChecklistNavPath(pathname: string): boolean {
  const norm = normalizeCabinetPath(pathname);
  if (norm === VISIT_CHECKLIST_HUB_PATH || norm.startsWith(`${VISIT_CHECKLIST_HUB_PATH}/`)) return true;
  if (isVisitChecklistAnalyticsPath(pathname)) return true;
  if (norm === LESSON_VISIT_SCHEDULE_LEGACY_PATH || norm.startsWith(`${LESSON_VISIT_SCHEDULE_LEGACY_PATH}/`)) {
    return true;
  }
  return isPulseSpreadsheetsPath(pathname);
}

export function isVisitChecklistNavItemCurrent(pathname: string, to: string, search?: string | null): boolean {
  const norm = normalizeCabinetPath(pathname);
  if (to === PHENOMENON_CHECKLIST_PATH) return isPhenomenonChecklistLocation(pathname, search);
  if (to === TUTOR_CHECKLIST_PATH) return isTutorChecklistLocation(pathname, search);
  if (to === ONLINE_CHECKLIST_PATH) return isOnlineChecklistLocation(pathname, search);
  if (to === LESSON_REPORTS_SECTION_PATH) return isLessonReportsLocation(pathname, search);
  if (to === VISIT_CHECKLIST_ME_PATH && isLessonReportsLocation(pathname, search)) return false;
  if (to === VISIT_CHECKLIST_HUB_PATH || to === VISIT_CHECKLIST_FORM_PATH) {
    if (
      isPhenomenonChecklistLocation(pathname, search) ||
      isTutorChecklistLocation(pathname, search) ||
      isOnlineChecklistLocation(pathname, search)
    ) {
      return false;
    }
    return norm === VISIT_CHECKLIST_HUB_PATH || isVisitChecklistCabinetFormPath(pathname);
  }
  if (to === LESSON_VISIT_SCHEDULE_PATH) {
    return (
      norm === LESSON_VISIT_SCHEDULE_PATH ||
      norm.startsWith(`${LESSON_VISIT_SCHEDULE_PATH}/`) ||
      norm === LESSON_VISIT_SCHEDULE_LEGACY_PATH ||
      norm.startsWith(`${LESSON_VISIT_SCHEDULE_LEGACY_PATH}/`) ||
      isPulseSpreadsheetsPath(pathname)
    );
  }
  if (isVisitChecklistDirectorPath(to) || to === VISIT_CHECKLIST_DIRECTOR_PATH) {
    return isVisitChecklistDirectorPath(pathname);
  }
  if (isVisitChecklistAnalyticsPath(to)) {
    return isVisitChecklistAnalyticsPath(pathname) && !isVisitChecklistDirectorPath(pathname);
  }
  return norm === to || norm.startsWith(`${to}/`);
}
