import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  buildLessonReport,
  departmentIdOn,
  withSelfAnalysisLinks,
  lessonObservations,
  selfMatchReport,
  ratingText,
  reportClassKey,
  DIRECT_MAXIMA,
  directLessonScore,
  pairedSelf,
  previousCompletedWeek,
  ratingValue,
  scoreGroups,
  sortReportTeachers,
  reportPersonKey,
  validLessonDate,
  type ReportVisit,
} from "./visitChecklistReport.ts";
import {
  UNIT_FILTER_NOT_DEFINED,
  attentionTeachers,
  attentionSignalItems,
  blockAttentionPercent,
  growthCriteria,
  signalItems,
  blockPercents,
  coverageUnits,
  departmentRanking,
  directorPeriodRange,
  directorWeeks,
  growthZones,
  GROWTH_CLARIFY_PERCENT,
  GROWTH_CLARIFY_TEXT,
  lessonsWithLowItem,
  itemScoreText,
  weeklyLines,
  weeklyScoreLine,
  weeklyHint,
  trimTrailingEmptyWeeks,
  lessonsGenitive,
  newTeacherStats,
  repeatText,
  visitCoverage,
  niceAxis,
  isDirectorSummaryShown,
  isDirectorSummaryDenied,
  weeklyArrows,
  weeklyAverages,
} from "./reportPresentation.ts";
import type {
  LessonVisitChecklistConfig,
  LessonVisitDirectory,
  LessonVisitResponseRow,
} from "./types.ts";
import { withSeedRoster } from "./types.ts";
import { applyTeacherAliases, teacherAliasKey } from "./visitChecklistReport.ts";
// Форма до 4.1 (действовала до 08.11.2026): старые чек-листы и их баллы.
const seed = JSON.parse(
  readFileSync(new URL("./formV4.fixture.json", import.meta.url), "utf8"),
) as LessonVisitChecklistConfig;
const directory: LessonVisitDirectory = {
  departments: [{ id: "d", name: "Математика" }],
  teachers: [
    { id: "a", name: "Иванова Анна Ивановна", departmentId: "d" },
    { id: "b", name: "Петров Пётр Петрович", departmentId: "d" },
  ],
};
const row = (
  id: number,
  date: string,
  self = false,
): LessonVisitResponseRow => ({
  id,
  created_at: "2026-09-23",
  general: {
    teacher_id: "a",
    visit_date: date,
    subject: "Математика",
    class_name: "5А",
    visit_format: self ? "Самоанализ" : "Наблюдение",
  },
  answers: { "10.1": "высокий" },
});
const now = new Date("2026-09-23T12:00:00Z");

test("teacher moved to another department: 4.2 by department on the lesson date, lists by the new one", () => {
  const dir: LessonVisitDirectory = {
    departments: [
      { id: "p", name: "Кафедра начального образования" },
      { id: "m", name: "Кафедра математики и информатики" },
    ],
    teachers: [
      {
        id: "t1",
        name: "Учитель Переведённый Тестович",
        departmentId: "m",
        departmentHistory: [{ departmentId: "p", until: "2026-11-24" }],
      },
      { id: "t2", name: "Наблюдатель Начальный Тестович", departmentId: "p" },
      { id: "t3", name: "Наблюдатель Математик Тестович", departmentId: "m" },
      { id: "t4", name: "Учитель Начальный Тестович", departmentId: "p" },
    ],
  };
  const answers = maxAnswersV41({});
  const visit = (id: number, teacher: string, date: string, visitor: string) => ({
    id,
    created_at: date,
    general: { teacher_id: teacher, visit_date: date, subject: "Алгебра", class_name: "3А", visitor_name: visitor },
    answers,
  });
  const report = buildLessonReport(
    [
      visit(1, "t1", "2026-11-10", "Наблюдатель Начальный Тестович"),
      visit(2, "t1", "2026-11-11", "Наблюдатель Математик Тестович"),
      visit(3, "t1", "2026-11-25", "Наблюдатель Начальный Тестович"),
      visit(4, "t1", "2026-11-26", "Наблюдатель Математик Тестович"),
      visit(5, "t4", "2026-11-12", "Учитель Переведённый Тестович"),
      visit(6, "t4", "2026-11-27", "Учитель Переведённый Тестович"),
    ],
    formV41,
    dir,
    new Date("2026-11-28T12:00:00Z"),
  );
  const v42 = (id: number) => report.visits.find((v) => v.id === id)!.score.items.find((i) => i.code === "4.2")!;
  // До перевода: как раньше (своя кафедра начального образования).
  assert.equal(v42(1).value, 10);
  assert.equal(v42(2).na, true);
  assert.equal(v42(5).value, 10);
  // После перевода: по кафедре математики.
  assert.equal(v42(3).na, true);
  assert.equal(v42(4).value, 10);
  assert.equal(v42(6).na, true);
  // В списках учитель целиком на новой кафедре, со всеми уроками.
  for (const id of [1, 2, 3, 4]) {
    assert.equal(report.visits.find((v) => v.id === id)!.department, "Кафедра математики и информатики");
  }
  assert.equal(departmentIdOn(dir.teachers[0], ""), "p");
  assert.equal(departmentIdOn(dir.teachers[0], "2026-11-24"), "m");
  assert.equal(departmentIdOn(dir.teachers[3], "2026-11-01"), "p");
});



test("legacy teacher names in teacher_id remain distinct without rewriting sources", () => {
  const sources = [
    [199, "2026-09-18", "Жукова Анна Игоревна"],
    [425, "2026-10-01", "Anthony Smith"],
    [426, "2026-10-01", "teacher_999"],
  ].map(([id, date, name]) => {
    const source = row(Number(id), String(date));
    source.general.teacher_id = String(name);
    return source;
  });
  const before = JSON.stringify(sources);
  const report = buildLessonReport(
    sources, seed, directory, new Date("2026-10-06T12:00:00Z"),
  );
  assert.equal(report.visits[0].teacher, "Жукова Анна Игоревна");
  assert.equal(report.visits[1].teacher, "Энтони Смит");
  assert.notEqual(report.visits[0].teacherKey, report.visits[1].teacherKey);
  assert.equal(report.visits[2].teacher, "Педагог не указан");
  assert.equal(JSON.stringify(sources), before);
});

test("legacy names resolve to the teacher roster and its department", () => {
  const source = row(199, "2026-09-18");
  source.general.teacher_id = "Иванова Анна Ивановна";
  const visit = buildLessonReport([source], seed, directory, now).visits[0];
  assert.equal(visit.teacher, "Иванова Анна Ивановна");
  assert.equal(visit.department, "Математика");
});

test("20 scored items sum to 100 and no legacy percentage conversion", () => {
  assert.equal(Object.keys(DIRECT_MAXIMA).length, 20);
  assert.equal(
    Object.values(DIRECT_MAXIMA).reduce((a, b) => a + b),
    100,
  );
  const score = directLessonScore(seed, {
    "1.1": "готов",
    "2.1": "учителем",
    "10.1": "очень высокий",
    "1.2": "неудовлетворительное",
  });
  assert.equal(score.subtotal, 6);
  assert.equal(score.total, null);
  assert.equal(score.items.find((i) => i.code === "1.1")?.value, 3);
  assert.equal(score.max, 100);
  assert.equal(score.missing.length, 18);
});
test("known scales distinguish zero, absence and unknown quality", () => {
  const options = seed.sections
    .flatMap((s) => s.questions)
    .find((q) => q.code === "6.2")!.options;
  options.forEach((option, index) =>
    assert.equal(
      directLessonScore(seed, { "6.2": option }).subtotal,
      [9, 6, 3, 0][index],
    ),
  );
  assert.equal(
    directLessonScore(seed, {
      "3.5": "присутствуют",
      "5.2": "присутствует",
      "5.3": ["тестирование", "фронтальный опрос"],
    }).subtotal,
    5,
  );
  const result = directLessonScore(seed, {
    "3.5": "отсутствуют",
    "5.2": "отсутствует",
  });
  assert.equal(result.items.find((i) => i.code === "3.5")?.value, 0);
  assert.equal(result.missing.length, 18);
  assert.equal(
    directLessonScore(seed, { "2.1": ["учителем", "обучающимися"] }).items.find(
      (i) => i.code === "2.1",
    )?.value,
    null,
  );
});
test("only allowed non-applicability reduces the maximum, without normalization", () => {
  const score = directLessonScore(seed, {
    "3.8": "домашнее задание не задано (в соответствии с типом урока)",
    "8.2": "не использовались ввиду специфики урока",
  });
  assert.equal(score.max, 95);
  assert.equal(score.total, null);
  assert.equal(score.missing.length, 18);
  const contradictory = directLessonScore(seed, {
    "3.8": [
      "домашнее задание не задано (в соответствии с типом урока)",
      "домашнее задание избыточно",
    ],
  });
  assert.equal(contradictory.max, 100);
});
test("A111: goal answers retain independent 0, 5, 5 scores", () => {
  const score = directLessonScore(seed, {
    "2.1": "не сформулированы",
    "2.2": "да",
    "2.3": "да",
  });
  assert.deepEqual(
    ["2.1", "2.2", "2.3"].map(
      (code) => score.items.find((i) => i.code === code)?.value,
    ),
    [0, 5, 5],
  );
});
test("previous completed Monday–Sunday week uses Moscow date including Sunday and year boundary", () => {
  assert.deepEqual(previousCompletedWeek(now), {
    start: "2026-09-14",
    end: "2026-09-20",
    today: "2026-09-23",
  });
  assert.equal(
    previousCompletedWeek(new Date("2026-09-20T12:00Z")).start,
    "2026-09-07",
  );
  assert.equal(
    previousCompletedWeek(new Date("2026-09-20T21:30Z")).start,
    "2026-09-14",
  );
  assert.deepEqual(previousCompletedWeek(new Date("2026-01-01T12:00Z")), {
    start: "2025-12-22",
    end: "2025-12-28",
    today: "2026-01-01",
  });
});
test("weekly and year reports exclude future dates and keep unvisited roster teachers", () => {
  const report = buildLessonReport(
    [
      row(1, "2026-09-14"),
      row(2, "2026-09-20", true),
      row(3, "2026-09-21"),
      row(4, "2026-08-31"),
      row(5, "2026-09-24"),
      row(6, ""),
    ],
    seed,
    directory,
    now,
  );
  assert.equal(report.weekly.length, 2);
  assert.equal(report.visits.length, 3);
  assert.equal(report.teachers.length, 2);
  assert.equal(report.teachers[1].visits.length, 0);
  assert.equal(report.undated, 1);
  assert.equal(report.visits[0].teacher, "Иванова Анна Ивановна");
});
test("self analysis pairs only with a unique complete lesson identity", () => {
  const report = buildLessonReport(
    [row(1, "2026-09-14"), row(2, "2026-09-14", true)],
    seed,
    directory,
    now,
  );
  assert.equal(pairedSelf(report.visits[0], report.visits)?.id, 2);
  const duplicate = buildLessonReport(
    [
      row(1, "2026-09-14"),
      row(2, "2026-09-14", true),
      row(3, "2026-09-14", true),
    ],
    seed,
    directory,
    now,
  );
  assert.equal(pairedSelf(duplicate.visits[0], duplicate.visits), undefined);
  const missing = row(4, "2026-09-14");
  missing.general.subject = "";
  const incomplete = buildLessonReport([missing], seed, directory, now);
  assert.equal(incomplete.visits[0].pairKey, null);
});
test("score aggregates never mix denominators or include incomplete totals", () => {
  const r = buildLessonReport([row(1, "2026-09-14")], seed, directory, now)
    .visits[0];
  const make = (total: number | null, max: number): ReportVisit => ({
    ...r,
    score: { ...r.score, total, max },
  });
  assert.deepEqual(
    scoreGroups([make(94, 97), make(90, 100), make(80, 100), make(null, 100)]),
    [
      { max: 100, mean: 85, count: 2 },
      { max: 97, mean: 94, count: 1 },
    ],
  );
  const sorted = sortReportTeachers([
    { key: "a", name: "А", department: "d", visits: [make(80, 100)] },
    { key: "b", name: "Б", department: "d", visits: [make(90, 100)] },
  ]);
  assert.equal(sorted[0].key, "b");
  assert.equal(ratingValue("Очень высокий"), 5);
  assert.equal(ratingValue(""), null);
});

test("invalid calendar dates are not included in period totals", () => {
  assert.equal(validLessonDate("2026-02-30"), false);
  assert.equal(validLessonDate("2026-09-20"), true);
  assert.equal(
    buildLessonReport([row(1, "2026-09-99")], seed, directory, now).undated,
    1,
  );
});

test("v5 baseline distinguishes selected presence from missing answers", () => {
  const score = directLessonScore(seed, {
    "3.5": "присутствуют",
    "5.2": "присутствует",
    "5.3": ["фронтальный опрос"],
  });
  assert.equal(score.items.find((i) => i.code === "3.5")?.value, 1);
  assert.equal(score.items.find((i) => i.code === "5.2")?.value, 1);
  assert.equal(score.items.find((i) => i.code === "5.3")?.value, 3);
  assert.equal(
    directLessonScore(seed, {}).items.find((i) => i.code === "3.5")?.value,
    null,
  );
});
test("one lesson can have multiple observations and one self analysis", () => {
  const visits = buildLessonReport(
    [row(1, "2026-09-14"), row(2, "2026-09-14"), row(3, "2026-09-14", true)],
    seed,
    directory,
    now,
  ).visits;
  assert.equal(lessonObservations(visits).length, 1);
  assert.equal(pairedSelf(visits[0], visits)?.id, 3);
  assert.equal(selfMatchReport(visits)[0].reason, "Сопоставлен");
  const mismatch = { ...row(4, "2026-09-15", true) };
  const other = buildLessonReport(
    [row(1, "2026-09-14"), mismatch],
    seed,
    directory,
    now,
  ).visits;
  assert.equal(selfMatchReport(other)[0].reason, "Расхождение: дата");
  assert.doesNotMatch(ratingText(3.5), /Высокий/);
});
test("v5 multi-choice baseline priorities preserve absence, conflicts and timing-only feedback", () => {
  assert.equal(
    directLessonScore(seed, {
      "5.1": [
        "обратная связь конкретная, развивающая",
        "обратная связь дается формально",
      ],
    }).items.find((i) => i.code === "5.1")?.value,
    4,
  );
  const na = directLessonScore(seed, {
    "3.8": [
      "домашнее задание не задано (в соответствии с типом урока)",
      "задание соответствует содержанию и целям урока",
    ],
  });
  assert.equal(na.items.find((i) => i.code === "3.8")?.status, "contradiction");
  assert.equal(na.max, 100);
});

test("class identity normalizes spaces and parallel letters without merging different groups", () => {
  assert.equal(reportClassKey("1 А"), reportClassKey("1А"));
  assert.equal(reportClassKey("6AH"), reportClassKey("6АН"));
  assert.equal(reportClassKey("4 Д"), reportClassKey("4D"));
  assert.notEqual(reportClassKey("5ABE"), reportClassKey("5 (Superior)"));
  assert.notEqual(reportClassKey("3D"), reportClassKey("3C"));
});

test("complete v5 baseline resolves all 20 source question IDs and gives 82 of 100", () => {
  const answersByCode: Record<string, string | string[]> = {
    "1.1": "готов",
    "2.1": "учителем",
    "2.2": "да",
    "2.3": "да",
    "3.1": "да",
    "3.2": "четкая",
    "3.3": "да",
    "3.5": "присутствуют",
    "3.6": "дифференцированность заданий предусмотрена",
    "3.8": "задание соответствует содержанию и целям урока",
    "4.1":
      "доступен и понятен обучающимся, соответствует их индивидуальным и возрастным особенностям",
    "4.2": "обладает глубокими знаниями по теме урока",
    "5.1": ["обратная связь конкретная, развивающая", "в конце урока"],
    "5.2": "присутствует",
    "5.3": [
      "фронтальный опрос",
      "решение задач, упражнений",
      "индивидуальный опрос",
    ],
    "6.2":
      "Вовлечены большинство обучающихся (не менее ¾ класса), но некоторые остаются пассивными",
    "7.1": "да",
    "8.2": "высокое, уместны",
    "9.1": "Общение строится в уважительном, доброжелательном и деловом тоне",
    "9.3":
      "комфортная атмосфера урока (позитивный настрой на работу у обучающихся)",
  };
  const expected = {
    "1.1": 3,
    "2.1": 3,
    "2.2": 5,
    "2.3": 5,
    "3.1": 5,
    "3.2": 3,
    "3.3": 3,
    "3.5": 1,
    "3.6": 6,
    "3.8": 2,
    "4.1": 5,
    "4.2": 10,
    "5.1": 6,
    "5.2": 1,
    "5.3": 3,
    "6.2": 6,
    "7.1": 5,
    "8.2": 3,
    "9.1": 3,
    "9.3": 4,
  };
  const questions = seed.sections.flatMap((s) => s.questions);
  const bySource = Object.fromEntries(
    Object.entries(answersByCode).map(([code, answer]) => [
      questions.find((q) => q.code === code)!.id,
      answer,
    ]),
  );
  const score = directLessonScore(seed, bySource);
  assert.equal(score.total, 82);
  assert.equal(score.max, 100);
  assert.deepEqual(score.missing, []);
  assert.deepEqual(
    Object.fromEntries(score.items.map((i) => [i.code, i.value])),
    expected,
  );
  for (const item of score.items) {
    assert.equal(item.status, "scored");
    assert.equal(item.version, "pulse-100-v4-2026-10-05");
    assert.ok(item.optionIds.length && item.ruleId);
  }
});

