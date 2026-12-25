import {
  exactNumber,
  exactMean,
  numberOf,
  scaleFraction,
  serializeFraction,
  type ExactValue,
} from "./exactReportMath.ts";
import rubric from "./pulseV6Rubric.json" with { type: "json" };
import rubricV41 from "./pulseV41Rubric.json" with { type: "json" };
import type {
  LessonVisitAnswerValue,
  LessonVisitChecklistConfig,
  LessonVisitDirectory,
  LessonVisitResponseEditEntry,
  LessonVisitResponseRow,
  LessonVisitTeacher,
} from "./types";
import {
  getOtherOptionLabel,
  prepareLessonVisitAnswersForSubmit,
} from "./otherOption";
import { isOnlineVisitFormat, isRecordingVisitFormat } from "./visitChecklistFormat.ts";

/** SHA-256 (hex) для ключей teacherAliases, синхронно: отчёт строится без await. */
function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const k = new Uint32Array(64);
  const isPrime = (n: number) => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
  const h = new Uint32Array(8);
  for (let n = 2, i = 0; i < 64; n++) {
    if (!isPrime(n)) continue;
    if (i < 8) h[i] = (Math.pow(n, 1 / 2) % 1) * 2 ** 32;
    k[i++] = (Math.pow(n, 1 / 3) % 1) * 2 ** 32;
  }
  const len = bytes.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  view.setUint32(padded.length - 4, (len * 8) >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

/** Ключ прежнего написания ФИО: как normalizePersonName на сервере. */
export function teacherAliasKey(raw: string): string {
  const name = String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9\s-]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return name ? sha256Hex(name).slice(0, 16) : "";
}

/**
 * Старые ответы после чистки справочника (то же делает сервер, повтор безопасен):
 * код убранного учителя → его ФИО, прежнее написание ФИО → запись справочника.
 */
export function applyTeacherAliases(
  general: Record<string, string>,
  directory: LessonVisitDirectory,
): Record<string, string> {
  const retired = directory.retiredTeachers || [];
  const aliases = directory.teacherAliases || [];
  if (!retired.length && !aliases.length) return general;
  const tid = String(general.teacher_id || "").trim();
  if (tid && directory.teachers.some((t) => t.id === tid)) return general;
  const gone = tid ? retired.find((t) => t.id === tid) : undefined;
  if (gone?.name) {
    const out: Record<string, string> = { ...general, teacher_id: gone.name, teacher_name: gone.name, legacy_teacher_id: tid };
    if (general.teacher) out.teacher = gone.name;
    if (!String(general.department_id || "").trim() && gone.departmentId) out.department_id = gone.departmentId;
    return out;
  }
  for (const field of ["teacher_id", "teacher_name", "teacher"]) {
    const key = teacherAliasKey(general[field] || "");
    if (!key) continue;
    const alias = aliases.find((a) => a.key === key);
    const target = alias && directory.teachers.find((t) => t.id === alias.teacherId);
    if (!target) continue;
    const out: Record<string, string> = { ...general, teacher_id: target.id, teacher_name: target.name };
    if (general.teacher) out.teacher = target.name;
    if (tid) out.legacy_teacher_id = tid;
    return out;
  }
  return general;
}

export const REPORT_START = "2026-09-01";
export const RATING_LABELS = [
  "Низкий",
  "Ниже среднего",
  "Средний",
  "Высокий",
  "Очень высокий",
];
export const DIRECT_MAXIMA: Record<string, number> = {
  "1.1": 3,
  "2.1": 5,
  "2.2": 5,
  "2.3": 5,
  "3.1": 5,
  "3.2": 3,
  "3.3": 3,
  "3.5": 3,
  "3.6": 6,
  "3.8": 2,
  "4.1": 5,
  "4.2": 10,
  "5.1": 6,
  "5.2": 3,
  "5.3": 9,
  "6.2": 9,
  "7.1": 5,
  "8.2": 3,
  "9.1": 6,
  "9.3": 4,
};
export const SECTION_NAMES = [
  "Организация",
  "Целеполагание",
  "Методика",
  "Предметное содержание",
  "Результативность",
  "Вовлечённость",
  "Воспитательный потенциал",
  "Инструменты",
  "Коммуникация",
];
const norm = (s: string) =>
  s.trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ");
// Confirmed by the observer: this is the same teacher in both alphabets.
function canonicalTeacherName(name: string): string {
  return norm(name) === "anthony smith" ? "Энтони Смит" : name;
}
export function reportPersonKey(s: string): string {
  return norm(canonicalTeacherName(s)).replace(/[.,]/g, "");
}
/** The form uses both alphabets for parallel letters; keep source spelling in the report. */
export function reportClassKey(value: string): string {
  const letters: Record<string, string> = {
    а: "a",
    в: "b",
    с: "c",
    д: "d",
    е: "e",
    н: "h",
  };
  return norm(value)
    .replace(/\s+/g, "")
    .replace(/[авсден]/g, (letter) => letters[letter]);
}
const pick = (raw: string | string[] | undefined) =>
  Array.isArray(raw) ? raw.join("; ") : raw || "";
export type DirectItem = {
  /** Only substantive observer values feed attention signals; assigned scores stay intact. */
  signalValue?: number | null;
  exactValue?: ExactValue;
  code: string;
  title: string;
  max: number;
  value: number | null;
  na: boolean;
  reason: string;
  answer: string;
  sourceId: string;
  optionIds: string[];
  ruleId: string;
  version: string;
  status: string;
  method: string;
};
export type DirectScore = {
  exactTotal?: ExactValue;
  items: DirectItem[];
  subtotal: number;
  max: number;
  total: number | null;
  missing: string[];
  mixedApplicability?: boolean;
};

export const ACTIVE_RUBRIC_VERSION = rubric.rubric_version;
/** Правила 4.1 действуют для чек-листов с датой посещения с 09.11.2026. */
export const RUBRIC_V41_VERSION = rubricV41.rubric_version;
export const RUBRIC_V41_START = rubricV41.effective_from_visit_date;
/** Правила онлайн-чек-листа (09.12.2026): по чек-листам, заполненным по онлайн-форме, без привязки к дате. */
export const RUBRIC_ONLINE_VERSION = rubricV41.online.rubric_version;
/** Ответы онлайн-формы хранятся под id «qo_…», поэтому по ним однозначно видно, что чек-лист онлайн. */
export const ONLINE_QUESTION_ID_PREFIX = "qo_";
const onlineHomeworkRule = rubricV41.online.auto_exceptions.find(
  (r) => r.rule_id === "exception/online_homework_subjects",
) as { subjects?: string[] } | undefined;
/** Предметы, на которых в онлайн-чек-листе учитывается 10.1 (на остальных пункт не учитывается). */
export const ONLINE_HOMEWORK_SUBJECTS: string[] = onlineHomeworkRule?.subjects || [];
/** Неоцениваемые пункты онлайн-формы с вариантами ответа (ресурсы 3.8-3.10, 5.3.1 и др.), без общей оценки 11.x. */
export const ONLINE_DESCRIPTIVE_CODES: string[] = (
  rubricV41.online.criteria as unknown as { code: string; kind: string }[]
)
  .filter((c) => c.kind === "descriptive" && !c.code.startsWith("11."))
  .map((c) => c.code);
