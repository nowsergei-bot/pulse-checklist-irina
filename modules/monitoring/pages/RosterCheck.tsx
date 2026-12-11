import { useRef, useState } from 'react';
import { api } from './api';
import { readRosterCheckFile } from './rosterFile';

type Cand = { full_name: string; cls: string; groups: string[] };
type GroupRow = {
  group_id: number; file: string; title: string; digital: boolean; now: number; stay: number; come: number; leave: number;
  unmatched: number; total: number; file_teacher: string; pulse_teachers: string[]; teacher_differs: boolean;
  come_list: { full_name: string; cls: string; from: string[] }[]; leave_list: { full_name: string; to: string[] }[];
};
type Report = {
  summary: {
    rows: number; file_groups: number; groups_resolved: number; groups_unresolved: number; pulse_groups: number; matched: number;
    by_short_name: number; stay: number; come: number; leave: number; not_found: number; ambiguous: number; missing: number;
    module2_works: number; module2_movers: number; module2_rows: number;
  };
  groups: GroupRow[];
  digital_map: { file: string; teacher: string; rows: number; pulse: string; pulse_teachers: string[] }[];
  unresolved_groups: { file: string; teacher: string; rows: number; candidates: { title: string; teachers: string[] }[]; shared?: boolean }[];
  rows_unknown_group: { name: string; group: string }[];
  not_found: { name: string; listed: string; group: string; cls: string; near: Cand[] }[];
  ambiguous: { name: string; listed: string; group: string; cls: string; candidates: Cand[] }[];
  short_matches: { name: string; group: string; full_name: string }[];
  moves: { full_name: string; cls: string; from: string[]; to: string }[];
  leaving: { full_name: string; cls: string; group: string; to: string[] }[];
  missing: { full_name: string; cls: string; groups: string[]; in_file_group: boolean }[];
  untouched_groups: { title: string; now: number; teachers: string[] }[];
  checks: { name: string; listed: string; group: string; cls: string; question: string; outcome: string; found: Cand[] }[];
  two_in_file: { full_name: string; groups: string[]; now: string[] }[];
  two_now: { full_name: string; groups: string[]; in_file: string[] }[];
  module2: { full_name: string; work: string; entered_in: string; scores: number; to: string[] }[];
  module2_by_group: { group: string; students: number }[];
};

const cand = (c: Cand) => `${c.full_name}${c.cls ? `, ${c.cls}` : ''} · ${c.groups.length ? c.groups.join(', ') : 'нет в составах'}`;
const from = (list: string[]) => (list.length ? list.join(', ') : 'не было в составах');
const to = (list: string[]) => (list.length ? list.join(', ') : 'нет в файле');

function Fact({ value, label, tone }: { value: number; label: string; tone?: 'ok' | 'warn' | 'err' }) {
  return (
    <div className={`mon-imp__fact${tone ? ` mon-imp__fact--${tone}` : ''}`}>
      <span className="mon-imp__num">{value}</span>
      <span className="mon-imp__label">{label}</span>
    </div>
  );
}