test("a lesson preserves original 10.1 answers from every observer", () => {
  const first = row(1, "2026-09-21"),
    second = row(2, "2026-09-21");
  second.answers["10.1"] = "ниже среднего";
  const report = buildLessonReport(
    [first, second],
    seed,
    directory,
    new Date("2026-10-04T12:00Z"),
  );
  const lesson = lessonObservations(report.visits)[0];
  assert.equal(lesson.ratingOriginal, "высокий; ниже среднего");
  assert.equal(lesson.ratingMapped, "Высокий; Низкий");
  assert.equal(lesson.rating, 3);
});

test("A127/A131: confirmed links survive different dates without changing scores or original dates", () => {
  const original = buildLessonReport(
    [row(1, "2026-09-14"), row(2, "2026-09-15", true)],
    seed,
    directory,
    now,
  );
  const before = JSON.stringify(original);
  const linked = withSelfAnalysisLinks(original, [
    {
      self_response_id: 2,
      lesson_response_id: 1,
      method: "manual",
      confirmed_at: "2026-10-06",
    },
  ]);
  assert.equal(pairedSelf(linked.visits[0], linked.visits)?.id, 2);
  assert.equal(selfMatchReport(linked.visits)[0].lesson?.id, 1);
  assert.equal(selfMatchReport(linked.visits)[0].reason, "Связь подтверждена");
  assert.equal(linked.visits[1].date, "2026-09-15");
  assert.equal(linked.visits.length, original.visits.length);
  assert.equal(JSON.stringify(original), before);
  assert.deepEqual(linked.visits[0].score, original.visits[0].score);
});

 test("confirmed Anthony Smith alias groups observations under the roster teacher", () => {
 const latin = row(425, "2026-10-01"); latin.general.teacher_id = "Anthony Smith";
 const cyrillic = row(429, "2026-10-01"); cyrillic.general.teacher_id = "teacher_144";
 const roster = {...directory, teachers: [...directory.teachers, {id: "teacher_144", name: "Энтони Смит", departmentId: directory.departments[0].id}]};
 const sources = [latin, cyrillic]; const before = JSON.stringify(sources);
 const report = buildLessonReport(sources, seed, roster, new Date("2026-10-06T12:00:00Z"));
 assert.equal(report.visits[0].teacher, "Энтони Смит");
 assert.equal(report.visits[0].teacherKey, report.visits[1].teacherKey);
 assert.equal(report.visits[0].department, report.visits[1].department);
 assert.equal(lessonObservations(report.visits).length, 1);
 assert.equal(JSON.stringify(sources), before);
 });

const coverageDirectory: LessonVisitDirectory = {
  departments: [
    { id: "d1", name: "Кафедра A" },
    { id: "d2", name: "Кафедра B" },
    { id: "dept_admin", name: "Администрация" },
  ],
  teachers: [
    { id: "t1", name: "Учитель Первый", departmentId: "d1" },
    { id: "t2", name: "Учитель Второй", departmentId: "d1" },
    { id: "t3", name: "Учитель Третий", departmentId: "d2" },
    { id: "t4", name: "Учитель Четвёртый", departmentId: "d2" },
    { id: "t5", name: "Учитель Пятый", departmentId: "d1" },
    { id: "t6", name: "Сотрудник Шестой", departmentId: "dept_admin" },
  ],
};
const staffUnits = {
  t1: ["Подразделение A"],
  t2: ["Подразделение A", "Подразделение B"],
  t3: [],
  t4: ["Подразделение A"],
  t5: ["Подразделение B"],
  t6: ["Подразделение A"],
};
function coverageReport() {
  const visit = (id: number, teacher: string, date: string, self = false) => {
    const source = row(id, date, self);
    source.general.teacher_id = teacher;
    return source;
  };
  return buildLessonReport(
    [
      visit(1, "t1", "2026-09-10"),
      visit(2, "t2", "2026-09-11", true),
      visit(3, "t3", "2026-10-02"),
      visit(4, "t5", "2026-09-20"),
      visit(5, "t5", "2026-09-21"),
      visit(6, "t6", "2026-09-12"),
    ],
    seed,
    coverageDirectory,
    new Date("2026-10-06T12:00:00Z"),
  );
}
const september = { from: "2026-09-01", to: "2026-09-30" };

test("coverage counts roster teachers with an observation in the period", () => {
  const report = coverageReport();
  const result = visitCoverage(report.teachers, coverageDirectory, {
    ...september,
    staffUnits,
  });
  assert.equal(result.total, 5);
  assert.equal(result.visited, 2);
  assert.deepEqual(
    result.notVisited.map((t) => [t.name, t.selfOnly]),
    [
      ["Учитель Второй", true],
      ["Учитель Третий", false],
      ["Учитель Четвёртый", false],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "ru")),
  );
  assert.equal(
    result.notVisited.some((t) => t.name === "Сотрудник Шестой"),
    false,
  );
});

test("coverage without a period counts every dated observation", () => {
  const report = coverageReport();
  const result = visitCoverage(report.teachers, coverageDirectory, { staffUnits });
  assert.equal(result.visited, 3);
  assert.equal(result.total, 5);
});

test("coverage filters by unit, undefined unit and department", () => {
  const report = coverageReport();
  const base = { ...september, staffUnits };
  const unitA = visitCoverage(report.teachers, coverageDirectory, {
    ...base,
    unit: "Подразделение A",
  });
  assert.deepEqual([unitA.visited, unitA.total], [1, 3]);
  assert.deepEqual(
    unitA.notVisited.map((t) => t.units),
    [["Подразделение A", "Подразделение B"], ["Подразделение A"]],
  );
  const none = visitCoverage(report.teachers, coverageDirectory, {
    ...base,
    unit: UNIT_FILTER_NOT_DEFINED,
  });
  assert.deepEqual([none.visited, none.total, none.notVisited.length], [0, 1, 1]);
  const department = visitCoverage(report.teachers, coverageDirectory, {
    ...base,
    department: "Кафедра B",
  });
  assert.deepEqual([department.visited, department.total], [0, 2]);
});

test("coverage lists units from the roster only", () => {
  assert.deepEqual(coverageUnits(coverageDirectory, staffUnits), [
    "Подразделение A",
    "Подразделение B",
  ]);
  assert.deepEqual(coverageUnits(coverageDirectory, undefined), []);
});

/* ---------- Сводка для директора (обезличенные данные) ---------- */

type Synthetic = {
  id: number;
  teacherKey: string;
  date: string;
  percent: number;
  pairKey?: string;
  full?: boolean;
  fractions?: Record<string, number>;
  answers?: Record<string, { answer: string; fraction: number }>;
  na?: string[];
};
/** Наблюдение с заданной долей набранного по каждому пункту; 20 пунктов дают в сумме 100. */
function synthetic(o: Synthetic): ReportVisit {
  const items = Object.entries(DIRECT_MAXIMA).map(([code, max]) => {
    const own = o.answers?.[code];
    const fraction = own?.fraction ?? o.fractions?.[code] ?? o.percent / 100;
    return {
      code,
      title: `Пункт ${code}`,
      max,
      value: o.na?.includes(code) ? null : max * fraction,
      na: Boolean(o.na?.includes(code)),
      reason: "",
      answer: own?.answer ?? "",
      sourceId: code,
      optionIds: [],
      ruleId: "",
      version: "test",
      status: "scored",
      method: "form",
    };
  });
  const max = items.filter((i) => !i.na).reduce((n, i) => n + i.max, 0);
  const subtotal = items.reduce((n, i) => n + (i.value ?? 0), 0);
  return {
    id: o.id,
    teacher: `Учитель ${o.teacherKey}`,
    teacherKey: o.teacherKey,
    department: "Кафедра A",
    date: o.date,
    subject: "",
    className: "",
    visitor: `Наблюдатель ${o.id}`,
    format: "Наблюдение",
    self: false,
    rating: null,
    ratingOriginal: "",
    ratingMapped: "",
    score: {
      items,
      subtotal,
      max,
      total: o.full === false ? null : subtotal,
      missing: [],
    },
    feedback: "",
    practice: "",
    pairKey: o.pairKey ?? `lesson-${o.id}`,
  } as unknown as ReportVisit;
}
const lessonsOf = (key: string, percents: number[], start = 1) =>
  percents.map((percent, i) =>
    synthetic({ id: start + i, teacherKey: key, date: "2026-09-15", percent }),
  );
const asTeacher = (key: string, rows: ReportVisit[], department = "Кафедра A") => ({
  key,
  name: `Учитель ${key}`,
  department,
  rows,
});

test("attention groups: A by average or by a lesson below 50, B otherwise, A+B is the support list", () => {
  const teachers = [
    asTeacher("t1", lessonsOf("t1", [80, 49.9], 10)), // урок ниже 50
    asTeacher("t2", lessonsOf("t2", [69.9], 20)), // средний ниже 70
    asTeacher("t3", lessonsOf("t3", [60, 90], 30)), // средний 75, урок ниже 70
    asTeacher("t4", lessonsOf("t4", [70, 95], 40)), // ровно 70 не ниже 70
    asTeacher("t5", lessonsOf("t5", [50, 100, 100], 50)), // ровно 50 не ниже 50
    asTeacher("t6", lessonsOf("t6", [60, 80], 60)), // средний ровно 70 не ниже 70
    asTeacher("t7", [synthetic({ id: 70, teacherKey: "t7", date: "2026-09-15", percent: 40, full: false })]),
    asTeacher("t8", []),
  ];
  const result = attentionTeachers(teachers);
  assert.deepEqual(
    result.map((t) => [t.key, t.group]),
    [
      ["t1", "A"],
      ["t2", "A"],
      ["t6", "B"],
      ["t3", "B"],
      ["t5", "B"],
    ],
  );
  const support = teachers
    .filter((t) =>
      lessonObservations(t.rows).some((v) => v.score.total != null && (v.score.total / v.score.max) * 100 < 70),
    )
    .map((t) => t.key)
    .sort();
  assert.deepEqual(result.map((t) => t.key).sort(), support);
  assert.equal(result.some((t) => ["t4", "t7", "t8"].includes(t.key)), false);
});

test("attention repeatability wording", () => {
  assert.equal(repeatText(1, 1), "единичный результат");
  assert.equal(repeatText(2, 1), "ниже порога 1 из 2 уроков");
  assert.equal(repeatText(21, 4), "ниже порога 4 из 21 урока");
  assert.equal(repeatText(12, 3), "ниже порога 3 из 12 уроков");
  assert.equal(lessonsGenitive(22), "22 уроков");
  assert.equal(lessonsGenitive(11), "11 уроков");
  const [one] = attentionTeachers([asTeacher("a", lessonsOf("a", [60], 1))]);
  assert.equal(one.repeat, "единичный результат");
  const [many] = attentionTeachers([asTeacher("b", lessonsOf("b", [60, 90, 65], 5))]);
  assert.equal(many.repeat, "ниже порога 2 из 3 уроков");
});

