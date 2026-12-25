import { Fragment, Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type {
  LessonVisitChecklistConfig,
  LessonVisitDirectory,
  LessonVisitResponseRow,
} from "../lib/lessonVisitChecklist/types";
import { withSeedRoster } from "../lib/lessonVisitChecklist/types";
import {
  buildLessonReport,
  withSelfAnalysisLinks,
  type SavedSelfLink,
  lessonObservations,
  mean,
  pairedSelf,
  selfMatchReport,
  reportPersonKey,
  SECTION_NAMES,
  type ReportVisit,
  responseEditChanges,
  responseEditChecklist,
  responseEditImpact,
  responseEditInitial,
  responseEditVersions,
  RUBRIC_V41_VERSION,
  ONLINE_DESCRIPTIVE_CODES,
  tutorRecords,
  type TutorRecord,
} from "../lib/lessonVisitChecklist/visitChecklistReport";
import { TUTOR_FORM_TOKEN } from "../lib/lessonVisitChecklist/publicForm";
import {
  COMPACT_LIST_SIZE,
  DISCREPANCY_NAMES,
  ONLINE_SECTIONS,
  onlineSectionFor,
  linkTutorSheets,
  onlineTeacherRows,
  onlineCriteriaBlocks,
  tutorShortAnswer,
  tutorCameraSummary,
  filterTutorSheets,
  LEVEL_COLORS,
  levelCellStyle,
  levelOutlineStyle,
  LEVELS,
  observerRatingIndex,
  observerLessonIndex,
  observerLessonCell,
  observerSummaryText,
  visitObserverLevels,
  discrepancies,
  displayScore,
  fullLessonCount,
  lessonsRu,
  signalItems,
  blockAttentionPercent,
  growthCriteria,
  itemScoreText,
  itemText,
  levelIndex,
  pluralRu,
  losses,
  pageRows,
  preliminaryPercent,
  schoolAverage,
  scorePercent,
  selectReportRows,
  reportFormatFor,
  lessonFormatText,
  onlineItemStats,
  shortName,
  teacherResultGroups,
  UNIT_FILTER_NOT_DEFINED,
  UNIT_NOT_DEFINED,
  ATTENTION_GROUP_NAMES,
  unmatchedTeacherVisits,
  nonStaffPeople,
  nonStaffSheetRows,
  nonStaffScoreText,
  effectiveLevelIndex,
  visitLessonLevelIndex,
  lessonAttention,
  LEVEL_LIMIT,
  levelLimitCodes,
  mismatchText,
  mismatchByDirection,
  observerLevel,
  COVERAGE_EXCLUDED_DEPARTMENT_IDS,
  DIRECTOR_PERIODS,
  attentionTeachers,
  blockPercents,
  coverageUnits,
  departmentRanking,
  directorPeriodRange,
  directorWeeks,
  isDirectorSummaryShown,
  growthZones,
  newTeacherStats,
  visitCoverage,
  offlineCoverageTeachers,
  weeklyArrows,
  weeklyHint,
  trimTrailingEmptyWeeks,
  weeklyScoreLine,
  lessonsWithLowItem,
  niceAxis,
  weeklyAverages,
  compactRows,
  parseTeacherSort,
  sortTeachers,
  teacherMetrics,
  TEACHER_SORTS,
  veryHighTeachers,
  type DirectorPeriod,
  type TeacherSort,
  DYNAMICS_CELLS,
  DYNAMICS_EMPTY_CELL,
  dynamicsBlockTitles,
  dynamicsChangeText,
  dynamicsChangeTone,
  dynamicsLessons,
  dynamicsLevel,
  dynamicsModules,
  dynamicsMonths,
  dynamicsTable,
  dynamicsTeacherRows,
  dynamicsUnitKeys,
  DYNAMICS_TAB_LABELS,
  dynamicsSelection,
  dynamicsCellAction,
  reportNavViews,
  reportViewFor,
  type DynamicsCell,
  type DynamicsPeriod,
  type DynamicsRow,
  type DynamicsTab,
  type DynamicsTrend,
  lessonPdfData,
  reportModuleFor,
  reportPdfAllowedFor,
  teacherPdfData,
  VISIT_DYNAMICS_MODULES,
  departmentReportLessons,
  lessonReportFingerprint,
  lessonReportIds,
  lessonReportKey,
  lessonReportStatus,
  teacherReportFormatLabel,
} from "../lib/lessonVisitChecklist/reportPresentation";
import { getLessonReportsSection, refreshLessonReportsMenu, type LessonReportsSection } from "../api/visitReportDelivery";
import {
  VCD_PDF_HIDE_CLASS,
  downloadLessonReportPdf,
  downloadTeacherSummaryPdf,
  downloadVisitChecklistPdf,
} from "../lib/lessonVisitChecklist/visitChecklistCloudPdf";
import { PDF_CARD_KEEP_TOGETHER_CLASS } from "../lib/pdf/captureElementToPdfA4";
import {
  editLessonVisitResponse,
  getLessonVisitSelfLinks,
  getPublicLessonVisitForm,
  listLessonVisitResponses,
  saveLessonVisitSelfLink,
  type VisitReportPdfAccess,
} from "../api/visitChecklist";
import { useCabinetProfile } from "../lib/cabinet/profile";
import "./VisitChecklistReportDashboard.css";

type Props = {
  projectId?: number;
  responses: LessonVisitResponseRow[];
  checklist: LessonVisitChecklistConfig;
  directory: LessonVisitDirectory;
  /** ID учителя анкеты → подразделения из справочника сотрудников. Без него подразделения не показываются. */
  staffUnits?: Record<string, string[]>;
  /** Сервер разрешил экран «Сводка для директора» (?screen=summary); без этого признака экран не открывается. */
  directorScreen?: boolean;
  /** ID учителей справочника, отмеченных администратором как новые. */
  newTeacherIds?: string[];
  /** Узкое сохранение списка новых учителей; без него список только читается. */
  onSaveNewTeachers?: (ids: string[]) => Promise<string[]>;
  /** Адрес общей «Сводки» для ссылок из цифр; null, если у пользователя нет к ней доступа. */
  analyticsPath?: string | null;
  now?: Date;
  /** Сервер разрешил править отправленные чек-листы (кнопка «Редактировать» в карточке). */
  canEditResponses?: boolean;
  /** Сохранённая правка: заменить запись в списке ответов, чтобы пересчитались все экраны. */
  onResponseEdited?: (row: LessonVisitResponseRow) => void;
  /**
   * Трое из списка в коде (ТЗ 09.12.2026): «Динамика» и вместе с ней «Сводка по педагогу», листы
   * «Отправка отчётов» и «Нет в справочнике». Только они, записи экрана «Доступ к разделам» сюда не попадают.
   */
  canViewDynamics?: boolean;
  /** Только просмотр «Динамики» (вкладка, блок в карточке учителя, её листы в выгрузке): ключ из кода или запись экрана (ТЗ 1). */
  canViewDynamicsTab?: boolean;
  /** Сервер открыл PDF «Отчёт по уроку» и «Сводка по педагогу» (ТЗ 10.12.2026); departments = null: все кафедры. */
  reportPdf?: VisitReportPdfAccess;
  /**
   * Чек-листы тьютора для вкладки «Онлайн-уроки». Не передано: загружаются сами (сервер отдаёт их
   * только группе аналитики); null: недоступны.
   */
  tutorData?: { rows: LessonVisitResponseRow[]; checklist: LessonVisitChecklistConfig } | null;
};
const dateText = (date: string) =>
  date ? date.split("-").reverse().join(".") : "Дата не указана";
const lessonText = (v: ReportVisit) =>
  `${shortName(v.teacher)} · ${dateText(v.date)} · ${v.subject} · ${v.className}${
    lessonFormatText(v) ? ` · ${lessonFormatText(v)}` : ""
  }`;
/** Используется и в аналитике феноменальных уроков. */
export function Badge({
  percent,
  preliminary = false,
  prefix = "",
  limit = [],
}: {
  percent: number | null;
  preliminary?: boolean;
  /** Подпись перед уровнем, например «По баллам». */
  prefix?: string;
  /** Сработавшие пункты ограничителя уровня: уровень не выше «среднего». */
  limit?: string[];
}) {
  const raw = levelIndex(percent);
  const i = raw >= 0 && limit.length ? Math.min(raw, LEVEL_LIMIT.maxLevel) : raw;
  return i < 0 ? null : (
    <span
      className={`vcr-level${preliminary ? " vcr-level--preliminary" : ""}`}
      style={levelCellStyle(i, preliminary)}
      title={
        limit.length
          ? `Уровень ограничен пунктами ${limit.join(", ")}; по одним баллам: ${LEVELS[raw].toLocaleLowerCase("ru")}`
          : undefined
      }
    >
      {prefix ? `${prefix}: ${LEVELS[i].toLocaleLowerCase("ru")}` : LEVELS[i]}
      {limit.length ? ` (ограничен: ${limit.join(", ")})` : ""}
      {preliminary ? " · предварительно" : ""}
    </span>
  );
}
/**
 * Плашка учителя по общей оценке урока (12.1, в старых 10.1): контур без заливки, чтобы не путать с уровнем
 * по баллам; стрелка, если кто-то из наблюдателей оценил ниже. Без оценок плашки нет.
 */
function ObserverBadge({ rows }: { rows: ReportVisit[] }) {
  const level = observerLevel(rows);
  if (!level) return null;
  const i = level.value - 1,
    lower = level.lowest < level.value;
  return (
    <span
      className="vcr-level vcr-level--observer"
      style={levelOutlineStyle(i)}
      title={
        lower
          ? `Один из наблюдателей оценил ниже: ${LEVELS[level.lowest - 1].toLocaleLowerCase("ru")}, ${dateText(level.lowestDate)}`
          : undefined
      }
    >
      наблюдатель: {level.label.toLocaleLowerCase("ru")}
      {lower ? " ↓" : ""}
    </span>
  );
}
/**
 * Плашка оценки наблюдателя у посещения или урока, как в PDF «Отчёт по уроку» (ТЗ 25.12.2026):
 * самая низкая оценка, в скобках все оценки, если они разные; цвет по самой низкой.
 */
function ObserverRatingBadge({ visit }: { visit: ReportVisit }) {
  const i = observerLessonIndex(visit);
  return i < 0 ? null : (
    <span className="vcr-level vcr-level--observer" style={levelOutlineStyle(i)}>
      {observerSummaryText(visitObserverLevels(visit))}
    </span>
  );
}
/** Итог учителя в списках: число, плашка «По баллам» и плашка «Наблюдатель»; плашки переносятся целиком. */
function TeacherLevels({
  text,
  percent,
  rows,
  preliminary = false,
}: {
  text: string | null;
  percent: number | null;
  rows: ReportVisit[];
  preliminary?: boolean;
}) {
  return (
    <span className="vcr-scorecell vcr-scorecell--teacher">
      {text != null && <span className="vcr-scorecell__value">{text}</span>}
      {text != null && (
        <Badge percent={percent} preliminary={preliminary} prefix="по баллам" />
      )}
      <ObserverBadge rows={rows} />
    </span>
  );
}
/** Число и плашка уровня в одну строку с промежутком; на узком месте плашка переносится целиком под число. */
function ScoreLevel({
  text,
  percent,
  preliminary = false,
  visit,
}: {
  text: string;
  percent: number | null;
  preliminary?: boolean;
  /** Посещение или урок наблюдателя: подпись «по баллам» и вторая плашка оценки наблюдателя. */
  visit?: ReportVisit;
}) {
  const observed = Boolean(visit && !visit.self);
  const mismatch = observed ? mismatchByDirection(visit!) : { lower: "", higher: "" };
  return (
    <span className="vcr-scorecell">
      <span className="vcr-scorecell__value">{text}</span>
      <Badge
        percent={percent}
        preliminary={preliminary}
        prefix={observed ? "по баллам" : ""}
        limit={observed ? levelLimitCodes(visit!) : []}
      />
      {observed && <ObserverRatingBadge visit={visit!} />}
      {mismatch.lower && (
        <span className="vcr-mismatch" title={mismatch.lower}>
          ⚠ {mismatch.lower}
        </span>
      )}
      {mismatch.higher && (
        <span className="vcr-mismatch vcr-mismatch--higher" title={mismatch.higher}>
          {mismatch.higher}
        </span>
      )}
    </span>
  );
}
function Score({ visit }: { visit: ReportVisit }) {
  const full = visit.score.total != null,
    value = visit.score.total ?? visit.score.subtotal;
  const maximum = full
    ? visit.score.max
    : visit.score.items
        .filter((i) => i.value != null && !i.na)
        .reduce((n, i) => n + i.max, 0);
  if (!full && preliminaryPercent(visit) == null)
    return <span>Итог не сформирован</span>;
  return (
    <>
      <ScoreLevel
        text={`${displayScore(value, maximum)} из ${maximum}`}
        percent={scorePercent(visit) ?? preliminaryPercent(visit)}
        preliminary={!full}
        visit={visit}
      />
      {!full && <small>Предварительно</small>}
      {visit.score.mixedApplicability && <small>Разная применимость</small>}
    </>
  );
}
/** Поле даты в формате ДД.ММ.ГГГГ независимо от языка браузера; наружу отдаёт ГГГГ-ММ-ДД или пустую строку. */
function DateField({
  value,
  onChange,
}: {
  value: string;
  onChange: (iso: string) => void;
}) {
  const shown = value ? value.split("-").reverse().join(".") : "";
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <input
      type="text"
      inputMode="numeric"
      placeholder="ДД.ММ.ГГГГ"
      maxLength={10}
      value={text}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
        const next = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
          .filter(Boolean)
          .join(".");
        setText(next);
        if (!digits) return onChange("");
        if (digits.length < 8) return;
        const iso = `${digits.slice(4)}-${digits.slice(2, 4)}-${digits.slice(0, 2)}`;
        const parsed = new Date(`${iso}T00:00:00Z`);
        if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso)
          onChange(iso);
      }}
    />
  );
}
/** Используется и в аналитике феноменальных уроков. */
export function Empty() {
  return <p className="vcr-empty">В выбранном отборе данных нет.</p>;
}
/** Кнопка под списком, где строк больше пяти: раскрывает остальные на месте и сворачивает обратно. */
function ListToggle({
  total,
  open,
  onToggle,
  people = false,
}: {
  total: number;
  open: boolean;
  onToggle: () => void;
  /** Для списков людей «Показать всех», для остальных «Показать все». */
  people?: boolean;
}) {
  if (total <= COMPACT_LIST_SIZE) return null;
  return (
    <button
      type="button"
      className={`vcr-link vcr-toggle ${VCD_PDF_HIDE_CLASS}`}
      aria-expanded={open}
      onClick={onToggle}
    >
      {open ? "Свернуть" : `${people ? "Показать всех" : "Показать все"} (${total})`}
    </button>
  );
}
function SortSelect({
  value,
  onChange,
}: {
  value: TeacherSort;
  onChange: (value: TeacherSort) => void;
}) {
  const selected = TEACHER_SORTS.find((s) => s.id === value)?.label ?? "";
  return (
    <label className={`vcr-sort ${VCD_PDF_HIDE_CLASS}`}>
      <span>Сортировка</span>
      <span className="vcr-sort__box" data-value={selected}>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as TeacherSort)}
        >
          {TEACHER_SORTS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}