type FormRule = {
  rule_id: string;
  score?: number;
  status?: string;
  otherwise?: boolean;
  exact_options?: string[];
  all_options?: string[];
  any_options?: string[];
  without_options?: string[];
};
const ruleMatches = (rule: FormRule, ids: string[]) =>
  (!rule.exact_options ||
    (ids.length === rule.exact_options.length &&
      rule.exact_options.every((id) => ids.includes(id)))) &&
  (!rule.all_options || rule.all_options.every((id) => ids.includes(id))) &&
  (!rule.any_options || rule.any_options.some((id) => ids.includes(id))) &&
  (!rule.without_options ||
    rule.without_options.every((id) => !ids.includes(id)));

type RubricCriterion = {
  code: string;
  label: string;
  kind: string;
  max_score: number | null;
  answer_mode?: string;
  scoring_mode?: string;
  analytics_code?: string;
  options?: { id: string; label: string }[];
};
type Rubric = { rubric_version: string; criteria: RubricCriterion[] };

/** Сведения об уроке для выбора правил и автоматических исключений версии 4.1. */
export type LessonScoreContext = {
  date?: string;
  subject?: string;
  className?: string;
  /** Кафедра учителя. */
  teacherDepartment?: string;
  /** Кафедра наблюдателя, только если он однозначно найден в справочнике. */
  observerDepartment?: string | null;
};

/** Чек-лист заполнен по онлайн-форме: есть ответ хотя бы на один онлайн-вопрос. */
export function filledWithOnlineForm(answers: LessonVisitResponseRow["answers"]): boolean {
  return Object.entries(answers || {}).some(
    ([id, raw]) =>
      id.startsWith(ONLINE_QUESTION_ID_PREFIX) &&
      (Array.isArray(raw) ? raw.length > 0 : Boolean(raw && String(raw).trim())),
  );
}

type ChecklistQuestion = LessonVisitChecklistConfig["sections"][number]["questions"][number];
const allQuestions = (checklist: LessonVisitChecklistConfig): ChecklistQuestion[] => [
  ...checklist.sections.flatMap((s) => s.questions || []),
  ...(checklist.legacyQuestions || []),
];
/** Вопрос по коду формы до 4.1: в форме 4.1 у перенесённых вопросов он записан в legacyCode. */
export function questionByLegacyCode(
  checklist: LessonVisitChecklistConfig,
  code: string,
): ChecklistQuestion | undefined {
  return allQuestions(checklist).find((q) => (q.legacyCode ?? q.code) === code);
}
/** Ответ по коду формы до 4.1 (3.8, 10.1, 10.2, 10.3 и т.д.) для старых и новых чек-листов. */
export function answerByLegacyCode(
  checklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
  code: string,
): string | string[] | undefined {
  const q = questionByLegacyCode(checklist, code);
  const direct = answers[q?.id || code] ?? answers[code];
  if (direct != null) return direct;
  // Онлайн-форма: общая оценка (11.1), выводы (11.2) и домашнее задание (10.1) несут прежний код явно.
  const online = (checklist.onlineSections || [])
    .flatMap((s) => s.questions || [])
    .find((x) => x.legacyCode === code);
  return online ? answers[online.id] : undefined;
}

const isOtherOption = (label: string) => norm(label).startsWith("другое");
const optionMatches = (option: string, answer: string) =>
  norm(option) === norm(answer) ||
  (isOtherOption(option) && norm(answer).startsWith(`${norm(option)}:`));

/** Ответ на вопрос, который есть только в форме 4.1 (дисциплина 11.1), значит чек-лист заполнен по форме 4.1. */
function filledWithFormV41(
  checklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
): boolean {
  if (checklist.formVersion !== "4.1") return false;
  const q = checklist.sections
    .flatMap((s) => s.questions || [])
    .find((x) => x.code === "11.1" && !x.legacyCode);
  const raw = q ? answers[q.id] : undefined;
  return Array.isArray(raw) ? raw.length > 0 : Boolean(raw && String(raw).trim());
}

/** Версия правил: по дате посещения; без даты действуют прежние правила. */
export function rubricVersionFor(
  checklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
  date?: string,
): string {
  if (filledWithOnlineForm(answers)) return RUBRIC_ONLINE_VERSION;
  if (date && validLessonDate(date) && date >= RUBRIC_V41_START) return RUBRIC_V41_VERSION;
  return filledWithFormV41(checklist, answers) ? RUBRIC_V41_VERSION : ACTIVE_RUBRIC_VERSION;
}

const LEADERSHIP_DEPARTMENT = "кафедра лидерства";
const NOT_A_DEPARTMENT = new Set(["администрация", "учебная часть", "кафедра не указана"]);
/** Номер класса из начала поля «Класс» («1А», «2 Б»); null, если не распознан. */
export function classGrade(className?: string): number | null {
  const m = /^\s*(\d{1,2})(?!\d)/.exec(className || "");
  return m ? Number(m[1]) : null;
}
/** Пункты, которые Пульс в версии 4.1 не учитывает сам, с причиной (лист «Исключения»). */
export function autoExceptionsV41(
  context: LessonScoreContext = {},
  options: { online?: boolean } = {},
): Map<string, string> {
  const out = new Map<string, string>();
  const add = (code: string, reason: string) => {
    if (!out.has(code)) out.set(code, reason);
  };
  if (norm(context.subject || "") === "физическая культура")
    add("3.6", "Не учитывается: физическая культура");
  const grade = classGrade(context.className);
  if (grade === 1 || grade === 2) add("3.6", `Не учитывается: ${grade} класс`);
  const teacherDept = norm(context.teacherDepartment || "");
  if (teacherDept === LEADERSHIP_DEPARTMENT) {
    add("3.6", "Не учитывается: кафедра лидерства");
    add("10.1", "Не учитывается: кафедра лидерства");
  }
  const observerDept = norm(context.observerDepartment || "");
  if (
    observerDept &&
    teacherDept &&
    !NOT_A_DEPARTMENT.has(observerDept) &&
    !NOT_A_DEPARTMENT.has(teacherDept) &&
    observerDept !== teacherDept
  )
    add("4.2", "Не учитывается: наблюдатель с другой кафедры");
  if (options.online) {
    const subject = norm(context.subject || "");
    if (!ONLINE_HOMEWORK_SUBJECTS.some((s) => norm(s) === subject))
      add("10.1", "Не учитывается: онлайн-урок не по русскому языку, математике или английскому языку");
  }
  return out;
}