test("director periods: week, last completed month, school year and weekly series", () => {
  const week = { start: "2026-09-28", end: "2026-10-04", today: "2026-10-08" };
  assert.deepEqual(directorPeriodRange("week", week), { from: "2026-09-28", to: "2026-10-04" });
  assert.deepEqual(directorPeriodRange("month", week), { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(directorPeriodRange("year", week), { from: "2026-09-01", to: "2026-10-08" });
  assert.equal(directorPeriodRange("month", { ...week, today: "2026-09-20" }), null);
  assert.deepEqual(
    directorPeriodRange("month", { ...week, today: "2026-11-02" }),
    { from: "2026-10-01", to: "2026-10-31" },
  );
  assert.deepEqual(
    directorWeeks("week", { from: week.start, to: week.end }, week).map((w) => w.start),
    ["2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"],
  );
  const monthWeeks = directorWeeks("month", { from: "2026-09-01", to: "2026-09-30" }, week);
  // неделя, начавшаяся до 01.09, не показывается
  assert.deepEqual(monthWeeks.map((w) => w.start), ["2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28"]);
  const visits = [
    synthetic({ id: 1, teacherKey: "a", date: "2026-09-08", percent: 60 }),
    synthetic({ id: 2, teacherKey: "a", date: "2026-09-08", percent: 80 }),
    synthetic({ id: 3, teacherKey: "b", date: "2026-09-08", percent: 70 }),
    synthetic({ id: 4, teacherKey: "a", date: "2026-09-30", percent: 90 }),
    synthetic({ id: 5, teacherKey: "a", date: "2026-10-01", percent: 10 }),
  ];
  const series = weeklyAverages(visits, monthWeeks, { from: "2026-09-01", to: "2026-09-30" });
  assert.ok(Math.abs(series[0].value! - 70) < 1e-9); // учителя поровну: a=70, b=70
  assert.equal(series[1].value, null);
  assert.ok(Math.abs(series[3].value! - 90) < 1e-9); // 01.10 обрезано периодом
  assert.equal(weeklyArrows(series), "07.09: 70 → 14.09: нет данных → 21.09: нет данных → 28.09: 90");
  assert.equal(
    weeklyArrows([
      { start: "2026-09-07", value: 72 },
      { start: "2026-09-14", value: 69.9 },
    ]),
    "07.09: 72 → 14.09: 69,9",
  );
  // в интерфейсе по одной неделе на строку
  assert.deepEqual(weeklyLines(series), ["07.09: 70", "14.09: нет данных", "21.09: нет данных", "28.09: 90"]);
  assert.deepEqual(weeklyLines([]), []);
  // одной строкой: значения со стрелками, даты в подсказке
  assert.equal(weeklyScoreLine(series), "70 → — → — → 90");
  assert.equal(
    weeklyScoreLine([
      { start: "2026-09-07", value: 72 },
      { start: "2026-09-14", value: 75 },
      { start: "2026-09-21", value: 73 },
      { start: "2026-09-28", value: 75 },
    ]),
    "72 → 75 → 73 → 75",
  );
  assert.equal(weeklyScoreLine([]), "");
  // последние недели без данных не показываются, пропуски внутри ряда остаются
  const gaps = [
    { start: "2026-09-07", value: 72 },
    { start: "2026-09-14", value: null },
    { start: "2026-09-21", value: 75 },
    { start: "2026-09-28", value: null },
    { start: "2026-10-05", value: null },
  ];
  assert.equal(weeklyScoreLine(trimTrailingEmptyWeeks(gaps)), "72 → — → 75");
  assert.deepEqual(trimTrailingEmptyWeeks([{ start: "2026-09-07", value: null }]), []);
  assert.equal(weeklyHint(series), "Недели с понедельника\n07.09: 70\n14.09: нет данных\n21.09: нет данных\n28.09: 90");
  assert.equal(weeklyHint([]), "");
});

test("lessons with a low score on an item: only lessons where it is scored below maximum, weakest first", () => {
  const rows = [
    synthetic({ id: 1, teacherKey: "a", date: "2026-09-10", percent: 90, fractions: { "7.1": 1 } }),
    synthetic({ id: 2, teacherKey: "b", date: "2026-09-11", percent: 90, fractions: { "7.1": 0.6 } }),
    synthetic({ id: 3, teacherKey: "c", date: "2026-09-12", percent: 90, fractions: { "7.1": 0.3 } }),
    synthetic({ id: 4, teacherKey: "d", date: "2026-09-13", percent: 90, fractions: { "7.1": 0.6 } }),
    synthetic({ id: 5, teacherKey: "e", date: "2026-09-14", percent: 90, na: ["7.1"] }),
  ];
  const list = lessonsWithLowItem(lessonObservations(rows), "7.1");
  // полный балл и «не применимо» не входят; сначала самый низкий балл, при равенстве более свежая дата
  assert.deepEqual(list.map((v) => v.id), [3, 4, 2]);
  // столбец «Балл по пункту»: «значение из максимума», в порядке списка значения растут
  const item = (v: (typeof list)[number]) => v.score.items.find((i) => i.code === "7.1")!;
  const n = (x: number) => x.toLocaleString("ru", { maximumFractionDigits: 2 });
  assert.equal(itemScoreText(list[0], "7.1"), `${n(item(list[0]).value!)} из ${n(item(list[0]).max)}`);
  const shares = list.map((v) => item(v).value! / item(v).max);
  assert.deepEqual(shares, [...shares].sort((a, b) => a - b));
  assert.equal(itemScoreText(list[0], "9.9"), "—");
  assert.deepEqual(lessonsWithLowItem(lessonObservations(rows), "9.9"), []);
  assert.deepEqual(lessonsWithLowItem([], "7.1"), []);
});

test("chart axis uses round ticks", () => {
  assert.deepEqual(niceAxis(38), { top: 40, ticks: [0, 10, 20, 30, 40] });
  assert.deepEqual(niceAxis(3), { top: 3, ticks: [0, 1, 2, 3] });
  assert.deepEqual(niceAxis(7), { top: 8, ticks: [0, 2, 4, 6, 8] });
  assert.deepEqual(niceAxis(0), { top: 1, ticks: [0, 1] });
  assert.deepEqual(niceAxis(112), { top: 125, ticks: [0, 25, 50, 75, 100, 125] });
});

test("block percents: observations, then lessons, then teachers; n/a and preliminary lessons are skipped", () => {
  const rows = [
    // урок первого учителя: два наблюдения, блок 1 — 100% и 50% → 75%
    synthetic({ id: 1, teacherKey: "a", date: "2026-09-15", percent: 80, pairKey: "L1", fractions: { "1.1": 1 } }),
    synthetic({ id: 2, teacherKey: "a", date: "2026-09-15", percent: 80, pairKey: "L1", fractions: { "1.1": 0.5 } }),
    // второй урок первого учителя — 25%
    synthetic({ id: 3, teacherKey: "a", date: "2026-09-16", percent: 80, pairKey: "L2", fractions: { "1.1": 0.25 } }),
    // второй учитель — 100%
    synthetic({ id: 4, teacherKey: "b", date: "2026-09-16", percent: 80, fractions: { "1.1": 1 } }),
    // предварительный урок не учитывается
    synthetic({ id: 5, teacherKey: "b", date: "2026-09-17", percent: 0, full: false }),
  ];
  const blocks = blockPercents(rows);
  assert.equal(blocks.length, 9);
  // блок 1: пункты 1.1 (3 балла) и других нет; a: (75 + 25) / 2 = 50, b: 100 → (50 + 100) / 2
  assert.ok(Math.abs(blocks[0].percent! - 75) < 1e-9);
  assert.deepEqual(blocks.map((b) => b.understated), [false, false, false, false, true, false, false, false, false]);
  const withNa = blockPercents([
    synthetic({ id: 9, teacherKey: "c", date: "2026-09-15", percent: 50, na: ["3.8", "8.2"] }),
  ]);
  assert.ok(Math.abs(withNa[2].percent! - 50) < 1e-9); // «не применимо» не входит в максимум блока
  assert.equal(withNa[7].percent, null); // в блоке не осталось применимых пунктов
  assert.equal(blockPercents([]).every((b) => b.percent == null), true);
});

test("growth zones skip form-minimum items, take the three lowest and explain them from answers", () => {
  const options = { "3.6": 'фронтальные задания "одно для всех"', "6.2": "Вовлечена только часть класса (сильные ученики, лидеры), большая часть остаётся пассивной" };
  const make = (id: number, teacher: string, differentiated: boolean) =>
    synthetic({
      id,
      teacherKey: teacher,
      date: "2026-09-15",
      percent: 90,
      fractions: { "3.5": 0, "5.2": 0, "5.3": 0, "7.1": 0.3 },
      answers: {
        "3.6": differentiated
          ? { answer: "дифференцированность заданий предусмотрена", fraction: 1 }
          : { answer: options["3.6"], fraction: 0 },
        "6.2": { answer: options["6.2"], fraction: 1 / 3 },
      },
    });
  const rows = [make(1, "a", false), make(2, "b", false), make(3, "c", false), make(4, "d", true)];
  const zones = growthZones(rows);
  assert.equal(zones.length, 3);
  assert.deepEqual(zones.map((z) => z.code), ["3.6", "7.1", "6.2"]);
  assert.ok(zones.every((z) => !["3.5", "5.2", "5.3"].includes(z.code)));
  assert.equal(zones[0].note, "в 75% чек-листов выбрано: «задания одинаковые для всех»");
  assert.equal(zones[0].noteExtra, ""); // у пункта с выбором варианта второй строки нет даже при доле выше порога
  assert.equal(zones[1].note, "");
  assert.equal(zones[1].noteExtra, "");
  assert.equal(zones[2].note, "в 100% чек-листов выбрано: «вовлечена только часть класса»");
  assert.equal(zones[2].noteExtra, "");
  assert.ok(zones[0].percent <= zones[1].percent);
  assert.deepEqual(growthZones([]), []);
  const multi = growthZones([
    synthetic({
      id: 20, teacherKey: "m", date: "2026-09-15", percent: 90,
      answers: { "9.1": { answer: "Общение строится в уважительном, доброжелательном и деловом тоне", fraction: 0.5 } },
    }),
    synthetic({ id: 21, teacherKey: "n", date: "2026-09-15", percent: 90 }),
  ]).find((z) => z.code === "9.1");
  assert.equal(multi?.note, "в 50% чек-листов не отмечено: «учитель внимательно выслушивает ответы»");
  // доля 50% и выше: вторая строка про возможный пропуск отметки
  assert.equal(multi?.noteExtra, GROWTH_CLARIFY_TEXT);
  const rare = growthZones([
    synthetic({
      id: 30, teacherKey: "p", date: "2026-09-15", percent: 90,
      answers: { "9.1": { answer: "Общение строится в уважительном, доброжелательном и деловом тоне", fraction: 0.5 } },
    }),
    synthetic({ id: 31, teacherKey: "q", date: "2026-09-15", percent: 90 }),
    synthetic({ id: 32, teacherKey: "r", date: "2026-09-15", percent: 90 }),
  ]).find((z) => z.code === "9.1");
  // не отмечено в одном из трёх чек-листов (33%): строка есть, второй строки нет
  assert.equal(rare?.note, "в 33% чек-листов не отмечено: «учитель внимательно выслушивает ответы»");
  assert.equal(rare?.noteExtra, "");
  assert.equal(GROWTH_CLARIFY_PERCENT, 50);
});

test("department ranking goes from low to high average with A and B counts", () => {
  const teachers = [
    asTeacher("a", lessonsOf("a", [90], 1), "Кафедра A"),
    asTeacher("b", lessonsOf("b", [60, 62], 5), "Кафедра B"),
    asTeacher("c", lessonsOf("c", [75, 95], 9), "Кафедра B"),
    asTeacher("d", [], "Кафедра C"),
  ];
  const attention = attentionTeachers(teachers);
  const ranking = departmentRanking(teachers, attention);
  assert.deepEqual(ranking.map((r) => r.department), ["Кафедра B", "Кафедра A"]);
  assert.deepEqual(
    ranking.map((r) => [r.teachers, r.lessons, r.a, r.b]),
    [[2, 4, 1, 0], [1, 1, 0, 0]],
  );
  assert.ok(ranking[0].average! < ranking[1].average!);
});

test("new teachers: visited, averages, lessons below 70 and not visited come from the stored id list", () => {
  const dir: LessonVisitDirectory = {
    departments: [{ id: "d1", name: "Кафедра A" }, { id: "dept_admin", name: "Администрация" }],
    teachers: [
      { id: "n1", name: "Новый Первый", departmentId: "d1" },
      { id: "n2", name: "Новый Второй", departmentId: "d1" },
      { id: "n3", name: "Новый Третий", departmentId: "d1" },
      { id: "o1", name: "Опытный Первый", departmentId: "d1" },
      { id: "o2", name: "Опытный Второй", departmentId: "dept_admin" },
    ],
  };
  const people = dir.teachers.map((t) => ({
    key: reportPersonKey(t.name),
    name: t.name,
    department: "Кафедра A",
  }));
  const [n1, n2, n3, o1] = people;
  const rowsFor = (p: { key: string }, percents: number[], start: number) =>
    percents.map((percent, i) => synthetic({ id: start + i, teacherKey: p.key, date: "2026-09-15", percent }));
  const withRows = [
    { ...n1, rows: rowsFor(n1, [60, 90], 1) },
    { ...n2, rows: rowsFor(n2, [80], 5) },
    { ...n3, rows: [] as ReportVisit[] },
    { ...o1, rows: rowsFor(o1, [90], 9) },
  ];
  const teachers = withRows.map((t) => ({ ...t, visits: t.rows }));
  const rows = withRows.flatMap((t) => t.rows);
  const attention = attentionTeachers(withRows);
  const stats = newTeacherStats(teachers, dir, ["n1", "n2", "n3", "missing"], rows, attention, {
    from: "2026-09-01",
    to: "2026-09-30",
  });
  assert.equal(stats.configured, true);
  assert.deepEqual([stats.total, stats.visited, stats.notVisited.length], [3, 2, 1]);
  assert.equal(stats.notVisited[0].name, "Новый Третий");
  assert.ok(Math.abs(stats.averageNew! - 77.5) < 1e-9);
  assert.ok(Math.abs(stats.averageOthers! - 90) < 1e-9);
  assert.equal(stats.below70, 1);
  const empty = newTeacherStats(teachers, dir, undefined, rows, attention);
  assert.equal(empty.configured, false);
  assert.equal(empty.total, 0);
});

test("form-baseline items 3.5, 5.2, 5.3 stay out of growth zones and block highlighting", () => {
  // Один наблюдатель отметил «отсутствуют» (0, по форме), другой «присутствуют» (1, минимальный уровень).
  const make = (id: number, value: number, method: string) => {
    const visit = synthetic({ id, teacherKey: "a", date: "2026-09-15", percent: 100, pairKey: "L1" });
    for (const code of ["3.5", "5.2"]) {
      const item = visit.score.items.find((i) => i.code === code)!;
      item.value = value;
      item.method = method;
    }
    return visit;
  };
  const lesson = lessonObservations([make(1, 0, "form"), make(2, 1, "form_minimum")])[0];
  // причина жалобы: минимум отбрасывается, остаётся «0 из 3»
  assert.equal(signalItems(lesson.score.items).find((i) => i.code === "3.5")?.value, 0);
  // правило: пункты по отметке формы не входят ни в зоны роста, ни в подсветку
  assert.equal(attentionSignalItems(lesson.score.items).some((i) => ["3.5", "5.2", "5.3"].includes(i.code)), false);
  const block5 = lesson.score.items.filter((i) => i.code.startsWith("5."));
  assert.ok(Math.abs(blockAttentionPercent([block5])! - 100) < 1e-9); // 5.1 на максимуме
  assert.equal(blockAttentionPercent([block5.filter((i) => i.code !== "5.1")]), null);
  const criteria = [
    { code: "3.5", percent: 0, priority: 0 },
    { code: "5.2", percent: 0, priority: 0 },
    { code: "5.3", percent: 10, priority: 1 },
    { code: "7.1", percent: 40, priority: 1.2 },
    { code: "6.2", percent: 20, priority: 1.8 },
    { code: "4.1", percent: 80, priority: 3 },
    { code: "2.1", percent: null, priority: null },
  ];
  // без порога 50%, по возрастанию % от максимума, без пунктов по отметке формы и без неоценённых
  assert.deepEqual(growthCriteria(criteria).map((c) => c.code), ["6.2", "7.1", "4.1"]);
});

test("growth zones table keeps the weakest first, ties by code, and has every evaluated item", () => {
  const rows = [
    { code: "10.1", percent: 50 },
    { code: "9.1", percent: 50 },
    { code: "1.1", percent: 100 },
    { code: "3.5", percent: 0 },
    { code: "2.1", percent: null },
  ];
  assert.deepEqual(growthCriteria(rows).map((c) => c.code), ["9.1", "10.1", "1.1"]);
  assert.deepEqual(growthCriteria([]), []);
});

test("director summary screen opens only when the server allows it and the address asks for it", () => {
  assert.equal(isDirectorSummaryShown(true, "summary"), true);
  assert.equal(isDirectorSummaryShown(true, null), false);
  assert.equal(isDirectorSummaryShown(true, "other"), false);
  // без признака сервера адрес ?screen=summary игнорируется
  assert.equal(isDirectorSummaryShown(false, "summary"), false);
  assert.equal(isDirectorSummaryShown(undefined, "summary"), false);
  // закрытый экран по адресу ?screen=summary даёт надпись, а открытый экран и другие адреса нет
  assert.equal(isDirectorSummaryDenied(false, "summary"), true);
  assert.equal(isDirectorSummaryDenied(undefined, "summary"), true);
  assert.equal(isDirectorSummaryDenied(true, "summary"), false);
  assert.equal(isDirectorSummaryDenied(false, null), false);
  assert.equal(isDirectorSummaryDenied(false, "other"), false);
});

test("coverage over the real seed directory counts every listed teacher once", () => {
  const full = JSON.parse(
    readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8"),
  ) as { directory: LessonVisitDirectory };
  const { teachers } = full.directory;
  const counted = teachers.filter(
    (t) =>
      t.departmentId !== "dept_admin" &&
      t.departmentId !== "dept_academic" &&
      t.coverage !== false,
  );
  assert.equal(counted.length, 165);
  assert.equal(teachers.filter((t) => t.coverage === false).length, 3);
  assert.equal(new Set(teachers.map((t) => t.id)).size, teachers.length);
  const entry = (t: (typeof teachers)[number], visited: boolean) => ({
    key: reportPersonKey(t.name),
    name: t.name,
    department: "Кафедра",
    visits: visited
      ? [synthetic({ id: 1, teacherKey: reportPersonKey(t.name), date: "2026-09-15", percent: 80 })]
      : [],
  });
  assert.equal(new Set(counted.map((t) => reportPersonKey(t.name))).size, counted.length);
  const none = visitCoverage(counted.map((t) => entry(t, false)), full.directory, {});
  assert.equal(none.total, 165);
  assert.equal(none.visited, 0);
  assert.equal(none.notVisited.length, 165);
  const one = visitCoverage(
    counted.map((t, i) => entry(t, i === 0)),
    full.directory,
    {},
  );
  assert.equal(one.visited, 1);
  assert.equal(one.notVisited.length, 164);
});

// ---- Чек-лист 4.1 (с 09.11.2026): вымышленные учителя и ответы. ----
import { ensureChecklistFormV41 } from "./normalizeChecklist.ts";
import {
  RUBRIC_V41_VERSION,
  autoExceptionsV41,
  classGrade,
} from "./visitChecklistReport.ts";
import { LEVELS as LEVEL_NAMES, levelIndex as levelOf } from "./reportPresentation.ts";
import rubricV41Json from "./pulseV41Rubric.json" with { type: "json" };

const formV41 = ensureChecklistFormV41(structuredClone(seed));
const v41Q = (code: string) =>
  formV41.sections.flatMap((s) => s.questions).find((q) => q.code === code)!;
/** Максимальные отметки формы 4.1, ключи по id вопроса. */
const maxAnswersV41 = (
  over: Record<string, string | string[]> = {},
): LessonVisitResponseRow["answers"] => {
  const byCode: Record<string, string | string[]> = {
    "1.1": "готов",
    "2.1": "совместно с обучающимися",
    "2.2": "да",
    "2.3": "да",
    "3.1": "да",
    "3.2": "четкая",
    "3.3": "да",
    "3.5": "присутствуют",
    "3.6": "дифференциация не предполагается в соответствии с типом урока",
    "4.1":
      "доступен и понятен обучающимся, соответствует их индивидуальным и возрастным особенностям",
    "4.2": "обладает глубокими знаниями по теме урока",
    "5.1": ["обратная связь конкретная, развивающая"],
    "5.2": "присутствует",
    "5.3": ["фронтальный опрос", "ДРУГОЕ: устный зачёт"],
    "6.2":
      "100% обучающихся активно вовлечены в урок (через парную, групповую/командную формы работы, включённость в общее обсуждение)",
    "7.1": "да",
    "8.2": "высокое, уместны",
    "9.1":
      "общение уважительное, доброжелательное и деловое; учитель внимательно выслушивает ответы, не перебивает без необходимости, даёт время подумать и закончить высказывание",
    "9.3":
      "комфортная атмосфера урока (позитивный настрой на работу у обучающихся)",
    "10.1": "задание дано в достаточном объёме, дан инструктаж по выполнению",
    "11.1": "образцовое поведение",
    "12.1": "очень высокий",
    ...over,
  };
  return Object.fromEntries(
    Object.entries(byCode).map(([code, answer]) => [v41Q(code).id, answer]),
  );
};
const v41 = (
  over: Record<string, string | string[]> = {},
  context: Parameters<typeof directLessonScore>[2] = {},
) =>
  directLessonScore(formV41, maxAnswersV41(over), {
    date: "2026-11-09",
    subject: "Математика",
    className: "5А",
    ...context,
  });
const item = (score: ReturnType<typeof directLessonScore>, code: string) =>
  score.items.find((i) => i.code === code)!;

test("v4.1 form keeps question ids, moves 3.8/10.x to 10.1/12.x and hides old 10.3", () => {
  const old = seed.sections.flatMap((s) => s.questions);
  const id = (code: string) => old.find((q) => q.code === code)!.id;
  assert.equal(formV41.formVersion, "4.1");
  assert.equal(formV41.sections.length, 12);
  assert.equal(v41Q("10.1").id, id("3.8"));
  assert.equal(v41Q("12.1").id, id("10.1"));
  assert.equal(v41Q("12.2").id, id("10.2"));
  assert.deepEqual(formV41.legacyQuestions?.map((q) => q.legacyCode), ["10.3"]);
  assert.ok(!old.some((q) => q.id === v41Q("11.1").id));
  const type = formV41.generalFields.find((f) => f.id === "lesson_type")!;
  assert.equal(type.type, "select");
  assert.equal(type.required, true);
  assert.equal(type.options?.length, 4);
  assert.ok(formV41.generalFields.some((f) => f.id === "lesson_number"));
  assert.ok(formV41.generalFields.some((f) => f.id === "lesson_topic"));
  assert.ok(
    formV41.generalFields
      .find((f) => f.id === "visit_format")!
      .options!.includes("Самоанализ"),
  );
  assert.equal(ensureChecklistFormV41(formV41), formV41);
});

test("ТЗ 1: 09.11.2026, all maximum answers and 3.6 not intended: maximum 94, very high", () => {
  const score = v41();
  assert.equal(item(score, "3.6").na, true);
  assert.equal(score.max, 94);
  assert.deepEqual(score.missing, []);
  for (const i of score.items) {
    assert.equal(i.version, RUBRIC_V41_VERSION);
    if (i.na) continue;
    // 3.5, 5.2, 5.3 по форме дают минимальный уровень, как и раньше.
    if (["3.5", "5.2", "5.3"].includes(i.code)) assert.equal(i.method, "form_minimum");
    else assert.equal(i.value, i.max, i.code);
  }
  assert.equal(score.total, 94 - 2 - 2 - 6);
  const percent = (score.total! / score.max) * 100;
  assert.equal(LEVEL_NAMES[levelOf(percent)], "Очень высокий");
});

test("ТЗ 2–3: physical education and grades 1–2 exclude 3.6 automatically", () => {
  const answered = {
    "3.6": "дифференцированность заданий предусмотрена",
  };
  assert.equal(item(v41(answered), "3.6").value, 6);
  assert.equal(v41(answered).max, 100);
  const pe = v41(answered, { subject: "Физическая культура" });
  assert.equal(item(pe, "3.6").na, true);
  assert.equal(pe.max, 94);
  assert.equal(item(v41(answered, { className: "2Б" }), "3.6").na, true);
  assert.equal(item(v41(answered, { className: "1 А" }), "3.6").na, true);
  assert.equal(item(v41(answered, { className: "5А" }), "3.6").value, 6);
  assert.equal(item(v41(answered, { className: "12А" }), "3.6").value, 6);
  assert.equal(classGrade("Подготовка"), null);
  assert.equal(item(v41(answered, { className: "" }), "3.6").value, 6);
});

test("3.6 frontal tasks in v4.1: 3 of 6, level by share of the unchanged maximum", () => {
  const frontal = { "3.6": 'фронтальные задания "одно для всех"' };
  const differentiated = { "3.6": "дифференцированность заданий предусмотрена" };
  const i = item(v41(frontal), "3.6");
  assert.equal(i.value, 3);
  assert.equal(i.max, 6);
  assert.equal(i.na, false);
  assert.equal(i.ruleId, "3.6/answer/o2");
  assert.equal(LEVEL_NAMES[levelOf((i.value! / i.max) * 100)], "Средний");
  assert.equal(item(v41(differentiated), "3.6").value, 6);
  // «не предполагается по типу урока» и автоисключения по-прежнему не учитываются.
  assert.equal(item(v41(), "3.6").na, true);
  assert.equal(item(v41(frontal, { subject: "Физическая культура" }), "3.6").na, true);
  assert.equal(item(v41(frontal, { className: "2Б" }), "3.6").na, true);
  const allowed = (rubricV41Json.criteria.find((c) => c.code === "3.6") as { allowed_scores: number[] }).allowed_scores;
  assert.deepEqual(allowed, [0, 3, 6]);
});

test("v4.1 lesson with maximum answers and 3.6 frontal: 3 points below the differentiated one, out of 100", () => {
  const frontal = v41({ "3.6": 'фронтальные задания "одно для всех"' });
  const differentiated = v41({ "3.6": "дифференцированность заданий предусмотрена" });
  assert.equal(frontal.max, 100);
  assert.deepEqual(frontal.missing, []);
  // Все пункты на максимуме, кроме 3.6 (3 из 6) и 3.5, 5.2, 5.3, которые по форме дают минимальный уровень (−10).
  for (const x of frontal.items)
    if (x.code !== "3.6" && !["3.5", "5.2", "5.3"].includes(x.code)) assert.equal(x.value, x.max, x.code);
  assert.equal(frontal.total, 100 - 3 - 10);
  assert.equal(differentiated.total! - frontal.total!, 3);
});

test("ТЗ 4: 9.1 monologue gives 1, incorrect address gives 0", () => {
  const options = v41Q("9.1").options;
  assert.equal(item(v41({ "9.1": options[1] }), "9.1").value, 1);
  assert.equal(item(v41({ "9.1": options[2] }), "9.1").value, 0);
});

test("ТЗ 5: homework 10.1 maps to 3.8 in analytics", () => {
  const options = v41Q("10.1").options;
  assert.equal(item(v41({ "10.1": options[1] }), "3.8").value, 1);
  assert.equal(item(v41({ "10.1": options[3] }), "3.8").value, 0);
  const na = v41({ "10.1": options[4] });
  assert.equal(item(na, "3.8").na, true);
  assert.equal(na.max, 92);
  assert.ok(!na.items.some((i) => i.code === "10.1"));
});

test("ТЗ 6: 4.2 sufficient 6, needs improvement 0, not assessed excluded", () => {
  const options = v41Q("4.2").options;
  assert.equal(item(v41({ "4.2": options[1] }), "4.2").value, 6);
  assert.equal(item(v41({ "4.2": options[2] }), "4.2").value, 0);
  assert.equal(item(v41({ "4.2": options[3] }), "4.2").value, 0);
  const na = v41({ "4.2": options[4] });
  assert.equal(item(na, "4.2").na, true);
  assert.equal(na.max, 84);
});

test("ТЗ 7: 2.1 by the teacher gives 4", () => {
  assert.equal(item(v41({ "2.1": "учителем" }), "2.1").value, 4);
  assert.equal(item(v41({ "2.1": "обучающимися" }), "2.1").value, 5);
});

test("v4.1: 3.3 partly, 5.1 feedback combinations and other control form", () => {
  assert.equal(item(v41({ "3.3": "частично" }), "3.3").value, 2);
  const fb = (a: string[]) => item(v41({ "5.1": a }), "5.1").value;
  assert.equal(fb(["обратная связь конкретная, развивающая", "обратная связь дается формально"]), 4);
  assert.equal(fb(["обратная связь дается формально"]), 2);
  assert.equal(fb(["обратная связь конкретная, развивающая", "обратная связь не была организована"]), 0);
  assert.equal(item(v41({ "5.3": ["ДРУГОЕ: устный зачёт"] }), "5.3").value, 3);
});

test("v4.1 exceptions: leadership department and observer from another department", () => {
  const leadership = v41(
    { "3.6": "дифференцированность заданий предусмотрена" },
    { teacherDepartment: "Кафедра лидерства" },
  );
  assert.equal(item(leadership, "3.6").na, true);
  assert.equal(item(leadership, "3.8").na, true);
  assert.equal(leadership.max, 92);
  const other = v41({}, { teacherDepartment: "Кафедра математики", observerDepartment: "Кафедра словесности" });
  assert.equal(item(other, "4.2").na, true);
  const same = v41({}, { teacherDepartment: "Кафедра математики", observerDepartment: "Кафедра математики" });
  assert.equal(item(same, "4.2").value, 10);
  assert.equal(item(v41({}, { teacherDepartment: "Кафедра математики", observerDepartment: null }), "4.2").value, 10);
  assert.equal(item(v41({}, { teacherDepartment: "Кафедра математики", observerDepartment: "Администрация" }), "4.2").value, 10);
  assert.deepEqual([...autoExceptionsV41({}).keys()], []);
});

test("v4.1 report: observer department from the directory, practice falls back to conclusions", () => {
  const dir: LessonVisitDirectory = {
    departments: [
      { id: "m", name: "Кафедра математики" },
      { id: "s", name: "Кафедра словесности" },
    ],
    teachers: [
      { id: "t1", name: "Учитель Первый Тестович", departmentId: "m" },
      { id: "t2", name: "Наблюдатель Второй Тестович", departmentId: "s" },
    ],
  };
  const answers = maxAnswersV41({ "12.2": "Чёткая структура, есть зоны роста." });
  const visit = (date: string, visitor: string) => ({
    id: 1,
    created_at: date,
    general: { teacher_id: "t1", visit_date: date, subject: "Алгебра", class_name: "7А", visitor_name: visitor },
    answers,
  });
  const report = buildLessonReport(
    [visit("2026-11-10", "Наблюдатель Второй Тестович")],
    formV41,
    dir,
    new Date("2026-11-20T12:00:00Z"),
  );
  const v = report.visits[0];
  assert.equal(v.score.items.find((i) => i.code === "4.2")?.na, true);
  assert.equal(v.rating, 5);
  assert.equal(v.feedback, "Чёткая структура, есть зоны роста.");
  assert.equal(v.practice, "Чёткая структура, есть зоны роста.");
  const unknown = buildLessonReport(
    [visit("2026-11-10", "Неизвестный Наблюдатель")],
    formV41,
    dir,
    new Date("2026-11-20T12:00:00Z"),
  ).visits[0];
  assert.equal(unknown.score.items.find((i) => i.code === "4.2")?.value, 10);
  // Наблюдатель убран из списка учителей: его кафедра для старых чек-листов не теряется.
  const retiredDir: LessonVisitDirectory = {
    ...dir,
    teachers: [dir.teachers[0]],
    retiredTeachers: [dir.teachers[1]],
  };
  const retired = buildLessonReport(
    [visit("2026-11-10", "Наблюдатель Второй Тестович")],
    formV41,
    retiredDir,
    new Date("2026-11-20T12:00:00Z"),
  ).visits[0];
  assert.equal(retired.score.items.find((i) => i.code === "4.2")?.na, true);
  assert.deepEqual(retired.score, v.score);
});

test("ТЗ 8: a 05.11.2026 checklist scores the same before and after the v4.1 form update", () => {
  const old = seed.sections.flatMap((s) => s.questions);
  const byCode: Record<string, string | string[]> = {
    "1.1": "частично",
    "2.1": "учителем",
    "2.2": "да",
    "2.3": "нет",
    "3.1": "да",
    "3.2": "четкая",
    "3.3": "да",
    "3.5": "присутствуют",
    "3.6": "фронтальные задания \"одно для всех\"",
    "3.8": ["задание соответствует содержанию и целям урока", "домашнее задание избыточно"],
    "4.1":
      "доступен и понятен обучающимся, соответствует их индивидуальным и возрастным особенностям",
    "4.2": "достаточный уровень",
    "5.1": ["в конце урока", "обратная связь дается формально"],
    "5.2": "отсутствует",
    "5.3": ["тестирование"],
    "6.2":
      "Вовлечена только часть класса (сильные ученики, лидеры), большая часть остаётся пассивной",
    "7.1": "да",
    "8.2": "не использовались ввиду специфики урока",
    "9.1": [
      "Общение строится в уважительном, доброжелательном и деловом тоне",
      "\"монолог\" учителя большую часть урока",
    ],
    "9.3":
      "атмосфера на уроке не создана (обучающиеся \"занимаются своими делами\")",
    "10.1": "средний",
    "10.2": "Выводы наблюдателя.",
    "10.3": "Возьму приём с карточками.",
  };
  const answers = Object.fromEntries(
    Object.entries(byCode).map(([code, a]) => [old.find((q) => q.code === code)!.id, a]),
  );
  const response: LessonVisitResponseRow = {
    id: 7,
    created_at: "2026-11-05",
    general: { teacher_id: "a", visit_date: "2026-11-05", subject: "Физическая культура", class_name: "2Б" },
    answers,
  };
  const at = new Date("2026-11-20T12:00:00Z");
  const before = buildLessonReport([response], seed, directory, at).visits[0];
  const after = buildLessonReport([response], formV41, directory, at).visits[0];
  assert.equal(before.score.total, after.score.total);
  assert.equal(before.score.max, after.score.max);
  assert.equal(after.score.max, 97);
  assert.deepEqual(
    after.score.items.map((i) => [i.code, i.value, i.na, i.version]),
    before.score.items.map((i) => [i.code, i.value, i.na, i.version]),
  );
  assert.equal(after.score.items[0].version, "pulse-100-v4-2026-10-05");
  // До 09.11 «фронтальные задания» по-прежнему дают 0 из 6, итог не меняется.
  const frontal = after.score.items.find((i) => i.code === "3.6")!;
  assert.equal(frontal.value, 0);
  assert.equal(frontal.max, 6);
  assert.equal(after.score.total, 53);
  assert.equal(after.rating, before.rating);
  assert.equal(after.feedback, "Выводы наблюдателя.");
  assert.equal(after.practice, "Возьму приём с карточками.");
});

test("a late v4.1 form for an earlier lesson is scored by v4.1 rules", () => {
  const score = directLessonScore(formV41, maxAnswersV41(), { date: "2026-11-06" });
  assert.equal(score.items[0].version, RUBRIC_V41_VERSION);
  const old = directLessonScore(formV41, { [v41Q("1.1").id]: "готов" }, { date: "2026-11-06" });
  assert.equal(old.items[0].version, "pulse-100-v4-2026-10-05");
});
test("rows for removed and merged teachers keep the right name after directory cleanup", () => {
  // Так сервер отдаёт старые ответы: код убранного учителя заменён ФИО,
  // прежнее написание ФИО переведено на запись справочника.
  const retired = row(31, "2026-09-15");
  retired.general = {
    ...retired.general,
    teacher_id: "Сидорова Ольга Олеговна",
    teacher_name: "Сидорова Ольга Олеговна",
    legacy_teacher_id: "teacher_gone",
    department_id: "d",
  };
  const merged = row(32, "2026-09-16");
  merged.general = {
    ...merged.general,
    teacher_id: "b",
    teacher_name: "Петров Пётр Петрович",
    legacy_teacher_id: "Old Spelling",
  };
  const current = row(33, "2026-09-17");
  current.general = { ...current.general, teacher_id: "b" };
  const report = buildLessonReport([retired, merged, current], seed, directory, now);
  const byId = new Map(report.visits.map((v) => [v.id, v]));
  assert.equal(byId.get(31)?.teacher, "Сидорова Ольга Олеговна");
  assert.equal(byId.get(31)?.department, "Математика");
  assert.equal(byId.get(32)?.teacher, "Петров Пётр Петрович");
  const petrov = report.teachers.filter((t) => t.name === "Петров Пётр Петрович");
  assert.equal(petrov.length, 1);
  assert.equal(petrov[0].visits.length, 2);
  assert.ok(report.teachers.some((t) => t.name === "Сидорова Ольга Олеговна"));
});

test("teacherAliasKey matches the server key: sha256 of the normalized name", () => {
  assert.equal(teacherAliasKey("abc"), "ba7816bf8f01cfea");
  assert.equal(teacherAliasKey("  ABC "), "ba7816bf8f01cfea");
  assert.equal(teacherAliasKey(""), "");
});

test("summary coverage uses the form roster of 165, not a stale project snapshot", () => {
  const full = JSON.parse(
    readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8"),
  ) as { directory: LessonVisitDirectory };
  const seedDir = full.directory;
  const retired = seedDir.retiredTeachers || [];
  assert.ok(retired.length > 0);
  // Снимок проекта в базе: старый справочник с убранными учителями и лишними записями.
  const stale: LessonVisitDirectory = {
    departments: seedDir.departments,
    teachers: [
      ...seedDir.teachers,
      ...retired,
      ...Array.from({ length: 11 }, (_, i) => ({ id: `stale_${i}`, name: `Учитель Снимок${i} Тестович`, departmentId: "dept_2" })),
    ],
  };
  const dir = withSeedRoster(stale);
  assert.equal(dir.teachers.length, seedDir.teachers.length);
  const rows: LessonVisitResponseRow[] = retired.slice(0, 2).map((t, i) => ({
    id: 900 + i,
    created_at: "2026-10-01",
    general: { teacher_id: t.id, visit_date: "2026-10-01", subject: "Предмет", class_name: "5А", visit_format: "Наблюдение" },
    answers: { "10.1": "высокий" },
  }));
  const report = buildLessonReport(rows, seed, dir, new Date("2026-10-06T12:00:00Z"));
  const coverage = visitCoverage(report.teachers, dir, {});
  assert.equal(coverage.total, 165);
  assert.equal(coverage.visited, 0);
  assert.equal(coverage.notVisited.length, 165);
  const missing = new Set(coverage.notVisited.map((r) => r.name));
  for (const t of retired) assert.equal(missing.has(t.name), false);
  // Старые чек-листы на убранных учителей видны с их ФИО.
  assert.deepEqual(report.visits.map((v) => v.teacher).sort(), retired.slice(0, 2).map((t) => t.name).sort());
});


test("old checklists on merged records count as one teacher in coverage", () => {
  const dir: LessonVisitDirectory = {
    departments: [{ id: "d", name: "Математика" }],
    teachers: [
      { id: "a", name: "Учитель Первый Тестович", departmentId: "d" },
      { id: "b", name: "Учитель Второй Тестович", departmentId: "d" },
    ],
    retiredTeachers: [{ id: "gone", name: "Учитель Ушедший Тестович", departmentId: "d" }],
    teacherAliases: [{ key: teacherAliasKey("First Teacher"), teacherId: "a" }],
  };
  const make = (id: number, general: Record<string, string>): LessonVisitResponseRow => ({
    id,
    created_at: "2026-09-15",
    general: { visit_date: "2026-09-15", subject: "Математика", class_name: "5А", visit_format: "Наблюдение", ...general },
    answers: { "10.1": "высокий" },
  });
  const rows = [
    make(1, { teacher_id: "a" }),
    make(2, { teacher_id: "First  Teacher" }),
    make(3, { teacher_id: "", teacher_name: "first teacher" }),
    make(4, { teacher_id: "gone" }),
  ];
  const report = buildLessonReport(rows, seed, dir, now);
  const first = report.teachers.filter((t) => t.name === "Учитель Первый Тестович");
  assert.equal(first.length, 1);
  assert.equal(first[0].visits.length, 3);
  const coverage = visitCoverage(report.teachers, dir, {});
  assert.equal(coverage.total, 2);
  assert.equal(coverage.visited, 1);
  assert.deepEqual(coverage.notVisited.map((r) => r.name), ["Учитель Второй Тестович"]);
  assert.equal(report.visits.find((v) => v.id === 4)?.teacher, "Учитель Ушедший Тестович");
  // Повторная обработка (сервер уже применил) ничего не меняет.
  const once = applyTeacherAliases({ teacher_id: "gone" }, dir);
  assert.deepEqual(applyTeacherAliases(once, dir), once);
});

// ---- Правка отправленных чек-листов (ТЗ 26.11.2026): вымышленные учителя и ответы. ----
import {
  responseEditChanges,
  responseEditChecklist,
  responseEditImpact,
  responseEditInitial,
  responseEditVersions,
} from "./visitChecklistReport.ts";
import { schoolAverage as editSchoolAverage } from "./reportPresentation.ts";

const editNow = new Date("2026-11-26T12:00:00Z");
const editDir: LessonVisitDirectory = {
  departments: [{ id: "d", name: "Кафедра математики и информатики" }],
  teachers: [
    { id: "a", name: "Учитель Правкин Тестович", departmentId: "d" },
    { id: "o", name: "Наблюдатель Правкин Тестович", departmentId: "d" },
  ],
};
const editRow = (
  id: number,
  date: string,
  answers: LessonVisitResponseRow["answers"],
  over: Partial<LessonVisitResponseRow> = {},
): LessonVisitResponseRow => ({
  id,
  created_at: date,
  general: { teacher_id: "a", visit_date: date, subject: "Алгебра", class_name: "7А", visitor_name: "Наблюдатель Правкин Тестович" },
  answers,
  ...over,
});
/** Правка как в интерфейсе: форма правки, черновик, изменения, итог «было / стало». */
function editThrough(
  rows: LessonVisitResponseRow[],
  id: number,
  patch: (draft: Record<string, string | string[]>, form: LessonVisitChecklistConfig) => void,
  checklist: LessonVisitChecklistConfig = formV41,
) {
  const target = rows.find((r) => r.id === id)!;
  const form = responseEditChecklist(checklist, target);
  const init = responseEditInitial(form, target.answers);
  const draft = { ...init.answers };
  patch(draft, form);
  const changes = responseEditChanges(form, target.answers, draft, init.otherTexts);
  const next = { ...target.answers };
  for (const c of changes) next[c.id] = c.value;
  return { form, changes, impact: responseEditImpact(rows, id, next, checklist, editDir, editNow)!, next };
}

test("правка 1: «Общие выводы» меняются, итог тот же, пометка «изменено» в отчёте", () => {
  const rows = [editRow(1, "2026-11-20", maxAnswersV41({ "12.2": "Исходный вывод" }))];
  const { changes, impact, next } = editThrough(rows, 1, (d) => {
    d[v41Q("12.2").id] = "Исправленный вывод";
  });
  assert.deepEqual(changes.map((c) => [c.code, c.before, c.after]), [["12.2", "Исходный вывод", "Исправленный вывод"]]);
  assert.equal(impact.after!.visit.score.total, impact.before!.visit.score.total);
  const saved = { ...rows[0], answers: next, edit: { count: 1, edited_at: "2026-11-26T07:15:00.000Z" } };
  const visit = buildLessonReport([saved], formV41, editDir, editNow).visits[0];
  assert.equal(visit.feedback, "Исправленный вывод");
  assert.equal(visit.editedAt, "2026-11-26T07:15:00.000Z");
});

test("правка 2: 9.1 «уважительное, выслушивает» → «почти целиком монолог»: 6 → 1, пересчёт чек-листа, урока и учителя", () => {
  const rows = [
    editRow(1, "2026-11-20", maxAnswersV41()),
    editRow(2, "2026-11-20", maxAnswersV41(), { general: { teacher_id: "a", visit_date: "2026-11-20", subject: "Алгебра", class_name: "7А", visitor_name: "Другой Наблюдатель Тестович" } }),
    editRow(3, "2026-11-23", maxAnswersV41()),
  ];
  const monologue = v41Q("9.1").options.find((o) => o.includes("монолог"))!;
  const { changes, impact } = editThrough(rows, 1, (d) => {
    d[v41Q("9.1").id] = monologue;
  });
  assert.deepEqual(changes.map((c) => c.code), ["9.1"]);
  const before = impact.before!, after = impact.after!;
  const i91 = (v: ReportVisit) => v.score.items.find((i) => i.code === "9.1")!;
  assert.equal(i91(before.visit).value, 6);
  assert.equal(i91(after.visit).value, 1);
  assert.equal(after.visit.score.total, before.visit.score.total! - 5);
  // Урок: среднее двух наблюдателей, минус 2,5 балла.
  assert.equal(after.lesson!.score.total, before.lesson!.score.total! - 2.5);
  assert.ok(editSchoolAverage(after.teacherVisits)! < editSchoolAverage(before.teacherVisits)!);
  // Другие чек-листы не меняются.
  for (const id of [2, 3]) {
    const a = after.teacherVisits.find((v) => v.id === id)!.score.total;
    const b = before.teacherVisits.find((v) => v.id === id)!.score.total;
    assert.equal(a, b);
  }
});

test("правка 3: 3.6 «не предполагается по типу урока» уходит и из суммы, и из максимума", () => {
  const rows = [editRow(1, "2026-11-20", maxAnswersV41({ "3.6": "дифференцированность заданий предусмотрена" }))];
  const notIntended = v41Q("3.6").options.find((o) => o.includes("не предполагается"))!;
  const { impact } = editThrough(rows, 1, (d) => {
    d[v41Q("3.6").id] = notIntended;
  });
  const i36 = (v: ReportVisit) => v.score.items.find((i) => i.code === "3.6")!;
  assert.equal(i36(impact.before!.visit).value, 6);
  assert.equal(i36(impact.after!.visit).na, true);
  assert.equal(impact.after!.visit.score.max, impact.before!.visit.score.max - 6);
  assert.equal(impact.after!.visit.score.total, impact.before!.visit.score.total! - 6);
});

test("правка 4: старый чек-лист (до 09.11) считается по прежней разбалловке, другие старые не меняются", () => {
  const old91 = v41Q("9.1").id;
  // Без 11.1: этого пункта не было в форме до 4.1 (иначе чек-лист считается по 4.1).
  const { [v41Q("11.1").id]: _new, ...withoutNew } = maxAnswersV41();
  const oldAnswers = (over: Record<string, string | string[]> = {}) => ({
    ...withoutNew,
    [old91]: ["Общение строится в уважительном, доброжелательном и деловом тоне", "Учитель внимательно выслушивает ответы: не перебивает без необходимости, даёт время подумать и закончить высказывание"],
    ...over,
  });
  const rows = [editRow(1, "2026-10-20", oldAnswers()), editRow(2, "2026-10-21", oldAnswers())];
  const { form, impact } = editThrough(rows, 1, (d) => {
    d[old91] = ["Общение строится в уважительном, доброжелательном и деловом тоне", '"монолог" учителя большую часть урока'];
  });
  const q = form.sections.flatMap((s) => s.questions).find((x) => x.id === old91)!;
  assert.equal(form.rubricVersion, "pulse-100-v4-2026-10-05");
  assert.equal(q.type, "checkbox", "9.1 до 09.11 с несколькими вариантами");
  assert.ok(q.options.includes('"монолог" учителя большую часть урока'));
  assert.ok(!form.sections.flatMap((s) => s.questions).some((x) => x.id === v41Q("11.1").id), "11.1 у старого чек-листа не показывается");
  assert.ok(form.sections.flatMap((s) => s.questions).some((x) => x.code === "10.3"), "«Что я возьму с собой» у старого есть");
  const before = impact.before!, after = impact.after!;
  assert.equal(after.visit.score.items[0].version, "pulse-100-v4-2026-10-05");
  const old91Item = (v: ReportVisit) => v.score.items.find((i) => i.code === "9.1")!;
  assert.equal(old91Item(before.visit).ruleId.startsWith("9.1/"), true);
  assert.ok(old91Item(after.visit).value! < old91Item(before.visit).value!, "монолог снижает 9.1 по прежним правилам");
  assert.equal(after.visit.score.subtotal, before.visit.score.subtotal - (old91Item(before.visit).value! - old91Item(after.visit).value!));
  const other = (r: typeof before) => r.teacherVisits.find((v) => v.id === 2)!.score.subtotal;
  assert.equal(other(after), other(before));
});

test("правка: «Другое: текст» раскладывается для формы и собирается обратно, история восстанавливает версии", () => {
  const id53 = v41Q("5.3").id;
  const rows = [editRow(1, "2026-11-20", maxAnswersV41())];
  const form = responseEditChecklist(formV41, rows[0]);
  const init = responseEditInitial(form, rows[0].answers);
  const other = form.sections.flatMap((s) => s.questions).find((q) => q.id === id53)!.options.find((o) => /^другое/i.test(o))!;
  assert.ok((init.answers[id53] as string[]).includes(other));
  assert.equal(init.otherTexts[id53], "устный зачёт");
  assert.deepEqual(responseEditChanges(form, rows[0].answers, init.answers, init.otherTexts), [], "без правки изменений нет");
  const versions = responseEditVersions({
    ...rows[0],
    answers: { ...rows[0].answers, [v41Q("12.2").id]: "Новый" },
    original: { answers: rows[0].answers },
    edit_history: [{ at: "2026-11-26T07:00:00Z", reason: "Опечатка", changes: [{ id: v41Q("12.2").id, before: null, after: "Новый" }] }],
  });
  assert.equal(versions.length, 2);
  assert.equal(versions[0].answers[v41Q("12.2").id], undefined);
  assert.equal(versions[1].answers[v41Q("12.2").id], "Новый");
});

// ---- Онлайн-чек-лист и чек-лист тьютора (ТЗ 09.12.2026): вымышленные учителя и ответы. ----
import { normalizeSavedChecklist } from "./normalizeChecklist.ts";
import {
  RUBRIC_ONLINE_VERSION,
  ONLINE_HOMEWORK_SUBJECTS,
  tutorScore,
  tutorRecords,
  filterTutorRecords,
  tutorExcelRows,
} from "./visitChecklistReport.ts";
import { selectReportRows, lessonFormatText, onlineItemStats } from "./reportPresentation.ts";
import {
  checklistForFormatMode,
  generalForSubmit,
  isOnlineChecklistFormatQuery,
  preferredVisitFormatFromQuery,
  usesOnlineChecklist,
  visibleLessonVisitChecklist,
} from "./publicForm.ts";
import defaultSeedJson from "./defaultSeed.json" with { type: "json" };

const formAll = normalizeSavedChecklist(structuredClone(formV41))!;
const onlineQ = (code: string) =>
  formAll.onlineSections!.flatMap((s) => s.questions).find((q) => q.code === code)!;
type OnlineCriterion = {
  code: string;
  kind: string;
  options?: { id: string; label: string }[];
  answer_map?: Record<string, number | string>;
};
const onlineCriteria = rubricV41Json.online.criteria as unknown as OnlineCriterion[];
/** Онлайн-чек-лист: по каждому пункту вариант с наибольшим баллом, у пунктов без баллов первый вариант. */
const maxAnswersOnline = (
  over: Record<string, string | string[]> = {},
): LessonVisitResponseRow["answers"] => {
  const byCode: Record<string, string | string[]> = {};
  for (const q of formAll.onlineSections!.flatMap((s) => s.questions)) {
    if (q.type === "text") continue;
    const c = onlineCriteria.find((x) => x.code === q.code)!;
    let label = q.options[0];
    if (c.answer_map) {
      const best = Object.entries(c.answer_map)
        .filter(([, v]) => typeof v === "number")
        .sort((a, b) => (b[1] as number) - (a[1] as number))[0][0];
      label = c.options!.find((o) => o.id === best)!.label;
    }
    byCode[q.code] = q.type === "checkbox" ? [label] : label;
  }
  // 3.6: дифференциация предусмотрена (6 из 6), 4.2: глубокие знания.
  Object.assign(byCode, over);
  return Object.fromEntries(Object.entries(byCode).map(([code, a]) => [onlineQ(code).id, a]));
};
const online = (
  over: Record<string, string | string[]> = {},
  context: Parameters<typeof directLessonScore>[2] = {},
) =>
  directLessonScore(formAll, maxAnswersOnline(over), {
    date: "2026-12-10",
    subject: "Английский язык",
    className: "7А",
    ...context,
  });

test("онлайн-форма: 20 пунктов с баллами, сумма 100, формулировки из приложения, ответы под своими id", () => {
  const scored = onlineCriteria.filter((c) => c.kind === "scored");
  assert.equal(scored.length, 20);
  assert.equal(
    (rubricV41Json.online.criteria as unknown as { kind: string; max_score: number }[])
      .filter((c) => c.kind === "scored")
      .reduce((s, c) => s + c.max_score, 0),
    100,
  );
  assert.equal(rubricV41Json.online.rubric_version, "pulse-100-online-2026-12");
  assert.ok(onlineQ("1.2").text.startsWith("Техническое качество трансляции"));
  assert.deepEqual(onlineQ("5.2").options.length, 4);
  assert.equal(onlineQ("3.9").type, "checkbox");
  assert.equal(onlineQ("3.10").type, "radio");
  assert.ok(formAll.onlineSections!.flatMap((s) => s.questions).every((q) => q.id.startsWith("qo_")));
  // Форма 4.1 в проекте не меняется.
  assert.deepEqual(formAll.sections, formV41.sections);
});

test("тест 1: «очно» показывает форму 4.1, чек-лист от 05.12 считается как раньше", () => {
  const general = { visit_format: "очно" };
  const shown = visibleLessonVisitChecklist(formAll, general, directory);
  assert.deepEqual(shown.sections, formV41.sections);
  assert.ok(!shown.generalFields.some((f) => f.id === "lesson_record_link" || f.id === "lesson_module"));
  assert.equal(usesOnlineChecklist(formAll, { visit_format: "Самоанализ" }), false);
  const answers = maxAnswersV41({ "3.6": "дифференцированность заданий предусмотрена" });
  const context = { date: "2026-12-05", subject: "История", className: "8Б" };
  const before = directLessonScore(formV41, answers, context);
  const after = directLessonScore(formAll, answers, context);
  assert.deepEqual(after, before);
  assert.equal(after.items[0].version, RUBRIC_V41_VERSION);
  // 4.1 на истории учитывает 10.1, как раньше.
  assert.equal(item(after, "3.8").na, false);
  // Прежний онлайн-урок, заполненный по форме 4.1, остаётся на правилах 4.1.
  const oldOnline: LessonVisitResponseRow = {
    id: 40,
    created_at: "2026-12-01",
    general: { teacher_id: "a", visit_date: "2026-12-01", visit_format: "онлайн", subject: "История", class_name: "8Б" },
    answers,
  };
  const visit = buildLessonReport([oldOnline], formAll, directory, new Date("2026-12-09T12:00:00Z")).visits[0];
  assert.equal(visit.online, true);
  assert.equal(visit.score.items[0].version, RUBRIC_V41_VERSION);
});

test("тест 2: «онлайн», все ответы на максимум, английский язык: 100 из 100, очень высокий", () => {
  const score = online();
  assert.deepEqual(score.missing, []);
  assert.equal(score.max, 100);
  assert.equal(score.total, 100);
  for (const i of score.items) {
    assert.equal(i.version, RUBRIC_ONLINE_VERSION);
    assert.equal(i.method, "form");
  }
  assert.equal(LEVEL_NAMES[levelOf(score.total!)], "Очень высокий");
  // В аналитике 5.3.2 идёт строкой «5.3», домашнее задание 10.1 строкой «3.8», как в 4.1.
  assert.equal(item(score, "5.3").max, 9);
  assert.equal(item(score, "3.8").max, 2);
  assert.deepEqual(
    score.items.map((i) => i.code).sort(),
    v41().items.map((i) => i.code).sort(),
  );
});

test("тест 3: «онлайн», история: 10.1 не учитывается, итог от 98", () => {
  const score = online({}, { subject: "История" });
  assert.equal(item(score, "3.8").na, true);
  assert.match(item(score, "3.8").reason, /онлайн-урок/);
  assert.equal(score.max, 98);
  assert.equal(score.total, 98);
  // Ответ наблюдателя на 10.1 сохраняется.
  assert.equal(item(score, "3.8").answer, "задание дано в достаточном объёме, дан инструктаж по выполнению");
  // Список предметов правила 10.1.
  for (const subject of ONLINE_HOMEWORK_SUBJECTS) {
    assert.equal(item(online({}, { subject }), "3.8").na, false, subject);
  }
  for (const subject of ["Литература", "Информатика", "Французский язык", "Физика"]) {
    assert.equal(item(online({}, { subject }), "3.8").na, true, subject);
  }
});

test("тест 4: уровни 5.2, 5.3.2, 3.5 считаются по варианту", () => {
  const score = online({
    "5.2": "эмоциональная: «понравилось / не понравилось», настроение",
    "5.3.2": "формально или один раз, результаты не обсуждались",
    "3.5": "связь упомянута вскользь",
  });
  assert.equal(item(score, "5.2").value, 1);
  assert.equal(item(score, "5.3").value, 3);
  assert.equal(item(score, "3.5").value, 1);
  assert.equal(score.total, 100 - 2 - 6 - 2);
  // 5.1 как в 4.1: обе отметки 4, не организована 0.
  assert.equal(
    item(online({ "5.1": ["обратная связь конкретная, развивающая", "обратная связь дается формально"] }), "5.1").value,
    4,
  );
  assert.equal(item(online({ "5.1": ["обратная связь не была организована"] }), "5.1").value, 0);
});

test("тест 5: отметки 5.3.1 и пункты 3.8-3.10 на итог не влияют", () => {
  const base = online();
  const more = online({
    "5.3.1": ["фронтальный опрос", "тестирование (в т.ч. онлайн-тесты, квизы)", "другое: квиз в чате"],
    "3.8": "не используется",
    "3.9": ["специальные приёмы активизации не использовались"],
    "3.10": "не использовались",
    "1.2": "неудовлетворительное",
  });
  assert.equal(more.total, base.total);
  assert.equal(more.max, base.max);
});

test("исключения 4.1 действуют и в онлайн-чек-листе", () => {
  assert.equal(item(online({}, { subject: "Физическая культура" }), "3.6").na, true);
  assert.equal(item(online({}, { className: "2Б" }), "3.6").na, true);
  const leader = online({}, { teacherDepartment: "Кафедра лидерства", subject: "Математика" });
  assert.equal(item(leader, "3.6").na, true);
  assert.equal(item(leader, "3.8").na, true);
  const other = online({}, { teacherDepartment: "Кафедра словесности", observerDepartment: "Кафедра естественных наук" });
  assert.equal(item(other, "4.2").na, true);
});

const onlineResponse = (
  id: number,
  format: string,
  over: Record<string, string> = {},
): LessonVisitResponseRow => ({
  id,
  created_at: "2026-12-10",
  general: {
    teacher_id: "a",
    visit_date: "2026-12-08",
    visit_format: format,
    subject: "Английский язык",
    class_name: `7${id}`,
    visitor_name: "Петров Пётр Петрович",
    ...over,
  },
  answers: maxAnswersOnline(),
});

test("тест 6: «просмотр записи» сохраняется и виден в аналитике и выгрузке", () => {
  const general = {
    visit_format: "просмотр записи",
    lesson_record_link: "https://example.org/rec",
    lesson_module: "Модуль 2, неделя 3",
  };
  const shown = visibleLessonVisitChecklist(formAll, general, directory);
  assert.equal(shown.sections, formAll.onlineSections);
  assert.ok(shown.generalFields.some((f) => f.id === "lesson_record_link"));
  const sent = generalForSubmit(formAll, general);
  assert.equal(sent.visit_format, "просмотр записи");
  assert.equal(sent.checklist_form, "online");
  assert.equal(sent.lesson_record_link, "https://example.org/rec");
  // При «очно» онлайн-поля не отправляются.
  const offline = generalForSubmit(formAll, { ...general, visit_format: "очно" });
  assert.equal(offline.lesson_record_link, undefined);
  assert.equal(offline.checklist_form, undefined);
  const report = buildLessonReport(
    [onlineResponse(1, "просмотр записи"), onlineResponse(2, "онлайн (подключение к трансляции)")],
    formAll,
    directory,
    new Date("2026-12-20T12:00:00Z"),
  );
  const [rec, live] = report.visits;
  assert.equal(rec.online && rec.recording, true);
  assert.equal(live.online && !live.recording, true);
  assert.equal(lessonFormatText(rec), "онлайн, просмотр записи");
  assert.equal(lessonFormatText(live), "онлайн");
  assert.equal(rec.score.total, 100);
  assert.equal(rec.rating, live.rating);
  assert.ok(rec.rating != null, "общая оценка 11.1 читается как прежняя 10.1");
});

test("тест 7: фильтр «Очные / Онлайн / Все»: очные и онлайн вместе дают «Все»", () => {
  const offline = (id: number, cls: string): LessonVisitResponseRow => ({
    id,
    created_at: "2026-12-10",
    general: { teacher_id: "b", visit_date: "2026-12-08", visit_format: "очно", subject: "История", class_name: cls },
    answers: maxAnswersV41(),
  });
  const rows = [
    onlineResponse(1, "просмотр записи"),
    onlineResponse(2, "онлайн (подключение к трансляции)"),
    offline(3, "9А"),
    offline(4, "9Б"),
    offline(5, "9В"),
    { ...offline(6, "9В"), general: { ...offline(6, "9В").general, visit_format: "Самоанализ", teacher_id: "b" } },
  ];
  const report = buildLessonReport(rows, formAll, directory, new Date("2026-12-20T12:00:00Z"));
  const lessons = (format: string) =>
    lessonObservations(selectReportRows(report.visits, { format })).length;
  assert.equal(lessons(""), 5);
  assert.equal(lessons("online"), 2);
  assert.equal(lessons("offline"), 3);
  assert.equal(lessons("online") + lessons("offline"), lessons(""));
  // Онлайн-пункты 3.8-3.10 и 5.3.1 считаются только по онлайн-урокам.
  const stats = onlineItemStats(
    report.visits,
    new Map(rows.map((r) => [r.id, r.answers])),
    formAll.onlineSections,
  );
  assert.deepEqual(stats.map((s) => s.code), ["3.8", "3.9", "3.10", "5.3.1"]);
  assert.ok(stats.every((s) => s.answered === 2));
});

test("тест 9: варианта «самоанализ» в онлайн-чек-листе нет", () => {
  const texts = formAll.onlineSections!.flatMap((s) => s.questions).flatMap((q) => [q.text, ...q.options]);
  assert.ok(!texts.some((t) => /самоанализ/i.test(t)));
  assert.equal(usesOnlineChecklist(formAll, { visit_format: "Самоанализ" }), false);
  const tutor = (defaultSeedJson as unknown as { tutorChecklist: LessonVisitChecklistConfig }).tutorChecklist;
  const format = tutor.generalFields.find((f) => f.id === "visit_format")!;
  assert.deepEqual(format.options, ["онлайн (подключение к трансляции)", "просмотр записи"]);
});

const tutorForm = (defaultSeedJson as unknown as { tutorChecklist: LessonVisitChecklistConfig }).tutorChecklist;
const tutorAnswers = (over: Record<string, string> = {}) => {
  const qs = tutorForm.sections.flatMap((s) => s.questions);
  const byCode: Record<string, string> = {
    "1.1": "камеры включены у всех / большинства обучающихся",
    "1.2": "обучающиеся в кадре, сидят за рабочим местом, поза рабочая",
    "1.3": "внешний вид опрятный, соответствует учебной обстановке",
    "1.4": "достаточное освещение, изображение чёткое",
    "1.5": "Замечаний нет.",
    ...over,
  };
  return Object.fromEntries(Object.entries(byCode).map(([c, v]) => [qs.find((q) => q.code === c)!.id, v]));
};

test("тест 8: чек-лист тьютора: 12 из 12 = 100; 1.3 и 1.4 «оценить невозможно»: итог от 8", () => {
  assert.equal(tutorForm.kind, "tutor");
  assert.equal(normalizeSavedChecklist(tutorForm), tutorForm);
  const full = tutorScore(tutorForm, tutorAnswers());
  assert.equal(full.points, 12);
  assert.equal(full.max, 12);
  assert.equal(full.percent, 100);
  assert.equal(full.level, "Очень высокий");
  const partial = tutorScore(
    tutorForm,
    tutorAnswers({
      "1.3": "оценить невозможно (камеры выключены / низкое качество изображения)",
      "1.4": "оценить невозможно",
      "1.1": "камеры включены частично",
    }),
  );
  assert.equal(partial.max, 8);
  assert.equal(partial.points, 6);
  assert.equal(partial.percent, 75);
  assert.equal(partial.level, "Высокий");
  // Таблица и выгрузка: фильтр по дате и классу, баллы по пунктам, итог и замечания.
  const rows: LessonVisitResponseRow[] = [
    { id: 1, created_at: "", general: { visit_date: "2026-12-08", class_name: "7А", subject: "Английский язык", teacher_id: "a", tutor_name: "Тьютор Один", visit_format: "просмотр записи" }, answers: tutorAnswers() },
    { id: 2, created_at: "", general: { visit_date: "2026-12-09", class_name: "8Б", subject: "История", teacher_id: "b", tutor_name: "Тьютор Два", visit_format: "онлайн (подключение к трансляции)" }, answers: tutorAnswers({ "1.4": "оценить невозможно" }) },
  ];
  const records = tutorRecords(rows, tutorForm, directory);
  assert.equal(records[0].id, 2);
  assert.equal(records[1].teacher, "Иванова Анна Ивановна");
  assert.equal(records[1].recording, true);
  assert.equal(filterTutorRecords(records, { className: "7А" }).length, 1);
  assert.equal(filterTutorRecords(records, { from: "2026-12-09" }).length, 1);
  const sheet = tutorExcelRows(records);
  assert.deepEqual(sheet[0].slice(8, 12), ["1.1 балл", "1.2 балл", "1.3 балл", "1.4 балл"]);
  assert.deepEqual(sheet[1].slice(8, 15), [4, 4, 2, "н/п", 10, 10, 100]);
  // Итоги учителей считаются только по чек-листам посещения: ответы тьютора туда не попадают.
  const at = new Date("2026-12-20T12:00:00Z");
  const lesson = onlineResponse(5, "онлайн (подключение к трансляции)");
  const alone = buildLessonReport([lesson], formAll, directory, at);
  assert.equal(alone.teachers.find((t) => t.key === reportPersonKey("Иванова Анна Ивановна"))!.visits.length, 1);
  assert.equal(alone.visits[0].score.total, 100);
});

// ---- Вкладка «Онлайн-уроки» (ТЗ 12.12.2026): вымышленные учителя, тьюторы и ответы. ----
import {
  reportNavViews as navViews12,
  reportViewFor as viewFor12,
  linkTutorSheets,
  tutorLessonFor,
  onlineTeacherRows,
  onlineCriteriaBlocks,
  tutorCameraSummary,
  tutorShortAnswer,
  filterTutorSheets,
  onlineSectionFor,
  schoolAverage as schoolAverage12,
} from "./reportPresentation.ts";
import { ONLINE_DESCRIPTIVE_CODES } from "./visitChecklistReport.ts";

const at12 = new Date("2026-12-20T12:00:00Z");
const offline12 = (id: number, teacher = "b"): LessonVisitResponseRow => ({
  id,
  created_at: "2026-12-10",
  general: { teacher_id: teacher, visit_date: "2026-12-08", visit_format: "очно", subject: "История", class_name: "9А", visitor_name: "Петров Пётр Петрович" },
  answers: maxAnswersV41(),
});
const tutorRow12 = (id: number, general: Record<string, string>, over: Record<string, string> = {}): LessonVisitResponseRow => ({
  id,
  created_at: "",
  general: { visit_date: "2026-12-08", class_name: "71", subject: "Английский язык", teacher_id: "a", tutor_name: "Тьютор Один", visit_format: "онлайн (подключение к трансляции)", ...general },
  answers: tutorAnswers(over),
});

test("онлайн 1: вкладка «Онлайн-уроки» после «Критерии урока» видна и без доступа к «Динамике»; reportView=online открывается", () => {
  for (const dyn of [true, false]) {
    const ids = navViews12(dyn).map(([id]) => id);
    assert.equal(ids[ids.indexOf("criteria") + 1], "online");
    assert.equal(navViews12(dyn).find(([id]) => id === "online")![1], "Онлайн-уроки");
    assert.equal(viewFor12("online", dyn), "online");
  }
  assert.equal(onlineSectionFor("tutor"), "tutor");
  assert.equal(onlineSectionFor("что-то"), "lessons");
});

test("онлайн 2: в разделах только онлайн-уроки, очные не попадают", () => {
  const rows = [onlineResponse(1, "онлайн (подключение к трансляции)"), onlineResponse(2, "просмотр записи"), offline12(3), offline12(4, "a")];
  const report = buildLessonReport(rows, formAll, directory, at12);
  const online = selectReportRows(report.visits, { format: "online" });
  const lessons = lessonObservations(online);
  assert.deepEqual(lessons.map((l) => l.id).sort(), [1, 2]);
  const teachers = onlineTeacherRows(online, report.teachers);
  assert.deepEqual(teachers.map((t) => t.name), ["Иванова Анна Ивановна"]);
  assert.equal(teachers[0].lessons, 2);
  assert.equal(teachers[0].average, 100);
  assert.equal(teachers[0].lowest!.label, "Очень высокий");
  // Очный урок того же учителя не входит ни в число уроков, ни в средний итог.
  assert.equal(schoolAverage12(online.filter((v) => v.teacherKey === teachers[0].key)), 100);
  const blocks = onlineCriteriaBlocks(lessons, formAll.onlineSections);
  assert.ok(blocks.every((b) => b.items.every((i) => i.count <= 2)));
});

test("онлайн 3: на «Критериях урока» нет блока онлайн-пунктов, он на вкладке «Онлайн-уроки»", () => {
  const src = readFileSync(new URL("../../components/VisitChecklistReportDashboard.tsx", import.meta.url), "utf8");
  const criteriaBranch = src.slice(src.indexOf(') : view === "criteria" ? ('), src.indexOf(') : view === "priorities" ? ('));
  assert.ok(criteriaBranch.length > 0 && !criteriaBranch.includes("renderOnlineItems"));
  assert.ok(src.includes("renderOnlineItems(onlineDescriptive"));
  // Неоцениваемые пункты: ресурсы 3.8-3.10, 5.3.1 и другие, без общей оценки 11.x.
  for (const code of ["3.8", "3.9", "3.10", "5.3.1"]) assert.ok(ONLINE_DESCRIPTIVE_CODES.includes(code));
  assert.ok(!ONLINE_DESCRIPTIVE_CODES.some((c) => c.startsWith("11.")));
});

test("онлайн 4: максимум баллов онлайн-урока из онлайн-формы", () => {
  const report = buildLessonReport(
    [onlineResponse(1, "онлайн (подключение к трансляции)"), onlineResponse(2, "онлайн (подключение к трансляции)", { subject: "История" })],
    formAll,
    directory,
    at12,
  );
  const [english, history] = report.visits;
  assert.equal(english.score.max, 100);
  assert.equal(english.score.items[0].version, RUBRIC_ONLINE_VERSION);
  // История: 10.1 онлайн-формы не учитывается, максимум 98.
  assert.equal(history.score.max, 98);
  const blocks = onlineCriteriaBlocks(lessonObservations(report.visits), formAll.onlineSections);
  const item = (code: string) => blocks.flatMap((b) => b.items).find((i) => i.code === code)!;
  const rubricMax = (code: string) => onlineCriteria.find((c) => c.code === code) as unknown as { max_score: number };
  for (const code of ["4.2", "5.3.2", "6.2", "10.1"]) assert.equal(item(code).max, rubricMax(code).max_score);
  assert.equal(blocks[0].title, "Организационный блок");
});

test("онлайн 5: тьюторский лист связывается с уроком по учителю, дате и классу; лист без пары без ссылки и без ошибки", () => {
  const report = buildLessonReport(
    [onlineResponse(1, "онлайн (подключение к трансляции)"), offline12(3, "a")],
    formAll,
    directory,
    at12,
  );
  const sheets = tutorRecords(
    [
      tutorRow12(10, {}),
      tutorRow12(11, { class_name: "8Б" }),
      tutorRow12(12, { visit_date: "2026-12-09" }),
      tutorRow12(13, { teacher_id: "b" }),
      tutorRow12(14, { teacher_id: "", class_name: "" }),
    ],
    tutorForm,
    directory,
  );
  const links = linkTutorSheets(sheets, report.visits);
  assert.equal(links.lessonOf.get(10)!.id, 1);
  for (const id of [11, 12, 13, 14]) assert.equal(links.lessonOf.has(id), false);
  assert.deepEqual(links.sheetsFor(report.visits.find((v) => v.id === 1)!).map((s) => s.id), [10]);
  // Очный урок с тем же учителем, датой и классом листом тьютора не связывается.
  const offlineSheet = tutorRecords([tutorRow12(15, { class_name: "9А", subject: "История" })], tutorForm, directory)[0];
  assert.equal(tutorLessonFor(offlineSheet, lessonObservations(report.visits)), null);
  // Два онлайн-урока одного класса в день: лист берёт урок того же предмета.
  const two = buildLessonReport(
    [onlineResponse(1, "онлайн (подключение к трансляции)"), onlineResponse(2, "онлайн (подключение к трансляции)", { class_name: "71", subject: "Алгебра" })],
    formAll,
    directory,
    at12,
  );
  assert.equal(tutorLessonFor(sheets[sheets.findIndex((s) => s.id === 10)], lessonObservations(two.visits))!.id, 1);
});

test("онлайн 6: 10.1 (домашнее задание) учитывается только для русского, математики и английского", () => {
  const report = buildLessonReport(
    [
      onlineResponse(1, "онлайн (подключение к трансляции)"),
      onlineResponse(2, "онлайн (подключение к трансляции)", { subject: "История" }),
      onlineResponse(3, "онлайн (подключение к трансляции)", { subject: "Русский язык" }),
      onlineResponse(4, "онлайн (подключение к трансляции)", { subject: "Математика" }),
      onlineResponse(5, "онлайн (подключение к трансляции)", { subject: "Биология" }),
    ],
    formAll,
    directory,
    at12,
  );
  const item = onlineCriteriaBlocks(lessonObservations(report.visits), formAll.onlineSections)
    .flatMap((b) => b.items)
    .find((i) => i.code === "10.1")!;
  assert.equal(item.count, 3);
  assert.equal(item.value, 2);
  assert.ok(["Русский язык", "Математика", "Английский язык"].every((s) => ONLINE_HOMEWORK_SUBJECTS.includes(s)));
});

test("онлайн 7: сводка листов по камерам, короткие ответы, фильтры вкладки", () => {
  const sheets = tutorRecords(
    [
      tutorRow12(10, {}),
      tutorRow12(11, { tutor_name: "Тьютор Два" }, { "1.1": "камеры включены частично" }),
      tutorRow12(12, { visit_date: "2026-12-01" }, { "1.1": "камеры выключены у всех" }),
      tutorRow12(13, {}, { "1.1": "камеры выключены у большинства" }),
    ],
    tutorForm,
    directory,
  );
  const options = tutorForm.sections[0].questions.find((q) => q.code === "1.1")!.options;
  assert.deepEqual(tutorCameraSummary(sheets, options), { total: 4, on: 1, partly: 1, off: 2 });
  assert.equal(tutorShortAnswer("1.1", "камеры включены частично", options), "частично");
  assert.equal(tutorShortAnswer("1.1", "свой ответ", options), "свой ответ");
  const departmentOf = () => "Математика";
  assert.equal(filterTutorSheets(sheets, { from: "2026-12-05", to: "2026-12-31", departmentOf }).length, 3);
  assert.equal(filterTutorSheets(sheets, { search: "тьютор два", departmentOf }).length, 1);
  assert.equal(filterTutorSheets(sheets, { department: "Химия", departmentOf }).length, 0);
});

test("онлайн 8: остальные вкладки считают как раньше (выборка «Все», онлайн-пункты общей выгрузки)", () => {
  const rows = [onlineResponse(1, "онлайн (подключение к трансляции)"), offline12(3), offline12(4, "a")];
  const report = buildLessonReport(rows, formAll, directory, at12);
  assert.equal(lessonObservations(selectReportRows(report.visits, {})).length, 3);
  const stats = onlineItemStats(report.visits, new Map(rows.map((r) => [r.id, r.answers])), formAll.onlineSections);
  assert.deepEqual(stats.map((s) => s.code), ["3.8", "3.9", "3.10", "5.3.1"]);
});

test("пункты меню «Чек-лист очного урока» и «Чек-лист онлайн-урока»: варианты формата, самоанализ, старые ссылки", () => {
  const formatOptions = (c: typeof formAll) => c.generalFields.find((f) => f.id === "visit_format")!.options;
  assert.deepEqual(formatOptions(formAll), ["очно", "онлайн (подключение к трансляции)", "просмотр записи", "Самоанализ"]);
  // Очная форма: онлайн-вариантов нет, самоанализ остаётся, вопросы 4.1 те же.
  const onsite = checklistForFormatMode(formAll, false);
  assert.deepEqual(formatOptions(onsite), ["очно", "Самоанализ"]);
  assert.deepEqual(onsite.sections, formV41.sections);
  assert.equal(preferredVisitFormatFromQuery("Самоанализ", formatOptions(onsite)), "Самоанализ");
  // Онлайн-форма: только онлайн-варианты, по адресу ?format=online сразу выбрана трансляция и онлайн-вопросы.
  assert.equal(isOnlineChecklistFormatQuery("online"), true);
  assert.equal(isOnlineChecklistFormatQuery("онлайн"), true);
  assert.equal(isOnlineChecklistFormatQuery("просмотр записи"), true);
  assert.equal(isOnlineChecklistFormatQuery(null), false);
  assert.equal(isOnlineChecklistFormatQuery("Самоанализ"), false);
  const onlineForm = checklistForFormatMode(formAll, true);
  assert.deepEqual(formatOptions(onlineForm), ["онлайн (подключение к трансляции)", "просмотр записи"]);
  const preset = preferredVisitFormatFromQuery("online", formatOptions(onlineForm))!;
  assert.equal(preset, "онлайн (подключение к трансляции)");
  const shown = visibleLessonVisitChecklist(onlineForm, { visit_format: preset }, directory);
  assert.deepEqual(shown.sections, formAll.onlineSections);
  // Отправка как раньше: онлайн-лист с пометкой online, подсчёт и аналитика не меняются.
  assert.equal(generalForSubmit(onlineForm, { visit_format: preset }).checklist_form, "online");
  assert.equal(generalForSubmit(onsite, { visit_format: "очно" }).checklist_form, undefined);
  // Сохранённая форма в проекте не меняется.
  assert.deepEqual(formatOptions(formAll), ["очно", "онлайн (подключение к трансляции)", "просмотр записи", "Самоанализ"]);
});

// ---- Онлайн-уроки только во вкладке «Онлайн-уроки» (ТЗ 13.12.2026). ----
import { reportFormatFor, teacherResultGroups as resultGroups13 } from "./reportPresentation.ts";

test("онлайн-уроки считаются только во вкладке «Онлайн-уроки»: на «Сводке» и в «Результатах учителей» их нет", () => {
  const rows = [onlineResponse(1, "онлайн (подключение к трансляции)"), onlineResponse(2, "просмотр записи"), offline12(3), offline12(4, "a")];
  const report = buildLessonReport(rows, formAll, directory, at12);
  const idsFor = (view: string, teacher: string | null = null) =>
    lessonObservations(selectReportRows(report.visits, { teacher, format: reportFormatFor({ view, teacher }) }))
      .map((l) => l.id)
      .sort();
  for (const view of ["summary", "teachers", "departments", "observers", "support", "criteria", "lessons"]) {
    assert.deepEqual(idsFor(view), [3, 4], view);
  }
  assert.deepEqual(idsFor("online"), [1, 2]);
  // «Результаты учителей»: у учителя с онлайн- и очным уроком в итог идёт только очный.
  const summaryRows = selectReportRows(report.visits, { format: reportFormatFor({ view: "teachers" }) });
  const teachers = report.teachers.map((t) => ({ ...t, rows: summaryRows.filter((v) => v.teacherKey === t.key) }));
  const shown = resultGroups13(teachers).flatMap((g) => g.rows) as unknown as { key: string }[];
  const a = report.teachers.find((t) => t.visits.some((v) => v.id === 1))!;
  assert.ok(shown.some((r) => r.key === a.key));
  assert.ok(teachers.find((t) => t.key === a.key)!.rows.every((v) => !v.online));
  // Карточка учителя вне вкладки «Онлайн-уроки» тоже по очным, карточка урока открывает любой урок.
  assert.deepEqual(idsFor("teachers", a.key), [4]);
  assert.equal(reportFormatFor({ view: "online", lessonId: "1" }), "");
  assert.equal(reportFormatFor({ view: "summary", lessonId: "1" }), "");
  // Фильтра «Формат» на вкладках больше нет.
  const src = readFileSync(new URL("../../components/VisitChecklistReportDashboard.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("reportFormat:"));
  assert.ok(!/>\s*Формат\{" "\}/.test(src));
  assert.ok(src.includes("format: reportFormatFor({ view, teacher, lessonId })"));
});

import { offlineCoverageTeachers, visitCoverage as visitCoverage13 } from "./reportPresentation.ts";

test("«Посещено учителей» только по очным; учитель с одними онлайн-уроками в «без посещений» с пометкой «был онлайн-урок»", () => {
  const rows = [onlineResponse(1, "онлайн (подключение к трансляции)"), onlineResponse(2, "просмотр записи"), offline12(3)];
  const report = buildLessonReport(rows, formAll, directory, at12);
  const onlineOnly = report.teachers.find((t) => t.visits.some((v) => v.id === 1))!;
  const offline = report.teachers.find((t) => t.visits.some((v) => v.id === 3))!;
  const all = visitCoverage13(report.teachers, directory);
  const offlineOnly = visitCoverage13(offlineCoverageTeachers(report.teachers), directory);
  assert.equal(offlineOnly.visited, all.visited - 1);
  assert.equal(offlineOnly.total, all.total);
  assert.ok(offlineOnly.notVisited.some((t) => t.key === onlineOnly.key));
  assert.ok(!offlineOnly.notVisited.some((t) => t.key === offline.key));
  const src = readFileSync(new URL("../../components/VisitChecklistReportDashboard.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("visitCoverage(offlineCoverageTeachers(report.teachers)"));
  assert.ok(src.includes(">был онлайн-урок</small>"));
  assert.ok(src.includes("const resultGroups = teacherResultGroups(teachers);"));
});

test("онлайн-лист без поля «№ урока», в очном оно остаётся", () => {
  const online = visibleLessonVisitChecklist(formAll, { visit_format: "онлайн (подключение к трансляции)" }, directory);
  assert.ok(!online.generalFields.some((f) => f.id === "lesson_number"));
  const record = visibleLessonVisitChecklist(formAll, { visit_format: "просмотр записи" }, directory);
  assert.ok(!record.generalFields.some((f) => f.id === "lesson_number"));
  const onsite = visibleLessonVisitChecklist(formAll, { visit_format: "очно" }, directory);
  assert.ok(onsite.generalFields.some((f) => f.id === "lesson_number"));
  assert.equal(generalForSubmit(formAll, { visit_format: "просмотр записи", lesson_number: "3" }).lesson_number, undefined);
  assert.equal(generalForSubmit(formAll, { visit_format: "очно", lesson_number: "3" }).lesson_number, "3");
});

/* ───── Excel «Отчёт кафедры за период» (ТЗ 21.12.2026), условные данные ───── */
import {
  departmentExportPeriod,
  departmentExportPresets,
  departmentPeriodWorkbook,
  departmentWorkbookFileName,
  attentionTeachers as attention21,
  schoolAverage as average21,
  selectReportRows as select21,
  visitCoverage as coverage21,
  offlineCoverageTeachers as offline21,
  reportFormatFor as format21,
  type XlsxCell,
} from "./reportPresentation.ts";
import { readWorkbookSheets, styledXlsxBuffer } from "../excelWorkbook.ts";
import ExcelJS from "exceljs";

const dir21: LessonVisitDirectory = {
  departments: [
    { id: "d", name: "Кафедра математики" },
    { id: "e", name: "Кафедра истории" },
    { id: "dept_admin", name: "Администрация" },
  ],
  teachers: [
    { id: "a", name: "Учитель Первый Тестович", departmentId: "d" },
    { id: "b", name: "Учитель Второй Тестович", departmentId: "d" },
    { id: "c", name: "Учитель Онлайн Тестович", departmentId: "d" },
    { id: "f", name: "Учитель Историк Тестович", departmentId: "e" },
    { id: "z", name: "Сотрудник Администрации Тестович", departmentId: "dept_admin" },
  ],
  retiredTeachers: [{ id: "r", name: "Учитель Выбывший Тестович", departmentId: "d" }],
};
const visit21 = (
  id: number,
  teacher: string,
  date: string,
  visitor: string,
  extra: Record<string, string> = {},
  over: Record<string, string> = {},
): LessonVisitResponseRow => ({
  id,
  created_at: date,
  general: { teacher_id: teacher, visit_date: date, visit_format: "очно", subject: "Алгебра", class_name: "8А", visitor_name: visitor, ...extra },
  answers: maxAnswersV41(over),
});
const rows21: LessonVisitResponseRow[] = [
  visit21(1, "a", "2026-12-08", "Наблюдатель Один Тестович"),
  visit21(2, "a", "2026-12-08", "Наблюдатель Два Тестович", {}, { "12.1": "средний" }),
  visit21(3, "a", "2026-12-08", "Учитель Первый Тестович", { visit_format: "Самоанализ" }),
  visit21(4, "b", "2026-11-20", "Наблюдатель Один Тестович", { class_name: "9Б" }),
  visit21(5, "b", "2026-09-10", "Наблюдатель Один Тестович"),
  { ...onlineResponse(6, "онлайн (подключение к трансляции)"), general: { ...onlineResponse(6, "x").general, teacher_id: "c", visit_format: "онлайн (подключение к трансляции)" } },
  visit21(7, "f", "2026-12-01", "Наблюдатель Один Тестович"),
  visit21(8, "r", "2026-12-02", "Наблюдатель Один Тестович", { teacher_id: "", teacher_name: "Учитель Выбывший Тестович" }),
];
const report21 = buildLessonReport(rows21, formAll, dir21, at12);
const book21 = (from = "2026-11-09", to = "2027-01-10") =>
  departmentPeriodWorkbook({
    report: report21,
    directory: dir21,
    department: "Кафедра математики",
    from,
    to,
    observerVisits: [
      { teacherId: "b", date: "2026-12-01" },
      { teacherId: "b", date: "2026-12-02" },
      { teacherId: "a", date: "2026-10-01" },
    ],
    exportedAt: new Date("2026-12-21T12:30:00"),
  });
const sheet21 = (name: string, book = book21()) => book.sheets.find((s) => s.name === name)!.rows;
const value21 = (rows: XlsxCell[][], label: string) => rows.find((r) => r[0] === label)?.[1];

test("Excel кафедры 1: цифры «Сводки» совпадают с расчётом «Сводки» аналитики для той же кафедры и периода", () => {
  const department = "Кафедра математики",
    from = "2026-11-09",
    to = "2027-01-10";
  // Как VisitChecklistReportDashboard: вкладка «Сводка», фильтр кафедры, свой период.
  const scoped = select21(report21.visits, { department, group: "all", format: format21({ view: "summary" }) });
  const rows = scoped.filter((v) => v.date >= from && v.date <= to);
  const teachers = report21.teachers
    .filter((t) => t.department === department)
    .map((t) => ({ ...t, rows: rows.filter((v) => v.teacherKey === t.key) }));
  const coverage = coverage21(offline21(report21.teachers), dir21, { from, to, department });
  const { summary } = book21();
  assert.equal(summary.visited, coverage.visited);
  assert.equal(summary.total, coverage.total);
  assert.equal(summary.lessons, lessonObservations(rows).length);
  assert.equal(summary.observations, rows.filter((v) => !v.self).length);
  assert.equal(summary.average, average21(rows));
  assert.equal(summary.support, attention21(teachers).length);
  // Условные данные: 2 из 3 (администрация и выбывший не в охвате), 2 урока, 3 наблюдения.
  assert.deepEqual([summary.visited, summary.total, summary.lessons, summary.observations], [2, 3, 2, 3]);
  const s = sheet21("Сводка");
  assert.equal(value21(s, "Посещено учителей (очно)"), "2 из 3");
  assert.equal(value21(s, "Уроков"), 2);
  assert.equal(value21(s, "Наблюдений"), 3);
  // Наблюдатель «средний» при очень высоком итоге: урок с расхождением, учитель в группе «Наблюдатель оценил ниже баллов».
  assert.equal(value21(s, "Уроков с расхождением «наблюдатель ниже баллов»"), 1);
  assert.equal(value21(s, "Учителей в группе «Нужна методическая поддержка»"), 1);
  assert.equal(summary.supportByGroup.C, 1);
  // Уровень урока = меньший из уровня по баллам и оценок наблюдателей: урок учителя А «Средний».
  assert.equal(value21(s, "Уроков с уровнем «Средний»"), 1);
  assert.equal(value21(s, "Уроков с уровнем «Очень высокий»"), 1);
  assert.equal(value21(s, "Дата и время выгрузки"), "21.12.2026 12:30");
  // Названия групп как на сайте, причина словами (Ира, 21.12.2026).
  const support = sheet21("Нужна методическая поддержка")[1];
  assert.equal(support[1], "Наблюдатель оценил ниже баллов");
  assert.match(String(support[2]), /^08\.12: по баллам «[а-я ]+», наблюдатель Наблюдатель Д\.Т\. оценил «средний»$/);
  assert.equal(sheet21("Итоги учителей").find((r) => r[0] === "Учитель Первый Тестович")![8], support[2]);
  assert.ok(!/по баллам;|ниже порога|единичный результат|А:|Б:/.test(JSON.stringify(book21().sheets)));
});

test("Excel кафедры 3: учитель только с онлайн-уроком в «Не посещены» с пометкой; самоанализ и выбывшие не считаются", () => {
  const notVisited = sheet21("Не посещены");
  assert.deepEqual(notVisited[0], ["ФИО учителя", "Пометка"]);
  assert.deepEqual(notVisited.slice(1), [["Учитель Онлайн Тестович", "был онлайн-урок (08.12.2026)"]]);
  const all = book21().sheets.flatMap((s) => s.rows.flat()).map(String).join(" ");
  assert.ok(!all.includes("Выбывший"));
  assert.ok(!all.includes("Администрации"));
  // Онлайн-урок не попадает в «Уроки» (он будет на листе 8), самоанализ не наблюдение.
  const lessons = sheet21("Уроки");
  assert.ok(lessons.slice(1).every((r) => r[1] !== "Учитель Онлайн Тестович"));
  const teachers = sheet21("Итоги учителей");
  assert.deepEqual(teachers.slice(1).map((r) => [r[0], r[1], r[2]]), [["Учитель Второй Тестович", "", 1], ["Учитель Первый Тестович", "", 1]]);
});

test("Excel кафедры 4: два наблюдателя на одном уроке дают одну строку в «Уроках»", () => {
  const lessons = sheet21("Уроки");
  assert.equal(lessons.length, 3);
  const a = lessons.find((r) => r[1] === "Учитель Первый Тестович")!;
  assert.equal(a[0], "08.12.2026");
  assert.equal(a[4], "Наблюдатель Один Тестович, Наблюдатель Два Тестович");
  assert.match(String(a[5]), /^\d+(,\d)? из \d+$/);
  assert.equal(typeof (a[6] as { percent: number }).percent, "number");
  assert.equal(a[10], "Средний");
  assert.match(String(a[11]), /^у наблюдателя Наблюдатель Д\.Т\.: по его баллам [а-я ]+, его оценка средний$/);
  assert.equal(a[12], "не отправлен");
});

test("Excel кафедры 5: период по дате урока; быстрые кнопки модулей дают правильные даты; имя файла", () => {
  const first = book21("2026-09-01", "2026-11-08");
  assert.equal(first.summary.lessons, 1);
  assert.equal(sheet21("Уроки", first)[1][0], "10.09.2026");
  assert.equal(book21("2026-12-09", "2026-12-31").summary.lessons, 0);
  const presets = departmentExportPresets(new Date("2026-12-21T10:00:00"));
  assert.deepEqual(presets, [
    { label: "2-й модуль", from: "2026-11-09", to: "2027-01-10" },
    { label: "1-й модуль", from: "2026-09-01", to: "2026-11-08" },
    { label: "С начала года", from: "2026-09-01", to: "2026-12-21" },
    { label: "Текущий месяц", from: "2026-12-01", to: "2026-12-21" },
  ]);
  assert.deepEqual(departmentExportPeriod("", "", new Date("2026-12-21T10:00:00")), { from: "2026-09-01", to: "2026-12-21" });
  assert.equal(
    departmentWorkbookFileName("Кафедра математики и информатики", "2026-11-09", "2027-01-10"),
    "Кафедра_математики_и_информатики_09.11.2026-10.01.2027.xlsx",
  );
});

test("Excel кафедры: оформление книги (жирная шапка, закреплённая строка, автофильтр, проценты 0.0, без формул)", async () => {
  const buffer = await styledXlsxBuffer(book21().sheets);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), [
    "Сводка",
    "Не посещены",
    "Итоги учителей",
    "Уроки",
    "Нужна методическая поддержка",
    "Сильные и слабые пункты",
    "Посещения коллег",
    "Онлайн-уроки",
  ]);
  const ws = wb.getWorksheet("Уроки")!;
  assert.equal(ws.getRow(1).font?.bold, true);
  assert.equal(ws.views[0].state, "frozen");
  assert.ok(ws.autoFilter);
  assert.equal(ws.getRow(2).getCell(7).numFmt, "0.0");
  let formulas = 0;
  wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => { if (c.formula) formulas += 1; })));
  assert.equal(formulas, 0);
  const back = await readWorkbookSheets(buffer);
  assert.equal(back[0].matrix[3][1], "2 из 3");
});

test("Excel кафедры, листы 6-8: пункты от слабых к сильным (ниже 50 % выделены), посещения коллег за период, онлайн-уроки", async () => {
  const book = book21();
  const items = book.sheets.find((s) => s.name === "Сильные и слабые пункты")!;
  const percents = items.rows.slice(1).map((r) => (r[1] as { percent: number }).percent);
  assert.ok(percents.length > 5);
  assert.deepEqual(percents, [...percents].sort((a, b) => a - b));
  assert.deepEqual(items.highlight, percents.map((p, i) => (p < 50 ? i + 1 : -1)).filter((i) => i > 0));
  const colleagues = sheet21("Посещения коллег", book);
  assert.deepEqual(colleagues.slice(1), [
    ["Учитель Второй Тестович", 2],
    ["Учитель Онлайн Тестович", 0],
    ["Учитель Первый Тестович", 0],
  ]);
  const online = sheet21("Онлайн-уроки", book);
  assert.equal(online.length, 2);
  assert.equal(online[1][1], "Учитель Онлайн Тестович");
  assert.deepEqual(online[0], sheet21("Уроки", book)[0]);
  // Выделение ниже 50 % попадает в файл заливкой.
  const weak = book21();
  weak.sheets[5].highlight = [1];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await styledXlsxBuffer(weak.sheets));
  const fill = wb.getWorksheet("Сильные и слабые пункты")!.getRow(2).getCell(1).fill as { fgColor?: { argb?: string } };
  assert.equal(fill.fgColor?.argb, "FFF8D7DA");
});

test("Excel кафедры: «Статус» в «Итогах учителей» объясняет, почему строк больше, чем «Посещено»", () => {
  const extra = [
    ...rows21.filter((r) => r.id !== 8),
    visit21(31, "", "2026-12-03", "Наблюдатель Один Тестович", { teacher_name: "Учитель Выбывший Тестович", department_id: "d" }),
    visit21(32, "", "2026-12-04", "Наблюдатель Один Тестович", { teacher_name: "Учитель Неизвестный Тестович", department_id: "d" }),
  ];
  const dir = { ...dir21, teachers: [...dir21.teachers, { id: "q", name: "Сотрудник Учебной Части Тестович", departmentId: "dept_academic" }],
    departments: [...dir21.departments, { id: "dept_academic", name: "Учебная часть" }] };
  extra.push(visit21(33, "q", "2026-12-05", "Наблюдатель Один Тестович", { department_id: "d" }));
  const report = buildLessonReport(extra, formAll, dir, at12);
  const rows = (name: string) =>
    departmentPeriodWorkbook({ report, directory: dir, department: name, from: "2026-11-09", to: "2027-01-10" })
      .sheets.find((s) => s.name === "Итоги учителей")!.rows.slice(1).map((r) => [r[0], r[1]]);
  const math = rows("Кафедра математики");
  assert.deepEqual(math.find((r) => r[0] === "Учитель Выбывший Тестович"), ["Учитель Выбывший Тестович", "выбыл"]);
  assert.deepEqual(math.find((r) => r[0] === "Учитель Неизвестный Тестович"), ["Учитель Неизвестный Тестович", "нет в справочнике"]);
  assert.deepEqual(math.find((r) => r[0] === "Учитель Первый Тестович"), ["Учитель Первый Тестович", ""]);
  assert.deepEqual(rows("Учебная часть"), [["Сотрудник Учебной Части Тестович", "не в охвате (учебная часть)"]]);
});

import { teacherAliasKey as aliasKey21 } from "./visitChecklistReport.ts";
import { unmatchedTeacherVisits } from "./reportPresentation.ts";

test("справочник 21.12: склейка латинского написания, «не сотрудники» вне итогов, лист «Нет в справочнике»", () => {
  const dir: LessonVisitDirectory = {
    ...dir21,
    teacherAliases: [{ key: aliasKey21("Teacher Latin Spelling"), teacherId: "c" }],
    nonStaff: [{ key: aliasKey21("Практикант Условный Тестович") }],
  };
  const rows = [
    ...rows21.filter((r) => r.id !== 8),
    visit21(41, "", "2026-12-14", "Наблюдатель Один Тестович", { teacher_name: "Teacher Latin Spelling" }),
    visit21(42, "", "2026-12-15", "Наблюдатель Один Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d" }),
    visit21(43, "", "2026-12-16", "Наблюдатель Один Тестович", { teacher_name: "Незнакомый Учитель Тестович", department_id: "d" }),
  ];
  const report = buildLessonReport(rows, formAll, dir, at12);
  // Не сотрудник исчезает из всех итогов: нет ни уроков, ни строки учителя.
  assert.ok(!report.visits.some((v) => v.id === 42));
  assert.ok(!report.teachers.some((t) => t.name.startsWith("Практикант")));
  const book = departmentPeriodWorkbook({ report, directory: dir, department: "Кафедра математики", from: "2026-11-09", to: "2027-01-10" });
  const sheet = (name: string) => book.sheets.find((s) => s.name === name)!.rows;
  // Латинское написание склеено с записью: очный урок засчитан, одна строка, в «Не посещены» нет.
  assert.equal(book.summary.visited, 3);
  assert.equal(book.summary.total, 3);
  assert.deepEqual(sheet("Не посещены").slice(1), []);
  assert.equal(sheet("Итоги учителей").filter((r) => r[0] === "Учитель Онлайн Тестович").length, 1);
  assert.ok(!JSON.stringify(book.sheets).includes("Практикант"));
  // «Нет в справочнике»: только незнакомое написание, как записано.
  assert.deepEqual(unmatchedTeacherVisits(report.visits).map((v) => [v.date, v.teacherWritten, v.visitor]), [
    ["2026-12-16", "Незнакомый Учитель Тестович", "Наблюдатель Один Тестович"],
  ]);
});

