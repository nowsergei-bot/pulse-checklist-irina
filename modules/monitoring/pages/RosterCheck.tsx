import { useRef, useState } from 'react';
import { api, useApi } from './api';
import Dialog from './Dialog';
import { readRosterCheckFile, type CheckRow } from './rosterFile';

type Cand = { full_name: string; cls: string; groups: string[] };
type GroupRow = {
  group_id: number; file: string; title: string; digital: boolean; now: number; stay: number; come: number; leave: number;
  unmatched: number; skipped: number; total: number; file_teacher: string; pulse_teachers: string[]; teacher_differs: boolean;
  come_list: { full_name: string; cls: string; from: string[] }[]; leave_list: { full_name: string; to: string[] }[];
};
type Decision = {
  key: string; kind: 'not_found' | 'ambiguous' | 'two_groups'; title: string; group: string; cls: string; question: string;
  options: { value: string; label: string }[]; value: string | null; default: string | null;
};
type TeacherRow = {
  group_id: number; file: string; title: string; status: 'same' | 'differs' | 'not_found' | 'ambiguous';
  file_teachers: { text: string; status: string; full_name: string | null; no_role: boolean; candidates: string[] }[]; now: string[];
};
type Move = { key: string; full_name: string; work: string; entered_in: string; scores: number; to: string[]; movable: boolean; reason: string; held_on: string | null };
type Report = {
  token: string;
  summary: {
    rows: number; file_groups: number; groups_resolved: number; groups_unresolved: number; pulse_groups: number; matched: number;
    by_short_name: number; stay: number; come: number; leave: number; not_found: number; ambiguous: number; missing: number;
    untouched_groups: number; decisions: number; pending: number; module2_works: number; module2_movers: number; module2_rows: number;
    teachers_same: number; teachers_change: number; teachers_problem: number;
  };
  groups: GroupRow[];
  digital_map: { file: string; teacher: string; rows: number; pulse: string; pulse_teachers: string[] }[];
  unresolved_groups: { file: string; teacher: string; rows: number; candidates: { title: string; teachers: string[] }[]; shared?: boolean }[];
  decisions: Decision[];
  not_found: { name: string; listed: string; group: string; cls: string; near: Cand[] }[];
  ambiguous: { name: string; listed: string; group: string; cls: string; candidates: Cand[] }[];
  short_matches: { name: string; group: string; full_name: string }[];
  moves: { full_name: string; cls: string; from: string[]; to: string }[];
  leaving: { full_name: string; cls: string; group: string; to: string[] }[];
  missing: { full_name: string; cls: string; groups: string[]; stays_in: string[] }[];
  untouched_groups: { group_id: number; title: string; now: number; teachers: string[]; students: { full_name: string; cls: string }[] }[];
  checks: { name: string; listed: string; group: string; cls: string; question: string; outcome: string; found: Cand[] }[];
  two_in_file: { full_name: string; groups: string[]; now: string[] }[];
  two_now: { full_name: string; groups: string[]; in_file: string[] }[];
  module2: Move[];
  module2_works: { id: number; title: string; parallel: number; held_on: string | null; scores: number }[];
  teachers: TeacherRow[];
};
const TEACHER_STATUS: Record<TeacherRow['status'], string> = { same: 'совпадает', differs: 'обновится при загрузке', not_found: 'не найден в Пульсе, не меняется', ambiguous: 'несколько учётных записей, не меняется' };
const fileTeacher = (t: TeacherRow['file_teachers'][number]) => (t.full_name ? `${t.full_name}${t.no_role ? ' (нет роли «Учитель»)' : ''}` : t.candidates.length ? `${t.text}: ${t.candidates.join(' или ')}` : `${t.text}: нет учётной записи`);
type Load = { id: number; from_date: string; groups_count: number; students_count: number; scores_moved: number; created_by_name: string | null; created_at: string; cancelled_at: string | null; cancelled_by_name: string | null };