/** Базовый балл по форме. Более высокие уровни 3.5, 5.2, 5.3 требуют отдельного основания в тексте. */
export function directLessonScore(
  checklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
  context: LessonScoreContext = {},
): DirectScore {
  const version = rubricVersionFor(checklist, answers, context.date);
  const online = version === RUBRIC_ONLINE_VERSION;
  // Онлайн-чек-лист ищет вопросы по своим кодам, как форма 4.1.
  const v41 = version === RUBRIC_V41_VERSION || online;
  const activeRubric = (
    online ? rubricV41.online : v41 ? rubricV41 : rubric
  ) as unknown as Rubric;
  const questions = (online ? checklist.onlineSections || [] : checklist.sections).flatMap(
    (s) => s.questions || [],
  );
  const exceptions = v41 ? autoExceptionsV41(context, { online }) : new Map<string, string>();
  const items = activeRubric.criteria
    .filter((c) => c.kind === "scored")
    .map((criterion): DirectItem => {
      const formCode = criterion.code;
      const code = criterion.analytics_code || formCode;
      // Старые чек-листы ищут вопрос по коду формы до 4.1, новые по коду 4.1.
      const q = v41
        ? questions.find((x) => x.code === formCode)
        : questionByLegacyCode(checklist, formCode);
      const sourceId = q?.id || formCode,
        raw = answers[sourceId] ?? answers[formCode];
      const labels = (
        Array.isArray(raw) ? raw : raw == null || raw === "" ? [] : [raw]
      ).map(String);
      const options = criterion.options || [];
      const mapped = labels.map((label) =>
        options.find((o) => optionMatches(o.label, label)),
      );
      const ids = mapped
        .filter((o): o is { id: string; label: string } => Boolean(o))
        .map((o) => o.id);
      let status = "missing_answer",
        value: number | null = null,
        ruleId = `${code}/status/missing_answer`;
      let reason = "Нет ответа";
      const exception = exceptions.get(formCode);
      if (exception) {
        status = "not_applicable";
        reason = exception;
        ruleId = `${formCode}/exception/auto`;
      } else if (mapped.some((o) => !o)) {
        status = "unmapped_answer";
        reason = "Ответ отсутствует в справочнике v5";
      } else if (
        new Set(ids).size !== ids.length ||
        (criterion.answer_mode === "single" && ids.length > 1)
      ) {
        status = "contradiction";
        reason = "Несколько вариантов в одиночном пункте";
      } else if (ids.length) {
        if (criterion.scoring_mode === "direct") {
          const c = criterion as unknown as {
            answer_map: Record<string, number | string>;
            answer_rule_ids: Record<string, string>;
          };
          const score = c.answer_map[ids[0]];
          status = score === "not_applicable" ? "not_applicable" : "scored";
          value = typeof score === "number" ? score : null;
          ruleId = c.answer_rule_ids[ids[0]];
        } else {
          const rules = (criterion as unknown as { baseline_rules: FormRule[] })
            .baseline_rules;
          const rule = rules.find(
            (rule) => rule.otherwise || ruleMatches(rule, ids),
          );
          status =
            rule?.score != null ? "scored" : rule?.status || "missing_answer";
          value = rule?.score ?? null;
          ruleId = rule?.rule_id || ruleId;
        }
        reason =
          status === "scored"
            ? ""
            : status === "not_applicable"
              ? "Не применимо"
              : status === "contradiction"
                ? "Противоречивые варианты ответа"
                : code === "3.8"
                  ? "Соответствие домашнего задания целям не указано"
                  : "Нет достаточного ответа";
      }
      if (
        status !== "scored" &&
        status !== "not_applicable" &&
        !ruleId.includes("/form/")
      )
        ruleId = `${code}/status/${status}`;
      return {
        code,
        title: q?.text || criterion.label,
        max: criterion.max_score!,
        value,
        na: status === "not_applicable",
        reason,
        answer: labels.join("; "),
        sourceId,
        optionIds: ids,
        ruleId,
        version,
        status,
        // В онлайн-чек-листе 3.5, 5.2 и 5.3.2 выбираются уровнем, это полноценная оценка, а не минимум по форме.
        method:
          !online && ["3.5", "5.2", "5.3"].includes(code) && value != null && value > 0
            ? "form_minimum"
            : "form",
      };
    });
  const missing = items
    .filter((i) => !i.na && i.value == null)
    .map((i) => i.code);
  const subtotal = items.reduce((sum, item) => sum + (item.value ?? 0), 0);
  const max = items
    .filter((i) => !i.na)
    .reduce((sum, item) => sum + item.max, 0);
  return {
    items,
    subtotal,
    max,
    total: missing.length ? null : subtotal,
    exactTotal: missing.length
      ? undefined
      : serializeFraction(exactNumber(subtotal)),
    missing,
  };
}