test("справочник 21.12 в seed: охват 165, у трёх записей Международного департамента есть склейки, список не сотрудников хранится хешами", () => {
  const full = JSON.parse(readFileSync(new URL("./defaultSeed.json", import.meta.url), "utf8")) as { directory: LessonVisitDirectory };
  const d = full.directory;
  for (const id of ["teacher_146", "teacher_147", "teacher_168"]) {
    assert.equal(d.teachers.find((t) => t.id === id)?.departmentId, "dept_9");
    assert.ok((d.teacherAliases || []).filter((a) => a.teacherId === id).length >= 2);
  }
  assert.ok((d.nonStaff || []).length >= 5);
  assert.ok((d.nonStaff || []).every((n) => /^[0-9a-f]{16}$/.test(n.key) && Object.keys(n).length === 1));
  const backend = JSON.parse(readFileSync(new URL("../../../../backend/functions/data/visit-checklist-default-seed.json", import.meta.url), "utf8"));
  assert.deepEqual(backend.directory, d);
});

/* ───── 23.12.2026: уровень урока везде одинаково, Excel кафедры без пунктов по отметке формы ───── */
import {
  visitLessonLevelIndex as lessonLevel23,
  lessonLevelIndex as pdfLevel23,
  lessonPdfData as pdfData23,
  LEVELS as LEVELS23,
} from "./reportPresentation.ts";
import { lessonObservations as lessons23 } from "./visitChecklistReport.ts";

