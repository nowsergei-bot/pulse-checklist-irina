import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildLessonReport,
  directLessonScore,
  lessonObservations,
  type ReportVisit,
} from "./visitChecklistReport.ts";
import {
  attentionTeachers,
  ATTENTION_GROUP_NAMES,
  COMPACT_LIST_SIZE,
  observerLevel,
  observerRatingIndex,
  observerLessonIndex,
  observerLessonCell,
  visitLevelLabels,
  LEVEL_LIMIT,
  levelLimitCodes,
  effectiveLevelIndex,
  mismatchText,
  TEACHER_SORTS,
  compactRows,
  discrepancies,
  displayScore,
  fullLessonCount,
  lessonsRu,
  LEVELS,
  levelIndex,
  losses,
  pageRows,
  parseTeacherSort,
  pluralRu,
  schoolAverage,
  shortName,
  teacherResultGroups,
  scorePercent,
  selectReportRows,
  signalItems,
  sortTeachers,
  teacherMetrics,
  veryHighTeachers,
  dynamicsChangeText,
  dynamicsChangeTone,
  dynamicsLessons,
  dynamicsLevel,
  dynamicsModules,
  dynamicsMonths,
  dynamicsTable,
  dynamicsTrend,
  dynamicsSelection,
  dynamicsCellAction,
  dynamicsTeacherRows,
  dynamicsUnitKeys,
  reportNavViews,
  reportViewFor,
  DYNAMICS_TAB_LABELS,
  UNIT_FILTER_NOT_DEFINED,
  type DynamicsPeriod,
  lessonPdfData,
  observerSummaryText,
  reportPdfAllowedFor,
  reportWeakAllowed,
  teacherPdfData,
  REPORT_BLOCKS,
  REPORT_PHRASES,
  REPORT_WEAK_NOTE,
  reportBlockName,
  reportPhrasesMissing,
  mismatchByDirection,
  teacherLessonReportData,
  lessonLevelIndex,
  lessonReportFingerprint,
  lessonReportStatus,
  reviewMentionsObserver,
  teacherReportConfirmText,
  observerAlias,
  lessonReportMatches,
} from "./reportPresentation.ts";
// Форма до 4.1 (действовала до 08.11.2026): старые чек-листы и их баллы.
const seed = JSON.parse(
  readFileSync(new URL("./formV4.fixture.json", import.meta.url), "utf8"),
);
const make = (
  id: number,
  total: number,
  max = 100,
  key = "a",
  pair = String(id),
): ReportVisit => ({
  id,
  teacher: "Иванова Анна Ивановна",
  teacherKey: key,
  department: "Кафедра",
  date: "2026-09-21",
  subject: "Математика",
  className: "5А",
  visitor: "Петров Пётр Петрович",
  format: "Наблюдение",
  self: false,
  rating: 4,
  ratingOriginal: "высокий",
  ratingMapped: "Высокий",
  score: { items: [], subtotal: total, max, total, missing: [] },
  feedback: "",
  practice: "",
  pairKey: pair,
});
test("A103/A117/A135: formatting does not cross exact level boundaries", () => {
  assert.equal(displayScore(78.17), "78");
  assert.equal(displayScore(69.96), "69,9");
  assert.deepEqual([39.999, 40, 50, 70, 85].map(levelIndex), [0, 1, 2, 3, 4]);
  assert.equal(shortName("Иванова Анна Ивановна"), "Иванова А.И.");
  assert.equal(shortName("Иванова Анна Ивановна; Петров Пётр Петрович"), "Иванова А.И. / Петров П.П.");
});
test("short names keep the part in brackets whole", () => {
  assert.equal(shortName("Иванова (Петрова) Анна Сергеевна"), "Иванова (Петрова) А.С.");
  assert.equal(shortName("Иванова  (Петрова-Сидорова)  Анна  Сергеевна"), "Иванова (Петрова-Сидорова) А.С.");
  assert.equal(shortName("Иванова (Петрова Сидорова) Анна Сергеевна"), "Иванова (Петрова Сидорова) А.С.");
  assert.equal(shortName("Иванова Анна Сергеевна (Петрова)"), "Иванова (Петрова) А.С.");
  assert.equal(shortName("Иванова (Петрова)"), "Иванова (Петрова)");
  assert.equal(shortName("Иванова Анна"), "Иванова А.");
  assert.equal(shortName("Иванова"), "Иванова");
  assert.equal(shortName(""), "Наблюдатель не указан");
});
test("number and level always come from the exact value: 69.7 is Средний, never 70", () => {
  const level = (exact: number) => LEVELS[levelIndex(exact)];
  const shown = (exact: number) => `${displayScore(exact)} ${level(exact)}`;
  // перед границей уровня: одна цифра после запятой, округление вниз, уровень нижний
  assert.equal(shown(69.7), "69,7 Средний");
  assert.equal(shown(69.96), "69,9 Средний");
  assert.equal(shown(69.99999), "69,9 Средний");
  assert.equal(shown(84.96), "84,9 Высокий");
  assert.equal(shown(49.99), "49,9 Низкий");
  assert.equal(shown(39.95), "39,9 Очень низкий");
  // на границе и дальше от неё: целое число, уровень верхний
  assert.equal(shown(70), "70 Высокий");
  assert.equal(shown(70.2), "70 Высокий");
  assert.equal(shown(85), "85 Очень высокий");
  assert.equal(shown(40), "40 Низкий");
  // далеко от границы округление обычное и уровень не меняется
  assert.equal(shown(69.4), "69 Средний");
  assert.equal(shown(78.17), "78 Высокий");
  // для итога с меньшим максимумом правило то же, в долях максимума
  assert.equal(displayScore(62.9, 90), "62,9");
  assert.equal(displayScore(63, 90), "63");
});
test("A109/A110: all definitive homework combinations, including o1 and o2", () => {
  const options = [
    "дается инструктаж по выполнению (возможно по ходу урока)",
    "задание дано в достаточном объеме",
    "задание соответствует содержанию и целям урока",
    "домашнее задание не соответствует содержанию и целям урока",
    "домашнее задание избыточно",
    "домашнее задание не задано (в соответствии с типом урока)",
  ];
  const cases: [number[], number | null, string][] = [
    [[0], 1, "scored"],
    [[1], 1, "scored"],
    [[0, 1], 1, "scored"],
    [[2], 2, "scored"],
    [[2, 4], 1, "scored"],
    [[3], 0, "scored"],
    [[2, 3], 0, "scored"],
    [[5], null, "not_applicable"],
    [[5, 0], null, "contradiction"],
    [[4], 1, "scored"],
    [[], null, "missing_answer"],
  ];
  for (const [ids, value, status] of cases) {
    const score = directLessonScore(seed, {
      "3.8": ids.map((i) => options[i]),
    });
    const item = score.items.find((i) => i.code === "3.8")!;
    assert.equal(item.value, value, JSON.stringify(ids));
    assert.equal(item.status, status);
  }
});
test("A112/A113: mixed maxima and equal teacher weights match 2015/28", () => {
  const rows = [
    make(1, 80, 100, "a"),
    make(2, 61, 98, "b"),
    make(3, 70, 100, "b", "mixed"),
    make(4, 60, 98, "b", "mixed"),
  ];
  const lessons = lessonObservations(rows);
  assert.equal(lessons.length, 3);
  assert.equal(lessons[2].score.total, ((70 / 100 + 60 / 98) / 2) * 100);
  assert.equal(lessons[2].score.mixedApplicability, true);
  assert.ok(Math.abs(schoolAverage(rows)! - 2015 / 28) < 1e-12);
  const preliminary = make(5, 20, 100, "c");
  preliminary.score.total = null;
  assert.equal(schoolAverage([...rows, preliminary]), schoolAverage(rows));
  const self = { ...make(6, 100), self: true };
  assert.equal(schoolAverage([...rows, self]), schoolAverage(rows));
  assert.equal(schoolAverage([]), null);
});
test("A118/A119/A120: A and B thresholds, pairs and linked self only", () => {
  const a = make(1, 69),
    b = make(2, 54, 100, "a", "1");
  // С 09.12.2026 расхождение от одного уровня: 69 («Средний») и «Высокий».
  a.ratingMapped = "Очень высокий";
  a.rating = 5;
  assert.equal(discrepancies([a]).filter((f) => f.type === "А").length, 1);
  a.ratingMapped = "Высокий";
  a.rating = 4;
  assert.equal(discrepancies([a]).filter((f) => f.type === "А").length, 1);
  a.ratingMapped = "Средний";
  a.rating = 3;
  assert.equal(discrepancies([a]).filter((f) => f.type === "А").length, 0);
  assert.equal(discrepancies([a, b]).filter((f) => f.type === "Б").length, 1);
  b.score.total = 54.001;
  assert.equal(discrepancies([a, b]).filter((f) => f.type === "Б").length, 0);
  const self = { ...make(3, 90, 100, "a", "1"), self: true };
  assert.equal(
    discrepancies([a, self]).filter((f) => f.type === "В").length,
    1,
  );
  self.pairKey = "other";
  assert.equal(
    discrepancies([a, self]).filter((f) => f.type === "В").length,
    0,
  );
});
test("A121/A122: G uses own engagement or feedback, never differentiation; losses ignore minima", () => {
  const a = make(1, 80);
  const item = (code: string, value: number, max: number, method = "form") => ({
    code,
    value,
    max,
    method,
    title: code,
    na: false,
    status: "scored",
    reason: "",
    answer: "",
    sourceId: code,
    optionIds: [],
    ruleId: code,
    version: "test",
  });
  a.score.items = [item("3.6", 0, 6), item("6.2", 6, 9), item("5.1", 4, 6)];
  assert.equal(discrepancies([a]).filter((f) => f.type === "Г").length, 0);
  a.score.items[1].value = 3;
  a.score.items[2].value = 0;
  const flags = discrepancies([a]).filter((f) => f.type === "Г");
  assert.equal(flags.length, 1);
  assert.match(flags[0].description, /вовлечённость 3 из 9/);
  assert.doesNotMatch(flags[0].description, /#|6\.2/);
  a.score.items.push(item("5.3", 3, 9, "form_minimum"));
  assert.deepEqual(
    losses(a).map((i) => i.code),
    ["3.6", "5.1", "6.2"],
  );
  a.ratingMapped = "Низкий";
  assert.equal(discrepancies([a]).filter((f) => f.type === "Г").length, 0);
});
test("A117/A123/A125: annotations do not mutate totals, support threshold remains below 70", () => {
  const rows = [make(1, 40), make(2, 50), make(3, 70), make(4, 85)];
  const before = JSON.stringify(rows);
  discrepancies(rows);
  assert.equal(JSON.stringify(rows), before);
  assert.equal(rows.filter((v) => scorePercent(v)! < 70).length, 2);
});
test("pagination keeps all-row export input intact and offers 20/50/all", () => {
  const rows = Array.from({ length: 61 }, (_, i) => i);
  assert.deepEqual(pageRows(rows, 2, 20), rows.slice(20, 40));
  assert.equal(pageRows(rows, 2, 50).length, 11);
  assert.equal(pageRows(rows, 3, "all").length, 61);
  assert.equal(rows.length, 61);
});

test("A108: Russian full-lesson counts include teens and 21/22/25", () => {
  assert.deepEqual([1, 2, 5, 11, 12, 14, 21, 22, 25].map(fullLessonCount), [
    "1 полный урок",
    "2 полных урока",
    "5 полных уроков",
    "11 полных уроков",
    "12 полных уроков",
    "14 полных уроков",
    "21 полный урок",
    "22 полных урока",
    "25 полных уроков",
  ]);
});

test("lesson counts agree with the number: 1, 2, 5, 11, 21, 72", () => {
  assert.deepEqual([0, 1, 2, 5, 11, 21, 72, 111].map(lessonsRu), [
    "0 уроков",
    "1 урок",
    "2 урока",
    "5 уроков",
    "11 уроков",
    "21 урок",
    "72 урока",
    "111 уроков",
  ]);
});

test("A105/A113: reduced maxima share one ranking by exact ratios", () => {
  const teachers = [
    { key: "a", name: "А", department: "d", rows: [make(1, 67, 95, "a")] },
    { key: "b", name: "Б", department: "d", rows: [make(2, 68, 98, "b")] },
  ];
  const groups = teacherResultGroups(teachers);
  assert.equal(groups.length, 1);
  // С 09.12.2026 полные уроки с любым максимумом в одной группе.
  assert.equal(groups[0].key, "full");
  assert.deepEqual(
    groups[0].rows.map((row) => row.key),
    ["a", "b"],
  );
  assert.deepEqual(
    groups[0].rows.map((row) => row.rank),
    [1, 2],
  );
});

test("A107: observer search selects the lesson, preserving every observation and its original mean", () => {
  const first = make(1, 40, 100, "a", "same"),
    second = make(2, 80, 100, "a", "same");
  first.visitor = "Сидорова Ольга Ивановна";
  const selected = selectReportRows([first, second], {
    search: "Сидорова",
    group: "full",
  });
  assert.equal(selected.length, 2);
  assert.equal(lessonObservations(selected)[0].score.total, 60);
  assert.equal(
    selectReportRows([first, second], { group: "reduced" }).length,
    0,
  );
});

test("A112: previously adjusted observation totals are averaged without a second deduction", () => {
  const lessons = lessonObservations([
    make(1, 69, 100, "a", "same"),
    make(2, 59, 98, "a", "same"),
  ]);
  assert.equal(lessons[0].score.total, 6331 / 98);
  assert.deepEqual(lessons[0].score.exactTotal, { numerator: "6331", denominator: "98" });
});

test("A114/A115/A122: observer minima are excluded before signal averages in either source order", () => {
 const zero = {...make(1,60,100,"a","same"), score:{...make(1,60).score,items:[{code:"3.5",title:"Связи",max:3,value:0,na:false,status:"scored",method:"form"}]}} as ReportVisit;
 const minimum = {...make(2,61,100,"a","same"), score:{...make(2,61).score,items:[{...zero.score.items[0],value:1,method:"form_minimum"}]}} as ReportVisit;
 for(const rows of [[zero,minimum],[minimum,zero]]) {
  const lesson=lessonObservations(rows)[0];
  assert.equal(lesson.score.items[0].value,0.5);
  assert.equal(lesson.score.total,60.5);
  assert.equal(signalItems(lesson.score.items)[0].value,0);
  assert.equal(losses(lesson)[0].value,0);
 }
 assert.deepEqual(signalItems(lessonObservations([minimum])[0].score.items),[]);
});

test("pluralRu: 1 строка, 2 строки, 9 строк, 11 строк, 61 строка", () => {
  const f: [string, string, string] = ["строка", "строки", "строк"];
  const word = (n: number) => pluralRu(n, f);
  assert.equal(word(1), "строка");
  assert.equal(word(2), "строки");
  assert.equal(word(4), "строки");
  assert.equal(word(5), "строк");
  assert.equal(word(9), "строк");
  assert.equal(word(11), "строк");
  assert.equal(word(12), "строк");
  assert.equal(word(14), "строк");
  assert.equal(word(21), "строка");
  assert.equal(word(22), "строки");
  assert.equal(word(61), "строка");
  assert.equal(word(100), "строк");
  assert.equal(word(111), "строк");
  assert.equal(word(0), "строк");
});

const person = (
  key: string,
  name: string,
  department: string,
  lessons: [number, string][],
  extra: Partial<ReportVisit> = {},
) => ({
  key,
  name,
  department,
  rows: lessons.map(([total, date], i) => ({
    ...make(Number(`${key.charCodeAt(0)}${i}`), total, 100, key, `${key}${i}`),
    date,
    ...extra,
  })),
});
const roster = [
  person("a", "Алексеев", "Кафедра Б", [[90, "2026-09-10"], [60, "2026-09-20"]]),
  person("b", "Борисов", "Кафедра А", [[40, "2026-09-05"], [80, "2026-10-01"], [66, "2026-09-25"]]),
  person("c", "Васильев", "Кафедра Б", [[88, "2026-10-03"]]),
  person("d", "Григорьев", "", []),
];
const order = (list: { name: string }[]) => list.map((t) => t.name).join(" ");
const sorted = (sort: Parameters<typeof sortTeachers>[1], isNew: (t: { key: string }) => boolean = () => false) =>
  order(
    sortTeachers(
      roster,
      sort,
      (t) => teacherMetrics(t.rows),
      isNew,
    ),
  );
test("teacher metrics: visits, last date, lessons below 70 and dynamics from full lessons", () => {
  const b = teacherMetrics(roster[1].rows);
  assert.equal(b.visits, 3);
  assert.equal(b.lastDate, "2026-10-01");
  assert.equal(b.below70, 2);
  // первый полный урок 40 (05.09), последний 80 (01.10)
  assert.equal(b.dynamics, 40);
  assert.equal(teacherMetrics(roster[2].rows).dynamics, null);
  assert.deepEqual(teacherMetrics([]), {
    average: null,
    visits: 0,
    lastDate: null,
    below70: 0,
    dynamics: null,
  });
});
test("teacher sorting: all nine variants, no-data teachers stay at the end", () => {
  assert.deepEqual(
    TEACHER_SORTS.map((s) => s.label),
    [
      "Средний итог: от высокого к низкому",
      "Средний итог: от низкого к высокому",
      "ФИО: по алфавиту",
      "По кафедрам, внутри кафедры по алфавиту",
      "Сначала учителя с меньшим числом посещений",
      "Сначала учителя, которых давно не посещали",
      "Сначала учителя с большим числом уроков, требующих методической поддержки",
      "Сначала учителя со снижением результатов",
      "Сначала новые учителя",
    ],
  );
  // средние: Алексеев 75, Борисов 62, Васильев 88, Григорьев нет данных
  assert.equal(sorted("best"), "Васильев Алексеев Борисов Григорьев");
  assert.equal(sorted("worst"), "Борисов Алексеев Васильев Григорьев");
  assert.equal(sorted("alpha"), "Алексеев Борисов Васильев Григорьев");
  assert.equal(sorted("department"), "Борисов Алексеев Васильев Григорьев");
  assert.equal(sorted("visits"), "Григорьев Васильев Алексеев Борисов");
  assert.equal(sorted("last_visit"), "Алексеев Борисов Васильев Григорьев");
  assert.equal(sorted("below70"), "Борисов Алексеев Васильев Григорьев");
  // динамика: Алексеев 60-90=-30, Борисов +40, у остальных динамики нет
  assert.equal(sorted("dynamics"), "Алексеев Борисов Васильев Григорьев");
  assert.equal(sorted("new_first", (t) => t.key === "c" || t.key === "d"), "Васильев Григорьев Алексеев Борисов");
});
test("teacher sorting compares exact values, not rounded ones", () => {
  const near = [
    person("x", "Яковлев", "К", [[69.96, "2026-09-10"]]),
    person("y", "Андреев", "К", [[69.94, "2026-09-10"]]),
  ];
  const run = (sort: "best" | "worst") =>
    order(sortTeachers(near, sort, (t) => teacherMetrics(t.rows), () => false));
  // оба показываются как 69,9, но порядок определяет точное значение
  assert.equal(displayScore(69.96), displayScore(69.94));
  assert.equal(run("best"), "Яковлев Андреев");
  assert.equal(run("worst"), "Андреев Яковлев");
});
test("group average override lets preliminary groups sort by their own result", () => {
  const list = [
    { key: "p", name: "Первый", department: "К", percent: 30 },
    { key: "q", name: "Второй", department: "К", percent: 55 },
    { key: "r", name: "Третий", department: "К", percent: null },
  ];
  const out = sortTeachers(
    list,
    "best",
    () => teacherMetrics([]),
    () => false,
    (t) => t.percent,
  );
  assert.equal(order(out), "Второй Первый Третий");
});
test("very high level: from 85% of the available maximum, one lesson counts, preliminary results do not", () => {
  const reduced = {
    ...make(900, 42.5, 50, "e", "e0"),
    score: { items: [], subtotal: 42.5, max: 50, total: 42.5, missing: [] },
  } as ReportVisit;
  const preliminary = {
    ...make(901, 95, 100, "f", "f0"),
    score: { items: [], subtotal: 95, max: 100, total: null, missing: [] },
  } as ReportVisit;
  const teachers = [
    ...roster,
    { key: "e", name: "Дмитриев", department: "К", rows: [reduced] },
    { key: "f", name: "Егоров", department: "К", rows: [preliminary] },
    person("g", "Жуков", "К", [[84.99, "2026-09-10"]]),
    person("h", "Зайцев", "К", [[85, "2026-09-10"], [90, "2026-09-12"]]),
  ];
  const top = veryHighTeachers(teachers);
  assert.equal(order(top), "Васильев Дмитриев Зайцев");
  assert.deepEqual(
    top.map((t) => [t.fullLessons, t.single]),
    [[1, true], [1, true], [2, false]],
  );
  assert.equal(levelIndex(top[1].average), 4);
});
test("compact lists show five rows and expand to all", () => {
  assert.equal(COMPACT_LIST_SIZE, 5);
  const list = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(compactRows(list, false), [1, 2, 3, 4, 5]);
  assert.deepEqual(compactRows(list, true), list);
  assert.deepEqual(compactRows([1, 2], false), [1, 2]);
});
test("parseTeacherSort falls back for unknown values", () => {
  assert.equal(parseTeacherSort("alpha", "best"), "alpha");
  assert.equal(parseTeacherSort("nope", "worst"), "worst");
  assert.equal(parseTeacherSort(null, "best"), "best");
});

// Оценка наблюдателя (10.1): вымышленные учителя и наблюдатели.
const observed = (
  id: number,
  total: number,
  rating: number | null,
  key = "a",
  pair = String(id),
  date = "2026-09-21",
): ReportVisit => ({ ...make(id, total, 100, key, pair), rating, date, visitor: `Наблюдатель ${id}` });
const teacherOf = (key: string, rows: ReportVisit[]) => ({ key, name: `Учитель ${key}`, rows });

test("observer level: mean per lesson, then per teacher, rounded; arrow when one observer is lower", () => {
  // Урок 1: 4 и 2 → 3; урок 2: 5 → 5; среднее 4 → «Высокий», один наблюдатель ниже.
  const rows = [
    observed(1, 80, 4, "a", "L1", "2026-09-10"),
    observed(2, 80, 2, "a", "L1", "2026-09-10"),
    observed(3, 90, 5, "a", "L2", "2026-09-17"),
  ];
  assert.deepEqual(observerLevel(rows), {
    value: 4,
    label: "Высокий",
    lowest: 2,
    lowestDate: "2026-09-10",
  });
  // 3 и 4 → 3,5 округляется до 4; ниже 4 есть оценка 3.
  const half = observerLevel([observed(4, 80, 3, "b", "L3"), observed(5, 80, 4, "b", "L4")]);
  assert.equal(half?.value, 4);
  assert.equal(half?.lowest, 3);
  // Все наблюдатели согласны: стрелки нет (самая низкая оценка не ниже уровня).
  const same = observerLevel([observed(6, 80, 4, "c", "L5"), observed(7, 80, 4, "c", "L5")]);
  assert.equal(same?.value, 4);
  assert.equal(same!.lowest < same!.value, false);
  // Самоанализ не учитывается.
  const withSelf = observerLevel([observed(8, 80, 5, "d", "L6"), { ...observed(9, 80, 1, "d", "L6"), self: true }]);
  assert.deepEqual([withSelf?.value, withSelf?.lowest], [5, 5]);
});

test("observer level: no 10.1 ratings gives null", () => {
  assert.equal(observerLevel([observed(1, 80, null)]), null);
  assert.equal(observerLevel([{ ...observed(2, 80, 4), self: true }]), null);
  assert.equal(observerLevel([]), null);
});

test("attention by observer rating: groups and reasons", () => {
  const result = attentionTeachers([
    teacherOf("t75", [observed(1, 75, 2, "t75")]), // баллы 75, «Ниже среднего»
    teacherOf("t80", [observed(2, 80, 3, "t80")]), // баллы 80, «Средний»
    teacherOf("t45", [observed(3, 45, 1, "t45")]), // урок 45, «Низкий»
    teacherOf("t90", [observed(4, 90, 4, "t90")]), // баллы 90, «Высокий»
  ]);
  const byKey = new Map(result.map((t) => [t.key, t]));
  assert.deepEqual(
    [byKey.get("t75")?.group, byKey.get("t75")?.reason],
    ["A", "observer"],
  );
  assert.deepEqual(
    [byKey.get("t80")?.group, byKey.get("t80")?.reason],
    ["C", "observer"],
  );
  assert.deepEqual(
    [byKey.get("t45")?.group, byKey.get("t45")?.reason],
    ["A", "both"],
  );
  assert.equal(byKey.has("t90"), false);
  // С 09.12.2026 урок по оценке наблюдателя считается уроком ниже 70 (ниже 50), причина словами.
  assert.equal(byKey.get("t75")?.below70, 1);
  assert.equal(byKey.get("t75")?.reasonText, "по оценке наблюдателя: низкий");
  assert.equal(byKey.get("t80")?.reasonText, "по оценке наблюдателя: средний");
  assert.equal(byKey.get("t45")?.reasonText, "по баллам; по оценке наблюдателя: очень низкий");
  assert.equal(byKey.get("t45")?.repeat, "единичный результат");
});

test("attention: one observer of two decides, not the lesson mean", () => {
  // Наблюдатели поставили 2 и 5 (среднее 3,5), баллы 88: группа А по оценке отдельного наблюдателя.
  const [t] = attentionTeachers([
    teacherOf("x", [observed(1, 88, 2, "x", "L1"), observed(2, 88, 5, "x", "L1")]),
  ]);
  assert.deepEqual([t.group, t.reason], ["A", "observer"]);
  // «Средний» уроку ниже 70 не даёт отдельной причины по наблюдателю: только по баллам.
  const [s] = attentionTeachers([teacherOf("y", [observed(3, 65, 3, "y"), observed(4, 95, 4, "y")])]);
  assert.deepEqual([s.group, s.reason], ["B", "score"]);
  // «Средний» уроку с итогом 70 и выше плюс урок ниже 70: группа Б по обеим причинам.
  const [b] = attentionTeachers([teacherOf("z", [observed(5, 65, 4, "z"), observed(6, 90, 3, "z")])]);
  assert.deepEqual([b.group, b.reason], ["B", "both"]);
  // Ира, 12.12.2026: урок ниже 70 и расхождение с наблюдателем: группа Б, к повторяемости дописано.
  assert.equal(b.repeat, "ниже порога 1 из 2 уроков и оценка наблюдателя ниже");
});

// Вторая плашка «наблюдатель: …» у посещения и урока (ТЗ 09.12.2026); вымышленные данные.
test("visit level labels: 72 of 94 with observer «средний» shows both badges", () => {
  const visit = { ...make(1, 72, 94), rating: 3, ratingOriginal: "средний", ratingMapped: "Средний" };
  assert.deepEqual(visitLevelLabels(visit), ["по баллам: высокий", "наблюдатель: средний"]);
});
test("visit level labels: no observer rating or self-analysis gives one badge", () => {
  const visit = { ...make(2, 72, 94), rating: null, ratingOriginal: "", ratingMapped: "" };
  assert.deepEqual(visitLevelLabels(visit), ["по баллам: высокий"]);
  assert.deepEqual(visitLevelLabels({ ...make(3, 72, 94), self: true, rating: 3 }), ["по баллам: высокий"]);
});
test("observer rating index: old answers mapped, lesson mean rounded to the nearest level", () => {
  // «низкий» (1) → «Очень низкий», «ниже среднего» (2) → «Низкий».
  assert.deepEqual([1, 2, 3, 4, 5].map((r) => LEVELS[observerRatingIndex(r)]), LEVELS);
  assert.equal(observerRatingIndex(null), -1);
  assert.equal(LEVELS[observerRatingIndex(3.5)], "Высокий");
  assert.equal(LEVELS[observerRatingIndex(3.4)], "Средний");
  // Урок с двумя наблюдателями «высокий» и «средний»: плашка как в PDF (ТЗ 25.12.2026), самая низкая и все в скобках.
  const lesson = lessonObservations([
    { ...make(4, 80, 100, "a", "L1"), rating: 4 },
    { ...make(5, 70, 100, "a", "L1"), rating: 3 },
  ])[0];
  assert.equal(visitLevelLabels(lesson)[1], "наблюдатель: средний (высокий, средний)");
  assert.equal(LEVELS[observerLessonIndex(lesson)], "Средний");
  assert.equal(observerLessonCell(lesson), "Средний (высокий, средний)");
  // Среднее по наблюдателям для итогов не меняется.
  assert.equal(LEVELS[observerRatingIndex(lesson.rating)], "Высокий");
  // Одинаковые оценки или один наблюдатель: прежний вид.
  const same = lessonObservations([
    { ...make(6, 80, 100, "a", "L2"), rating: 4 },
    { ...make(7, 70, 100, "a", "L2"), rating: 4 },
  ])[0];
  assert.equal(visitLevelLabels(same)[1], "наблюдатель: высокий");
  assert.equal(observerLessonCell(same), "Высокий");
  assert.equal(observerLessonCell({ ...make(8, 80, 100), rating: 3 }), "Средний");
  assert.equal(observerLessonCell({ ...make(9, 80, 100), self: true, rating: 3 }), "");
});
test("observer rating is read from 12.1 in form 4.1 and from 10.1 in old checklists", () => {
  const formV41 = JSON.parse(
    readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8"),
  );
  const directory = {
    departments: [{ id: "d", name: "Кафедра" }],
    teachers: [{ id: "a", name: "Учитель Тестовый Тестович", departmentId: "d" }],
  };
  const general = { teacher_id: "a", visit_date: "2026-11-20", subject: "Алгебра", class_name: "5А", visit_format: "очно" };
  const q = formV41.sections.flatMap((s: { questions: { id: string; code: string }[] }) => s.questions)
    .find((x: { code: string }) => x.code === "12.1");
  const [withRating, without, old] = buildLessonReport(
    [
      { id: 1, created_at: "2026-11-20", general, answers: { [q.id]: "средний" } },
      { id: 2, created_at: "2026-11-20", general: { ...general, class_name: "6А" }, answers: {} },
      { id: 3, created_at: "2026-10-20", general: { ...general, visit_date: "2026-10-20" }, answers: { "10.1": "ниже среднего" } },
    ],
    formV41,
    directory,
    new Date("2026-11-28T12:00:00Z"),
  ).visits;
  assert.equal(LEVELS[observerRatingIndex(withRating.rating)], "Средний");
  assert.equal(observerRatingIndex(without.rating), -1);
  assert.equal(LEVELS[observerRatingIndex(old.rating)], "Низкий");
});

// Ограничитель уровня и расхождение от одного уровня (ТЗ 09.12.2026, раздел 6); вымышленные данные.
const answered = (code: string, answer: string) =>
  ({ code, title: code, max: 9, value: 3, na: false, reason: "", answer, sourceId: "", optionIds: [], ruleId: "", version: "", status: "scored", method: "direct" });
const withAnswers = (v: ReportVisit, ...items: ReturnType<typeof answered>[]): ReportVisit => ({
  ...v,
  score: { ...v.score, items: [...v.score.items, ...items] },
});
const passive62 = answered("6.2", "Вовлечена только часть класса (сильные ученики, лидеры), большая часть остаётся пассивной");

test("6.1: 72 of 94, observer «средний», 6.2 part of class: «средний (ограничен: 6.2)», lesson below 70", () => {
  const v = withAnswers({ ...make(1, 72, 94, "t1"), rating: 3, ratingMapped: "Средний" }, passive62);
  assert.equal(Math.round((72 / 94) * 1000) / 10, 76.6);
  assert.deepEqual(visitLevelLabels(v), ["по баллам: средний (ограничен: 6.2)", "наблюдатель: средний"]);
  assert.equal(mismatchText(v), "");
  const [t] = attentionTeachers([teacherOf("t1", [v])]);
  assert.deepEqual([t.group, t.below70, t.reasonText], ["B", 1, "уровень ограничен: 6.2"]);
});
test("6.2: 90 of 100 without limiting answers: «очень высокий», no limit", () => {
  const v = withAnswers({ ...make(2, 90), rating: 5, ratingMapped: "Очень высокий" }, answered("6.2", "100% обучающихся активно вовлечены в урок"));
  assert.deepEqual(levelLimitCodes(v), []);
  assert.equal(LEVELS[effectiveLevelIndex(v)], "Очень высокий");
});
test("6.6: limiter switched off gives the levels as before", () => {
  const v = withAnswers({ ...make(3, 72, 94, "t3"), rating: 4, ratingMapped: "Высокий" }, passive62);
  LEVEL_LIMIT.enabled = false;
  try {
    assert.deepEqual(visitLevelLabels(v), ["по баллам: высокий", "наблюдатель: высокий"]);
    assert.equal(attentionTeachers([teacherOf("t3", [v])]).length, 0);
  } finally {
    LEVEL_LIMIT.enabled = true;
  }
  assert.equal(attentionTeachers([teacherOf("t3", [v])]).length, 1);
});
test("limiter variants: 9.3, 9.1 (old multi-answer), 4.2; not applicable item does not limit", () => {
  const base = make(4, 90);
  assert.deepEqual(levelLimitCodes(withAnswers(base, answered("9.3", "атмосфера на уроке не создана (обучающиеся «занимаются своими делами»)"))), ["9.3"]);
  assert.deepEqual(
    levelLimitCodes(withAnswers(base, answered("9.1", "Общение строится в уважительном тоне; Учитель некорректно обращается к учащимся, в том числе присутствует фамильярность"))),
    ["9.1"],
  );
  assert.deepEqual(levelLimitCodes(withAnswers(base, answered("4.2", "допускает предметные ошибки"))), ["4.2"]);
  assert.deepEqual(levelLimitCodes(withAnswers(base, answered("11.1", "недопустимое поведение"))), ["11.1"]);
  assert.deepEqual(levelLimitCodes(withAnswers(base, answered("11.1", "допустимое поведение"))), []);
  assert.deepEqual(levelLimitCodes(withAnswers(base, { ...answered("4.2", "допускает предметные ошибки"), na: true })), []);
  assert.deepEqual(levelLimitCodes({ ...withAnswers(base, passive62), self: true }), []);
});
test("6.7: high by score, observer «средний», no limit: mismatch mark, group «Наблюдатель оценил ниже баллов»", () => {
  const v = { ...make(5, 80, 100, "t5"), rating: 3, ratingMapped: "Средний" };
  assert.equal(mismatchText(v), "расхождение: по баллам высокий, наблюдатель средний");
  const [t] = attentionTeachers([teacherOf("t5", [v])]);
  assert.deepEqual([t.group, t.reasonText], ["C", "по оценке наблюдателя: средний"]);
  assert.equal(discrepancies([v]).filter((f) => f.type === "А").length, 1);
});
test("6.8: high by score, observer «низкий»: group A", () => {
  const v = { ...make(6, 80, 100, "t6"), rating: 2, ratingMapped: "Низкий" };
  const [t] = attentionTeachers([teacherOf("t6", [v])]);
  assert.deepEqual([t.group, t.reasonText], ["A", "по оценке наблюдателя: низкий"]);
});
test("6.9: «средний» by score, observer «высокий»: mismatch mark, groups unchanged", () => {
  const v = { ...make(7, 60, 100, "t7"), rating: 4, ratingMapped: "Высокий" };
  assert.equal(mismatchText(v), "расхождение: по баллам средний, наблюдатель высокий");
  const other = make(12, 90, 100, "t7", "L12");
  const [t] = attentionTeachers([teacherOf("t7", [v, other])]);
  const [before] = attentionTeachers([teacherOf("t7", [{ ...v, rating: null, ratingMapped: "" }, other])]);
  assert.deepEqual([t.group, t.reason, t.reasonText], ["B", "score", "по баллам"]);
  assert.deepEqual([before.group, before.reason], [t.group, t.reason]);
});
test("6.10: two observers «высокий» and «средний»: rule fires, reason names the observer", () => {
  const rows = [observed(8, 80, 4, "t8", "L8"), observed(9, 80, 3, "t8", "L8")];
  const [t] = attentionTeachers([teacherOf("t8", rows)]);
  assert.equal(t.group, "C");
  assert.match(t.reasonText, /^по оценке наблюдателя: средний \(Наблюдатель 9/);
  const [lesson] = lessonObservations(rows);
  assert.match(mismatchText(lesson), /^расхождение \(Наблюдатель 9.*\): по баллам высокий, наблюдатель средний$/);
});
test("6.4: lessons with maximum 94 (grade 2) and 100 (grade 5): one row, mean of shares", () => {
  const groups = teacherResultGroups([
    { key: "t9", name: "Учитель", department: "К", rows: [make(10, 85, 94, "t9", "L10"), make(11, 70, 100, "t9", "L11")] },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].rows.length, 1);
  const row = groups[0].rows[0];
  assert.equal(row.count, 2);
  assert.ok(Math.abs(row.percent! - ((85 / 94) * 100 + 70) / 2) < 1e-9);
  assert.equal(row.maximum, 100);
});
test("limiter on real form 4.1: 6.2 and 11.1 limit, 4.2 from an observer of another department does not", () => {
  const form = JSON.parse(readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8"));
  const id = (code: string) =>
    form.sections.flatMap((s: { questions: { id: string; code: string }[] }) => s.questions).find((q: { code: string }) => q.code === code).id;
  const directory = {
    departments: [{ id: "m", name: "Кафедра математики" }, { id: "h", name: "Кафедра истории" }],
    teachers: [
      { id: "a", name: "Учитель Тестовый Тестович", departmentId: "m" },
      { id: "o", name: "Наблюдатель Тестовый Тестович", departmentId: "h" },
    ],
  };
  const general = { teacher_id: "a", visit_date: "2026-11-20", subject: "Алгебра", class_name: "5А", visit_format: "очно", visitor_name: "Наблюдатель Тестовый Тестович" };
  const [passive, errors, discipline] = buildLessonReport(
    [
      { id: 1, created_at: "2026-11-20", general, answers: { [id("6.2")]: "Вовлечена только часть класса (сильные ученики, лидеры), большая часть остаётся пассивной" } },
      { id: 2, created_at: "2026-11-21", general: { ...general, visit_date: "2026-11-21" }, answers: { [id("4.2")]: "допускает предметные ошибки" } },
      { id: 3, created_at: "2026-11-22", general: { ...general, visit_date: "2026-11-22" }, answers: { [id("11.1")]: "недопустимое поведение" } },
    ],
    form,
    directory,
    new Date("2026-11-28T12:00:00Z"),
  ).visits;
  assert.deepEqual(levelLimitCodes(passive), ["6.2"]);
  assert.deepEqual(levelLimitCodes(errors), []);
  // 11.1 «Дисциплина» без баллов: ответ берётся из формы.
  assert.deepEqual(levelLimitCodes(discipline), ["11.1"]);
});

/* ───── «Динамика посещений» (ТЗ 09.12.2026), условные данные ───── */
const dynItem = (code: string, value: number | null, max: number, na = false) => ({
  code, title: code, max, value, na, reason: "", answer: "", sourceId: code, optionIds: [],
  ruleId: "", version: "", status: value == null && !na ? "missing_answer" : "ok", method: "",
});
const dynVisit = (
  id: number,
  o: { teacher?: string; department?: string; date?: string; total?: number | null; self?: boolean; online?: boolean; items?: ReturnType<typeof dynItem>[]; pair?: string },
): ReportVisit => {
  const teacher = o.teacher ?? "Учитель А";
  const date = o.date ?? "2026-10-02";
  const items = o.items ?? [];
  return {
    id, teacher, teacherKey: teacher.toLowerCase(), department: o.department ?? "Кафедра 1",
    date, subject: "Предмет", className: "5А", visitor: `Наблюдатель ${id}`, format: o.self ? "Самоанализ" : "Наблюдение",
    self: Boolean(o.self), online: Boolean(o.online), rating: 4, ratingOriginal: "", ratingMapped: "",
    score: { items, subtotal: o.total ?? 0, max: 100, total: o.total === undefined ? 70 : o.total, missing: [] },
    feedback: "", practice: "", pairKey: o.pair ?? `${teacher.toLowerCase()}|${date}|предмет|5a`,
  };
};
const SEPT: DynamicsPeriod = { id: "s", label: "Сентябрь", from: "2026-09-01", to: "2026-09-30", current: false };
const OCT: DynamicsPeriod = { id: "o", label: "Октябрь", from: "2026-10-01", to: "2026-10-31", current: false };
const NOV: DynamicsPeriod = { id: "n", label: "Ноябрь", from: "2026-11-01", to: "2026-11-30", current: false };
const DEC: DynamicsPeriod = { id: "d", label: "Декабрь", from: "2026-12-01", to: "2026-12-31", current: true };
const dynTable = (visits: ReportVisit[], extra: Partial<Parameters<typeof dynamicsTable>[0]> = {}) =>
  dynamicsTable({
    lessons: dynamicsLessons(visits),
    periods: [SEPT, OCT, NOV, DEC],
    tab: "total",
    mode: "departments",
    departments: ["Кафедра 1"],
    teachers: [],
    ...extra,
  });

test("Динамика 1: два наблюдателя одного урока дают один урок, % урока = среднее наблюдателей", () => {
  const lessons = dynamicsLessons([dynVisit(1, { total: 60 }), dynVisit(2, { total: 80 })]);
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0].total, 70);
  const [school] = dynTable([dynVisit(1, { total: 60 }), dynVisit(2, { total: 80 })]);
  assert.equal(school.cells[1].lessons, 1);
  assert.equal(school.cells[1].percent, 70);
});

test("Динамика 2: неполный урок, самоанализ и онлайн-урок в ячейку не попадают", () => {
  const visits = [
    dynVisit(1, { total: 90 }),
    dynVisit(2, { total: null }), // второй наблюдатель того же урока без итога: урок неполный
    dynVisit(3, { teacher: "Учитель Б", total: 50, self: true }),
    dynVisit(4, { teacher: "Учитель В", total: 40, online: true }),
    dynVisit(5, { teacher: "Учитель Г", total: 76 }),
  ];
  const [school] = dynTable(visits);
  assert.equal(school.cells[1].lessons, 1);
  assert.equal(school.cells[1].percent, 76);
});

test("Динамика 3: в кафедре учитель с 5 уроками и учитель с 1 уроком весят поровну", () => {
  const visits = [
    ...[1, 2, 3, 4, 5].map((d) => dynVisit(d, { teacher: "Учитель А", total: 90, date: `2026-10-0${d}` })),
    dynVisit(6, { teacher: "Учитель Б", total: 50 }),
  ];
  const [school, department] = dynTable(visits);
  assert.equal(department.cells[1].percent, 70);
  assert.equal(department.cells[1].lessons, 6);
  assert.equal(department.cells[1].teachers, 2);
  assert.equal(school.cells[1].percent, 70);
});

test("Динамика 4: значок к предыдущему периоду с уроками, пустой период пропускается", () => {
  assert.equal(dynamicsTrend(70, 74), "up");
  assert.equal(dynamicsTrend(74, 70), "down");
  assert.equal(dynamicsTrend(70, 73), "flat");
  const visits = [
    dynVisit(1, { total: 70, date: "2026-09-10" }),
    dynVisit(2, { total: 74, date: "2026-11-10" }),
    dynVisit(3, { total: 71, date: "2026-12-03" }),
  ];
  const [school] = dynTable(visits);
  assert.deepEqual(school.cells.map((c) => c.trend), [null, null, "up", "flat"]);
  assert.equal(school.cells[1].percent, null);
});

test("Динамика 5: «К старту», один период и цвет", () => {
  const one = dynTable([dynVisit(1, { total: 70 })])[0];
  assert.equal(dynamicsChangeText(one), "один период");
  assert.equal(dynamicsChangeTone(one), "plain");
  const down5 = dynTable([dynVisit(1, { total: 75, date: "2026-09-10" }), dynVisit(2, { total: 70, date: "2026-12-01" })])[0];
  assert.equal(dynamicsChangeText(down5), "−5 п.");
  assert.equal(dynamicsChangeTone(down5), "down");
  const down4 = dynTable([dynVisit(1, { total: 74, date: "2026-09-10" }), dynVisit(2, { total: 70, date: "2026-12-01" })])[0];
  assert.equal(dynamicsChangeText(down4), "−4 п.");
  assert.equal(dynamicsChangeTone(down4), "plain");
  const up5 = dynTable([dynVisit(1, { total: 70, date: "2026-09-10" }), dynVisit(2, { total: 75, date: "2026-12-01" })])[0];
  assert.equal(dynamicsChangeTone(up5), "up");
  const same = dynTable([dynVisit(1, { total: 70, date: "2026-09-10" }), dynVisit(2, { total: 70, date: "2026-12-01" })])[0];
  assert.equal(dynamicsChangeText(same), "+0 п.");
  const none = dynTable([])[1];
  assert.equal(dynamicsChangeText(none), "");
});

test("Динамика 6: склонение числа уроков", () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22].map(lessonsRu), ["1 урок", "2 урока", "5 уроков", "11 уроков", "21 урок", "22 урока"]);
});