export function previousCompletedWeek(now = new Date()): {
  start: string;
  end: string;
  today: string;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const today = `${part("year")}-${part("month")}-${part("day")}`;
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  const end = new Date(date);
  end.setUTCDate(end.getUTCDate() - 1);
  date.setUTCDate(date.getUTCDate() - 7);
  return {
    start: date.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    today,
  };
}
export function validLessonDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
export function ratingValue(text: string): number | null {
  const index = RATING_LABELS.findIndex((x) => norm(x) === norm(text));
  return index < 0 ? null : index + 1;
}
export function mean(values: (number | null)[]): number | null {
  const nums = values.filter(
    (n): n is number => n != null && Number.isFinite(n),
  );
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}
export function ratingText(value: number | null): string {
  return value == null
    ? "Нет оценки"
    : `${value.toLocaleString("ru", { maximumFractionDigits: 2 })} / 5 · индекс ответов 10.1`;
}
export function ratingTone(value: number | null): string {
  return value == null
    ? "none"
    : value >= 4
      ? "good"
      : value >= 3
        ? "middle"
        : "low";
}
export type SavedSelfLink = {
  self_response_id: number;
  lesson_response_id: number;
  method: "teacher_date" | "manual";
  confirmed_at?: string;
  confirmed_by?: number;
  confirmed_by_label?: string;
};
export type ReportVisit = {
  linkedLessonId?: number;
  linkMethod?: "teacher_date" | "manual";
  linkConfirmedAt?: string;
  linkConfirmedBy?: string;
  id: number;
  teacher: string;
  teacherKey: string;
  department: string;
  date: string;
  subject: string;
  className: string;
  visitor: string;
  format: string;
  /** Онлайн-урок: «онлайн (подключение к трансляции)», прежнее «онлайн» или «просмотр записи». */
  online?: boolean;
  /** Наблюдатель смотрел запись урока. */
  recording?: boolean;
  self: boolean;
  rating: number | null;
  ratingOriginal: string;
  ratingMapped: string;
  score: DirectScore;
  feedback: string;
  practice: string;
  pairKey: string | null;
  /** Учитель, как он записан в чек-листе (до склеек справочника): для листа «Нет в справочнике». */
  teacherWritten?: string;
  /** Учитель найден в справочнике (действующие или выбывшие). */
  inDirectory?: boolean;
  /** Урок не сотрудника: в итоги не входит, виден троим в «Не сотрудники». */
  nonStaff?: boolean;
  /** Чек-лист исправлен после отправки: дата и время последней правки (ISO). */
  editedAt?: string;
  /** Только у урока из lessonObservations: чек-листы наблюдателей этого урока. */
  observations?: ReportVisit[];
  /** Ответы пунктов без баллов по коду формы (например, 11.1 «Дисциплина»): для ограничителя уровня. */
  answersByCode?: Record<string, string>;
};
export type ReportTeacher = {
  key: string;
  name: string;
  department: string;
  visits: ReportVisit[];
};
/**
 * Кафедра записи справочника на дату урока (ГГГГ-ММ-ДД): по departmentHistory, если урок раньше перевода.
 * Урок без даты относится к старым данным и берёт самую раннюю кафедру из истории.
 */