const cand = (c: Cand) => `${c.full_name}${c.cls ? `, ${c.cls}` : ''} · ${c.groups.length ? c.groups.join(', ') : 'нет в составах'}`;
const from = (list: string[]) => (list.length ? list.join(', ') : 'не было в составах');
const to = (list: string[]) => (list.length ? list.join(', ') : 'нет в файле');
const KIND: Record<Decision['kind'], string> = { not_found: 'не найден', ambiguous: 'несколько', two_groups: 'две группы' };

function toDisplay(iso: string | null | undefined) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}
function typeDate(text: string) {
  const digits = text.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('.');
}
function toIso(text: string): string | undefined {
  const m = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return undefined;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) ? iso : undefined;
}
function today() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}
const when = (stamp: string) => new Date(stamp).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// «Итог» только те, кто будет в группе; не решённые и «не добавлять» отдельно.
function totalText(g: GroupRow) {
  const extra = [g.unmatched ? `+${g.unmatched} не решено` : '', g.skipped ? `${g.skipped} не добавлять` : ''].filter(Boolean).join(', ');
  return extra ? <>{g.total} <span className="mon-imp__bad">{extra}</span></> : String(g.total);
}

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

function sheets(r: Report, keep: Set<string>, fromIso: string | null): Sheet[] {
  const choice = (d: Decision) => (d.value === null ? 'не решено' : d.options.find(o => o.value === d.value)?.label || '');
  return [
    { name: 'Группы', head: ['Группа в файле', 'Группа в Пульсе', 'Сейчас в модуле', 'Остаются', 'Приходят', 'Уходят', 'Итог', 'Не решено', 'Не добавлять', 'Учитель в файле', 'Учителя в Пульсе', 'Учитель другой'],
      rows: r.groups.map(g => [g.file, g.title, g.now, g.stay, g.come, g.leave, g.total, g.unmatched, g.skipped, g.file_teacher, g.pulse_teachers.join(', '), g.teacher_differs ? 'да' : '']) },
    { name: 'Спорные', head: ['Что', 'Ученик в файле', 'Группа', 'Класс', 'Вопрос', 'Решение', 'Варианты'],
      rows: r.decisions.map(d => [KIND[d.kind], d.title, d.group, d.cls, d.question, choice(d), d.options.map(o => o.label).join('; ')]) },
    { name: 'Приходят', head: ['Ученик', 'Класс', 'Сейчас в группе', 'По файлу'], rows: r.moves.map(m => [m.full_name, m.cls, from(m.from), m.to]) },
    { name: 'Уходят', head: ['Ученик', 'Класс', 'Из группы', 'По файлу'], rows: r.leaving.map(m => [m.full_name, m.cls, m.group, to(m.to)]) },
    { name: 'Не найдены', head: ['Ученик в файле', 'Как в списке', 'Группа', 'Класс', 'Похожие в Пульсе'], rows: r.not_found.map(m => [m.name, m.listed, m.group, m.cls, m.near.map(cand).join('; ')]) },
    { name: 'Несколько', head: ['Ученик в файле', 'Группа', 'Класс', 'Кандидаты в Пульсе'], rows: r.ambiguous.map(m => [m.name, m.group, m.cls, m.candidates.map(cand).join('; ')]) },
    { name: 'Нет в файле', head: ['Ученик', 'Класс', 'Сейчас в группах', 'Остаётся в группах не из файла'], rows: r.missing.map(m => [m.full_name, m.cls, m.groups.join(', '), m.stays_in.join(', ')]) },
    { name: 'Группы не из файла', head: ['Группа', 'Ученик', 'Класс'], rows: r.untouched_groups.flatMap(g => (g.students.length ? g.students.map(s => [g.title, s.full_name, s.cls]) : [[g.title, '', '']])) },
    { name: 'Проверить', head: ['Ученик в файле', 'Как в списке', 'Группа', 'Вопрос', 'Итог', 'В Пульсе'], rows: r.checks.map(m => [m.name, m.listed, m.group, m.question, m.outcome, m.found.map(cand).join('; ')]) },
    { name: 'Модуль 2', head: ['Ученик', 'Работа', 'Баллы внесены в группе', 'Заданий с баллом', 'По файлу', 'Баллы'],
      rows: r.module2.map(m => [m.full_name, m.work, m.entered_in, m.scores, to(m.to), !m.movable ? m.reason : m.held_on && fromIso && m.held_on < fromIso ? 'работа раньше даты загрузки, остаются в прежней группе' : keep.has(m.key) ? 'остаются в старой группе' : 'переносятся в новую группу']) },
    { name: 'Учителя', head: ['Группа в файле', 'Группа в Пульсе', 'По файлу', 'Сейчас в модуле', 'Итог'],
      rows: r.teachers.map(t => [t.file, t.title, t.file_teachers.map(fileTeacher).join('; '), t.now.join(', '), TEACHER_STATUS[t.status]]) },
    { name: 'ЦГ', head: ['Группа в файле', 'Учитель в файле', 'Группа в Пульсе', 'Учителя в Пульсе'],
      rows: [...r.digital_map.map(d => [d.file, d.teacher, d.pulse, d.pulse_teachers.join(', ')]),
        ...r.unresolved_groups.map(u => [u.file, u.teacher, 'не сопоставлена', u.candidates.map(c => `${c.title}: ${c.teachers.join(', ')}`).join('; ')])] },
    { name: 'Две группы', head: ['Ученик', 'По файлу', 'Сейчас'], rows: [...r.two_in_file.map(m => [m.full_name, m.groups.join(', '), m.now.join(', ')]), ...r.two_now.filter(m => !r.two_in_file.some(f => f.full_name === m.full_name)).map(m => [m.full_name, m.in_file.join(', ') || 'нет в файле', m.groups.join(', ')])] },
  ];
}

