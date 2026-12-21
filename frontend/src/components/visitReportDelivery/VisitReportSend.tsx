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
import { cacheLessonReportsMenu, LESSON_REPORTS_SECTION_PATH } from '../../lib/visitChecklistNav';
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
      setError(e instanceof Error ? e.message : 'Не удалось загрузить раздел');
      if (e instanceof LessonReportError && e.status === 403) cacheLessonReportsMenu({ allowed: false });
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
