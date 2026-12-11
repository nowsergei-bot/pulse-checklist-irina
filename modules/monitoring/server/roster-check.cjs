// Сверка составов групп с файлом без записи: только data_admin, права проверяет routes.cjs.
// Файл читается в браузере; сюда приходят строки листа «Составы»:
// [параллель, группа, тип (основная или ЦГ), учитель, ученик для сопоставления, класс, «Проверить», ученик как в списке].
// Сравнение идёт с текущими составами мониторинга на сегодня: загрузка из файла или Пульс, поверх поправки модуля.
// Ничего не записывается; строки файла не пишутся в логи и не хранятся.

const { normName, shortName, normCode, groupResolver, groupTitle, currentGroups } = require('./roster-import.cjs');
const { TEACHER_GROUPS_SQL } = require('./lib/groups.cjs');

const MAX_ROWS = 5000;
const bad = (message) => ({ status: 400, body: { error: 'bad_request', message } });

// Латинские буквы, похожие на кириллицу, в именах учителей («Миллер Н.B.»).
const LATIN_TO_CYR = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
function cyr(text) {
  return String(text || '').toLowerCase().replace(/ё/g, 'е').replace(/[abcehkmoptxy]/g, c => LATIN_TO_CYR[c]);
}

// Фамилии учителей из ячейки «Учитель»: русские слова от трёх букв.
// Слова только латиницей (иностранные преподаватели) пропускаются; латинская буква внутри русского слова заменяется.
function fileSurnames(text) {
  const words = String(text || '').toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z-]{3,}/g) || [];
  return [...new Set(words.filter(w => /[а-я]/.test(w)).map(cyr))];
}

// Класс для сравнения: «8С», «8 «С»», «8-c» дают «8с».
function normClass(text) {
  const m = cyr(text).replace(/[^0-9а-я]/g, '').match(/^(\d{1,2})([а-я])$/);
  return m ? `${m[1]}${m[2]}` : '';
}

// Латинская буква внутри русского слова в ФИО ученика: опечатка, заменяется на русскую.
function foldName(text) {
  return String(text || '').replace(/[A-Za-zА-Яа-яЁё-]+/g, w => (/[А-Яа-яЁё]/.test(w) ? w.replace(/[abcehkmoptxyABCEHKMOPTXY]/g, c => {
    const low = LATIN_TO_CYR[c.toLowerCase()];
    return c === c.toLowerCase() ? low : low.toUpperCase();
  }) : w));
}

function cleanRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null;
  const out = [];
  for (const row of rows) {
    if (!Array.isArray(row)) return null;
    const [parallel, group, type, teacher, name, cls, check, listed] = row.map(v => (v === null || v === undefined ? '' : String(v).trim().slice(0, 300)));
    if (!name) continue;
    out.push({ parallel, group, type, teacher, name: foldName(name), cls, check, listed: listed || name });
  }
  return out;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = keep;
    }
  }
  return prev[b.length];
}

