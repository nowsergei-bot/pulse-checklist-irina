import {
  differenceAtLeast,
  exactMean,
  exactNumber,
  exactSum,
  numberOf,
  scaleFraction,
  type Fraction,
} from "./exactReportMath.ts";
import {
  lessonObservations,
  mean,
  pairedSelf,
  reportPersonKey,
  REPORT_START,
  RUBRIC_ONLINE_VERSION,
  SECTION_NAMES,
  reportClassKey,
  type DirectItem,
  type ReportTeacher,
  type ReportVisit,
  type TutorRecord,
} from "./visitChecklistReport.ts";
import type { LessonVisitDirectory } from "./types.ts";

export const LEVELS = [
  "Очень низкий",
  "Низкий",
  "Средний",
  "Высокий",
  "Очень высокий",
];
export const LEVEL_COLORS = [
  "#CA4638",
  "#E98932",
  "#E7B522",
  "#79AF54",
  "#2C7D55",
];
/**
 * Плашки уровней (Ира, 08.12): рамка 2px в цвете уровня, светлый фон того же оттенка, текст в тёмном оттенке.
 * Столбики и полосы остаются сплошной заливкой LEVEL_COLORS.
 */
export const LEVEL_CELLS = [
  { border: "#CA4638", bg: "#FBEDEB", ink: "#A8362A" },
  { border: "#E98932", bg: "#FDF1E6", ink: "#A85A14" },
  { border: "#E7B522", bg: "#FCF6E0", ink: "#7A5D06" },
  { border: "#79AF54", bg: "#EEF6E9", ink: "#3F7522" },
  { border: "#2C7D55", bg: "#E5F1EB", ink: "#1F5C3E" },
];
/** Стиль плашки уровня; предварительный итог: пунктирная рамка. */
export function levelCellStyle(i: number, preliminary = false) {
  const c = LEVEL_CELLS[i];
  return {
    backgroundColor: c.bg,
    color: c.ink,
    border: `2px ${preliminary ? "dashed" : "solid"} ${c.border}`,
  };
}
/**
 * Вторая плашка «наблюдатель: …» (Ира, 09.12): те же цвета уровней, но контур без заливки,
 * чтобы не путать с уровнем по баллам.
 */
export function levelOutlineStyle(i: number) {
  const c = LEVEL_CELLS[i];
  return {
    backgroundColor: "transparent",
    color: c.ink,
    border: `2px solid ${c.border}`,
  };
}
/**
 * Индекс в LEVELS по оценке наблюдателя «Общая оценка урока» (1…5; 12.1, онлайн 11.1, в старых 10.1).
 * У урока с несколькими наблюдателями приходит среднее: округляем до ближайшего уровня.
 * Старые ответы сопоставляются как раньше: «низкий» → «очень низкий», «ниже среднего» → «низкий».
 */
export function observerRatingIndex(rating: number | null | undefined): number {
  if (rating == null || !Number.isFinite(rating)) return -1;
  return Math.min(LEVELS.length - 1, Math.max(0, Math.round(rating) - 1));
}
/**
 * Подписи плашек посещения или урока: «по баллам: высокий» и «наблюдатель: средний».
 * Без оценки наблюдателя (и у самоанализа) вторая подпись не нужна.
 */
export function visitLevelLabels(visit: ReportVisit): string[] {
  const out: string[] = [];
  const score = effectiveLevelIndex(visit),
    limit = levelLimitCodes(visit);
  if (score >= 0)
    out.push(
      `по баллам: ${LEVELS[score].toLocaleLowerCase("ru")}${limit.length ? ` (ограничен: ${limit.join(", ")})` : ""}`,
    );
  if (observerLessonIndex(visit) >= 0) out.push(observerSummaryText(visitObserverLevels(visit)));
  return out;
}

/** Оценки наблюдателей урока (или одного чек-листа) по порядку наблюдений; -1 без оценки. Самоанализ без оценки. */
export function visitObserverLevels(visit: ReportVisit): number[] {
  if (visit.self) return [];
  const observations = visit.observations?.length ? visit.observations : [visit];
  return observations.filter((v) => !v.self).map((v) => observerRatingIndex(v.rating));
}

/** Плашка наблюдателя у урока, как в PDF «Отчёт по уроку» (ТЗ 25.12.2026): самая низкая оценка; -1 без оценок. */
export function observerLessonIndex(visit: ReportVisit): number {
  const rated = visitObserverLevels(visit).filter((i) => i >= 0);
  return rated.length ? Math.min(...rated) : -1;
}

/** Excel «Оценка наблюдателя» урока: «Средний (высокий, средний)», если оценки разные; иначе одно слово. */
export function observerLessonCell(visit: ReportVisit): string {
  const lowest = observerLessonIndex(visit);
  if (lowest < 0) return "";
  const text = observerSummaryText(visitObserverLevels(visit)).replace(/^наблюдатель: /, "");
  return text.charAt(0).toLocaleUpperCase("ru") + text.slice(1);
}

/**
 * Ограничитель уровня (ТЗ Иры 09.12.2026): если в чек-листе отмечен хотя бы один вариант из списка,
 * уровень чек-листа не выше «среднего». Баллы и доля не меняются. Единственное место списка пунктов:
 * варианты сравниваются по началу текста без регистра и кавычек (формы 4.1, до 09.11 и онлайн).
 * Пункт, который не учитывается (4.2 при наблюдателе с другой кафедры, «не оцениваю»), не ограничивает.
 */