/** Используется и в аналитике феноменальных уроков. */
export function Table({
  headers,
  children,
  stack = false,
  fit = false,
}: {
  headers: string[];
  children: React.ReactNode;
  /** Таблица помещается в карточку целиком: колонки сжимаются, текст переносится. */
  fit?: boolean;
  /** На узком экране каждая строка превращается в карточку «подпись: значение» (в ячейках нужен data-label). */
  stack?: boolean;
}) {
  return (
    <div
      className={`vcr-table-scroll${fit ? " vcr-table-scroll--fit" : ""}`}
      tabIndex={0}
    >
      <table className={stack ? "vcr-stack" : undefined}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function LevelChart({
  title,
  rows,
  dates,
  onOpen,
}: {
  title: string;
  rows: ReportVisit[];
  dates: string;
  onOpen: (level: string) => void;
}) {
  const lessons = lessonObservations(rows);
  const series = LEVELS.map((label, i) => ({
    label,
    i,
    // Уровень урока: меньший из уровня по баллам с ограничителем и оценки наблюдателя (как в PDF и Excel).
    full: lessons.filter(
      (v) => v.score.total != null && visitLessonLevelIndex(v) === i,
    ).length,
    partial: lessons.filter(
      (v) => v.score.total == null && visitLessonLevelIndex(v) === i,
    ).length,
  }));
  const { top, ticks } = niceAxis(
      Math.max(1, ...series.map((s) => s.full + s.partial)),
    ),
    without = lessons.filter((v) => visitLessonLevelIndex(v) < 0).length;
  if (!lessons.length)
    return (
      <section className="vcr-panel vcr-panel--short">
        <h3>{title}</h3>
        <p className="vcr-empty">Нет уроков за этот период</p>
      </section>
    );
  return (
    <section className="vcr-panel">
      <h3>{title}</h3>
      <p>
        {dates} · {lessonsRu(lessons.length)}
      </p>
      <div
        className="vcr-level-chart"
        aria-label={`${title}. Число уникальных уроков`}
      >
        <div className="vcr-chart-axis">
          <small>Уроков</small>
          <div className="vcr-chart-ticks">
            {ticks.map((n) => (
              <span key={n} style={{ bottom: `${(n / top) * 100}%` }}>
                {n}
              </span>
            ))}
          </div>
        </div>
        {series.map((s) => (
          <button
            key={s.label}
            className="vcr-chart-column"
            onClick={() => onOpen(s.label)}
            aria-label={`${s.label}: ${s.full} полных и ${s.partial} предварительных уроков`}
          >
            <span>
              {s.partial > 0 ? `${s.full} + ${s.partial}` : s.full}
            </span>
            <div className="vcr-chart-track">
              <div className="vcr-chart-stack">
                <div
                  className="vcr-chart-partial"
                  style={{
                    height: `${(s.partial / top) * 180}px`,
                    backgroundColor: LEVEL_COLORS[s.i],
                  }}
                />
                <div
                  style={{
                    height: `${(s.full / top) * 180}px`,
                    backgroundColor: LEVEL_COLORS[s.i],
                  }}
                />
              </div>
            </div>
            <small>{s.label}</small>
          </button>
        ))}
      </div>
      <p className="vcr-chart-legend">
        <span>■ Полный итог</span>
        <span>▨ Предварительный итог</span>
      </p>
      {without > 0 && <p>Без определённого уровня: {without}</p>}
    </section>
  );
}

type DirectorProps = {
  report: ReturnType<typeof withSelfAnalysisLinks>;
  directory: LessonVisitDirectory;
  staffUnits?: Record<string, string[]>;
  newTeacherIds?: string[];
  onSaveNewTeachers?: (ids: string[]) => Promise<string[]>;
  analyticsPath?: string | null;
};
const generatedText = (date: Date) =>
  new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
/** Используется и в аналитике феноменальных уроков. */
export function PercentBar({
  percent,
  label,
}: {
  percent: number | null;
  label: string;
}) {
  const index = levelIndex(percent);
  return (
    <div className="vcr-bar" role="img" aria-label={label}>
      <div
        className="vcr-bar__fill"
        style={{
          width: `${Math.max(0, Math.min(100, percent ?? 0))}%`,
          backgroundColor: index >= 0 ? LEVEL_COLORS[index] : "#c8d3cf",
        }}
      />
    </div>
  );
}
function DirectorSummary({
  report,
  directory,
  staffUnits,
  newTeacherIds,
  onSaveNewTeachers,
  analyticsPath,
}: DirectorProps) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pdfRef = useRef<HTMLDivElement>(null);
  const [generatedAt, setGeneratedAt] = useState(() => new Date());
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [savedIds, setSavedIds] = useState<string[] | null>(null);
  const listedIds = savedIds ?? newTeacherIds;
  const period: DirectorPeriod =
    DIRECTOR_PERIODS.find((p) => p.id === params.get("directorPeriod"))?.id ??
    "week";
  const range = directorPeriodRange(period, report.week);
  const data = useMemo(() => {
    const rows = range
      ? report.visits.filter((v) => v.date >= range.from && v.date <= range.to)
      : [];
    const teachers = report.teachers.map((t) => ({
      ...t,
      rows: rows.filter((v) => v.teacherKey === t.key),
    }));
    const attention = attentionTeachers(teachers);
    const newIds = new Set(listedIds || []);
    const newKeys = new Set(
      directory.teachers
        .filter((t) => newIds.has(t.id))
        .map((t) => reportPersonKey(t.name)),
    );
    const weeks = directorWeeks(
      period,
      range ?? { from: report.week.start, to: report.week.end },
      report.week,
    );
    return {
      rows,
      teachers,
      newKeys,
      lessons: lessonObservations(rows),
      average: schoolAverage(rows),
      series: trimTrailingEmptyWeeks(
        weeklyAverages(report.visits, weeks, period === "week" ? undefined : range ?? undefined),
      ),
      attention,
      coverage: visitCoverage(report.teachers, directory, {
        from: range?.from,
        to: range?.to,
        staffUnits,
      }),
      blocks: blockPercents(rows),
      zones: growthZones(rows),
      departments: departmentRanking(teachers, attention),
      news: newTeacherStats(report.teachers, directory, listedIds, rows, attention, {
        from: range?.from,
        to: range?.to,
      }),
    };
  }, [report, directory, staffUnits, listedIds, period, range?.from, range?.to]);
  const groupA = data.attention.filter((t) => t.group === "A");
  const groupB = data.attention.filter((t) => t.group === "B");
  const groupC = data.attention.filter((t) => t.group === "C");
  const metricsByKey = useMemo(
    () => new Map(data.teachers.map((t) => [t.key, teacherMetrics(t.rows)])),
    [data.teachers],
  );
  const metricsOf = (t: { key: string; rows: ReportVisit[] }) =>
    metricsByKey.get(t.key) ?? teacherMetrics(t.rows);
  const isNewTeacher = (t: { key: string }) => data.newKeys.has(t.key);
  const veryHigh = veryHighTeachers(data.teachers);
  const newRows = data.teachers.filter((t) => data.newKeys.has(t.key));
  // Сортировка живёт в адресе страницы, поэтому не сбрасывается при смене периода.
  const sortOf = (name: string, fallback: TeacherSort) =>
    parseTeacherSort(params.get(name), fallback);
  const setSort = (name: string, fallback: TeacherSort) => (value: TeacherSort) => {
    const next = new URLSearchParams(params);
    if (value === fallback) next.delete(name);
    else next.set(name, value);
    setParams(next);
  };
  const sortAttention = sortOf("directorSortAttention", "worst"),
    sortTop = sortOf("directorSortTop", "best"),
    sortNew = sortOf("directorSortNew", "alpha");
  const attentionList = sortTeachers(groupA, sortAttention, metricsOf, isNewTeacher);
  const topList = sortTeachers(veryHigh, sortTop, metricsOf, isNewTeacher);
  const newList = sortTeachers(newRows, sortNew, metricsOf, isNewTeacher);
  // Списки длиннее пяти строк раскрываются на месте; в PDF всегда выводятся полностью.
  const [openLists, setOpenLists] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => pdfBusy || Boolean(openLists[id]);
  const toggleList = (id: string) =>
    setOpenLists((current) => ({ ...current, [id]: !current[id] }));
  const href = (view: string) =>
    analyticsPath && range
      ? `${analyticsPath}?reportPeriod=custom&reportFrom=${range.from}&reportTo=${range.to}&reportView=${view}`
      : null;
  /**
   * Куда ведёт строка: подробности в полной аналитике за тот же период. Без права на отдельную страницу аналитики
   * открывается полная аналитика этой же страницы (адрес без ?screen=summary).
   */
  const detailTo = (extra: Record<string, string>) => {
    if (!range) return null;
    const query = new URLSearchParams({
      reportPeriod: "custom",
      reportFrom: range.from,
      reportTo: range.to,
      ...extra,
    });
    return `${analyticsPath ?? pathname}?${query.toString()}`;
  };
  /**
   * Куда ведёт строка учителя: единичный результат открывает сразу полный чек-лист этого урока, иначе карточка учителя.
   * Учитель без посещений ссылки не имеет: открывать нечего.
   */
  const teacherTo = (t: { key: string; rows: ReportVisit[] }) => {
    const lessons = lessonObservations(t.rows);
    if (!lessons.length) return null;
    const full = lessons.filter((v) => scorePercent(v) != null);
    return detailTo(
      full.length === 1
        ? { reportLesson: String(full[0].id) }
        : { reportTeacher: t.key },
    );
  };
  /** Строка целиком кликабельна (подсветка при наведении); ссылка внутри нужна для клавиатуры и открытия в новой вкладке. */
  const clickable = (to: string | null) =>
    to
      ? {
          className: "vcr-row-link",
          onClick: (e: React.MouseEvent) => {
            if (!(e.target as HTMLElement).closest("a,button")) navigate(to);
          },
        }
      : {};
  const rowName = (to: string | null, children: React.ReactNode) =>
    to ? (
      <Link className="vcr-rowlink" to={to}>
        {children}
      </Link>
    ) : (
      <>{children}</>
    );
  const linked = (
    view: string,
    children: React.ReactNode,
    button = false,
  ) => {
    const to = href(view);
    return to ? (
      <Link
        className={`${button ? "vcr-action vcr-metric__button" : "vcr-link"} ${VCD_PDF_HIDE_CLASS}`}
        to={to}
      >
        {children}
      </Link>
    ) : button ? null : (
      <>{children}</>
    );
  };
  const selectable = directory.teachers
    .filter((t) => !COVERAGE_EXCLUDED_DEPARTMENT_IDS.includes(t.departmentId))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  const matching = selectable.filter(
    (t) =>
      !query ||
      t.name.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")),
  );
  const shown = matching.slice(0, 40);
  const nameById = new Map(directory.teachers.map((t) => [t.id, t.name]));
  async function downloadPdf() {
    if (!pdfRef.current || !range) return;
    setPdfBusy(true);
    setPdfError("");
    setGeneratedAt(new Date());
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      await downloadVisitChecklistPdf(
        pdfRef.current,
        `Сводка_для_директора_${range.from}_${range.to}.pdf`,
      );
    } catch (error) {
      setPdfError(
        error instanceof Error ? error.message : "Не удалось сформировать PDF",
      );
    } finally {
      setPdfBusy(false);
    }
  }
  async function exportDirectorExcel() {
    if (!range) return;
    setPdfError("");
    try {
      const XLSX = await import("xlsx");
      const book = XLSX.utils.book_new();
      const sheet = (name: string, rows: Record<string, unknown>[]) =>
        XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), name);
      sheet("Сводка", [
        { Показатель: "Период", Значение: `${dateText(range.from)}-${dateText(range.to)}` },
        { Показатель: "Средний итог гимназии", Значение: data.average },
        { Показатель: "Итоги по неделям", Значение: weeklyArrows(data.series) },
        { Показатель: "Посещено учителей", Значение: data.coverage.visited },
        { Показатель: "Всего учителей в охвате", Значение: data.coverage.total },
        { Показатель: "Посещено уроков", Значение: data.lessons.length },
        { Показатель: "Наблюдений", Значение: data.rows.filter((v) => !v.self).length },
        { Показатель: ATTENTION_GROUP_NAMES.A, Значение: groupA.length },
        { Показатель: ATTENTION_GROUP_NAMES.B, Значение: groupB.length },
        { Показатель: ATTENTION_GROUP_NAMES.C, Значение: groupC.length },
      ]);
      sheet(
        "Блоки",
        data.blocks.map((b) => ({ Блок: b.name, "% от максимума": b.percent, Занижен: b.understated ? "да" : "" })),
      );
      sheet(
        "Кафедры",
        data.departments.map((d) => ({
          Кафедра: d.department,
          Учителей: d.teachers,
          Уроков: d.lessons,
          "Средний итог": d.average,
          [ATTENTION_GROUP_NAMES.A]: d.a,
          [ATTENTION_GROUP_NAMES.B]: d.b,
          [ATTENTION_GROUP_NAMES.C]: d.c,
        })),
      );
      sheet(
        "Зоны роста",
        data.zones.map((z) => ({ Пункт: z.code, Название: z.title, "% от максимума": z.percent, Пояснение: [z.note, z.noteExtra].filter(Boolean).join(". ") })),
      );
      sheet(
        "Группы А и Б",
        data.attention.map((t) => ({
          Группа: ATTENTION_GROUP_NAMES[t.group],
          Учитель: t.name,
          Кафедра: t.department,
          "Средний итог": t.average,
          "Полных уроков": t.fullLessons,
          "Ниже 70": t.below70,
          Повторяемость: t.repeat,
          Причина: t.reasonText,
          Наблюдатель: observerLevel(t.rows)?.label ?? "нет оценки",
        })),
      );
      sheet("Новые учителя", [
        { Показатель: "Список задан", Значение: news.configured ? "да" : "нет" },
        { Показатель: "Посещено", Значение: news.visited },
        { Показатель: "Всего", Значение: news.total },
        { Показатель: "Средний итог новых", Значение: news.averageNew },
        { Показатель: "Средний итог остальных", Значение: news.averageOthers },
        { Показатель: "С уроками ниже 70", Значение: news.below70 },
        { Показатель: "Не посещены", Значение: news.notVisited.map((t) => t.name).join(", ") },
      ]);
      XLSX.writeFile(book, `Сводка_для_директора_${range.from}_${range.to}.xlsx`);
    } catch (error) {
      setPdfError(error instanceof Error ? error.message : "Не удалось сформировать Excel");
    }
  }
  async function saveNew() {
    if (!onSaveNewTeachers) return;
    setSaveBusy(true);
    setSaveMessage("");
    try {
      setSavedIds(await onSaveNewTeachers(chosen));
      setSaveMessage("Сохранено");
      setEditing(false);
    } catch (error) {
      setSaveMessage(
        error instanceof Error ? error.message : "Не удалось сохранить список",
      );
    } finally {
      setSaveBusy(false);
    }
  }
  const keep = `vcr-panel ${PDF_CARD_KEEP_TOGETHER_CLASS}`;
  const { news } = data;
  return (
    <div
      className={`vcr-dashboard vcr-director${pdfBusy ? " vcr-director--pdf" : ""}`}
      ref={pdfRef}
    >
      <header className={`vcr-header vcr-header--director ${PDF_CARD_KEEP_TOGETHER_CLASS}`}>
        <div>
          <h2>Сводка для директора</h2>
          <p>
            {range
              ? `${dateText(range.from)}-${dateText(range.to)}`
              : "Период ещё не завершён"}{" "}
            · сформировано {generatedText(generatedAt)}
          </p>
        </div>
        <div className={`vcr-director__controls ${VCD_PDF_HIDE_CLASS}`}>
          <div className="vcr-segment" role="group" aria-label="Период">
            {DIRECTOR_PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={p.id === period}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  if (p.id === "week") next.delete("directorPeriod");
                  else next.set("directorPeriod", p.id);
                  setParams(next);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            className="vcr-action"
            type="button"
            disabled={pdfBusy || !range}
            onClick={() => void downloadPdf()}
          >
            {pdfBusy ? "Готовим PDF…" : "Скачать PDF"}
          </button>
          <button
            className="vcr-action"
            type="button"
            disabled={!range}
            onClick={() => void exportDirectorExcel()}
          >
            Скачать Excel
          </button>
        </div>
      </header>
      {pdfError && <p role="alert">{pdfError}</p>}
      {!range ? (
        <section className="vcr-panel">
          <p className="vcr-empty">
            Календарный месяц после начала учебного года ещё не завершён. Выберите «Неделя» или «Учебный год».
          </p>
        </section>
      ) : (
        <>
          <div className="vcr-metrics">
            <div className="vcr-metric">
              <strong>
                {data.average == null
                  ? "Нет полных итогов"
                  : `${displayScore(data.average)} из 100`}
              </strong>
              <span>Средний итог гимназии</span>
              <Badge percent={data.average} />
              {data.series.length ? (
                <span
                  className={`vcr-arrows${data.series.length > 4 ? " vcr-arrows--long" : ""}`}
                  title={weeklyHint(data.series)}
                >
                  {weeklyScoreLine(data.series)}
                </span>
              ) : null}
            </div>
            <div className="vcr-metric">
              <strong className="vcr-metric__nowrap">
                {data.coverage.visited} из {data.coverage.total}
              </strong>
              <span>Посещено учителей</span>
              {linked("not_visited", "Кто не посещён", true)}
            </div>
            <div className="vcr-metric">
              <strong>{data.lessons.length}</strong>
              <span>Посещено уроков</span>
              {linked("lessons", "Все уроки", true)}
            </div>
            <div className="vcr-metric">
              <strong>{data.rows.filter((v) => !v.self).length}</strong>
              <span>Наблюдений</span>
            </div>
            <div className="vcr-metric">
              <strong>{groupA.length}</strong>
              <span>Требуют внимания</span>
              {groupB.length ? (
                <span>
                  и ещё {groupB.length}{" "}
                  {pluralRu(groupB.length, ["учитель", "учителя", "учителей"])}{" "}
                  с отдельными уроками ниже 70
                </span>
              ) : null}
              {groupC.length ? (
                <span>
                  и {groupC.length}{" "}
                  {pluralRu(groupC.length, ["учитель", "учителя", "учителей"])}, где наблюдатель оценил ниже баллов
                </span>
              ) : null}
              {linked("support", "Список", true)}
            </div>
          </div>
          <section className={keep}>
            <div className="vcr-head">
              <h3>
                Требуют внимания: {groupA.length}{" "}
                {pluralRu(groupA.length, ["учитель", "учителя", "учителей"])}
              </h3>
              {groupA.length ? (
                <SortSelect
                  value={sortAttention}
                  onChange={setSort("directorSortAttention", "worst")}
                />
              ) : null}
            </div>
            {groupA.length ? (
              <>
                <Table
                  stack
                  headers={["Учитель", "Кафедра", "Средний итог", "Повторяемость"]}
                >
                  {compactRows(attentionList, isOpen("attention")).map((t) => {
                    const to = teacherTo(t);
                    return (
                      <tr key={t.key} {...clickable(to)}>
                        <td className="vcr-stack__title">
                          {rowName(to, shortName(t.name))}
                        </td>
                        <td data-label="Кафедра">{t.department}</td>
                        <td data-label="Средний итог">
                          <TeacherLevels
                            text={t.average != null ? `${displayScore(t.average)} из 100` : null}
                            percent={t.average}
                            rows={t.rows}
                          />
                        </td>
                        <td data-label="Повторяемость">
                          {t.repeat}
                          <small>{t.reasonText}</small>
                        </td>
                      </tr>
                    );
                  })}
                </Table>
                <ListToggle
                  people
                  total={attentionList.length}
                  open={isOpen("attention")}
                  onToggle={() => toggleList("attention")}
                />
              </>
            ) : (
              <Empty />
            )}
          </section>
          <section className={keep}>
            <div className="vcr-head">
              <h3>
                Очень высокий уровень: {veryHigh.length}{" "}
                {pluralRu(veryHigh.length, ["учитель", "учителя", "учителей"])}
              </h3>
              {veryHigh.length ? (
                <SortSelect
                  value={sortTop}
                  onChange={setSort("directorSortTop", "best")}
                />
              ) : null}
            </div>
            {veryHigh.length ? (
              <>
                <Table
                  stack
                  headers={["Учитель", "Кафедра", "Средний итог", "Полных уроков"]}
                >
                  {compactRows(topList, isOpen("top")).map((t) => {
                    const to = teacherTo(t);
                    return (
                      <tr key={t.key} {...clickable(to)}>
                        <td className="vcr-stack__title">
                          {rowName(to, shortName(t.name))}
                        </td>
                        <td data-label="Кафедра">{t.department}</td>
                        <td data-label="Средний итог">
                          <TeacherLevels
                            text={`${displayScore(t.average)} из 100`}
                            percent={t.average}
                            rows={t.rows}
                          />
                        </td>
                        <td data-label="Полных уроков">
                          {t.fullLessons}
                          {t.single && <small>единичный результат</small>}
                        </td>
                      </tr>
                    );
                  })}
                </Table>
                <ListToggle
                  people
                  total={topList.length}
                  open={isOpen("top")}
                  onToggle={() => toggleList("top")}
                />
              </>
            ) : (
              <Empty />
            )}
          </section>
          <section className={keep}>
            <div className="vcr-head">
              <h3>Новые учителя</h3>
              {newList.length > 0 ? (
                <SortSelect
                  value={sortNew}
                  onChange={setSort("directorSortNew", "alpha")}
                />
              ) : null}
            </div>
            {news.configured ? (
              <>
                <p>
                  Посещено {news.visited} из {news.total}
                </p>
                <p>
                  Средний итог новых:{" "}
                  {news.averageNew == null ? (
                    "нет полных итогов"
                  ) : (
                    <ScoreLevel
                      text={`${displayScore(news.averageNew)} из 100`}
                      percent={news.averageNew}
                    />
                  )}
                </p>
                <p>
                  Средний итог остальных:{" "}
                  {news.averageOthers == null ? (
                    "нет полных итогов"
                  ) : (
                    <ScoreLevel
                      text={`${displayScore(news.averageOthers)} из 100`}
                      percent={news.averageOthers}
                    />
                  )}
                </p>
                <p>С уроками ниже 70: {news.below70}</p>
                <p>
                  Не посещены:{" "}
                  {news.notVisited.length
                    ? news.notVisited.map((t) => shortName(t.name)).join(", ")
                    : "все посещены"}
                </p>
                {newList.length > 0 && (
                  <>
                    <Table
                      stack
                      headers={["Учитель", "Кафедра", "Средний итог", "Уроков"]}
                    >
                      {compactRows(newList, isOpen("new")).map((t) => {
                        const to = teacherTo(t);
                        const metrics = metricsOf(t);
                        return (
                          <tr key={t.key} {...clickable(to)}>
                            <td className="vcr-stack__title">
                              {rowName(to, shortName(t.name))}
                            </td>
                            <td data-label="Кафедра">{t.department}</td>
                            <td data-label="Средний итог">
                              {metrics.average != null ? (
                                <TeacherLevels
                                  text={`${displayScore(metrics.average)} из 100`}
                                  percent={metrics.average}
                                  rows={t.rows}
                                />
                              ) : metrics.visits ? (
                                <>
                                  Итог не сформирован{" "}
                                  <TeacherLevels text={null} percent={null} rows={t.rows} />
                                </>
                              ) : (
                                "Не посещён"
                              )}
                            </td>
                            <td data-label="Уроков">{metrics.visits}</td>
                          </tr>
                        );
                      })}
                    </Table>
                    <ListToggle
                      people
                      total={newList.length}
                      open={isOpen("new")}
                      onToggle={() => toggleList("new")}
                    />
                  </>
                )}
              </>
            ) : (
              <p className="vcr-empty">Список новых учителей не задан.</p>
            )}
            {onSaveNewTeachers && (
              <div className={VCD_PDF_HIDE_CLASS}>
                {!editing ? (
                  <button
                    className="vcr-action"
                    type="button"
                    onClick={() => {
                      setChosen([...(listedIds || [])]);
                      setSaveMessage("");
                      setEditing(true);
                    }}
                  >
                    Изменить список
                  </button>
                ) : (
                  <div className="vcr-editor">
                    <label>
                      Поиск по ФИО{" "}
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <ul className="vcr-editor__list">
                      {shown.map((t) => (
                        <li key={t.id}>
                          <label>
                            <input
                              type="checkbox"
                              checked={chosen.includes(t.id)}
                              onChange={(e) =>
                                setChosen(
                                  e.target.checked
                                    ? [...chosen, t.id]
                                    : chosen.filter((id) => id !== t.id),
                                )
                              }
                            />{" "}
                            {t.name}
                          </label>
                        </li>
                      ))}
                    </ul>
                    {matching.length > shown.length && (
                      <small>Показаны первые 40, уточните поиск.</small>
                    )}
                    <p>
                      Выбрано: {chosen.length}
                      {chosen.length > 0 &&
                        ` · ${chosen
                          .map((id) => shortName(nameById.get(id) || ""))
                          .filter(Boolean)
                          .join(", ")}`}
                    </p>
                    <div className="vcr-editor__actions">
                    <button
                      className="vcr-action vcr-action--primary"
                      type="button"
                      disabled={saveBusy}
                      onClick={() => void saveNew()}
                    >
                      {saveBusy ? "Сохраняем…" : "Сохранить"}
                    </button>
                    <button
                      className="vcr-action"
                      type="button"
                      disabled={saveBusy}
                      onClick={() => setEditing(false)}
                    >
                      Отмена
                    </button>
                    </div>
                  </div>
                )}
                {saveMessage && <p role="status">{saveMessage}</p>}
              </div>
            )}
          </section>
          <div className={PDF_CARD_KEEP_TOGETHER_CLASS}>
            <LevelChart
              title="Уроки по уровням"
              rows={data.rows}
              dates={`${dateText(range.from)}-${dateText(range.to)}`}
              onOpen={(label) => {
                const to = href("lessons");
                if (to) navigate(`${to}&reportLevel=${encodeURIComponent(label)}`);
              }}
            />
          </div>
          <section className={keep}>
            <h3>Блоки чек-листа</h3>
            <p className="vcr-note">% от максимума по гимназии, цвет по уровню</p>
            <div className="vcr-bars">
              {compactRows(data.blocks, isOpen("blocks")).map((block) => (
                <div className="vcr-bars__row" key={block.name}>
                  <div className="vcr-bars__name">
                    {block.name}
                    {block.understated && <sup>*</sup>}
                    {block.understated && (
                      <small>
                        * занижен пунктами, которые пока оцениваются по минимальному уровню
                      </small>
                    )}
                  </div>
                  <PercentBar
                    percent={block.percent}
                    label={`${block.name}: ${block.percent == null ? "нет данных" : displayScore(block.percent) + "%"}`}
                  />
                  <strong>
                    {block.percent == null ? "нет данных" : `${displayScore(block.percent)}%`}
                  </strong>
                </div>
              ))}
            </div>
            <ListToggle
              total={data.blocks.length}
              open={isOpen("blocks")}
              onToggle={() => toggleList("blocks")}
            />
          </section>
          <section className={keep}>
            <h3>Кафедры</h3>
            {data.departments.length ? (
              <Table
                stack
                headers={[
                  "Кафедра",
                  "Учителей",
                  "Уроков",
                  "Средний итог",
                  ATTENTION_GROUP_NAMES.A,
                  ATTENTION_GROUP_NAMES.B,
                  ATTENTION_GROUP_NAMES.C,
                ]}
              >
                {compactRows(data.departments, isOpen("departments")).map((d) => {
                  const to = detailTo({
                    reportView: "teachers",
                    reportDepartment: d.department,
                  });
                  return (
                    <tr key={d.department} {...clickable(to)}>
                      <th scope="row" className="vcr-stack__title">
                        {rowName(to, d.department)}
                      </th>
                      <td data-label="Учителей">{d.teachers}</td>
                      <td data-label="Уроков">{d.lessons}</td>
                      <td data-label="Средний итог">
                        {d.average == null ? (
                          "нет данных"
                        ) : (
                          <ScoreLevel
                            text={`${displayScore(d.average)} из 100`}
                            percent={d.average}
                          />
                        )}
                      </td>
                      <td data-label={ATTENTION_GROUP_NAMES.A}>{d.a || "—"}</td>
                      <td data-label={ATTENTION_GROUP_NAMES.B}>{d.b || "—"}</td>
                      <td data-label={ATTENTION_GROUP_NAMES.C}>{d.c || "—"}</td>
                    </tr>
                  );
                })}
              </Table>
            ) : (
              <Empty />
            )}
            <ListToggle
              total={data.departments.length}
              open={isOpen("departments")}
              onToggle={() => toggleList("departments")}
            />
          </section>
          <section className={keep}>
            <h3>Зоны роста</h3>
            {data.zones.length ? (
              <div className="vcr-bars">
                {compactRows(data.zones, isOpen("zones")).map((zone) => {
                  const to = detailTo({
                    reportView: "lessons",
                    reportCriterion: zone.code,
                  });
                  return (
                  <div
                    className={`vcr-bars__row${to ? " vcr-bars__row--link" : ""}`}
                    key={zone.code}
                    {...(to
                      ? {
                          onClick: (e: React.MouseEvent) => {
                            if (!(e.target as HTMLElement).closest("a")) navigate(to);
                          },
                        }
                      : {})}
                  >
                    <div className="vcr-bars__name">
                      {rowName(to, `${zone.code} ${zone.title}`)}
                      {zone.note && <small>{zone.note}</small>}
                      {zone.noteExtra && <small>{zone.noteExtra}</small>}
                    </div>
                    <PercentBar
                      percent={zone.percent}
                      label={`${zone.code} ${zone.title}: ${displayScore(zone.percent)}%`}
                    />
                    <strong>{displayScore(zone.percent)}%</strong>
                  </div>
                  );
                })}
              </div>
            ) : (
              <Empty />
            )}
            <ListToggle
              total={data.zones.length}
              open={isOpen("zones")}
              onToggle={() => toggleList("zones")}
            />
          </section>
        </>
      )}
    </div>
  );
}


