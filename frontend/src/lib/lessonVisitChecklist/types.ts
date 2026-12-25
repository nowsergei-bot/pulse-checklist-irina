import { type LessonAnalyticsDraft } from '../../api/lessonAnalytics';
import defaultSeed from './defaultSeed.json';
import { normalizeSavedChecklist, VISIT_CHECKLIST_TITLE } from './normalizeChecklist';

export type LessonVisitGeneralFieldType = 'text' | 'date' | 'radio' | 'select' | 'department' | 'teacher';

export interface LessonVisitGeneralField {
  id: string;
  label: string;
  type: LessonVisitGeneralFieldType;
  required?: boolean;
  options?: string[];
  /** 'online': поле показывается только при формате «онлайн» или «просмотр записи». */
  onlyFor?: 'online';
}

export type LessonVisitQuestionType = 'radio' | 'checkbox' | 'text';

export interface LessonVisitQuestion {
  id: string;
  code: string;
  text: string;
  type: LessonVisitQuestionType;
  required?: boolean;
  options: string[];
  allowMultiple?: boolean;
  hint?: string;
  /** Код этого вопроса в форме до версии 4.1 (старые чек-листы считаются по нему). */
  legacyCode?: string;
}

export interface LessonVisitSection {
  id: string;
  code: string;
  title: string;
  questions: LessonVisitQuestion[];
}

export interface LessonVisitDepartment {
  id: string;
  name: string;
}

export interface LessonVisitTeacher {
  id: string;
  name: string;
  departmentId: string;
  /** false: человек есть в форме, но не входит в охват «Посещено учителей». */
  coverage?: boolean;
  /**
   * Прежние кафедры: посещения с датой раньше until (ГГГГ-ММ-ДД) считаются по departmentId записи истории.
   * Нужно, чтобы после перевода учителя пункты по кафедре (4.2 и др.) в старых чек-листах не пересчитывались.
   */
  departmentHistory?: { departmentId: string; until: string }[];
  /** false (для retiredTeachers): человек выбыл совсем и не показывается в «ФИО посетившего урок». */
  visitor?: boolean;
}

export interface LessonVisitDirectory {
  departments: LessonVisitDepartment[];
  teachers: LessonVisitTeacher[];
  /** Убраны из списка учителей: нужны для старых чек-листов и как посетившие урок. */
  retiredTeachers?: LessonVisitTeacher[];
  /** Прежние написания ФИО (хеш) → запись справочника; применяет сервер. */
  teacherAliases?: { key: string; teacherId: string }[];
  /** Не сотрудники гимназии (хеш написания ФИО, как в teacherAliases): их уроки не входят в итоги. */
  nonStaff?: { key: string }[];
}

export interface LessonVisitChecklistConfig {
  v: 1;
  /** Версия содержания формы; '4.1' действует с 09.11.2026. */
  formVersion?: string;
  generalFields: LessonVisitGeneralField[];
  sections: LessonVisitSection[];
  /** Вопросы, убранные из формы, но нужные для показа старых чек-листов. В форме не выводятся. */
  legacyQuestions?: LessonVisitQuestion[];
  /** Онлайн-чек-лист (с 09.12.2026): показывается вместо sections при формате «онлайн» или «просмотр записи». */
  onlineSections?: LessonVisitSection[];
  /** 'tutor': отдельная форма «Чек-лист тьютора: онлайн-урок» (свой проект, не входит в аналитику посещений). */
  kind?: 'tutor';
  title?: string;
}

export interface LessonVisitResponseRow {
  id: number;
  created_at: string;
  general: Record<string, string>;
  /** Текущая версия ответов: после правки исправленная, её считают аналитика, выгрузка и PDF. */
  answers: Record<string, string | string[]>;
  /** Пометка «изменено» (видят все, у кого есть ответы). */
  edit?: { count: number; edited_at: string };
  /** История правок и исходная версия наблюдателя: сервер отдаёт только тому, кто может править. */
  edit_history?: LessonVisitResponseEditEntry[];
  original?: { answers: Record<string, string | string[]> };
  /** Урок не сотрудника гимназии: сервер отдаёт такие ответы только троим, с этой пометкой (ТЗ 25.12.2026). */
  non_staff?: boolean;
}

export type LessonVisitAnswerValue = string | string[];

export interface LessonVisitResponseEditEntry {
  at: string;
  reason: string;
  changes: { id: string; before: LessonVisitAnswerValue | null; after: LessonVisitAnswerValue }[];
}

export interface LessonVisitMediaPhoto {
  src: string;
  name?: string;
}

export interface LessonVisitDraft {
  v: 1;
  title: string;
  updatedAt: string;
  checklist: LessonVisitChecklistConfig;
  directory: LessonVisitDirectory;
  /** Фото для слайдшоу на публичной форме (как у опросов). */
  media?: { photos?: LessonVisitMediaPhoto[] };
  /** Разрешить повторное заполнение с одного устройства (по умолчанию true). */
  allowMultipleResponses?: boolean;
  /** Связанный проект «Аналитика уроков» для PDF, срезов и ИИ */
  lessonAnalyticsProjectId?: number | null;
  lessonAnalyticsDirectorToken?: string | null;
  /** ID учителей справочника (teacher_N), которых администратор отметил как новых. Без ФИО. */
  newTeacherIds?: string[];
}

export type LessonVisitProjectRow = {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  form_token: string;
  director_share_token?: string;
  response_count?: number;
};

export function defaultLessonVisitChecklist(): LessonVisitChecklistConfig {
  return normalizeSavedChecklist(structuredClone(defaultSeed as LessonVisitChecklistConfig));
}

export function defaultLessonVisitDirectory(): LessonVisitDirectory {
  const seed = defaultSeed as { directory: LessonVisitDirectory };
  return structuredClone(seed.directory);
}

/**
 * Справочник аналитики = справочник формы (seed), даже если сервер отдал старый снимок проекта.
 * Кафедры, которых нет в seed, остаются из ответа сервера.
 */
export function withSeedRoster(source: LessonVisitDirectory | null | undefined): LessonVisitDirectory {
  const seed = (defaultSeed as { directory: LessonVisitDirectory }).directory;
  if (!seed?.teachers?.length) return source || { departments: [], teachers: [] };
  const known = new Set(seed.departments.map((d) => d.id));
  return {
    departments: [...seed.departments, ...(source?.departments || []).filter((d) => !known.has(d.id))],
    teachers: seed.teachers,
    retiredTeachers: seed.retiredTeachers || [],
    teacherAliases: seed.teacherAliases || [],
    nonStaff: seed.nonStaff || [],
  };
}

export function emptyLessonVisitDraft(title?: string): LessonVisitDraft {
  return {
    v: 1,
    title: title || VISIT_CHECKLIST_TITLE,
    updatedAt: new Date().toISOString(),
    checklist: defaultLessonVisitChecklist(),
    directory: defaultLessonVisitDirectory(),
    allowMultipleResponses: true,
    lessonAnalyticsProjectId: null,
  };
}

export type LessonVisitAnalyticsDraft = LessonAnalyticsDraft;