test("уровень урока: баллы «очень высокий», наблюдатель «высокий» везде дают «высокий»", () => {
  const rows = [visit21(51, "b", "2026-12-10", "Наблюдатель Один Тестович", {}, { "12.1": "высокий" })];
  const report = buildLessonReport(rows, formAll, dir21, at12);
  const [lesson] = lessons23(report.visits);
  assert.equal(LEVELS23[lessonLevel23(lesson)], "Высокий");
  assert.equal(lessonLevel23(lesson), pdfLevel23(pdfData23(lesson)));
  const book = departmentPeriodWorkbook({ report, directory: dir21, department: "Кафедра математики", from: "2026-12-01", to: "2026-12-31" });
  const [head, row] = book.sheets.find((s) => s.name === "Уроки")!.rows;
  assert.equal(row[head.indexOf("Уровень по баллам")], "Очень высокий");
  assert.equal(row[head.indexOf("Уровень урока")], "Высокий");
  // Экран «Сводки» (диаграмма «Уроков по уровням», фильтр уровня) и Excel аналитики «Уровень урока» берут ту же функцию.
  const dash = readFileSync(new URL("../../components/VisitChecklistReportDashboard.tsx", import.meta.url), "utf8");
  assert.match(dash, /"Уровень урока": LEVELS\[visitLessonLevelIndex\(v\)\]/);
  assert.match(dash, /v\.score\.total != null && visitLessonLevelIndex\(v\) === i/);
  assert.match(dash, /LEVELS\[visitLessonLevelIndex\(v\)\] === level/);
});