/** Та же форма, что у наблюдателя (разделы и варианты), загружается только при правке. */
const EditSectionBlock = lazy(() =>
  import("../pages/LessonVisitChecklistPublicPage").then((m) => ({ default: m.SectionBlock })),
);

/** Дата и время правки по Москве: «26.11.2026, 10:15». */
function editedAtText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function EditedMark({ at }: { at?: string }) {
  if (!at) return null;
  return <small className="vcr-edited">изменено {editedAtText(at)}</small>;
}

function MeanScore({ rows }: { rows: ReportVisit[] }) {
  const value = schoolAverage(rows);
  return value == null ? <span>Итог не сформирован</span> : (
    <ScoreLevel text={`${displayScore(value)} из 100`} percent={value} />
  );
}

/** Сравнение итогов «было / стало»: чек-лист, урок, средний итог учителя. */
function EditImpactTable({ impact }: { impact: ReturnType<typeof responseEditImpact> }) {
  if (!impact?.before || !impact.after) return null;
  const { before, after } = impact;
  return (
    <Table headers={["Итог", "Было", "Стало"]} fit>
      <tr>
        <td>Чек-лист</td>
        <td><Score visit={before.visit} /></td>
        <td><Score visit={after.visit} /></td>
      </tr>
      {before.lesson && after.lesson ? (
        <tr>
          <td>Урок</td>
          <td><Score visit={before.lesson} /></td>
          <td><Score visit={after.lesson} /></td>
        </tr>
      ) : null}
      <tr>
        <td>Средний итог учителя (все уроки)</td>
        <td><MeanScore rows={before.teacherVisits} /></td>
        <td><MeanScore rows={after.teacherVisits} /></td>
      </tr>
    </Table>
  );
}

/** Пункты, исключённые Пульсом автоматически: правка ответа в них на итог не влияет. */
function autoExcludedNote(visit: ReportVisit | undefined, codes: string[]) {
  if (!visit) return [];
  return visit.score.items.filter(
    (i) => i.ruleId.endsWith("/exception/auto") && codes.includes(i.code),
  );
}