test("Динамика 8: блок с пунктами «не применимо» считается от оставшегося максимума", () => {
  const items = [dynItem("6.1", 3, 5), dynItem("6.2", null, 9, true), dynItem("6.3", 2, 5)];
  const [lesson] = dynamicsLessons([dynVisit(1, { total: 70, items })]);
  assert.equal(lesson.blocks[5], 50);
  const rows = dynTable([dynVisit(1, { total: 70, items })], { tab: 5 });
  assert.equal(rows[0].cells[1].percent, 50);
  // Второй наблюдатель того же урока: блок урока = среднее наблюдателей.
  const second = [dynItem("6.1", 5, 5), dynItem("6.2", null, 9, true), dynItem("6.3", 5, 5)];
  const [both] = dynamicsLessons([dynVisit(1, { total: 70, items }), dynVisit(2, { total: 80, items: second })]);
  assert.equal(both.blocks[5], 75);
});

test("Динамика 9: в режиме «Учителя» все учителя кафедры, выбывший не показывается", () => {
  const visits = [
    dynVisit(1, { teacher: "Учитель А", total: 80 }),
    dynVisit(2, { teacher: "Выбывший", total: 40 }),
  ];
  const rows = dynTable(visits, {
    mode: "teachers",
    department: "Кафедра 1",
    teachers: [
      { key: "учитель а", name: "Учитель А", department: "Кафедра 1" },
      { key: "учитель б", name: "Учитель Б", department: "Кафедра 1" },
      { key: "выбывший", name: "Выбывший", department: "Кафедра 1" },
    ],
    retiredKeys: new Set(["выбывший"]),
  });
  assert.deepEqual(rows.map((r) => r.name), ["Кафедра в целом", "Учитель А", "Учитель Б"]);
  assert.equal(rows[0].cells[1].percent, 80);
  assert.equal(rows[2].periodsWithLessons, 0);
  assert.deepEqual(rows[1].cells[1].lessonList, [{ id: 1, date: "2026-10-02", percent: 80 }]);
  const departments = dynTable(visits, { retiredKeys: new Set(["выбывший"]) });
  assert.equal(departments[1].cells[1].percent, 80);
  assert.equal(departments[1].cells[1].teachers, 1);
});