export const LEVEL_LIMIT: {
  enabled: boolean;
  /** Самый высокий уровень при сработавшем ограничителе (индекс в LEVELS: 2 = «Средний»). */
  maxLevel: number;
  items: Record<string, string[]>;
} = {
  enabled: true,
  maxLevel: 2,
  items: {
    "6.2": ["вовлечена только часть класса", "массовое отсутствие вовлечённости"],
    "9.3": ["атмосфера на уроке не создана", "психологический комфорт отсутствует"],
    "9.1": ["учитель некорректно обращается к учащимся"],
    "4.2": ["допускает предметные ошибки"],
    // Дисциплина есть только в форме 4.1 (Ира, 09.12.2026).
    "11.1": ["недопустимое поведение"],
  },
};
const limitText = (text: string) =>
  text
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/["«»“”„]/g, "")
    .replace(/\s+/g, " ")
    .trim();
/** Пункты ограничителя, сработавшие в одном чек-листе. */
function checklistLimitCodes(visit: ReportVisit): string[] {
  if (!LEVEL_LIMIT.enabled || visit.self) return [];
  const out: string[] = [];
  for (const [code, variants] of Object.entries(LEVEL_LIMIT.items)) {
    const item = visit.score.items.find((i) => i.code === code);
    // Пункт без баллов (11.1 «Дисциплина») берётся из ответов формы.
    const answer = item ? (item.na ? "" : item.answer) : visit.answersByCode?.[code] || "";
    if (!answer) continue;
    // Ответ с несколькими отметками (старая 9.1) приходит через «; ».
    const answers = answer.split(/;\s*/).map(limitText);
    if (variants.some((v) => answers.some((a) => a.startsWith(limitText(v)))))
      out.push(code);
  }
  return out;
}
/** Сработавшие пункты ограничителя у чек-листа или урока (у урока: хотя бы у одного наблюдателя). */
export function levelLimitCodes(visit: ReportVisit): string[] {
  const codes = new Set(
    (visit.observations || [visit]).flatMap(checklistLimitCodes),
  );
  return Object.keys(LEVEL_LIMIT.items).filter((c) => codes.has(c));
}
/** Уровень по баллам с учётом ограничителя (индекс в LEVELS; -1, если итога нет). */
export function effectiveLevelIndex(visit: ReportVisit): number {
  const i = levelIndex(scorePercent(visit) ?? preliminaryPercent(visit));
  return i >= 0 && levelLimitCodes(visit).length
    ? Math.min(i, LEVEL_LIMIT.maxLevel)
    : i;
}
export type ObserverMismatch = {
  visit: ReportVisit;
  /** Уровень по баллам с учётом ограничителя. */
  score: number;
  /** Оценка наблюдателя (индекс в LEVELS). */
  observer: number;
};
/**
 * Расхождение от одного уровня в любую сторону: оценка наблюдателя и уровень его чек-листа.
 * У урока проверяется каждый наблюдатель.
 */
export function observerMismatches(visit: ReportVisit): ObserverMismatch[] {
  if (visit.self) return [];
  return (visit.observations || [visit]).flatMap((v) => {
    const observer = observerRatingIndex(v.rating),
      score = effectiveLevelIndex(v);
    return observer >= 0 && score >= 0 && observer !== score
      ? [{ visit: v, score, observer }]
      : [];
  });
}
const lower = (i: number) => LEVELS[i].toLocaleLowerCase("ru");
/** Подпись значка расхождения: «расхождение: по баллам высокий, наблюдатель средний». */
export function mismatchText(visit: ReportVisit): string {
  const list = observerMismatches(visit);
  const several = (visit.observations?.length || 1) > 1;
  return list
    .map(
      (m) =>
        `расхождение${several ? ` (${shortName(m.visit.visitor)})` : ""}: по баллам ${lower(m.score)}, наблюдатель ${lower(m.observer)}`,
    )
    .join("; ");
}
/**
 * Строка «расхождение» по направлению (Ира, 10.12.2026): наблюдатель ниже уровня по баллам — красным со значком,
 * выше — нейтральным серым без значка. Тексты как в mismatchText.
 */
export function mismatchByDirection(visit: ReportVisit): { lower: string; higher: string } {
  const list = observerMismatches(visit);
  const several = (visit.observations?.length || 1) > 1;
  const text = (m: ObserverMismatch) =>
    `расхождение${several ? ` (${shortName(m.visit.visitor)})` : ""}: по баллам ${lower(m.score)}, наблюдатель ${lower(m.observer)}`;
  return {
    lower: list.filter((m) => m.observer < m.score).map(text).join("; "),
    higher: list.filter((m) => m.observer > m.score).map(text).join("; "),
  };
}
export const DISCREPANCY_NAMES = {
  А: "Общая оценка не совпадает с чек-листом",
  Б: "Наблюдатели разошлись",
  В: "Самоанализ не совпадает с оценкой наблюдателей",
  Г: "Высокая оценка при пассивном классе или без обратной связи",
};
export const SHORT_TITLES: Record<string, string> = {
  "1.1": "Готовность к уроку",
  "2.1": "Кто сформулировал цели",
  "2.2": "Соответствие целей теме",
  "2.3": "Понятность целей ученикам",
  "3.1": "Соответствие содержания целям и программе",
  "3.2": "Структура урока",
  "3.3": "Темп урока",
  "3.5": "Межпредметные связи",
  "3.6": "Дифференциация",
  "3.8": "Домашнее задание",
  "4.1": "Доступность материала",
  "4.2": "Владение предметным содержанием",
  "5.1": "Обратная связь",
  "5.2": "Рефлексия",
  "5.3": "Контроль усвоения",
  "6.2": "Вовлечённость",
  "7.1": "Воспитательный потенциал",
  "8.2": "Наглядные материалы",
  "9.1": "Характер педагогического общения",
  "9.3": "Психологический климат",
};
/**
 * «Фамилия Имя Отчество» → «Фамилия И.О.». Часть в скобках (прежняя фамилия) сохраняется целиком:
 * «Иванова (Петрова) Анна Сергеевна» → «Иванова (Петрова) А.С.».
 */
export function shortName(name: string): string {
  if (name.includes(";")) return name.split(";").map(part => shortName(part.trim())).join(" / ");
  const tokens = name.trim().match(/\([^)]*\)?|[^\s(]+/g) ?? [];
  const brackets = tokens.filter((t) => t.startsWith("("));
  const words = tokens.filter((t) => !t.startsWith("("));
  if (words.length + brackets.length < 2) return name.trim() || "Наблюдатель не указан";
  const initials = words
    .slice(1)
    .map((w) => `${w[0]}.`)
    .join("");
  return [words[0], ...brackets, initials].filter(Boolean).join(" ");
}
function exactPercent(visit: ReportVisit): Fraction | null {
  if (visit.score.total != null && visit.score.max > 0)
    return scaleFraction(
      exactNumber(visit.score.exactTotal ?? visit.score.total),
      100,
      visit.score.max,
    );
  if (
    visit.score.items.some(
      (i) =>
        !i.na &&
        i.value == null &&
        !["missing_answer", "contradiction"].includes(i.status),
    )
  )
    return null;
  const items = visit.score.items.filter((i) => i.value != null && !i.na),
    maximum = items.reduce((n, i) => n + i.max, 0);
  return maximum
    ? scaleFraction(
        exactSum(items.map((i) => exactNumber(i.exactValue ?? i.value!))),
        100,
        maximum,
      )
    : null;
}
export function scorePercent(visit: ReportVisit) {
  const value = visit.score.total != null ? exactPercent(visit) : null;
  return value ? numberOf(value) : null;
}
export function preliminaryPercent(visit: ReportVisit) {
  const value = exactPercent(visit);
  return value ? numberOf(value) : null;
}
export function levelIndex(percent: number | null) {
  return percent == null
    ? -1
    : percent < 40
      ? 0
      : percent < 50
        ? 1
        : percent < 70
          ? 2
          : percent < 85
            ? 3
            : 4;
}
export function displayScore(value: number, maximum = 100) {
  const rounded = Math.round(value);
  return String(
    levelIndex((rounded / maximum) * 100) ===
      levelIndex((value / maximum) * 100)
      ? rounded
      : Math.floor(value * 10 + 1e-9) / 10,
  ).replace(".", ",");
}
/** Equal teacher weights, retaining each full lesson's own available maximum. */
export function schoolAverage(rows: ReportVisit[]) {
  const teachers = new Map<string, Fraction[]>();
  for (const row of lessonObservations(rows)) {
    const p = row.score.total != null ? exactPercent(row) : null;
    if (p)
      teachers.set(row.teacherKey, [
        ...(teachers.get(row.teacherKey) || []),
        p,
      ]);
  }
  const value = exactMean([...teachers.values()].map((v) => exactMean(v)!));
  return value ? numberOf(value) : null;
}
export function eligibleItem(item: DirectItem) {
  return !item.na && (item.signalValue !== undefined
    ? item.signalValue != null
    : item.value != null && item.method !== "form_minimum");
}
export function signalItems(items: DirectItem[]): DirectItem[] {
  return items.filter(eligibleItem).map(item => item.signalValue !== undefined ? {...item, value: item.signalValue} : item);
}
/** Сигнальные оценки для зон роста и подсветки: без пунктов с баллом по отметке формы. */
export function attentionSignalItems(items: DirectItem[]): DirectItem[] {
  return signalItems(items).filter((i) => !FORM_BASELINE_CODES.includes(i.code));
}
/**
 * «Зоны роста» на «Сводке»: все оценённые пункты от самого слабого среднего % от максимума к более сильным,
 * без порога; на странице показываются первые пять. Пункты по отметке формы (3.5, 5.2, 5.3) не входят.
 */
export function growthCriteria<
  T extends { code: string; percent: number | null },
>(criteria: T[]): T[] {
  return criteria
    .filter((c) => !FORM_BASELINE_CODES.includes(c.code) && c.percent != null)
    .sort(
      (a, b) =>
        a.percent! - b.percent! ||
        a.code.localeCompare(b.code, "ru", { numeric: true }),
    );
}
/** Подсветка блока: % от максимума по сигнальным оценкам уроков; null, если оценивать нечего. */
export function blockAttentionPercent(blocks: DirectItem[][]): number | null {
  const items = blocks.flatMap(attentionSignalItems);
  const maximum = items.reduce((n, i) => n + i.max, 0);
  return maximum ? (items.reduce((n, i) => n + i.value!, 0) / maximum) * 100 : null;
}
export function losses(visit: ReportVisit) {
  return signalItems(visit.score.items)
    .filter((i) => i.value! < i.max)
    .sort(
      (a, b) =>
        b.max - b.value! - (a.max - a.value!) ||
        a.code.localeCompare(b.code, "ru", { numeric: true }),
    )
    .slice(0, 3);
}
export function itemText(item: DirectItem) {
  return `${item.code} ${SHORT_TITLES[item.code] || item.title}: ${item.value?.toLocaleString("ru")} из ${item.max}`;
}
export type Discrepancy = {
  key: string;
  type: keyof typeof DISCREPANCY_NAMES;
  lesson: ReportVisit;
  participants: ReportVisit[];
  description: string;
  preliminary: boolean;
  direction?: "выше" | "ниже";
};
function describe(v: ReportVisit) {
  const label = LEVELS[effectiveLevelIndex(v)],
    limit = levelLimitCodes(v);
  const value = v.score.total ?? v.score.subtotal;
  return `${v.self ? "Самоанализ" : shortName(v.visitor)}: ${displayScore(value, v.score.max)}, ${label?.toLocaleLowerCase("ru") || "уровень не определён"}${limit.length ? ` (уровень ограничен: ${limit.join(", ")})` : ""} (общая оценка: ${v.ratingMapped.toLocaleLowerCase("ru") || "не выбрана"})`;
}
/** Flags are annotations; they never mutate scores or the support selection. */
export function discrepancies(
  rows: ReportVisit[],
  allRows = rows,
): Discrepancy[] {
  const output: Discrepancy[] = [];
  for (const lesson of lessonObservations(rows)) {
    const observations = rows.filter(
      (v) =>
        !v.self &&
        (lesson.pairKey ? v.pairKey === lesson.pairKey : v.id === lesson.id),
    );
    const add = (
      type: Discrepancy["type"],
      participants: ReportVisit[],
      description = participants.map(describe).join(" / "),
      direction?: Discrepancy["direction"],
    ) =>
      output.push({
        key: `${lesson.id}:${type}:${participants.map((v) => v.id).join(":")}`,
        type,
        lesson,
        participants,
        description,
        preliminary: participants.some((v) => v.score.total == null),
        direction,
      });
    for (const v of observations) {
      // С 09.12.2026 расхождение от одного уровня; уровень по баллам с учётом ограничителя.
      const [m] = observerMismatches(v);
      if (m) add("А", [v], undefined, m.observer > m.score ? "выше" : "ниже");
      if (LEVELS.indexOf(v.ratingMapped) >= 3) {
        const grounds = v.score.items.filter(
          (i) =>
            i.status === "scored" &&
            i.value != null &&
            ((i.code === "6.2" && i.value <= 3) ||
              (i.code === "5.1" && i.value === 0)),
        );
        if (grounds.length)
          add(
            "Г",
            [v],
            `${shortName(v.visitor)}: общая оценка ${v.ratingMapped.toLocaleLowerCase("ru")}; ${grounds.map((i) => `${(SHORT_TITLES[i.code] || i.title).toLocaleLowerCase("ru")} ${i.value} из ${i.max}`).join("; ")}`,
          );
      }
    }
    for (let a = 0; a < observations.length; a++)
      for (let b = a + 1; b < observations.length; b++) {
        const left = observations[a],
          right = observations[b],
          p = scorePercent(left) ?? preliminaryPercent(left),
          q = scorePercent(right) ?? preliminaryPercent(right);
        const x = LEVELS.indexOf(left.ratingMapped),
          y = LEVELS.indexOf(right.ratingMapped);
        if (
          (p != null &&
            q != null &&
            differenceAtLeast(exactPercent(left)!, exactPercent(right)!, 15)) ||
          (x >= 0 && y >= 0 && Math.abs(x - y) >= 2)
        )
          add("Б", [left, right]);
      }
    const self = pairedSelf(lesson, allRows);
    if (self) {
      const a = levelIndex(scorePercent(self) ?? preliminaryPercent(self)),
        b = levelIndex(scorePercent(lesson) ?? preliminaryPercent(lesson));
      if (a >= 0 && b >= 0 && Math.abs(a - b) >= 2)
        add("В", [self, { ...lesson, visitor: "Наблюдатели" }]);
    }
  }
  return output.sort(
    (a, b) =>
      Number(!["А", "Г"].includes(a.type)) -
        Number(!["А", "Г"].includes(b.type)) ||
      b.lesson.date.localeCompare(a.lesson.date) ||
      a.key.localeCompare(b.key),
  );
}
export function pageRows<T>(rows: T[], page: number, size: number | "all") {
  return size === "all" ? rows : rows.slice((page - 1) * size, page * size);
}

export function fullLessonCount(count: number) {
  const last = count % 10,
    two = count % 100;
  return `${count} ${two >= 11 && two <= 14 ? "полных уроков" : last === 1 ? "полный урок" : last >= 2 && last <= 4 ? "полных урока" : "полных уроков"}`;
}

export function teacherResultGroups(
  teachers: {
    key: string;
    name: string;
    department: string;
    rows: ReportVisit[];
  }[],
) {
  const groups = new Map<
    string,
    {
      title: string;
      preliminary: boolean;
      rows: {
        key: string;
        name: string;
        department: string;
        percent: number | null;
        value: number | null;
        maximum: number;
        count: number;
        rank: number | null;
      }[];
    }
  >();
  for (const teacher of teachers) {
    const byGroup = new Map<string, ReportVisit[]>();
    for (const visit of lessonObservations(teacher.rows)) {
      const partial = visit.score.total == null;
      const applicable = visit.score.items.filter(
        (i) => eligibleItem(i) || (i.value != null && !i.na),
      );
      const partialMaximum = applicable.reduce((n, i) => n + i.max, 0);
      // Одна строка на учителя (09.12.2026): полные уроки с максимумом 100 и с уменьшенным максимумом вместе.
      const key = !partial
        ? "full"
        : preliminaryPercent(visit) == null
          ? "unfinished"
          : `partial:${partialMaximum}:${applicable
              .map((i) => i.code)
              .sort()
              .join(",")}`;
      byGroup.set(key, [...(byGroup.get(key) || []), visit]);
    }
    if (!teacher.rows.length) byGroup.set("unvisited", []);
    for (const [key, visits] of byGroup) {
      const preliminary = key.startsWith("partial:");
      const percent = mean(
        visits.map((v) =>
          preliminary ? preliminaryPercent(v) : scorePercent(v),
        ),
      );
      const sameMaximum =
        visits.length &&
        visits.every(
          (v) =>
            v.score.max === visits[0].score.max && !v.score.mixedApplicability,
        );
      const maximum = preliminary
        ? visits[0].score.items
            .filter((i) => i.value != null && !i.na)
            .reduce((n, i) => n + i.max, 0)
        : sameMaximum
          ? visits[0].score.max
          : 100;
      const value = percent == null ? null : (percent / 100) * maximum;
      const title =
        key === "full"
          ? "Полные итоги"
          : key === "reduced"
            ? "Итоги с уменьшенным максимумом"
            : key === "unfinished"
              ? "Итог не сформирован"
              : key === "unvisited"
                ? "Учителя без посещений"
                : `Предварительные итоги · ${maximum} баллов оценённой части · пункты ${key.split(":")[2]}`;
      if (!groups.has(key)) groups.set(key, { title, preliminary, rows: [] });
      groups.get(key)!.rows.push({
        key: teacher.key,
        name: teacher.name,
        department: teacher.department,
        percent,
        value,
        maximum,
        count: visits.length,
        rank: null,
      });
    }
  }
  for (const group of groups.values()) {
    group.rows.sort(
      (a, b) =>
        (b.percent ?? -Infinity) - (a.percent ?? -Infinity) ||
        a.name.localeCompare(b.name, "ru"),
    );
    group.rows.forEach((row, i) => {
      if (row.percent != null) row.rank = i + 1;
    });
  }
  return [...groups]
    .sort(([a], [b]) => {
      const order = (key: string) =>
        key === "full"
          ? 0
          : key === "reduced"
            ? 1
            : key.startsWith("partial:")
              ? 2
              : key === "unfinished"
                ? 3
                : 4;
      return order(a) - order(b) || a.localeCompare(b, "ru", { numeric: true });
    })
    .map(([key, group]) => ({ key, ...group }));
}

/** Select whole lessons by a matching person, retaining all observations in their score. */
/**
 * Какие уроки видит вкладка аналитики (13.12.2026): онлайн-уроки только во вкладке «Онлайн-уроки»,
 * карточка учителя там тоже по онлайн-урокам; остальные вкладки и карточка учителя считают только очные;
 * «Динамика» и карточка урока берут все.
 */
export function reportFormatFor(opts: {
  view: string;
  teacher?: string | null;
  lessonId?: string | null;
}): "" | "online" | "offline" {
  if (opts.lessonId || opts.view === "dynamics") return "";
  if (opts.view === "online") return "online";
  return "offline";
}

export function selectReportRows(
  rows: ReportVisit[],
  filters: {
    department?: string;
    teacher?: string | null;
    search?: string;
    group?: string;
    /** «offline» очные, «online» онлайн (трансляция и просмотр записи), пусто: все. */
    format?: string;
  },
) {
  const base = rows.filter(
    (v) =>
      (!filters.department || v.department === filters.department) &&
      (!filters.teacher || v.teacherKey === filters.teacher),
  );
  const search = (filters.search || "").toLocaleLowerCase("ru");
  const matches = (v: ReportVisit) =>
    !search ||
    `${v.teacher} ${v.visitor}`.toLocaleLowerCase("ru").includes(search);
  const key = (v: ReportVisit) => v.pairKey || `response:${v.id}`;
  const selected = lessonObservations(base).filter((lesson) => {
    const observations = base.filter((v) => !v.self && key(v) === key(lesson));
    if (!observations.some(matches)) return false;
    // Урок онлайн, если хотя бы одно наблюдение онлайн; поэтому очные и онлайн вместе дают «Все».
    if (filters.format === "online" && !observations.some((v) => v.online)) return false;
    if (filters.format === "offline" && observations.some((v) => v.online)) return false;
    if (filters.group === "full")
      return (
        lesson.score.total != null &&
        lesson.score.max === 100 &&
        !lesson.score.mixedApplicability
      );
    if (filters.group === "reduced")
      return (
        lesson.score.total != null &&
        (lesson.score.max !== 100 || lesson.score.mixedApplicability)
      );
    if (filters.group === "preliminary")
      return lesson.score.total == null && preliminaryPercent(lesson) != null;
    return true;
  });
  const keys = new Set(selected.map(key));
  const ids = new Set(
    base.filter((v) => !v.self && keys.has(key(v))).map((v) => v.id),
  );
  return base.filter((v) =>
    v.self
      ? (v.linkedLessonId != null
          ? ids.has(v.linkedLessonId)
          : keys.has(key(v))) ||
        ((!filters.group || filters.group === "all") &&
          filters.format !== "online" &&
          matches(v))
      : ids.has(v.id),
  );
}

/** Кафедры справочника, которые не входят в охват посещений (администрация, учебная часть). */
export const COVERAGE_EXCLUDED_DEPARTMENT_IDS = ["dept_admin", "dept_academic"];
export const UNIT_NOT_DEFINED = "Подразделение не определено";
export const UNIT_FILTER_NOT_DEFINED = "__none__";

export type CoverageRow = {
  key: string;
  name: string;
  department: string;
  units: string[];
  /** Посещения нет, но за период есть самоанализ. */
  selfOnly: boolean;
};
export type VisitCoverage = {
  visited: number;
  total: number;
  notVisited: CoverageRow[];
};

/**
 * Охват посещений: учителя справочника проекта (без администрации и учебной части),
 * у которых за период есть хотя бы одно наблюдение. Самоанализ посещением не считается.
 * `staffUnits` (ID учителя анкеты → подразделения) может быть пустым: тогда фильтр по подразделению не действует.
 */
/** Учителя для охвата «Посещено учителей»: без онлайн-наблюдений (13.12.2026), самоанализы остаются. */
export function offlineCoverageTeachers<T extends { visits: ReportVisit[] }>(teachers: T[]): T[] {
  return teachers.map((t) => ({ ...t, visits: t.visits.filter((v) => v.self || !v.online) }));
}

export function visitCoverage(
  teachers: { key: string; name: string; department: string; visits: ReportVisit[] }[],
  directory: Pick<LessonVisitDirectory, "teachers">,
  options: {
    from?: string | null;
    to?: string | null;
    department?: string;
    unit?: string;
    staffUnits?: Record<string, string[]>;
  } = {},
): VisitCoverage {
  const excluded = new Set(COVERAGE_EXCLUDED_DEPARTMENT_IDS);
  const unitsByKey = new Map<string, string[]>();
  const rosterKeys = new Set<string>();
  for (const t of directory.teachers) {
    const key = reportPersonKey(t.name);
    if (!key || excluded.has(t.departmentId) || t.coverage === false) continue;
    rosterKeys.add(key);
    unitsByKey.set(key, options.staffUnits?.[t.id] || []);
  }
  const inPeriod = (v: ReportVisit) =>
    (!options.from || v.date >= options.from) &&
    (!options.to || v.date <= options.to);
  let visited = 0;
  let total = 0;
  const notVisited: CoverageRow[] = [];
  for (const teacher of teachers) {
    if (!rosterKeys.has(teacher.key)) continue;
    if (options.department && teacher.department !== options.department)
      continue;
    const units = unitsByKey.get(teacher.key) || [];
    if (options.unit) {
      const match =
        options.unit === UNIT_FILTER_NOT_DEFINED
          ? units.length === 0
          : units.includes(options.unit);
      if (!match) continue;
    }
    total += 1;
    const own = teacher.visits.filter(inPeriod);
    if (own.some((v) => !v.self)) {
      visited += 1;
      continue;
    }
    notVisited.push({
      key: teacher.key,
      name: teacher.name,
      department: teacher.department,
      units,
      selfOnly: own.some((v) => v.self),
    });
  }
  notVisited.sort(
    (a, b) =>
      a.department.localeCompare(b.department, "ru") ||
      a.name.localeCompare(b.name, "ru"),
  );
  return { visited, total, notVisited };
}

/** Все подразделения, найденные у учителей охвата (для выпадающего списка). */
export function coverageUnits(
  directory: Pick<LessonVisitDirectory, "teachers">,
  staffUnits: Record<string, string[]> | undefined,
): string[] {
  const excluded = new Set(COVERAGE_EXCLUDED_DEPARTMENT_IDS);
  const units = new Set<string>();
  for (const t of directory.teachers)
    if (!excluded.has(t.departmentId))
      for (const unit of staffUnits?.[t.id] || []) units.add(unit);
  return [...units].sort((a, b) => a.localeCompare(b, "ru"));
}

/* ---------- Сводка для директора ---------- */

export type DirectorPeriod = "week" | "month" | "year";
export const DIRECTOR_PERIODS: { id: DirectorPeriod; label: string }[] = [
  { id: "week", label: "Неделя" },
  { id: "month", label: "Месяц" },
  { id: "year", label: "Учебный год" },
];

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function mondayOf(date: string): string {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return shiftDate(date, -((day + 6) % 7));
}

/**
 * Границы периода: неделя — последняя завершённая, месяц — последний завершённый календарный
 * месяц (не раньше начала отчёта), год — с начала учебного года по сегодня.
 * Для месяца, который целиком раньше начала отчёта, возвращает null.
 */
export function directorPeriodRange(
  period: DirectorPeriod,
  week: { start: string; end: string; today: string },
): { from: string; to: string } | null {
  if (period === "week") return { from: week.start, to: week.end };
  if (period === "year") return { from: REPORT_START, to: week.today };
  const firstOfThisMonth = `${week.today.slice(0, 7)}-01`;
  const to = shiftDate(firstOfThisMonth, -1);
  const from = `${to.slice(0, 7)}-01`;
  if (to < REPORT_START) return null;
  return { from: from < REPORT_START ? REPORT_START : from, to };
}

/** Недели (пн–вс), по которым стрелками показывается динамика итога; неделя, начавшаяся до начала отчёта, не показывается. */
export function directorWeeks(
  period: DirectorPeriod,
  range: { from: string; to: string },
  week: { start: string },
): { start: string; end: string }[] {
  const weeks: { start: string; end: string }[] = [];
  const first = period === "week" ? shiftDate(week.start, -21) : mondayOf(range.from);
  const last = period === "week" ? week.start : mondayOf(range.to);
  for (let start = first; start <= last; start = shiftDate(start, 7)) {
    const end = shiftDate(start, 6);
    if (start >= REPORT_START) weeks.push({ start, end });
  }
  return weeks;
}

/** Средний итог (учителя поровну) по каждой неделе; период обрезает крайние недели. */
export function weeklyAverages(
  visits: ReportVisit[],
  weeks: { start: string; end: string }[],
  clip?: { from: string; to: string },
): { start: string; end: string; value: number | null }[] {
  return weeks.map(({ start, end }) => {
    const from = clip && clip.from > start ? clip.from : start;
    const to = clip && clip.to < end ? clip.to : end;
    return {
      start,
      end,
      value: schoolAverage(visits.filter((v) => v.date >= from && v.date <= to)),
    };
  });
}
/** По одной неделе на строку: «07.09: 69», «14.09: 72», «21.09: нет данных». */
export function weeklyLines(
  series: { start: string; value: number | null }[],
): string[] {
  return series.map(
    (w) =>
      `${w.start.slice(8, 10)}.${w.start.slice(5, 7)}: ${w.value == null ? "нет данных" : displayScore(w.value)}`,
  );
}
/** Последние недели без данных не показываются; пропуски внутри ряда остаются. */
export function trimTrailingEmptyWeeks<T extends { value: number | null }>(
  series: T[],
): T[] {
  let end = series.length;
  while (end > 0 && series[end - 1].value == null) end -= 1;
  return series.slice(0, end);
}
/** Итоги по неделям одной строкой: «72 → 75 → 73 → 75»; неделя без данных показывается тире. */
export function weeklyScoreLine(
  series: { start: string; value: number | null }[],
): string {
  return series
    .map((w) => (w.value == null ? "—" : displayScore(w.value)))
    .join(" → ");
}
/** Подсказка к строке итогов: даты понедельников и значение каждой недели. */
export function weeklyHint(
  series: { start: string; value: number | null }[],
): string {
  return series.length
    ? `Недели с понедельника\n${weeklyLines(series).join("\n")}`
    : "";
}
/** «07.09: 72 → 14.09: 69,9»: пары «понедельник: итог» через стрелку (для Excel). */
export function weeklyArrows(
  series: { start: string; value: number | null }[],
): string {
  return weeklyLines(series).join(" → ");
}

/** Круглые деления шкалы 0…top: шаг 1, 2, 5, 10, 20, 25, 50… не более пяти делений. */
export function niceAxis(max: number): { top: number; ticks: number[] } {
  const target = Math.max(1, Math.ceil(max));
  let step = 1;
  for (const base of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    step = base;
    if (Math.ceil(target / base) <= 5) break;
  }
  const count = Math.max(1, Math.ceil(target / step));
  return {
    top: count * step,
    ticks: Array.from({ length: count + 1 }, (_, i) => i * step),
  };
}

export type AttentionGroup = "A" | "B" | "C";
export const ATTENTION_GROUP_NAMES: Record<AttentionGroup, string> = {
  A: "Требуют внимания",
  B: "Есть уроки ниже 70",
  // Ира, 12.12.2026: учителя, попавшие в раздел только из-за оценки наблюдателя ниже уровня по баллам.
  C: "Наблюдатель оценил ниже баллов",
};
export const ATTENTION_GROUP_ORDER: AttentionGroup[] = ["A", "B", "C"];
/** «1 урок», «2 урока», «5 уроков», «21 урок». */
export function lessonsRu(count: number): string {
  return `${count} ${pluralRu(count, ["урок", "урока", "уроков"])}`;
}
export function lessonsGenitive(count: number): string {
  const last = count % 10,
    two = count % 100;
  return `${count} ${last === 1 && two !== 11 ? "урока" : "уроков"}`;
}
export function repeatText(fullLessons: number, below70: number): string {
  return fullLessons <= 1
    ? "единичный результат"
    : `ниже порога ${below70} из ${lessonsGenitive(fullLessons)}`;
}

export type AttentionReason = "score" | "observer" | "both";
export const ATTENTION_REASON_NAMES: Record<AttentionReason, string> = {
  score: "по баллам",
  observer: "по оценке наблюдателя",
  both: "по баллам и оценке наблюдателя",
};
export type AttentionInfo = {
  group: AttentionGroup;
  reason: AttentionReason;
  /** Причина словами, одна и та же на всех экранах и в Excel: «по баллам; по оценке наблюдателя: средний; уровень ограничен: 6.2». */
  reasonText: string;
  average: number | null;
  fullLessons: number;
  below70: number;
  repeat: string;
};

/** Оценки 10.1 каждого наблюдателя урока (самоанализ не учитывается) и итог урока по баллам. */
function lessonRatings(rows: ReportVisit[]) {
  const ratings = new Map<string, number[]>();
  for (const row of rows) {
    if (row.self || row.rating == null) continue;
    const key = row.pairKey || `unidentified:${row.id}`;
    ratings.set(key, [...(ratings.get(key) || []), row.rating]);
  }
  return lessonObservations(rows).map((lesson) => ({
    date: lesson.date,
    percent: scorePercent(lesson),
    ratings: ratings.get(lesson.pairKey || `unidentified:${lesson.id}`) || [],
  }));
}

export type ObserverLevel = {
  /** 1…5 по шкале RATING_LABELS. */
  value: number;
  label: string;
  /** Самая низкая оценка отдельного наблюдателя. */
  lowest: number;
  lowestDate: string;
};
/**
 * Уровень учителя по итоговой оценке урока (10.1): среднее оценок наблюдателей урока,
 * затем среднее по урокам, округление до целого. null, если оценок нет.
 */
export function observerLevel(rows: ReportVisit[]): ObserverLevel | null {
  const lessons = lessonRatings(rows).filter((l) => l.ratings.length);
  if (!lessons.length) return null;
  const value = Math.round(
    mean(lessons.map((l) => mean(l.ratings)))!,
  );
  let lowest = Infinity,
    lowestDate = "";
  for (const l of lessons)
    for (const r of l.ratings)
      if (r < lowest || (r === lowest && l.date > lowestDate)) {
        lowest = r;
        lowestDate = l.date;
      }
  // Подпись по шкале уровней: «низкий» → «Очень низкий», «ниже среднего» → «Низкий».
  return { value, label: LEVELS[value - 1], lowest, lowestDate };
}

/** Почему урок попадает в «Нужна методическая поддержка»: ниже 50 (А), ниже 70 (Б), причины словами. */
export function lessonAttention(lesson: ReportVisit): {
  below50: boolean;
  below70: boolean;
  /** Полный урок ниже 70 по одним баллам. */
  byScore: boolean;
  /** Наблюдатель ниже уровня по баллам: «Низкий» / «Очень низкий» (А) или «Средний» (Б). */
  observerA: boolean;
  observerB: boolean;
  /** Сработал ограничитель у полного урока от 70. */
  limited: boolean;
  reasons: string[];
} {
  const percent = scorePercent(lesson);
  const several = (lesson.observations?.length || 1) > 1;
  const reasons: string[] = [];
  const add = (text: string) => {
    if (!reasons.includes(text)) reasons.push(text);
  };
  let observerA = false,
    observerB = false;
  // Оценка наблюдателя ниже уровня его чек-листа по баллам (с ограничителем).
  for (const m of observerMismatches(lesson)) {
    if (m.observer >= m.score || m.observer > 2) continue;
    if (m.observer <= 1) observerA = true;
    else if (percent != null) observerB = true;
    else continue;
    add(`по оценке наблюдателя: ${lower(m.observer)}${several ? ` (${shortName(m.visit.visitor)})` : ""}`);
  }
  // Без полного итога «Низкий» / «Очень низкий» от наблюдателя, как и раньше, ведёт в А.
  if (percent == null)
    for (const v of lesson.observations || [lesson]) {
      const r = v.self ? -1 : observerRatingIndex(v.rating);
      if (r >= 0 && r <= 1) {
        observerA = true;
        add(`по оценке наблюдателя: ${lower(r)}${several ? ` (${shortName(v.visitor)})` : ""}`);
      }
    }
  const limit = percent != null && percent >= 70 ? levelLimitCodes(lesson) : [];
  if (limit.length) add(`уровень ограничен: ${limit.join(", ")}`);
  const byScore = percent != null && percent < 70;
  return {
    below50: (percent != null && percent < 50) || observerA,
    below70: byScore || observerA || observerB || limit.length > 0,
    byScore,
    observerA,
    observerB,
    limited: limit.length > 0,
    reasons,
  };
}
/**
 * «Нужна методическая поддержка» в трёх группах (В: «Наблюдатель оценил ниже баллов», с 12.12.2026:
 * учитель попал в раздел только из-за оценки наблюдателя «Средний» ниже уровня по баллам; у такого учителя нет
 * урока ниже 70 или 50 по баллам, нет ограничителя, средний итог не ниже 70 и нет оценки «Низкий» / «Очень низкий»). Правило одно для очных и онлайн-уроков.
 * Прежнее описание групп А и Б: Сравнение итогов точное, без округления.
 * Урок считается по меньшему из уровня по баллам (с ограничителем) и оценки каждого наблюдателя
 * (lessonAttention). А: средний итог по полным урокам ниже 70 или урок ниже 50. Б (если не А): урок ниже 70.
 * Средний итог учителя по долям не меняется. Сначала А, внутри по возрастанию среднего итога.
 */
export function attentionTeachers<
  T extends { key: string; name: string; rows: ReportVisit[] },
>(teachers: T[]): (T & AttentionInfo)[] {
  const out: (T & AttentionInfo)[] = [];
  for (const teacher of teachers) {
    const lessons = lessonObservations(teacher.rows).map((lesson) => ({
      lesson,
      percent: scorePercent(lesson),
      ...lessonAttention(lesson),
    }));
    const full = lessons.filter((l) => l.percent != null);
    const average = schoolAverage(teacher.rows);
    const scoreA =
      (average != null && average < 70) || full.some((l) => l.percent! < 50);
    const otherA = lessons.some((l) => l.observerA);
    const scoreB = full.some((l) => l.byScore);
    const otherB = lessons.some((l) => l.observerB || l.limited);
    if (!scoreA && !otherA && !scoreB && !otherB) continue;
    const limited = lessons.some((l) => l.limited);
    // «Низкий» / «Очень низкий» от наблюдателя по-прежнему ведут в А (правило 09.12.2026).
    const observerOnly = !scoreA && !otherA && !scoreB && !limited;
    const group: AttentionGroup = observerOnly ? "C" : scoreA || otherA ? "A" : "B";
    const byScore = group === "A" ? scoreA : group === "B" ? scoreB : false,
      byObserver = group === "A" ? otherA : group === "B" ? otherB : true;
    const reasons = [
      ...(byScore ? ["по баллам"] : []),
      ...new Set(lessons.flatMap((l) => l.reasons)),
    ];
    const observerLower = lessons.some((l) => l.observerA || l.observerB);
    // Б: «ниже порога» считает уроки ниже 70 по баллам или с ограничителем; расхождение с наблюдателем дописывается.
    const below70 =
      group === "B"
        ? full.filter((l) => l.byScore || l.limited).length
        : full.filter((l) => l.below70).length;
    const repeat =
      group === "C"
        ? full.length <= 1
          ? "единичный результат"
          : `оценка наблюдателя ниже на ${below70} из ${lessonsGenitive(full.length)}`
        : group === "B" && observerLower
          ? `${repeatText(full.length, below70)} и оценка наблюдателя ниже`
          : repeatText(full.length, below70);
    out.push({
      ...teacher,
      group,
      reason: byScore && byObserver ? "both" : byScore ? "score" : "observer",
      reasonText: reasons.join("; "),
      average,
      fullLessons: full.length,
      below70,
      repeat,
    });
  }
  return out.sort(
    (a, b) =>
      ATTENTION_GROUP_ORDER.indexOf(a.group) - ATTENTION_GROUP_ORDER.indexOf(b.group) ||
      (a.average ?? Infinity) - (b.average ?? Infinity) ||
      a.name.localeCompare(b.name, "ru"),
  );
}

const meanOf = (values: (number | null)[]) => {
  const own = values.filter((v): v is number => v != null);
  return own.length ? own.reduce((n, v) => n + v, 0) / own.length : null;
};

export type BlockPercent = {
  name: string;
  percent: number | null;
  /** Пункты блока оцениваются по минимальному уровню, итог блока занижен. */
  understated: boolean;
};
/**
 * % от максимума по 9 блокам. Для наблюдения: сумма баллов блока / сумма максимумов (без «не применимо»);
 * внутри урока усредняется по наблюдениям, затем по урокам учителя, затем по учителям поровну.
 * Учитываются только полные уроки.
 */
export function blockPercents(rows: ReportVisit[]): BlockPercent[] {
  const lessons = new Map<string, ReportVisit[]>();
  for (const row of rows) {
    if (row.self) continue;
    const key = row.pairKey || `unidentified:${row.id}`;
    lessons.set(key, [...(lessons.get(key) || []), row]);
  }
  const perTeacher = new Map<string, (number | null)[][]>();
  for (const group of lessons.values()) {
    if (!group.every((v) => v.score.total != null)) continue;
    const blocks = SECTION_NAMES.map((_, index) =>
      meanOf(
        group.map((v) => {
          const items = v.score.items.filter(
            (i) => i.code.startsWith(`${index + 1}.`) && !i.na && i.value != null,
          );
          const max = items.reduce((n, i) => n + i.max, 0);
          return max ? (items.reduce((n, i) => n + i.value!, 0) / max) * 100 : null;
        }),
      ),
    );
    const key = group[0].teacherKey;
    perTeacher.set(key, [...(perTeacher.get(key) || []), blocks]);
  }
  return SECTION_NAMES.map((name, index) => ({
    name,
    percent: meanOf(
      [...perTeacher.values()].map((lessonBlocks) =>
        meanOf(lessonBlocks.map((b) => b[index])),
      ),
    ),
    understated: index === 4,
  }));
}

/**
 * Пункты, балл которых пока берётся по отметке формы (минимальный уровень): 3.5, 5.2, 5.3.
 * В «Зоны роста» на «Сводке», подсветку блоков и зоны роста на экране директора они не входят; на вкладке
 * «Критерии урока» их баллы остаются.
 */
/** Экран «Сводка для директора» открыт, только если его разрешил сервер и в адресе выбран этот экран. */
export function isDirectorSummaryShown(allowedByServer: boolean | undefined, screenParam: string | null): boolean {
  return allowedByServer === true && screenParam === "summary";
}

/** Адрес просит сводку директора, а сервер её этому пользователю не открыл: нужна короткая надпись, а не обычная страница. */
export function isDirectorSummaryDenied(allowedByServer: boolean | undefined, screenParam: string | null): boolean {
  return allowedByServer !== true && screenParam === "summary";
}

export const FORM_BASELINE_CODES = ["3.5", "5.2", "5.3"];
export const GROWTH_EXCLUDED_CODES = FORM_BASELINE_CODES;
/**
 * Пункты с несколькими вариантами ответа: пояснение называет, какой решающий вариант
 * чаще всего не отмечен в чек-листах с баллом ниже максимума.
 */
const GROWTH_MULTI_EXPECTED: Record<
  string,
  { id: string; prefix: string; text: string }[]
> = {
  "3.8": [
    { id: "o3", prefix: "задание соответствует содержанию", text: "задание соответствует содержанию и целям урока" },
  ],
  "5.1": [
    { id: "o3", prefix: "обратная связь конкретная", text: "обратная связь конкретная, развивающая" },
  ],
  "9.1": [
    { id: "o1", prefix: "общение строится в уважительном", text: "общение уважительное, доброжелательное и деловое" },
    { id: "o3", prefix: "учитель внимательно выслушивает", text: "учитель внимательно выслушивает ответы" },
  ],
};
const GROWTH_PHRASES: Record<string, string> = {
  "1.1|частично": "к уроку готовы лишь частично",
  "1.1|не готов": "к уроку не готовы",
  "2.1|учителем": "цели формулирует только учитель",
  "2.1|совместно с обучающимися": "цели формулируются совместно, но не самими учениками",
  "2.1|не сформулированы": "цели не сформулированы",
  "2.2|нет": "цели не соответствуют теме урока",
  "2.3|нет": "цели непонятны ученикам",
  "3.1|нет": "содержание не соответствует целям и программе",
  "3.2|структура": "структура урока не прослеживается",
  "3.3|нет": "темп урока не подходит классу",
  '3.6|фронтальные': "задания одинаковые для всех",
  "4.1|не соответствует": "материал не соответствует уровню учеников",
  "4.2|достаточный": "предметный уровень достаточный, но не высокий",
  "4.2|требует": "владение предметным содержанием требует улучшения",
  "6.2|вовлечены большинство": "вовлечено большинство класса, но не все",
  "6.2|вовлечена только часть": "вовлечена только часть класса",
  "6.2|массовое": "класс в целом пассивен",
  "7.1|нет": "воспитательный потенциал урока не проявлен",
  "8.2|среднее": "наглядные материалы не всегда уместны",
  "8.2|низкое": "наглядные материалы неуместны",
  "8.2|не использовались, что": "наглядность не использована, хотя была нужна",
  "9.3|атмосфера на уроке не создана": "рабочая атмосфера на уроке не создана",
  "9.3|психологический комфорт отсутствует": "психологического комфорта нет",
};
const normalizedAnswer = (answer: string) =>
  answer.trim().toLocaleLowerCase("ru").replace(/ё/g, "е");
function growthPhrase(code: string, answer: string): string {
  const text = normalizedAnswer(answer);
  for (const [key, phrase] of Object.entries(GROWTH_PHRASES)) {
    const [keyCode, prefix] = key.split("|");
    if (keyCode === code && text.startsWith(normalizedAnswer(prefix))) return phrase;
  }
  return answer.length > 70 ? `${answer.slice(0, 67).trim()}…` : answer;
}

/**
 * Порог (%), с которого пояснение к пункту с отметками получает вторую строку «Нужно уточнить отдельно…»:
 * если не отмечено в половине чек-листов и чаще, это может быть пропуск отметки при заполнении, а не слабая практика.
 */
export const GROWTH_CLARIFY_PERCENT = 50;
export const GROWTH_CLARIFY_TEXT =
  "Нужно уточнить отдельно: возможно, наблюдатели пропускают эту отметку при заполнении";
function multiGrowthNote(
  code: string,
  scored: { value: number | null; max: number; answer: string; optionIds: string[] }[],
): { note: string; extra: string } {
  const picked = (item: (typeof scored)[number], option: { id: string; prefix: string }) =>
    item.optionIds.includes(option.id) ||
    item.answer
      .split(";")
      .some((part) => normalizedAnswer(part).startsWith(normalizedAnswer(option.prefix)));
  const lacking = GROWTH_MULTI_EXPECTED[code]
    .map((option) => ({
      option,
      count: scored.filter(
        (i) =>
          i.value! < i.max && (i.answer || i.optionIds.length) && !picked(i, option),
      ).length,
    }))
    .sort((a, b) => b.count - a.count)[0];
  if (!lacking || lacking.count <= 0) return { note: "", extra: "" };
  const percent = Math.round((lacking.count / scored.length) * 100);
  return {
    note: `в ${percent}% чек-листов не отмечено: «${lacking.option.text}»`,
    extra: percent >= GROWTH_CLARIFY_PERCENT ? GROWTH_CLARIFY_TEXT : "",
  };
}

export type GrowthZone = {
  code: string;
  title: string;
  percent: number;
  lessons: number;
  /** Первая строка пояснения по ответам; пустая, если ответов ниже максимума нет. */
  note: string;
  /** Вторая строка («Нужно уточнить отдельно…») только для пунктов с отметками при доле не меньше порога. */
  noteExtra: string;
};
/**
 * Пункты с самым низким средним % от максимума по сигнальным оценкам (как блок «Зоны роста» на «Сводке»),
 * без пунктов, которые пока оцениваются по минимальному уровню. Пояснение берётся из ответов
 * наблюдателей: самый частый ответ с баллом ниже максимума и его доля среди оценённых чек-листов.
 */
export function growthZones(rows: ReportVisit[], count = 3): GrowthZone[] {
  const lessons = lessonObservations(rows);
  const observations = rows.filter((v) => !v.self);
  const codes = new Set(lessons.flatMap((v) => v.score.items.map((i) => i.code)));
  const zones: GrowthZone[] = [];
  for (const code of codes) {
    if (GROWTH_EXCLUDED_CODES.includes(code)) continue;
    const eligible = lessons.flatMap((v) =>
      signalItems(v.score.items.filter((i) => i.code === code)),
    );
    const percent = meanOf(eligible.map((i) => (i.value! / i.max) * 100));
    if (percent == null) continue;
    const title =
      lessons[0].score.items.find((i) => i.code === code)?.title || code;
    const scored = observations.flatMap((v) =>
      v.score.items.filter(
        (i) =>
          i.code === code && !i.na && i.value != null && i.method !== "form_minimum",
      ),
    );
    const counts = new Map<string, number>();
    for (const item of scored)
      if (item.value! < item.max && item.answer)
        counts.set(item.answer, (counts.get(item.answer) || 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"))[0];
    const text = !top
      ? { note: "", extra: "" }
      : GROWTH_MULTI_EXPECTED[code]
        ? multiGrowthNote(code, scored)
        : {
            note: `в ${Math.round((top[1] / scored.length) * 100)}% чек-листов выбрано: «${growthPhrase(code, top[0])}»`,
            extra: "",
          };
    zones.push({
      code,
      title: SHORT_TITLES[code] || title,
      percent,
      lessons: eligible.length,
      note: text.note,
      noteExtra: text.extra,
    });
  }
  return zones
    .sort(
      (a, b) =>
        a.percent - b.percent ||
        a.code.localeCompare(b.code, "ru", { numeric: true }),
    )
    .slice(0, count);
}

/**
 * Уроки, где пункт набран не полностью (оценён и балл ниже максимума): куда ведёт строка «Зон роста».
 * Сначала самый низкий % от максимума по пункту, затем более свежая дата. Пункты по отметке формы не учитываются.
 */
/** Балл урока по пункту для столбца «Балл по пункту»: «1 из 3»; пусто, если пункт не оценён. */
export function itemScoreText(v: ReportVisit, code: string): string {
  const item = signalItems(v.score.items.filter((i) => i.code === code))[0];
  if (!item || item.value == null) return "—";
  const n = (x: number) => x.toLocaleString("ru", { maximumFractionDigits: 2 });
  return `${n(item.value)} из ${n(item.max)}`;
}
/** Склонение по числу: pluralRu(1, ["строка", "строки", "строк"]) → «строка», 2 → «строки», 11 → «строк», 61 → «строка». */
export function pluralRu(n: number, forms: [string, string, string]): string {
  const abs = Math.abs(Math.trunc(n));
  const last = abs % 10;
  const tens = abs % 100;
  if (tens >= 11 && tens <= 14) return forms[2];
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}
export function lessonsWithLowItem(lessons: ReportVisit[], code: string): ReportVisit[] {
  const share = (v: ReportVisit) => {
    const item = signalItems(v.score.items.filter((i) => i.code === code))[0];
    return item && item.value! < item.max ? item.value! / item.max : null;
  };
  return lessons
    .filter((v) => share(v) != null)
    .sort((a, b) => share(a)! - share(b)! || b.date.localeCompare(a.date) || a.id - b.id);
}

export type DepartmentRow = {
  department: string;
  teachers: number;
  lessons: number;
  average: number | null;
  a: number;
  b: number;
  c: number;
};
/** Кафедры от низкого среднего итога к высокому; учителя поровну, как в «Среднем итоге». */
export function departmentRanking(
  teachers: { key: string; department: string; rows: ReportVisit[] }[],
  attention: { key: string; group: AttentionGroup }[],
): DepartmentRow[] {
  const groupByTeacher = new Map(attention.map((a) => [a.key, a.group]));
  const byDepartment = new Map<string, typeof teachers>();
  for (const teacher of teachers) {
    if (!lessonObservations(teacher.rows).length) continue;
    byDepartment.set(teacher.department, [
      ...(byDepartment.get(teacher.department) || []),
      teacher,
    ]);
  }
  return [...byDepartment]
    .map(([department, list]) => {
      const rows = list.flatMap((t) => t.rows);
      return {
        department,
        teachers: list.length,
        lessons: lessonObservations(rows).length,
        average: schoolAverage(rows),
        a: list.filter((t) => groupByTeacher.get(t.key) === "A").length,
        b: list.filter((t) => groupByTeacher.get(t.key) === "B").length,
        c: list.filter((t) => groupByTeacher.get(t.key) === "C").length,
      };
    })
    .sort(
      (x, y) =>
        (x.average ?? Infinity) - (y.average ?? Infinity) ||
        x.department.localeCompare(y.department, "ru"),
    );
}

export type NewTeacherStats = {
  configured: boolean;
  total: number;
  visited: number;
  notVisited: CoverageRow[];
  averageNew: number | null;
  averageOthers: number | null;
  below70: number;
};
/** Новые учителя задаются администратором списком ID справочника анкеты. */
export function newTeacherStats(
  teachers: { key: string; name: string; department: string; visits: ReportVisit[] }[],
  directory: Pick<LessonVisitDirectory, "teachers">,
  newTeacherIds: string[] | undefined,
  rows: ReportVisit[],
  attention: { key: string; below70?: number; group?: AttentionGroup }[],
  options: { from?: string | null; to?: string | null } = {},
): NewTeacherStats {
  const ids = new Set(newTeacherIds || []);
  const listed = directory.teachers.filter((t) => ids.has(t.id));
  const keys = new Set(listed.map((t) => reportPersonKey(t.name)));
  const coverage = visitCoverage(teachers, { teachers: listed }, options);
  const own = rows.filter((v) => keys.has(v.teacherKey));
  const others = rows.filter((v) => !keys.has(v.teacherKey));
  return {
    configured: listed.length > 0,
    total: coverage.total,
    visited: coverage.visited,
    notVisited: coverage.notVisited,
    averageNew: schoolAverage(own),
    averageOthers: schoolAverage(others),
    // Учителя, попавшие в список только по оценке наблюдателя, уроков ниже 70 не имеют.
    // Группа «Наблюдатель оценил ниже баллов» уроков ниже 70 по баллам не имеет.
    below70: attention.filter((a) => keys.has(a.key) && a.group !== "C" && a.below70 !== 0).length,
  };
}

/** Сколько строк списка видно сразу; остальное раскрывается кнопкой «Показать всех (N)». */
export const COMPACT_LIST_SIZE = 5;
export function compactRows<T>(list: T[], open: boolean): T[] {
  return open ? list : list.slice(0, COMPACT_LIST_SIZE);
}

export const TEACHER_SORTS = [
  { id: "best", label: "Средний итог: от высокого к низкому" },
  { id: "worst", label: "Средний итог: от низкого к высокому" },
  { id: "alpha", label: "ФИО: по алфавиту" },
  { id: "department", label: "По кафедрам, внутри кафедры по алфавиту" },
  { id: "visits", label: "Сначала учителя с меньшим числом посещений" },
  { id: "last_visit", label: "Сначала учителя, которых давно не посещали" },
  { id: "below70", label: "Сначала учителя с большим числом уроков, требующих методической поддержки" },
  { id: "dynamics", label: "Сначала учителя со снижением результатов" },
  { id: "new_first", label: "Сначала новые учителя" },
] as const;
export type TeacherSort = (typeof TEACHER_SORTS)[number]["id"];
export function parseTeacherSort(
  value: string | null,
  fallback: TeacherSort,
): TeacherSort {
  return TEACHER_SORTS.find((s) => s.id === value)?.id ?? fallback;
}

export type TeacherMetrics = {
  /** Средний итог по полным урокам, точное значение. */
  average: number | null;
  /** Число посещённых уроков (самоанализы не считаются). */
  visits: number;
  lastDate: string | null;
  /** Полные уроки ниже 70. */
  below70: number;
  /** Итог последнего полного урока минус итог первого; без двух полных уроков динамики нет. */
  dynamics: number | null;
};
export function teacherMetrics(rows: ReportVisit[]): TeacherMetrics {
  const lessons = lessonObservations(rows);
  const full = lessons
    .map((v) => ({ v, p: scorePercent(v) }))
    .filter((x): x is { v: ReportVisit; p: number } => x.p != null)
    .sort((a, b) => a.v.date.localeCompare(b.v.date) || a.v.id - b.v.id);
  return {
    average: schoolAverage(rows),
    visits: lessons.length,
    lastDate: lessons.reduce<string | null>(
      (last, v) => (v.date && (!last || v.date > last) ? v.date : last),
      null,
    ),
    below70: full.filter((x) => x.p < 70).length,
    dynamics: full.length >= 2 ? full[full.length - 1].p - full[0].p : null,
  };
}
/**
 * Сортировка списка учителей. Итог сравнивается по точному значению. Если для выбранного варианта у учителя нет данных,
 * он стоит в конце списка. `average` позволяет подставить итог группы (например, предварительный) вместо полного.
 */
export function sortTeachers<
  T extends { key: string; name: string; department: string },
>(
  list: T[],
  sort: TeacherSort,
  metrics: (teacher: T) => TeacherMetrics,
  isNew: (teacher: T) => boolean,
  average: (teacher: T) => number | null = (t) => metrics(t).average,
): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, "ru");
  const numeric =
    (value: (t: T) => number | null, direction: 1 | -1) => (a: T, b: T) => {
      const x = value(a),
        y = value(b);
      if (x == null || y == null)
        return x == null && y == null ? byName(a, b) : x == null ? 1 : -1;
      return (x - y) * direction || byName(a, b);
    };
  const compare: (a: T, b: T) => number =
    sort === "best"
      ? numeric(average, -1)
      : sort === "worst"
        ? numeric(average, 1)
        : sort === "visits"
          ? numeric((t) => metrics(t).visits, 1)
          : sort === "below70"
            ? numeric((t) => metrics(t).below70, -1)
            : sort === "dynamics"
              ? numeric((t) => metrics(t).dynamics, 1)
              : sort === "last_visit"
                ? (a, b) => {
                    const x = metrics(a).lastDate,
                      y = metrics(b).lastDate;
                    if (x == null || y == null)
                      return x == null && y == null ? byName(a, b) : x == null ? 1 : -1;
                    return x.localeCompare(y) || byName(a, b);
                  }
                : sort === "department"
                  ? (a, b) => {
                      if (!a.department || !b.department)
                        return a.department === b.department
                          ? byName(a, b)
                          : !a.department
                            ? 1
                            : -1;
                      return (
                        a.department.localeCompare(b.department, "ru") ||
                        byName(a, b)
                      );
                    }
                  : sort === "new_first"
                    ? (a, b) => Number(isNew(b)) - Number(isNew(a)) || byName(a, b)
                    : byName;
  return [...list].sort(compare);
}

/** «Очень высокий уровень»: средний итог по полным урокам от 85% доступного максимума, предварительные итоги не входят. */
export function veryHighTeachers<
  T extends { key: string; name: string; rows: ReportVisit[] },
>(teachers: T[]): (T & { average: number; fullLessons: number; single: boolean })[] {
  const out: (T & { average: number; fullLessons: number; single: boolean })[] = [];
  for (const teacher of teachers) {
    const average = schoolAverage(teacher.rows);
    if (average == null || levelIndex(average) !== LEVELS.length - 1) continue;
    const fullLessons = lessonObservations(teacher.rows).filter(
      (v) => scorePercent(v) != null,
    ).length;
    out.push({ ...teacher, average, fullLessons, single: fullLessons <= 1 });
  }
  return out;
}

/** Подпись формата урока в списках и выгрузке: «онлайн» или «онлайн, просмотр записи»; у очного пусто. */
export function lessonFormatText(v: { online?: boolean; recording?: boolean }): string {
  return v.recording ? "онлайн, просмотр записи" : v.online ? "онлайн" : "";
}

/** Пункты только онлайн-чек-листа без баллов: в аналитике отдельно, по онлайн-урокам. */
export const ONLINE_ONLY_ITEM_CODES = ["3.8", "3.9", "3.10", "5.3.1"];

export type OnlineItemStat = {
  code: string;
  title: string;
  multiple: boolean;
  /** Онлайн-чек-листов с ответом на пункт. */
  answered: number;
  options: { label: string; count: number }[];
};

/**
 * Распределение ответов на онлайн-пункты 3.8-3.10 и 5.3.1 по онлайн-чек-листам (без самоанализов).
 * «Другое: текст» считается в варианте «другое».
 */
export function onlineItemStats(
  rows: { id: number; online?: boolean; self: boolean }[],
  answersById: Map<number, Record<string, string | string[]>>,
  onlineSections: { questions: { id: string; code: string; text: string; type: string; options: string[] }[] }[] | undefined,
  /** Какие пункты считать; по умолчанию 3.8-3.10 и 5.3.1, как в общей выгрузке. */
  codes: string[] = ONLINE_ONLY_ITEM_CODES,
): OnlineItemStat[] {
  const questions = (onlineSections || [])
    .flatMap((s) => s.questions)
    .filter((q) => codes.includes(q.code) && q.options?.length);
  const online = rows.filter((v) => v.online && !v.self);
  return questions.map((q) => {
    const counts = new Map(q.options.map((o) => [o, 0]));
    let answered = 0;
    for (const v of online) {
      const raw = answersById.get(v.id)?.[q.id];
      const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String).filter(Boolean);
      if (!list.length) continue;
      answered += 1;
      for (const value of list) {
        const option =
          q.options.find((o) => o === value) ||
          q.options.find((o) => o.toLowerCase().startsWith("другое") && value.toLowerCase().startsWith(`${o.toLowerCase()}:`));
        if (option) counts.set(option, (counts.get(option) || 0) + 1);
      }
    }
    return {
      code: q.code,
      title: q.text,
      multiple: q.type === "checkbox",
      answered,
      options: q.options.map((label) => ({ label, count: counts.get(label) || 0 })),
    };
  });
}

