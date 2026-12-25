import { API_BASE, apiFetch, adminHeaders, parseJson, apiErrText } from './http';
import type { LessonVisitChecklistConfig, LessonVisitDirectory, LessonVisitResponseRow } from '../lib/lessonVisitChecklist/types';
import type {
  LessonReportDelivery,
  TeacherLessonReport,
  TeacherReportFormat,
} from '../lib/lessonVisitChecklist/reportPresentation';

export type VisitReportRecord = {
  checklist: { checklist_id: string; lesson_id: string; revision: number; source: string; form_version: string;
    answers: Record<string, { selected_options: { id: string; label: string }[]; text: string }> };
  author?: string; assessment_id?: string; assessment_policy_version?: string;
  result?: { value: unknown; display: string; maximum: number | null; status: string };
  results: { code: string; score: number | null; max_score: number | null; status: string; reason?: string }[];
};
export type VisitReportSnapshot = {
  snapshot_id: string; lesson_id: string; version?: number; sent_at?: string; opened_at?: string;
  aggregation_version: string; sender_user_id: number;
  snapshot: {
    lesson: Record<string, unknown>; recipient_name: string; teacher_user_id: number;
    aggregation_version: string; assessment_ids: string[];
    checklists: VisitReportRecord[]; manager_comment: string;
    result: { complete: boolean; final?: number | { numerator: number | string; denominator: number | string } | null;
      maximum?: number | null; status: string; display?: string };
    attention: { code: string; label?: string; title?: string; display?: string; maximum?: number | null; reason?: string }[];
  };
};
export type VisitReportListItem = Pick<VisitReportSnapshot,'snapshot_id'|'lesson_id'|'version'|'sent_at'|'opened_at'|'sender_user_id'> & {
  sender_name: string; historical: boolean; lesson: Record<string, unknown>;
};

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await apiFetch(`${API_BASE}/api/visit-reports${path}`, {
    method: body === undefined ? 'GET' : 'POST', headers: adminHeaders(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await parseJson<T & { error?: string; message?: string }>(response);
  if (!response.ok) throw new Error(apiErrText(payload,response.statusText));
  return payload;
}
export const previewVisitReport = (lessonId: string, comment: string) => request<VisitReportSnapshot>(`/lessons/${encodeURIComponent(lessonId)}/preview`, { comment });
/**
 * Отправка отчёта по уроку учителю (раздел «Отчёты по урокам кафедры», ТЗ 15.12.2026). Выключена с 09.11.2026.
 * Чтобы включить, поставить true здесь и в backend/functions/lib/visit-report-delivery.js.
 */
export const TEACHER_FEEDBACK_SENDING_ENABLED = true;
export const TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE = 'Отправка обратной связи учителям временно недоступна';
/** Прежняя отправка через «урок v3» закрыта: учителю уходил бы сырой чек-лист с баллами и ФИО. */
export const LEGACY_SENDING_CLOSED_MESSAGE = 'Отчёт учителю отправляется из раздела «Отчёты по урокам кафедры»';
export const sendVisitReport = (_snapshotId: string, _requestKey: string) =>
  Promise.reject(new Error(LEGACY_SENDING_CLOSED_MESSAGE));
export const visitReportStatus = (lessonId: string) => request<{ status: string; sent_at?: string; sender_user_id?: number; sender_name?: string; error?: string }>(`/lessons/${encodeURIComponent(lessonId)}/status`);
export const listMyVisitReports = () => request<{ reports: VisitReportListItem[] }>('/me');
export const getMyVisitReport = (snapshotId: string) => request<VisitReportSnapshot>(`/me/${encodeURIComponent(snapshotId)}`);
export const markMyVisitReportOpened = (snapshotId: string) => request<VisitReportSnapshot>(`/me/${encodeURIComponent(snapshotId)}/opened`, {});
export const getVisitReportStatuses = (params: URLSearchParams) => request<{statuses: {
  lesson_id: string; status: string; sent_at?: string; sender_name?: string; version?: number; action?: string; error?: string;
}[]}>(`/statuses?${params}`);

export async function downloadVisitReportExcel(params: URLSearchParams, kind: 'full'|'branded'|'table',expectedVersion?: string) {
  const query = new URLSearchParams(params);
  query.delete('page'); query.delete('page_size'); query.set('kind',kind);
  if (expectedVersion) query.set('expected_aggregation_version',expectedVersion);
  let response = await apiFetch(`${API_BASE}/api/visit-reports/export?${query}`, { headers: adminHeaders() });
  if (response.status === 202) {
    const queued = await parseJson<{job:{id:string;status:string}}>(response);
    const started = Date.now();
    while (Date.now()-started < 20*60*1000) {
      const job=await request<{id:string;status:string;error?:string}>(`/export-jobs/${queued.job.id}`);
      if (job.status==='failed') throw new Error(job.error || 'Ошибка фоновой выгрузки');
      if (job.status==='completed') {
        response=await apiFetch(`${API_BASE}/api/visit-reports/export-jobs/${job.id}/file`,{headers:adminHeaders()});
        break;
      }
      await new Promise(resolve=>setTimeout(resolve,2000));
    }
    if (response.status===202) throw new Error('Фоновая выгрузка ожидает обработки. Повторите скачивание позже.');
  }
  if (!response.ok) {
    const payload = await parseJson<{ error?: string; message?: string }>(response);
    throw new Error(apiErrText(payload,response.statusText));
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url; link.download = `Пульс-${kind}.xlsx`; link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

/* ───────────── «Отчёты по урокам кафедры» и «Моя обратная связь» (ТЗ 15.12.2026) ───────────── */

export type LessonReportsSection = {
  project_id: number;
  access: { all: boolean; departments: string[]; canSend: boolean; sendAll?: boolean; sendDepartments?: string[]; canSetFormat: boolean };
  sendingEnabled: boolean;
  format: TeacherReportFormat;
  formatLog?: { at: string; by: string; value: TeacherReportFormat }[];
  checklist: LessonVisitChecklistConfig;
  directory: LessonVisitDirectory;
  responses: LessonVisitResponseRow[];
  /** id учителя справочника → есть ли у него учётная запись в Пульсе. */
  linkedTeachers: Record<string, boolean>;
  lessons: Record<string, { viewed_by_me: string | null; deliveries: LessonReportDelivery[] }>;
  /** Наблюдения учителей своих кафедр на уроках любых кафедр (лист «Посещения коллег»). */
  observerVisits?: { teacherId: string; date: string }[];
};
export type MyLessonReport = {
  id: string;
  lesson_key: string;
  version: number;
  updated: boolean;
  latest: boolean;
  sent_at: string;
  opened_at: string | null;
  format: TeacherReportFormat;
  report: TeacherLessonReport;
};

/** Ошибка с текстом сервера и его дополнительными полями (например, текущим форматом). */
export class LessonReportError extends Error {
  constructor(message: string, readonly status: number, readonly details: Record<string, unknown>) {
    super(message);
  }
}

const LESSON_REPORTS_URL = `${API_BASE}/api/visit-checklist-dashboard/teachers/__lesson_reports__`;
async function lessonReportsCall<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiFetch(url, {
    method: body === undefined ? 'GET' : 'PATCH',
    headers: adminHeaders(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await parseJson<T & { error?: string; message?: string }>(response);
  if (!response.ok) {
    throw new LessonReportError(apiErrText(payload, response.statusText), response.status, (payload || {}) as Record<string, unknown>);
  }
  return payload;
}

/** Раздел целиком или одна кафедра (department = id кафедры справочника) для «Скачать Excel кафедры за период». */
export const getLessonReportsSection = (department?: string) =>
  lessonReportsCall<LessonReportsSection>(
    department ? `${LESSON_REPORTS_URL}?department=${encodeURIComponent(department)}` : LESSON_REPORTS_URL,
  );
export const markLessonReportViewed = (lessonKey: string, responseIds: number[]) =>
  lessonReportsCall<{ ok: boolean; viewed_at: string }>(LESSON_REPORTS_URL, { action: 'viewed', lesson_key: lessonKey, response_ids: responseIds });
export const sendLessonReport = (body: {
  lessonKey: string;
  responseIds: number[];
  fingerprint: string;
  format: TeacherReportFormat;
  snapshot: TeacherLessonReport;
  requestKey: string;
}) =>
  TEACHER_FEEDBACK_SENDING_ENABLED
    ? lessonReportsCall<LessonReportDelivery & { repeated?: boolean }>(LESSON_REPORTS_URL, {
        action: 'send',
        lesson_key: body.lessonKey,
        response_ids: body.responseIds,
        fingerprint: body.fingerprint,
        format: body.format,
        snapshot: body.snapshot,
        request_key: body.requestKey,
      })
    : Promise.reject(new Error(TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE));
export const setTeacherReportFormat = (format: TeacherReportFormat) =>
  lessonReportsCall<{ format: TeacherReportFormat; formatLog: { at: string; by: string; value: TeacherReportFormat }[] }>(
    LESSON_REPORTS_URL,
    { action: 'set_format', format },
  );
export const openMyLessonReport = (reportId: string) =>
  lessonReportsCall<{ id: string; opened_at: string }>(`${API_BASE}/api/visit-checklist-dashboard/teachers/__my_lesson_reports__`, {
    action: 'opened',
    report_id: reportId,
  });

/**
 * Отчёты по урокам для учителя и доступ к разделу кафедры: те же данные /me, что и у карточек
 * (запрос здесь, чтобы не менять общий api/visitChecklist.ts).
 */
export async function getMyLessonReports(): Promise<{ lessonReports: MyLessonReport[]; lessonReportsAccess: { allowed: boolean; all: boolean } }> {
  const res = await apiFetch(`${API_BASE}/api/visit-checklist-dashboard/me`, { headers: adminHeaders() });
  const data = await parseJson<{
    lesson_reports?: MyLessonReport[];
    lesson_reports_access?: { allowed?: boolean; all?: boolean };
    error?: string;
    message?: string;
  }>(res);
  if (!res.ok) throw new Error(apiErrText(data, res.statusText));
  return {
    lessonReports: Array.isArray(data.lesson_reports) ? data.lesson_reports : [],
    lessonReportsAccess: {
      allowed: data.lesson_reports_access?.allowed === true,
      all: data.lesson_reports_access?.all === true,
    },
  };
}

/**
 * «Мои разделы» (ТЗ 1, 23.12.2026): один ответ сервера для всех пунктов меню чек-листа, с номером учётной записи.
 * Спрашивается в фоне при построении меню и со страниц чек-листа, не чаще раза в 10 минут
 * (или сразу, если ответ сохранён для другой учётной записи). Пока на сайте старый сервер, ответ берётся из /me.
 */
export type MySections = {
  userId: number | null;
  departmentReports: { allowed: boolean; all: boolean };
  /** Только просмотр «Динамики» (ключ из кода или запись экрана «Доступ к разделам»). */
  dynamics: { allowed: boolean; byCode: boolean };
  /** Просмотр «Аналитики посещений» и «Сводки для директора» по записи экрана. */
  analytics: boolean;
  director: boolean;
  sectionAccess: 'manager' | 'viewer' | null;
  /** Формы чек-листа: режим и можно ли заполнять этому сотруднику. */
  forms: Record<string, { mode: 'all' | 'selected'; allowed: boolean }>;
  /** Общий проект чек-листа для просмотра по записи экрана (иначе null). */
  projectId: number | null;
};
export async function getMySections(): Promise<MySections> {
  const res = await apiFetch(`${API_BASE}/api/visit-checklist-dashboard/teachers/__my_sections__`, { headers: adminHeaders() });
  const data = await parseJson<{
    user_id?: number | null;
    project_id?: number | null;
    sections?: { department_reports?: { allowed?: boolean; all?: boolean }; dynamics?: { allowed?: boolean; byCode?: boolean };
      analytics?: { allowed?: boolean };
      director?: { allowed?: boolean };
      forms?: Record<string, { mode?: string; allowed?: boolean }>;
    };
    section_access?: 'manager' | 'viewer' | null;
    error?: string;
    message?: string;
  }>(res);
  if (!res.ok || !data.sections) throw new Error(apiErrText(data, res.statusText));
  const userId = Number(data.user_id);
  return {
    userId: Number.isFinite(userId) && userId > 0 ? userId : null,
    departmentReports: {
      allowed: data.sections.department_reports?.allowed === true,
      all: data.sections.department_reports?.all === true,
    },
    dynamics: { allowed: data.sections.dynamics?.allowed === true, byCode: data.sections.dynamics?.byCode === true },
    forms: Object.fromEntries(
      Object.entries(data.sections.forms || {}).map(([id, f]) => [id, { mode: f?.mode === 'selected' ? 'selected' : 'all', allowed: f?.allowed !== false }]),
    ),
    analytics: data.sections.analytics?.allowed === true,
    director: data.sections.director?.allowed === true,
    projectId: Number.isInteger(Number(data.project_id)) && Number(data.project_id) > 0 ? Number(data.project_id) : null,
    sectionAccess: data.section_access === 'manager' || data.section_access === 'viewer' ? data.section_access : null,
  };
}

let lessonReportsMenuCheck: Promise<void> | null = null;
export function refreshLessonReportsMenu(force = false): Promise<void> {
  if (lessonReportsMenuCheck) return lessonReportsMenuCheck;
  lessonReportsMenuCheck = (async () => {
    try {
      const { mySectionsRecheckDue, cacheLessonReportsMenu } = await import('../lib/visitChecklistNav');
      if (!force && !mySectionsRecheckDue()) return;
      try {
        const mine = await getMySections();
        cacheLessonReportsMenu({
          allowed: mine.departmentReports.allowed,
          userId: mine.userId,
          analytics: mine.analytics,
          director: mine.director,
        });
      } catch {
        const me = await getMyLessonReports();
        cacheLessonReportsMenu({ allowed: me.lessonReportsAccess.allowed });
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('pulse:visit-checklist-menu'));
    } catch {
      /* сеть или сервер: пункт меню остаётся как был, раздел по-прежнему открывается по ссылке */
    } finally {
      lessonReportsMenuCheck = null;
    }
  })();
  return lessonReportsMenuCheck;
}

/* ───────────── «Доступ к разделам» (ТЗ 1, 23.12.2026) ───────────── */

export type SectionAccessRight = { id: string; title: string };
export type SectionAccessSectionRow = {
  id: string;
  title: string;
  rights?: SectionAccessRight[];
  modes?: boolean;
  configurable?: boolean;
  departments?: boolean;
  allDepartmentsWarning?: boolean;
  now: string;
  path?: string;
  link?: string;
  mode: 'all' | 'selected' | null;
  people: number;
};
export type SectionAccessPerson = { id: number; name: string; email: string };
export type SectionAccessEntryRow = {
  id: string;
  section: string;
  right: string;
  userId: number;
  departments: string[] | null;
  from: string | null;
  until: string | null;
  addedAt: string | null;
  state: 'active' | 'expired' | 'pending' | 'revoked';
  user: SectionAccessPerson | null;
  addedByName: string | null;
  lastOpened: string | null;
};
export type SectionAccessScreenData = {
  role: 'manager' | 'viewer';
  sections: SectionAccessSectionRow[];
  departments: { id: string; name: string }[];
  entries: SectionAccessEntryRow[];
  always: { section: string; key: string; userId: number | null; name: string; email: string; lastOpened: string | null }[];
  assigned: { section: string; user: SectionAccessPerson | null; departments: string[]; lastOpened: string | null }[];
  log: { at: string; by: number | null; byName: string | null; action: string; entryId: string | null; section: string | null; userName: string | null }[];
};
export type SectionAccessFound = SectionAccessPerson & { twoAccounts: boolean };
export type SectionAccessCheck = {
  user: SectionAccessPerson;
  sees: { section: string; title: string; detail: string }[];
  notSees: { section: string; title: string; reason: string; link?: string }[];
};

/** Текст на форме, закрытой режимом «только выбранным» (тот же отвечает сервер на отправку). */
export const FORM_CLOSED_MESSAGE = 'Форма пока недоступна. Доступ назначает И.С. Костюкович';
/** «Только выбранным», а человек не вошёл в Пульс (тот же текст отвечает сервер). */
export const FORM_LOGIN_MESSAGE = 'Войдите в Пульс, чтобы заполнить чек-лист';

/**
 * Можно ли показать форму formId (onsite | online | tutor | phenomenon): режим из ответа формы, решение о себе из «моих разделов».
 * Режим «всем» или сервер старый (режима в ответе нет): форма видна, как раньше. Без входа при «только выбранным»: закрыта.
 * Это только показ; отправку всё равно проверяет сервер.
 */
export async function formAccessDecision(
  formToken: string,
  formId: string,
): Promise<{ allowed: boolean; needsLogin?: boolean; selected: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/public/lesson-visit-form/${encodeURIComponent(formToken)}`);
    const data = await parseJson<{ access_modes?: Record<string, string> }>(res);
    if (!res.ok || data.access_modes?.[formId] !== 'selected') return { allowed: true, selected: false };
  } catch {
    return { allowed: true, selected: false };
  }
  try {
    const mine = await getMySections();
    return { allowed: mine.forms[formId]?.allowed === true, selected: true };
  } catch {
    // «Мои разделы» без сессии не открываются: человек не вошёл в Пульс.
    return { allowed: false, needsLogin: true, selected: true };
  }
}

export const setSectionMode = (section: string, mode: 'all' | 'selected') =>
  lessonReportsCall<{ ok: boolean; mode: string }>(SECTION_ACCESS_URL, { action: 'set_mode', section, mode });

const SECTION_ACCESS_URL = `${API_BASE}/api/visit-checklist-dashboard/teachers/__section_access__`;
export const getSectionAccessScreen = () => lessonReportsCall<SectionAccessScreenData>(SECTION_ACCESS_URL);
export const searchSectionAccessStaff = (q: string) =>
  lessonReportsCall<{ people: SectionAccessFound[] }>(`${SECTION_ACCESS_URL}?q=${encodeURIComponent(q)}`);
export const checkSectionAccessStaff = (userId: number) =>
  lessonReportsCall<SectionAccessCheck>(`${SECTION_ACCESS_URL}?check=${encodeURIComponent(String(userId))}`);
export const addSectionAccess = (body: {
  section: string;
  right: string;
  userId: number;
  departments: string[] | null;
  until: string | null;
  /** «Динамика» без «Аналитики посещений»: открыть оба раздела (после подтверждения). */
  withAnalytics?: boolean;
}) =>
  lessonReportsCall<{ ok: boolean }>(SECTION_ACCESS_URL, {
    ...(body.withAnalytics ? { with_analytics: true } : {}),
    action: 'add',
    section: body.section,
    right: body.right,
    user_id: body.userId,
    ...(body.departments === null ? { all_departments: true } : { departments: body.departments }),
    until: body.until,
  });
export const revokeSectionAccess = (entryId: string) =>
  lessonReportsCall<{ ok: boolean }>(SECTION_ACCESS_URL, { action: 'revoke', entry_id: entryId });