function ResponseEditPanel({
  row,
  responses,
  checklist,
  directory,
  projectId,
  now,
  onSaved,
  onCancel,
}: {
  row: LessonVisitResponseRow;
  responses: LessonVisitResponseRow[];
  checklist: LessonVisitChecklistConfig;
  directory: LessonVisitDirectory;
  projectId: number;
  now?: Date;
  onSaved: (row: LessonVisitResponseRow) => void;
  onCancel: () => void;
}) {
  const form = useMemo(() => responseEditChecklist(checklist, row), [checklist, row]);
  const initial = useMemo(() => responseEditInitial(form, row.answers), [form, row]);
  const [answers, setAnswers] = useState(initial.answers);
  const [otherTexts, setOtherTexts] = useState(initial.otherTexts);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const changes = useMemo(
    () => responseEditChanges(form, row.answers, answers, otherTexts),
    [form, row, answers, otherTexts],
  );
  const deferredChanges = useDeferredValue(changes);
  // Итоги считаются по ответам этого учителя: тот же отчёт, что на экранах, без пересчёта всей школы.
  const teacherResponses = useMemo(() => {
    const report = buildLessonReport(responses, checklist, directory, now);
    const key = report.visits.find((v) => v.id === row.id)?.teacherKey;
    const ids = new Set(report.visits.filter((v) => v.teacherKey === key).map((v) => v.id));
    return responses.filter((r) => r.id === row.id || ids.has(r.id));
  }, [responses, checklist, directory, now, row.id]);
  const impact = useMemo(() => {
    const next = { ...row.answers };
    for (const c of deferredChanges) {
      if (Array.isArray(c.value) ? !c.value.length : !c.value) delete next[c.id];
      else next[c.id] = c.value;
    }
    return responseEditImpact(teacherResponses, row.id, next, checklist, directory, now);
  }, [deferredChanges, teacherResponses, row, checklist, directory, now]);
  const excluded = autoExcludedNote(impact?.after?.visit, deferredChanges.map((c) => c.code));
  const g = row.general || {};
  const teacherName =
    directory.teachers.find((t) => t.id === g.teacher_id)?.name ||
    (directory.retiredTeachers || []).find((t) => t.id === g.teacher_id)?.name ||
    g.teacher_name ||
    g.teacher_id ||
    "";
  const locked: [string, string][] = [
    ["Дата посещения", dateText(String(g.visit_date || g.date || "").slice(0, 10))],
    ["Класс", g.class_name || ""],
    ["Учитель", teacherName],
    ["Наблюдатель", g.visitor_name || g.observer_name || ""],
    ["Предмет", g.subject || ""],
    ["Версия чек-листа", form.rubricVersion === RUBRIC_V41_VERSION ? "4.1 (с 09.11.2026)" : "до 09.11.2026"],
  ];
  async function save() {
    setTried(true);
    if (!reason.trim() || !changes.length) return;
    setBusy(true);
    setError("");
    try {
      const saved = await editLessonVisitResponse(projectId, {
        response_id: row.id,
        answers: Object.fromEntries(changes.map((c) => [c.id, c.value])),
        reason: reason.trim(),
        expected_count: row.edit?.count ?? 0,
      });
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить правку");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="vcr-edit lf-visit-form">
      <h4>Правка чек-листа</h4>
      <dl className="vcr-edit__locked">
        {locked.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v || "—"}</dd>
          </div>
        ))}
      </dl>
      <p className="vcr-note">
        Дату, класс, учителя, наблюдателя и версию изменить нельзя. Если ошибка в них, чек-лист удаляется и заполняется заново.
      </p>
      <div className="public-form-stack">
        <Suspense fallback={<p className="vcr-note">Загрузка формы…</p>}>
          {form.sections.map((sec, i) => (
            <EditSectionBlock
              key={sec.id}
              section={sec}
              cardIndex={i}
              answers={answers}
              otherTexts={otherTexts}
              invalidFieldIds={new Set()}
              onChange={(qid, val) => setAnswers((a) => ({ ...a, [qid]: val }))}
              onOtherTextChange={(qid, text) => setOtherTexts((m) => ({ ...m, [qid]: text }))}
            />
          ))}
        </Suspense>
      </div>
      <section className="vcr-edit__summary" aria-label="Что меняется">
        <h4>Что меняется</h4>
        {deferredChanges.length ? (
          <Table headers={["Пункт", "Было", "Стало"]} fit>
            {deferredChanges.map((c) => (
              <tr key={c.id}>
                <td>{c.code} {c.title}</td>
                <td>{c.before || "Нет ответа"}</td>
                <td>{c.after || "Нет ответа"}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="vcr-note">Пока ничего не изменено.</p>
        )}
        {excluded.map((i) => (
          <p key={i.code} className="vcr-note">
            Пункт {i.code} Пульс не учитывает автоматически ({i.reason.replace(/^Не учитывается: /, "")}), поэтому правка в нём на итог не влияет.
          </p>
        ))}
        <EditImpactTable impact={impact} />
        <label className="vcr-edit__reason">
          <strong>Причина правки <span className="public-required-mark">*</span></strong>
          <textarea
            value={reason}
            maxLength={1000}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={tried && !reason.trim()}
          />
        </label>
        {tried && !reason.trim() ? <p className="err">Укажите причину правки, без неё сохранить нельзя.</p> : null}
        {tried && !changes.length ? <p className="err">Нет изменений.</p> : null}
        {error ? <p className="err">{error}</p> : null}
        <div className="vcr-edit__actions">
          <button
            type="button"
            className="vcr-action vcr-action--primary"
            disabled={busy || !reason.trim() || !changes.length}
            onClick={() => void save()}
          >
            {busy ? "Сохранение…" : "Сохранить правку"}
          </button>
          <button type="button" className="vcr-action" disabled={busy} onClick={onCancel}>
            Отмена
          </button>
        </div>
      </section>
    </div>
  );
}

/** История правок: только тому, кто может править (сервер отдаёт её только ему). */
function ResponseEditHistory({
  row,
  responses,
  checklist,
  directory,
  now,
}: {
  row: LessonVisitResponseRow;
  responses: LessonVisitResponseRow[];
  checklist: LessonVisitChecklistConfig;
  directory: LessonVisitDirectory;
  now?: Date;
}) {
  const [open, setOpen] = useState(false);
  const history = row.edit_history || [];
  const steps = useMemo(() => {
    if (!open) return [];
    const form = responseEditChecklist(checklist, row);
    const questions = new Map(form.sections.flatMap((s) => s.questions).map((q) => [q.id, q]));
    const versions = responseEditVersions(row);
    return versions.slice(1).map((v, i) => {
      const prev = versions[i].answers;
      const report = (answers: LessonVisitResponseRow["answers"]) =>
        buildLessonReport(
          responses.map((r) => (r.id === row.id ? { ...r, answers } : r)).filter((r) => r.id === row.id),
          checklist,
          directory,
          now,
        ).visits.find((x) => x.id === row.id);
      return { entry: v.entry!, questions, before: report(prev), after: report(v.answers) };
    });
  }, [open, row, responses, checklist, directory, now]);
  if (!history.length) return null;
  const text = (v: unknown) => (Array.isArray(v) ? v.join("; ") : v == null || v === "" ? "Нет ответа" : String(v));
  return (
    <details className="vcr-edit-history" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>История правок ({history.length})</summary>
      {steps.map(({ entry, questions, before, after }, i) => (
        <div key={`${entry.at}-${i}`} className="vcr-edit-history__step">
          <p>
            <strong>{editedAtText(entry.at)}</strong> · причина: {entry.reason}
          </p>
          <Table headers={["Пункт", "Было", "Стало"]} fit>
            {entry.changes.map((c) => {
              const q = questions.get(c.id);
              return (
                <tr key={c.id}>
                  <td>{q ? `${q.code} ${q.text}` : c.id}</td>
                  <td>{text(c.before)}</td>
                  <td>{text(c.after)}</td>
                </tr>
              );
            })}
          </Table>
          {before && after ? (
            <p>
              Итог чек-листа: было <Score visit={before} />, стало <Score visit={after} />
            </p>
          ) : null}
        </div>
      ))}
    </details>
  );
}


/* ───── «Динамика посещений» (ТЗ 09.12.2026): видят только те, кому раздел открыл сервер ───── */
const lowerFirst = (text: string) => (text ? text[0].toLocaleLowerCase("ru") + text.slice(1) : text);
function buildDynamicsView(args: {
  visits: ReportVisit[];
  teachers: { key: string; name: string; department: string }[];
  directory: LessonVisitDirectory;
  checklist: LessonVisitChecklistConfig;
  params: URLSearchParams;
  staffUnits?: Record<string, string[]>;
  now?: Date;
}) {
  const now = args.now || new Date();
  const retiredKeys = new Set(
    (args.directory.retiredTeachers || [])
      .map((t) => reportPersonKey(t.name))
      .filter((k) => k && !args.directory.teachers.some((t) => reportPersonKey(t.name) === k)),
  );
  // «Подразделение» действует на уроки: остаются уроки учителей выбранного подразделения.
  const unitKeys = dynamicsUnitKeys(args.directory, args.staffUnits, args.params.get("reportUnit") || "");
  const lessons = dynamicsLessons(args.visits).filter((l) => !unitKeys || unitKeys.has(l.teacherKey));
  const departments = [
    ...new Set([
      ...args.directory.departments
        .filter((d) => !COVERAGE_EXCLUDED_DEPARTMENT_IDS.includes(d.id))
        .map((d) => d.name)
        .filter(Boolean)
        .filter((name) => !unitKeys || args.teachers.some((t) => t.department === name && unitKeys.has(t.key))),
      ...lessons.filter((l) => !retiredKeys.has(l.teacherKey)).map((l) => l.department),
    ]),
  ].sort((a, b) => a.localeCompare(b, "ru"));
  const modules = dynamicsModules(now);
  const selection = dynamicsSelection(args.params, departments, modules.length > 0);
  const periods = selection.periodMode === "modules" ? modules : dynamicsMonths(now);
  const blockTitles = dynamicsBlockTitles(args.checklist.sections);
  const needle = selection.search.toLocaleLowerCase("ru");
  const teacherKeys = new Set(
    args.teachers
      .filter(
        (t) =>
          !retiredKeys.has(t.key) &&
          (!unitKeys || unitKeys.has(t.key)) &&
          (!selection.department || t.department === selection.department) &&
          (!needle || t.name.toLocaleLowerCase("ru").includes(needle)),
      )
      .map((t) => t.key),
  );
  const rows = dynamicsTable({
    lessons,
    periods,
    tab: selection.tab,
    mode: selection.mode,
    departments,
    department: selection.department,
    teachers: args.teachers,
    retiredKeys,
    teacherKeys,
  });
  const what = selection.tab === "total" ? "итог" : lowerFirst(blockTitles[selection.tab]);
  const where =
    selection.mode === "departments"
      ? "все кафедры"
      : selection.department
        ? lowerFirst(selection.department)
        : `поиск «${selection.search}»`;
  return {
    lessons,
    departments,
    modules,
    selection,
    periods,
    rows,
    blockTitles,
    retiredKeys,
    teacherKeys,
    departmentByKey: new Map(args.teachers.map((t) => [t.key, t.department])),
    title: `Динамика посещений: ${what}, ${where}`,
  };
}
const periodLabel = (p: DynamicsPeriod) => `${p.label}${p.current ? " · идёт" : ""}`;
const DYNAMICS_TREND_MARKS: Record<DynamicsTrend, { mark: string; text: string }> = {
  up: { mark: "▲", text: "рост от 4 п." },
  down: { mark: "▼", text: "снижение от 4 п." },
  flat: { mark: "●", text: "без заметных изменений" },
};
function DynamicsCellView({
  cell,
  kind,
  onOpen,
}: {
  cell: DynamicsCell;
  kind: DynamicsRow["kind"];
  /** Ячейка учителя с уроками: щелчок открывает урок или список уроков периода. */
  onOpen?: () => void;
}) {
  if (cell.percent == null)
    return (
      <div
        className="vcr-dyn-cell vcr-dyn-cell--empty"
        style={{ borderColor: DYNAMICS_EMPTY_CELL.border, color: DYNAMICS_EMPTY_CELL.ink }}
      >
        не посещено
      </div>
    );
  const c = DYNAMICS_CELLS[dynamicsLevel(cell.percent)];
  const hint =
    kind === "teacher"
      ? cell.lessonList.map((l) => `${dateText(l.date).slice(0, 5)} · ${Math.round(l.percent)}%`).join("\n")
      : `${cell.teachers} ${pluralRu(cell.teachers, ["учитель", "учителя", "учителей"])} · ${lessonsRu(cell.lessons)}`;
  const Tag = onOpen ? "button" : "div";
  return (
    <Tag
      {...(onOpen ? { type: "button" as const, onClick: onOpen } : {})}
      className={`vcr-dyn-cell${onOpen ? " vcr-dyn-cell--link" : ""}`}
      style={{ borderColor: c.border, backgroundColor: c.bg, color: c.ink }}
      title={onOpen ? `${hint}\n${cell.lessons === 1 ? "Открыть урок" : "Открыть список уроков"}` : hint}
    >
      <strong>
        {Math.round(cell.percent)}%
        {cell.trend && (
          <span
            className={`vcr-dyn-trend vcr-dyn-trend--${cell.trend}`}
            title={DYNAMICS_TREND_MARKS[cell.trend].text}
            aria-label={DYNAMICS_TREND_MARKS[cell.trend].text}
          >
            {cell.trend === "flat" ? "" : DYNAMICS_TREND_MARKS[cell.trend].mark}
          </span>
        )}
      </strong>
      <small>{lessonsRu(cell.lessons)}</small>
    </Tag>
  );
}
function VisitDynamicsSection({
  view,
  update,
  onOpenCell,
}: {
  view: ReturnType<typeof buildDynamicsView>;
  update: (values: Record<string, string | null>) => void;
  onOpenCell: (teacherKey: string, period: DynamicsPeriod, cell: DynamicsCell) => void;
}) {
  const { selection, periods, rows, blockTitles, modules, departments } = view;
  const tabs: { id: DynamicsTab; short: string; full: string }[] = [
    { id: "total", short: "Итог", full: "Итог урока" },
    ...DYNAMICS_TAB_LABELS.map((short, index) => ({
      id: index as DynamicsTab,
      short: `${index + 1}. ${short}`,
      full: `${index + 1}. ${blockTitles[index]}`,
    })),
  ];
  return (
    <section id="vcr-dynamics" className="vcr-panel vcr-dyn">
      <h3>{view.title}</h3>
      <p className="vcr-dyn-desc">
        Средний итог{selection.tab === "total" ? "" : " блока"} по посещённым урокам за каждый{" "}
        {selection.periodMode === "modules" ? "модуль" : "месяц"} и значок к предыдущему периоду. «К старту»:
        последний период минус первый.
        {selection.tab === "total" ? "" : " Процент от максимума блока без пунктов «не применимо»."}
      </p>
      <div className="vcr-dyn-controls">
        <div className="vcr-dyn-switch" role="group" aria-label="Строки таблицы">
          {(
            [
              ["departments", "Кафедры"],
              ["teachers", "Учителя"],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              type="button"
              aria-pressed={selection.mode === id}
              onClick={() =>
                // Переключатель связан с верхним фильтром «Кафедра»: «Кафедры» = все кафедры без поиска.
                selection.mode === id
                  ? undefined
                  : update(
                      id === "departments"
                        ? { reportDepartment: null, reportSearch: null }
                        : { reportDepartment: departments[0] || null },
                    )
              }
            >
              {name}
            </button>
          ))}
        </div>
        <div className="vcr-dyn-switch" role="group" aria-label="Периоды">
          <button
            type="button"
            aria-pressed={selection.periodMode === "modules"}
            disabled={!modules.length}
            title={modules.length ? undefined : "Даты модулей ещё не заданы"}
            onClick={() => update({ dynPeriods: null })}
          >
            По модулям
          </button>
          <button
            type="button"
            aria-pressed={selection.periodMode === "months"}
            onClick={() => update({ dynPeriods: "months" })}
          >
            По месяцам
          </button>
        </div>
      </div>
      <nav className="vcr-dyn-tabs" aria-label="Итог и блоки чек-листа">
        {tabs.map((t) => (
          <button
            key={String(t.id)}
            type="button"
            title={t.full}
            aria-current={selection.tab === t.id ? "page" : undefined}
            onClick={() => update({ dynTab: t.id === "total" ? null : String(t.id) })}
          >
            {t.short}
          </button>
        ))}
      </nav>
      <div className="vcr-dyn-scroll">
        <table className="vcr-dyn-table">
          <thead>
            <tr>
              <th scope="col">{selection.mode === "departments" ? "Кафедра" : "Учитель"}</th>
              {periods.map((p) => (
                <th key={p.id} scope="col">
                  {periodLabel(p)}
                </th>
              ))}
              <th scope="col">К старту</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const tone = dynamicsChangeTone(row);
              return (
                <tr key={row.key} className={row.kind === "total" ? "vcr-dyn-total" : undefined}>
                  <th scope="row">
                    {row.kind === "department" ? (
                      <button
                        type="button"
                        className="vcr-link"
                        title="Показать учителей кафедры"
                        onClick={() => update({ reportDepartment: row.name, reportSearch: null })}
                      >
                        {row.name}
                      </button>
                    ) : row.kind === "teacher" ? (
                      <>
                        <button
                          type="button"
                          className="vcr-link"
                          title="Открыть карточку учителя"
                          onClick={() => update({ reportTeacher: row.key })}
                        >
                          {shortName(row.name)}
                        </button>
                        {!selection.department && (
                          <small className="vcr-dyn-dept">{view.departmentByKey.get(row.key)}</small>
                        )}
                      </>
                    ) : (
                      row.name
                    )}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td key={periods[i].id}>
                      <DynamicsCellView
                        cell={cell}
                        kind={row.kind}
                        onOpen={
                          row.kind === "teacher" && cell.lessonList.length
                            ? () => onOpenCell(row.key, periods[i], cell)
                            : undefined
                        }
                      />
                    </td>
                  ))}
                  <td
                    className={`vcr-dyn-change vcr-dyn-change--${row.periodsWithLessons === 1 ? "single" : tone}`}
                  >
                    {dynamicsChangeText(row)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="vcr-dyn-legend" aria-label="Легенда">
        {LEVELS.map((name, i) => ({ name, i }))
          .reverse()
          .map(({ name, i }) => (
            <span key={name}>
              <i style={{ borderColor: DYNAMICS_CELLS[i].border, backgroundColor: DYNAMICS_CELLS[i].bg }} />
              {name.toLocaleLowerCase("ru")} · {["ниже 40%", "40-49%", "50-69%", "70-84%", "85% и выше"][i]}
            </span>
          ))}
        <span>
          <i className="vcr-dyn-legend__empty" style={{ borderColor: DYNAMICS_EMPTY_CELL.border }} />
          уроков в периоде не было
        </span>
      </div>
      <p className="vcr-dyn-howto">
        <b>Как читать.</b> В ячейке средний итог уроков за период и число уроков. Урок, который посетили несколько
        наблюдателей, считается одним уроком. Значок сравнивает с предыдущим периодом: ▲ рост на 4 п. и больше,
        ▼ снижение на 4 п. и больше, ● без заметных изменений. «К старту»: последний период с уроками минус первый.
        Наведите на ячейку учителя, чтобы увидеть даты и итоги уроков, щелчок по ячейке открывает урок или список
        уроков периода. Щелчок по названию кафедры открывает её учителей, по ФИО учителя открывает его карточку.
        Самоанализы и онлайн-уроки не учитываются.
      </p>
    </section>
  );
}

