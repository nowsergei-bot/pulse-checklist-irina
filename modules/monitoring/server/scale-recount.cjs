// Пересчёт отметок при смене порога «4» с 74 % на 75 % (задание Иры 11.12.2026, миграция 019).
// Только data_admin (страница «Схема»), только количество: ни ФИО, ни id учеников в ответе нет.
// Сравниваются две шкалы: действующая шкала работы с «4» от 74 % и та же шкала с «4» от 75 %,
// поэтому до миграции 019 и после неё ответ один и тот же.
// Расчёт тот же, что на экране ввода, дашборде и в «Динамике»: только полные работы, процент целый,
// половина вверх, отметка по округлённому проценту. Группа ученика: та, где внесены его баллы
// (при баллах в нескольких группах: где их больше).

const { markFor } = require('./lib/calc.cjs');
const { workResults } = require('./progress.cjs');

const FROM = 74;
const TO = 75;

// Та же шкала с другим порогом «4».
const withFour = (scale, min) => scale.map(r => (String(r.mark) === '4' ? { mark: r.mark, min_percent: min } : { mark: r.mark, min_percent: Number(r.min_percent) }));

async function scaleRecount(db) {
  const works = (await db.query(
    `SELECT w.id, w.title, w.parallel, w.status, w.spec_version_id, w.scale_id, v.max_points, t.code AS type_code,
            y.label AS year
     FROM monitoring.works w
     JOIN monitoring.assessment_types t ON t.id = w.type_id
     JOIN monitoring.spec_versions v ON v.id = w.spec_version_id
     LEFT JOIN pulse_read.academic_years y ON y.id = w.academic_year_id
     WHERE t.graded AND w.scale_id IS NOT NULL AND w.status <> 'draft'
     ORDER BY y.starts_on DESC NULLS LAST, w.title, w.parallel, w.id`,
  )).rows;
  const scaleRows = new Map();
  const out = [];
  let compared = 0;
  let changed = 0;
  for (const work of works) {
    if (!scaleRows.has(work.scale_id)) {
      scaleRows.set(work.scale_id, (await db.query('SELECT mark, min_percent FROM monitoring.grade_scale_rows WHERE scale_id = $1', [work.scale_id])).rows);
    }
    const scale = scaleRows.get(work.scale_id);
    const before = withFour(scale, FROM);
    const after = withFour(scale, TO);
    const { results } = await workResults(db, work);
    const byGroup = new Map();
    for (const r of results.values()) {
      const key = r.group_id;
      if (!byGroup.has(key)) byGroup.set(key, { group_id: key, compared: 0, moves: {} });
      const g = byGroup.get(key);
      g.compared += 1;
      const a = markFor(r.percent, before);
      const b = markFor(r.percent, after);
      if (a !== b) {
        const move = `${a}→${b}`;
        g.moves[move] = (g.moves[move] || 0) + 1;
      }
    }
    const ids = [...byGroup.keys()].filter(id => id !== null);
    const titles = new Map(ids.length ? (await db.query(
      'SELECT id, coalesce(title, code) AS title, campus FROM pulse_read.groups WHERE id = ANY($1::int[])', [ids],
    )).rows.map(g => [Number(g.id), g]) : []);
    const groups = [...byGroup.values()].map(g => {
      const info = titles.get(Number(g.group_id));
      const n = Object.values(g.moves).reduce((s, v) => s + v, 0);
      return { title: info ? info.title : null, digital: info ? info.campus === 'digital' : null, compared: g.compared, changed: n, moves: g.moves };
    }).sort((a, b) => Number(a.digital) - Number(b.digital) || String(a.title || '').localeCompare(String(b.title || ''), 'ru'));
    const workCompared = groups.reduce((s, g) => s + g.compared, 0);
    const workChanged = groups.reduce((s, g) => s + g.changed, 0);
    compared += workCompared;
    changed += workChanged;
    out.push({ title: work.title, parallel: Number(work.parallel), year: work.year || null, status: work.status, compared: workCompared, changed: workChanged, groups });
  }
  return { status: 200, headers: { 'Cache-Control': 'no-store' }, body: { from: FROM, to: TO, current_four: await currentFour(db), compared, changed, works: out } };
}

// Действующий порог «4» шкалы по умолчанию (для подписи: применена ли миграция 019).
async function currentFour(db) {
  const r = (await db.query(
    `SELECT r.min_percent FROM monitoring.grade_scale_rows r JOIN monitoring.grade_scales s ON s.id = r.scale_id
     WHERE s.is_default AND r.mark = '4' LIMIT 1`,
  )).rows[0];
  return r ? Number(r.min_percent) : null;
}

module.exports = { scaleRecount, withFour, FROM, TO };
