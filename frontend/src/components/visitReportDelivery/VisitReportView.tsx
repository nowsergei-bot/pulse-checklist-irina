import {
  levelLower,
  observerSummaryText,
  reportBlockName,
  REPORT_WEAK_NOTE,
  shortName,
  type LessonPdfData,
  type TeacherLessonReport,
} from '../../lib/lessonVisitChecklist/reportPresentation';
import { reportNumber, reportQuotes, TEACHER_GRADE_COLORS } from '../../lib/lessonVisitChecklist/visitChecklistCloudPdf';

/**
 * Отчёты по уроку на экране (ТЗ 15.12.2026): тот же состав, что в PDF.
 * FullLessonReportView: полный «Отчёт по уроку» v4 для руководителя (баллы, ФИО наблюдателей, отзывы).
 * TeacherLessonReportView: отчёт для учителя в формате снимка («без баллов» или «с баллами»).
 */

const dateRu = (iso: string) => (iso ? iso.split('-').reverse().join('.') : 'дата не указана');
const percentText = (p: number | null) => (p == null ? '-' : `${Math.round(p)}%`);
const totalText = (total: number | null, max: number, percent: number | null) =>
  total == null || percent == null ? 'нет итога' : `${reportNumber(total)} из ${max}`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="vlr-section">
      <h3 className="vlr-section__title">{title}</h3>
      {children}
    </section>
  );
}

