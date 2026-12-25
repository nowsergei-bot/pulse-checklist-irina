import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  getLessonReportsSection,
  LEGACY_SENDING_CLOSED_MESSAGE,
  LessonReportError,
  markLessonReportViewed,
  sendLessonReport,
  setTeacherReportFormat,
  TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE,
  TEACHER_FEEDBACK_SENDING_ENABLED,
  type LessonReportsSection,
  addSectionAccess,
  checkSectionAccessStaff,
  getSectionAccessScreen,
  revokeSectionAccess,
  searchSectionAccessStaff,
  setSectionMode,
  type SectionAccessCheck,
  type SectionAccessFound,
  type SectionAccessScreenData,
} from '../../api/visitReportDelivery';
import { buildLessonReport, reportPersonKey, type ReportVisit } from '../../lib/lessonVisitChecklist/visitChecklistReport';
import { withSeedRoster } from '../../lib/lessonVisitChecklist/types';
import {
  COVERAGE_EXCLUDED_DEPARTMENT_IDS,
  departmentExportPeriod,
  departmentExportPresets,
  departmentPeriodWorkbook,
  departmentWorkbookFileName,
  departmentReportLessons,
  lessonLevelIndex,
  lessonPdfData,
  lessonReportFingerprint,
  lessonReportIds,
  lessonReportKey,
  lessonReportStatus,
  lessonReportMatches,
  levelLower,
  reviewMentionsObserver,
  shortName,
  teacherLessonReportData,
  teacherReportConfirmText,
  teacherReportFormatLabel,
  TEACHER_REPORT_FORMATS,
  type LessonReportStatus,
  type TeacherReportFormat,
} from '../../lib/lessonVisitChecklist/reportPresentation';
import {
  downloadLessonReportPdf,
  downloadTeacherLessonReportPdf,
  reportNumber,
} from '../../lib/lessonVisitChecklist/visitChecklistCloudPdf';
import { cacheLessonReportsMenu, LESSON_REPORTS_SECTION_PATH, SECTION_CLOSED_MESSAGE } from '../../lib/visitChecklistNav';
import { downloadBuffer, styledXlsxBuffer } from '../../lib/excelWorkbook';
import TeacherLessonReportView, { FullLessonReportView } from './VisitReportView';

/** Прежняя кнопка отправки в экране «урок v3»: отправка оттуда закрыта, ведёт в раздел кафедры. */
export default function VisitReportSend(_props: { lessonId: string; aggregationVersion: string }) {
  return (
    <section aria-label="Отправка отчёта">
      <p className="muted">
        {LEGACY_SENDING_CLOSED_MESSAGE}: <a href={LESSON_REPORTS_SECTION_PATH}>открыть раздел</a>
      </p>
    </section>
  );
}

const dateRu = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');
const STATUS_CLASS: Record<LessonReportStatus, string> = {
  Новый: 'new',
  Просмотрен: 'viewed',
  Отправлен: 'sent',
  'Открыт учителем': 'opened',
  'Есть обновление': 'update',
};
const totalText = (l: ReportVisit) => (l.score.total == null ? 'нет итога' : `${reportNumber(l.score.total)} из ${l.score.max}`);

type Row = {
  lesson: ReportVisit;
  key: string;
  ids: number[];
  fingerprint: string;
  status: LessonReportStatus;
  level: string;
  teacherId: string | null;
};

/**
 * «Отчёты по урокам кафедры» (ТЗ 15.12.2026): руководитель видит уроки своих кафедр, наши трое все с фильтром.
 * Урок в списке, как только у него полный итог; несколько наблюдателей дают одну строку.
 */