/* ───────────── «Динамика посещений» (ТЗ 09.12.2026) ───────────── */

/**
 * Модули учебного года для «Динамики» (единственное место дат). Источник: годовой календарный график
 * 2026/2027 от Иры (09.12.2026). Модуль включает каникулы после него, чтобы урок в каникулы у части
 * классов не выпадал из таблицы. Пустой список: «По модулям» недоступен, таблица строится по месяцам.
 */
export const VISIT_DYNAMICS_MODULES: { name: string; from: string; to: string }[] = [
  { name: "1-й модуль", from: "2026-09-01", to: "2026-11-08" },
  { name: "2-й модуль", from: "2026-11-09", to: "2027-01-10" },
  { name: "3-й модуль", from: "2027-01-11", to: "2027-03-08" },
  { name: "4-й модуль", from: "2027-03-09", to: "2027-05-10" },
  { name: "5-й модуль", from: "2027-05-11", to: "2027-06-30" },
];

export type DynamicsPeriod = {
  id: string;
  /** «Сентябрь», «1 модуль». */
  label: string;
  from: string;
  to: string;
  /** Период идёт сейчас: подпись «· идёт». */
  current: boolean;
};
const MONTH_NAMES = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];
const localIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Месяцы с месяца REPORT_START по текущий; текущий помечен «идёт». */
export function dynamicsMonths(now = new Date(), start = REPORT_START): DynamicsPeriod[] {
  const today = localIso(now);
  const out: DynamicsPeriod[] = [];
  let year = Number(start.slice(0, 4)),
    month = Number(start.slice(5, 7));
  while (`${year}-${String(month).padStart(2, "0")}` <= today.slice(0, 7)) {
    const mm = String(month).padStart(2, "0");
    const last = new Date(year, month, 0).getDate();
    const from = `${year}-${mm}-01`,
      to = `${year}-${mm}-${String(last).padStart(2, "0")}`;
    out.push({
      id: `${year}-${mm}`,
      label: MONTH_NAMES[month - 1],
      from: from < start ? start : from,
      to,
      current: from <= today && today <= to,
    });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/** Модули, начавшиеся к сегодняшнему дню и не закончившиеся раньше REPORT_START. */
export function dynamicsModules(
  now = new Date(),
  modules = VISIT_DYNAMICS_MODULES,
  start = REPORT_START,
): DynamicsPeriod[] {
  const today = localIso(now);
  return [...modules]
    .filter((m) => m.from <= today && m.to >= start)
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((m) => ({
      id: `module:${m.from}`,
      label: m.name,
      from: m.from < start ? start : m.from,
      to: m.to,
      current: m.from <= today && today <= m.to,
    }));
}

export type DynamicsLesson = {
  key: string;
  /** Номер урока в аналитике (как у lessonObservations): по нему открывается карточка урока. */
  id: number;
  teacherKey: string;
  teacher: string;
  department: string;
  date: string;
  /** Итог урока, % (та же функция, что средний итог учителя). */
  total: number;
  /** % по 9 блокам (как blockPercents): среднее по наблюдателям урока; null, если блок не оценивался. */
  blocks: (number | null)[];
};

/** % блока одного чек-листа: сумма баллов / сумма максимумов без «не применимо». */
function observationBlockPercent(v: ReportVisit, index: number): number | null {
  const items = v.score.items.filter(
    (i) => i.code.startsWith(`${index + 1}.`) && !i.na && i.value != null,
  );
  const max = items.reduce((n, i) => n + i.max, 0);
  return max ? (items.reduce((n, i) => n + i.value!, 0) / max) * 100 : null;
}

/**
 * Уроки для «Динамики»: урок = pairKey (несколько наблюдателей дают один урок), только полные
 * (итог у всех наблюдателей), без самоанализов и без онлайн-уроков (у онлайн-чек-листа другие пункты).
 */
export function dynamicsLessons(visits: ReportVisit[], start = REPORT_START): DynamicsLesson[] {
  const out: DynamicsLesson[] = [];
  for (const lesson of lessonObservations(visits)) {
    if (!lesson.date || lesson.date < start) continue;
    const group = lesson.observations || [lesson];
    if (group.some((v) => v.online)) continue;
    if (lesson.score.total == null || !group.every((v) => v.score.total != null)) continue;
    const total = scorePercent(lesson);
    if (total == null) continue;
    out.push({
      key: lesson.pairKey || `response:${lesson.id}`,
      id: lesson.id,
      teacherKey: lesson.teacherKey,
      teacher: lesson.teacher,
      department: lesson.department,
      date: lesson.date,
      total,
      blocks: SECTION_NAMES.map((_, index) =>
        meanOf(group.map((v) => observationBlockPercent(v, index))),
      ),
    });
  }
  return out;
}

/** Вкладка: «total» итог или номер блока 0…8. */
export type DynamicsTab = "total" | number;
export type DynamicsTrend = "up" | "down" | "flat";
export type DynamicsCell = {
  /** Точный % (среднее); на экране округляется до целого. */
  percent: number | null;
  lessons: number;
  teachers: number;
  /** Только у учителя: уроки периода «02.10 · 74%» (id: карточка урока). */
  lessonList: { id: number; date: string; percent: number }[];
  /** Значок к предыдущему периоду с уроками; в первом периоде с уроками нет. */
  trend: DynamicsTrend | null;
};
export type DynamicsRow = {
  key: string;
  name: string;
  kind: "total" | "department" | "teacher";
  cells: DynamicsCell[];
  /** Последний период с уроками минус первый, в пунктах (по округлённым %); null, если таких периодов меньше двух. */
  change: number | null;
  /** Сколько периодов с уроками. */
  periodsWithLessons: number;
};

export const DYNAMICS_TREND_STEP = 4;
export const DYNAMICS_CHANGE_STEP = 5;
const lessonValue = (l: DynamicsLesson, tab: DynamicsTab) =>
  tab === "total" ? l.total : l.blocks[tab] ?? null;
const inPeriod = (l: DynamicsLesson, p: DynamicsPeriod) => l.date >= p.from && l.date <= p.to;

function teacherCell(lessons: DynamicsLesson[], tab: DynamicsTab): DynamicsCell {
  const valued = lessons
    .map((l) => ({ id: l.id, date: l.date, percent: lessonValue(l, tab) }))
    .filter((x): x is { id: number; date: string; percent: number } => x.percent != null)
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    percent: meanOf(valued.map((x) => x.percent)),
    lessons: valued.length,
    teachers: valued.length ? 1 : 0,
    lessonList: valued,
    trend: null,
  };
}
/** Кафедра и «Гимназия»: сначала среднее каждого учителя, потом учителя поровну. */
function groupCell(lessons: DynamicsLesson[], tab: DynamicsTab): DynamicsCell {
  const byTeacher = new Map<string, DynamicsLesson[]>();
  for (const l of lessons) byTeacher.set(l.teacherKey, [...(byTeacher.get(l.teacherKey) || []), l]);
  const cells = [...byTeacher.values()].map((ls) => teacherCell(ls, tab)).filter((c) => c.percent != null);
  return {
    percent: meanOf(cells.map((c) => c.percent)),
    lessons: cells.reduce((n, c) => n + c.lessons, 0),
    teachers: cells.length,
    lessonList: [],
    trend: null,
  };
}
export function dynamicsTrend(previous: number, current: number): DynamicsTrend {
  const diff = Math.round(current) - Math.round(previous);
  return diff >= DYNAMICS_TREND_STEP ? "up" : diff <= -DYNAMICS_TREND_STEP ? "down" : "flat";
}
function finishRow(row: Omit<DynamicsRow, "change" | "periodsWithLessons">): DynamicsRow {
  let previous: number | null = null;
  const valued: number[] = [];
  for (const cell of row.cells) {
    if (cell.percent == null) continue;
    if (previous != null) cell.trend = dynamicsTrend(previous, cell.percent);
    previous = cell.percent;
    valued.push(cell.percent);
  }
  return {
    ...row,
    periodsWithLessons: valued.length,
    change: valued.length >= 2 ? Math.round(valued[valued.length - 1]) - Math.round(valued[0]) : null,
  };
}
/** «−9 п.», «+0 п.», «один период» или пусто. */
export function dynamicsChangeText(row: Pick<DynamicsRow, "change" | "periodsWithLessons">): string {
  if (!row.periodsWithLessons) return "";
  if (row.change == null) return "один период";
  return `${row.change < 0 ? "−" : "+"}${Math.abs(row.change)} п.`;
}
/** Цвет «К старту»: от −5 бордовым, от +5 тёмно-синим, иначе обычным. */
export function dynamicsChangeTone(row: Pick<DynamicsRow, "change">): "down" | "up" | "plain" {
  if (row.change == null) return "plain";
  return row.change <= -DYNAMICS_CHANGE_STEP ? "down" : row.change >= DYNAMICS_CHANGE_STEP ? "up" : "plain";
}
const lastPercent = (row: DynamicsRow) =>
  [...row.cells].reverse().find((c) => c.percent != null)?.percent ?? null;

/**
 * Таблица «Динамики»: первая строка «Гимназия» (кафедры) или «Кафедра в целом» (учителя),
 * остальные по последнему % по убыванию, без уроков в конце.
 * teachers: справочник без выбывших; в режиме «Учителя» показываются все учителя кафедры, даже без посещений.
 * Режим «Учителя» без кафедры (поиск по ФИО на вкладке «Динамика»): учителя всех кафедр из teacherKeys,
 * первая строка «Найденные учителя в целом».
 */
export function dynamicsTable(params: {
  lessons: DynamicsLesson[];
  periods: DynamicsPeriod[];
  tab: DynamicsTab;
  mode: "departments" | "teachers";
  departments: string[];
  department?: string;
  teachers: { key: string; name: string; department: string }[];
  /** Ключи выбывших учителей (retiredTeachers): не показываются и не входят в средние. */
  retiredKeys?: Set<string>;
  /** Только эти учителя (поиск по ФИО, подразделение). Не задано: все. */
  teacherKeys?: Set<string>;
}): DynamicsRow[] {
  const { periods, tab, mode } = params;
  const retired = params.retiredKeys || new Set<string>();
  const lessons = params.lessons.filter(
    (l) => !retired.has(l.teacherKey) && periods.some((p) => inPeriod(l, p)),
  );
  const cellsOf = (ls: DynamicsLesson[], cell: typeof groupCell) =>
    periods.map((p) => cell(ls.filter((l) => inPeriod(l, p)), tab));
  const sortRows = (rows: DynamicsRow[]) =>
    rows.sort((a, b) => {
      const la = lastPercent(a),
        lb = lastPercent(b);
      if (la == null || lb == null) return (la == null ? 1 : 0) - (lb == null ? 1 : 0) || a.name.localeCompare(b.name, "ru");
      return Math.round(lb) - Math.round(la) || lb - la || a.name.localeCompare(b.name, "ru");
    });
  if (mode === "departments") {
    const names = [...new Set([...params.departments, ...lessons.map((l) => l.department)])];
    const rows = names.map((name) =>
      finishRow({
        key: `department:${name}`,
        name,
        kind: "department",
        cells: cellsOf(lessons.filter((l) => l.department === name), groupCell),
      }),
    );
    return [
      finishRow({ key: "total", name: "Гимназия", kind: "total", cells: cellsOf(lessons, groupCell) }),
      ...sortRows(rows),
    ];
  }
  const department = params.department || "";
  const own = department ? lessons.filter((l) => l.department === department) : lessons;
  const roster = params.teachers.filter(
    (t) =>
      (!department || t.department === department) &&
      !retired.has(t.key) &&
      (!params.teacherKeys || params.teacherKeys.has(t.key)),
  );
  const keys = new Set(roster.map((t) => t.key));
  const rows = roster.map((t) =>
    finishRow({
      key: t.key,
      name: t.name,
      kind: "teacher",
      cells: cellsOf(own.filter((l) => l.teacherKey === t.key), teacherCell),
    }),
  );
  return [
    finishRow({
      key: "total",
      name: department ? "Кафедра в целом" : "Найденные учителя в целом",
      kind: "total",
      // В строку кафедры идут только учителя из справочника (выбывшие не показываются и не считаются).
      cells: cellsOf(own.filter((l) => keys.has(l.teacherKey)), groupCell),
    }),
    ...sortRows(rows),
  ];
}

/**
 * «Динамика по модулям» в карточке учителя: строка «Итог» и по строке на каждый блок.
 * Считается той же dynamicsTable по одному учителю, поэтому цифры совпадают с таблицей «Динамики».
 */
export function dynamicsTeacherRows(params: {
  lessons: DynamicsLesson[];
  periods: DynamicsPeriod[];
  teacher: { key: string; name: string; department: string };
}): { tab: DynamicsTab; row: DynamicsRow }[] {
  const tabs: DynamicsTab[] = ["total", ...SECTION_NAMES.map((_, index) => index)];
  return tabs.map((tab) => {
    const rows = dynamicsTable({
      lessons: params.lessons.filter((l) => l.teacherKey === params.teacher.key),
      periods: params.periods,
      tab,
      mode: "teachers",
      departments: [params.teacher.department],
      department: params.teacher.department,
      teachers: [params.teacher],
    });
    return { tab, row: rows.find((r) => r.kind === "teacher")! };
  });
}

/**
 * Учителя подразделения для фильтра «Подразделение» (ключи reportPersonKey). Пустой unit: null, фильтра нет.
 * Подразделение приходит из справочника сотрудников по учителю, у урока своего подразделения нет.
 */
export function dynamicsUnitKeys(
  directory: Pick<LessonVisitDirectory, "teachers">,
  staffUnits: Record<string, string[]> | undefined,
  unit: string,
): Set<string> | null {
  if (!unit) return null;
  const keys = new Set<string>();
  for (const t of directory.teachers) {
    const units = staffUnits?.[t.id] || [];
    const match = unit === UNIT_FILTER_NOT_DEFINED ? units.length === 0 : units.includes(unit);
    const key = reportPersonKey(t.name);
    if (match && key) keys.add(key);
  }
  return keys;
}

export type DynamicsSelection = {
  mode: "departments" | "teachers";
  periodMode: "modules" | "months";
  tab: DynamicsTab;
  /** Кафедра из верхнего фильтра; пусто: все кафедры (или поиск по всем кафедрам). */
  department: string;
  search: string;
};
/**
 * Вкладка «Динамика» (ТЗ 10.12.2026): режим таблицы задаёт верхний фильтр «Кафедра».
 * «Все кафедры» = «Кафедры», выбрана кафедра = «Учителя» этой кафедры, поиск по ФИО = «Учителя» всех кафедр.
 */
export function dynamicsSelection(params: URLSearchParams, departments: string[], modulesReady: boolean): DynamicsSelection {
  const tabRaw = params.get("dynTab");
  const tabIndex = tabRaw == null ? NaN : Number(tabRaw);
  const raw = params.get("reportDepartment") || "";
  const department = departments.includes(raw) ? raw : "";
  const search = (params.get("reportSearch") || "").trim();
  return {
    mode: department || search ? "teachers" : "departments",
    periodMode: modulesReady && params.get("dynPeriods") !== "months" ? "modules" : "months",
    tab: Number.isInteger(tabIndex) && tabIndex >= 0 && tabIndex < SECTION_NAMES.length ? tabIndex : "total",
    department,
    search,
  };
}
/** Короткие подписи вкладок блоков «Динамики» (в одну строку); полное название в подсказке и заголовке. */
export const DYNAMICS_TAB_LABELS = [
  "Организация", "Цели", "Методика", "Предмет", "Результат",
  "Вовлечённость", "Воспитание", "Инструменты", "Коммуникация",
] as const;
/** Разделы аналитики в навигации; «Онлайн-уроки» перед «Динамикой», «Динамика» последней и только при доступе (canViewDynamics). */
export function reportNavViews(canViewDynamics: boolean): [string, string][] {
  return [
    ["summary", "Сводка"],
    ["teachers", "Результаты учителей"],
    ["departments", "Кафедры"],
    ["observers", "Наблюдатели"],
    ["criteria", "Критерии урока"],
    // «Онлайн-уроки»: те же права, что у остальных вкладок аналитики.
    ["online", "Онлайн-уроки"],
    ...(canViewDynamics ? ([["dynamics", "Динамика"]] as [string, string][]) : []),
  ];
}
/** Раздел из адреса: reportView=dynamics без доступа открывает «Сводку». */
export function reportViewFor(raw: string | null, canViewDynamics: boolean): string {
  const view = raw || "summary";
  return view === "dynamics" && !canViewDynamics ? "summary" : view;
}
/** Щелчок по ячейке учителя: один урок открывает его карточку, несколько открывают список, пустая не нажимается. */
export function dynamicsCellAction(cell: Pick<DynamicsCell, "lessonList">): { lesson: number } | { list: true } | null {
  if (!cell.lessonList.length) return null;
  return cell.lessonList.length === 1 ? { lesson: cell.lessonList[0].id } : { list: true };
}

/** Цвета «Динамики» (как в мониторинге тестирований). Пороги те же, что в levelIndex; индекс как в LEVELS. */
export const DYNAMICS_CELLS = [
  { border: "#7A1F1F", bg: "#F5E3E3", ink: "#7A1F1F" },
  { border: "#A33A3A", bg: "#FFFFFF", ink: "#A33A3A" },
  { border: "#C9B48A", bg: "#F6F0E4", ink: "#5E5132" },
  { border: "#8FB3B3", bg: "#EEF4F3", ink: "#3B6464" },
  { border: "#2E4A5C", bg: "#E6EDF1", ink: "#22384A" },
];
export const DYNAMICS_EMPTY_CELL = { border: "#D5D9DF", bg: "#FFFFFF", ink: "#9AA1AB" };
/** Уровень ячейки по показанному (округлённому) проценту. */
export function dynamicsLevel(percent: number | null): number {
  return percent == null ? -1 : levelIndex(Math.round(percent));
}

/** Полные названия блоков из формы (секции 1…9), иначе короткие из SECTION_NAMES. */
export function dynamicsBlockTitles(sections: { id?: string; title?: string }[] | undefined): string[] {
  return SECTION_NAMES.map((short, index) => {
    const title = (sections || []).find((s) => s.id === `sec_${index}`)?.title?.trim();
    return title ? title.replace(/^\d+[.)]\s*/, "") : short;
  });
}