test("Динамика: месяцы с сентября по текущий, модули только из заданного списка", () => {
  const months = dynamicsMonths(new Date(2026, 11, 9));
  assert.deepEqual(months.map((m) => m.label), ["Сентябрь", "Октябрь", "Ноябрь", "Декабрь"]);
  assert.deepEqual(months.map((m) => m.current), [false, false, false, true]);
  assert.equal(months[0].from, "2026-09-01");
  assert.equal(months[3].to, "2026-12-31");
  assert.deepEqual(dynamicsModules(new Date(2026, 11, 9), []), []);
  const modules = dynamicsModules(new Date(2026, 11, 9), [
    { name: "Модуль 2", from: "2026-11-01", to: "2026-12-31" },
    { name: "Модуль 0", from: "2026-06-01", to: "2026-08-31" },
    { name: "Модуль 1", from: "2026-09-01", to: "2026-10-31" },
    { name: "Модуль 3", from: "2027-01-10", to: "2027-03-31" },
  ]);
  assert.deepEqual(modules.map((m) => [m.label, m.current]), [["Модуль 1", false], ["Модуль 2", true]]);
  const real = dynamicsModules(new Date(2026, 11, 9));
  assert.deepEqual(real.map((m) => [m.label, m.from, m.to, m.current]), [
    ["1-й модуль", "2026-09-01", "2026-11-08", false],
    ["2-й модуль", "2026-11-09", "2027-01-10", true],
  ]);
  assert.equal(dynamicsLevel(84.6), 4);
  assert.equal(dynamicsLevel(null), -1);
});