test("Excel кафедры, «Сильные и слабые пункты»: без 3.5, 5.2, 5.3 (отметка формы), как «Зоны роста»", () => {
  const rows = [
    visit21(61, "a", "2026-12-10", "Наблюдатель Один Тестович", {}, { "3.5": "отсутствуют", "5.2": "отсутствует" }),
    visit21(62, "b", "2026-12-11", "Наблюдатель Один Тестович", {}, { "3.5": "отсутствуют", "5.2": "отсутствует" }),
  ];
  const report = buildLessonReport(rows, formAll, dir21, at12);
  const book = departmentPeriodWorkbook({ report, directory: dir21, department: "Кафедра математики", from: "2026-12-01", to: "2026-12-31" });
  const sheet = book.sheets.find((s) => s.name === "Сильные и слабые пункты")!.rows.slice(1);
  assert.ok(sheet.length > 0);
  for (const code of ["3.5", "5.2", "5.3"]) assert.ok(!sheet.some((r) => String(r[0]).startsWith(`${code} `)), code);
});

import {
  nonStaffPeople,
  nonStaffSheetRows,
  nonStaffScoreText,
  effectiveLevelIndex as effectiveLevel25,
  visitLessonLevelIndex as visitLessonLevel25,
  dynamicsLessons as dynamicsLessons25,
  attentionTeachers as attentionTeachers25,
} from "./reportPresentation.ts";