/* ───────────── PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026) ───────────── */

/** Блоки отчётов: 10 блоков, в каждом пункты с баллами (коды как в расчёте; ДЗ считается под кодом 3.8). */
export const REPORT_BLOCKS: { n: number; title: string; codes: string[] }[] = [
  // Названия полностью, как блоки в форме чек-листа 4.1.
  { n: 1, title: "Организационный блок", codes: ["1.1"] },
  { n: 2, title: "Целеполагание", codes: ["2.1", "2.2", "2.3"] },
  {
    n: 3,
    title: "Методическая и психолого-педагогическая грамотность",
    codes: ["3.1", "3.2", "3.3", "3.5", "3.6"],
  },
  { n: 4, title: "Корректность и глубина понимания предметного содержания", codes: ["4.1", "4.2"] },
  { n: 5, title: "Результативность", codes: ["5.1", "5.2", "5.3"] },
  { n: 6, title: "Мотивация и вовлечённость", codes: ["6.2"] },
  { n: 7, title: "Воспитательный потенциал урока", codes: ["7.1"] },
  { n: 8, title: "Инструменты", codes: ["8.2"] },
  { n: 9, title: "Коммуникативная культура", codes: ["9.1", "9.3"] },
  { n: 10, title: "Домашнее задание", codes: ["3.8"] },
];
/** Номер пункта в отчёте: домашнее задание везде 10.1 (в формах до 09.11 это был 3.8). */
export function reportItemCode(code: string): string {
  return code === "3.8" ? "10.1" : code;
}

