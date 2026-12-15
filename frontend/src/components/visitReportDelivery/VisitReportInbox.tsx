import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { openMyLessonReport, type MyLessonReport } from '../../api/visitReportDelivery';
import { downloadTeacherLessonReportPdf } from '../../lib/lessonVisitChecklist/visitChecklistCloudPdf';
import TeacherLessonReportView from './VisitReportView';

const dateRu = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');

/**
 * «Моя обратная связь»: отчёты по урокам, отправленные учителю (ТЗ 15.12.2026).
 * Только свои отчёты (решает сервер). «новый» до первого открытия; обновлённый отчёт сверху с пометкой «обновлено».
 */
export default function VisitReportInbox({ reports: initial }: { reports: MyLessonReport[] | null }) {
  const [params, setParams] = useSearchParams();
  const id = params.get('report');
  const [reports, setReports] = useState<MyLessonReport[] | null>(initial);
  const [error, setError] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  useEffect(() => setReports(initial), [initial]);
  const selected = id ? reports?.find((r) => r.id === id) || null : null;
  // «Открыт учителем»: отметка ставится только после того, как отчёт показан на экране.
  useEffect(() => {
    if (!selected || selected.opened_at) return;
    let cancelled = false;
    void openMyLessonReport(selected.id)
      .then((res) => {
        if (!cancelled) setReports((rows) => rows?.map((r) => (r.id === res.id ? { ...r, opened_at: res.opened_at } : r)) ?? null);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Не удалось открыть отчёт');
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);
  const open = (reportId: string | null) => {
    const next = new URLSearchParams(params);
    if (reportId) next.set('report', reportId);
    else next.delete('report');
    setParams(next);
  };
  async function downloadPdf(report: MyLessonReport) {
    setPdfBusy(true);
    setError('');
    try {
      await downloadTeacherLessonReportPdf(report.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сформировать PDF');
    } finally {
      setPdfBusy(false);
    }
  }
  return (
    <section className="card glass-surface vlr-inbox" aria-label="Отчёты по урокам">
      <h2 className="vlr-inbox__title">Отчёты по урокам</h2>
      {error ? <p role="alert" className="err">{error}</p> : null}
      {reports === null ? <p role="status" className="muted">Загрузка отчётов…</p> : null}
      {reports?.length === 0 ? <p className="muted">Пока нет отчётов по урокам.</p> : null}
      {id && reports && !selected ? <p role="alert" className="err">Отчёт не найден.</p> : null}
      {selected ? (
        <div className="vlr-open">
          <div className="vlr-actions">
            <button type="button" className="btn btn-sm" onClick={() => open(null)}>
              ← Все отчёты
            </button>
            <button type="button" className="btn btn-sm primary" disabled={pdfBusy} onClick={() => void downloadPdf(selected)}>
              {pdfBusy ? 'Готовим PDF…' : 'Скачать PDF'}
            </button>
          </div>
          {selected.updated ? <p className="vlr-flag vlr-flag--updated">обновлено {dateRu(selected.sent_at)}</p> : null}
          <TeacherLessonReportView report={selected.report} />
        </div>
      ) : reports?.length ? (
        <table className="vlr-table vlr-list">
          <thead>
            <tr>
              <th>Дата урока</th>
              <th>Класс</th>
              <th>Предмет</th>
              <th>Уровень урока</th>
              <th>Получен</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id} className={r.opened_at ? '' : 'vlr-row--new'} onClick={() => open(r.id)}>
                <td>{dateRu(r.report.date)}</td>
                <td>{r.report.className}</td>
                <td>{r.report.subject}</td>
                <td>{r.report.lessonLevel}</td>
                <td>{dateRu(r.sent_at)}</td>
                <td>
                  {r.opened_at ? null : <span className="vlr-flag vlr-flag--new">новый</span>}
                  {r.updated ? <span className="vlr-flag vlr-flag--updated">обновлено</span> : null}
                  <button type="button" className="btn btn-sm" onClick={(e) => (e.stopPropagation(), open(r.id))}>
                    Открыть
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