test("не сотрудники 25.12: урок есть только в списке «Не сотрудники» и листе Excel, ни в каких итогах", () => {
  const dir: LessonVisitDirectory = { ...dir21, nonStaff: [{ key: aliasKey21("Стажёр Условный Тестович") }] };
  const rows: LessonVisitResponseRow[] = [
    ...rows21.filter((r) => r.id !== 8),
    // Пометку ставит сервер (только троим); хеш справочника тоже срабатывает.
    { ...visit21(51, "", "2026-12-15", "Наблюдатель Один Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d" }, { "12.1": "высокий" }), non_staff: true },
    // Тот же урок 15.12, второй наблюдатель оценил ниже: уровень урока «Средний», хотя по баллам «Очень высокий».
    { ...visit21(52, "", "2026-12-15", "Наблюдатель Два Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d" }, { "12.1": "средний" }), non_staff: true },
    visit21(53, "", "2026-12-17", "Наблюдатель Один Тестович", { teacher_name: "Стажёр Условный Тестович", department_id: "d" }, { "1.1": "", "11.1": "недопустимое поведение" }),
    { ...visit21(54, "", "2026-12-15", "Практикант Условный Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d", visit_format: "Самоанализ" }), non_staff: true },
  ];
  const report = buildLessonReport(rows, formAll, dir, at12);
  const ids = new Set([51, 52, 53, 54]);
  const has = (list: { id: number }[]) => list.some((v) => ids.has(v.id));
  // Нет в итогах: уроки, неделя, учителя, «Динамика», группы поддержки, Excel кафедры.
  assert.equal(has(report.visits), false);
  assert.equal(has(report.weekly), false);
  assert.ok(!report.teachers.some((t) => /Практикант|Стажёр/.test(t.name) || has(t.visits)));
  assert.equal(dynamicsLessons25(report.visits).some((l) => ids.has(l.id) || /Практикант|Стажёр/.test(l.teacher)), false);
  assert.ok(!attentionTeachers25(report.teachers.map((t) => ({ ...t, rows: t.visits }))).some((t) => has(t.rows)));
  const book = departmentPeriodWorkbook({ report, directory: dir, department: "Кафедра математики", from: "2026-11-09", to: "2027-01-10" });
  assert.ok(!/Практикант|Стажёр/.test(JSON.stringify(book)));
  assert.deepEqual(unmatchedTeacherVisits(report.visits).filter((v) => ids.has(v.id)), []);
  // Есть только здесь: список людей с уроками и лист «Не сотрудники».
  assert.deepEqual(report.nonStaff.map((v) => v.id).sort(), [51, 52, 53, 54]);
  const people = nonStaffPeople(report.nonStaff);
  assert.deepEqual(people.map((p) => [p.name, p.lessons.length, p.lessons.flatMap((l) => (l.observations || [l]).map((o) => o.id))]), [
    ["Практикант Условный Тестович", 1, [51, 52]],
    ["Стажёр Условный Тестович", 1, [53]],
  ]);
  // Уровень урока как в отчёте по уроку: меньший из уровня по баллам и самой низкой оценки наблюдателя.
  const practice = people[0].lessons[0];
  assert.equal(LEVEL_NAMES[effectiveLevel25(practice)], "Очень высокий");
  assert.equal(LEVEL_NAMES[visitLessonLevel25(practice)], "Средний");
  assert.match(nonStaffScoreText(practice), /^\d+([,.]\d+)? из \d+$/);
  assert.match(nonStaffScoreText(people[1].lessons[0]), / из \d+ · предварительно$/);
  const sheet = nonStaffSheetRows(report.nonStaff);
  assert.deepEqual(sheet.map((r) => r.ID), [51, 52, 54, 53]);
  assert.equal(sheet[0]["Как записан учитель"], "Практикант Условный Тестович");
  assert.equal(sheet[0]["Оценка наблюдателя"], "Высокий");
  assert.equal(sheet[1]["Оценка наблюдателя"], "Средний");
  assert.deepEqual(sheet.slice(0, 2).map((r) => r["Уровень урока"]), ["Средний", "Средний"]);
  assert.equal(sheet[0]["Уровень с учётом ограничителя"], "Очень высокий");
  assert.equal(sheet[0]["Самоанализ"], "нет");
  assert.equal(sheet[0]["Сработавшие пункты"], "");
  assert.equal(sheet.find((r) => r.ID === 53)!["Сработавшие пункты"], "11.1");
  // Самоанализ не сотрудника: отдельная строка с выводами, без оценки наблюдателя и уровня урока.
  const self = sheet.find((r) => r.ID === 54)!;
  assert.deepEqual([self["Самоанализ"], self["Оценка наблюдателя"], self["Уровень урока"], self["Общие выводы"] !== undefined], ["да", "", "", true]);
  assert.ok("1.1" in sheet[0] && "Общие выводы" in sheet[0]);
});