/**
 * Справочник формулировок для отчётов (единственное место): короткое название пункта,
 * формулировка для «Сильных сторон» и для «Над чем стоит работать». Черновик, тексты правит Ира.
 * Ключ: код пункта в расчёте (домашнее задание: 3.8, в отчёте 10.1).
 */
export const REPORT_PHRASES: Record<string, { short: string; strength: string; growth: string }> = {
  "1.1": {
    short: "готовность к уроку",
    strength: "Урок полностью подготовлен: доска, материалы и оборудование готовы к началу.",
    growth: "Готовить доску, раздаточные материалы и оборудование до начала урока.",
  },
  "2.1": {
    short: "постановка целей",
    strength: "Цели урока формулируются вместе с учениками или самими учениками.",
    growth: "Вовлекать учеников в формулирование целей урока.",
  },
  "2.2": {
    short: "цели и тема урока",
    strength: "Цели урока точно соответствуют теме.",
    growth: "Сверять цели урока с его темой.",
  },
  "2.3": {
    short: "понятность целей",
    strength: "Ученики понимают, чего должны достичь на уроке.",
    growth: "Проверять, что цели понятны ученикам, и возвращаться к ним по ходу урока.",
  },
  "3.1": {
    short: "содержание и цели",
    strength: "Содержание урока соответствует целям и программе.",
    growth: "Подбирать учебный материал под цели урока и программу.",
  },
  "3.2": {
    short: "структура урока",
    strength: "Чёткая структура урока, этапы логично связаны.",
    growth: "Выстраивать урок по этапам с понятными переходами между ними.",
  },
  "3.3": {
    short: "темп урока",
    strength: "Темп урока соответствует возрасту и возможностям класса.",
    growth: "Подбирать темп под возраст и уровень класса, оставлять время на закрепление.",
  },
  "3.5": {
    short: "межпредметные связи",
    strength: "Межпредметные связи раскрыты и используются в заданиях.",
    growth: "Включать межпредметные связи в задания урока.",
  },
  "3.6": {
    short: "дифференциация заданий",
    strength: "Задания дифференцированы по уровню подготовки учеников.",
    growth: "Предусматривать задания разного уровня сложности для разных групп учеников.",
  },
  "3.8": {
    short: "домашнее задание",
    strength: "Домашнее задание дано на уроке в достаточном объёме, с инструкцией и связью с целями.",
    growth: "Давать домашнее задание на уроке, с инструкцией и связью с целями урока.",
  },
  "4.1": {
    short: "доступность материала",
    strength: "Учебный материал доступен и понятен ученикам.",
    growth: "Адаптировать сложность материала к уровню класса.",
  },
  "4.2": {
    short: "владение предметом",
    strength: "Глубокое владение предметным содержанием.",
    growth: "Устранять предметные неточности, глубже прорабатывать содержание урока.",
  },
  "5.1": {
    short: "обратная связь",
    strength: "Конкретная развивающая обратная связь ученикам.",
    growth: "Давать ученикам конкретную развивающую обратную связь на разных этапах урока.",
  },
  "5.2": {
    short: "рефлексия",
    strength: "Содержательная рефлексия: ученики соотносят результат с целью урока.",
    growth: "Планировать рефлексию, в которой ученики соотносят результат с целью урока.",
  },
  "5.3": {
    short: "контроль усвоения",
    strength: "Контроль усвоения на нескольких этапах урока, результаты обсуждаются с учениками.",
    growth: "Проверять усвоение на нескольких этапах урока и обсуждать результаты с учениками.",
  },
  "6.2": {
    short: "вовлечённость класса",
    strength: "Весь класс активно вовлечён в работу на уроке.",
    growth: "Вовлекать в работу весь класс, а не только сильных учеников.",
  },
  "7.1": {
    short: "воспитательный потенциал",
    strength: "Содержание урока работает на воспитательные задачи.",
    growth: "Использовать воспитательный потенциал содержания урока.",
  },
  "8.2": {
    short: "наглядные материалы",
    strength: "Качественные и уместные наглядные материалы.",
    growth: "Подбирать наглядные материалы под задачи урока.",
  },
  "9.1": {
    short: "педагогическое общение",
    strength: "Уважительное, доброжелательное общение, учитель слушает учеников.",
    growth: "Сокращать монолог учителя, чаще давать ученикам высказываться.",
  },
  "9.3": {
    short: "психологический климат",
    strength: "Комфортная, доброжелательная атмосфера урока.",
    growth: "Создавать на уроке атмосферу психологической безопасности.",
  },
};
/** Короткое название пункта: из справочника формулировок, иначе из SHORT_TITLES. */
export function reportItemTitle(code: string): string {
  return REPORT_PHRASES[code]?.short || (SHORT_TITLES[code] || code).toLocaleLowerCase("ru");
}

/** Пояснение под «Слабыми сторонами»: почему 5.3 не выносится. */
export const REPORT_WEAK_NOTE =
  "Пункт 5.3 «Формы контроля» в слабые стороны не выносится: при отметке форм контроля Пульс ставит базовый балл 3 из 9.";
/** «1. Организационный блок»: номер блока с точкой и полное название. */
export const reportBlockName = (b: { n: number; title: string }) => `${b.n}. ${b.title}`;
/** Пункты отчётов без формулировки в справочнике (для «Сильных сторон» выводится только название). */
export function reportPhrasesMissing(): { code: string; strength: boolean; growth: boolean }[] {
  return REPORT_BLOCKS.flatMap((b) => b.codes)
    .map((code) => ({
      code: reportItemCode(code),
      strength: !REPORT_PHRASES[code]?.strength?.trim(),
      growth: !REPORT_PHRASES[code]?.growth?.trim(),
    }))
    .filter((m) => m.strength || m.growth);
}

/** Наблюдатель отметил «отсутствует / отсутствуют» (3.5, 5.2; в онлайн-форме тоже). */
const markedAbsent = (item: DirectItem | undefined) =>
  Boolean(item && !item.na && /отсутств/i.test(item.answer));
/**
 * Пункт можно выносить в «слабые стороны» и «нужно усилить»: 5.3 очной формы не выносится никогда
 * (базовые 3 из 9 при отметке форм контроля), 3.5 и 5.2 только если хотя бы один наблюдатель отметил «отсутствует».
 */
export function reportWeakAllowed(code: string, observations: ReportVisit[]): boolean {
  const items = observations.map((v) => v.score.items.find((i) => i.code === code));
  if (code === "5.3") return items.some((i) => i && !i.na && i.version === RUBRIC_ONLINE_VERSION);
  if (code === "3.5" || code === "5.2") return items.some(markedAbsent);
  return true;
}

/** Тон ячейки процента и уровня в PDF: от 85 «bold», 70-84 «plain», 50-69 «mid», ниже 50 «strong». */
export type ReportTone = "bold" | "plain" | "mid" | "strong";
export function reportPercentTone(percent: number | null): ReportTone {
  if (percent == null) return "plain";
  return percent >= 85 ? "bold" : percent >= 70 ? "plain" : percent >= 50 ? "mid" : "strong";
}
/** Тон уровня (индекс LEVELS): «высокий» и выше без выделения, «средний» светлая рамка, ниже тёмная. */
export function reportLevelTone(level: number): ReportTone {
  return level < 0 ? "plain" : level >= 4 ? "bold" : level === 3 ? "plain" : level === 2 ? "mid" : "strong";
}
export const levelLower = (i: number) => (i >= 0 ? LEVELS[i].toLocaleLowerCase("ru") : "нет оценки");

/** Сумма блока в одном чек-листе или уроке: null, если хотя бы один учитываемый пункт без балла. */
function blockSum(visit: ReportVisit, codes: string[]): { value: number | null; max: number } {
  let value = 0,
    max = 0,
    missing = false;
  for (const code of codes) {
    const item = visit.score.items.find((i) => i.code === code);
    if (!item || item.na) continue;
    max += item.max;
    if (item.value == null) missing = true;
    else value += item.value;
  }
  return { value: missing || !max ? null : value, max };
}
const pct = (value: number | null, max: number) => (value == null || !max ? null : (value / max) * 100);

export type LessonPdfBlock = {
  n: number;
  title: string;
  /** Баллы блока у каждого наблюдателя (в порядке observers). */
  values: (number | null)[];
  mean: number | null;
  max: number;
  percent: number | null;
};
export type LessonPdfWeak = {
  code: string;
  title: string;
  answers: { name: string; answer: string }[];
  value: number;
  max: number;
  percent: number;
};
export type LessonPdfReview = {
  name: string;
  scoreLevel: number;
  observerLevel: number;
  text: string;
  practice: string;
};
export type LessonPdfData = {
  teacher: string;
  department: string;
  date: string;
  className: string;
  subject: string;
  online: boolean;
  /** Полные ФИО наблюдателей в порядке колонок. */
  observers: string[];
  total: number | null;
  max: number;
  percent: number | null;
  preliminary: boolean;
  scoreLevel: number;
  observerLevels: number[];
  /** Самая низкая оценка наблюдателя (индекс LEVELS) или -1. */
  observerLowest: number;
  limit: string[];
  blocks: LessonPdfBlock[];
  totalRow: { values: (number | null)[]; mean: number | null; max: number; percent: number | null };
  strengths: { code: string; title: string }[];
  weak: LessonPdfWeak[];
  reviews: LessonPdfReview[];
};