/* ───────────── PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026), условные данные ───────────── */
const form41 = JSON.parse(readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8"));
const pdfDirectory = {
  departments: [
    { id: "d1", name: "Кафедра А" },
    { id: "d2", name: "Кафедра Б" },
  ],
  teachers: [{ id: "t1", name: "Учитель Условный Первый", departmentId: "d1" }],
};
const q41 = (code: string) => form41.sections.flatMap((s: { questions: { code: string }[] }) => s.questions).find((x: { code: string }) => x.code === code);
/** Все пункты с лучшим вариантом; 5.3: фронтальный опрос и решение задач (базовые 3 из 9). */
const bestPicks: Record<string, number | number[]> = {
  "1.1": 0, "2.1": 1, "2.2": 0, "2.3": 0, "3.1": 0, "3.2": 0, "3.3": 0, "3.5": 0, "3.6": 0,
  "4.1": 0, "4.2": 0, "5.1": [0], "5.2": 0, "5.3": [0, 4], "6.2": 0, "7.1": 0, "8.2": 0,
  "9.1": 0, "9.3": 0, "10.1": 0, "11.1": 0, "12.1": 1,
};
let pdfId = 100;
function pdfRow(
  visitor: string,
  picks: Record<string, number | number[]>,
  general: Record<string, string> = {},
) {
  const answers: Record<string, string | string[]> = {};
  for (const [code, i] of Object.entries({ ...bestPicks, ...picks })) {
    const q = q41(code) as { id: string; options: string[] };
    answers[q.id] = Array.isArray(i) ? i.map((k) => q.options[k]) : q.options[i];
  }
  answers[(q41("12.2") as { id: string }).id] = `Выводы ${visitor}`;
  return {
    id: pdfId++,
    created_at: "2026-12-02",
    general: {
      visit_date: "2026-12-02",
      visitor_name: visitor,
      visit_format: "очно",
      class_name: "7А",
      subject: "Математика",
      teacher_id: "t1",
      ...general,
    },
    answers,
  };
}
const pdfReport = (rows: ReturnType<typeof pdfRow>[]) =>
  buildLessonReport(rows, form41, pdfDirectory, new Date("2026-12-10T10:00:00Z"));
const pdfLessons = (rows: ReturnType<typeof pdfRow>[]) => lessonObservations(pdfReport(rows).visits);

test("PDF: блоки отчёта дают 100 баллов, у каждого пункта есть формулировки", () => {
  const codes = REPORT_BLOCKS.flatMap((b) => b.codes);
  assert.equal(REPORT_BLOCKS.length, 10);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) {
    assert.ok(REPORT_PHRASES[code]?.short && REPORT_PHRASES[code]?.strength && REPORT_PHRASES[code]?.growth, code);
  }
  const [lesson] = pdfLessons([pdfRow("Наблюдатель Первый Тестович", {})]);
  const data = lessonPdfData(lesson);
  assert.equal(data.blocks.reduce((n, b) => n + b.max, 0), 100);
});