/** Полный отчёт (как PDF v4). names: как подписывать наблюдателей (по умолчанию «Фамилия И.О.»). */
export function FullLessonReportView({
  data,
  forTeacher = false,
}: {
  data: LessonPdfData;
  /** Формат «с баллами» для учителя: наблюдатели уже «Наблюдатель N», в шапке только их число. */
  forTeacher?: boolean;
}) {
  const nameOf = (name: string) => (forTeacher ? name : shortName(name));
  return (
    <article className="vlr-paper" aria-label="Отчёт по уроку">
      <header className="vlr-head">
        <div>
          <h2 className="vlr-title">Отчёт по уроку</h2>
          <p>Учитель: {data.teacher}</p>
          <p>Кафедра: {data.department}</p>
          <p>
            Дата: {dateRu(data.date)} · класс: {data.className || '-'} · предмет: {data.subject || '-'}
            {data.online ? ' · онлайн' : ''}
          </p>
          <p>
            {forTeacher
              ? `Наблюдателей на уроке: ${data.observers.length}`
              : `${data.observers.length > 1 ? 'Наблюдатели' : 'Наблюдатель'}: ${data.observers.map(shortName).join(', ')}`}
          </p>
        </div>
        <div className="vlr-corner">
          <strong className="vlr-corner__big">
            {data.preliminary && data.percent != null ? '≈ ' : ''}
            {totalText(data.total, data.max, data.percent)}
          </strong>
          <span>
            по баллам: <b>{levelLower(data.scoreLevel)}</b>
          </span>
          <span>
            наблюдатель: <b>{observerSummaryText(data.observerLevels).replace(/^наблюдатель: /, '')}</b>
          </span>
          {data.limit.length ? (
            <span>
              уровень ограничен: <b>{data.limit.join(', ')}</b>
            </span>
          ) : null}
        </div>
      </header>
      <Section title="Баллы по блокам">
        <div className="vlr-scroll">
          <table className="vlr-table">
            <thead>
              <tr>
                <th>Блок</th>
                {data.observers.map((o, i) => (
                  <th key={i} className="vlr-num">
                    {nameOf(o)}
                  </th>
                ))}
                <th className="vlr-num">Урок</th>
                <th className="vlr-num">Макс.</th>
                <th className="vlr-num">%</th>
              </tr>
            </thead>
            <tbody>
              {data.blocks.map((b) => (
                <tr key={b.n}>
                  <td className="vlr-name">{reportBlockName(b)}</td>
                  {b.values.map((v, i) => (
                    <td key={i} className="vlr-num">
                      {b.max ? reportNumber(v) : '-'}
                    </td>
                  ))}
                  <td className="vlr-num">{b.max ? reportNumber(b.mean) : '-'}</td>
                  <td className="vlr-num">{b.max ? b.max : 'не учит.'}</td>
                  <td className="vlr-num">{percentText(b.percent)}</td>
                </tr>
              ))}
              <tr className="vlr-total">
                <td>Итог</td>
                {data.totalRow.values.map((v, i) => (
                  <td key={i} className="vlr-num">
                    {reportNumber(v)}
                  </td>
                ))}
                <td className="vlr-num">{reportNumber(data.totalRow.mean)}</td>
                <td className="vlr-num">{data.totalRow.max}</td>
                <td className="vlr-num">{percentText(data.totalRow.percent)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="Сильные стороны урока">
        <p>
          {data.strengths.length
            ? data.strengths.map((s) => `${s.code} ${s.title}`).join(', ')
            : 'Пунктов с полным баллом у всех наблюдателей нет.'}
        </p>
      </Section>
      <Section title="Слабые стороны урока">
        {data.weak.length ? (
          <table className="vlr-table">
            <thead>
              <tr>
                <th>Пункт</th>
                <th>Что отметили наблюдатели</th>
                <th className="vlr-num">Балл</th>
              </tr>
            </thead>
            <tbody>
              {data.weak.map((w) => (
                <tr key={w.code}>
                  <td className="vlr-name">
                    {w.code} {w.title}
                  </td>
                  <td>
                    {w.answers.map((a, i) => (
                      <div key={i}>
                        {a.name}: {reportQuotes(a.answer)}
                      </div>
                    ))}
                  </td>
                  <td className="vlr-num">
                    {reportNumber(w.value)} из {w.max}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Пунктов ниже 70% от максимума нет.</p>
        )}
        <p className="vlr-note">{REPORT_WEAK_NOTE}</p>
      </Section>
      <Section title="Отзывы наблюдателей">
        {data.reviews.map((r, i) => (
          <div key={i} className="vlr-review">
            <p className="vlr-review__head">
              <span className="vlr-accent">{nameOf(r.name)}</span> · по баллам: {levelLower(r.scoreLevel)} · оценка
              наблюдателя: {levelLower(r.observerLevel)}
            </p>
            <p className="vlr-review__text">{reportQuotes(r.text) || 'Общие выводы не заполнены.'}</p>
            {r.practice ? <p className="vlr-review__text">Что я возьму с собой: {reportQuotes(r.practice)}</p> : null}
          </div>
        ))}
      </Section>
    </article>
  );
}

/** Отчёт для учителя на экране в формате снимка. */
export default function TeacherLessonReportView({ report }: { report: TeacherLessonReport }) {
  if (report.format === 'with_scores') {
    return <FullLessonReportView data={report} forTeacher />;
  }
  return (
    <article className="vlr-paper" aria-label="Отчёт по уроку для учителя">
      <header className="vlr-head">
        <div>
          <h2 className="vlr-title">Отчёт по уроку</h2>
          <p className="vlr-strong">{[report.teacher, report.department].filter(Boolean).join(' · ')}</p>
          <p>
            {[dateRu(report.date), report.className ? `${report.className} класс` : '', report.subject, report.online ? 'онлайн' : '']
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="vlr-muted">Наблюдателей на уроке: {report.observerCount}</p>
        </div>
        <div className="vlr-corner vlr-corner--level">
          <span className="vlr-muted">Уровень урока</span>
          <strong className="vlr-level">{report.lessonLevel}</strong>
        </div>
      </header>
      <Section title="Блоки урока">
        <table className="vlr-table">
          <thead>
            <tr>
              <th>Блок</th>
              <th>Оценка</th>
            </tr>
          </thead>
          <tbody>
            {report.blocks.map((b) => (
              <tr key={b.n}>
                <td className="vlr-name">{reportBlockName(b)}</td>
                <td className="vlr-grade" style={{ color: TEACHER_GRADE_COLORS[b.grade] }}>
                  {b.grade}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section title="Сильные стороны урока">
        {report.strengths.length ? (
          <ul className="vlr-bullets">
            {report.strengths.map((s) => (
              <li key={s.code}>
                {s.code} {s.title}
              </li>
            ))}
          </ul>
        ) : (
          <p>Пунктов с полным баллом у всех наблюдателей нет.</p>
        )}
      </Section>
      <Section title="Над чем стоит работать">
        {report.growth.length ? (
          <table className="vlr-table">
            <thead>
              <tr>
                <th>Пункт</th>
                <th>Что отметили наблюдатели</th>
              </tr>
            </thead>
            <tbody>
              {report.growth.map((g) => (
                <tr key={g.code}>
                  <td className="vlr-name">
                    {g.code} {g.title}
                  </td>
                  <td className="vlr-muted">{g.answers.map((a) => `${a.name}: ${reportQuotes(a.answer)}`).join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Пунктов, над которыми стоит работать, нет.</p>
        )}
      </Section>
      <Section title="Отзывы наблюдателей">
        {report.reviews.map((r, i) => (
          <div key={i} className="vlr-review">
            <p className="vlr-review__head vlr-accent">
              {r.name} · оценка урока: {r.level}
            </p>
            <p className="vlr-review__text">{reportQuotes(r.text) || 'Общие выводы не заполнены.'}</p>
          </div>
        ))}
      </Section>
    </article>
  );
}