// Школьные классы учеников, если они есть в представлениях (как на дашборде).
async function studentClasses(db) {
  const cols = (await db.query(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'pulse_read' AND table_name IN ('students', 'classes')`,
  )).rows;
  const has = (t, c) => cols.some(r => r.table_name === t && r.column_name === c);
  const label = ['code_display', 'title', 'name', 'code'].find(c => has('classes', c));
  const out = new Map();
  if (!has('students', 'class_id') || !has('classes', 'id') || !label) return out;
  const rows = (await db.query(
    `SELECT DISTINCT s.id, c.${label} AS label FROM pulse_read.students s JOIN pulse_read.classes c ON c.id = s.class_id
     WHERE c.${label} IS NOT NULL ORDER BY s.id`,
  )).rows;
  for (const r of rows) if (!out.has(Number(r.id))) out.set(Number(r.id), String(r.label));
  return out;
}

async function load(db) {
  const groups = await currentGroups(db);
  const students = (await db.query(
    'SELECT DISTINCT ON (id) id, full_name FROM pulse_read.students WHERE full_name IS NOT NULL ORDER BY id, full_name',
  )).rows.map(s => ({ id: Number(s.id), full_name: s.full_name }));
  // Состав каждой текущей группы на сегодня, как его видит модуль: основной состав (файл или Пульс)
  // без исключённых поправками и с добавленными; «Перевод с даты» учитывается, если дата не позже сегодняшней.
  const roster = (await db.query(
    `WITH cur AS (
       SELECT g.id FROM pulse_read.groups g JOIN pulse_read.academic_years y ON y.id = g.academic_year_id
       WHERE y.is_current AND g.archived_at IS NULL
     ), imp AS (
       SELECT ig.group_id FROM monitoring.roster_import_groups ig JOIN monitoring.roster_imports i ON i.id = ig.import_id AND i.active
     ), base AS (
       SELECT im.group_id, im.student_id FROM monitoring.roster_import_members im JOIN monitoring.roster_imports i ON i.id = im.import_id AND i.active
       UNION
       SELECT gm.group_id, gm.student_id FROM pulse_read.group_memberships gm WHERE gm.group_id NOT IN (SELECT group_id FROM imp)
     ), o AS (
       SELECT group_id, student_id, action FROM monitoring.roster_overrides
       WHERE cancelled_at IS NULL AND (kind = 'fix' OR from_date <= current_date)
     ), ids AS (
       (SELECT group_id, student_id FROM base EXCEPT SELECT group_id, student_id FROM o WHERE action = 'remove')
       UNION SELECT group_id, student_id FROM o WHERE action = 'add'
     )
     SELECT DISTINCT ids.group_id, ids.student_id FROM ids JOIN cur ON cur.id = ids.group_id`,
  )).rows.map(r => ({ group_id: Number(r.group_id), student_id: Number(r.student_id) }));
  const teachers = (await db.query(
    `SELECT DISTINCT tg.group_id, u.full_name FROM ${TEACHER_GROUPS_SQL} tg JOIN pulse_read.users u ON u.id = tg.user_id
     WHERE u.full_name IS NOT NULL
     UNION
     SELECT DISTINCT gt.group_id, t.full_name FROM pulse_read.group_teachers gt JOIN pulse_read.english_teachers t ON t.id = gt.teacher_id
     WHERE t.full_name IS NOT NULL AND t.archived_at IS NULL`,
  )).rows.map(r => ({ group_id: Number(r.group_id), full_name: r.full_name }));
  // Баллы «Модуля 2» текущего учебного года: по ученику и группе, где внесены.
  const module2 = (await db.query(
    `SELECT s.student_id, s.group_id, w.id AS work_id, w.title, count(*)::int AS scores
     FROM monitoring.task_scores s
     JOIN monitoring.works w ON w.id = s.work_id
     JOIN pulse_read.academic_years y ON y.id = w.academic_year_id AND y.is_current
     WHERE s.score IS NOT NULL AND NOT w.is_test AND w.title ~* '^\\s*модуль\\s*2(\\D|$)'
     GROUP BY s.student_id, s.group_id, w.id, w.title`,
  )).rows.map(r => ({ student_id: Number(r.student_id), group_id: Number(r.group_id), work_id: Number(r.work_id), title: r.title, scores: r.scores }));
  return { groups, students, roster, teachers, module2, classes: await studentClasses(db) };
}

function check(rows, data) {
  const { groups, students, roster, teachers, module2, classes } = data;
  const groupById = new Map(groups.map(g => [g.id, g]));
  const title = (id) => groupTitle(groupById.get(id));
  const nameOf = new Map(students.map(s => [s.id, s.full_name]));
  const classOf = (id) => classes.get(id) || '';

  const rosterOf = new Map(groups.map(g => [g.id, new Set()]));
  const groupsOf = new Map();
  for (const m of roster) {
    rosterOf.get(m.group_id).add(m.student_id);
    if (!groupsOf.has(m.student_id)) groupsOf.set(m.student_id, []);
    groupsOf.get(m.student_id).push(m.group_id);
  }
  const currentTitles = (id) => (groupsOf.get(id) || []).map(title);

  const teachersOf = new Map();
  for (const t of teachers) {
    if (!teachersOf.has(t.group_id)) teachersOf.set(t.group_id, new Set());
    teachersOf.get(t.group_id).add(t.full_name);
  }
  const surnamesOf = (groupId) => [...(teachersOf.get(groupId) || [])].map(n => cyr(n).split(/\s+/)[0]).filter(Boolean);
  const teacherNames = (groupId) => [...(teachersOf.get(groupId) || [])].sort((a, b) => a.localeCompare(b, 'ru'));

  // Группы файла. Основные по параллели и коду; ЦГ (тип «ЦГ») по параллели и фамилии учителя среди групп ЦГ Пульса.
  const resolveMain = groupResolver(groups.filter(g => g.campus !== 'digital'));
  const fileGroups = new Map();
  for (const row of rows) {
    const key = `${row.parallel}\n${row.group}`;
    if (!fileGroups.has(key)) fileGroups.set(key, { parallel: row.parallel, code: row.group, type: row.type, teacher: row.teacher, rows: [] });
    fileGroups.get(key).rows.push(row);
  }
  const digitalMap = [];
  const unresolved = [];
  for (const fg of fileGroups.values()) {
    const parallel = Number(String(fg.parallel).replace(/\D/g, '')) || null;
    const isDigital = /цг/i.test(fg.type) || /^i[a-z]$/i.test(normCode(fg.code));
    fg.label = `${fg.parallel} ${fg.code}${isDigital ? ' (ЦГ)' : ''}`;
    if (!isDigital) {
      const g = resolveMain({ parallel: fg.parallel, group: fg.code });
      fg.group = g || null;
      if (!g) unresolved.push({ file: fg.label, teacher: fg.teacher, rows: fg.rows.length, candidates: [] });
      continue;
    }
    const pool = groups.filter(g => g.campus === 'digital' && Number(g.parallel) === parallel);
    const wanted = fileSurnames(fg.teacher);
    const byTeacher = pool.filter(g => surnamesOf(g.id).some(s => wanted.includes(s)));
    fg.group = byTeacher.length === 1 ? byTeacher[0] : null;
    const entry = { file: fg.label, teacher: fg.teacher, rows: fg.rows.length, candidates: pool.map(g => ({ title: groupTitle(g), teachers: teacherNames(g.id) })) };
    if (fg.group) digitalMap.push({ ...entry, pulse: groupTitle(fg.group), pulse_teachers: teacherNames(fg.group.id) });
    else unresolved.push(entry);
  }
  // Две группы файла на одну группу Пульса: сопоставление неоднозначно, обе снимаются.
  const usage = new Map();
  for (const fg of fileGroups.values()) if (fg.group) usage.set(fg.group.id, (usage.get(fg.group.id) || 0) + 1);
  for (const fg of fileGroups.values()) {
    if (fg.group && usage.get(fg.group.id) > 1) {
      unresolved.push({ file: fg.label, teacher: fg.teacher, rows: fg.rows.length, candidates: [{ title: groupTitle(fg.group), teachers: teacherNames(fg.group.id) }], shared: true });
      const i = digitalMap.findIndex(d => d.file === fg.label);
      if (i >= 0) digitalMap.splice(i, 1);
      fg.group = null;
    }
  }

  // Ученики по полному ФИО, по фамилии и имени, по одной фамилии.
  const index = (keyOf) => {
    const map = new Map();
    for (const s of students) {
      const k = keyOf(normName(s.full_name));
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(s.id);
    }
    return map;
  };
  const byFull = index(n => n);
  const byShort = index(shortName);
  const bySurname = index(n => n.split(' ')[0]);
  const shortList = students.map(s => ({ id: s.id, key: shortName(normName(s.full_name)) || normName(s.full_name) }));

  const inParallel = (id, parallel) => (groupsOf.get(id) || []).some(g => Number(groupById.get(g).parallel) === parallel);
  const narrow = (ids, row, group) => {
    let list = [...new Set(ids)];
    const parallel = Number(String(row.parallel).replace(/\D/g, '')) || null;
    const cls = normClass(row.cls);
    const steps = [
      id => cls && normClass(classOf(id)) === cls,
      id => (groupsOf.get(id) || []).length > 0,
      id => parallel !== null && inParallel(id, parallel),
      // По одной фамилии группу не сужаем: показываем всех однофамильцев параллели.
      id => !row.surnameOnly && group && rosterOf.get(group.id).has(id),
    ];
    for (const keep of steps) {
      if (list.length <= 1) break;
      const next = list.filter(keep);
      if (next.length) list = next;
    }
    return list;
  };
  const candidate = (id) => ({ full_name: nameOf.get(id), cls: classOf(id), groups: currentTitles(id) });
  // Ближайшие похожие имена: сначала ученики той же параллели, расстояние по фамилии и имени не больше 3.
  const near = (row) => {
    const key = shortName(normName(row.name)) || normName(row.name);
    const parallel = Number(String(row.parallel).replace(/\D/g, '')) || null;
    return shortList
      .map(s => ({ id: s.id, d: levenshtein(key, s.key) - (parallel !== null && inParallel(s.id, parallel) ? 0.5 : 0) }))
      .filter(x => x.d <= 3)
      .sort((a, b) => a.d - b.d || String(nameOf.get(a.id)).localeCompare(String(nameOf.get(b.id)), 'ru'))
      .slice(0, 3)
      .map(x => candidate(x.id));
  };

  const notFound = [];
  const ambiguous = [];
  const checks = [];
  const shortMatches = [];
  const placed = new Map();
  const rowsUnknownGroup = [];
  const groupRows = new Map();
  for (const fg of fileGroups.values()) {
    for (const row of fg.rows) {
      const norm = normName(row.name);
      let how = 'full';
      let ids = byFull.get(norm) || [];
      if (!ids.length && shortName(norm)) { how = 'short'; ids = byShort.get(shortName(norm)) || []; }
      if (!ids.length && !shortName(norm)) { how = 'surname'; ids = bySurname.get(norm) || []; }
      const list = narrow(ids, { ...row, surnameOnly: how === 'surname' }, fg.group);
      const result = { name: row.name, listed: row.listed, group: fg.label, cls: row.cls };
      let id = null;
      if (!list.length) notFound.push({ ...result, near: near(row) });
      else if (list.length > 1 || how === 'surname') ambiguous.push({ ...result, candidates: list.map(candidate) });
      else {
        id = list[0];
        if (how === 'short') shortMatches.push({ ...result, full_name: nameOf.get(id) });
      }
      if (row.check) {
        checks.push({
          ...result, question: row.check,
          outcome: id ? 'найден' : list.length ? 'несколько' : 'не найден',
          found: id ? [candidate(id)] : list.length ? list.map(candidate) : near(row),
        });
      }
      if (!fg.group) { rowsUnknownGroup.push(result); continue; }
      if (!groupRows.has(fg.group.id)) groupRows.set(fg.group.id, { fg, ids: new Set(), unmatched: 0 });
      const gr = groupRows.get(fg.group.id);
      if (id === null) { gr.unmatched += 1; continue; }
      gr.ids.add(id);
      if (!placed.has(id)) placed.set(id, []);
      if (!placed.get(id).includes(fg.group.id)) placed.get(id).push(fg.group.id);
    }
  }

  // По группам: остаются, приходят (откуда), уходят (куда), итог по файлу.
  const groupReport = [];
  const moves = [];
  const leaving = [];
  for (const [groupId, gr] of groupRows) {
    const now = rosterOf.get(groupId);
    let stay = 0;
    const come = [];
    for (const id of gr.ids) {
      if (now.has(id)) { stay += 1; continue; }
      const from = (groupsOf.get(id) || []).filter(g => g !== groupId).map(title);
      come.push({ full_name: nameOf.get(id), cls: classOf(id), from });
      moves.push({ full_name: nameOf.get(id), cls: classOf(id), from, to: title(groupId) });
    }
    const gone = [];
    for (const id of now) {
      if (gr.ids.has(id)) continue;
      const to = (placed.get(id) || []).map(title);
      gone.push({ full_name: nameOf.get(id) || 'Ученик', to });
      leaving.push({ full_name: nameOf.get(id) || 'Ученик', cls: classOf(id), group: title(groupId), to });
    }
    const fileTeachers = fileSurnames(gr.fg.teacher);
    const pulseSurnames = surnamesOf(groupId);
    groupReport.push({
      group_id: groupId, file: gr.fg.label, title: title(groupId), parallel: groupById.get(groupId).parallel,
      digital: groupById.get(groupId).campus === 'digital',
      now: now.size, stay, come: come.length, leave: gone.length, unmatched: gr.unmatched, total: gr.ids.size + gr.unmatched,
      file_teacher: gr.fg.teacher, pulse_teachers: teacherNames(groupId),
      teacher_differs: pulseSurnames.length > 0 && !pulseSurnames.some(s => fileTeachers.includes(s)),
      come_list: come, leave_list: gone,
    });
  }
  const byRu = (k) => (a, b) => String(a[k]).localeCompare(String(b[k]), 'ru');
  groupReport.sort((a, b) => (a.parallel ?? 99) - (b.parallel ?? 99) || Number(a.digital) - Number(b.digital) || String(a.title).localeCompare(String(b.title), 'ru'));

  // Есть в составах модуля, но нет ни в одной группе файла.
  const missing = [];
  for (const [id, gs] of groupsOf) {
    if (placed.has(id)) continue;
    missing.push({ full_name: nameOf.get(id) || 'Ученик', cls: classOf(id), groups: gs.map(title), in_file_group: gs.some(g => groupRows.has(g)) });
  }
  const untouched = groups.filter(g => !groupRows.has(g.id)).map(g => ({ title: groupTitle(g), now: rosterOf.get(g.id).size, teachers: teacherNames(g.id) }));

  // Ученики в двух группах: по файлу и сейчас в модуле.
  const twoInFile = [...placed.entries()].filter(([, gs]) => gs.length > 1).map(([id, gs]) => ({ full_name: nameOf.get(id), groups: gs.map(title), now: currentTitles(id) }));
  const twoNow = [...groupsOf.entries()].filter(([, gs]) => gs.length > 1).map(([id, gs]) => ({ full_name: nameOf.get(id), groups: gs.map(title), in_file: (placed.get(id) || []).map(title) }));

  // Баллы «Модуля 2» у тех, кто меняет группу: внесены в группе, где ученика по файлу не будет.
  const m2 = [];
  for (const s of module2) {
    const target = placed.get(s.student_id);
    if (!target || target.includes(s.group_id)) continue;
    m2.push({ full_name: nameOf.get(s.student_id) || 'Ученик', work: s.title, entered_in: title(s.group_id) || 'группа не текущая', scores: s.scores, to: target.map(title) });
  }
  const m2ByGroup = new Map();
  for (const r of m2) m2ByGroup.set(r.entered_in, (m2ByGroup.get(r.entered_in) || 0) + 1);

  const summary = {
    rows: rows.length,
    file_groups: fileGroups.size,
    groups_resolved: groupRows.size,
    groups_unresolved: unresolved.length,
    pulse_groups: groups.length,
    matched: [...groupRows.values()].reduce((n, g) => n + g.ids.size, 0),
    by_short_name: shortMatches.length,
    stay: groupReport.reduce((n, g) => n + g.stay, 0),
    come: moves.length,
    leave: leaving.length,
    not_found: notFound.length,
    ambiguous: ambiguous.length,
    missing: missing.length,
    module2_works: new Set(module2.map(s => s.work_id)).size,
    module2_movers: new Set(m2.map(r => r.full_name)).size,
    module2_rows: m2.length,
  };
  return {
    summary,
    groups: groupReport,
    digital_map: digitalMap.sort(byRu('file')),
    unresolved_groups: unresolved.sort(byRu('file')),
    rows_unknown_group: rowsUnknownGroup,
    not_found: notFound.sort(byRu('name')),
    ambiguous: ambiguous.sort(byRu('name')),
    short_matches: shortMatches.sort(byRu('name')),
    moves: moves.sort(byRu('full_name')),
    leaving: leaving.sort(byRu('full_name')),
    missing: missing.sort(byRu('full_name')),
    untouched_groups: untouched,
    checks,
    two_in_file: twoInFile.sort(byRu('full_name')),
    two_now: twoNow.sort(byRu('full_name')),
    module2: m2.sort(byRu('full_name')),
    module2_by_group: [...m2ByGroup.entries()].map(([group, students_]) => ({ group, students: students_ })).sort(byRu('group')),
  };
}

// Сверка без записи.
async function run(db, data) {
  const rows = cleanRows(data && data.rows);
  if (!rows) return bad(`Нужен список строк, не больше ${MAX_ROWS}`);
  if (!rows.length) return bad('В файле нет учеников');
  return { status: 200, body: check(rows, await load(db)) };
}

module.exports = { run, check, fileSurnames, normClass, cyr, levenshtein, foldName };