test("PDF 6.1: урок с двумя чек-листами: итог = среднее, в углу самая низкая оценка и все в скобках", () => {
  const [lesson] = pdfLessons([
    pdfRow("Наблюдатель Первый Тестович", { "6.2": 1, "12.1": 2 }), // средний
    pdfRow("Наблюдатель Второй Тестович", { "8.2": 1, "12.1": 1 }), // высокий
  ]);
  const data = lessonPdfData(lesson);
  const [a, b] = lesson.observations!;
  assert.equal(data.observers.length, 2);
  assert.equal(data.total, (a.score.total! + b.score.total!) / 2);
  assert.equal(data.totalRow.mean, data.total);
  assert.equal(data.observerLowest, 2);
  assert.equal(observerSummaryText(data.observerLevels), "наблюдатель: средний (средний, высокий)");
  assert.equal(observerSummaryText([3, 3]), "наблюдатель: высокий");
  // Сумма блоков урока равна итогу.
  assert.equal(data.blocks.reduce((n, x) => n + (x.mean ?? 0), 0), data.total);
});

test("PDF 6.2: 5.3 с базовыми 3 из 9 не попадает в слабые стороны", () => {
  const [lesson] = pdfLessons([pdfRow("Наблюдатель Первый Тестович", {})]);
  const item = lesson.score.items.find((i) => i.code === "5.3")!;
  assert.equal(item.value, 3);
  assert.equal(item.max, 9);
  const data = lessonPdfData(lesson);
  assert.ok(!data.weak.some((w) => w.code === "5.3"));
  assert.equal(reportWeakAllowed("5.3", lesson.observations!), false);
});