/** Данные «Отчёта по уроку». lesson: строка из lessonObservations (урок = учитель + дата + класс). */
export function lessonPdfData(lesson: ReportVisit): LessonPdfData {
  const observations = lesson.observations?.length ? lesson.observations : [lesson];
  const blocks = REPORT_BLOCKS.map((b): LessonPdfBlock => {
    const max = blockSum(lesson, b.codes).max;
    const values = observations.map((v) => blockSum(v, b.codes).value);
    const known = values.filter((v): v is number => v != null);
    const m = known.length === values.length ? mean(known) : null;
    return { n: b.n, title: b.title, values, mean: m, max, percent: pct(m, max) };
  });
  const preliminaryValue = preliminaryPercent(lesson);
  const percent = scorePercent(lesson);
  const total = lesson.score.total;
  const observerLevels = observations.map((v) => observerRatingIndex(v.rating));
  const rated = observerLevels.filter((i) => i >= 0);
  const items = lesson.score.items.filter((i) => !i.na);
  const strengths = items
    .filter((item) =>
      observations.every((v) => {
        const own = v.score.items.find((i) => i.code === item.code);
        return own && !own.na && own.value != null && own.value === own.max;
      }),
    )
    .map((i) => ({ code: reportItemCode(i.code), title: reportItemTitle(i.code) }));
  const weak = items
    .filter((i) => i.value != null && i.value / i.max < 0.7 && reportWeakAllowed(i.code, observations))
    .map(
      (i): LessonPdfWeak => ({
        code: reportItemCode(i.code),
        title: reportItemTitle(i.code),
        answers: observations.map((v) => ({
          name: shortName(v.visitor),
          answer: v.score.items.find((x) => x.code === i.code)?.answer || "нет ответа",
        })),
        value: i.value!,
        max: i.max,
        percent: (i.value! / i.max) * 100,
      }),
    )
    .sort((a, b) => a.percent - b.percent || a.code.localeCompare(b.code, "ru", { numeric: true }));
  return {
    teacher: lesson.teacher,
    department: lesson.department,
    date: lesson.date,
    className: lesson.className,
    subject: lesson.subject,
    online: Boolean(lesson.online),
    observers: observations.map((v) => v.visitor || "Наблюдатель не указан"),
    total: total ?? (preliminaryValue == null ? null : (preliminaryValue * lesson.score.max) / 100),
    max: lesson.score.max,
    percent: percent ?? preliminaryValue,
    preliminary: total == null,
    scoreLevel: effectiveLevelIndex(lesson),
    observerLevels,
    observerLowest: rated.length ? Math.min(...rated) : -1,
    limit: levelLimitCodes(lesson),
    blocks,
    totalRow: {
      values: observations.map((v) => v.score.total),
      mean: total,
      max: lesson.score.max,
      percent,
    },
    strengths,
    weak,
    reviews: observations.map((v) => ({
      name: v.visitor || "Наблюдатель не указан",
      scoreLevel: effectiveLevelIndex(v),
      observerLevel: observerRatingIndex(v.rating),
      text: v.feedback,
      // «Что я возьму с собой» есть только в формах до 09.11; в 4.1 поле совпадает с «Общими выводами».
      practice: v.practice && v.practice !== v.feedback ? v.practice : "",
    })),
  };
}

/** «наблюдатель: средний (высокий, средний)»: самая низкая оценка, если оценки разные, в скобках все. */
export function observerSummaryText(levels: number[]): string {
  const rated = levels.filter((i) => i >= 0);
  if (!rated.length) return "наблюдатель: нет оценки";
  const lowest = Math.min(...rated);
  const different = new Set(rated).size > 1;
  return `наблюдатель: ${levelLower(lowest)}${different ? ` (${rated.map(levelLower).join(", ")})` : ""}`;
}

/**
 * Кнопки PDF: сервер разрешил (access.allowed), руководителю кафедры только по своим кафедрам.
 * access.departments: id кафедр справочника или null (все кафедры); сравнение по названию кафедры урока или учителя.
 */
export function reportPdfAllowedFor(
  access: { allowed: boolean; departments: string[] | null } | undefined,
  directory: Pick<LessonVisitDirectory, "departments">,
  departmentName: string,
): boolean {
  if (!access?.allowed) return false;
  if (access.departments == null) return true;
  return access.departments.some(
    (id) => (directory.departments.find((d) => d.id === id)?.name || "") === departmentName && departmentName !== "",
  );
}

/** Модуль, в который попадает дата (по умолчанию для сводки по педагогу: текущий). */
export function reportModuleFor(date: string, modules = VISIT_DYNAMICS_MODULES) {
  return modules.find((m) => m.from <= date && date <= m.to) || null;
}

export type TeacherPdfLesson = {
  lesson: ReportVisit;
  date: string;
  className: string;
  subject: string;
  total: number | null;
  max: number;
  percent: number | null;
  preliminary: boolean;
  scoreLevel: number;
  observerLevels: number[];
  /** Меньший из уровня по баллам (с ограничителем) и самой низкой оценки наблюдателя. */
  lessonLevel: number;
};
export type ReportBlockGrade = "сильная сторона" | "норма" | "зона роста" | "";
export type TeacherPdfBlock = {
  n: number;
  title: string;
  /** Баллы блока на каждом уроке (в порядке lessons). */
  values: (number | null)[];
  mean: number | null;
  /** Максимум блока, если на всех уроках одинаковый; иначе текст «14-20». */
  maxText: string;
  percent: number | null;
  grade: ReportBlockGrade;
};
export type TeacherPdfItem = { code: string; title: string; value: number; max: number; percent: number; text: string };
export type TeacherPdfData = {
  teacher: string;
  department: string;
  subjects: string[];
  from: string;
  to: string;
  periodLabel: string;
  lessonCount: number;
  observationCount: number;
  percent: number | null;
  scoreLevel: number;
  observerLowest: { level: number; date: string } | null;
  lessons: TeacherPdfLesson[];
  blocks: TeacherPdfBlock[];
  /** Все 10 блоков: «Хорошо» только у блока «сильная сторона» (пункты с полным баллом на всех уроках). */
  good: { n: number; title: string; items: { code: string; title: string }[] }[];
  improve: { n: number; title: string; items: TeacherPdfItem[] }[];
  strengths: TeacherPdfItem[];
  growth: TeacherPdfItem[];
};
export function reportBlockGrade(percent: number | null): ReportBlockGrade {
  return percent == null ? "" : percent >= 85 ? "сильная сторона" : percent >= 70 ? "норма" : "зона роста";
}

/**
 * Данные «Сводки по педагогу» за период: уроки учителя (без самоанализов) с from по to включительно.
 * Средний итог: уроки поровну, каждый со своим доступным максимумом (как «Результаты учителей»).
 */
export function teacherPdfData(
  visits: ReportVisit[],
  teacherKey: string,
  period: { from: string; to: string; label: string },
): TeacherPdfData {
  const own = visits.filter(
    (v) => v.teacherKey === teacherKey && !v.self && v.date >= period.from && v.date <= period.to,
  );
  const lessonRows = lessonObservations(own).sort(
    (a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className, "ru"),
  );
  const lessons = lessonRows.map((lesson): TeacherPdfLesson => {
    const observations = lesson.observations || [lesson];
    const observerLevels = observations.map((v) => observerRatingIndex(v.rating));
    const rated = observerLevels.filter((i) => i >= 0);
    const scoreLevel = effectiveLevelIndex(lesson);
    const percent = scorePercent(lesson) ?? preliminaryPercent(lesson);
    const levels = [scoreLevel, ...(rated.length ? [Math.min(...rated)] : [])].filter((i) => i >= 0);
    return {
      lesson,
      date: lesson.date,
      className: lesson.className,
      subject: lesson.subject,
      total: lesson.score.total ?? (percent == null ? null : (percent * lesson.score.max) / 100),
      max: lesson.score.max,
      percent,
      preliminary: lesson.score.total == null,
      scoreLevel,
      observerLevels,
      lessonLevel: levels.length ? Math.min(...levels) : -1,
    };
  });
  const blocks = REPORT_BLOCKS.map((b): TeacherPdfBlock => {
    const sums = lessonRows.map((l) => blockSum(l, b.codes));
    const values = sums.map((s) => s.value);
    const percents = sums.map((s) => pct(s.value, s.max)).filter((p): p is number => p != null);
    const maxes = [...new Set(sums.filter((s) => s.max).map((s) => s.max))].sort((x, y) => x - y);
    const percent = percents.length ? mean(percents) : null;
    return {
      n: b.n,
      title: b.title,
      values,
      mean: mean(values),
      maxText: maxes.length > 1 ? `${maxes[0]}-${maxes[maxes.length - 1]}` : String(maxes[0] ?? ""),
      percent,
      grade: reportBlockGrade(percent),
    };
  });
  // Пункты: средний процент по урокам, где пункт учитывается.
  const allObservations = lessonRows.flatMap((l) => l.observations || [l]);
  const itemStats = REPORT_BLOCKS.flatMap((b) =>
    b.codes.map((code) => {
      const found = lessonRows
        .map((l) => l.score.items.find((i) => i.code === code))
        .filter((i): i is DirectItem => Boolean(i && !i.na && i.value != null));
      if (!found.length) return null;
      const value = mean(found.map((i) => i.value))!;
      const max = mean(found.map((i) => i.max))!;
      const percent = mean(found.map((i) => (i.value! / i.max) * 100))!;
      return {
        block: b.n,
        code,
        full: found.every((i) => i.value === i.max),
        weakAllowed: reportWeakAllowed(code, allObservations),
        item: {
          code: reportItemCode(code),
          title: reportItemTitle(code),
          value,
          max,
          percent,
          text: "",
        } as TeacherPdfItem,
      };
    }),
  ).filter((s): s is NonNullable<typeof s> => s != null);
  const good = blocks
    .filter((b) => b.grade === "сильная сторона")
    .map((b) => ({
      n: b.n,
      title: b.title,
      items: itemStats.filter((s) => s.block === b.n && s.full).map((s) => ({ code: s.item.code, title: s.item.title })),
    }));
  const improve = blocks
    .map((b) => ({
      n: b.n,
      title: b.title,
      items: itemStats
        .filter((s) => s.block === b.n && s.item.percent < 70 && s.weakAllowed)
        .map((s) => s.item),
    }))
    .filter((b) => b.items.length);
  const byCode = (a: { code: string }, b: { code: string }) => a.code.localeCompare(b.code, "ru", { numeric: true });
  // «Сильные стороны»: все пункты из колонки «Хорошо»; без формулировки в справочнике только название пункта.
  const goodCodes = new Set(good.flatMap((b) => b.items.map((i) => i.code)));
  const strengths = itemStats
    .filter((s) => goodCodes.has(s.item.code))
    .map((s) => ({ ...s.item, text: REPORT_PHRASES[s.code]?.strength?.trim() || "" }));
  // «Над чем стоит работать»: все пункты из колонки «Нужно усилить» (Ира, 10.12.2026), от самого низкого;
  // без формулировки в справочнике только название пункта.
  const improveCodes = new Set(improve.flatMap((b) => b.items.map((i) => i.code)));
  const growth = itemStats
    .filter((s) => improveCodes.has(s.item.code))
    .sort((a, b) => a.item.percent - b.item.percent || byCode(a.item, b.item))
    .map((s) => ({ ...s.item, text: REPORT_PHRASES[s.code]?.growth?.trim() || "" }));
  const lessonPercents = lessonRows
    .filter((l) => l.score.total != null)
    .map((l) => scorePercent(l))
    .filter((p): p is number => p != null);
  const percent = lessonPercents.length ? mean(lessonPercents) : null;
  let observerLowest: TeacherPdfData["observerLowest"] = null;
  for (const l of lessons)
    for (const level of l.observerLevels)
      if (level >= 0 && (!observerLowest || level < observerLowest.level || (level === observerLowest.level && l.date > observerLowest.date)))
        observerLowest = { level, date: l.date };
  const first = own[0];
  return {
    teacher: first?.teacher || "",
    department: first?.department || "",
    subjects: [...new Set(own.map((v) => v.subject).filter(Boolean))],
    from: period.from,
    to: period.to,
    periodLabel: period.label,
    lessonCount: lessons.length,
    observationCount: own.length,
    percent,
    scoreLevel: levelIndex(percent),
    observerLowest,
    lessons,
    blocks,
    good,
    improve,
    strengths,
    growth,
  };
}

/* ───────────── Отчёт по уроку для учителя и «Отчёты по урокам кафедры» (ТЗ 15.12.2026) ───────────── */

/** Формат отчёта для учителя: переключатель у троих из списка, по умолчанию «без баллов». */
export type TeacherReportFormat = "no_scores" | "with_scores";
export const TEACHER_REPORT_FORMATS: { id: TeacherReportFormat; label: string }[] = [
  { id: "no_scores", label: "без баллов" },
  { id: "with_scores", label: "с баллами" },
];
export const DEFAULT_TEACHER_REPORT_FORMAT: TeacherReportFormat = "no_scores";
export const teacherReportFormatLabel = (f: TeacherReportFormat) =>
  TEACHER_REPORT_FORMATS.find((x) => x.id === f)?.label || "без баллов";

/** «Наблюдатель 1», «Наблюдатель 2»: по порядку отправки чек-листов. */
export const observerAlias = (index: number) => `Наблюдатель ${index + 1}`;
const capitalized = (s: string) => (s ? s[0].toLocaleUpperCase("ru") + s.slice(1) : s);

export type TeacherReportBlockGrade = "сильная сторона" | "норма" | "зона роста" | "не оценивался";
type TeacherReportHead = {
  teacher: string;
  department: string;
  date: string;
  className: string;
  subject: string;
  online: boolean;
  observerCount: number;
  /** Уровень урока словами: меньший из уровня по баллам и оценок наблюдателей. */
  lessonLevel: string;
};
/** Формат «без баллов»: уровни и оценки только словами, ни одного балла, максимума и процента. */
export type TeacherLessonReportNoScores = TeacherReportHead & {
  format: "no_scores";
  blocks: { n: number; title: string; grade: TeacherReportBlockGrade }[];
  strengths: { code: string; title: string }[];
  growth: { code: string; title: string; answers: { name: string; answer: string }[] }[];
  reviews: { name: string; level: string; text: string }[];
};
/** Формат «с баллами»: полный отчёт v4, ФИО наблюдателей заменены на «Наблюдатель N». */
export type TeacherLessonReportWithScores = TeacherReportHead & Omit<LessonPdfData, keyof TeacherReportHead> & { format: "with_scores" };
export type TeacherLessonReport = TeacherLessonReportNoScores | TeacherLessonReportWithScores;

/** Уровень урока: меньший из уровня по баллам (с ограничителем) и самой низкой оценки наблюдателя; -1 без оценок. */
export function lessonLevelIndex(data: Pick<LessonPdfData, "scoreLevel" | "observerLevels">): number {
  const levels = [data.scoreLevel, ...data.observerLevels].filter((i) => i >= 0);
  return levels.length ? Math.min(...levels) : -1;
}

/**
 * Уровень урока везде одинаково (экраны «Сводки», Excel аналитики и кафедры, PDF, отчёт учителю):
 * меньший из уровня по баллам с ограничителем и самой низкой оценки наблюдателя; -1 без оценок.
 */
export function visitLessonLevelIndex(lesson: ReportVisit): number {
  const observations = lesson.observations?.length ? lesson.observations : [lesson];
  return lessonLevelIndex({
    scoreLevel: effectiveLevelIndex(lesson),
    observerLevels: observations.map((v) => observerRatingIndex(v.rating)),
  });
}

/** Урок с наблюдениями по порядку отправки (номер чек-листа растёт с отправкой). */
function inSendOrder(lesson: ReportVisit): ReportVisit {
  const observations = [...(lesson.observations?.length ? lesson.observations : [lesson])].sort((a, b) => a.id - b.id);
  return { ...lesson, observations };
}

/**
 * Данные отчёта для учителя из одного источника (lessonPdfData) с явным белым списком полей.
 * withScores=false: без баллов, максимумов, процентов; withScores=true: полный отчёт v4.
 * В обоих форматах вместо ФИО наблюдателей «Наблюдатель 1», «Наблюдатель 2»; комментария руководителя нет.
 */
export function teacherLessonReportData(lesson: ReportVisit, opts: { withScores: boolean }): TeacherLessonReport {
  const data = lessonPdfData(inSendOrder(lesson));
  const head: TeacherReportHead = {
    teacher: shortName(data.teacher),
    department: data.department,
    date: data.date,
    className: data.className,
    subject: data.subject,
    online: data.online,
    observerCount: data.observers.length,
    lessonLevel: levelLower(lessonLevelIndex(data)),
  };
  if (opts.withScores) {
    return {
      ...head,
      format: "with_scores",
      observers: data.observers.map((_, i) => observerAlias(i)),
      total: data.total,
      max: data.max,
      percent: data.percent,
      preliminary: data.preliminary,
      scoreLevel: data.scoreLevel,
      observerLevels: data.observerLevels,
      observerLowest: data.observerLowest,
      limit: data.limit,
      blocks: data.blocks.map((b) => ({ n: b.n, title: b.title, values: b.values, mean: b.mean, max: b.max, percent: b.percent })),
      totalRow: { values: data.totalRow.values, mean: data.totalRow.mean, max: data.totalRow.max, percent: data.totalRow.percent },
      strengths: data.strengths.map((s) => ({ code: s.code, title: s.title })),
      weak: data.weak.map((w) => ({
        code: w.code,
        title: w.title,
        answers: w.answers.map((a, i) => ({ name: observerAlias(i), answer: a.answer })),
        value: w.value,
        max: w.max,
        percent: w.percent,
      })),
      reviews: data.reviews.map((r, i) => ({
        name: observerAlias(i),
        scoreLevel: r.scoreLevel,
        observerLevel: r.observerLevel,
        text: r.text,
        practice: r.practice,
      })),
    };
  }
  return {
    ...head,
    format: "no_scores",
    blocks: data.blocks.map((b) => ({
      n: b.n,
      title: b.title,
      grade: (reportBlockGrade(b.max ? b.percent : null) || "не оценивался") as TeacherReportBlockGrade,
    })),
    strengths: data.strengths.map((s) => ({ code: s.code, title: capitalized(s.title) })),
    growth: data.weak.map((w) => ({
      code: w.code,
      title: capitalized(w.title),
      answers: w.answers.map((a, i) => ({ name: observerAlias(i), answer: a.answer })),
    })),
    reviews: data.reviews.map((r, i) => ({ name: observerAlias(i), level: levelLower(r.observerLevel), text: r.text })),
  };
}

/** Формы имени для поиска в тексте: фамилия (от 4 букв) и «Фамилия И.О.». */
function nameForms(full: string): string[] {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words[0].length < 4) return [];
  return [words[0], shortName(full)];
}
const textKey = (s: string) => ` ${s.toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/[^\p{L}\p{N}.]+/gu, " ")} `;
/**
 * Упомянуто ли в отзывах отчёта для учителя имя наблюдателя этого урока (ФИО учителя не считается).
 * Текст не вырезается: руководитель видит предупреждение «В отзыве упомянуто имя наблюдателя».
 */
