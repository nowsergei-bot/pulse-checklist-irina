import { useState } from 'react';
import type { Point } from './Dynamics';
import { BAND_LEGEND, percentBand } from './palette';

// Таблица «группа × работа» над вкладками работ (Ира, 28.10): процент по каждой работе со значком к предыдущей
// работе группы, «К старту» в пунктах. Строка параллели посчитана сервером только по ученикам с входным.

type Paired = { m: number; before?: number; after?: number } | null;
type Cell = { percent: number; n: number; trend: 'up' | 'down' | 'same' | null; paired?: Paired } | null;
type ToStart = { diff: number; kind: 'up' | 'down' | 'same'; n?: number; start?: number; last?: number } | { kind: 'one' } | { kind: 'no_start' } | null;

// Подсказка при наведении (и фокусе с клавиатуры): откуда значок и «К старту».
function Tip({ text, children }: { text: string | null; children: JSX.Element }) {
  if (!text) return children;
  return <span className="mon-wt__tipwrap" tabIndex={0}>{children}<span className="mon-wt__tip" role="tooltip">{text}</span></span>;
}
const cellTip = (c: NonNullable<Cell>) => {
  const p = c.paired;
  if (!p) return `Учеников в работе: ${c.n}.`;
  if (!p.m) return `Учеников в работе: ${c.n}. Из них есть и в предыдущей работе: 0, значка нет.`;
  return `Учеников в работе: ${c.n}. Из них есть и в предыдущей работе: ${p.m}. Их средний: было ${p.before}%, стало ${p.after}%.`;
};
type Row = { cells: Cell[]; to_start: ToStart };
export type WorkTableData = {
  groups: ({ group_id: number; title: string } & Record<string, Row | number | string>)[];
  parallel: Record<string, Row>;
  roster_note?: string | null;
};

const heat = (v: number) => `mon-band--${percentBand(v)}`;
const ICON = { up: '▲', down: '▼', same: '●' } as const;
const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '+0');

function Td({ c, total, par }: { c: Cell; total: Cell; par: boolean }) {
  if (!c) {
    return <td><span className={`mon-wt__cell ${total ? 'is-nodata' : 'is-none'}`}>{total ? 'нет данных' : 'не внесено'}</span></td>;
  }
  const body = (
    <span className={`mon-wt__cell ${heat(c.percent)}`} title={par ? `${c.n} ${c.n % 10 === 1 && c.n % 100 !== 11 ? 'ученик' : 'учеников'} с этой работой и входным` : undefined}>
      {c.percent}%{c.trend ? <i className={`is-${c.trend}`}>{ICON[c.trend]}</i> : null}
    </span>
  );
  return <td>{par ? body : <Tip text={cellTip(c)}>{body}</Tip>}</td>;
}

function Start({ t }: { t: ToStart }) {
  if (!t) return <td className="mon-wt__start" />;
  if (t.kind === 'one') return <td className="mon-wt__start is-note">одна работа</td>;
  if (t.kind === 'no_start') return <td className="mon-wt__start is-note">нет входного</td>;
  const d = t as { diff: number; kind: string; n?: number; start?: number; last?: number };
  const text = d.n ? `Ученики, которые сейчас в группе: ${d.n}. Их входное: ${d.start}%, последняя работа: ${d.last}%.` : null;
  return <td className={`mon-wt__start is-${d.kind}`}><Tip text={text}><span>{signed(d.diff)} п.</span></Tip></td>;
}

export default function WorkTable({ table, points, sections, parallel, threshold }: {
  table: WorkTableData; points: Point[]; sections: { code: string; name: string }[]; parallel: number; threshold: number;
}) {
  const [code, setCode] = useState('total');
  const section = sections.find(s => s.code === code) || sections[0];
  const rowOf = (g: WorkTableData['groups'][number], c: string) => g[c] as Row;
  // По входному выбранного раздела, от высокого к низкому; без входного внизу.
  const groups = [...table.groups].sort((a, b) => (rowOf(b, section.code).cells[0]?.percent ?? -1) - (rowOf(a, section.code).cells[0]?.percent ?? -1) || a.title.localeCompare(b.title, 'ru', { numeric: true }));
  const par = table.parallel[section.code];
  return (
    <section className="mon-dyn__block mon-wt">
      <div className="mon-dyn__block-head">
        <div>
          <h3 className="mon-dyn__title">Динамика: {section.name.toLowerCase()}, {parallel} параллель</h3>
          <p className="mon-dyn__note">Проценты в клетках по составу группы на дату работы. Значки и «К старту» по одним и тем же ученикам, поэтому могут не совпадать с разницей процентов в клетках. Наведи на клетку или на «К старту», чтобы увидеть, по кому они посчитаны. Строка параллели: только ученики, у которых есть и работа, и входное.</p>
        </div>
        <div className="mon-segmented" role="group" aria-label="Раздел">
          {sections.map(s => <button key={s.code} type="button" className={s.code === section.code ? 'is-current' : undefined} onClick={() => setCode(s.code)}>{s.name}</button>)}
        </div>
      </div>
      <div className="mon-dyn__scroll">
        <table className="mon-wt__table">
          <thead>
            <tr><th className="is-l">Группа</th>{points.map(p => <th key={p.key}>{p.title}</th>)}<th>К старту</th></tr>
          </thead>
          <tbody>
            {groups.map(g => {
              const r = rowOf(g, section.code);
              const t = rowOf(g, 'total');
              return (
                <tr key={g.group_id}>
                  <td className="is-l">{g.title}</td>
                  {r.cells.map((c, i) => <Td key={points[i].key} c={c} total={t.cells[i]} par={false} />)}
                  <Start t={r.to_start} />
                </tr>
              );
            })}
            <tr className="is-par">
              <td className="is-l">Параллель</td>
              {par.cells.map((c, i) => <Td key={points[i].key} c={c} total={table.parallel.total.cells[i]} par />)}
              <Start t={par.to_start} />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="mon-dyn__legend">
        {BAND_LEGEND.map(b => <span key={b.band}><i className={`mon-band--${b.band}`} />{b.label}</span>)}
        <span><i className="mon-band--empty" />не внесено</span>
      </div>
      {table.roster_note ? <p className="mon-dyn__muted">{table.roster_note}</p> : null}
      <p className="mon-dyn__muted"><b className="mon-wt__sign is-up">▲</b> рост на {threshold} пунктов и больше к предыдущей работе, <b className="mon-wt__sign is-down">▼</b> снижение, <b className="mon-wt__sign is-same">●</b> без изменений. Наведи на клетку параллели, чтобы увидеть число учеников.</p>
    </section>
  );
}