import { pairedSelf as pairedSelf25, selfMatchReport as selfMatchReport25, withSelfAnalysisLinks as withLinks25 } from "./visitChecklistReport.ts";

test("не сотрудники 25.12: самоанализ практиканта привязан к его уроку, в итоги не попадает", () => {
  const rows: LessonVisitResponseRow[] = [
    ...rows21.filter((r) => r.id !== 8),
    { ...visit21(51, "", "2026-12-15", "Наблюдатель Один Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d" }), non_staff: true },
    { ...visit21(52, "", "2026-12-15", "Наблюдатель Два Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d" }, { "12.1": "средний" }), non_staff: true },
    { ...visit21(54, "", "2026-12-15", "Практикант Условный Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d", visit_format: "Самоанализ" }), non_staff: true },
    // Самоанализ без пары: другой класс.
    { ...visit21(55, "", "2026-12-18", "Практикант Условный Тестович", { teacher_name: "Практикант Условный Тестович", department_id: "d", visit_format: "Самоанализ", class_name: "5В" }), non_staff: true },
  ];
  const base = buildLessonReport(rows, formAll, dir21, at12);
  const report = withLinks25(base, []);
  const lesson = report.nonStaff.find((v) => v.id === 51)!;
  // Карточка урока: тот же список, что и у урока; самоанализ 54 найден.
  assert.equal(pairedSelf25(lesson, report.nonStaff)?.id, 54);
  assert.equal(pairedSelf25(lesson, report.visits), undefined);
  // Самоанализ без пары не теряется: он в сопоставлении не сотрудников без урока.
  assert.ok(selfMatchReport25(report.nonStaff).some((m) => m.self.id === 55 && !m.lesson));
  // Сохранённая связь работает внутри списка не сотрудников и не переносится в итоги.
  const linked = withLinks25(base, [{ self_response_id: 55, lesson_response_id: 51, method: "manual", confirmed_at: "2026-12-20T10:00:00Z", confirmed_by_label: "Т" } as never]);
  assert.equal(linked.nonStaff.find((v) => v.id === 55)!.linkedLessonId, 51);
  // Итоги не сдвинулись.
  assert.deepEqual(report.visits.map((v) => v.id), base.visits.map((v) => v.id));
  assert.ok(!report.visits.some((v) => [51, 52, 54, 55].includes(v.id)));
});

import { directorPageAccess } from "./reportPresentation.ts";

test("страница директора 25.12: список в коде как раньше, запись экрана открывает просмотр с проектом из «моих разделов»", () => {
  assert.deepEqual(directorPageAccess({ directorPerson: true, analyticsNav: true, screen: null }), { gate: "director", byScreen: false, projectId: null });
  assert.deepEqual(directorPageAccess({ directorPerson: false, analyticsNav: false, screen: { allowed: true, projectId: 7 } }), { gate: "director", byScreen: true, projectId: 7 });
  // Без записи: аналитика или кабинет, как раньше.
  assert.equal(directorPageAccess({ directorPerson: false, analyticsNav: true, screen: { allowed: false, projectId: 7 } }).gate, "other");
  assert.equal(directorPageAccess({ directorPerson: false, analyticsNav: false, screen: null }).gate, "deny");
  // Без номера проекта страницу не открыть: не пускаем, чтобы не показать пустую.
  assert.equal(directorPageAccess({ directorPerson: false, analyticsNav: false, screen: { allowed: true, projectId: null } }).gate, "deny");
});