export function reviewMentionsObserver(report: TeacherLessonReport, observerNames: string[], teacherName = ""): boolean {
  const teacher = reportPersonKey(teacherName);
  const texts = report.reviews.map((r) => textKey(`${r.text} ${"practice" in r ? r.practice : ""}`));
  return observerNames
    .filter((n) => n && reportPersonKey(n) !== teacher)
    .flatMap(nameForms)
    .some((form) => {
      const f = textKey(form).trim();
      return f.length >= 4 && texts.some((t) => t.includes(` ${f}`));
    });
}

/** Отпечаток данных урока: номера чек-листов и число их правок (так же считает сервер). */
export function lessonReportFingerprint(
  ids: number[],
  rows: { id: number; edit?: { count: number } | null }[],
): string {
  const edits = new Map(rows.map((r) => [r.id, Number(r.edit?.count) || 0]));
  return [...ids].sort((a, b) => a - b).map((id) => `${id}:${edits.get(id) || 0}`).join(",");
}

/** Урок раздела «Отчёты по урокам кафедры»: ключ урока и номера его чек-листов. */
export const lessonReportKey = (lesson: ReportVisit) => lesson.pairKey || `response:${lesson.id}`;
export const lessonReportIds = (lesson: ReportVisit) =>
  (lesson.observations?.length ? lesson.observations : [lesson]).map((v) => v.id).sort((a, b) => a - b);

/** Уроки раздела: только с полным итогом; урок = учитель + дата + предмет + класс, несколько наблюдателей = одна строка. */
export function departmentReportLessons(visits: ReportVisit[]): ReportVisit[] {
  return lessonObservations(visits.filter((v) => !v.self))
    .filter((l) => l.score.total != null)
    .sort((a, b) => b.date.localeCompare(a.date) || a.teacher.localeCompare(b.teacher, "ru"));
}

export type LessonReportDelivery = {
  id: string;
  version: number;
  format: TeacherReportFormat;
  fingerprint: string;
  sent_at: string;
  sent_by_name: string;
  opened_at: string | null;
};
export type LessonReportStatus = "Новый" | "Просмотрен" | "Отправлен" | "Открыт учителем" | "Есть обновление";
/** Статус урока для руководителя: по его просмотру, последней отправке и текущим чек-листам. */
export function lessonReportStatus(
  stored: { viewed_by_me: string | null; deliveries: LessonReportDelivery[] } | undefined,
  fingerprint: string,
): LessonReportStatus {
  const last = stored?.deliveries[stored.deliveries.length - 1];
  if (!last) return stored?.viewed_by_me ? "Просмотрен" : "Новый";
  if (last.fingerprint !== fingerprint) return "Есть обновление";
  return last.opened_at ? "Открыт учителем" : "Отправлен";
}
/** Фильтры раздела: период по дате урока (включительно) и фамилия учителя или наблюдателя (часть слова, без учёта регистра и ё). */
export function lessonReportMatches(
  lesson: Pick<ReportVisit, "date" | "teacher" | "visitor" | "observations">,
  f: { from?: string; to?: string; name?: string },
): boolean {
  const date = String(lesson.date || "").slice(0, 10);
  if (f.from && date < f.from) return false;
  if (f.to && date > f.to) return false;
  const norm = (s: string) => s.toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
  const q = norm(f.name || "");
  if (!q) return true;
  const people = [lesson.teacher, ...(lesson.observations?.length ? lesson.observations : [lesson]).map((o) => o.visitor)];
  return people.some((p) => norm(String(p || "")).includes(q));
}
/** Текст окна подтверждения отправки по текущему формату. */
export function teacherReportConfirmText(format: TeacherReportFormat): string {
  return format === "with_scores"
    ? "Учитель получит отчёт с баллами, без имён наблюдателей. Отправить?"
    : "Учитель получит отчёт без баллов и без имён наблюдателей: уровень урока, оценки блоков, сильные стороны, над чем работать, отзывы наблюдателей. Отправить?";
}

/* ───────────── Вкладка «Онлайн-уроки» (ТЗ 12.12.2026) ───────────── */

/** Разделы вкладки «Онлайн-уроки» (переключатель под фильтрами). */
export const ONLINE_SECTIONS = [
  ["lessons", "Уроки"],
  ["teachers", "Учителя"],
  ["criteria", "Критерии"],
  ["tutor", "Тьюторские листы"],
] as const;
export type OnlineSection = (typeof ONLINE_SECTIONS)[number][0];
export function onlineSectionFor(raw: string | null): OnlineSection {
  return ONLINE_SECTIONS.some(([id]) => id === raw) ? (raw as OnlineSection) : "lessons";
}

const normText = (s: string) => s.trim().toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/\s+/g, " ");

/**
 * Тьюторский лист к онлайн-уроку: тот же учитель, дата и класс. Если таких уроков несколько
 * (разные предметы), берётся урок того же предмета; неоднозначный лист остаётся без ссылки.
 */
export function tutorLessonFor(record: TutorRecord, lessons: ReportVisit[]): ReportVisit | null {
  if (!record.teacher || !record.date || !record.className) return null;
  const key = reportPersonKey(record.teacher),
    cls = reportClassKey(record.className);
  const same = lessons.filter(
    (l) => l.online && !l.self && l.teacherKey === key && l.date === record.date && reportClassKey(l.className) === cls,
  );
  if (same.length === 1) return same[0];
  const bySubject = same.filter((l) => normText(l.subject) === normText(record.subject));
  return bySubject.length === 1 ? bySubject[0] : null;
}

/** Связи листов с уроками: лист → урок (id первого наблюдения урока) и урок → листы. */
export function linkTutorSheets(records: TutorRecord[], visits: ReportVisit[]) {
  const lessons = lessonObservations(visits.filter((v) => v.online && !v.self));
  const lessonOf = new Map<number, ReportVisit>();
  const sheetsOf = new Map<string, TutorRecord[]>();
  const lessonKey = (l: ReportVisit) => l.pairKey || `response:${l.id}`;
  for (const r of records) {
    const lesson = tutorLessonFor(r, lessons);
    if (!lesson) continue;
    lessonOf.set(r.id, lesson);
    sheetsOf.set(lessonKey(lesson), [...(sheetsOf.get(lessonKey(lesson)) || []), r]);
  }
  return {
    lessonOf,
    /** Листы урока (или любого его наблюдения). */
    sheetsFor: (v: ReportVisit) => sheetsOf.get(lessonKey(v)) || [],
  };
}

export type OnlineTeacherRow = {
  key: string;
  name: string;
  department: string;
  lessons: number;
  /** Средний итог в % (равный вес уроков учителя), null без полных итогов. */
  average: number | null;
  /** Самая низкая оценка наблюдателя (1…5) и дата урока. */
  lowest: { value: number; label: string; date: string } | null;
};
/** «Учителя» вкладки «Онлайн-уроки»: одна строка на учителя, только по онлайн-урокам (rows уже отобраны). */
export function onlineTeacherRows(rows: ReportVisit[], teachers: ReportTeacher[]): OnlineTeacherRow[] {
  const online = rows;
  const keys = [...new Set(online.filter((v) => !v.self).map((v) => v.teacherKey))];
  return keys
    .map((key) => {
      const own = online.filter((v) => v.teacherKey === key);
      const person = teachers.find((t) => t.key === key);
      const first = own.find((v) => !v.self)!;
      const observer = observerLevel(own);
      return {
        key,
        name: person?.name || first.teacher,
        department: person?.department || first.department,
        lessons: lessonObservations(own).length,
        average: schoolAverage(own),
        lowest: observer
          ? { value: observer.lowest, label: LEVELS[observer.lowest - 1], date: observer.lowestDate }
          : null,
      };
    })
    .sort(
      (a, b) =>
        (b.average ?? -1) - (a.average ?? -1) || a.name.localeCompare(b.name, "ru"),
    );
}

export type OnlineCriterionRow = { code: string; title: string; max: number; value: number | null; count: number };
export type OnlineCriteriaBlock = { code: string; title: string; items: OnlineCriterionRow[] };
/**
 * «Критерии» вкладки «Онлайн-уроки»: средние по оцениваемым пунктам онлайн-формы, по блокам формы.
 * Считаются только чек-листы, заполненные по онлайн-форме; «не применимо» (например, 10.1 не на русском,
 * математике или английском) в среднее не входит.
 */
export function onlineCriteriaBlocks(
  lessons: ReportVisit[],
  onlineSections: { code?: string; title?: string; questions: { id: string; code: string; text: string }[] }[] | undefined,
): OnlineCriteriaBlock[] {
  const scored = lessons.filter((v) => v.score.items[0]?.version === RUBRIC_ONLINE_VERSION);
  return (onlineSections || [])
    .map((section, index) => ({
      code: section.code || String(index + 1),
      title: section.title || "",
      items: section.questions
        .map((q) => {
          const values = scored.flatMap((v) =>
            v.score.items.filter((i) => i.sourceId === q.id && i.value != null && !i.na),
          );
          const any = scored.flatMap((v) => v.score.items.filter((i) => i.sourceId === q.id));
          return any.length || scored.length === 0
            ? { code: q.code, title: q.text, max: any[0]?.max ?? 0, value: mean(values.map((i) => i.value)), count: values.length }
            : null;
        })
        .filter((x): x is OnlineCriterionRow => x != null && x.max > 0),
    }))
    .filter((b) => b.items.length);
}

/** Короткие ответы тьюторского листа 1.1-1.4 по порядку вариантов формы. */
export const TUTOR_SHORT_ANSWERS: Record<string, string[]> = {
  "1.1": ["у всех / большинства", "частично", "выкл. у большинства", "выкл. у всех"],
  "1.2": ["в кадре, рабочая поза", "поза расслабленная", "частично вне кадра", "вне кадра"],
  "1.3": ["опрятный", "есть замечания", "неопрятный", "оценить невозможно"],
  "1.4": ["чёткое", "недостаточное / размытое", "оценить невозможно"],
};
export function tutorShortAnswer(
  code: string,
  answer: string,
  options: string[] | undefined,
): string {
  const index = (options || []).findIndex((o) => normText(o) === normText(answer));
  return (index >= 0 && TUTOR_SHORT_ANSWERS[code]?.[index]) || answer;
}

/** Сводка тьюторских листов по 1.1: «включены у всех / большинства», «частично», «выключены у большинства / у всех». */
export function tutorCameraSummary(records: TutorRecord[], options: string[] | undefined) {
  const at = (r: TutorRecord) =>
    (options || []).findIndex((o) => normText(o) === normText(r.score.items.find((i) => i.code === "1.1")?.answer || ""));
  const indexes = records.map(at);
  return {
    total: records.length,
    on: indexes.filter((i) => i === 0).length,
    partly: indexes.filter((i) => i === 1).length,
    off: indexes.filter((i) => i === 2 || i === 3).length,
  };
}

/** Фильтры вкладки для тьюторских листов: период, кафедра (по учителю), поиск по ФИО учителя или тьютора. */
export function filterTutorSheets(
  records: TutorRecord[],
  filter: { from?: string | null; to?: string | null; department?: string; search?: string; departmentOf: (r: TutorRecord) => string },
): TutorRecord[] {
  const search = (filter.search || "").toLocaleLowerCase("ru");
  return records.filter(
    (r) =>
      (!filter.from || (r.date && r.date >= filter.from)) &&
      (!filter.to || (r.date && r.date <= filter.to)) &&
      (!filter.department || filter.departmentOf(r) === filter.department) &&
      (!search || `${r.teacher} ${r.tutor}`.toLocaleLowerCase("ru").includes(search)),
  );
}

/* ───────────── Excel «Отчёт кафедры за период» (ТЗ 21.12.2026) ───────────── */

/** Ячейка выгрузки: текст, число или процент (число с одним знаком после запятой). */
export type XlsxCell = string | number | { percent: number };
export type XlsxSheet = { name: string; rows: XlsxCell[][]; highlight?: number[] };

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ruDay = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") : "");

/** Быстрые кнопки периода: модули из VISIT_DYNAMICS_MODULES (как в «Динамике»), учебный год и текущий месяц. */
export function departmentExportPresets(now = new Date()): { label: string; from: string; to: string }[] {
  const today = isoDay(now);
  const module = (n: number) => VISIT_DYNAMICS_MODULES.find((m) => m.name === `${n}-й модуль`);
  const out: { label: string; from: string; to: string }[] = [];
  for (const n of [2, 1]) {
    const m = module(n);
    if (m) out.push({ label: m.name, from: m.from, to: m.to });
  }
  out.push({ label: "С начала года", from: REPORT_START, to: today });
  out.push({ label: "Текущий месяц", from: `${today.slice(0, 8)}01`, to: today });
  return out;
}

/** Период выгрузки: пустые даты фильтра раздела = с начала учебного года по сегодня. */
export function departmentExportPeriod(from: string, to: string, now = new Date()): { from: string; to: string } {
  return { from: from || REPORT_START, to: to || isoDay(now) };
}