test("PDF 6.3: 3.5 «присутствуют» у всех не слабая сторона, «отсутствуют» хотя бы у одного: слабая", () => {
  const [present] = pdfLessons([
    pdfRow("Наблюдатель Первый Тестович", { "3.5": 0 }),
    pdfRow("Наблюдатель Второй Тестович", { "3.5": 0 }),
  ]);
  assert.ok(present.score.items.find((i) => i.code === "3.5")!.value! / 3 < 0.7);
  assert.ok(!lessonPdfData(present).weak.some((w) => w.code === "3.5"));
  const [absent] = pdfLessons([
    pdfRow("Наблюдатель Первый Тестович", { "3.5": 0 }),
    pdfRow("Наблюдатель Второй Тестович", { "3.5": 1 }),
  ]);
  const weak = lessonPdfData(absent).weak.find((w) => w.code === "3.5");
  assert.ok(weak);
  assert.deepEqual(
    weak!.answers.map((a) => a.answer),
    ["присутствуют", "отсутствуют"],
  );
});

test("PDF 6.4: блок 3 при исключении 3.6 (2 класс): максимум 14, процент от 14", () => {
  const [lesson] = pdfLessons([pdfRow("Наблюдатель Первый Тестович", { "3.3": 1 }, { class_name: "2А" })]);
  const block = lessonPdfData(lesson).blocks.find((b) => b.n === 3)!;
  assert.equal(block.max, 14);
  assert.equal(block.percent, (block.mean! / 14) * 100);
  assert.equal(lessonPdfData(lesson).max, 94);
});

test("PDF 6.5: сводка: уровень урока = меньший из уровня по баллам и оценки наблюдателя; зона роста ниже 70%", () => {
  const rows = [
    pdfRow("Наблюдатель Первый Тестович", { "12.1": 2, "5.2": 1, "5.1": [2] }), // наблюдатель: средний
    pdfRow("Наблюдатель Первый Тестович", { "12.1": 0 }, { visit_date: "2026-12-04", class_name: "7Б" }),
  ];
  const report = pdfReport(rows);
  const data = teacherPdfData(report.visits, report.visits[0].teacherKey, {
    from: "2026-11-09",
    to: "2027-01-10",
    label: "2-й модуль",
  });
  assert.equal(data.lessonCount, 2);
  const [first, second] = data.lessons;
  assert.ok(first.scoreLevel >= 3);
  assert.equal(first.lessonLevel, 2);
  assert.equal(second.lessonLevel, Math.min(second.scoreLevel, 4));
  assert.deepEqual(data.observerLowest, { level: 2, date: "2026-12-02" });
  const block5 = data.blocks.find((b) => b.n === 5)!;
  assert.ok(block5.percent! < 70);
  assert.equal(block5.grade, "зона роста");
  assert.equal(data.blocks.find((b) => b.n === 1)!.grade, "сильная сторона");
  // 5.3 и 5.2 без «отсутствует» не попадают в «нужно усилить»; 5.2 «отсутствует» попадает.
  const improve5 = data.improve.find((b) => b.n === 5)!.items.map((i) => i.code);
  assert.ok(improve5.includes("5.1"));
  assert.ok(improve5.includes("5.2"));
  assert.ok(!improve5.includes("5.3"));
  // Уроки вне периода не попадают.
  const outside = teacherPdfData(report.visits, report.visits[0].teacherKey, { from: "2026-12-03", to: "2026-12-31", label: "даты" });
  assert.equal(outside.lessonCount, 1);
});