function List<T>({ title, items, head, row, open, empty }: { title: string; items: T[]; head: string[]; row: (item: T) => (string | JSX.Element)[]; open?: boolean; empty?: string }) {
  if (!items.length) return empty ? <p className="mon-note">{title}: {empty}</p> : null;
  return (
    <details className="mon-imp__list" open={open}>
      <summary>{title} ({items.length})</summary>
      <table className="mon-table">
        <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{items.map((item, i) => <tr key={i}>{row(item).map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

const Cands = ({ list }: { list: Cand[] }) => (list.length ? <>{list.map((c, i) => <span key={i} className="mon-imp__cand">{cand(c)}</span>)}</> : <>нет похожих</>);

type Sheet = { name: string; head: string[]; rows: (string | number)[][] };

function sheets(r: Report): Sheet[] {
  return [
    { name: 'Группы', head: ['Группа в файле', 'Группа в Пульсе', 'Сейчас в модуле', 'Остаются', 'Приходят', 'Уходят', 'Не сопоставлены', 'Итог по файлу', 'Учитель в файле', 'Учителя в Пульсе', 'Учитель другой'],
      rows: r.groups.map(g => [g.file, g.title, g.now, g.stay, g.come, g.leave, g.unmatched, g.total, g.file_teacher, g.pulse_teachers.join(', '), g.teacher_differs ? 'да' : '']) },
    { name: 'Приходят', head: ['Ученик', 'Класс', 'Сейчас в группе', 'По файлу'], rows: r.moves.map(m => [m.full_name, m.cls, from(m.from), m.to]) },
    { name: 'Уходят', head: ['Ученик', 'Класс', 'Из группы', 'По файлу'], rows: r.leaving.map(m => [m.full_name, m.cls, m.group, to(m.to)]) },
    { name: 'Не найдены', head: ['Ученик в файле', 'Как в списке', 'Группа', 'Класс', 'Похожие в Пульсе'], rows: r.not_found.map(m => [m.name, m.listed, m.group, m.cls, m.near.map(cand).join('; ')]) },
    { name: 'Несколько', head: ['Ученик в файле', 'Группа', 'Класс', 'Кандидаты в Пульсе'], rows: r.ambiguous.map(m => [m.name, m.group, m.cls, m.candidates.map(cand).join('; ')]) },
    { name: 'Нет в файле', head: ['Ученик', 'Класс', 'Сейчас в группах', 'Группа есть в файле'], rows: r.missing.map(m => [m.full_name, m.cls, m.groups.join(', '), m.in_file_group ? 'да' : 'нет']) },
    { name: 'Проверить', head: ['Ученик в файле', 'Как в списке', 'Группа', 'Вопрос', 'Итог', 'В Пульсе'], rows: r.checks.map(m => [m.name, m.listed, m.group, m.question, m.outcome, m.found.map(cand).join('; ')]) },
    { name: 'Модуль 2', head: ['Ученик', 'Работа', 'Баллы внесены в группе', 'Заданий с баллом', 'По файлу'], rows: r.module2.map(m => [m.full_name, m.work, m.entered_in, m.scores, to(m.to)]) },
    { name: 'ЦГ', head: ['Группа в файле', 'Учитель в файле', 'Группа в Пульсе', 'Учителя в Пульсе'],
      rows: [...r.digital_map.map(d => [d.file, d.teacher, d.pulse, d.pulse_teachers.join(', ')]),
        ...r.unresolved_groups.map(u => [u.file, u.teacher, 'не сопоставлена', u.candidates.map(c => `${c.title}: ${c.teachers.join(', ')}`).join('; ')])] },
    { name: 'Две группы', head: ['Ученик', 'По файлу', 'Сейчас'], rows: [...r.two_in_file.map(m => [m.full_name, m.groups.join(', '), m.now.join(', ')]), ...r.two_now.filter(m => !r.two_in_file.some(f => f.full_name === m.full_name)).map(m => [m.full_name, m.in_file.join(', ') || 'нет в файле', m.groups.join(', ')])] },
  ];
}

async function download(r: Report) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  for (const t of sheets(r)) {
    const ws = wb.addWorksheet(t.name);
    ws.addRow(t.head).font = { bold: true };
    t.rows.forEach(row => ws.addRow(row));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    t.head.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(12, Math.min(40, h.length + 4)); });
  }
  const info = wb.addWorksheet('Пояснения');
  [
    ['Пробная сверка: ничего не записано. Сравнение с составами модуля на сегодня (загрузка из файла или Пульс, с поправками).'],
    ['Группы ЦГ из файла сопоставлены с группами ЦГ Пульса по параллели и фамилии учителя.'],
    ['Модуль 2: баллы, внесённые в группе, где ученика по файлу уже не будет. Сами баллы не переносятся.'],
    [`Выгружено: ${new Date().toLocaleString('ru-RU')}.`],
  ].forEach(row => info.addRow(row));
  info.getColumn(1).width = 110;
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `sverka_sostavov_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Сверка составов с файлом без записи: что изменится в группах, кого не нашли, есть ли баллы «Модуля 2» у переходящих.
export default function RosterCheck() {
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pick(file?: File) {
    if (!file) return;
    if (input.current) input.current.value = '';
    setBusy(true); setError(''); setReport(null); setFileName(file.name);
    try {
      const rows = await readRosterCheckFile(file);
      setReport(await api<Report>('/rosters/check', { method: 'POST', body: { rows } }));
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  const s = report?.summary;
  return (
    <section className="mon-imp">
      <div className="mon-imp__head">
        <div>
          <h3 className="mon-imp__title">Сверка составов с файлом</h3>
          <p className="mon-note">Только просмотр: файл сравнивается с составами модуля на сегодня, ничего не записывается. Группы ЦГ сопоставляются по параллели и учителю.</p>
        </div>
        <div className="mon-imp__actions">
          <input ref={input} type="file" accept=".xlsx" hidden onChange={e => pick(e.target.files?.[0])} />
          <button type="button" className="mon-btn mon-btn--ghost" disabled={busy} onClick={() => input.current?.click()}>Сверить файл Excel</button>
          {report ? <button type="button" className="mon-btn mon-btn--ghost" disabled={busy} onClick={() => download(report).catch(e => setError((e as Error).message))}>Скачать отчёт Excel</button> : null}
        </div>
      </div>
      {busy ? <p className="mon-note">Читаем файл и сверяем составы…</p> : null}
      {error ? <p className="mon-err" role="alert">{error}</p> : null}

      {report && s ? (
        <div className="mon-imp__report">
          <p className="mon-imp__kicker">Сверка · {fileName} · ничего не записано</p>
          <div className="mon-imp__facts">
            <Fact value={s.rows} label={`строк в файле, групп ${s.file_groups}`} />
            <Fact value={s.groups_resolved} label={`групп найдено в Пульсе из ${s.pulse_groups}`} tone="ok" />
            {s.groups_unresolved ? <Fact value={s.groups_unresolved} label="групп файла не сопоставлены" tone="err" /> : null}
            <Fact value={s.matched} label={`учеников сопоставлено (из них по фамилии и имени ${s.by_short_name})`} tone="ok" />
            <Fact value={s.stay} label="остаются в своей группе" />
            <Fact value={s.come} label="приходят в группу" tone={s.come ? 'warn' : undefined} />
            <Fact value={s.leave} label="уходят из группы" tone={s.leave ? 'warn' : undefined} />
            <Fact value={s.not_found} label="не найдены в Пульсе" tone={s.not_found ? 'err' : undefined} />
            <Fact value={s.ambiguous} label="несколько вариантов" tone={s.ambiguous ? 'err' : undefined} />
            <Fact value={s.missing} label="есть в составах, нет в файле" tone={s.missing ? 'warn' : undefined} />
            <Fact value={s.module2_movers} label={`переходящих с баллами «Модуля 2» (работ «Модуль 2»: ${s.module2_works})`} tone={s.module2_movers ? 'err' : 'ok'} />
          </div>

          <table className="mon-table mon-imp__groups">
            <thead>
              <tr><th>Группа в файле</th><th>В Пульсе</th>{['Сейчас', 'Остаются', 'Приходят', 'Уходят', 'Не сопост.', 'Итог'].map(h => <th key={h} className="mon-num">{h}</th>)}<th>Учитель</th></tr>
            </thead>
            <tbody>
              {report.groups.map(g => (
                <tr key={g.group_id}>
                  <td>{g.file}</td>
                  <td>{g.title}</td>
                  <td className="mon-num">{g.now}</td>
                  <td className="mon-num">{g.stay}</td>
                  <td className="mon-num" title={g.come_list.map(c => `${c.full_name}: из ${from(c.from)}`).join('\n')}>{g.come || ''}</td>
                  <td className="mon-num" title={g.leave_list.map(c => `${c.full_name}: ${to(c.to)}`).join('\n')}>{g.leave || ''}</td>
                  <td className={`mon-num${g.unmatched ? ' mon-imp__bad' : ''}`}>{g.unmatched || ''}</td>
                  <td className="mon-num">{g.total}</td>
                  <td>{g.teacher_differs ? <span className="mon-imp__bad">в Пульсе {g.pulse_teachers.join(', ')}</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <List title="Группы ЦГ: файл и Пульс" open items={report.digital_map} head={['В файле', 'Учитель в файле', 'В Пульсе', 'Учителя в Пульсе']}
            row={d => [d.file, d.teacher, d.pulse, d.pulse_teachers.join(', ')]} />
          <List title="Группы файла, которые не удалось сопоставить" open items={report.unresolved_groups} head={['В файле', 'Учитель в файле', 'Строк', 'Варианты в Пульсе']}
            row={u => [u.file, u.teacher, String(u.rows), u.candidates.length ? <>{u.candidates.map((c, i) => <span key={i} className="mon-imp__cand">{c.title}: {c.teachers.join(', ') || 'без учителя'}{u.shared ? ' (на неё указывают две группы файла)' : ''}</span>)}</> : 'нет такой группы']} />
          <List title="Не найдены в Пульсе" open empty="нет" items={report.not_found} head={['Ученик в файле', 'Группа', 'Класс', 'Похожие в Пульсе']}
            row={r => [<>{r.name}{r.listed !== r.name ? <span className="mon-rost__from">в списке: {r.listed}</span> : null}</>, r.group, r.cls, <Cands list={r.near} />]} />
          <List title="Несколько вариантов или только фамилия" open empty="нет" items={report.ambiguous} head={['Ученик в файле', 'Группа', 'Класс', 'Кандидаты в Пульсе']}
            row={r => [r.name, r.group, r.cls, <Cands list={r.candidates} />]} />
          <List title="Есть в составах модуля, нет ни в одной группе файла" open empty="нет" items={report.missing} head={['Ученик', 'Класс', 'Сейчас в группах']}
            row={r => [r.full_name, r.cls, <>{r.groups.join(', ')}{r.in_file_group ? null : <span className="mon-rost__from">группы нет в файле</span>}</>]} />
          <List title="Строки «Проверить»" open empty="нет" items={report.checks} head={['Ученик в файле', 'Группа', 'Вопрос', 'В Пульсе']}
            row={r => [<>{r.name}{r.listed !== r.name ? <span className="mon-rost__from">в списке: {r.listed}</span> : null}</>, r.group, r.question, <><b>{r.outcome}</b> <Cands list={r.found} /></>]} />
          <List title="Баллы «Модуля 2» у тех, кто меняет группу" open empty={s.module2_works ? 'нет' : 'работ «Модуль 2» с баллами пока нет'} items={report.module2}
            head={['Ученик', 'Работа', 'Внесены в группе', 'Заданий с баллом', 'По файлу']}
            row={r => [r.full_name, r.work, r.entered_in, String(r.scores), to(r.to)]} />
          <List title="Приходят в группу" items={report.moves} head={['Ученик', 'Класс', 'Сейчас', 'По файлу']} row={r => [r.full_name, r.cls, from(r.from), r.to]} />
          <List title="Уходят из группы" items={report.leaving} head={['Ученик', 'Класс', 'Из группы', 'По файлу']} row={r => [r.full_name, r.cls, r.group, to(r.to)]} />
          <List title="В двух группах по файлу" items={report.two_in_file} head={['Ученик', 'По файлу', 'Сейчас']} row={r => [r.full_name, r.groups.join(', '), r.now.join(', ')]} />
          <List title="Сейчас в двух группах" items={report.two_now} head={['Ученик', 'Сейчас', 'По файлу']} row={r => [r.full_name, r.groups.join(', '), r.in_file.join(', ') || 'нет в файле']} />
          <List title="Сопоставлены по фамилии и имени" items={report.short_matches} head={['Ученик в файле', 'В Пульсе', 'Группа']} row={r => [r.name, r.full_name, r.group]} />
          <List title="Группы Пульса, которых нет в файле" open items={report.untouched_groups} head={['Группа', 'Сейчас учеников', 'Учителя']} row={r => [r.title, String(r.now), r.teachers.join(', ')]} />
        </div>
      ) : null}
    </section>
  );
}