/** «Динамика по модулям» в карточке учителя: «Итог» и 9 блоков, ячейки как в таблице «Динамики». */
function TeacherDynamicsBlock({
  periods,
  byModules,
  rows,
}: {
  periods: DynamicsPeriod[];
  byModules: boolean;
  rows: { tab: DynamicsTab; row: DynamicsRow }[];
}) {
  return (
    <section className="vcr-panel vcr-dyn vcr-dyn--card" id="vcr-teacher-dynamics">
      <h3>{byModules ? "Динамика по модулям" : "Динамика по месяцам"}</h3>
      <div className="vcr-dyn-scroll">
        <table className="vcr-dyn-table">
          <thead>
            <tr>
              <th scope="col">Блок</th>
              {periods.map((p) => (
                <th key={p.id} scope="col">
                  {periodLabel(p)}
                </th>
              ))}
              <th scope="col">К старту</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ tab, row }) => (
              <tr key={String(tab)} className={tab === "total" ? "vcr-dyn-total" : undefined}>
                <th scope="row">{tab === "total" ? "Итог" : `${tab + 1}. ${SECTION_NAMES[tab]}`}</th>
                {row.cells.map((cell, i) => (
                  <td key={periods[i].id}>
                    <DynamicsCellView cell={cell} kind="teacher" />
                  </td>
                ))}
                <td
                  className={`vcr-dyn-change vcr-dyn-change--${row.periodsWithLessons === 1 ? "single" : dynamicsChangeTone(row)}`}
                >
                  {dynamicsChangeText(row)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function VisitChecklistReportDashboard({
  responses,
  projectId,
  checklist,
  directory: sourceDirectory,
  staffUnits,
  directorScreen,
  newTeacherIds,
  onSaveNewTeachers,
  analyticsPath,
  now,
  canEditResponses = false,
  onResponseEdited,
  canViewDynamics = false,
  canViewDynamicsTab,
  reportPdf,
  tutorData,
}: Props) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const dynamicsTab = canViewDynamics || canViewDynamicsTab === true;
  // Пункт меню «Отчёты по урокам кафедры»: аналитика тоже проверяет доступ (раньше только форма и «Моя обратная связь»).
  useEffect(() => {
    void refreshLessonReportsMenu();
  }, []);
  const responseById = useMemo(() => new Map(responses.map((r) => [r.id, r])), [responses]);
  // Охват, «Кто не посещён» и отчёты считаем по справочнику формы, а не по снимку проекта в базе.
  const directory = useMemo(() => withSeedRoster(sourceDirectory), [sourceDirectory]);
  const [params, setParams] = useSearchParams();
  const { user: profileUser } = useCabinetProfile();
  const canLinkAll = Boolean(profileUser?.permissions?.includes("*"));
  const currentParams = useRef(params);
  currentParams.current = params;
  const [exportError, setExportError] = useState("");
  const [links, setLinks] = useState<SavedSelfLink[]>([]);
  const [linkError, setLinkError] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);
  const [openLists, setOpenLists] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => Boolean(openLists[id]);
  const toggleList = (id: string) =>
    setOpenLists((current) => ({ ...current, [id]: !current[id] }));
  useEffect(() => {
    let active = true;
    setLinks([]);
    if (projectId)
      void getLessonVisitSelfLinks(projectId)
        .then((value) => {
          if (active) {
            setLinks(value);
            setLinkError("");
          }
        })
        .catch((error) => {
          if (active)
            setLinkError(
              error instanceof Error
                ? error.message
                : "Не удалось загрузить связи",
            );
        });
    return () => {
      active = false;
    };
  }, [projectId]);
  async function saveLink(
    body:
      | { mode: "automatic" }
      | { self_response_id: number; lesson_response_id: number },
  ) {
    if (!projectId) return;
    setLinkBusy(true);
    setLinkError("");
    try {
      setLinks(await saveLessonVisitSelfLink(projectId, body));
    } catch (error) {
      setLinkError(
        error instanceof Error ? error.message : "Не удалось сохранить связь",
      );
    } finally {
      setLinkBusy(false);
    }
  }
  const baseReport = useMemo(
    () => buildLessonReport(responses, checklist, directory, now),
    [responses, checklist, directory, now],
  );
  const report = useMemo(
    () => withSelfAnalysisLinks(baseReport, links),
    [baseReport, links],
  );
  // «Динамика» без доступа открывает «Сводку».
  const view = reportViewFor(params.get("reportView"), dynamicsTab),
    teacher = params.get("reportTeacher"),
    lessonId = params.get("reportLesson");
  // Чек-листы тьютора нужны вкладке «Онлайн-уроки» и карточке урока; загружаются один раз.
  const needTutor = view === "online" || Boolean(lessonId);
  const [loadedTutor, setLoadedTutor] = useState<Props["tutorData"]>(undefined);
  useEffect(() => {
    if (tutorData !== undefined || loadedTutor !== undefined || !needTutor) return;
    let active = true;
    void (async () => {
      try {
        const form = await getPublicLessonVisitForm(TUTOR_FORM_TOKEN);
        const tutorRows = await listLessonVisitResponses(form.project.id);
        if (active) setLoadedTutor({ rows: tutorRows, checklist: form.checklist });
      } catch {
        // Нет доступа или проекта тьютора: вкладка работает без листов.
        if (active) setLoadedTutor(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [tutorData, loadedTutor, needTutor]);
  const tutorSource = tutorData !== undefined ? tutorData : loadedTutor;
  const tutorAll = useMemo(
    () => (tutorSource ? tutorRecords(tutorSource.rows, tutorSource.checklist, directory) : []),
    [tutorSource, directory],
  );
  const tutorQuestions = useMemo(
    () => (tutorSource?.checklist.sections || []).flatMap((s) => s.questions || []),
    [tutorSource],
  );
  const tutorLinks = useMemo(() => linkTutorSheets(tutorAll, report.visits), [tutorAll, report.visits]);
  const tutorId = params.get("reportTutor");
  const onlineSection = onlineSectionFor(params.get("onlineSection"));
  const period = params.get("reportPeriod") || "week",
    from = params.get("reportFrom") || report.week.start,
    to = params.get("reportTo") || report.week.end;
  const department = params.get("reportDepartment") || "",
    search = params.get("reportSearch") || "",
    level = params.get("reportLevel") || "",
    criterionCode = params.get("reportCriterion") || "";
  const page = Math.max(
      1,
      Number.parseInt(params.get("reportPage") || "1", 10) || 1,
    ),
    size =
      params.get("reportSize") === "all"
        ? "all"
        : params.get("reportSize") === "100"
          ? 100
          : params.get("reportSize") === "50"
            ? 50
            : 20;
  const update = (values: Record<string, string | null>) => {
    const next = new URLSearchParams(currentParams.current);
    for (const [k, v] of Object.entries(values))
      v ? next.set(k, v) : next.delete(k);
    if (!("reportPage" in values)) next.delete("reportPage");
    currentParams.current = next;
    setParams(next);
  };
  const openView = (id: string) =>
    update({
      reportNonStaff: null,
      reportView: id,
      reportTeacher: null,
      reportLesson: null,
      reportLevel: null,
      reportCriterion: null,
    });
  const openLesson = (v: ReportVisit) =>
    update({ reportLesson: String(v.id), reportTeacher: null });
  const canEditRow = (v: ReportVisit) =>
    Boolean(canEditResponses && projectId && responseById.get(v.id));
  /** «Редактировать» в списке посещений: открывает карточку урока сразу с формой правки. */
  const editFromList = (v: ReportVisit) => {
    setEditingId(v.id);
    openLesson(v);
  };
  useEffect(() => {
    if (editingId == null) return;
    const el = document.getElementById(`vcr-response-${editingId}`);
    if (el && typeof el.scrollIntoView === "function")
      el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editingId, lessonId]);
  const matchesSearch = (v: ReportVisit) =>
    !search ||
    `${v.teacher} ${v.visitor}`
      .toLocaleLowerCase("ru")
      .includes(search.toLocaleLowerCase("ru"));
  const resultGroup = params.get("reportGroup") || "all";
  // Карточки, открытые с вкладки «Динамика»: скрытые там «Период», «Формат» и «Тип итога» не действуют.
  const fromDynamics = view === "dynamics";
  // Онлайн-уроки считаются только во вкладке «Онлайн-уроки» (13.12.2026); на остальных вкладках
  // и в карточке учителя только очные уроки, фильтра «Формат» нет. Карточка урока открывает любой урок.
  const scoped = selectReportRows(report.visits, {
    department,
    teacher,
    search,
    group: fromDynamics ? "all" : resultGroup,
    format: reportFormatFor({ view, teacher, lessonId }),
  });
  const periodRows =
    period === "all" || fromDynamics
      ? scoped
      : scoped.filter((v) => v.date >= from && v.date <= to);
  // «Не сотрудники» (ТЗ 25.12.2026): только трое из списка «Динамики»; сервер остальным такие уроки не отдаёт.
  const nonStaffOpen = canViewDynamics && params.get("reportNonStaff") === "1";
  const selectedLesson =
    report.visits.find((v) => String(v.id) === lessonId) ||
    (canViewDynamics ? report.nonStaff.find((v) => String(v.id) === lessonId) : undefined);
  const rows = selectedLesson
    ? (selectedLesson.nonStaff ? report.nonStaff : scoped).filter(
        (v) =>
          (v.pairKey && v.pairKey === selectedLesson.pairKey) ||
          v.id === selectedLesson.id ||
          v.linkedLessonId === selectedLesson.id,
      )
    : periodRows;
  const lessons = lessonObservations(rows),
    flags = discrepancies(rows, report.visits);
  const meanScore = schoolAverage(rows);
  const teachers = report.teachers
    .filter(
      (t) =>
        (!department || t.department === department) &&
        (!search ||
          t.name
            .toLocaleLowerCase("ru")
            .includes(search.toLocaleLowerCase("ru")) ||
          t.visits.some(matchesSearch)),
    )
    .map((t) => ({
      ...t,
      rows: rows.filter((v) => v.teacherKey === t.key),
      average: schoolAverage(rows.filter((v) => v.teacherKey === t.key)),
    }));
  // Учитель, у которого за период были онлайн-уроки: в «Учителях без посещений» и «Не посещены за период»
  // он с пометкой «был онлайн-урок», его онлайн-уроки во вкладке «Онлайн-уроки».
  const onlineVisitedKeys = new Set(
    view === "online" || fromDynamics
      ? []
      : selectReportRows(report.visits, { department, format: "online" })
          .filter((v) => !v.self && (period === "all" || (v.date >= from && v.date <= to)))
          .map((v) => v.teacherKey),
  );
  const resultGroups = teacherResultGroups(teachers);
  const onlineMark = (key: string, visited: boolean) =>
    !visited && onlineVisitedKeys.has(key) ? <small className="vcr-online-mark">был онлайн-урок</small> : null;
  const teacherRows = new Map(teachers.map((t) => [t.key, t.rows]));
  const teacherResultRows = resultGroups.flatMap((group) =>
    group.rows.map((row) => ({ ...row, groupKey: group.key })),
  );
  // Нужна методическая поддержка = «Требуют внимания» (А) + «Есть уроки ниже 70» (Б) + «Наблюдатель оценил ниже баллов» (В).
  const support = attentionTeachers(teachers);
  // Сортировка живёт в адресе страницы, поэтому не сбрасывается при смене периода и фильтров.
  const sortOf = (name: string, fallback: TeacherSort) =>
    parseTeacherSort(params.get(name), fallback);
  const setSort = (name: string, fallback: TeacherSort) => (value: TeacherSort) =>
    update({ [name]: value === fallback ? null : value });
  const sortSupport = sortOf("reportSortSupport", "worst"),
    sortTop = sortOf("reportSortTop", "best"),
    sortResults = sortOf("reportSortTeachers", "best");
  const metricsByKey = new Map(
    report.teachers.map((t) => [t.key, teacherMetrics(rows.filter((v) => v.teacherKey === t.key))]),
  );
  const metricsOf = (t: { key: string }) =>
    metricsByKey.get(t.key) ?? teacherMetrics([]);
  const newKeys = new Set(
    directory.teachers
      .filter((t) => (newTeacherIds || []).includes(t.id))
      .map((t) => reportPersonKey(t.name)),
  );
  const isNewTeacher = (t: { key: string }) => newKeys.has(t.key);
  // «Нужна методическая поддержка»: группы А и Б остаются на своих местах, сортировка идёт внутри группы.
  const supportList = (["A", "B", "C"] as const).flatMap((group) =>
    sortTeachers(
      support.filter((t) => t.group === group),
      sortSupport,
      metricsOf,
      isNewTeacher,
    ),
  );
  // Группы итогов (в том числе предварительные) остаются как есть, сортировка идёт внутри группы по итогу группы.
  const sortedResultGroups = resultGroups.map((group) => ({
    ...group,
    rows: sortTeachers(
      group.rows,
      sortResults,
      metricsOf,
      isNewTeacher,
      (row) => row.percent,
    ),
  }));
  const shownResultRows = sortedResultGroups.flatMap((group) =>
    group.rows.map((row) => ({ ...row, groupKey: group.key })),
  );
  // «Критерии, требующие внимания»: блоки от самого низкого результата к высокому, без данных в конце.
  const attentionBlocks = blockPercents(rows)
    .map((block, index) => ({ name: block.name, index, percent: block.percent }))
    .sort(
      (a, b) =>
        (a.percent ?? Infinity) - (b.percent ?? Infinity) || a.index - b.index,
    );
  const attentionHasData = attentionBlocks.some((b) => b.percent != null);
  const veryHigh = veryHighTeachers(teachers);
  const topList = sortTeachers(veryHigh, sortTop, metricsOf, isNewTeacher);
  const allLessonsForLinks = lessonObservations(report.visits);
  const selfMatches = selfMatchReport(report.visits);
  // Самоанализы не сотрудников сопоставляются только с их же уроками (видят трое; в итоги не входят).
  const nonStaffSelfMatches = selfMatchReport(report.nonStaff);
  const unlinked = selfMatches
    .filter((m) => rows.some((v) => v.id === m.self.id) && !m.lesson)
    .sort((a, b) => a.self.date.localeCompare(b.self.date));
  const selfAnalyses = selfMatches
    .filter((m) => rows.some((v) => v.id === m.self.id))
    .sort((a, b) => a.self.date.localeCompare(b.self.date));
  // Сколько самоанализов однозначно привязываются к уроку того же учителя в тот же день.
  const sameDayLinkable = selfMatches.filter(
    (m) =>
      !m.lesson &&
      m.self.linkedLessonId == null &&
      allLessonsForLinks.filter(
        (o) => o.teacherKey === m.self.teacherKey && o.date === m.self.date,
      ).length === 1,
  ).length;
  const confirmLinkAll = () => {
    if (!sameDayLinkable) return;
    const words =
      sameDayLinkable % 10 === 1 && sameDayLinkable % 100 !== 11
        ? ["самоанализ", "уроку"]
        : sameDayLinkable % 10 >= 2 &&
            sameDayLinkable % 10 <= 4 &&
            (sameDayLinkable % 100 < 12 || sameDayLinkable % 100 > 14)
          ? ["самоанализа", "урокам"]
          : ["самоанализов", "урокам"];
    if (
      window.confirm(
        `Привязать ${sameDayLinkable} ${words[0]} к ${words[1]} того же учителя в тот же день?`,
      )
    )
      void saveLink({ mode: "automatic" });
  };
  const linkAllButton =
    projectId && canLinkAll ? (
      <div className={`vcr-selflink ${VCD_PDF_HIDE_CLASS}`}>
        <button
          type="button"
          disabled={linkBusy || !sameDayLinkable}
          className="vcr-action"
          onClick={confirmLinkAll}
        >
          Привязать однозначные самоанализы по учителю и дате
        </button>
      </div>
    ) : null;
  const departments = [
    ...new Set(report.teachers.map((t) => t.department)),
  ].sort((a, b) => a.localeCompare(b, "ru"));
  const unit = params.get("reportUnit") || "";
  const unitOptions = coverageUnits(directory, staffUnits);
  const showUnits = unitOptions.length > 0;
  // «Посещено учителей» и «Не посещены за период»: только очные посещения, онлайн во вкладке «Онлайн-уроки».
  const coverage = visitCoverage(offlineCoverageTeachers(report.teachers), directory, {
    from: period === "all" ? null : from,
    to: period === "all" ? null : to,
    department,
    unit,
    staffUnits,
  });
  const notVisited = coverage.notVisited.filter(
    (t) =>
      !search ||
      t.name.toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru")),
  );
  const criteria = checklist.sections
    .flatMap((s) => s.questions)
    .filter((q) =>
      lessons.some((v) => v.score.items.some((i) => i.code === (q.legacyCode ?? q.code))),
    )
    .map((q) => {
      // Пункты считаются по кодам до 4.1: домашнее задание 10.1 идёт как 3.8.
      const code = q.legacyCode ?? q.code;
      const values = lessons.flatMap((v) =>
        v.score.items.filter(
          (i) => i.code === code && i.value != null && !i.na,
        ),
      );
      const eligible = signalItems(values);
      return {
        code: code!,
        title: q.text,
        max: values[0]?.max || 0,
        value: mean(values.map((i) => i.value)),
        priority: mean(eligible.map((i) => i.value)),
        percent: mean(eligible.map((i) => (i.value! / i.max) * 100)),
        count: values.length,
        eligibleCount: eligible.length,
      };
    });
  const priorities = growthCriteria(criteria);
  // Онлайн-пункты без баллов (3.8-3.10, 5.3.1): отдельно, только по онлайн-урокам в выбранных фильтрах.
  const onlineItems = onlineItemStats(
    rows,
    new Map(responses.map((r) => [r.id, r.answers])),
    checklist.onlineSections,
  );
  const onlineItemsAnswered = onlineItems.some((i) => i.answered > 0);
  // Вкладка «Онлайн-уроки»: учителя, критерии онлайн-формы и тьюторские листы в фильтрах вкладки.
  const onlineTeachers = view === "online" ? onlineTeacherRows(rows, report.teachers) : [];
  const onlineBlocks = view === "online" ? onlineCriteriaBlocks(lessons, checklist.onlineSections) : [];
  const onlineDescriptive =
    view === "online"
      ? onlineItemStats(
          rows,
          new Map(responses.map((r) => [r.id, r.answers])),
          checklist.onlineSections,
          ONLINE_DESCRIPTIVE_CODES,
        )
      : [];
  const tutorDepartment = (r: TutorRecord) =>
    tutorLinks.lessonOf.get(r.id)?.department ||
    report.teachers.find((t) => t.key === reportPersonKey(r.teacher))?.department ||
    "";
  const tutorShown = filterTutorSheets(tutorAll, {
    from: period === "all" ? null : from,
    to: period === "all" ? null : to,
    department,
    search,
    departmentOf: tutorDepartment,
  });
  const tutorSummary = tutorCameraSummary(
    tutorShown,
    tutorQuestions.find((q) => q.code === "1.1")?.options,
  );
  const selectedTutor = tutorId ? tutorAll.find((r) => String(r.id) === tutorId) : undefined;
  // Переход из «Зон роста» сводки директора: уроки, где пункт набран не полностью, сначала самые слабые.
  const criterionQuestion = criterionCode
    ? checklist.sections
        .flatMap((s) => s.questions)
        .find((q) => (q.legacyCode ?? q.code) === criterionCode)
    : undefined;
  const byLevel = (list: ReportVisit[]) =>
    list.filter(
      (v) =>
        !level ||
        LEVELS[visitLessonLevelIndex(v)] === level,
    );
  const filteredLessons = criterionCode
    ? byLevel(lessonsWithLowItem(lessons, criterionCode))
    : byLevel(lessons).sort((a, b) => b.date.localeCompare(a.date));
  const observers = [
    ...new Set(rows.filter((v) => !v.self).map((v) => v.visitor)),
  ].map((name) => ({
    name,
    rows: rows.filter((v) => !v.self && v.visitor === name),
  }));
  const detail = Boolean(teacher || lessonId);
  const tutorOpen = view === "online" && !detail && Boolean(selectedTutor);
  // «Динамика»: своя ось времени; «Кафедра», «Подразделение» и «Поиск по ФИО» действуют, период и формат нет.
  const dynamicsArgs = () => ({
    visits: report.visits,
    teachers: report.teachers,
    directory,
    checklist,
    params: currentParams.current,
    staffUnits,
    now,
  });
  const dynamicsView =
    dynamicsTab && view === "dynamics" && !detail ? buildDynamicsView(dynamicsArgs()) : null;
  // Щелчок по ячейке учителя с несколькими уроками: список «Уроки» этого учителя за даты периода.
  const dynTeacher = params.get("dynTeacher") || "",
    dynCell = params.get("dynCell") || "";
  const dynamicsList = (() => {
    if (!dynamicsView || !dynTeacher || !dynCell) return null;
    const index = dynamicsView.periods.findIndex((p) => p.id === dynCell);
    const row = dynamicsView.rows.find((r) => r.kind === "teacher" && r.key === dynTeacher);
    if (index < 0 || !row) return null;
    const ids = new Set(row.cells[index].lessonList.map((l) => l.id));
    return {
      title: `Уроки: ${shortName(row.name)}, ${dynamicsView.periods[index].label}`,
      lessons: lessonObservations(report.visits)
        .filter((v) => ids.has(v.id))
        .sort((a, b) => a.date.localeCompare(b.date)),
    };
  })();
  const subScreen = detail || Boolean(dynamicsList) || tutorOpen;
  const openDynamicsCell = (teacherKey: string, p: DynamicsPeriod, cell: DynamicsCell) => {
    const action = dynamicsCellAction(cell);
    if (action && "lesson" in action) update({ reportLesson: String(action.lesson), reportTeacher: null });
    else if (action) update({ dynTeacher: teacherKey, dynCell: p.id });
  };
  // Карточка учителя: строка «Онлайн-уроков: N · средний итог X» со ссылкой на вкладку «Онлайн-уроки».
  const teacherOnline = (() => {
    if (!teacher || lessonId) return null;
    const own = selectReportRows(report.visits, { teacher, format: "online" }).filter(
      (v) => !v.self && (period === "all" || (v.date >= from && v.date <= to)),
    );
    const count = lessonObservations(own).length;
    if (!count) return null;
    const name = report.teachers.find((t) => t.key === teacher)?.name || own[0].teacher;
    return { count, average: schoolAverage(own), name };
  })();
  // «Динамика по модулям» в карточке учителя: та же dynamicsTable по одному учителю, без фильтров страницы.
  const teacherDynamics = (() => {
    if (!dynamicsTab || !teacher || lessonId) return null;
    const person = report.teachers.find((t) => t.key === teacher);
    if (!person) return null;
    const modules = dynamicsModules(now || new Date());
    const periods = modules.length ? modules : dynamicsMonths(now || new Date());
    return {
      periods,
      byModules: modules.length > 0,
      rows: dynamicsTeacherRows({ lessons: dynamicsLessons(report.visits), periods, teacher: person }),
    };
  })();
  const needsSupport = lessons.some(
    (v) => scorePercent(v) != null && scorePercent(v)! < 70,
  );
  const needsPreliminarySupport = lessons.some(
    (v) =>
      v.score.total == null &&
      preliminaryPercent(v) != null &&
      preliminaryPercent(v)! < 70,
  );
  /** PDF для администрации: сервер разрешил, а руководителю кафедры только по своей кафедре (по названию из справочника). */
  const reportPdfAllowed = (departmentName: string) =>
    reportPdfAllowedFor(reportPdf, directory, departmentName);
  /** «Сводка по педагогу · PDF»: только трое из списка (сервер, ТЗ 15.12.2026); руководители и замы не видят. */
  const teacherSummaryAllowed = (departmentName: string) =>
    // «Сводка по педагогу · PDF» только трём из списка «Динамики» (сервер проверяет тот же список).
    canViewDynamics && reportPdfAllowed(departmentName);
  const pdfLesson = selectedLesson
    ? lessons.find((l) => (l.observations || [l]).some((o) => o.id === selectedLesson.id)) ||
      (selectedLesson.self ? undefined : lessons[0])
    : undefined;
  const pdfTeacher = teacher ? report.teachers.find((t) => t.key === teacher) : undefined;
  const todayIso = (() => {
    const d = now || new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const currentModule = reportModuleFor(todayIso) || VISIT_DYNAMICS_MODULES[0];
  const pdfPeriodKind = params.get("pdfPeriod") || "module";
  const pdfModule =
    VISIT_DYNAMICS_MODULES.find((m) => m.from === params.get("pdfModule")) || currentModule;
  const pdfFrom = params.get("pdfFrom") || pdfModule?.from || "",
    pdfTo = params.get("pdfTo") || pdfModule?.to || "";
  const [pdfBusy, setPdfBusy] = useState(false);
  /** «Сводка по педагогу · PDF»: перед скачиванием выбор периода. */
  const [pdfPeriodOpen, setPdfPeriodOpen] = useState(false);
  async function downloadReportPdf(kind: "lesson" | "teacher") {
    setPdfBusy(true);
    setExportError("");
    try {
      if (kind === "lesson" && pdfLesson) await downloadLessonReportPdf(lessonPdfData(pdfLesson));
      if (kind === "teacher" && pdfTeacher) {
        const period =
          pdfPeriodKind === "dates"
            ? { from: pdfFrom, to: pdfTo, label: `${dateText(pdfFrom)} - ${dateText(pdfTo)}` }
            : { from: pdfModule.from, to: pdfModule.to, label: pdfModule.name };
        await downloadTeacherSummaryPdf(teacherPdfData(report.visits, pdfTeacher.key, period));
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Не удалось сформировать PDF");
    } finally {
      setPdfBusy(false);
    }
  }
  const heading = selectedLesson
    ? lessonText(selectedLesson)
    : tutorOpen
      ? "Тьюторский лист"
    : dynamicsList
      ? dynamicsList.title
    : teacher
      ? teachers.find((t) => t.key === teacher)?.name || "Карточка учителя"
      : view === "lessons" && criterionCode
        ? `Уроки с низким баллом по пункту ${criterionCode}`
        : (
          {
            summary: "Сводка",
            teachers: "Результаты учителей",
            departments: "Кафедры",
            observers: "Наблюдатели",
            criteria: "Критерии урока",
            priorities: "Зоны роста",
            support: "Нужна методическая поддержка",
            discrepancies: "Расхождения в оценках",
            unlinked: "Самоанализы без урока",
            not_visited: "Не посещены за период",
            self_analyses: "Самоанализы",
            lessons: "Уроки",
            online: "Онлайн-уроки",
            dynamics: "Динамика",
          } as Record<string, string>
        )[view] || "Сводка";
  const lessonLink = (v: ReportVisit) => (
    <button className="vcr-link" onClick={() => openLesson(v)}>
      {lessonText(v)}
    </button>
  );
  const renderLessons = (
    visits: ReportVisit[],
    itemCode = "",
    withSelf = true,
    withEdit = false,
    withTutor = false,
  ) => (
    <Table
      headers={[
        "Урок",
        "Кафедра",
        "Наблюдатель",
        ...(itemCode ? [`Балл по пункту ${itemCode}`] : []),
        "Итог",
        ...(withSelf ? ["Самоанализ"] : []),
      ]}
    >
      {visits.map((v) => {
        const self = pairedSelf(v, v.nonStaff ? report.nonStaff : report.visits);
        const candidates = (v.nonStaff ? nonStaffSelfMatches : selfMatches).some(
          (m) => !m.lesson && m.candidates.some((c) => c.id === v.id),
        );
        return (
          <tr key={v.id}>
            <td>
              {lessonLink(v)}
              {withTutor &&
                tutorLinks.sheetsFor(v).map((sheet) => (
                  <button
                    key={sheet.id}
                    type="button"
                    className="vcr-chip vcr-chip--tutor"
                    title="Тьюторский лист к этому уроку"
                    onClick={() => update({ reportTutor: String(sheet.id) })}
                  >
                    тьютор
                  </button>
                ))}
            </td>
            <td>{v.department}</td>
            <td>{shortName(v.visitor)}</td>
            {itemCode && <td>{itemScoreText(v, itemCode)}</td>}
            <td>
              <Score visit={v} />
              {withEdit && canEditRow(v) ? (
                <p className={VCD_PDF_HIDE_CLASS}>
                  <button
                    type="button"
                    className="vcr-action"
                    onClick={() => editFromList(v)}
                  >
                    Редактировать
                  </button>
                </p>
              ) : null}
            </td>
            {withSelf && (
              <td>
                {self ? (
                  <>
                    <Score visit={self} />
                    {self.linkMethod && (
                      <small>
                        {self.linkMethod === "teacher_date"
                          ? "Привязан по учителю и дате"
                          : "Связь подтверждена"}
                        {self.linkConfirmedBy
                          ? ` · ${shortName(self.linkConfirmedBy)}`
                          : ""}
                        {self.linkConfirmedAt
                          ? ` · ${dateText(self.linkConfirmedAt.slice(0, 10))}`
                          : ""}
                      </small>
                    )}
                  </>
                ) : candidates ? (
                  "Самоанализ не привязан"
                ) : (
                  "Самоанализа нет"
                )}
              </td>
            )}
          </tr>
        );
      })}
    </Table>
  );
  const renderFlags = (list: typeof flags) => (
    <Table
      headers={[
        "Тип",
        "Урок",
        "Что расходится",
        "Три пункта с наибольшей потерей баллов",
      ]}
    >
      {list.map((f) => (
        <tr key={f.key}>
          <td>
            {DISCREPANCY_NAMES[f.type]}
            {f.preliminary && <small>Предварительно</small>}
          </td>
          <td>{lessonLink(f.lesson)}</td>
          <td>
            {f.description}
            {f.direction && (
              <small className={f.direction === "ниже" ? "vcr-mismatch" : "vcr-mismatch vcr-mismatch--higher"}>
                {f.direction === "ниже" ? "⚠ " : ""}Общая оценка {f.direction} результата чек-листа
              </small>
            )}
          </td>
          <td>
            {f.participants.map((v) => (
              <p key={v.id}>
                {v.self ? "Самоанализ" : shortName(v.visitor)}:{" "}
                {losses(v).map(itemText).join("; ") || "Нет оценённых потерь"}
              </p>
            ))}
          </td>
        </tr>
      ))}
    </Table>
  );
  const renderCriteria = (list: typeof criteria, priorityOnly = false) => (
    <Table
      headers={
        priorityOnly
          ? ["Пункт", "Средний балл", "% от максимума", "Оценённых уроков"]
          : ["Пункт", "Средний балл", "Оценённых уроков"]
      }
    >
      {list.map((c) => (
        <tr key={c.code}>
          <td>
            {c.code} {c.title.replace(/\.$/, "")}
          </td>
          <td>
            {(priorityOnly ? c.priority : c.value) == null
              ? "Не оценено"
              : `${(priorityOnly ? c.priority : c.value)!.toLocaleString("ru", { maximumFractionDigits: 2 })} из ${c.max}`}
          </td>
          {priorityOnly && (
            <td>{c.percent == null ? "Не оценено" : `${displayScore(c.percent)}%`}</td>
          )}
          <td>{priorityOnly ? c.eligibleCount : c.count}</td>
        </tr>
      ))}
    </Table>
  );
  const renderOnlineItems = (list: typeof onlineItems, title: string) => (
    <section style={{ marginTop: "1.25rem" }} aria-label={title}>
      <h3>{title}</h3>
      <Table headers={["Пункт", "Вариант", "Чек-листов", "Доля"]}>
        {list.flatMap((item) =>
          item.options.map((o, index) => (
            <tr key={`${item.code}-${o.label}`}>
              <td>{index === 0 ? `${item.code} ${item.title}` : ""}</td>
              <td>{o.label}</td>
              <td>{o.count}</td>
              <td>{item.answered ? `${Math.round((o.count / item.answered) * 100)}%` : "нет ответов"}</td>
            </tr>
          )),
        )}
      </Table>
    </section>
  );
  const tutorAnswerOptions = (code: string) => tutorQuestions.find((q) => q.code === code)?.options;
  const tutorAnswerCodes = ["1.1", "1.2", "1.3", "1.4"];
  /** Тьюторский лист целиком: ответы, замечания 1.5; ссылка на чек-лист наблюдателя, если урок найден. */
  const renderTutorSheet = (r: TutorRecord, withLessonLink: boolean) => {
    const lesson = tutorLinks.lessonOf.get(r.id);
    return (
      <section className="vcr-panel vcr-tutor-sheet" key={r.id} aria-label="Тьюторский лист">
        <h3>
          Тьюторский лист · {dateText(r.date)} · {r.className} · {r.subject}
        </h3>
        <p>
          Учитель: {r.teacher || "не указан"} · Тьютор: {r.tutor || "не указан"}
          {r.format ? ` · ${r.format}` : ""}
        </p>
        {withLessonLink &&
          (lesson ? (
            <p>
              <button
                type="button"
                className="vcr-link"
                onClick={() => update({ reportLesson: String(lesson.id), reportTutor: null })}
              >
                Чек-лист наблюдателя по этому уроку
              </button>
            </p>
          ) : (
            <p className="vcr-note">Онлайн-урок с тем же учителем, датой и классом не найден.</p>
          ))}
        <dl className="vcr-evidence">
          {r.score.items.map((i) => (
            <div key={i.code}>
              <dt>
                {i.code} {i.title}
              </dt>
              <dd>{i.answer || "Нет ответа"}</dd>
            </div>
          ))}
          <div>
            <dt>1.5 Замечания</dt>
            <dd>{r.remarks || "Замечаний нет"}</dd>
          </div>
        </dl>
        {r.recordLink && (
          <p>
            <a href={r.recordLink} target="_blank" rel="noreferrer">
              Запись урока
            </a>
          </p>
        )}
      </section>
    );
  };
  const renderTutorTable = (list: TutorRecord[]) => (
    <Table
      headers={["Дата урока", "Класс", "Предмет", "Учитель", "Тьютор", ...tutorAnswerCodes, "Замечания"]}
    >
      {list.map((r) => (
        <tr
          key={r.id}
          className="vcr-row-link"
          tabIndex={0}
          onClick={() => update({ reportTutor: String(r.id) })}
          onKeyDown={(e) => {
            if (e.key === "Enter") update({ reportTutor: String(r.id) });
          }}
        >
          <td>
            <button type="button" className="vcr-link" onClick={() => update({ reportTutor: String(r.id) })}>
              {dateText(r.date)}
            </button>
          </td>
          <td>{r.className}</td>
          <td>{r.subject}</td>
          <td>{r.teacher ? shortName(r.teacher) : "не указан"}</td>
          <td>{r.tutor ? shortName(r.tutor) : ""}</td>
          {tutorAnswerCodes.map((code) => {
            const item = r.score.items.find((i) => i.code === code);
            return (
              <td key={code} title={item?.answer}>
                {item?.answer ? tutorShortAnswer(code, item.answer, tutorAnswerOptions(code)) : "нет ответа"}
              </td>
            );
          })}
          <td>{r.remarks ? <span title={r.remarks} aria-label="Есть замечания">💬</span> : ""}</td>
        </tr>
      ))}
    </Table>
  );
  const renderOnline = () => (
    <>
      {onlineSection === "lessons" ? (
        filteredLessons.length ? (
          renderLessons(paged(filteredLessons), "", true, true, true)
        ) : (
          <Empty />
        )
      ) : onlineSection === "teachers" ? (
        onlineTeachers.length ? (
          <Table
            headers={[
              "Учитель",
              "Кафедра",
              "Онлайн-уроков",
              "Средний итог",
              "Самая низкая оценка наблюдателя",
            ]}
          >
            {paged(onlineTeachers).map((t) => (
              <tr key={t.key}>
                <td>
                  <button className="vcr-link" onClick={() => update({ reportTeacher: t.key })}>
                    {shortName(t.name)}
                  </button>
                </td>
                <td>{t.department}</td>
                <td>{t.lessons}</td>
                <td>
                  {t.average == null ? (
                    "Нет полных итогов"
                  ) : (
                    <ScoreLevel text={`${displayScore(t.average)} из 100`} percent={t.average} />
                  )}
                </td>
                <td>{t.lowest ? `${t.lowest.label} · ${dateText(t.lowest.date)}` : "нет оценки"}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty />
        )
      ) : onlineSection === "criteria" ? (
        <>
          {onlineBlocks.length ? (
            <Table headers={["Пункт", "Средний балл", "Оценённых уроков"]}>
              {onlineBlocks.map((block) => (
                <Fragment key={block.code}>
                  <tr className="vcr-group-row">
                    <th colSpan={3} scope="colgroup">
                      {block.code}. {block.title}
                    </th>
                  </tr>
                  {block.items.map((c) => (
                    <tr key={c.code}>
                      <td>
                        {c.code} {c.title.replace(/\.$/, "")}
                      </td>
                      <td>
                        {c.value == null
                          ? "Не оценено"
                          : `${c.value.toLocaleString("ru", { maximumFractionDigits: 2 })} из ${c.max}`}
                      </td>
                      <td>{c.count}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </Table>
          ) : (
            <Empty />
          )}
          <p className="vcr-note">
            Только чек-листы, заполненные по онлайн-форме. Пункт 10.1 (домашнее задание) учитывается только
            на русском языке, математике и английском языке, как в форме.
          </p>
          {onlineDescriptive.some((i) => i.answered > 0) &&
            renderOnlineItems(onlineDescriptive, "Неоцениваемые пункты онлайн-чек-листа")}
        </>
      ) : tutorSource === null ? (
        <p className="vcr-note">Тьюторские листы недоступны: их видит только группа аналитики посещений.</p>
      ) : tutorSource === undefined ? (
        <p className="vcr-note">Загружаем тьюторские листы…</p>
      ) : (
        <>
          <div className="vcr-metrics">
            <div className="vcr-metric">
              <strong>{tutorSummary.total}</strong>
              <span>Тьюторских листов</span>
            </div>
            <div className="vcr-metric">
              <strong>{tutorSummary.on}</strong>
              <span>Камеры включены у всех / большинства</span>
            </div>
            <div className="vcr-metric">
              <strong>{tutorSummary.partly}</strong>
              <span>Камеры включены частично</span>
            </div>
            <div className="vcr-metric">
              <strong>{tutorSummary.off}</strong>
              <span>Камеры выключены у большинства / у всех</span>
            </div>
          </div>
          {tutorShown.length ? renderTutorTable(paged(tutorShown)) : <Empty />}
        </>
      )}
    </>
  );
  const renderSupport = (list: typeof support) => (
    <Table
      fit
      headers={[
        "Учитель",
        "Кафедра",
        "Средний итог",
        "Повторяемость",
        "Уроки, требующие поддержки",
      ]}
    >
      {list.map((t, index) => (
        <Fragment key={t.key}>
          {(index === 0 || list[index - 1].group !== t.group) && (
            <tr className="vcr-group-row">
              <th colSpan={5} scope="colgroup">
                {ATTENTION_GROUP_NAMES[t.group]} ·{" "}
                {support.filter((s) => s.group === t.group).length}
              </th>
            </tr>
          )}
          <tr>
            <td>
              <button
                className="vcr-link"
                onClick={() =>
                  update({ reportTeacher: t.key, reportLesson: null })
                }
              >
                {shortName(t.name)}
              </button>
            </td>
            <td>{t.department}</td>
            <td>
              <TeacherLevels
                text={t.average != null ? `${displayScore(t.average)} из 100` : null}
                percent={t.average}
                rows={t.rows}
              />
            </td>
            <td>
              {t.repeat}
              <small>{t.reasonText}</small>
            </td>
            <td>
              {lessonObservations(t.rows)
                // Урок ниже 50 или 70 по баллам, по оценке наблюдателя или по ограничителю (lessonAttention).
                .map((v) => ({ v, a: lessonAttention(v) }))
                .filter(({ a }) => a.below70 || a.below50)
                .sort(
                  (x, y) =>
                    Number(y.a.below50) - Number(x.a.below50) ||
                    (scorePercent(x.v) ?? 101) - (scorePercent(y.v) ?? 101),
                )
                .map(({ v }) => v)
                .slice(0, 1)
                .map((v) => (
                  <p key={v.id}>
                    <button className="vcr-link" onClick={() => openLesson(v)}>
                      {dateText(v.date)} · {v.subject} · {v.className}
                    </button>
                  </p>
                ))}
              {t.below70 > 1 && (
                <button
                  className="vcr-link"
                  onClick={() =>
                    update({ reportTeacher: t.key, reportLesson: null })
                  }
                >
                  Все уроки учителя →
                </button>
              )}
            </td>
          </tr>
        </Fragment>
      ))}
    </Table>
  );
  const renderTop = (list: typeof topList) => (
    <Table
      fit
      headers={["Учитель", "Кафедра", "Средний итог", "Полных уроков"]}
    >
      {list.map((t) => (
        <tr key={t.key}>
          <td>
            <button
              className="vcr-link"
              onClick={() => update({ reportTeacher: t.key, reportLesson: null })}
            >
              {shortName(t.name)}
            </button>
          </td>
          <td>{t.department}</td>
          <td>
            <TeacherLevels
              text={`${displayScore(t.average)} из 100`}
              percent={t.average}
              rows={t.rows}
            />
          </td>
          <td>
            {t.fullLessons}
            {t.single && <small>единичный результат</small>}
          </td>
        </tr>
      ))}
    </Table>
  );
  const renderUnlinked = (list: typeof unlinked) => (
    <Table
      headers={["Учитель", "Дата · класс · предмет", "Причина", "Кандидаты"]}
    >
      {list.map((m) => (
        <tr key={m.self.id}>
          <td>{shortName(m.self.teacher)}</td>
          <td>
            {dateText(m.self.date)} · {m.self.className} · {m.self.subject}
          </td>
          <td>
            <div>{m.reason}</div>
            {projectId && (
              <label className="vcr-reason__pick">
                Выбрать урок{" "}
                <select
                  disabled={linkBusy}
                  value=""
                  onChange={(e) => {
                    if (e.target.value)
                      void saveLink({
                        self_response_id: m.self.id,
                        lesson_response_id: Number(e.target.value),
                      });
                  }}
                >
                  <option value="">Не выбран</option>
                  {allLessonsForLinks
                    .filter((v) => v.teacherKey === m.self.teacherKey)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {lessonText(v)}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </td>
          <td>
            {m.candidates.map((c) => {
              const v = report.visits.find((v) => v.id === c.id);
              return v ? <p key={c.id}>{lessonLink(v)}</p> : null;
            })}
          </td>
        </tr>
      ))}
    </Table>
  );
  const renderSelfAnalyses = (list: typeof selfAnalyses) => (
    <Table headers={["Учитель", "Дата · класс · предмет", "Урок"]}>
      {list.map((m) => (
        <tr key={m.self.id}>
          <td>{shortName(m.self.teacher)}</td>
          <td>
            {dateText(m.self.date)} · {m.self.className} · {m.self.subject}
          </td>
          <td>{m.lesson ? lessonLink(m.lesson) : "Не привязан к уроку"}</td>
        </tr>
      ))}
    </Table>
  );
  const renderNotVisited = (list: typeof notVisited) => (
    <>
      <p>
        Посещено {coverage.visited} из {coverage.total} · не посещены{" "}
        {coverage.notVisited.length}
      </p>
      {list.length ? (
        <Table
          headers={[
            "Учитель",
            "Кафедра",
            ...(showUnits ? ["Подразделение"] : []),
          ]}
        >
          {list.map((t) => (
            <tr key={t.key}>
              <td>
                {t.name}
                {t.selfOnly && <small>есть самоанализ, посещения нет</small>}
                {onlineMark(t.key, false)}
              </td>
              <td>{t.department}</td>
              {showUnits && (
                <td>{t.units.length ? t.units.join(", ") : UNIT_NOT_DEFINED}</td>
              )}
            </tr>
          ))}
        </Table>
      ) : (
        <Empty />
      )}
    </>
  );
  const total = detail || tutorOpen
    ? 0
    : view === "online"
      ? onlineSection === "teachers"
        ? onlineTeachers.length
        : onlineSection === "tutor"
          ? tutorShown.length
          : onlineSection === "criteria"
            ? 0
            : filteredLessons.length
    : view === "teachers"
      ? teacherResultRows.length
      : view === "departments"
        ? departments.length
        : view === "observers"
          ? observers.length
          : view === "criteria"
            ? criteria.length
            : view === "priorities"
              ? priorities.length
              : view === "support"
                ? support.length
                : view === "discrepancies"
                  ? flags.length
                  : view === "unlinked"
                    ? unlinked.length
                    : view === "not_visited"
                      ? notVisited.length
                      : view === "self_analyses"
                        ? selfAnalyses.length
                        : filteredLessons.length;
  const pages = size === "all" ? 1 : Math.max(1, Math.ceil(total / size)),
    currentPage = Math.min(page, pages);
  const paged = <T,>(list: T[]) => pageRows(list, currentPage, size);
  const firstResultGroupKey = sortedResultGroups.find((group) =>
    paged(shownResultRows).some((row) => row.groupKey === group.key),
  )?.key;
  const pagination =
    !detail &&
    !tutorOpen &&
    view !== "summary" &&
    view !== "dynamics" &&
    !(view === "online" && onlineSection === "criteria") ? (
      <div className="vcr-pagination">
        <button
          disabled={currentPage <= 1}
          onClick={() => update({ reportPage: String(currentPage - 1) })}
        >
          ← Назад
        </button>
        {Array.from({ length: pages }, (_, i) => i + 1)
          .filter(
            (n) => n === 1 || n === pages || Math.abs(n - currentPage) <= 2,
          )
          .map((n, i, ns) => (
            <span key={n}>
              {i > 0 && n - ns[i - 1] > 1 ? " … " : null}
              <button
                aria-current={n === currentPage ? "page" : undefined}
                onClick={() => update({ reportPage: String(n) })}
              >
                {n}
              </button>
            </span>
          ))}
        <button
          disabled={currentPage >= pages}
          onClick={() => update({ reportPage: String(currentPage + 1) })}
        >
          Далее →
        </button>
        <label>
          Строк на странице{" "}
          <select
            value={size}
            onChange={(e) => update({ reportSize: e.target.value })}
          >
            <option value="20">20</option>
            <option value="50">50</option>
            <option value="100">100</option>
            {size === "all" && <option value="all">Все</option>}
          </select>
        </label>
        <span>
          {total} {pluralRu(total, ["строка", "строки", "строк"])}
        </span>
      </div>
    ) : null;
  async function exportExcel() {
    setExportError("");
    try {
      const XLSX = await import("xlsx");
      const book = XLSX.utils.book_new();
      const sheet = (name: string, data: Record<string, unknown>[]) =>
        XLSX.utils.book_append_sheet(
          book,
          XLSX.utils.json_to_sheet(data),
          name,
        );
      sheet(
        "Уроки",
        lessons.map((v) => ({
          ID: v.id,
          Учитель: v.teacher,
          Дата: v.date,
          Предмет: v.subject,
          Класс: v.className,
          Формат: v.online ? "Онлайн" : "Очно",
          "Просмотр записи": v.recording ? "да" : "",
          Итог: v.score.total,
          Максимум: v.score.max,
          Доля: scorePercent(v),
          Статус: v.score.total == null ? "Предварительно" : "Полный",
          "Уровень по баллам":
            LEVELS[levelIndex(scorePercent(v) ?? preliminaryPercent(v))] ?? "",
          // Как плашка урока и PDF: самая низкая оценка, в скобках все, если они разные; без оценки пусто.
          "Оценка наблюдателя": observerLessonCell(v),
          "Уровень урока": LEVELS[visitLessonLevelIndex(v)] ?? "",
          "Уровень ограничен": levelLimitCodes(v).join(", "),
          Расхождение: mismatchText(v),
        })),
      );
      sheet(
        "Нужна методическая поддержка",
        support.map((t) => ({
          Учитель: t.name,
          Кафедра: t.department,
          Среднее: t.average,
          Группа: ATTENTION_GROUP_NAMES[t.group],
          Повторяемость: t.repeat,
          Причина: t.reasonText,
          Наблюдатель: observerLevel(t.rows)?.label ?? "нет оценки",
        })),
      );
      sheet(
        "Расхождения",
        flags.map((f) => ({
          Тип: DISCREPANCY_NAMES[f.type],
          Урок: f.lesson.id,
          Записи: f.participants.map((v) => v.id).join(", "),
          Основание: f.description,
          Предварительно: f.preliminary,
        })),
      );
      sheet(
        "Сверка",
        rows.flatMap((v) =>
          v.score.items.map((i) => ({
            ID: v.id,
            Учитель: v.teacher,
            Наблюдатель: v.visitor,
            Самоанализ: v.self,
            Формат: v.self ? "" : v.online ? "Онлайн" : "Очно",
            "Просмотр записи": v.recording ? "да" : "",
            Пункт: i.code,
            Балл: i.value,
            Максимум: i.max,
            Статус: i.status,
            Метод: i.method,
            Правило: i.ruleId,
            Изменено: v.editedAt ? editedAtText(v.editedAt) : "",
          })),
        ),
      );
      sheet(
        "Выводы",
        rows.map((v) => ({
          ID: v.id,
          Учитель: v.teacher,
          Дата: v.date,
          Наблюдатель: v.visitor,
          Формат: v.self ? "" : v.online ? "Онлайн" : "Очно",
          "Просмотр записи": v.recording ? "да" : "",
          // Каждый чек-лист: оценка наблюдателя (12.1 / 10.1 / онлайн 11.1) и уровни.
          "Оценка наблюдателя": v.self ? "" : v.ratingMapped,
          "Уровень по баллам":
            LEVELS[levelIndex(scorePercent(v) ?? preliminaryPercent(v))] ?? "",
          "Уровень с учётом ограничителя": LEVELS[effectiveLevelIndex(v)] ?? "",
          "Сработавшие пункты": levelLimitCodes(v).join(", "),
          Расхождение: mismatchText(v),
          "Общие выводы": v.feedback,
          "Что я возьму с собой": v.practice === v.feedback ? "" : v.practice,
          Изменено: v.editedAt ? editedAtText(v.editedAt) : "",
        })),
      );
      sheet(
        "Критерии урока",
        criteria.map((c) => ({
          Пункт: c.code,
          Название: c.title,
          Среднее: c.value,
          Максимум: c.max,
          Уроков: c.count,
        })),
      );
      if (onlineItemsAnswered)
        sheet(
          "Онлайн-пункты",
          onlineItems.flatMap((item) =>
            item.options.map((o) => ({
              Пункт: item.code,
              Название: item.title,
              Вариант: o.label,
              "Чек-листов": o.count,
              "Онлайн-чек-листов с ответом": item.answered,
            })),
          ),
        );
      sheet(
        "Результаты учителей",
        teacherResultRows.map((t) => ({
          Учитель: t.name,
          Кафедра: t.department,
          Группа: t.groupKey,
          Место: t.rank,
          Среднее: t.value,
          Максимум: t.maximum,
          Доля: t.percent,
          Уроков: t.count,
        })),
      );
      sheet(
        "Связи самоанализов",
        links.map((l) => ({
          Самоанализ: l.self_response_id,
          Урок: l.lesson_response_id,
          Способ: l.method,
          Подтвердил: l.confirmed_by_label || l.confirmed_by,
          Дата: l.confirmed_at,
        })),
      );
      if (dynamicsTab) {
        // «Динамика»: строки как на экране в выбранном режиме; по блокам: учитель × блок × период.
        const dyn = buildDynamicsView(dynamicsArgs());
        sheet(
          "Динамика",
          dyn.rows.map((row) => {
            const out: Record<string, unknown> = {
              [dyn.selection.mode === "departments" ? "Кафедра" : "Учитель"]: row.name,
            };
            row.cells.forEach((cell, i) => {
              const label = periodLabel(dyn.periods[i]);
              out[`${label}, %`] = cell.percent == null ? "" : Math.round(cell.percent);
              out[`${label}, уроков`] = cell.lessons;
            });
            out["К старту"] = row.change ?? (row.periodsWithLessons === 1 ? "один период" : "");
            return out;
          }),
        );
        const byBlock: Record<string, unknown>[] = [];
        // Учителя как на экране: с учётом «Кафедры», «Подразделения» и «Поиска по ФИО».
        const teacherList = report.teachers.filter((t) => dyn.teacherKeys.has(t.key));
        const lessonsOf = new Map<string, typeof dyn.lessons>();
        for (const l of dyn.lessons) lessonsOf.set(l.teacherKey, [...(lessonsOf.get(l.teacherKey) || []), l]);
        for (const t of [...teacherList].sort(
          (a, b) => a.department.localeCompare(b.department, "ru") || a.name.localeCompare(b.name, "ru"),
        ))
          for (const [index, block] of SECTION_NAMES.entries())
            for (const p of dyn.periods) {
              const values = (lessonsOf.get(t.key) || [])
                .filter((l) => l.date >= p.from && l.date <= p.to)
                .map((l) => l.blocks[index])
                .filter((v): v is number => v != null);
              byBlock.push({
                Учитель: t.name,
                Кафедра: t.department,
                Блок: `${index + 1}. ${block}`,
                Период: periodLabel(p),
                "%": values.length ? Math.round(mean(values)!) : "",
                Уроков: values.length,
              });
            }
        sheet("Динамика по блокам", byBlock);
        // «Отправка отчётов» (ТЗ 15.12.2026): только трое из списка «Динамики»; журнал отправок с сервера.
        let reportsLog: LessonReportsSection | null = null;
        if (canViewDynamics) try {
          reportsLog = await getLessonReportsSection();
        } catch {
          reportsLog = null;
        }
        if (reportsLog) {
          const log = reportsLog;
          sheet(
            "Отправка отчётов",
            departmentReportLessons(report.visits).map((lesson) => {
              const key = lessonReportKey(lesson);
              const stored = log.lessons[key];
              const last = stored?.deliveries[stored.deliveries.length - 1];
              return {
                Дата: lesson.date,
                Учитель: lesson.teacher,
                Класс: lesson.className,
                Предмет: lesson.subject,
                Кафедра: lesson.department,
                Статус: lessonReportStatus(stored, lessonReportFingerprint(lessonReportIds(lesson), responses)),
                Отправил: last?.sent_by_name || "",
                "Когда отправлен": last?.sent_at ? last.sent_at.slice(0, 16).replace("T", " ") : "",
                Версия: last?.version ?? "",
                Формат: last ? teacherReportFormatLabel(last.format) : "",
                "Открыт учителем": last?.opened_at ? last.opened_at.slice(0, 16).replace("T", " ") : last ? "нет" : "",
              };
            }),
          );
        }
      }
      // Только для троих: уроки не сотрудников, с баллами по пунктам и выводами (ТЗ 25.12.2026).
      if (canViewDynamics) sheet("Не сотрудники", nonStaffSheetRows(report.nonStaff));
      // Только для троих (как «Динамика»): уроки, где учитель не нашёлся в справочнике (Ира, 21.12.2026).
      if (canViewDynamics)
        sheet(
          "Нет в справочнике",
          unmatchedTeacherVisits(report.visits).map((v) => ({
            ID: v.id,
            Дата: v.date,
            "Как записано": v.teacherWritten || v.teacher,
            Кафедра: v.department,
            Наблюдатель: v.visitor,
            Формат: v.online ? "Онлайн" : "Очно",
          })),
        );
      XLSX.writeFile(book, "Пульс_аналитика.xlsx");
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : "Не удалось сформировать Excel",
      );
    }
  }
  /** Выгрузка вкладки «Онлайн-уроки»: четыре листа, без картинок. */
  async function exportOnlineExcel() {
    setExportError("");
    try {
      const XLSX = await import("xlsx");
      const book = XLSX.utils.book_new();
      const sheet = (name: string, data: Record<string, unknown>[]) =>
        XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), name);
      sheet(
        "Онлайн-уроки",
        filteredLessons.map((v) => ({
          ID: v.id,
          Учитель: v.teacher,
          Кафедра: v.department,
          Дата: v.date,
          Предмет: v.subject,
          Класс: v.className,
          Наблюдатель: v.visitor,
          "Просмотр записи": v.recording ? "да" : "",
          Итог: v.score.total,
          Максимум: v.score.max,
          Доля: scorePercent(v),
          Статус: v.score.total == null ? "Предварительно" : "Полный",
          "Уровень по баллам": LEVELS[levelIndex(scorePercent(v) ?? preliminaryPercent(v))] ?? "",
          "Оценка наблюдателя": LEVELS[observerRatingIndex(v.rating)] ?? "",
          Расхождение: mismatchText(v),
          "Тьюторский лист": tutorLinks.sheetsFor(v).length ? "есть" : "",
        })),
      );
      sheet(
        "Онлайн-учителя",
        onlineTeachers.map((t) => ({
          Учитель: t.name,
          Кафедра: t.department,
          "Онлайн-уроков": t.lessons,
          "Средний итог, %": t.average == null ? "" : Math.round(t.average * 10) / 10,
          "Уровень по баллам": t.average == null ? "" : LEVELS[levelIndex(t.average)] ?? "",
          "Самая низкая оценка наблюдателя": t.lowest?.label ?? "",
          "Дата урока с самой низкой оценкой": t.lowest?.date ?? "",
        })),
      );
      sheet("Онлайн-критерии", [
        ...onlineBlocks.flatMap((block) =>
          block.items.map((c) => ({
            Блок: `${block.code}. ${block.title}`,
            Пункт: c.code,
            Название: c.title,
            Среднее: c.value == null ? "" : Math.round(c.value * 100) / 100,
            Максимум: c.max,
            Уроков: c.count,
            Вариант: "",
            "Чек-листов": "",
          })),
        ),
        ...onlineDescriptive.flatMap((item) =>
          item.options.map((o) => ({
            Блок: "Неоцениваемые пункты",
            Пункт: item.code,
            Название: item.title,
            Среднее: "",
            Максимум: "",
            Уроков: item.answered,
            Вариант: o.label,
            "Чек-листов": o.count,
          })),
        ),
      ]);
      sheet(
        "Тьюторские листы",
        tutorShown.map((r) => ({
          "Дата урока": r.date,
          Класс: r.className,
          Предмет: r.subject,
          Учитель: r.teacher,
          Тьютор: r.tutor,
          Формат: r.format,
          ...Object.fromEntries(
            tutorAnswerCodes.map((code) => [code, r.score.items.find((i) => i.code === code)?.answer ?? ""]),
          ),
          "1.5 Замечания": r.remarks,
          "Урок наблюдателя": tutorLinks.lessonOf.get(r.id)?.id ?? "",
        })),
      );
      XLSX.writeFile(book, "Пульс_онлайн-уроки.xlsx");
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Не удалось сформировать Excel");
    }
  }
  if (isDirectorSummaryShown(directorScreen, params.get("screen")))
    return (
      <DirectorSummary
        report={report}
        directory={directory}
        staffUnits={staffUnits}
        newTeacherIds={newTeacherIds}
        onSaveNewTeachers={onSaveNewTeachers}
        analyticsPath={analyticsPath}
      />
    );
  const excelButton = (
    <button
      type="button"
      className="vcr-action vcr-action--primary"
      onClick={() => void (view === "online" && !detail ? exportOnlineExcel() : exportExcel())}
    >
      Скачать Excel · все строки
    </button>
  );
  if (nonStaffOpen && !detail) {
    const people = nonStaffPeople(report.nonStaff);
    return (
      <div className="vcr-dashboard">
        <header className="vcr-header">
          <div className="vcr-header__title">
            <h2>Не сотрудники</h2>
          </div>
          <div className="vcr-header__actions">
            {excelButton}
            <button type="button" className="vcr-action" onClick={() => update({ reportNonStaff: null })}>
              ← К аналитике
            </button>
          </div>
        </header>
        {exportError && <p role="alert">{exportError}</p>}
        <p className="vcr-chart-legend">
          Уроки практикантов и стажёров. Они не входят в «Сводку», «Результаты учителей», «Динамику», группы
          поддержки и Excel кафедр. Список видят трое.
        </p>
        {people.length === 0 ? (
          <p className="vcr-empty">Уроков не сотрудников нет.</p>
        ) : (
          people.map((p) => (
            <section key={p.name} className="vcr-panel" aria-label={p.name}>
              <h3>{p.name}</h3>
              <Table headers={["Урок", "Наблюдатель", "Итог", "Уровень урока"]} fit>
                {p.lessons.map((v) => (
                  <tr key={v.id}>
                    <td>{lessonLink(v)}</td>
                    <td>{v.visitor}</td>
                    <td>{nonStaffScoreText(v)}</td>
                    <td>{LEVELS[visitLessonLevelIndex(v)] ?? ""}</td>
                  </tr>
                ))}
              </Table>
              {p.self > 0 && <p className="vcr-chart-legend">Самоанализов: {p.self}</p>}
            </section>
          ))
        )}
      </div>
    );
  }
  return (
    <div className="vcr-dashboard">
      <header className={`vcr-header${subScreen ? "" : " vcr-header--compact"}`}>
        <div className="vcr-header__title">
          <h2>{heading}</h2>
          {detail && needsSupport && (
            <span className="vcr-chip vcr-chip--support">
              Нужна методическая поддержка
            </span>
          )}
          {detail && needsPreliminarySupport && (
            <span className="vcr-chip vcr-chip--preliminary">
              Предварительно: нужна поддержка
            </span>
          )}
        </div>
        {subScreen && (
          <div className="vcr-header__actions">
            {pdfLesson && reportPdfAllowed(pdfLesson.department) && (
              <button
                type="button"
                className="vcr-action"
                disabled={pdfBusy}
                onClick={() => void downloadReportPdf("lesson")}
              >
                {pdfBusy ? "Готовим PDF…" : "Отчёт по уроку · PDF"}
              </button>
            )}
            {!selectedLesson && pdfTeacher && teacherSummaryAllowed(pdfTeacher.department) && (
              <button
                type="button"
                className="vcr-action"
                aria-expanded={pdfPeriodOpen}
                onClick={() => setPdfPeriodOpen((open) => !open)}
              >
                Сводка по педагогу · PDF
              </button>
            )}
            {/* Карточка урока не сотрудника: общая выгрузка положила бы его в «Уроки» и «Сверку»; лист есть в списке. */}
            {!selectedLesson?.nonStaff && excelButton}
            <button
              type="button"
              className="vcr-action"
              onClick={() =>
                // Возврат на ту же вкладку в том же состоянии: параметры таблицы «Динамики» не сбрасываются.
                update(
                  detail
                    ? { reportTeacher: null, reportLesson: null }
                    : tutorOpen
                      ? { reportTutor: null }
                      : { dynTeacher: null, dynCell: null },
                )
              }
            >
              ← К списку
            </button>
          </div>
        )}
      </header>
      {!selectedLesson && pdfTeacher && pdfPeriodOpen && teacherSummaryAllowed(pdfTeacher.department) && (
        <div className="vcr-filters" aria-label="Сводка по педагогу в PDF">
          <label>
            Период сводки{" "}
            <select
              value={pdfPeriodKind === "dates" ? "dates" : pdfModule.from}
              onChange={(e) =>
                e.target.value === "dates"
                  ? update({ pdfPeriod: "dates", pdfFrom: pdfModule.from, pdfTo: pdfModule.to })
                  : update({ pdfPeriod: null, pdfModule: e.target.value, pdfFrom: null, pdfTo: null })
              }
            >
              {VISIT_DYNAMICS_MODULES.map((m) => (
                <option key={m.from} value={m.from}>
                  {m.name}
                  {m.from === currentModule?.from ? " (текущий)" : ""}
                </option>
              ))}
              <option value="dates">Даты с … по …</option>
            </select>
          </label>
          {pdfPeriodKind === "dates" && (
            <>
              <label>
                С <DateField value={pdfFrom} onChange={(iso) => update({ pdfFrom: iso })} />
              </label>
              <label>
                По <DateField value={pdfTo} onChange={(iso) => update({ pdfTo: iso })} />
              </label>
            </>
          )}
          <button
            type="button"
            className="vcr-action"
            disabled={pdfBusy || (pdfPeriodKind === "dates" && (!pdfFrom || !pdfTo || pdfFrom > pdfTo))}
            onClick={() => void downloadReportPdf("teacher")}
          >
            {pdfBusy ? "Готовим PDF…" : "Скачать"}
          </button>
        </div>
      )}
      {exportError && <p role="alert">{exportError}</p>}
      {linkError && <p role="alert">{linkError}</p>}
      {!subScreen && (
        <>
          <div className="vcr-navbar">
            <nav className="vcr-navigation" aria-label="Разделы аналитики">
              {reportNavViews(dynamicsTab).map(([id, name]) => (
                <button
                  key={id}
                  aria-current={view === id ? "page" : undefined}
                  onClick={() =>
                    update({
                      reportView: id,
                      reportLevel: null,
                      reportCriterion: null,
                      dynTeacher: null,
                      dynCell: null,
                    })
                  }
                >
                  {name}
                </button>
              ))}
            </nav>
            {excelButton}
          </div>
          <div className="vcr-filters">
            {!dynamicsView && (
            <label>
              Период{" "}
              <select
                value={period}
                onChange={(e) =>
                  update({ reportPeriod: e.target.value, reportLevel: null })
                }
              >
                <option value="week">Последняя завершённая неделя</option>
                <option value="all">За всё время</option>
                <option value="custom">Выбрать даты</option>
              </select>
            </label>
            )}
            {!dynamicsView && period === "custom" && (
              <>
                <label>
                  С{" "}
                  <DateField
                    value={from}
                    onChange={(iso) => update({ reportFrom: iso })}
                  />
                </label>
                <label>
                  По{" "}
                  <DateField
                    value={to}
                    onChange={(iso) => update({ reportTo: iso })}
                  />
                </label>
              </>
            )}
            <label>
              Кафедра{" "}
              <select
                value={dynamicsView ? dynamicsView.selection.department : department}
                onChange={(e) => update({ reportDepartment: e.target.value })}
              >
                <option value="">Все кафедры</option>
                {(dynamicsView ? dynamicsView.departments : departments).map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            {showUnits && (
              <label>
                Подразделение{" "}
                <select
                  value={unit}
                  onChange={(e) => update({ reportUnit: e.target.value })}
                >
                  <option value="">Все подразделения</option>
                  {unitOptions.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                  <option value={UNIT_FILTER_NOT_DEFINED}>
                    {UNIT_NOT_DEFINED}
                  </option>
                </select>
              </label>
            )}
            {!dynamicsView && (
            <label>
              Тип итога{" "}
              <select
                value={resultGroup}
                onChange={(e) => update({ reportGroup: e.target.value })}
              >
                <option value="all">Все типы</option>
                <option value="full">Полные из 100</option>
                <option value="reduced">С уменьшенным максимумом</option>
                <option value="preliminary">Предварительные</option>
              </select>
            </label>
            )}
            <label>
              Поиск по ФИО{" "}
              <input
                type="search"
                value={search}
                onChange={(e) => update({ reportSearch: e.target.value })}
              />
            </label>
          </div>
          {view === "online" && (
            <div className="vcr-dyn-controls">
              <div className="vcr-dyn-switch" role="group" aria-label="Разделы онлайн-уроков">
                {ONLINE_SECTIONS.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={onlineSection === id}
                    onClick={() => update({ onlineSection: id === "lessons" ? null : id })}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {!detail && view === "summary" ? (
        <>
          <nav className="vcr-contents" aria-label="Оглавление">
            <span className="vcr-contents__label">Перейти к разделу:</span>
            {(
              [
                ["support", "Нужна методическая поддержка", support.length],
                ["top", "Очень высокий уровень", veryHigh.length],
                ["charts", "Уроки по уровням", lessons.length],
                [
                  "attention",
                  "Критерии, требующие внимания",
                  attentionHasData ? SECTION_NAMES.length : 0,
                ],
                ["priorities", "Зоны роста", priorities.length],
                [
                  "discrepancies",
                  "Расхождения в оценках",
                  new Set(flags.map((f) => f.lesson.id)).size,
                ],
                ["unlinked", "Самоанализы без урока", unlinked.length],
              ] as [string, string, number | null][]
            ).map(([id, name, count]) => (
              <a key={id} href={`#vcr-${id}`}>
                <span>{name}</span>
                {count != null && (
                  <span
                    className={`vcr-contents__count${count === 0 ? " vcr-contents__count--zero" : ""}`}
                  >
                    {count}
                  </span>
                )}
              </a>
            ))}
          </nav>
          <div className="vcr-metrics">
            <button
              type="button"
              className="vcr-metric vcr-metric--link"
              onClick={() => openView("teachers")}
            >
              <strong>
                {meanScore == null
                  ? "Нет полных итогов"
                  : `${displayScore(meanScore)} из 100`}
              </strong>
              <span>Средний итог гимназии</span>
              <Badge percent={meanScore} />
            </button>
            <button
              type="button"
              className="vcr-metric vcr-metric--link"
              onClick={() => openView("lessons")}
            >
              <strong>{lessons.length}</strong>
              <span>Уникальных уроков</span>
            </button>
            <button
              type="button"
              className="vcr-metric vcr-metric--link"
              onClick={() => openView("not_visited")}
            >
              <strong className="vcr-metric__nowrap">
                {coverage.visited} из {coverage.total}
              </strong>
              <span>Посещено учителей</span>
            </button>
            <button
              type="button"
              className="vcr-metric vcr-metric--link"
              onClick={() => openView("observers")}
            >
              <strong>{rows.filter((v) => !v.self).length}</strong>
              <span>Наблюдений</span>
            </button>
            <button
              type="button"
              className="vcr-metric vcr-metric--link"
              onClick={() => openView("self_analyses")}
            >
              <strong>{rows.filter((v) => v.self).length}</strong>
              <span>Самоанализов</span>
            </button>
          </div>
          <p>
            Полных уроков:{" "}
            {lessons.filter((v) => v.score.total != null).length} ·
            Предварительных:{" "}
            {
              lessons.filter(
                (v) => v.score.total == null && preliminaryPercent(v) != null,
              ).length
            }{" "}
            · Итог не сформирован:{" "}
            {
              lessons.filter(
                (v) => v.score.total == null && preliminaryPercent(v) == null,
              ).length
            }
          </p>
          <section id="vcr-support" className="vcr-panel vcr-compact">
            <div className="vcr-head">
              <h3>Нужна методическая поддержка</h3>
              {support.length ? (
                <SortSelect
                  value={sortSupport}
                  onChange={setSort("reportSortSupport", "worst")}
                />
              ) : null}
            </div>
            {support.length ? (
              <>
                {renderSupport(compactRows(supportList, isOpen("support")))}
                <ListToggle
                  people
                  total={supportList.length}
                  open={isOpen("support")}
                  onToggle={() => toggleList("support")}
                />
              </>
            ) : (
              <Empty />
            )}
          </section>
          <section id="vcr-top" className="vcr-panel vcr-compact">
            <div className="vcr-head">
              <h3>Очень высокий уровень</h3>
              {veryHigh.length ? (
                <SortSelect
                  value={sortTop}
                  onChange={setSort("reportSortTop", "best")}
                />
              ) : null}
            </div>
            {veryHigh.length ? (
              <>
                {renderTop(compactRows(topList, isOpen("top")))}
                <ListToggle
                  people
                  total={topList.length}
                  open={isOpen("top")}
                  onToggle={() => toggleList("top")}
                />
              </>
            ) : (
              <Empty />
            )}
          </section>
          <div id="vcr-charts" className="vcr-chart-grid">
            <LevelChart
              title="Уроки по уровням: неделя"
              rows={rows}
              dates={
                period === "all"
                  ? "За всё время"
                  : `${dateText(from)}-${dateText(to)}`
              }
              onOpen={(label) =>
                update({ reportView: "lessons", reportLevel: label })
              }
            />
            <LevelChart
              title="Уроки по уровням: весь период"
              rows={scoped}
              dates={`${dateText("2026-09-01")}-${dateText(report.week.today)}`}
              onOpen={(label) =>
                update({
                  reportView: "lessons",
                  reportLevel: label,
                  reportPeriod: "all",
                })
              }
            />
          </div>
          <section id="vcr-attention" className="vcr-panel vcr-compact">
            <h3>Критерии, требующие внимания</h3>
            {attentionHasData ? (
              <>
                <Table headers={["Блок", ...departments]}>
                  {compactRows(attentionBlocks, isOpen("attention")).map(({ name, index }) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {departments.map((d) => {
                        const visits = lessons.filter((v) => v.department === d);
                        const blocks = visits.map((v) =>
                          v.score.items.filter(
                            (i) => i.code.startsWith(`${index + 1}.`) && !i.na,
                          ),
                        );
                        const valid = blocks.filter(
                          (items) =>
                            items.length && items.every((i) => i.value != null),
                        );
                        const value = mean(
                          valid.map((items) =>
                            items.reduce((n, i) => n + i.value!, 0),
                          ),
                        );
                        const max = valid[0]?.reduce((n, i) => n + i.max, 0);
                        const attention = blockAttentionPercent(blocks);
                        return (
                          <td
                            key={d}
                            className={
                              attention != null && attention < 50
                                ? "vcr-attention"
                                : ""
                            }
                          >
                            {value == null
                              ? "Не оценено"
                              : `${value.toLocaleString("ru", { maximumFractionDigits: 2 })} из ${max}`}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </Table>
                <ListToggle
                  total={SECTION_NAMES.length}
                  open={isOpen("attention")}
                  onToggle={() => toggleList("attention")}
                />
              </>
            ) : (
              <Empty />
            )}
          </section>
          <section id="vcr-priorities" className="vcr-panel vcr-compact">
            <h3>Зоны роста</h3>
            {priorities.length ? (
              renderCriteria(compactRows(priorities, isOpen("priorities")), true)
            ) : (
              <Empty />
            )}
            <ListToggle
              total={priorities.length}
              open={isOpen("priorities")}
              onToggle={() => toggleList("priorities")}
            />
          </section>
          <section id="vcr-discrepancies" className="vcr-panel vcr-compact">
            <h3>
              Расхождения в оценках ·{" "}
              {lessonsRu(new Set(flags.map((f) => f.lesson.id)).size)}
            </h3>
            <p>
              {Object.keys(DISCREPANCY_NAMES)
                .map(
                  (type) =>
                    `${DISCREPANCY_NAMES[type as keyof typeof DISCREPANCY_NAMES]}: ${new Set(flags.filter((f) => f.type === type).map((f) => f.lesson.id)).size}`,
                )
                .join(" · ")}
            </p>
            {flags.length ? (
              renderFlags(compactRows(flags, isOpen("discrepancies")))
            ) : (
              <Empty />
            )}
            <ListToggle
              total={flags.length}
              open={isOpen("discrepancies")}
              onToggle={() => toggleList("discrepancies")}
            />
          </section>
          <section id="vcr-unlinked" className="vcr-panel vcr-compact">
            <h3>Самоанализы без урока</h3>
            {linkAllButton}
            {unlinked.length ? (
              renderUnlinked(compactRows(unlinked, isOpen("unlinked")))
            ) : (
              <Empty />
            )}
            <ListToggle
              total={unlinked.length}
              open={isOpen("unlinked")}
              onToggle={() => toggleList("unlinked")}
            />
          </section>
        </>
      ) : tutorOpen && selectedTutor ? (
        renderTutorSheet(selectedTutor, true)
      ) : dynamicsList ? (
        renderLessons(dynamicsList.lessons, "", false)
      ) : dynamicsView ? (
        <VisitDynamicsSection view={dynamicsView} update={update} onOpenCell={openDynamicsCell} />
      ) : detail ? (
        <>
          {/* В карточке учителя самоанализов нет: они остаются в карточке урока, на основной странице и в Excel. */}
          {renderLessons(lessons, "", Boolean(selectedLesson))}
          {teacherOnline && (
            <p className="vcr-note">
              <button
                type="button"
                className="vcr-link"
                onClick={() =>
                  update({
                    reportView: "online",
                    reportTeacher: null,
                    reportLesson: null,
                    reportSearch: teacherOnline.name,
                    onlineSection: null,
                  })
                }
              >
                Онлайн-уроков: {teacherOnline.count}
                {teacherOnline.average != null
                  ? ` · средний итог ${displayScore(teacherOnline.average)}`
                  : ""}
              </button>
            </p>
          )}
          {selectedLesson &&
            tutorLinks.sheetsFor(lessons.find((l) => !l.self) || selectedLesson).map((sheet) => renderTutorSheet(sheet, false))}
          {teacherDynamics && <TeacherDynamicsBlock {...teacherDynamics} />}
          {flags.length > 0 && (
            <section className="vcr-panel">
              <h3>Расхождения в оценках</h3>
              {renderFlags(flags)}
            </section>
          )}
          <section className="vcr-panel">
            <h3>Исходные ответы</h3>
            {rows.map((v) => (
              <details
                key={v.id}
                id={`vcr-response-${v.id}`}
                open={lessons.length <= 1 || editingId === v.id}
              >
                <summary>
                  {v.self ? "Самоанализ" : shortName(v.visitor)} ·{" "}
                  {dateText(v.date)} · {v.subject}
                  {v.editedAt ? <> · <EditedMark at={v.editedAt} /></> : null}
                </summary>
                {canEditResponses && projectId && responseById.get(v.id) && editingId !== v.id ? (
                  <p className={VCD_PDF_HIDE_CLASS}>
                    <button type="button" className="vcr-action" onClick={() => setEditingId(v.id)}>
                      Редактировать
                    </button>
                  </p>
                ) : null}
                {canEditResponses && projectId && editingId === v.id && responseById.get(v.id) ? (
                  <ResponseEditPanel
                    row={responseById.get(v.id)!}
                    responses={responses}
                    checklist={checklist}
                    directory={directory}
                    projectId={projectId}
                    now={now}
                    onCancel={() => setEditingId(null)}
                    onSaved={(saved) => {
                      setEditingId(null);
                      onResponseEdited?.(saved);
                    }}
                  />
                ) : null}
                {canEditResponses && responseById.get(v.id)?.edit_history?.length ? (
                  <ResponseEditHistory
                    row={responseById.get(v.id)!}
                    responses={responses}
                    checklist={checklist}
                    directory={directory}
                    now={now}
                  />
                ) : null}
                <p>Общая оценка: {v.ratingMapped || "Не выбрана"}</p>
                {flags
                  .filter((f) => f.participants.some((p) => p.id === v.id))
                  .map((f) => (
                    <p key={f.key}>
                      {DISCREPANCY_NAMES[f.type]}
                      {f.preliminary ? " · предварительно" : ""}
                    </p>
                  ))}
                <Score visit={v} />
                <dl className="vcr-evidence">
                  {v.score.items.map((i) => (
                    <div key={i.code}>
                      <dt>
                        {i.code} {i.title}
                      </dt>
                      <dd>
                        {i.answer || "Нет ответа"}
                        <br />
                        {i.na
                          ? "Не применимо"
                          : i.value == null
                            ? "Не оценено"
                            : `${i.value} из ${i.max}`}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p>{v.feedback}</p>
                <p>{v.practice}</p>
              </details>
            ))}
          </section>
        </>
      ) : (
        <>
          {view === "teachers" ? (
            <>
{sortedResultGroups.map((group) => {
                const displayed = paged(shownResultRows).filter(
                  (row) => row.groupKey === group.key,
                );
                if (!displayed.length) return null;
                return (
                  <section className="vcr-panel" key={group.key}>
                    <div className="vcr-head">
                      <h3>{group.title}</h3>
                      {group.key === firstResultGroupKey ? (
                        <SortSelect
                          value={sortResults}
                          onChange={setSort("reportSortTeachers", "best")}
                        />
                      ) : null}
                    </div>
                    <Table
                      headers={[
                        "Место",
                        "Учитель",
                        "Кафедра",
                        "Средний итог",
                        "Уроков",
                      ]}
                    >
                      {displayed.map((row) => (
                        <tr key={row.key}>
                          <td>{row.rank ?? "—"}</td>
                          <td>
                            <button
                              className="vcr-link"
                              onClick={() => update({ reportTeacher: row.key })}
                            >
                              {shortName(row.name)}
                            </button>
                            {onlineMark(row.key, Boolean(teacherRows.get(row.key)?.length))}
                          </td>
                          <td>{row.department}</td>
                          <td>
                            {row.value == null && !teacherRows.get(row.key)?.length ? (
                              "—"
                            ) : (
                              <TeacherLevels
                                text={
                                  row.value == null
                                    ? null
                                    : `${displayScore(row.value, row.maximum)} из ${row.maximum}`
                                }
                                percent={row.percent}
                                preliminary={group.preliminary}
                                rows={teacherRows.get(row.key) || []}
                              />
                            )}
                          </td>
                          <td>
                            {group.preliminary
                              ? `${row.count} ${pluralRu(row.count, ["предварительный урок", "предварительных урока", "предварительных уроков"])}`
                              : fullLessonCount(row.count)}
                          </td>
                        </tr>
                      ))}
                    </Table>
                  </section>
                );
              })}
            </>
          ) : view === "departments" ? (
            <Table headers={["Кафедра", "Уроков", "Средний итог"]}>
              {paged(departments).map((d) => {
                const average = schoolAverage(
                  rows.filter((v) => v.department === d),
                );
                return (
                  <tr key={d}>
                    <td>
                      <button
                        className="vcr-link"
                        onClick={() =>
                          update({
                            reportView: "teachers",
                            reportDepartment: d,
                          })
                        }
                      >
                        {d}
                      </button>
                    </td>
                    <td>{lessons.filter((v) => v.department === d).length}</td>
                    <td>
                      {average == null ? (
                        "—"
                      ) : (
                        <ScoreLevel
                          text={`${displayScore(average)} из 100`}
                          percent={average}
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
          ) : view === "observers" ? (
            <Table
              headers={[
                "Наблюдатель",
                "Наблюдений",
                "Совпадает",
                "Отличается",
                "Итог не сформирован",
                "Общая оценка не выбрана",
                "Расхождений с общей оценкой",
                "Выше",
                "Ниже",
                "Предварительные расхождения",
              ]}
            >
              {paged(observers).map((o) => {
                const own = flags.filter(
                    (f) =>
                      f.type === "А" && f.participants[0].visitor === o.name,
                  ),
                  full = own.filter((f) => !f.preliminary);
                return (
                  <tr key={o.name}>
                    <td>{shortName(o.name)}</td>
                    <td>{o.rows.length}</td>
                    <td>
                      {
                        o.rows.filter(
                          (v) =>
                            v.score.total != null &&
                            v.ratingMapped ===
                              LEVELS[levelIndex(scorePercent(v))],
                        ).length
                      }
                    </td>
                    <td>
                      {
                        o.rows.filter(
                          (v) =>
                            v.score.total != null &&
                            v.ratingMapped &&
                            v.ratingMapped !==
                              LEVELS[levelIndex(scorePercent(v))],
                        ).length
                      }
                    </td>
                    <td>
                      {o.rows.filter((v) => v.score.total == null).length}
                    </td>
                    <td>
                      {
                        o.rows.filter(
                          (v) => v.score.total != null && !v.ratingMapped,
                        ).length
                      }
                    </td>
                    <td>{full.length}</td>
                    <td>{full.filter((f) => f.direction === "выше").length}</td>
                    <td>{full.filter((f) => f.direction === "ниже").length}</td>
                    <td>{own.length - full.length}</td>
                  </tr>
                );
              })}
            </Table>
          ) : view === "criteria" ? (
            <>
              {renderCriteria(paged(criteria))}
            </>
          ) : view === "priorities" ? (
            <>
              {renderCriteria(paged(priorities), true)}
            </>
          ) : view === "support" ? (
            <>
<div className="vcr-head vcr-head--end">
  <SortSelect
    value={sortSupport}
    onChange={setSort("reportSortSupport", "worst")}
  />
</div>
              {renderSupport(paged(supportList))}
            </>
          ) : view === "discrepancies" ? (
            renderFlags(paged(flags))
          ) : view === "unlinked" ? (
            <>
              {linkAllButton}
              {renderUnlinked(paged(unlinked))}
            </>
          ) : view === "self_analyses" ? (
            renderSelfAnalyses(paged(selfAnalyses))
          ) : view === "not_visited" ? (
            renderNotVisited(paged(notVisited))
          ) : view === "online" ? (
            renderOnline()
          ) : (
            <>
              {criterionCode && (
                <p className="vcr-note">
                  Пункт {criterionCode}
                  {criterionQuestion
                    ? ` «${criterionQuestion.text.replace(/\.$/, "")}»`
                    : ""}
                  : уроки, где пункт набран не полностью, сначала самые слабые.{" "}
                  <button
                    className="vcr-link"
                    onClick={() => update({ reportCriterion: null })}
                  >
                    Показать все уроки
                  </button>
                </p>
              )}
              {renderLessons(paged(filteredLessons), criterionCode, true, true)}
            </>
          )}
          {pagination}
        </>
      )}
    </div>
  );
}