async function download(r: Report, keep: Set<string>, fromIso: string | null) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  for (const t of sheets(r, keep, fromIso)) {
    const ws = wb.addWorksheet(t.name);
    ws.addRow(t.head).font = { bold: true };
    t.rows.forEach(row => ws.addRow(row));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    t.head.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(12, Math.min(40, h.length + 4)); });
  }
  const info = wb.addWorksheet('Пояснения');
  [
    ['Сверка: ничего не записано. Сравнение с составами модуля на сегодня (загрузки, файл или Пульс, поправки).'],
    ['«Итог»: кто будет в группе после загрузки. Не решённые спорные строки и «не добавлять» в итог не входят.'],
    ['Группы ЦГ из файла сопоставлены с группами ЦГ Пульса по параллели и фамилии учителя. Группы, которых нет в файле, не меняются.'],
    ['Модуль 2: баллы, внесённые в группе, где ученика после загрузки не будет. По умолчанию переносятся с учеником в новую группу.'],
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

// Сверка составов с файлом и загрузка новых составов с даты. Сверка ничего не записывает; спорные строки
// решаются прямо в отчёте, отчёт пересчитывается. Загрузка доступна, когда все спорные строки решены.
export default function RosterCheck({ onLoaded }: { onLoaded?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const { data: loads, reload: reloadLoads } = useApi<{ loads: Load[] }>('/rosters/loads');
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<CheckRow[] | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [date, setDate] = useState(today());
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState<'load' | Load | null>(null);

  async function recheck(nextRows: CheckRow[], decisions: Record<string, string>) {
    setBusy(true); setError('');
    try {
      setReport(await api<Report>('/rosters/check', { method: 'POST', body: { rows: nextRows, decisions } }));
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  async function pick(file?: File) {
    if (!file) return;
    if (input.current) input.current.value = '';
    setReport(null); setRows(null); setChosen({}); setKeep(new Set()); setMessage(''); setError(''); setFileName(file.name);
    try {
      const read = await readRosterCheckFile(file);
      setRows(read);
      await recheck(read, {});
    } catch (e) { setError((e as Error).message); }
  }

  function choose(key: string, value: string) {
    if (!rows) return;
    const next = { ...chosen, [key]: value };
    setChosen(next);
    recheck(rows, next);
  }

  function toggleKeep(key: string) {
    const next = new Set(keep);
    if (next.has(key)) next.delete(key); else next.add(key);
    setKeep(next);
  }

  const fromIso = toIso(date);
  async function load() {
    if (!rows || !report || !fromIso) return;
    setBusy(true); setError('');
    try {
      const r = await api<{ groups: number; students: number; scores_moved: number; moved_students: number; teacher_groups: number }>('/rosters/check/apply', {
        method: 'POST', body: { rows, decisions: chosen, token: report.token, from_date: fromIso, keep_scores: [...keep] },
      });
      setMessage(`Составы загружены с ${date}: групп ${r.groups}, учеников ${r.students}. Перенесено баллов «Модуля 2»: ${r.scores_moved}, учеников: ${r.moved_students}. Учителя обновлены в группах: ${r.teacher_groups}.`);
      setReport(null); setRows(null);
      reloadLoads(); onLoaded?.();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); setConfirm(null); }
  }

  async function cancelLoad(l: Load) {
    setBusy(true); setError('');
    try {
      const r = await api<{ scores_returned: number }>(`/rosters/loads/${l.id}/cancel`, { method: 'POST', body: {} });
      setMessage(`Загрузка с ${toDisplay(l.from_date)} отменена, составы прежние. Возвращено баллов «Модуля 2»: ${r.scores_returned}.`);
      reloadLoads(); onLoaded?.();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); setConfirm(null); }
  }

  const s = report?.summary;
  const active = (loads?.loads || []).filter(l => !l.cancelled_at);
  const earlier = (report?.module2_works || []).filter(w => w.held_on && fromIso && w.held_on < fromIso);
  const earlierScored = earlier.filter(w => w.scores > 0);
  const earlierEmpty = earlier.filter(w => !w.scores);
  const beforeDate = (m: Move) => Boolean(m.held_on && fromIso && m.held_on < fromIso);
  const moving = report ? report.module2.filter(m => m.movable && !keep.has(m.key) && !beforeDate(m)) : [];
  const canLoad = Boolean(report && s && !s.pending && fromIso && report.groups.length && !busy);
  return (
    <section className="mon-imp">
      <div className="mon-imp__head">
        <div>
          <h3 className="mon-imp__title">Сверка и загрузка составов с даты</h3>
          <p className="mon-note">Сверка сравнивает файл с составами модуля на сегодня и ничего не записывает. Загрузка меняет составы групп из файла с выбранной даты: прежние работы остаются с прежними составами, группы не из файла не меняются.</p>
          {active.map(l => (
            <p key={l.id} className="mon-note">
              Действует загрузка с {toDisplay(l.from_date)} ({when(l.created_at)}, {l.created_by_name || 'автор не определён'}): групп {l.groups_count}, учеников {l.students_count}, перенесено баллов {l.scores_moved}.{' '}
              <button type="button" className="mon-link mon-link--muted" disabled={busy} onClick={() => setConfirm(l)}>Отменить загрузку</button>
            </p>
          ))}
        </div>
        <div className="mon-imp__actions">
          <input ref={input} type="file" accept=".xlsx" hidden onChange={e => pick(e.target.files?.[0])} />
          <button type="button" className="mon-btn mon-btn--ghost" disabled={busy} onClick={() => input.current?.click()}>Сверить файл Excel</button>
          {report ? <button type="button" className="mon-btn mon-btn--ghost" disabled={busy} onClick={() => download(report, keep, fromIso ?? null).catch(e => setError((e as Error).message))}>Скачать отчёт Excel</button> : null}
        </div>
      </div>
      {busy && !report ? <p className="mon-note">Читаем файл и сверяем составы…</p> : null}
      {error ? <p className="mon-err" role="alert">{error}</p> : null}
      {message ? <p className="mon-alert mon-alert--ok" role="status">{message}</p> : null}

      {report && s ? (
        <div className="mon-imp__report">
          <p className="mon-imp__kicker">Сверка · {fileName} · ничего не записано{busy ? ' · пересчитываем…' : ''}</p>
          <div className="mon-imp__facts">
            <Fact value={s.rows} label={`строк в файле, групп ${s.file_groups}`} />
            <Fact value={s.groups_resolved} label={`групп найдено в Пульсе из ${s.pulse_groups}`} tone="ok" />
            {s.groups_unresolved ? <Fact value={s.groups_unresolved} label="групп файла не сопоставлены" tone="err" /> : null}
            <Fact value={s.matched} label={`учеников будет в группах из файла (по фамилии и имени ${s.by_short_name})`} tone="ok" />
            <Fact value={s.stay} label="остаются в своей группе" />
            <Fact value={s.come} label="приходят в группу" tone={s.come ? 'warn' : undefined} />
            <Fact value={s.leave} label="уходят из группы" tone={s.leave ? 'warn' : undefined} />
            <Fact value={s.pending} label={`спорных строк не решено из ${s.decisions}`} tone={s.pending ? 'err' : 'ok'} />
            <Fact value={s.missing} label="нет ни в одной группе файла" tone={s.missing ? 'warn' : undefined} />
            <Fact value={s.untouched_groups} label="групп нет в файле, не меняются" />
            <Fact value={s.teachers_change} label={`групп со сменой учителя (совпадает ${s.teachers_same})`} tone={s.teachers_change ? 'warn' : 'ok'} />
            {s.teachers_problem ? <Fact value={s.teachers_problem} label="групп, где учитель файла не найден однозначно" tone="err" /> : null}
            <Fact value={s.module2_movers} label={`переходящих с баллами «Модуля 2» (работ: ${s.module2_works})`} tone={s.module2_movers ? 'warn' : 'ok'} />
          </div>

          <table className="mon-table mon-imp__groups">
            <thead>
              <tr><th>Группа в файле</th><th>В Пульсе</th>{['Сейчас', 'Остаются', 'Приходят', 'Уходят', 'Итог'].map(h => <th key={h} className="mon-num">{h}</th>)}<th>Учитель</th></tr>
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
                  <td className="mon-num">{totalText(g)}</td>
                  <td>{g.teacher_differs ? <span className="mon-imp__bad">в Пульсе {g.pulse_teachers.join(', ')}</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {report.decisions.length ? (
            <details className="mon-imp__list" open>
              <summary>Спорные строки: решение до загрузки ({report.decisions.length}, не решено {s.pending})</summary>
              <table className="mon-table">
                <thead><tr><th>Что</th><th>Ученик в файле</th><th>Группа</th><th>Вопрос</th><th>Решение</th></tr></thead>
                <tbody>
                  {report.decisions.map(d => (
                    <tr key={d.key}>
                      <td className={d.value === null ? 'mon-imp__bad' : undefined}>{KIND[d.kind]}</td>
                      <td>{d.title}{d.cls ? <span className="mon-rost__from">класс {d.cls}</span> : null}</td>
                      <td>{d.group}</td>
                      <td>{d.question}</td>
                      <td>
                        <select className="mon-input mon-select" value={d.value ?? ''} disabled={busy} onChange={e => choose(d.key, e.target.value)} aria-label={`Решение: ${d.title}`}>
                          {d.value === null ? <option value="">Выберите</option> : null}
                          {d.options.map(o => <option key={o.value} value={o.value}>{o.label}{o.value === d.default && d.kind !== 'two_groups' ? ' (уже в этой группе)' : ''}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}

          <List title="Группы ЦГ: файл и Пульс" open items={report.digital_map} head={['В файле', 'Учитель в файле', 'В Пульсе', 'Учителя в Пульсе']}
            row={d => [d.file, d.teacher, d.pulse, d.pulse_teachers.join(', ')]} />
          <List title="Учителя: файл и модуль расходятся" open empty="совпадают во всех группах" items={report.teachers.filter(t => t.status !== 'same')}
            head={['Группа', 'По файлу (без иностранных коллег)', 'Сейчас в модуле', 'При загрузке']}
            row={t => [t.file, <>{t.file_teachers.map((x, i) => <span key={i} className="mon-imp__cand">{fileTeacher(x)}</span>)}</>, t.now.join(', ') || 'нет', <span className={t.status === 'differs' ? undefined : 'mon-imp__bad'}>{TEACHER_STATUS[t.status]}</span>]} />
          <List title="Группы файла, которые не удалось сопоставить" open items={report.unresolved_groups} head={['В файле', 'Учитель в файле', 'Строк', 'Варианты в Пульсе']}
            row={u => [u.file, u.teacher, String(u.rows), u.candidates.length ? <>{u.candidates.map((c, i) => <span key={i} className="mon-imp__cand">{c.title}: {c.teachers.join(', ') || 'без учителя'}{u.shared ? ' (на неё указывают две группы файла)' : ''}</span>)}</> : 'нет такой группы']} />
          <List title="Нет ни в одной группе файла" open empty="нет" items={report.missing} head={['Ученик', 'Класс', 'Сейчас в группах из файла', 'Остаётся']}
            row={r => [r.full_name, r.cls, r.groups.join(', '), r.stays_in.length ? r.stays_in.join(', ') : 'нигде']} />
          {report.untouched_groups.length ? (
            <details className="mon-imp__list">
              <summary>Группа не была в файле, состав не меняется ({report.untouched_groups.length})</summary>
              <table className="mon-table">
                <thead><tr><th>Группа</th><th className="mon-num">Учеников</th><th>Учителя</th><th>Ученики</th></tr></thead>
                <tbody>{report.untouched_groups.map(g => <tr key={g.group_id}><td>{g.title}</td><td className="mon-num">{g.now}</td><td>{g.teachers.join(', ')}</td><td>{g.students.map(x => x.full_name).join(', ')}</td></tr>)}</tbody>
              </table>
            </details>
          ) : null}
          <List title="Строки «Проверить»" open empty="нет" items={report.checks} head={['Ученик в файле', 'Группа', 'Вопрос', 'В Пульсе']}
            row={r => [<>{r.name}{r.listed !== r.name ? <span className="mon-rost__from">в списке: {r.listed}</span> : null}</>, r.group, r.question, <><b>{r.outcome}</b> <Cands list={r.found} /></>]} />

          {report.module2.length ? (
            <details className="mon-imp__list" open>
              <summary>Баллы «Модуля 2» у тех, кто меняет группу ({report.module2.length})</summary>
              <p className="mon-note">По умолчанию баллы переносятся вместе с учеником в новую группу, в истории пометка «перенесено при смене состава». Снимите галочку, чтобы оставить баллы в старой группе.</p>
              <table className="mon-table">
                <thead><tr><th>Перенести</th><th>Ученик</th><th>Работа</th><th>Внесены в группе</th><th className="mon-num">Заданий с баллом</th><th>Новая группа</th></tr></thead>
                <tbody>
                  {report.module2.map(m => (
                    <tr key={m.key}>
                      <td>{m.movable && !beforeDate(m) ? <input type="checkbox" checked={!keep.has(m.key)} onChange={() => toggleKeep(m.key)} aria-label={`Перенести баллы: ${m.full_name}`} /> : 'нет'}</td>
                      <td>{m.full_name}</td>
                      <td>{m.work}</td>
                      <td>{m.entered_in}</td>
                      <td className="mon-num">{m.scores}</td>
                      <td>{to(m.to)}{!m.movable ? <span className="mon-rost__from">{m.reason}</span> : beforeDate(m) ? <span className="mon-rost__from">работа раньше {date}, баллы остаются в прежней группе</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : <p className="mon-note">Баллы «Модуля 2» у тех, кто меняет группу: {s.module2_works ? 'нет' : 'работ «Модуль 2» пока нет'}.</p>}

          <List title="Приходят в группу" items={report.moves} head={['Ученик', 'Класс', 'Сейчас', 'По файлу']} row={r => [r.full_name, r.cls, from(r.from), r.to]} />
          <List title="Уходят из группы" items={report.leaving} head={['Ученик', 'Класс', 'Из группы', 'По файлу']} row={r => [r.full_name, r.cls, r.group, to(r.to)]} />
          <List title="В двух группах по файлу" items={report.two_in_file} head={['Ученик', 'По файлу', 'Сейчас']} row={r => [r.full_name, r.groups.join(', '), r.now.join(', ')]} />
          <List title="Сейчас в двух группах" items={report.two_now} head={['Ученик', 'Сейчас', 'По файлу']} row={r => [r.full_name, r.groups.join(', '), r.in_file.join(', ') || 'нет в файле']} />
          <List title="Сопоставлены по фамилии и имени" items={report.short_matches} head={['Ученик в файле', 'В Пульсе', 'Группа']} row={r => [r.name, r.full_name, r.group]} />

          <div className="mon-imp__apply">
            <label className="mon-field">
              <span className="mon-label">Новые составы действуют с</span>
              <input className="mon-input mon-input--date" inputMode="numeric" placeholder="ДД.ММ.ГГГГ" value={date} onChange={e => setDate(typeDate(e.target.value))} />
            </label>
            <button type="button" className="mon-btn mon-btn--primary" disabled={!canLoad} onClick={() => setConfirm('load')}>Загрузить составы</button>
            <span className="mon-note">
              {s.pending ? `Сначала решите спорные строки: осталось ${s.pending}.` : !fromIso ? 'Укажите дату в виде ДД.ММ.ГГГГ.' : 'Перед записью сохраняется копия составов всех групп; загрузку можно отменить.'}
            </span>
          </div>
          {earlier.length ? (
            <>
              {earlierScored.length ? (
                <p className="mon-err">Есть работы «Модуль 2» с баллами до выбранной даты: {earlierScored.length}. Они останутся по прежним составам. {earlierScored.map(w => `${w.title}, ${w.parallel} параллель, ${toDisplay(w.held_on)}`).join('; ')}.</p>
              ) : null}
              {earlierEmpty.length ? (
                <p className="mon-note">Работы «Модуль 2» с датой раньше {date}, баллов пока нет: {earlierEmpty.map(w => `${w.title}, ${w.parallel} параллель, ${toDisplay(w.held_on)}`).join('; ')}. Они тоже будут по прежним составам.</p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {confirm === 'load' && s ? (
        <Dialog title="Загрузить составы?" confirmLabel="Загрузить" busy={busy} onConfirm={load} onCancel={() => setConfirm(null)}>
          <p>Групп: {report?.groups.length}, учеников: {s.matched}. Составы этих групп меняются с {date}: для работ с этой даты и позже, в том числе «Модуля 2».</p>
          <p>«Модуль 1», входное тестирование и другие работы до {date} остаются с прежними составами. Группы, которых нет в файле, не меняются.</p>
          {earlierScored.length ? <p className="mon-err">Есть работы «Модуль 2» с баллами до выбранной даты: {earlierScored.length}. Они останутся по прежним составам.</p> : null}
          <p>Учителя из файла назначаются в группах: {s.teachers_change}. Назначение действует сразу для всех работ группы; иностранные коллеги не назначаются.</p>
          <p>Баллы «Модуля 2» переносятся в новую группу, учеников: {new Set(moving.map(m => m.full_name)).size}{keep.size ? `; остаются в старой группе: ${keep.size}` : ''}.</p>
        </Dialog>
      ) : null}
      {confirm && confirm !== 'load' ? (
        <Dialog title="Отменить загрузку составов?" confirmLabel="Отменить загрузку" busy={busy} onConfirm={() => cancelLoad(confirm)} onCancel={() => setConfirm(null)}>
          <p>Составы снова станут такими, какими были до загрузки с {toDisplay(confirm.from_date)}. Перенесённые баллы «Модуля 2» вернутся в прежние группы.</p>
        </Dialog>
      ) : null}
    </section>
  );
}