export function departmentIdOn(teacher: LessonVisitTeacher, date: string): string {
  const history = [...(teacher.departmentHistory || [])]
    .filter((h) => h && h.departmentId && /^\d{4}-\d{2}-\d{2}$/.test(h.until || ""))
    .sort((a, b) => a.until.localeCompare(b.until));
  if (!history.length) return teacher.departmentId || "";
  if (!date) return history[0].departmentId;
  const past = history.find((h) => date < h.until);
  return past ? past.departmentId : teacher.departmentId || "";
}
export function buildLessonReport(
  rows: LessonVisitResponseRow[],
  checklist: LessonVisitChecklistConfig,
  directory: LessonVisitDirectory,
  now = new Date(),
) {
  const week = previousCompletedWeek(now);
  const roster = new Map<string, ReportTeacher>();
  const departmentName = (id: string) =>
    directory.departments.find((d) => d.id === id)?.name || "";
  for (const teacher of directory.teachers) {
    const key = reportPersonKey(teacher.name);
    if (key)
      roster.set(key, {
        key,
        name: teacher.name,
        department:
          departmentName(teacher.departmentId) || "Кафедра не указана",
        visits: [],
      });
  }
  const recordsByPerson = new Map<string, LessonVisitTeacher[]>();
  // Убранные из списка учителей остаются наблюдателями старых чек-листов.
  for (const teacher of [...directory.teachers, ...(directory.retiredTeachers || [])]) {
    const key = reportPersonKey(teacher.name);
    if (!key) continue;
    if (!recordsByPerson.has(key)) recordsByPerson.set(key, []);
    recordsByPerson.get(key)!.push(teacher);
  }
  /** Кафедра наблюдателя на дату урока, только если ФИО однозначно найдено в справочнике и кафедра одна. */
  const observerDepartment = (name: string, date: string): string | null => {
    const records = recordsByPerson.get(reportPersonKey(name));
    if (!records) return null;
    const ids = new Set(records.map((t) => departmentIdOn(t, date)));
    if (ids.size !== 1) return null;
    return departmentName([...ids][0]) || null;
  };
  const visits: ReportVisit[] = rows.map((row) => {
    const g = applyTeacherAliases(row.general || {}, directory);
    const get = (...keys: string[]) =>
      keys.map((k) => g[k]?.trim()).find(Boolean) || "";
    const teacherIdentifier = get("teacher_id");
    // Older responses stored the teacher's full name in teacher_id.
    // Preserve those names, but do not expose unresolved technical IDs as names.
    const legacyTeacherName = /^[\p{L}\p{M}]+(?:[ .’'-]+[\p{L}\p{M}]+)+$/u.test(
      teacherIdentifier,
    )
      ? teacherIdentifier
      : "";
    const explicitTeacherName = get("teacher_name", "teacher");
    const teacherRow =
      directory.teachers.find((t) => t.id === teacherIdentifier) ||
      directory.teachers.find(
        (t) =>
          reportPersonKey(t.name) ===
          reportPersonKey(explicitTeacherName || legacyTeacherName),
      );
    const teacher = canonicalTeacherName(
      teacherRow?.name ||
      explicitTeacherName ||
      legacyTeacherName ||
      "Педагог не указан",
    );
    const teacherKey = reportPersonKey(teacher);
    const department =
      (teacherRow ? departmentName(teacherRow.departmentId) : "") ||
      departmentName(get("department_id")) ||
      get("department_name", "department") ||
      "Кафедра не указана";
    // Коды формы до 4.1: в форме 4.1 вопросы найдутся по legacyCode.
    const value = (code: string) =>
      pick(answerByLegacyCode(checklist, row.answers, code));
    const rawDate = get("visit_date", "date").slice(0, 10);
    const date = validLessonDate(rawDate) ? rawDate : "";
    const subject = get("subject", "lesson_subject", "discipline"),
      className = get("class_name", "class", "className");
    const format = get(
      "visit_format",
      "format",
      "visitFormat",
      "lesson_format",
    );
    const self =
      /само[\s-]?анализ|самооценка|^self(?:$|[ -])|^samoanaliz$/i.test(format);
    const visitor = get("visitor_name", "visitor", "observer");
    // Пункты по кафедре считаются по кафедре на дату урока (после перевода старые чек-листы не меняются).
    const departmentOnDate = teacherRow
      ? departmentName(departmentIdOn(teacherRow, date)) || department
      : department;
    const score = directLessonScore(checklist, row.answers, {
      date,
      subject,
      className,
      teacherDepartment: departmentOnDate === "Кафедра не указана" ? "" : departmentOnDate,
      observerDepartment: visitor ? observerDepartment(visitor, date) : null,
    });
    const pairKey =
      teacher !== "Педагог не указан" && date && subject && className
        ? [teacherKey, date, norm(subject), reportClassKey(className)].join("|")
        : null;
    const raw = row.general || {};
    const teacherWritten =
      [raw.teacher_name, raw.teacher, raw.teacher_id].map((x) => String(x || "").trim()).find(Boolean) || "";
    return {
      id: row.id,
      teacher,
      teacherKey,
      teacherWritten,
      ...(row.non_staff === true ? { nonStaff: true } : {}),
      inDirectory: Boolean(
        teacherRow || recordsByPerson.has(teacherKey),
      ),
      department,
      date,
      subject,
      className,
      visitor,
      format,
      online: !self && isOnlineVisitFormat(format),
      recording: !self && isRecordingVisitFormat(format),
      self,
      rating: ratingValue(value("10.1")),
      ratingOriginal: value("10.1"),
      ratingMapped:
        (
          {
            низкий: "Очень низкий",
            "ниже среднего": "Низкий",
            средний: "Средний",
            высокий: "Высокий",
            "очень высокий": "Очень высокий",
          } as Record<string, string>
        )[norm(value("10.1"))] || "",
      score,
      feedback: value("10.2"),
      // В форме 4.1 поля «Что я возьму с собой» нет: берём «Общие выводы».
      practice:
        value("10.3") ||
        (score.items[0]?.version === RUBRIC_V41_VERSION ||
        score.items[0]?.version === RUBRIC_ONLINE_VERSION
          ? value("10.2")
          : ""),
      pairKey,
      answersByCode: Object.fromEntries(
        allQuestions(checklist)
          .filter((q) => q.code && !score.items.some((i) => i.code === q.code))
          .map((q) => [q.code, pick(row.answers[q.id])] as const)
          .filter(([, answer]) => answer),
      ),
      ...(row.edit?.edited_at ? { editedAt: row.edit.edited_at } : {}),
    };
  });
  // Не сотрудники гимназии (практиканты, стажёры; решение руководства 21.12.2026): их уроки не входят
  // ни в одни итоги. Список хранится в справочнике (directory.nonStaff, хеши написаний ФИО).
  const nonStaff = new Set((directory.nonStaff || []).map((n) => n.key));
  // Сервер помечает такие ответы (non_staff) и отдаёт их только троим; хеши справочника на случай старого сервера.
  const isNonStaff = (v: ReportVisit) =>
    v.nonStaff === true ||
    (nonStaff.size > 0 &&
      [v.teacher, v.teacherWritten || ""].some((name) => nonStaff.has(teacherAliasKey(name))));
  const year = visits.filter(
    (v) => v.date >= REPORT_START && v.date <= week.today && !isNonStaff(v),
  );
  for (const visit of year) {
    if (!roster.has(visit.teacherKey))
      roster.set(visit.teacherKey, {
        key: visit.teacherKey,
        name: visit.teacher,
        department: visit.department,
        visits: [],
      });
    roster.get(visit.teacherKey)!.visits.push(visit);
  }
  return {
    week,
    visits: year,
    weekly: year.filter((v) => v.date >= week.start && v.date <= week.end),
    teachers: [...roster.values()],
    undated: visits.filter((v) => !/^\d{4}-\d{2}-\d{2}$/.test(v.date)).length,
    /** Уроки не сотрудников: только для ссылки «Не сотрудники» и листа Excel, ни в какие итоги не входят. */
    nonStaff: visits
      .filter((v) => isNonStaff(v))
      .map((v) => ({ ...v, nonStaff: true })),
  };
}
/** Ambiguous repeats are never silently paired to an arbitrary lesson. */
export function pairedSelf(
  visit: ReportVisit,
  rows: ReportVisit[],
): ReportVisit | undefined {
  const observations = rows.filter(
    (v) =>
      !v.self &&
      (visit.pairKey ? v.pairKey === visit.pairKey : v.id === visit.id),
  );
  const ids = new Set(observations.map((v) => v.id));
  const selves = rows.filter(
    (v) =>
      v.self &&
      (v.linkedLessonId != null
        ? ids.has(v.linkedLessonId)
        : Boolean(visit.pairKey && v.pairKey === visit.pairKey)),
  );
  return selves.length === 1 && observations.length ? selves[0] : undefined;
}
export function scoreGroups(
  rows: ReportVisit[],
): { max: number; mean: number; count: number }[] {
  const groups = new Map<number, number[]>();
  for (const row of rows)
    if (row.score.total != null)
      groups.set(row.score.max, [
        ...(groups.get(row.score.max) || []),
        row.score.total,
      ]);
  return [...groups]
    .sort(([a], [b]) => b - a)
    .map(([max, values]) => ({
      max,
      mean: mean(values)!,
      count: values.length,
    }));
}
export function scoreGroupText(rows: ReportVisit[]): string {
  if (!rows.length) return "Нет данных";
  const groups = scoreGroups(rows);
  return groups.length
    ? groups
        .map(
          (g) =>
            `${g.mean.toLocaleString("ru", { maximumFractionDigits: 1 })} из ${g.max} (n=${g.count})`,
        )
        .join("; ")
    : "Итог не сформирован";
}
export function sortReportTeachers(rows: ReportTeacher[]): ReportTeacher[] {
  return [...rows].sort((a, b) => {
    const aa = scoreGroups(a.visits.filter((v) => !v.self)),
      bb = scoreGroups(b.visits.filter((v) => !v.self));
    if (aa.length === 1 && bb.length === 1)
      return (
        bb[0].max - aa[0].max ||
        bb[0].mean - aa[0].mean ||
        a.name.localeCompare(b.name, "ru")
      );
    if (aa.length !== bb.length) return bb.length - aa.length;
    return a.name.localeCompare(b.name, "ru");
  });
}

export function lessonObservations(rows: ReportVisit[]): ReportVisit[] {
  const groups = new Map<string, ReportVisit[]>();
  for (const row of rows.filter((r) => !r.self)) {
    const key = row.pairKey || `unidentified:${row.id}`;
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups.values()].map((group) => {
    const first = group[0],
      sameMax =
        group.every((v) => v.score.max === first.score.max) &&
        group.every((v) =>
          v.score.items.every(
            (i) =>
              i.na === first.score.items.find((f) => f.code === i.code)?.na,
          ),
        );
    const items = first.score.items.map((item) => {
      const matches = group.map(
        (v) => v.score.items.find((i) => i.code === item.code)!,
      );
      const consistentNA = matches.every((i) => i.na === item.na);
      const exactValue =
        consistentNA && matches.every((i) => i.value != null)
          ? exactMean(matches.map((i) => exactNumber(i.exactValue ?? i.value!)))
          : null;
      const value = exactValue ? numberOf(exactValue) : null;
      const signalValues = matches.filter(i => i.value != null && !i.na && i.method !== "form_minimum");
      const signalValue = mean(signalValues.map(i => i.value));
      return {
        ...item,
        value,
        signalValue,
        exactValue: exactValue ? serializeFraction(exactValue) : undefined,
        na: consistentNA && item.na,
        status:
          value == null && !item.na
            ? matches.find((i) => i.value == null && !i.na)?.status ||
              "missing_answer"
            : item.status,
        reason:
          value == null && !item.na
            ? "Не все наблюдения оценены одинаково применимым пунктом"
            : item.reason,
      };
    });
    const totalExact = group.every((v) => v.score.total != null)
      ? exactMean(
          group.map((v) => {
            const total = exactNumber(v.score.exactTotal ?? v.score.total!);
            return sameMax ? total : scaleFraction(total, 100, v.score.max);
          }),
        )
      : null;
    const missing = items
      .filter((i) => !i.na && i.value == null)
      .map((i) => i.code);
    return {
      ...first,
      observations: group,
      visitor: [...new Set(group.map((v) => v.visitor))].join("; "),
      rating: mean(group.map((v) => v.rating)),
      ratingOriginal: [
        ...new Set(group.map((v) => v.ratingOriginal).filter(Boolean)),
      ].join("; "),
      ratingMapped: [
        ...new Set(group.map((v) => v.ratingMapped).filter(Boolean)),
      ].join("; "),
      score: {
        ...first.score,
        items,
        missing,
        subtotal: items.reduce((sum, i) => sum + (i.value ?? 0), 0),
        max: sameMax ? first.score.max : 100,
        mixedApplicability: !sameMax,
        total: totalExact ? numberOf(totalExact) : null,
        exactTotal: totalExact ? serializeFraction(totalExact) : undefined,
      },
    };
  });
}

export function selfMatchReport(rows: ReportVisit[]) {
  const observations = lessonObservations(rows);
  return rows
    .filter((r) => r.self)
    .map((self) => {
      const confirmed =
        self.linkedLessonId != null
          ? observations.find(
              (o) =>
                o.id === self.linkedLessonId ||
                Boolean(
                  o.pairKey &&
                    rows.some(
                      (v) =>
                        !v.self &&
                        v.id === self.linkedLessonId &&
                        v.pairKey === o.pairKey,
                    ),
                ),
            )
          : undefined;
      const exact = self.pairKey
        ? observations.filter((o) => o.pairKey === self.pairKey)
        : [];
      const duplicates = rows.filter(
        (r) => r.self && self.pairKey && r.pairKey === self.pairKey,
      );
      const teacher = observations.filter(
        (o) => o.teacherKey === self.teacherKey,
      );
      const closest = teacher
        .map((o) => ({
          id: o.id,
          date: o.date,
          className: o.className,
          subject: o.subject,
          mismatches: [
            o.date !== self.date ? "дата" : "",
            reportClassKey(o.className) !== reportClassKey(self.className)
              ? "класс"
              : "",
            norm(o.subject) !== norm(self.subject) ? "предмет" : "",
          ].filter(Boolean),
        }))
        .sort((a, b) => a.mismatches.length - b.mismatches.length);
      const min = closest[0]?.mismatches.length;
      const candidates = closest.filter((c) => c.mismatches.length === min);
      const reason = confirmed
        ? self.linkMethod === "teacher_date"
          ? "Привязан по учителю и дате"
          : "Связь подтверждена"
        : !self.pairKey
          ? "Не заполнены дата, учитель, класс или предмет"
          : duplicates.length > 1
            ? "Несколько самоанализов одного урока"
            : exact.length === 1
              ? "Сопоставлен"
              : !teacher.length
                ? "Нет урока этого учителя"
                : candidates.length > 1
                  ? `Несколько кандидатов; расхождение: ${[...new Set(candidates.flatMap((c) => c.mismatches))].join(", ")}`
                  : `Расхождение: ${candidates[0]?.mismatches.join(", ")}`;
      return {
        self,
        lesson:
          confirmed ||
          (reason === "Сопоставлен" && self.linkedLessonId == null
            ? exact[0]
            : undefined),
        reason,
        candidates,
      };
    });
}

/** Saved relationships add metadata only; source dates, answers and scores remain untouched. */
export function withSelfAnalysisLinks(
  report: ReturnType<typeof buildLessonReport>,
  links: SavedSelfLink[],
) {
  // Связь ищется в том же списке: самоанализ сотрудника среди уроков сотрудников, не сотрудника среди уроков
  // не сотрудников (ТЗ 25.12.2026); в итоги уроки не сотрудников по-прежнему не входят.
  const linkIn = (list: ReportVisit[]) =>
    list.map((v) => {
      const link = links.find((l) => l.self_response_id === v.id);
      const target =
        link &&
        list.find(
          (t) =>
            t.id === link.lesson_response_id &&
            !t.self &&
            t.teacherKey === v.teacherKey,
        );
      return v.self && target
        ? {
            ...v,
            linkedLessonId: target.id,
            linkMethod: link!.method,
            linkConfirmedAt: link!.confirmed_at,
            linkConfirmedBy: link!.confirmed_by_label,
          }
        : v;
    });
  const visits = linkIn(report.visits);
  const byId = new Map(visits.map((v) => [v.id, v]));
  return {
    ...report,
    visits,
    nonStaff: linkIn(report.nonStaff),
    weekly: report.weekly.map((v) => byId.get(v.id)!),
    teachers: report.teachers.map((t) => ({
      ...t,
      visits: t.visits.map((v) => byId.get(v.id)!),
    })),
  };
}

// ---------- Правка отправленного чек-листа (ТЗ 26.11.2026) ----------

const answerList = (v: LessonVisitAnswerValue | null | undefined): string[] =>
  Array.isArray(v) ? v.map(String) : v == null || v === "" ? [] : [String(v)];

/** Дата посещения ответа (ГГГГ-ММ-ДД) или пусто. */
export function responseVisitDate(row: LessonVisitResponseRow): string {
  const g = row.general || {};
  const raw = String(g.visit_date || g.date || "").slice(0, 10);
  return validLessonDate(raw) ? raw : "";
}

/**
 * Форма правки: те же разделы и вопросы, что у наблюдателя.
 * Версия правил берётся по дате посещения и исходным ответам: у старых чек-листов (до 09.11)
 * варианты и коды пунктов по прежним правилам, плюс «Что я возьму с собой» (10.3).
 * Текущий ответ всегда есть среди вариантов, даже если формулировка формы с тех пор изменилась.
 */
export function responseEditChecklist(
  checklist: LessonVisitChecklistConfig,
  row: LessonVisitResponseRow,
): LessonVisitChecklistConfig & { rubricVersion: string } {
  const source = row.original?.answers ?? row.answers;
  const version = rubricVersionFor(checklist, source, responseVisitDate(row));
  if (version === RUBRIC_ONLINE_VERSION) {
    // Онлайн-чек-лист правится по онлайн-форме; текущий ответ остаётся среди вариантов.
    const keep = (q: ChecklistQuestion): ChecklistQuestion => {
      const options = q.options || [];
      const other = getOtherOptionLabel(q);
      const extra = answerList(row.answers[q.id]).filter(
        (v) => q.type !== "text" && !options.includes(v) && !(other && v.startsWith(`${other}:`)),
      );
      return { ...q, options: [...options, ...extra] };
    };
    const sections = (checklist.onlineSections || []).map((sec) => ({
      ...sec,
      questions: sec.questions.map(keep),
    }));
    return { ...checklist, sections, legacyQuestions: [], rubricVersion: version };
  }
  const v41 = version === RUBRIC_V41_VERSION;
  const oldCriteria = new Map(
    (rubric as unknown as Rubric).criteria.map((c) => [c.code, c]),
  );
  const answered = (id: string) =>
    answerList(row.answers[id]).length > 0 || answerList(source[id]).length > 0;
  const adjust = (q: ChecklistQuestion): ChecklistQuestion => {
    let options = q.options || [];
    let type = q.type;
    let code = q.code;
    if (!v41) {
      code = q.legacyCode ?? q.code;
      const c = oldCriteria.get(code);
      if (c?.options?.length && q.type !== "text") {
        options = c.options.map((o) => o.label);
        type = c.answer_mode === "multiple" ? "checkbox" : "radio";
      }
    }
    if (q.type !== "text" && Array.isArray(row.answers[q.id])) type = "checkbox";
    const other = getOtherOptionLabel({ ...q, options });
    const extra = answerList(row.answers[q.id]).filter(
      (v) =>
        q.type !== "text" &&
        !options.includes(v) &&
        !(other && v.startsWith(`${other}:`)),
    );
    return { ...q, code, type, options: [...options, ...extra] };
  };
  const sections = checklist.sections.map((sec) => ({
    ...sec,
    // Пункт, которого не было в прежней форме (11.1), у старого чек-листа показываем, только если он заполнен.
    questions: sec.questions
      .filter((q) => v41 || q.legacyCode || answered(q.id))
      .map(adjust),
  }));
  const legacy = (checklist.legacyQuestions || []).filter(
    (q) => !v41 || answered(q.id),
  );
  if (legacy.length && sections.length) {
    const last = sections[sections.length - 1];
    sections[sections.length - 1] = {
      ...last,
      questions: [...last.questions, ...legacy.map(adjust)],
    };
  }
  return { ...checklist, sections, legacyQuestions: [], rubricVersion: version };
}

/** Значения для формы: «Другое: текст» раскладывается на вариант и поле уточнения, как у наблюдателя. */
export function responseEditInitial(
  editChecklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
): { answers: Record<string, LessonVisitAnswerValue>; otherTexts: Record<string, string> } {
  const out: Record<string, LessonVisitAnswerValue> = { ...answers };
  const otherTexts: Record<string, string> = {};
  for (const q of editChecklist.sections.flatMap((s) => s.questions)) {
    const other = getOtherOptionLabel(q);
    if (!other) continue;
    const split = (v: string) => {
      if (v.startsWith(`${other}:`)) {
        otherTexts[q.id] = v.slice(other.length + 1).trim();
        return other;
      }
      return v;
    };
    const v = answers[q.id];
    if (Array.isArray(v)) out[q.id] = v.map(split);
    else if (typeof v === "string") out[q.id] = split(v);
  }
  return { answers: out, otherTexts };
}

/** Что меняется: только пункты, где ответ стал другим (порядок как в форме). */
export function responseEditChanges(
  editChecklist: LessonVisitChecklistConfig,
  before: LessonVisitResponseRow["answers"],
  draft: Record<string, LessonVisitAnswerValue>,
  otherTexts: Record<string, string>,
): { id: string; code: string; title: string; before: string; after: string; value: LessonVisitAnswerValue }[] {
  const prepared = prepareLessonVisitAnswersForSubmit(editChecklist, draft, otherTexts);
  const out = [];
  for (const q of editChecklist.sections.flatMap((s) => s.questions)) {
    const a = answerList(before[q.id]);
    const b =
      q.type === "text"
        ? answerList(String(prepared[q.id] ?? "").trim())
        : answerList(prepared[q.id]);
    if (a.length === b.length && a.every((v, i) => v === b[i])) continue;
    out.push({
      id: q.id,
      code: q.code,
      title: q.text,
      before: a.join("; "),
      after: b.join("; "),
      value: (q.type === "checkbox" || q.allowMultiple ? b : (b[0] ?? "")) as LessonVisitAnswerValue,
    });
  }
  return out;
}

/** Ответы с правками истории по шагам: [исходная версия, после правки 1, ...]. */
export function responseEditVersions(
  row: LessonVisitResponseRow,
): { entry: LessonVisitResponseEditEntry | null; answers: LessonVisitResponseRow["answers"] }[] {
  const history = row.edit_history || [];
  let current: LessonVisitResponseRow["answers"] = { ...(row.original?.answers ?? row.answers) };
  const out: { entry: LessonVisitResponseEditEntry | null; answers: LessonVisitResponseRow["answers"] }[] = [
    { entry: null, answers: current },
  ];
  for (const entry of history) {
    current = { ...current };
    for (const c of entry.changes) {
      if (c.after == null || (Array.isArray(c.after) ? !c.after.length : c.after === "")) delete current[c.id];
      else current[c.id] = c.after;
    }
    out.push({ entry, answers: current });
  }
  return out;
}

/**
 * Итоги до и после правки: чек-лист, урок (все наблюдатели этого урока) и средний итог учителя.
 * Считает тот же отчёт, что и экраны аналитики, поэтому исключения 4.1 и версия правил те же.
 */
export function responseEditImpact(
  responses: LessonVisitResponseRow[],
  responseId: number,
  answers: LessonVisitResponseRow["answers"],
  checklist: LessonVisitChecklistConfig,
  directory: LessonVisitDirectory,
  now = new Date(),
) {
  const target = responses.find((r) => r.id === responseId);
  if (!target) return null;
  const replaced = responses.map((r) => (r.id === responseId ? { ...r, answers } : r));
  const measure = (rows: LessonVisitResponseRow[]) => {
    const report = buildLessonReport(rows, checklist, directory, now);
    const visit = report.visits.find((v) => v.id === responseId);
    if (!visit) return null;
    const teacherVisits = report.visits.filter((v) => v.teacherKey === visit.teacherKey);
    const lesson = lessonObservations(
      teacherVisits.filter((v) => v.id === visit.id || (visit.pairKey && v.pairKey === visit.pairKey)),
    ).find((l) => l.id === visit.id || (visit.pairKey && l.pairKey === visit.pairKey));
    return { visit, lesson: lesson ?? null, teacherVisits };
  };
  return { before: measure(responses), after: measure(replaced) };
}

// ---------- Чек-лист тьютора: онлайн-урок (09.12.2026) ----------

type TutorCriterion = {
  code: string;
  label: string;
  max_score: number;
  options: { id: string; label: string }[];
  answer_map: Record<string, number | string>;
};
type RubricLevel = { name: string; lower_inclusive: number; upper_exclusive?: number };

export const TUTOR_RUBRIC_VERSION = rubricV41.tutor.rubric_version;

export type TutorScoreItem = {
  code: string;
  title: string;
  answer: string;
  value: number | null;
  max: number;
  na: boolean;
};
export type TutorScore = {
  items: TutorScoreItem[];
  points: number;
  /** Сумма максимумов учитываемых пунктов («оценить невозможно» не учитывается). */
  max: number;
  /** Итог в % от max; null, если не на все пункты есть ответ или все пункты не учитываются. */
  percent: number | null;
  level: string | null;
};

/** Уровень по % от максимума, те же границы, что в чек-листе урока. */
export function scoreLevelName(percent: number | null): string | null {
  if (percent == null) return null;
  const levels = rubricV41.levels as RubricLevel[];
  const share = percent / 100;
  const found = levels.find(
    (l) => share >= l.lower_inclusive && (l.upper_exclusive == null || share < l.upper_exclusive),
  );
  return found?.name ?? levels[levels.length - 1]?.name ?? null;
}

/**
 * Итог чек-листа тьютора: 1.1 и 1.2 до 4, 1.3 и 1.4 до 2, всего 12; «оценить невозможно» не учитывается.
 * Результат тьютора не входит в итог урока и среднее учителя: этот расчёт нигде, кроме таблицы тьютора, не используется.
 */
export function tutorScore(
  checklist: LessonVisitChecklistConfig,
  answers: LessonVisitResponseRow["answers"],
): TutorScore {
  const questions = checklist.sections.flatMap((s) => s.questions || []);
  const items = (rubricV41.tutor.criteria as unknown as TutorCriterion[]).map((c): TutorScoreItem => {
    const q = questions.find((x) => x.code === c.code);
    const raw = q ? answers[q.id] : undefined;
    const answer = Array.isArray(raw) ? raw.join("; ") : String(raw ?? "");
    const option = c.options.find((o) => optionMatches(o.label, answer));
    const score = option ? c.answer_map[option.id] : undefined;
    return {
      code: c.code,
      title: q?.text || c.label,
      answer,
      value: typeof score === "number" ? score : null,
      max: c.max_score,
      na: score === "not_applicable",
    };
  });
  const counted = items.filter((i) => !i.na);
  const points = counted.reduce((sum, i) => sum + (i.value ?? 0), 0);
  const max = counted.reduce((sum, i) => sum + i.max, 0);
  const complete = counted.every((i) => i.value != null);
  const percent = complete && max > 0 ? Math.round((points / max) * 1000) / 10 : null;
  return { items, points, max, percent, level: scoreLevelName(percent) };
}

export type TutorRecord = {
  id: number;
  date: string;
  className: string;
  subject: string;
  teacher: string;
  tutor: string;
  format: string;
  recording: boolean;
  lessonNumber: string;
  studentCount: string;
  recordLink: string;
  module: string;
  remarks: string;
  score: TutorScore;
};

/** Строки таблицы чек-листов тьютора: ФИО педагога по справочнику, иначе как записано. */
export function tutorRecords(
  rows: LessonVisitResponseRow[],
  checklist: LessonVisitChecklistConfig,
  directory: LessonVisitDirectory,
): TutorRecord[] {
  const remarksQuestion = checklist.sections.flatMap((s) => s.questions || []).find((q) => q.type === "text");
  return rows
    .map((row) => {
      const g = row.general || {};
      const get = (key: string) => String(g[key] ?? "").trim();
      const teacherId = get("teacher_id");
      const teacher =
        [...directory.teachers, ...(directory.retiredTeachers || [])].find((t) => t.id === teacherId)?.name ||
        get("teacher_name") ||
        (/^teacher_\d+$/.test(teacherId) ? "" : teacherId);
      const remarks = remarksQuestion ? row.answers[remarksQuestion.id] : undefined;
      return {
        id: row.id,
        date: responseVisitDate(row),
        className: get("class_name"),
        subject: get("subject"),
        teacher,
        tutor: get("tutor_name"),
        format: get("visit_format"),
        recording: isRecordingVisitFormat(get("visit_format")),
        lessonNumber: get("lesson_number"),
        studentCount: get("student_count"),
        recordLink: get("lesson_record_link"),
        module: get("lesson_module"),
        remarks: Array.isArray(remarks) ? remarks.join("; ") : String(remarks ?? ""),
        score: tutorScore(checklist, row.answers),
      };
    })
    .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

/** Фильтр таблицы тьютора: даты включительно, класс точным совпадением. */
export function filterTutorRecords(
  records: TutorRecord[],
  filter: { from?: string; to?: string; className?: string },
): TutorRecord[] {
  return records.filter(
    (r) =>
      (!filter.from || (r.date && r.date >= filter.from)) &&
      (!filter.to || (r.date && r.date <= filter.to)) &&
      (!filter.className || r.className === filter.className),
  );
}

/** Лист Excel «Чек-листы тьютора»: баллы по пунктам, итог, уровень и замечания. */
export function tutorExcelRows(records: TutorRecord[]): Array<Array<string | number>> {
  const codes = (rubricV41.tutor.criteria as unknown as TutorCriterion[]).map((c) => c.code);
  const head = [
    "Дата",
    "Класс",
    "Предмет",
    "Педагог",
    "Тьютор",
    "Формат",
    "№ урока",
    "Обучающихся",
    ...codes.map((c) => `${c} балл`),
    "Баллы",
    "Максимум",
    "Итог, %",
    "Уровень",
    "Замечания",
    "Ссылка на запись",
    "Модуль, неделя, занятие",
  ];
  const cell = (i?: TutorScoreItem) => (!i ? "" : i.na ? "н/п" : i.value ?? "");
  return [
    head,
    ...records.map((r) => [
      r.date ? r.date.split("-").reverse().join(".") : "",
      r.className,
      r.subject,
      r.teacher,
      r.tutor,
      r.format,
      r.lessonNumber,
      r.studentCount,
      ...codes.map((c) => cell(r.score.items.find((i) => i.code === c))),
      r.score.points,
      r.score.max,
      r.score.percent ?? "",
      r.score.level ?? "",
      r.remarks,
      r.recordLink,
      r.module,
    ]),
  ];
}