test("PDF 6.6: кнопки только при разрешении сервера; руководитель кафедры только по своей кафедре", () => {
  assert.equal(reportPdfAllowedFor(undefined, pdfDirectory, "Кафедра А"), false);
  assert.equal(reportPdfAllowedFor({ allowed: false, departments: [] }, pdfDirectory, "Кафедра А"), false);
  assert.equal(reportPdfAllowedFor({ allowed: true, departments: null }, pdfDirectory, "Кафедра Б"), true);
  assert.equal(reportPdfAllowedFor({ allowed: true, departments: ["d1"] }, pdfDirectory, "Кафедра А"), true);
  assert.equal(reportPdfAllowedFor({ allowed: true, departments: ["d1"] }, pdfDirectory, "Кафедра Б"), false);
  assert.equal(reportPdfAllowedFor({ allowed: true, departments: ["d1"] }, pdfDirectory, ""), false);
});

test("PDF правки 10.12: сноска 5.3, названия блоков с точкой, «Сильные стороны» = все пункты из «Хорошо»", () => {
  assert.equal(
    REPORT_WEAK_NOTE,
    "Пункт 5.3 «Формы контроля» в слабые стороны не выносится: при отметке форм контроля Пульс ставит базовый балл 3 из 9.",
  );
  assert.equal(reportBlockName(REPORT_BLOCKS[0]), "1. Организационный блок");
  assert.deepEqual(reportPhrasesMissing(), []);
  const report = pdfReport([pdfRow("Наблюдатель Первый Тестович", { "5.2": 1 })]);
  const data = teacherPdfData(report.visits, report.visits[0].teacherKey, { from: "2026-11-09", to: "2027-01-10", label: "2-й модуль" });
  const good = data.good.flatMap((b) => b.items.map((i) => i.code));
  assert.ok(good.length > 3);
  assert.deepEqual(data.strengths.map((s) => s.code).sort(), [...good].sort());
});

test("расхождение: наблюдатель ниже уровня по баллам — lower (красным), выше — higher (серым)", () => {
  const [low] = pdfLessons([pdfRow("Наблюдатель Первый Тестович", { "12.1": 2 })]); // баллы высокие, наблюдатель средний
  const a = mismatchByDirection(low.observations![0]);
  assert.match(a.lower, /наблюдатель средний/);
  assert.equal(a.higher, "");
  const [high] = pdfLessons([
    pdfRow("Наблюдатель Второй Тестович", { "3.6": 1, "5.2": 1, "6.2": 2, "3.5": 1, "2.1": 3, "5.1": [2], "12.1": 0 }),
  ]);
  const b = mismatchByDirection(high.observations![0]);
  assert.equal(b.lower, "");
  assert.match(b.higher, /наблюдатель очень высокий/);
});

test("PDF: «Над чем стоит работать» = все пункты из «Нужно усилить»", () => {
  const report = pdfReport([
    pdfRow("Наблюдатель Первый Тестович", { "2.1": 3, "3.6": 1, "5.2": 1, "5.1": [2] }),
  ]);
  const data = teacherPdfData(report.visits, report.visits[0].teacherKey, { from: "2026-11-09", to: "2027-01-10", label: "2-й модуль" });
  const improve = data.improve.flatMap((b) => b.items.map((i) => i.code));
  assert.ok(improve.includes("2.1") && improve.includes("3.6"));
  assert.deepEqual(data.growth.map((g) => g.code).sort(), [...improve].sort());
  assert.equal(data.growth.find((g) => g.code === "3.6")!.text, "Предусматривать задания разного уровня сложности для разных групп учеников.");
});

/* ───── «Динамика» отдельной вкладкой (ТЗ 10.12.2026) ───── */

test("Вкладка 1: «Динамика» последней только при доступе; reportView=dynamics без доступа открывает «Сводку»", () => {
  assert.deepEqual(reportNavViews(true).map(([id]) => id), [
    "summary", "teachers", "departments", "observers", "criteria", "online", "dynamics",
  ]);
  assert.equal(reportNavViews(true).at(-1)![1], "Динамика");
  assert.ok(!reportNavViews(false).some(([id]) => id === "dynamics"));
  assert.equal(reportViewFor("dynamics", true), "dynamics");
  assert.equal(reportViewFor("dynamics", false), "summary");
  assert.equal(reportViewFor(null, true), "summary");
  assert.equal(reportViewFor("teachers", false), "teachers");
});