/** «Кафедра_математики_и_информатики_09.11.2026-10.01.2027.xlsx». */
export function departmentWorkbookFileName(department: string, from: string, to: string): string {
  const name = department
    .replace(/^кафедра\s+/i, "")
    .replace(/[\\/:*?"<>|«»]+/g, "")
    .trim()
    .replace(/\s+/g, "_");
  return `Кафедра_${name || "без_названия"}_${ruDay(from)}-${ruDay(to)}.xlsx`;
}

export type DepartmentPeriodSummary = {
  visited: number;
  total: number;
  lessons: number;
  observations: number;
  average: number | null;
  levels: number[];
  withoutLevel: number;
  support: number;
  supportByGroup: Record<AttentionGroup, number>;
  observerLower: number;
};

const percentCell = (v: number | null | undefined): XlsxCell =>
  v == null || !Number.isFinite(v) ? "" : { percent: Math.round(v * 10) / 10 };
const scoreText = (v: number) => String(Math.round(v * 10) / 10).replace(".", ",");
const levelName = (i: number) => (i >= 0 ? LEVELS[i] : "нет оценки");
const lessonDateKey = (a: ReportVisit, b: ReportVisit) =>
  a.date.localeCompare(b.date) || a.teacher.localeCompare(b.teacher, "ru") || a.className.localeCompare(b.className, "ru");

/** Статус отчёта учителю для выгрузки: отправка, открытие учителем или новые правки после отправки. */
function deliveryStatusText(
  stored: { viewed_by_me: string | null; deliveries: LessonReportDelivery[] } | undefined,
  fingerprint: string,
): string {
  const last = stored?.deliveries[stored.deliveries.length - 1];
  if (!last) return "не отправлен";
  const status = lessonReportStatus(stored, fingerprint);
  const when = ruDay(last.sent_at);
  return status === "Открыт учителем"
    ? `отправлен ${when}, открыт учителем`
    : status === "Есть обновление"
      ? `отправлен ${when}, после отправки есть правки`
      : `отправлен ${when}`;
}

/** Оценка наблюдателя по уроку: «Высокий» или «Иванов И. И.: высокий; Петров П. П.: средний». */
function observerRatingsText(lesson: ReportVisit): string {
  const observations = lesson.observations?.length ? lesson.observations : [lesson];
  const rated = observations.filter((v) => observerRatingIndex(v.rating) >= 0);
  if (!rated.length) return "нет оценки";
  if (observations.length === 1) return LEVELS[observerRatingIndex(rated[0].rating)];
  return rated.map((v) => `${shortName(v.visitor)}: ${levelLower(observerRatingIndex(v.rating))}`).join("; ");
}

const dayMonth = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : "без даты");
const percentText = (v: number) => `${String(Math.round(v * 10) / 10).replace(".", ",")} %`;
const observerNameFor = (lesson: ReportVisit, v: ReportVisit) =>
  (lesson.observations?.length || 1) > 1 ? ` ${shortName(v.visitor)}` : "";

/**
 * Расхождение урока словами для Excel: «по баллам высокий, оценка наблюдателя средний»; при нескольких
 * наблюдателях у каждого свой чек-лист: «у наблюдателя Т.У.: по его баллам высокий, его оценка очень высокий».
 */
export function lessonMismatchWords(lesson: ReportVisit): string {
  const several = (lesson.observations?.length || 1) > 1;
  return observerMismatches(lesson)
    .map((m) =>
      several
        ? `у наблюдателя ${shortName(m.visit.visitor)}: по его баллам ${lower(m.score)}, его оценка ${lower(m.observer)}`
        : `по баллам ${lower(m.score)}, оценка наблюдателя ${lower(m.observer)}`,
    )
    .join("; ");
}

/**
 * Почему учитель в «Нужна методическая поддержка», человеческим языком (Ира, 21.12.2026):
 * «оба урока ниже 70 %; 09.12 наблюдатель оценил урок как «очень низкий»»,
 * «03.12: по баллам «очень высокий», наблюдатель оценил «средний»». Правила групп не меняются (attentionTeachers).
 */
export function supportReasonWords(rows: ReportVisit[]): string {
  const lessons = lessonObservations(rows).sort((a, b) => a.date.localeCompare(b.date));
  const full = lessons.filter((l) => scorePercent(l) != null);
  const low = full.filter((l) => scorePercent(l)! < 70);
  const parts: string[] = [];
  if (low.length && low.length === full.length && full.length > 1) {
    parts.push(full.length === 2 ? "оба урока ниже 70 %" : `все ${full.length} ${pluralRu(full.length, ["урок", "урока", "уроков"])} ниже 70 %`);
  } else if (low.length === 1) {
    parts.push(`урок ${dayMonth(low[0].date)} ниже 70 % (${percentText(scorePercent(low[0])!)})`);
  } else if (low.length > 1) {
    parts.push(`${low.length} ${pluralRu(low.length, ["урок", "урока", "уроков"])} из ${full.length} ниже 70 % (${low.map((l) => dayMonth(l.date)).join(", ")})`);
  }
  const below50 = low.filter((l) => scorePercent(l)! < 50);
  if (below50.length && !(low.length === 1 && below50.length === 1))
    parts.push(`ниже 50 %: ${below50.map((l) => dayMonth(l.date)).join(", ")}`);
  else if (below50.length) parts[parts.length - 1] = parts[parts.length - 1].replace("ниже 70 %", "ниже 50 %");
  const average = schoolAverage(rows);
  if (average != null && average < 70 && !(low.length === full.length && full.length > 1))
    parts.push(`средний итог ${percentText(average)}`);
  for (const l of lessons) {
    const percent = scorePercent(l);
    const seen = new Set<string>();
    for (const m of observerMismatches(l)) {
      if (m.observer >= m.score || m.observer > 2 || (m.observer === 2 && percent == null)) continue;
      const name = observerNameFor(l, m.visit);
      seen.add(m.visit.visitor);
      parts.push(
        m.observer <= 1
          ? `${dayMonth(l.date)} наблюдатель${name} оценил урок как «${lower(m.observer)}»`
          : `${dayMonth(l.date)}: по баллам «${lower(m.score)}», наблюдатель${name} оценил «${lower(m.observer)}»`,
      );
    }
    if (percent == null)
      for (const v of l.observations || [l]) {
        const r = v.self ? -1 : observerRatingIndex(v.rating);
        if (r >= 0 && r <= 1 && !seen.has(v.visitor))
          parts.push(`${dayMonth(l.date)} наблюдатель${observerNameFor(l, v)} оценил урок как «${lower(r)}»`);
      }
    const limit = percent != null && percent >= 70 ? levelLimitCodes(l) : [];
    if (limit.length)
      parts.push(`${dayMonth(l.date)}: уровень урока ограничен «средним» (${pluralRu(limit.length, ["пункт", "пункта", "пунктов"])} ${limit.join(", ")})`);
  }
  return [...new Set(parts)].join("; ");
}

/** Строка урока: общая для листов «Уроки» и «Онлайн-уроки». */
export const DEPARTMENT_LESSON_HEADERS = [
  "Дата",
  "Учитель",
  "Класс",
  "Предмет",
  "Наблюдатели",
  "Итог",
  "Процент",
  "Уровень по баллам",
  "Ограничитель (пункты)",
  "Оценка наблюдателя",
  "Уровень урока",
  "Расхождение",
  "Отчёт учителю",
];
function departmentLessonRow(
  lesson: ReportVisit,
  status: (lesson: ReportVisit) => string,
): XlsxCell[] {
  const observations = lesson.observations?.length ? lesson.observations : [lesson];
  const data = lessonPdfData(lesson);
  const total =
    lesson.score.total != null
      ? `${scoreText(lesson.score.total)} из ${lesson.score.max}`
      : preliminaryPercent(lesson) != null
        ? "предварительный"
        : "нет итога";
  return [
    ruDay(lesson.date),
    lesson.teacher,
    lesson.className,
    lesson.subject,
    observations.map((v) => v.visitor || "Наблюдатель не указан").join(", "),
    total,
    percentCell(scorePercent(lesson) ?? preliminaryPercent(lesson)),
    levelName(effectiveLevelIndex(lesson)),
    levelLimitCodes(lesson).join(", "),
    observerRatingsText(lesson),
    levelName(lessonLevelIndex(data)),
    lessonMismatchWords(lesson),
    status(lesson),
  ];
}

/**
 * Excel руководителя кафедры за период (листы 1-8). Всё считается теми же функциями, что «Сводка»
 * и «Результаты учителей» аналитики с фильтром кафедры и периода: только очные уроки, урок = учитель + дата
 * + класс + предмет (несколько наблюдателей = одна строка), самоанализ не считается, охват без выбывших
 * и администрации. Уровень урока = меньший из уровня по баллам и оценок наблюдателей.
 */
export function departmentPeriodWorkbook(p: {
  report: { visits: ReportVisit[]; teachers: ReportTeacher[] };
  directory: LessonVisitDirectory;
  /** Название кафедры, как в аналитике (ReportVisit.department). */
  department: string;
  from: string;
  to: string;
  lessons?: Record<string, { viewed_by_me: string | null; deliveries: LessonReportDelivery[] }>;
  responses?: { id: number; edit?: { count: number } | null }[];
  /** Чек-листы, где учитель справочника был наблюдателем (любые кафедры), от сервера раздела. */
  observerVisits?: { teacherId: string; date: string }[];
  exportedAt?: Date;
}): { sheets: XlsxSheet[]; summary: DepartmentPeriodSummary } {
  const { report, directory, department, from, to } = p;
  const inPeriod = (v: ReportVisit) => v.date >= from && v.date <= to;
  // Как «Сводка» с фильтром кафедры и периодом «Свой»: selectReportRows(format offline) → период.
  const rows = selectReportRows(report.visits, { department, format: "offline" }).filter(inPeriod);
  const lessons = lessonObservations(rows).sort(lessonDateKey);
  const teachers = report.teachers
    .filter((t) => t.department === department)
    .map((t) => ({ ...t, rows: rows.filter((v) => v.teacherKey === t.key) }));
  const coverage = visitCoverage(offlineCoverageTeachers(report.teachers), directory, { from, to, department });
  const onlineLessons = lessonObservations(
    selectReportRows(report.visits, { department, format: "online" }).filter((v) => !v.self && inPeriod(v)),
  ).sort(lessonDateKey);
  const support = attentionTeachers(teachers);
  const average = schoolAverage(rows);
  const levelOf = visitLessonLevelIndex;
  const levels = LEVELS.map((_, i) => lessons.filter((l) => levelOf(l) === i).length);
  const observerLower = lessons.filter((l) => mismatchByDirection(l).lower).length;
  const supportByGroup = { A: 0, B: 0, C: 0 } as Record<AttentionGroup, number>;
  for (const t of support) supportByGroup[t.group] += 1;
  const summary: DepartmentPeriodSummary = {
    visited: coverage.visited,
    total: coverage.total,
    lessons: lessons.length,
    observations: rows.filter((v) => !v.self).length,
    average,
    levels,
    withoutLevel: lessons.length - levels.reduce((n, c) => n + c, 0),
    support: support.length,
    supportByGroup,
    observerLower,
  };
  const status = (lesson: ReportVisit) =>
    deliveryStatusText(
      p.lessons?.[lessonReportKey(lesson)],
      lessonReportFingerprint(lessonReportIds(lesson), p.responses || []),
    );
  const at = p.exportedAt || new Date();
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

  const sheet1: XlsxCell[][] = [
    ["Показатель", "Значение"],
    ["Кафедра", department],
    ["Период", `${ruDay(from)}-${ruDay(to)}`],
    ["Посещено учителей (очно)", `${coverage.visited} из ${coverage.total}`],
    ["Уроков", summary.lessons],
    ["Наблюдений", summary.observations],
    ["Средний итог кафедры", average == null ? "нет полных итогов" : percentCell(average)],
    ["Уровень среднего итога", average == null ? "нет оценки" : LEVELS[levelIndex(average)]],
    ...LEVELS.map((name, i): XlsxCell[] => [`Уроков с уровнем «${name}»`, levels[i]]),
    ...(summary.withoutLevel ? [["Уроков без итога и оценки наблюдателя", summary.withoutLevel] as XlsxCell[]] : []),
    ["Учителей в группе «Нужна методическая поддержка»", summary.support],
    ...ATTENTION_GROUP_ORDER.map((g): XlsxCell[] => [`  из них «${ATTENTION_GROUP_NAMES[g]}»`, supportByGroup[g]]),
    ["Уроков с расхождением «наблюдатель ниже баллов»", observerLower],
    ["Дата и время выгрузки", `${ruDay(isoDay(at))} ${time}`],
  ];

  const onlineDates = new Map<string, string[]>();
  for (const l of onlineLessons) onlineDates.set(l.teacherKey, [...(onlineDates.get(l.teacherKey) || []), ruDay(l.date)]);
  const sheet2: XlsxCell[][] = [
    ["ФИО учителя", "Пометка"],
    ...[...coverage.notVisited]
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map((t): XlsxCell[] => {
        const dates = [...new Set(onlineDates.get(t.key) || [])];
        return [t.name, dates.length ? `был онлайн-урок (${dates.join(", ")})` : ""];
      }),
  ];

  const supportByKey = new Map(support.map((t) => [t.key, t]));
  // «Статус» (Ира, 21.12.2026): почему строк в «Итогах учителей» больше, чем «Посещено».
  const excludedDepartments = new Set(COVERAGE_EXCLUDED_DEPARTMENT_IDS);
  const departmentLabel = (id: string) =>
    (directory.departments.find((d) => d.id === id)?.name || "").replace(/^кафедра\s+/i, "").toLocaleLowerCase("ru");
  const rosterStatus = new Map<string, string>();
  for (const t of directory.retiredTeachers || []) rosterStatus.set(reportPersonKey(t.name), "выбыл");
  for (const t of directory.teachers)
    rosterStatus.set(
      reportPersonKey(t.name),
      excludedDepartments.has(t.departmentId)
        ? `не в охвате (${departmentLabel(t.departmentId)})`
        : t.coverage === false
          ? "не в охвате"
          : "",
    );
  const statusOf = (key: string) => rosterStatus.get(key) ?? "нет в справочнике";
  const sheet3: XlsxCell[][] = [
    [
      "ФИО",
      "Статус",
      "Уроков",
      "Средний итог",
      "Уровень по баллам",
      "Самая низкая оценка наблюдателя",
      "Дата этой оценки",
      "Группа поддержки",
      "Причина",
      "Расхождений",
    ],
    ...teachers
      .filter((t) => lessonObservations(t.rows).length)
      .sort((a, b) => a.name.localeCompare(b.name, "ru"))
      .map((t): XlsxCell[] => {
        const own = lessonObservations(t.rows);
        const avg = schoolAverage(t.rows);
        const observer = observerLevel(t.rows);
        const s = supportByKey.get(t.key);
        return [
          t.name,
          statusOf(t.key),
          own.length,
          avg == null ? "нет полного итога" : percentCell(avg),
          avg == null ? "нет оценки" : LEVELS[levelIndex(avg)],
          observer ? LEVELS[observer.lowest - 1] : "нет оценки",
          observer ? ruDay(observer.lowestDate) : "",
          s ? ATTENTION_GROUP_NAMES[s.group] : "",
          s ? supportReasonWords(t.rows) : "",
          own.reduce((n, l) => n + observerMismatches(l).length, 0),
        ];
      }),
  ];

  const sheet4: XlsxCell[][] = [DEPARTMENT_LESSON_HEADERS, ...lessons.map((l) => departmentLessonRow(l, status))];

  const sheet5: XlsxCell[][] = [
    ["Учитель", "Группа", "Причина", "Уроки (даты)"],
    ...ATTENTION_GROUP_ORDER.flatMap((g) =>
      support
        .filter((t) => t.group === g)
        .sort((a, b) => a.name.localeCompare(b.name, "ru"))
        .map((t): XlsxCell[] => {
          const flagged = lessonObservations(t.rows)
            .filter((l) => lessonAttention(l).below70)
            .sort(lessonDateKey)
            .map((l) => `${ruDay(l.date)} (${[l.className, l.subject].filter(Boolean).join(", ")})`);
          return [
            t.name,
            ATTENTION_GROUP_NAMES[g],
            supportReasonWords(t.rows),
            flagged.join("; "),
          ];
        }),
    ),
  ];

  // Лист 6: пункты по полным и предварительным урокам кафедры, как вкладка «Критерии урока» (сигнальные оценки).
  const itemStats = new Map<string, { max: number; percents: number[]; byTeacher: Map<string, number[]> }>();
  for (const l of lessons)
    // Без пунктов с баллом по отметке формы (3.5, 5.2, 5.3), как «Зоны роста» на «Сводке».
    for (const i of attentionSignalItems(l.score.items.filter((x) => x.value != null && !x.na))) {
      if (!i.max) continue;
      const st = itemStats.get(i.code) || { max: i.max, percents: [] as number[], byTeacher: new Map<string, number[]>() };
      const pct = (i.value! / i.max) * 100;
      st.percents.push(pct);
      st.byTeacher.set(l.teacherKey, [...(st.byTeacher.get(l.teacherKey) || []), pct]);
      itemStats.set(i.code, st);
    }
  const items = [...itemStats]
    .map(([code, st]) => ({
      code,
      percent: mean(st.percents)!,
      below70: [...st.byTeacher.values()].filter((v) => mean(v)! < 70).length,
      teachers: st.byTeacher.size,
    }))
    .sort((a, b) => a.percent - b.percent || a.code.localeCompare(b.code, "ru", { numeric: true }));
  const sheet6: XlsxCell[][] = [
    ["Пункт", "Средний процент по кафедре", "Учителей ниже 70 %", "Учителей с оценкой пункта"],
    ...items.map((i): XlsxCell[] => [
      `${reportItemCode(i.code)} ${SHORT_TITLES[i.code] || reportItemTitle(i.code)}`,
      percentCell(i.percent),
      i.below70,
      i.teachers,
    ]),
  ];
  const weakRows = items.map((i, n) => (i.percent < 50 ? n + 1 : -1)).filter((n) => n > 0);

  // Лист 7: сколько уроков коллег учитель кафедры посетил наблюдателем за период (любые кафедры).
  const visitsByTeacher = new Map<string, number>();
  for (const v of p.observerVisits || [])
    if (v.date >= from && v.date <= to) visitsByTeacher.set(v.teacherId, (visitsByTeacher.get(v.teacherId) || 0) + 1);
  const rosterTeachers = directory.teachers
    .filter((t) => report.teachers.some((r) => r.key === reportPersonKey(t.name) && r.department === department))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const sheet7: XlsxCell[][] = [
    ["Учитель", "Посетил уроков коллег"],
    ...rosterTeachers
      .map((t): XlsxCell[] => [t.name, visitsByTeacher.get(String(t.id)) || 0])
      .sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0]), "ru")),
  ];

  const sheet8: XlsxCell[][] = [DEPARTMENT_LESSON_HEADERS, ...onlineLessons.map((l) => departmentLessonRow(l, status))];

  return {
    summary,
    sheets: [
      { name: "Сводка", rows: sheet1 },
      { name: "Не посещены", rows: sheet2 },
      { name: "Итоги учителей", rows: sheet3 },
      { name: "Уроки", rows: sheet4 },
      { name: "Нужна методическая поддержка", rows: sheet5 },
      { name: "Сильные и слабые пункты", rows: sheet6, highlight: weakRows },
      { name: "Посещения коллег", rows: sheet7 },
      { name: "Онлайн-уроки", rows: sheet8 },
    ],
  };
}

/** Лист «Нет в справочнике» общей выгрузки: наблюдения, где учитель не нашёлся в справочнике (не сотрудники уже убраны). */
export function unmatchedTeacherVisits(visits: ReportVisit[]): ReportVisit[] {
  return visits
    .filter((v) => !v.self && v.inDirectory === false)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.teacherWritten || a.teacher).localeCompare(b.teacherWritten || b.teacher, "ru"));
}

/**
 * «Не сотрудники» (ТЗ 25.12.2026): люди, как записаны в чек-листе, и их уроки по дате.
 * Урок открывается обычной карточкой урока; в итоги эти уроки не входят.
 */
export function nonStaffPeople(visits: ReportVisit[]): { name: string; lessons: ReportVisit[]; self: number }[] {
  const people = new Map<string, { name: string; rows: ReportVisit[] }>();
  for (const v of visits) {
    const name = v.teacherWritten || v.teacher;
    const key = reportPersonKey(name) || name;
    if (!people.has(key)) people.set(key, { name, rows: [] });
    people.get(key)!.rows.push(v);
  }
  return [...people.values()]
    .map((p) => ({
      name: p.name,
      lessons: lessonObservations(p.rows).sort((a, b) => a.date.localeCompare(b.date)),
      self: p.rows.filter((v) => v.self).length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

/** Лист «Не сотрудники» выгрузки «все строки»: каждый чек-лист с баллами по пунктам и выводами, как в карточке урока. */
export function nonStaffSheetRows(visits: ReportVisit[]): Record<string, unknown>[] {
  // «Уровень урока» как в отчёте по уроку (visitLessonLevelIndex): одинаковый у всех чек-листов одного урока.
  const lessonLevel = new Map<number, number>();
  for (const lesson of lessonObservations(visits))
    for (const o of lesson.observations || [lesson]) lessonLevel.set(o.id, visitLessonLevelIndex(lesson));
  const codes = [...new Set(visits.flatMap((v) => v.score.items.map((i) => i.code)))].sort((a, b) =>
    a.localeCompare(b, "ru", { numeric: true }),
  );
  return [...visits]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((v) => ({
      ID: v.id,
      "Как записан учитель": v.teacherWritten || v.teacher,
      Дата: v.date,
      Предмет: v.subject,
      Класс: v.className,
      // Самоанализы не сотрудников идут отдельными строками; оценки наблюдателя и уровня урока у них нет.
      Самоанализ: v.self ? "да" : "нет",
      Наблюдатель: v.self ? "" : v.visitor,
      Формат: v.self ? "" : v.online ? "Онлайн" : "Очно",
      // Как в списке: при неполном чек-листе баллы по оценённым пунктам из их максимума.
      Итог: v.score.total ?? v.score.subtotal,
      Максимум: v.score.total != null ? v.score.max : answeredMaximum(v),
      Доля: scorePercent(v) ?? preliminaryPercent(v),
      Статус: v.score.total == null ? "Предварительно" : "Полный",
      "Уровень по баллам": LEVELS[levelIndex(scorePercent(v) ?? preliminaryPercent(v))] ?? "",
      "Оценка наблюдателя": v.self ? "" : LEVELS[observerRatingIndex(v.rating)] ?? "",
      "Уровень с учётом ограничителя": LEVELS[effectiveLevelIndex(v)] ?? "",
      // Как на листе «Выводы»: пункты, ограничившие уровень (11.1 баллов не имеет).
      "Сработавшие пункты": levelLimitCodes(v).join(", "),
      "Уровень урока": v.self ? "" : LEVELS[lessonLevel.get(v.id) ?? -1] ?? "",
      ...Object.fromEntries(
        codes.map((code) => {
          const item = v.score.items.find((i) => i.code === code);
          return [code, item ? (item.na ? "н/п" : item.value ?? "") : ""];
        }),
      ),
      "Общие выводы": v.feedback,
      "Что я возьму с собой": v.practice === v.feedback ? "" : v.practice,
    }));
}

/** Максимум по оценённым пунктам неполного чек-листа (как «Итог» карточки урока). */
function answeredMaximum(visit: ReportVisit): number {
  return visit.score.items.filter((i) => i.value != null && !i.na).reduce((n, i) => n + i.max, 0);
}

/** «Итог» в списке «Не сотрудники», как в карточке урока: «65 из 75 · предварительно» при неполном чек-листе. */
export function nonStaffScoreText(lesson: ReportVisit): string {
  const full = lesson.score.total != null;
  const value = lesson.score.total ?? lesson.score.subtotal;
  const maximum = full ? lesson.score.max : answeredMaximum(lesson);
  if (!full && !maximum) return "итог не сформирован";
  return `${displayScore(value, maximum)} из ${maximum}${full ? "" : " · предварительно"}`;
}

/**
 * Кто открывает страницу директора (/cabinet/visit-checklist), ТЗ 25.12.2026:
 * список в коде как раньше; запись экрана «Доступ к разделам» на «Сводку для директора» (только просмотр,
 * номер проекта из «моих разделов», сводный дашборд группы аналитики ему закрыт); иначе аналитика или кабинет.
 */
export function directorPageAccess(opts: {
  directorPerson: boolean;
  analyticsNav: boolean;
  screen: { allowed: boolean; projectId: number | null } | null;
}): { gate: "director" | "other" | "deny"; byScreen: boolean; projectId: number | null } {
  if (opts.directorPerson) return { gate: "director", byScreen: false, projectId: null };
  if (opts.screen?.allowed && opts.screen.projectId)
    return { gate: "director", byScreen: true, projectId: opts.screen.projectId };
  return { gate: opts.analyticsNav ? "other" : "deny", byScreen: false, projectId: null };
}