export function DepartmentLessonReports() {
  const [params, setParams] = useSearchParams();
  const [section, setSection] = useState<LessonReportsSection | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try {
      const data = await getLessonReportsSection();
      setSection(data);
      setError('');
      return data;
    } catch (e) {
      const closed = e instanceof LessonReportError && e.status === 403;
      // По прямой ссылке без доступа: понятный текст вместо пустой страницы (ТЗ 1, 23.12.2026).
      setError(closed ? SECTION_CLOSED_MESSAGE : e instanceof Error ? e.message : 'Не удалось загрузить раздел');
      if (closed) cacheLessonReportsMenu({ allowed: false });
      return null;
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo<Row[]>(() => {
    if (!section) return [];
    // Справочник как в аналитике (seed): склейки написаний и «не сотрудники» действуют и здесь.
    const report = buildLessonReport(section.responses, section.checklist, withSeedRoster(section.directory));
    const teacherIdByKey = new Map(
      [...section.directory.teachers, ...(section.directory.retiredTeachers || [])].map((t) => [reportPersonKey(t.name), String(t.id)] as const),
    );
    return departmentReportLessons(report.visits).map((lesson) => {
      const key = lessonReportKey(lesson);
      const ids = lessonReportIds(lesson);
      const fingerprint = lessonReportFingerprint(ids, section.responses);
      return {
        lesson,
        key,
        ids,
        fingerprint,
        status: lessonReportStatus(section.lessons[key], fingerprint),
        level: levelLower(lessonLevelIndex(lessonPdfData(lesson))),
        teacherId: teacherIdByKey.get(lesson.teacherKey) || null,
      };
    });
  }, [section]);
  const newCount = rows.filter((r) => r.status === 'Новый').length;
  useEffect(() => {
    if (section) cacheLessonReportsMenu({ allowed: true, newCount });
  }, [section, newCount]);

  const department = params.get('department') || '';
  const status = params.get('status') || '';
  const departments = useMemo(() => [...new Set(rows.map((r) => r.lesson.department))].sort((a, b) => a.localeCompare(b, 'ru')), [rows]);
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const name = params.get('name') || '';
  const filtered = Boolean(department || status || from || to || name);
  const visible = rows.filter(
    (r) =>
      (!department || r.lesson.department === department) &&
      (!status || r.status === status) &&
      lessonReportMatches(r.lesson, { from, to, name }),
  );
  const openKey = params.get('lesson');
  const open = openKey ? rows.find((r) => r.key === openKey) || null : null;
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next);
  };

  if (error && !section) return <p className="err card glass-surface vlr-box">{error}</p>;
  if (!section) return <p className="muted card glass-surface vlr-box" role="status">Загрузка отчётов…</p>;

  if (open) {
    return (
      <LessonReportCard
        key={open.key}
        row={open}
        section={section}
        onBack={() => update({ lesson: null })}
        onChanged={async (message) => {
          setNotice(message || '');
          await load();
        }}
        notice={notice}
      />
    );
  }

  return (
    <div className="vlr-section-page">
      {section.access.canSetFormat ? <FormatSwitch section={section} onChanged={() => void load()} /> : null}
      <section className="card glass-surface vlr-box" aria-label="Уроки кафедры">
        <div className="vlr-toolbar">
          {section.access.all ? (
            <label>
              Кафедра{' '}
              <select value={department} onChange={(e) => update({ department: e.target.value || null })}>
                <option value="">Все кафедры</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            Статус{' '}
            <select value={status} onChange={(e) => update({ status: e.target.value || null })}>
              <option value="">Все</option>
              {Object.keys(STATUS_CLASS).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            С <input type="date" value={from} max={to || undefined} onChange={(e) => update({ from: e.target.value || null })} />
          </label>
          <label>
            по <input type="date" value={to} min={from || undefined} onChange={(e) => update({ to: e.target.value || null })} />
          </label>
          <label>
            Фамилия{' '}
            <input
              type="search"
              value={name}
              placeholder="учителя или наблюдателя"
              onChange={(e) => update({ name: e.target.value || null })}
            />
          </label>
          {filtered ? (
            <button type="button" className="btn btn-sm" onClick={() => update({ department: null, status: null, from: null, to: null, name: null })}>
              Сбросить
            </button>
          ) : null}
          <span className="vlr-muted">
            Уроков: {visible.length}
            {newCount ? ` · новых: ${newCount}` : ''}
          </span>
        </div>
        <DepartmentExcelExport section={section} from={from} to={to} onPeriod={(f, t) => update({ from: f, to: t })} />
        {visible.length ? (
          <div className="vlr-scroll">
            <table className="vlr-table vlr-list">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Учитель</th>
                  <th>Класс</th>
                  <th>Предмет</th>
                  <th>Наблюдатели</th>
                  <th>Итог</th>
                  <th>Уровень урока</th>
                  <th>Статус</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.key} className={r.status === 'Новый' ? 'vlr-row--new' : ''} onClick={() => update({ lesson: r.key })}>
                    <td>{dateRu(r.lesson.date)}</td>
                    <td>
                      {r.lesson.teacher}
                      {section.access.all ? <div className="vlr-muted">{r.lesson.department}</div> : null}
                    </td>
                    <td>{r.lesson.className}</td>
                    <td>
                      {r.lesson.subject}
                      {r.lesson.online ? <span className="vlr-flag vlr-flag--online">онлайн</span> : null}
                    </td>
                    <td>{(r.lesson.observations || [r.lesson]).map((o) => shortName(o.visitor)).join(', ')}</td>
                    <td>{totalText(r.lesson)}</td>
                    <td>{r.level}</td>
                    <td>
                      <span className={`vlr-status vlr-status--${STATUS_CLASS[r.status]}`}>{r.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">{rows.length && filtered ? 'По этим фильтрам уроков нет.' : 'Уроков с полным итогом пока нет.'}</p>
        )}
      </section>
    </div>
  );
}

/** Переключатель «Формат отчёта для учителя»: видят и меняют только трое из списка; действует на новые отправки. */
function FormatSwitch({ section, onChanged }: { section: LessonReportsSection; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(format: TeacherReportFormat) {
    if (format === section.format) return;
    setBusy(true);
    setError('');
    try {
      await setTeacherReportFormat(format);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setBusy(false);
    }
  }
  const log = [...(section.formatLog || [])].reverse().slice(0, 5);
  return (
    <section className="card glass-surface vlr-box vlr-format" aria-label="Формат отчёта для учителя">
      <div className="vlr-format__row">
        <strong>Формат отчёта для учителя:</strong>
        <div className="vlr-segment" role="radiogroup">
          {TEACHER_REPORT_FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={section.format === f.id}
              className={section.format === f.id ? 'is-active' : ''}
              disabled={busy}
              onClick={() => void choose(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <p className="vlr-muted">Действует на новые отправки. Уже отправленные отчёты не меняются.</p>
      {error ? <p className="err">{error}</p> : null}
      {log.length ? (
        <details>
          <summary>Журнал переключений</summary>
          <ul>
            {log.map((l, i) => (
              <li key={i}>
                {dateRu(l.at)} {l.at.slice(11, 16)} · {l.by} · {teacherReportFormatLabel(l.value)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/** Карточка урока: полный отчёт, ниже «Что получит учитель», кнопки PDF и «Отправить учителю». */
function LessonReportCard({
  row,
  section,
  onBack,
  onChanged,
  notice,
}: {
  row: Row;
  section: LessonReportsSection;
  onBack: () => void;
  onChanged: (message?: string) => Promise<void>;
  notice: string;
}) {
  const stored = section.lessons[row.key];
  // Право «просмотр и Excel» с экрана «Доступ к разделам» не даёт отправку; решение всё равно за сервером.
  const lessonDepartmentId = section.directory.departments.find((d) => d.name === row.lesson.department)?.id || '';
  const canSendHere =
    section.access.sendAll !== false || (section.access.sendDepartments || []).includes(lessonDepartmentId);
  const [viewed, setViewed] = useState(Boolean(stored?.viewed_by_me));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<'full' | 'teacher'>('full');
  const requestKey = useRef('');
  const full = useMemo(() => lessonPdfData(row.lesson), [row.lesson]);
  const format = section.format;
  const teacherReport = useMemo(() => teacherLessonReportData(row.lesson, { withScores: format === 'with_scores' }), [row.lesson, format]);
  const observerNames = (row.lesson.observations || [row.lesson]).map((o) => o.visitor);
  const nameWarning = reviewMentionsObserver(teacherReport, observerNames, row.lesson.teacher);
  const linked = row.teacherId ? section.linkedTeachers[row.teacherId] === true : false;
  const deliveries = stored?.deliveries || [];
  const last = deliveries[deliveries.length - 1];
  const isUpdate = row.status === 'Есть обновление';
  const alreadySent = row.status === 'Отправлен' || row.status === 'Открыт учителем';

  // Руководитель открыл отчёт: отметка «Просмотрен» на сервере, после неё кнопка «Отправить учителю» активна.
  useEffect(() => {
    if (stored?.viewed_by_me) return;
    let cancelled = false;
    void markLessonReportViewed(row.key, row.ids)
      .then(() => {
        if (!cancelled) setViewed(true);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Не удалось отметить просмотр');
      });
    return () => {
      cancelled = true;
    };
  }, [row.key, row.ids, stored?.viewed_by_me]);

  const sendDisabledReason = !TEACHER_FEEDBACK_SENDING_ENABLED || !section.sendingEnabled
    ? TEACHER_FEEDBACK_SENDING_DISABLED_MESSAGE
    : !section.access.canSend
      ? 'Отправлять отчёты учителям может руководитель кафедры'
      : !canSendHere
        ? 'Отправку учителю по этой кафедре вам не назначали'
      : !linked
        ? 'Учитель не связан с учётной записью'
        : !viewed
          ? 'Сначала просмотрите отчёт'
          : alreadySent
            ? 'Отчёт уже отправлен. Новая отправка появится, если чек-лист изменят'
            : '';

  async function send() {
    setBusy(true);
    setError('');
    if (!requestKey.current) requestKey.current = crypto.randomUUID();
    try {
      const res = await sendLessonReport({
        lessonKey: row.key,
        responseIds: row.ids,
        fingerprint: row.fingerprint,
        format,
        snapshot: teacherReport,
        requestKey: requestKey.current,
      });
      setConfirming(false);
      requestKey.current = '';
      await onChanged(res.repeated ? 'Этот отчёт уже отправлен учителю.' : 'Отчёт отправлен учителю.');
    } catch (e) {
      requestKey.current = '';
      setConfirming(false);
      if (e instanceof LessonReportError && e.status === 409 && e.details.format) {
        await onChanged('Формат отчёта для учителя изменился. Проверьте вкладку «Что получит учитель» и отправьте ещё раз.');
        return;
      }
      setError(e instanceof Error ? e.message : 'Не удалось отправить');
    } finally {
      setBusy(false);
    }
  }
  async function pdf(kind: 'full' | 'teacher') {
    setBusy(true);
    setError('');
    try {
      if (kind === 'full') await downloadLessonReportPdf(full);
      else await downloadTeacherLessonReportPdf(teacherReport);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сформировать PDF');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vlr-section-page">
      <section className="card glass-surface vlr-box vlr-card-head">
        <div className="vlr-actions">
          <button type="button" className="btn btn-sm" onClick={onBack}>
            ← К списку
          </button>
          <span className={`vlr-status vlr-status--${STATUS_CLASS[row.status === 'Новый' && viewed ? 'Просмотрен' : row.status]}`}>
            {row.status === 'Новый' && viewed ? 'Просмотрен' : row.status}
          </span>
          <span className="vlr-spacer" />
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void pdf('full')}>
            Скачать PDF
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void pdf('teacher')}>
            Скачать PDF для учителя
          </button>
          <button
            type="button"
            className="btn btn-sm primary"
            disabled={busy || Boolean(sendDisabledReason)}
            title={sendDisabledReason || undefined}
            onClick={() => setConfirming(true)}
          >
            {isUpdate ? 'Отправить обновление' : 'Отправить учителю'}
          </button>
        </div>
        {sendDisabledReason ? <p className="vlr-hint">{sendDisabledReason}</p> : null}
        {nameWarning ? <p className="vlr-warning">В отзыве упомянуто имя наблюдателя</p> : null}
        {notice ? <p className="vlr-ok">{notice}</p> : null}
        {error ? <p className="err">{error}</p> : null}
        {deliveries.length ? (
          <ul className="vlr-history">
            {[...deliveries].reverse().map((d) => (
              <li key={d.id}>
                {d.version > 1 ? `Обновление ${d.version - 1}` : 'Отправлен'} {dateRu(d.sent_at)} {d.sent_at.slice(11, 16)} ·{' '}
                {d.sent_by_name} · формат: {teacherReportFormatLabel(d.format)} ·{' '}
                {d.opened_at ? `открыт учителем ${dateRu(d.opened_at)}` : 'учитель ещё не открыл'}
              </li>
            ))}
          </ul>
        ) : null}
        {last && isUpdate ? <p className="vlr-hint">Чек-лист изменили после отправки: учитель получит новую версию сверху с пометкой «обновлено».</p> : null}
      </section>
      <section className="card glass-surface vlr-box">
        <div className="vlr-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'full'} className={tab === 'full' ? 'is-active' : ''} onClick={() => setTab('full')}>
            Полный отчёт
          </button>
          <button type="button" role="tab" aria-selected={tab === 'teacher'} className={tab === 'teacher' ? 'is-active' : ''} onClick={() => setTab('teacher')}>
            Что получит учитель · {teacherReportFormatLabel(format)}
          </button>
        </div>
        {tab === 'teacher' ? <TeacherLessonReportView report={teacherReport} /> : <FullLessonReportView data={full} />}
      </section>
      {confirming ? (
        <div className="vlr-modal" role="dialog" aria-modal="true" aria-label="Отправить учителю">
          <div className="vlr-modal__box">
            <p>{teacherReportConfirmText(format)}</p>
            {nameWarning ? <p className="vlr-warning">В отзыве упомянуто имя наблюдателя</p> : null}
            <div className="vlr-actions">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setConfirming(false)}>
                Отмена
              </button>
              <button type="button" className="btn btn-sm primary" disabled={busy} onClick={() => void send()}>
                {busy ? 'Отправляем…' : 'Отправить'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Книга кафедры за период из данных раздела (данные одной кафедры сервер отдаёт только тому, кому она открыта). */
async function departmentWorkbookBuffer(data: LessonReportsSection, departmentId: string, from: string, to: string) {
  const directory = withSeedRoster(data.directory);
  const name = directory.departments.find((d) => d.id === departmentId)?.name || '';
  const report = buildLessonReport(data.responses, data.checklist, directory);
  const book = departmentPeriodWorkbook({
    report,
    directory,
    department: name,
    from,
    to,
    lessons: data.lessons,
    responses: data.responses,
    observerVisits: data.observerVisits,
  });
  return { name, buffer: await styledXlsxBuffer(book.sheets) };
}

/**
 * «Скачать Excel кафедры за период» (ТЗ 21.12.2026): период из фильтра раздела и быстрые кнопки,
 * руководитель выбирает только свои кафедры, наши трое любую и «Все кафедры архивом».
 */
function DepartmentExcelExport({
  section,
  from,
  to,
  onPeriod,
}: {
  section: LessonReportsSection;
  from: string;
  to: string;
  onPeriod: (from: string, to: string) => void;
}) {
  const options = useMemo(() => {
    const excluded = new Set(COVERAGE_EXCLUDED_DEPARTMENT_IDS);
    const withTeachers = new Set(section.directory.teachers.map((t) => t.departmentId));
    return section.directory.departments
      .filter((d) =>
        section.access.all ? !excluded.has(d.id) && withTeachers.has(d.id) : section.access.departments.includes(d.id),
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [section]);
  const [departmentId, setDepartmentId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const chosen = options.some((d) => d.id === departmentId) ? departmentId : options[0]?.id || '';
  const presets = useMemo(() => departmentExportPresets(), []);
  const period = departmentExportPeriod(from, to);
  const run = async (kind: 'one' | 'all') => {
    setBusy(kind);
    setError('');
    try {
      if (kind === 'one') {
        const data = await getLessonReportsSection(chosen);
        const { name, buffer } = await departmentWorkbookBuffer(data, chosen, period.from, period.to);
        downloadBuffer(departmentWorkbookFileName(name, period.from, period.to), buffer, XLSX_TYPE);
      } else {
        const data = await getLessonReportsSection();
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();
        for (const d of options) {
          const { name, buffer } = await departmentWorkbookBuffer(data, d.id, period.from, period.to);
          zip.file(departmentWorkbookFileName(name, period.from, period.to), buffer);
        }
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBuffer(`Кафедры_${dateRu(period.from)}-${dateRu(period.to)}.zip`, blob, 'application/zip');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сформировать Excel');
    } finally {
      setBusy('');
    }
  };
  if (!options.length) return null;
  return (
    <div className="vlr-toolbar" style={{ gap: "0.5rem 0.75rem" }} aria-label="Excel кафедры за период">
      <span className="vlr-muted">Период:</span>
      {presets.map((p) => (
        <button
          key={p.label}
          type="button"
          className={`btn btn-sm${from === p.from && to === p.to ? ' primary' : ''}`}
          onClick={() => onPeriod(p.from, p.to)}
        >
          {p.label}
        </button>
      ))}
      {options.length > 1 ? (
        <label>
          Кафедра для Excel{' '}
          <select value={chosen} onChange={(e) => setDepartmentId(e.target.value)}>
            {options.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button type="button" className="btn btn-sm primary" disabled={Boolean(busy)} onClick={() => void run('one')}>
        {busy === 'one' ? 'Готовим Excel…' : 'Скачать Excel кафедры за период'}
      </button>
      {section.access.all ? (
        <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => void run('all')}>
          {busy === 'all' ? 'Готовим архив…' : 'Все кафедры архивом'}
        </button>
      ) : null}
      <span className="vlr-muted">
        {dateRu(period.from)}-{dateRu(period.to)}
      </span>
      {error ? <span className="err">{error}</span> : null}
    </div>
  );
}

/* ───────────── «Доступ к разделам» (ТЗ 1, 23.12.2026) ───────────── */

const moscowDateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const ruDate = (day: string | null) => (day ? day.split('-').reverse().join('.') : '');
const moscowToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

type AccessTableRow = {
  key: string;
  name: string;
  email: string;
  section: string;
  departments: string;
  term: string;
  addedBy: string;
  lastOpened: string | null;
  userId: number | null;
  entryId?: string;
  path?: string;
};

/**
 * Экран «Доступ к разделам»: кому виден раздел, решается в самом Пульсе.
 * Менять может только И.С. Костюкович; Хорошилов и Новожилов видят экран и журнал без кнопок изменения.
 * Решения принимает сервер; экран только показывает и отправляет изменения.
 */
export function SectionAccessScreen() {
  const [data, setData] = useState<SectionAccessScreenData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [check, setCheck] = useState<SectionAccessCheck | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await getSectionAccessScreen());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить экран');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (error && !data) return <p className="err card glass-surface vlr-box">{error}</p>;
  if (!data) return <p className="muted card glass-surface vlr-box" role="status">Загрузка…</p>;
  const manager = data.role === 'manager';
  const sectionTitle = (id: string) => data.sections.find((s) => s.id === id)?.title || id;
  const sectionPath = (id: string) => data.sections.find((s) => s.id === id)?.path;
  const deptNames = (ids: string[] | null) =>
    ids === null ? 'все кафедры' : ids.map((id) => data.departments.find((d) => d.id === id)?.name || 'кафедра не найдена').join(', ');
  const rightTitle = (sectionId: string, right: string) =>
    data.sections.find((s) => s.id === sectionId)?.rights?.find((r) => r.id === right)?.title || right;
  const rows: AccessTableRow[] = [
    ...data.always.map((p) => ({
      key: `always-${p.key}`,
      name: p.name,
      email: p.email,
      section: sectionTitle(p.section),
      departments: 'все кафедры',
      term: 'всегда',
      addedBy: 'список в коде',
      lastOpened: p.lastOpened,
      userId: p.userId,
      path: sectionPath(p.section),
    })),
    ...data.assigned.map((a, i) => ({
      key: `assigned-${a.user?.id ?? i}`,
      name: a.user?.name || '',
      email: a.user?.email || '',
      section: sectionTitle(a.section),
      departments: a.departments.length ? deptNames(a.departments) : 'кафедра не найдена',
      term: 'назначено в общих настройках',
      addedBy: '',
      lastOpened: a.lastOpened,
      userId: a.user?.id ?? null,
      path: sectionPath(a.section),
    })),
    ...data.entries.map((e) => ({
      key: e.id,
      name: e.user?.name || '',
      email: e.user?.email || '',
      section: `${sectionTitle(e.section)}: ${rightTitle(e.section, e.right)}`,
      departments: deptNames(e.departments),
      term:
        e.state === 'expired'
          ? `срок закончился ${ruDate(e.until)}`
          : e.until
            ? `до ${ruDate(e.until)}`
            : 'бессрочно',
      addedBy: e.addedByName || '',
      lastOpened: e.lastOpened,
      userId: e.userId,
      entryId: e.id,
      path: sectionPath(e.section),
    })),
  ];
  async function revoke(row: AccessTableRow) {
    if (!row.entryId || !window.confirm(`Убрать доступ: ${row.name}, «${row.section}»?`)) return;
    try {
      await revokeSectionAccess(row.entryId);
      setNotice(`Доступ убран: ${row.name}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось убрать доступ');
    }
  }
  /** Правило 9 ТЗ: переключение на «только выбранным» с подтверждением; уже собранные листы не меняются. */
  async function switchMode(s: SectionAccessScreenData['sections'][number]) {
    const next = s.mode === 'all' ? 'selected' : 'all';
    const question =
      next === 'selected'
        ? `«${s.title}»: только выбранным. Остальные не смогут его заполнить, в том числе по публичной ссылке. Уже собранные листы не меняются. Продолжить?`
        : `«${s.title}»: открыть всем?`;
    if (!window.confirm(question)) return;
    try {
      await setSectionMode(s.id, next);
      setNotice(`«${s.title}»: ${next === 'all' ? 'открыт всем' : 'только выбранным'}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось переключить режим');
    }
  }
  async function copyLink(path?: string) {
    if (!path) return;
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Ссылка скопирована');
    } catch {
      window.prompt('Ссылка на раздел', url);
    }
  }
  async function runCheck(userId: number | null) {
    if (userId == null) return;
    try {
      setCheck(await checkSectionAccessStaff(userId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось проверить сотрудника');
    }
  }
  return (
    <div className="vlr-section-page vsa-page">
      <section className="card glass-surface vlr-box" aria-label="Разделы">
        <h2 className="vsa-title">Доступ к разделам</h2>
        {!manager ? <p className="vlr-hint">Экран открыт для просмотра. Менять доступ может И.С. Костюкович.</p> : null}
        {notice ? <p className="vlr-ok">{notice}</p> : null}
        {error ? <p className="err">{error}</p> : null}
        <div className="vlr-scroll">
          <table className="vlr-table">
            <thead>
              <tr>
                <th>Раздел</th>
                <th>Кому открыт</th>
                <th className="vlr-num">Добавлено людей</th>
              </tr>
            </thead>
            <tbody>
              {data.sections.map((s) => (
                <tr key={s.id}>
                  <td>{s.title}</td>
                  <td>
                    {s.link ? (
                      <>
                        {s.now} · <a href={s.link}>открыть настройку</a>
                      </>
                    ) : s.mode ? (
                      <>
                        {s.mode === 'all' ? `всем${s.now !== 'всем' ? ` (${s.now})` : ''}` : 'только выбранным'}
                        {manager ? (
                          <>
                            {' · '}
                            <button type="button" className="vcr-link" onClick={() => void switchMode(s)}>
                              {s.mode === 'all' ? 'сделать «только выбранным»' : 'открыть всем'}
                            </button>
                          </>
                        ) : null}
                      </>
                    ) : (
                      s.now
                    )}
                    {s.id === 'phenomenon' ? <div className="vlr-muted">сценарные планы и аналитика появятся с разделом «Феноменальные уроки»</div> : null}
                  </td>
                  <td className="vlr-num">{s.link ? '' : s.people}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {manager ? <SectionAccessAdd data={data} onAdded={async (m) => { setNotice(m); await load(); }} onCheck={(id) => void runCheck(id)} /> : null}
      {check ? (
        <section className="card glass-surface vlr-box" aria-label="Проверка сотрудника">
          <h3 className="vsa-subtitle">
            Проверка: {check.user.name} <span className="vlr-muted">{check.user.email}</span>
          </h3>
          <p>
            <strong>Видит:</strong> {check.sees.length ? check.sees.map((x) => `${x.title} (${x.detail})`).join('; ') : 'ничего из списка'}
          </p>
          <p>
            <strong>Не видит:</strong> {check.notSees.length ? check.notSees.map((x) => `${x.title}: ${x.reason}`).join('; ') : 'всё видит'}
          </p>
          <button type="button" className="btn btn-sm" onClick={() => setCheck(null)}>
            Скрыть
          </button>
        </section>
      ) : null}
      <section className="card glass-surface vlr-box" aria-label="Кому открыт доступ">
        <h3 className="vsa-subtitle">Кому открыт доступ</h3>
        <div className="vlr-scroll">
          <table className="vlr-table">
            <thead>
              <tr>
                <th>Сотрудник</th>
                <th>Почта</th>
                <th>Раздел</th>
                <th>Кафедры</th>
                <th>Срок</th>
                <th>Кем добавлен</th>
                <th>Последний раз открывал раздел</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.name}</td>
                  <td>{r.email}</td>
                  <td>{r.section}</td>
                  <td>{r.departments}</td>
                  <td>{r.term === 'всегда' ? <span className="vsa-badge">всегда</span> : r.term}</td>
                  <td>{r.addedBy}</td>
                  <td>{r.lastOpened ? moscowDateTime(r.lastOpened) : 'ещё не открывал'}</td>
                  <td className="vsa-actions">
                    <button type="button" className="vcr-link" onClick={() => void copyLink(r.path)}>
                      Скопировать ссылку
                    </button>
                    {r.userId != null ? (
                      <button type="button" className="vcr-link" onClick={() => void runCheck(r.userId)}>
                        Проверить
                      </button>
                    ) : null}
                    {manager && r.entryId ? (
                      <button type="button" className="vcr-link vsa-danger" onClick={() => void revoke(r)}>
                        Убрать доступ
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card glass-surface vlr-box" aria-label="Журнал">
        <h3 className="vsa-subtitle">Журнал (последние 50 изменений)</h3>
        {data.log.length ? (
          <ul className="vlr-history">
            {data.log.map((l, i) => (
              <li key={`${l.at}-${i}`}>
                {moscowDateTime(l.at)} · {l.byName || 'сотрудник'} ·{' '}
                {l.action === 'add'
                  ? 'доступ открыт'
                  : l.action === 'revoke'
                    ? 'доступ убран'
                    : l.action === 'mode_selected'
                      ? 'только выбранным'
                      : l.action === 'mode_all'
                        ? 'открыто всем'
                        : l.action}
                {l.userName ? `: ${l.userName}` : ''}
                {l.section ? `, «${sectionTitle(l.section)}»` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className="vlr-muted">Изменений пока нет.</p>
        )}
      </section>
    </div>
  );
}

function SectionAccessAdd({
  data,
  onAdded,
  onCheck,
}: {
  data: SectionAccessScreenData;
  onAdded: (message: string) => Promise<void>;
  onCheck: (userId: number) => void;
}) {
  const configurable = data.sections.filter((s) => s.configurable);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<SectionAccessFound[]>([]);
  const [person, setPerson] = useState<SectionAccessFound | null>(null);
  const [sectionId, setSectionId] = useState(configurable[0]?.id || '');
  const section = configurable.find((s) => s.id === sectionId) || configurable[0];
  const [right, setRight] = useState(section?.rights?.[0]?.id || '');
  const [allDepartments, setAllDepartments] = useState(false);
  const [departments, setDepartments] = useState<string[]>([]);
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchSectionAccessStaff(q)
        .then((r) => {
          if (!cancelled) setFound(r.people);
        })
        .catch((e) => {
          if (!cancelled) setError(e instanceof Error ? e.message : 'Поиск не удался');
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);
  if (!section) return null;
  const twoAccounts = found.some((p) => p.twoAccounts);
  const ready = Boolean(person && right && (!section.departments || allDepartments || departments.length));
  async function submit() {
    if (!person || !section) return;
    if (section.allDepartmentsWarning && !window.confirm('Сотрудник увидит результаты всех кафедр. Если нужна одна кафедра, выберите «Отчёты по урокам кафедры»')) return;
    setBusy(true);
    setError('');
    const request = {
      section: section.id,
      right,
      userId: person.id,
      departments: section.departments ? (allDepartments ? null : departments) : [],
      until: until || null,
    };
    try {
      try {
        await addSectionAccess(request);
      } catch (e) {
        // «Динамика» без «Аналитики посещений»: предложить оба раздела; отказ = записи нет (решение 24.12.2026).
        if (!(e instanceof LessonReportError && e.status === 409 && e.details.needs_analytics === true)) throw e;
        const both = window.confirm(
          `${e.message}. Открыть оба раздела: «Аналитика посещений» (просмотр и Excel, все кафедры) и «Динамика»?`,
        );
        if (!both) {
          setError('Доступ не открыт: без «Аналитики посещений» вкладку «Динамика» не видно');
          return;
        }
        await addSectionAccess({ ...request, withAnalytics: true });
      }
      setPerson(null);
      setQuery('');
      setDepartments([]);
      setAllDepartments(false);
      setUntil('');
      await onAdded(`Доступ открыт: ${person.name}, «${section.title}»`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть доступ');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card glass-surface vlr-box" aria-label="Добавить">
      <h3 className="vsa-subtitle">Добавить</h3>
      <div className="vlr-toolbar">
        <label>
          Сотрудник{' '}
          <input type="search" value={query} placeholder="фамилия, от двух букв" onChange={(e) => { setQuery(e.target.value); setPerson(null); }} />
        </label>
      </div>
      {found.length && !person ? (
        <ul className="vsa-found">
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" className="vcr-link" onClick={() => setPerson(p)}>
                {p.name}
              </button>{' '}
              <span className="vlr-muted">{p.email}</span>
              {p.twoAccounts ? <span className="vsa-two"> · две учётные записи</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {section.id === 'dynamics' ? (
        <p className="vlr-hint">Вкладка «Динамика» находится внутри аналитики посещений. Если у сотрудника нет к ней доступа, экран предложит открыть оба раздела.</p>
      ) : null}
      {section.modes && section.mode === 'all' ? (
        <p className="vlr-hint">Чек-лист сейчас открыт всем: запись начнёт действовать, когда раздел станет «только выбранным».</p>
      ) : null}
      {twoAccounts && !person ? <p className="vlr-warning">У сотрудника две учётные записи. Уточните, с какой почтой он входит</p> : null}
      {query.trim().length >= 2 && !found.length && !person ? <p className="vlr-muted">Никого не нашли.</p> : null}
      {person ? (
        <p>
          <strong>{person.name}</strong> <span className="vlr-muted">{person.email}</span>{' '}
          <button type="button" className="vcr-link" onClick={() => onCheck(person.id)}>
            Проверить сотрудника
          </button>
        </p>
      ) : null}
      <div className="vlr-toolbar">
        <label>
          Раздел{' '}
          <select
            value={section.id}
            onChange={(e) => {
              const next = configurable.find((s) => s.id === e.target.value);
              setSectionId(e.target.value);
              setRight(next?.rights?.[0]?.id || '');
            }}
          >
            {configurable.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Право{' '}
          <select value={right} onChange={(e) => setRight(e.target.value)}>
            {(section.rights || []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Срок до{' '}
          <input type="date" value={until} min={moscowToday()} onChange={(e) => setUntil(e.target.value)} />
          <span className="vlr-muted"> {until ? '' : 'бессрочно'}</span>
        </label>
      </div>
      {section.departments ? (
        <fieldset className="vsa-departments">
          <legend>Кафедры</legend>
          <label className="vsa-all">
            <input type="checkbox" checked={allDepartments} onChange={(e) => setAllDepartments(e.target.checked)} /> Все кафедры
          </label>
          {data.departments.map((d) => (
            <label key={d.id}>
              <input
                type="checkbox"
                disabled={allDepartments}
                checked={!allDepartments && departments.includes(d.id)}
                onChange={(e) => setDepartments((list) => (e.target.checked ? [...list, d.id] : list.filter((x) => x !== d.id)))}
              />{' '}
              {d.name}
            </label>
          ))}
        </fieldset>
      ) : null}
      {error ? <p className="err">{error}</p> : null}
      <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={() => void submit()}>
        Открыть доступ
      </button>
    </section>
  );
}