test("Вкладка 2: на «Сводке» таблицы динамики больше нет", () => {
  const source = readFileSync(new URL("../../components/VisitChecklistReportDashboard.tsx", import.meta.url), "utf8");
  // Раздел рисуется только веткой вкладки «Динамика», в оглавлении «Сводки» его нет.
  assert.equal(source.match(/<VisitDynamicsSection/g)?.length, 1);
  assert.ok(!/\["dynamics", "Динамика", /.test(source));
  assert.ok(/view === "dynamics" && !detail \? buildDynamicsView/.test(source));
});

const DEPTS = ["Кафедра 1", "Кафедра 2"];
const sel = (query: string) => dynamicsSelection(new URLSearchParams(query), DEPTS, true);

test("Вкладка 3: верхний фильтр «Кафедра» переключает режим таблицы и обратно", () => {
  assert.equal(sel("").mode, "departments");
  assert.deepEqual([sel("reportDepartment=Кафедра 2").mode, sel("reportDepartment=Кафедра 2").department], ["teachers", "Кафедра 2"]);
  // Кафедры, которой нет в «Динамике», нет: таблица по кафедрам.
  assert.equal(sel("reportDepartment=Нет такой").mode, "departments");
  // Поиск по ФИО: учителя всех кафедр.
  assert.deepEqual([sel("reportSearch=учит").mode, sel("reportSearch=учит").department], ["teachers", ""]);
  // Вкладка блока и модули/месяцы остаются в адресе.
  assert.equal(sel("dynTab=4&dynPeriods=months").tab, 4);
  assert.equal(sel("dynTab=4&dynPeriods=months").periodMode, "months");
  const visits = [
    dynVisit(1, { teacher: "Учитель А", total: 80 }),
    dynVisit(2, { teacher: "Учитель Б", department: "Кафедра 2", total: 60 }),
  ];
  const teachers = [
    { key: "учитель а", name: "Учитель А", department: "Кафедра 1" },
    { key: "учитель б", name: "Учитель Б", department: "Кафедра 2" },
  ];
  // Поиск по всем кафедрам: строка «Найденные учителя в целом» и найденные учителя разных кафедр.
  const found = dynTable(visits, { mode: "teachers", department: "", departments: DEPTS, teachers, teacherKeys: new Set(["учитель а", "учитель б"]) });
  assert.deepEqual(found.map((r) => r.name), ["Найденные учителя в целом", "Учитель А", "Учитель Б"]);
  assert.equal(found[0].cells[1].percent, 70);
  const one = dynTable(visits, { mode: "teachers", department: "", departments: DEPTS, teachers, teacherKeys: new Set(["учитель б"]) });
  assert.deepEqual(one.map((r) => r.name), ["Найденные учителя в целом", "Учитель Б"]);
});

test("Вкладка 4: фильтр «Подразделение» меняет состав уроков в ячейках", () => {
  const directory = {
    teachers: [
      { id: "t1", name: "Учитель А", departmentId: "d1" },
      { id: "t2", name: "Учитель Б", departmentId: "d1" },
      { id: "t3", name: "Учитель В", departmentId: "d1" },
    ],
  } as Parameters<typeof dynamicsUnitKeys>[0];
  const units = { t1: ["Очное отделение"], t2: ["Центр Г"], t3: [] };
  assert.equal(dynamicsUnitKeys(directory, units, ""), null);
  assert.deepEqual([...dynamicsUnitKeys(directory, units, "Центр Г")!], ["учитель б"]);
  assert.deepEqual([...dynamicsUnitKeys(directory, units, UNIT_FILTER_NOT_DEFINED)!], ["учитель в"]);
  const visits = [
    dynVisit(1, { teacher: "Учитель А", total: 90 }),
    dynVisit(2, { teacher: "Учитель Б", total: 50 }),
  ];
  const all = dynTable(visits)[0];
  assert.deepEqual([all.cells[1].percent, all.cells[1].lessons], [70, 2]);
  const keys = dynamicsUnitKeys(directory, units, "Центр Г")!;
  const only = dynamicsTable({
    lessons: dynamicsLessons(visits).filter((l) => keys.has(l.teacherKey)),
    periods: [SEPT, OCT, NOV, DEC], tab: "total", mode: "departments", departments: ["Кафедра 1"], teachers: [],
  })[0];
  assert.deepEqual([only.cells[1].percent, only.cells[1].lessons], [50, 1]);
});

test("Вкладка 6: ячейка с одним уроком открывает урок, с несколькими список, пустая не нажимается", () => {
  const visits = [
    dynVisit(11, { total: 80, date: "2026-09-10" }),
    dynVisit(12, { total: 70, date: "2026-10-03" }),
    dynVisit(13, { total: 60, date: "2026-10-20" }),
  ];
  const [, teacher] = dynTable(visits, {
    mode: "teachers", department: "Кафедра 1", teachers: [{ key: "учитель а", name: "Учитель А", department: "Кафедра 1" }],
  });
  assert.deepEqual(dynamicsCellAction(teacher.cells[0]), { lesson: 11 });
  assert.deepEqual(dynamicsCellAction(teacher.cells[1]), { list: true });
  assert.deepEqual(teacher.cells[1].lessonList.map((l) => l.id), [12, 13]);
  assert.equal(dynamicsCellAction(teacher.cells[2]), null);
});

test("Вкладка 7: «Динамика по модулям» в карточке учителя совпадает с таблицей «Динамики»", () => {
  const items = (a: number, b: number) => [dynItem("1.1", a, 5), dynItem("6.1", b, 5)];
  const visits = [
    dynVisit(1, { teacher: "Учитель А", total: 72, date: "2026-09-10", items: items(5, 2) }),
    dynVisit(2, { teacher: "Учитель А", total: 81, date: "2026-11-12", items: items(4, 5) }),
    dynVisit(3, { teacher: "Учитель Б", total: 50, date: "2026-11-12" }),
  ];
  const teacher = { key: "учитель а", name: "Учитель А", department: "Кафедра 1" };
  const card = dynamicsTeacherRows({ lessons: dynamicsLessons(visits), periods: [SEPT, OCT, NOV, DEC], teacher });
  assert.equal(card.length, 10);
  assert.deepEqual(card.map((r) => r.tab).slice(0, 3), ["total", 0, 1]);
  for (const { tab, row } of card) {
    const table = dynTable(visits, { tab, mode: "teachers", department: "Кафедра 1", teachers: [teacher] })[1];
    assert.deepEqual(row.cells.map((c) => [c.percent, c.lessons, c.trend]), table.cells.map((c) => [c.percent, c.lessons, c.trend]));
    assert.equal(row.change, table.change);
  }
  assert.deepEqual(card[0].row.cells.map((c) => c.percent), [72, null, 81, null]);
  assert.equal(card[0].row.change, 9);
  assert.equal(card[6].row.cells[0].percent, 40);
  assert.equal(card[6].row.cells[2].trend, "up");
});

test("Вкладки блоков «Динамики»: короткие подписи, по одной на каждый блок", () => {
  assert.deepEqual(DYNAMICS_TAB_LABELS.map((l, i) => `${i + 1}. ${l}`), [
    "1. Организация", "2. Цели", "3. Методика", "4. Предмет", "5. Результат",
    "6. Вовлечённость", "7. Воспитание", "8. Инструменты", "9. Коммуникация",
  ]);
  assert.equal(DYNAMICS_TAB_LABELS.length, 9);
});

/* ───── Группа «Наблюдатель оценил ниже баллов» (Ира, 12.12.2026) ───── */
test("группа В: только расхождение с наблюдателем, третьей после А и Б; правило одно для очных и онлайн", () => {
  for (const online of [false, true]) {
    const v = (id: number, percent: number, rating: number, t: string, l = `L${id}`) => ({
      ...observed(id, percent, rating, t, l),
      online,
    });
    const result = attentionTeachers([
      teacherOf("c1", [v(1, 90, 3, "c1"), v(2, 92, 5, "c1")]), // «средний» при очень высоком: В
      teacherOf("b1", [v(3, 65, 4, "b1"), v(4, 90, 3, "b1")]), // ниже 70 и расхождение: Б
      teacherOf("a1", [v(5, 60, 2, "a1")]), // средний итог ниже 70: А
      teacherOf("a2", [v(6, 90, 2, "a2")]), // наблюдатель «низкий»: А, как раньше
    ]);
    assert.deepEqual(result.map((t) => [t.key, t.group]), [["a1", "A"], ["a2", "A"], ["b1", "B"], ["c1", "C"]]);
    const c1 = result.find((t) => t.key === "c1")!;
    assert.equal(ATTENTION_GROUP_NAMES[c1.group], "Наблюдатель оценил ниже баллов");
    assert.equal(c1.repeat, "оценка наблюдателя ниже на 1 из 2 уроков");
    assert.equal(result.find((t) => t.key === "b1")!.repeat, "ниже порога 1 из 2 уроков и оценка наблюдателя ниже");
  }
});

/* ───── Отчёт по уроку для учителя (ТЗ 15.12.2026), условные данные ───── */
const OBS_A = "Наблюдатель Первый Тестович";
const OBS_B = "Наблюдатель Второй Тестович";
const teacherLesson = () =>
  pdfLessons([
    pdfRow(OBS_A, { "6.2": 1, "12.1": 2 }), // средний
    pdfRow(OBS_B, { "8.2": 1, "12.1": 1 }), // высокий
  ])[0];
/** Текст отчёта без отзывов (отзывы пишет наблюдатель, их проверяет отдельное предупреждение). */
const withoutReviews = (r: object) => JSON.stringify({ ...r, reviews: [] });

test("отчёт учителю «без баллов»: ни одного балла, максимума и процента", () => {
  const report = teacherLessonReportData(teacherLesson(), { withScores: false });
  assert.equal(report.format, "no_scores");
  const json = withoutReviews(report);
  for (const key of ["total", "max", "percent", "values", "mean", "value", "scoreLevel", "totalRow"]) {
    assert.ok(!json.includes(`"${key}"`), key);
  }
  // Числа только в номерах блоков, кодах пунктов, числе наблюдателей и дате.
  const numbers = JSON.stringify(report, (k, v) => (typeof v === "number" && !["n", "observerCount"].includes(k) ? `BAD:${k}` : v));
  assert.ok(!numbers.includes("BAD:"), numbers);
  assert.ok(!/\d+\s*%|из \d+/.test(json));
  assert.ok(report.blocks.every((b) => ["сильная сторона", "норма", "зона роста", "не оценивался"].includes(b.grade)));
});

test("отчёт учителю в обоих форматах: без ФИО наблюдателей, только «Наблюдатель N»", () => {
  for (const withScores of [false, true]) {
    const report = teacherLessonReportData(teacherLesson(), { withScores });
    const json = withoutReviews(report);
    assert.ok(!json.includes("Первый") && !json.includes("Второй"), json);
    assert.deepEqual(report.reviews.map((r) => r.name), [observerAlias(0), observerAlias(1)]);
    if (report.format === "with_scores") assert.deepEqual(report.observers, ["Наблюдатель 1", "Наблюдатель 2"]);
  }
});

test("уровень урока для учителя: меньший из уровня по баллам и оценок наблюдателей", () => {
  const report = teacherLessonReportData(teacherLesson(), { withScores: false });
  assert.equal(report.lessonLevel, "средний");
  assert.equal(lessonLevelIndex({ scoreLevel: 4, observerLevels: [3, 4] }), 3);
  assert.equal(lessonLevelIndex({ scoreLevel: 2, observerLevels: [4] }), 2);
});

test("предупреждение: имя наблюдателя в отзыве находится, имя учителя не считается", () => {
  const report = teacherLessonReportData(teacherLesson(), { withScores: false });
  // В условных выводах стоит «Выводы <ФИО наблюдателя>».
  assert.equal(reviewMentionsObserver(report, [OBS_A, OBS_B]), true);
  const clean = { ...report, reviews: report.reviews.map((r) => ({ ...r, text: "Хороший темп урока." })) } as typeof report;
  assert.equal(reviewMentionsObserver(clean, [OBS_A, OBS_B]), false);
  assert.equal(reviewMentionsObserver(report, [OBS_A], OBS_A), false);
});

test("статусы раздела: Новый, Просмотрен, Отправлен, Открыт учителем, Есть обновление", () => {
  const fp = lessonReportFingerprint([12, 10], [{ id: 10 }, { id: 12, edit: { count: 2 } }]);
  assert.equal(fp, "10:0,12:2");
  const sent = { fingerprint: fp, opened_at: null } as never;
  assert.equal(lessonReportStatus(undefined, fp), "Новый");
  assert.equal(lessonReportStatus({ viewed_by_me: null, deliveries: [] }, fp), "Новый");
  assert.equal(lessonReportStatus({ viewed_by_me: "2026-12-15", deliveries: [] }, fp), "Просмотрен");
  assert.equal(lessonReportStatus({ viewed_by_me: "2026-12-15", deliveries: [sent] }, fp), "Отправлен");
  assert.equal(
    lessonReportStatus({ viewed_by_me: "x", deliveries: [{ fingerprint: fp, opened_at: "2026-12-16" } as never] }, fp),
    "Открыт учителем",
  );
  assert.equal(lessonReportStatus({ viewed_by_me: "x", deliveries: [sent] }, "10:1,12:2"), "Есть обновление");
});

test("окно подтверждения называет формат", () => {
  assert.match(teacherReportConfirmText("no_scores"), /без баллов и без имён наблюдателей/);
  assert.match(teacherReportConfirmText("with_scores"), /с баллами, без имён наблюдателей/);
});

test("фильтры раздела кафедры: период по дате урока и фамилия учителя или наблюдателя", () => {
  const lesson = {
    date: "2026-12-14",
    teacher: "Учитель Условный Первый",
    visitor: "Наблюдатель Условный Альфа",
    observations: [{ visitor: "Наблюдатель Условный Альфа" }, { visitor: "Наблюдатель Условный Бёта" }],
  } as never;
  assert.equal(lessonReportMatches(lesson, {}), true);
  assert.equal(lessonReportMatches(lesson, { from: "2026-12-14", to: "2026-12-14" }), true);
  assert.equal(lessonReportMatches(lesson, { from: "2026-12-15" }), false);
  assert.equal(lessonReportMatches(lesson, { to: "2026-12-13" }), false);
  assert.equal(lessonReportMatches(lesson, { name: "учитель" }), true);
  assert.equal(lessonReportMatches(lesson, { name: "бета" }), true); // ё = е, второй наблюдатель
  assert.equal(lessonReportMatches(lesson, { name: "гамма" }), false);
  assert.equal(lessonReportMatches(lesson, { name: "альфа", from: "2026-12-20" }), false);
});
