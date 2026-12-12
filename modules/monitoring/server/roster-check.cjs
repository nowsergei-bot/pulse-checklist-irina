// Сверка составов групп с файлом и загрузка новых составов с даты: только data_admin, права проверяет routes.cjs.
// Файл читается в браузере; сюда приходят строки листа «Составы»:
// [параллель, группа, тип (основная или ЦГ), учитель, ученик для сопоставления, класс, «Проверить», ученик как в списке].
// Сверка сравнивает с составами модуля на сегодня и ничего не записывает. Спорные строки (не найден, несколько,
// две группы) решает администратор: решения приходят вместе со строками, отчёт пересчитывается с ними.
// Загрузка (monitoring.roster_loads) действует с выбранной даты и только для групп из файла; перед записью
// сохраняется копия составов всех групп. Строки файла не пишутся в логи и не хранятся.

const crypto = require('node:crypto');
const { normName, shortName, normCode, groupResolver, groupTitle, currentGroups, authorName } = require('./roster-import.cjs');
const { TEACHER_GROUPS_SQL, rosterAtSql } = require('./lib/groups.cjs');
const groupTeachers = require('./group-teachers.cjs');

const MAX_ROWS = 5000;
const bad = (message) => ({ status: 400, body: { error: 'bad_request', message } });
const conflict = (message) => ({ status: 409, body: { error: 'conflict', message } });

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
  // Состав каждой текущей группы на сегодня, как его видит модуль (загрузки с даты, файл или Пульс, поправки).
  const roster = [];
  for (const g of groups) {
    const r = await db.query(`SELECT DISTINCT student_id FROM ${rosterAtSql('$1', 'current_date')} x`, [g.id]);
    for (const row of r.rows) roster.push({ group_id: g.id, student_id: Number(row.student_id) });
  }
  const teachers = (await db.query(
    `SELECT DISTINCT tg.group_id, u.full_name FROM ${TEACHER_GROUPS_SQL} tg JOIN pulse_read.users u ON u.id = tg.user_id
     WHERE u.full_name IS NOT NULL
     UNION
     SELECT DISTINCT gt.group_id, t.full_name FROM pulse_read.group_teachers gt JOIN pulse_read.english_teachers t ON t.id = gt.teacher_id
     WHERE t.full_name IS NOT NULL AND t.archived_at IS NULL`,
  )).rows.map(r => ({ group_id: Number(r.group_id), full_name: r.full_name }));
  // Работы «Модуль 2» текущего учебного года: дата, группы работы и версия спецификации каждой группы.
  const works = (await db.query(
    `SELECT w.id, w.title, w.parallel, (SELECT min(held_on) FROM monitoring.work_parts p WHERE p.work_id = w.id)::text AS held_on,
            coalesce((SELECT json_agg(json_build_object('group_id', wg.group_id, 'version', monitoring.group_spec_version(w.id, wg.group_id)))
                      FROM monitoring.work_groups wg WHERE wg.work_id = w.id), '[]') AS groups
     FROM monitoring.works w JOIN pulse_read.academic_years y ON y.id = w.academic_year_id AND y.is_current
     WHERE NOT w.is_test AND w.title ~* '^\\s*модуль\\s*2(\\D|$)'
     ORDER BY w.parallel, w.id`,
  )).rows.map(w => ({ id: Number(w.id), title: w.title, parallel: w.parallel, held_on: w.held_on, groups: w.groups.map(g => ({ group_id: Number(g.group_id), version: Number(g.version) })) }));
  const module2 = (await db.query(
    `SELECT s.student_id, s.group_id, s.work_id, count(*)::int AS scores
     FROM monitoring.task_scores s WHERE s.score IS NOT NULL AND s.work_id = ANY($1::int[])
     GROUP BY s.student_id, s.group_id, s.work_id`,
    [works.map(w => w.id)],
  )).rows.map(r => ({ student_id: Number(r.student_id), group_id: Number(r.group_id), work_id: Number(r.work_id), scores: r.scores }));
  return { groups, students, roster, teachers, works, module2, classes: await studentClasses(db), teacherData: await groupTeachers.load(db) };
}

function check(rows, data, chosen = {}) {
  const { groups, students, roster, teachers, works, module2, classes, teacherData } = data;
  const groupById = new Map(groups.map(g => [g.id, g]));
  const title = (id) => (groupById.has(id) ? groupTitle(groupById.get(id)) : 'группа не текущая');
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
  const candidate = (id) => ({ id, full_name: nameOf.get(id), cls: classOf(id), groups: currentTitles(id) });
  const candText = (c) => `${c.full_name}${c.cls ? `, ${c.cls}` : ''} · ${c.groups.length ? c.groups.join(', ') : 'нет в составах'}`;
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

  // Решения по спорным строкам: значение из присланных, иначе по умолчанию (ученик, который уже в этой группе).
  const decisions = [];
  const decide = (item) => {
    const allowed = new Set(item.options.map(o => o.value));
    const sent = Object.prototype.hasOwnProperty.call(chosen, item.key) ? String(chosen[item.key]) : null;
    const value = sent !== null && allowed.has(sent) ? sent : item.default;
    decisions.push({ ...item, value });
    return value;
  };

  const notFound = [];
  const ambiguous = [];
  const checks = [];
  const shortMatches = [];
  const placed = new Map();
  const rowsUnknownGroup = [];
  const groupRows = new Map();
  const place = (id, groupId) => {
    if (!placed.has(id)) placed.set(id, []);
    if (!placed.get(id).includes(groupId)) placed.get(id).push(groupId);
  };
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
      let options = null;
      if (!list.length) { options = near(row); notFound.push({ ...result, near: options }); }
      else if (list.length > 1 || how === 'surname') { options = list.map(candidate); ambiguous.push({ ...result, candidates: options }); }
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
      if (!groupRows.has(fg.group.id)) groupRows.set(fg.group.id, { fg, ids: new Set(), unmatched: 0, skipped: 0 });
      const gr = groupRows.get(fg.group.id);
      if (id === null) {
        const inGroup = options.filter(c => rosterOf.get(fg.group.id).has(c.id));
        const value = decide({
          key: `row:${fg.label}:${normName(row.name)}`,
          kind: list.length ? 'ambiguous' : 'not_found',
          title: row.listed !== row.name ? `${row.name} (в списке: ${row.listed})` : row.name,
          group: fg.label,
          cls: row.cls,
          question: list.length ? (how === 'surname' ? 'в файле только фамилия' : 'подходят несколько учеников') : 'не найден в Пульсе',
          options: [...options.map(c => ({ value: String(c.id), label: candText(c) })), { value: 'skip', label: 'не добавлять' }],
          default: inGroup.length === 1 ? String(inGroup[0].id) : null,
        });
        if (value && value !== 'skip') { id = Number(value); }
        else { if (value === 'skip') gr.skipped += 1; else gr.unmatched += 1; continue; }
      }
      gr.ids.add(id);
      place(id, fg.group.id);
    }
  }

  // Ученик в двух группах файла: оставить в обеих или только в одной. По умолчанию «в обеих», если он и сейчас в обеих.
  for (const [id, gs] of [...placed.entries()]) {
    if (gs.length < 2) continue;
    const now = groupsOf.get(id) || [];
    const value = decide({
      key: `two:${id}`,
      kind: 'two_groups',
      title: nameOf.get(id),
      group: gs.map(title).join(', '),
      cls: classOf(id),
      question: `в файле в ${gs.length} группах, сейчас: ${now.length ? now.map(title).join(', ') : 'нет в составах'}`,
      options: [{ value: 'both', label: 'оставить в обеих группах' }, ...gs.map(g => ({ value: String(g), label: `только ${title(g)}` }))],
      default: gs.every(g => now.includes(g)) ? 'both' : null,
    });
    if (value && value !== 'both') {
      const keep = Number(value);
      for (const g of gs) if (g !== keep) groupRows.get(g).ids.delete(id);
      placed.set(id, [keep]);
    }
  }

  // По группам: остаются, приходят (откуда), уходят (куда), итог по файлу без несопоставленных.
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
      now: now.size, stay, come: come.length, leave: gone.length, unmatched: gr.unmatched, skipped: gr.skipped, total: gr.ids.size,
      file_teacher: gr.fg.teacher, pulse_teachers: teacherNames(groupId),
      teacher_differs: pulseSurnames.length > 0 && !pulseSurnames.some(s => fileTeachers.includes(s)),
      come_list: come, leave_list: gone,
    });
  }
  const byRu = (k) => (a, b) => String(a[k]).localeCompare(String(b[k]), 'ru');
  groupReport.sort((a, b) => (a.parallel ?? 99) - (b.parallel ?? 99) || Number(a.digital) - Number(b.digital) || String(a.title).localeCompare(String(b.title), 'ru'));

  // Ученики групп из файла, которых нет ни в одной группе файла: после загрузки их не будет в этих группах.
  // Группы, которых нет в файле, при загрузке не меняются: их ученики отдельным списком.
  const missing = [];
  for (const [id, gs] of groupsOf) {
    if (placed.has(id)) continue;
    const fileGs = gs.filter(g => groupRows.has(g));
    if (!fileGs.length) continue;
    const other = gs.filter(g => !groupRows.has(g));
    missing.push({ full_name: nameOf.get(id) || 'Ученик', cls: classOf(id), groups: fileGs.map(title), stays_in: other.map(title) });
  }
  const untouched = groups.filter(g => !groupRows.has(g.id)).map(g => ({
    group_id: g.id, title: groupTitle(g), now: rosterOf.get(g.id).size, teachers: teacherNames(g.id),
    students: [...rosterOf.get(g.id)].map(id => ({ full_name: nameOf.get(id) || 'Ученик', cls: classOf(id) })).sort(byRu('full_name')),
  }));

  // Ученики в двух группах: по файлу (после решений) и сейчас в модуле.
  const twoInFile = [...placed.entries()].filter(([, gs]) => gs.length > 1).map(([id, gs]) => ({ full_name: nameOf.get(id), groups: gs.map(title), now: currentTitles(id) }));
  const twoNow = [...groupsOf.entries()].filter(([, gs]) => gs.length > 1).map(([id, gs]) => ({ full_name: nameOf.get(id), groups: gs.map(title), in_file: (placed.get(id) || []).map(title) }));

  // Баллы «Модуля 2», внесённые в группе, где ученика после загрузки не будет. По умолчанию переносятся вместе
  // с учеником, если его новая группа ровно одна среди групп этой работы и спецификация у групп одна.
  const workById = new Map(works.map(w => [w.id, w]));
  const finalOf = (id) => {
    const gs = new Set();
    for (const g of groupsOf.get(id) || []) if (!groupRows.has(g)) gs.add(g);
    for (const g of placed.get(id) || []) gs.add(g);
    return [...gs];
  };
  const m2 = [];
  for (const s of module2) {
    const final = finalOf(s.student_id);
    if (final.includes(s.group_id)) continue;
    const w = workById.get(s.work_id);
    const versionOf = new Map(w.groups.map(g => [g.group_id, g.version]));
    const targets = final.filter(g => versionOf.has(g));
    let reason = '';
    if (!placed.has(s.student_id)) reason = 'ученика нет в файле, баллы остаются в прежней группе';
    else if (targets.length !== 1) reason = targets.length ? 'новых групп в этой работе несколько' : 'новой группы нет в этой работе';
    else if (versionOf.get(targets[0]) !== versionOf.get(s.group_id)) reason = 'у новой группы другая спецификация';
    m2.push({
      key: `m:${s.work_id}:${s.student_id}`, work_id: s.work_id, student_id: s.student_id, held_on: w.held_on,
      full_name: nameOf.get(s.student_id) || 'Ученик', work: w.title, entered_in: title(s.group_id), from_group: s.group_id,
      scores: s.scores, to: final.map(title), to_group: reason ? null : targets[0], movable: !reason, reason,
    });
  }
  const m2ByGroup = new Map();
  for (const r of m2) m2ByGroup.set(r.entered_in, (m2ByGroup.get(r.entered_in) || 0) + 1);

  // Учителя групп: столбец «Учитель» файла против назначений модуля (назначение в модуле, иначе Пульс).
  // Иностранные коллеги не назначаются. Меняются только группы, где все русские учителя файла найдены однозначно.
  const teacherRows = [...fileGroups.values()].filter(fg => fg.group).map(fg => ({ parallel: fg.parallel, group: fg.code, text: fg.teacher, group_id: fg.group.id }));
  const teacherReport = groupTeachers.match(teacherRows, teacherData);
  const fileLabel = new Map([...fileGroups.values()].filter(fg => fg.group).map(fg => [fg.group.id, fg.label]));
  const nowTeachers = (groupId) => teacherNames(groupId);
  const teacherChanges = teacherReport.groups.map(g => ({
    group_id: g.group_id, file: fileLabel.get(g.group_id) || g.title, title: g.title, status: g.status,
    file_teachers: g.entries.map(e => ({ text: e.text, status: e.status, full_name: e.user ? e.user.full_name : null, no_role: Boolean(e.user && e.user.no_role), candidates: e.candidates.map(c => c.full_name) })),
    now: nowTeachers(g.group_id),
    want: g.entries.every(e => e.user) ? [...new Set(g.entries.map(e => e.user.id))] : null,
  }));
  const teacherPlan = teacherChanges.filter(g => g.status === 'differs' && g.want).map(g => [g.group_id, g.want.sort((a, b) => a - b)]);

  const pending = decisions.filter(d => d.value === null).length;
  const pairs = [...groupRows.entries()].map(([g, gr]) => [g, [...gr.ids].sort((a, b) => a - b)]).sort((a, b) => a[0] - b[0]);
  const movable = m2.filter(r => r.movable).map(r => [r.key, r.from_group, r.to_group, r.scores]);
  const snapshot = [...rosterOf.entries()].map(([g, ids]) => [g, [...ids].sort((a, b) => a - b)]).sort((a, b) => a[0] - b[0]);
  const token = crypto.createHash('sha256').update(JSON.stringify([pairs, movable, snapshot, decisions.map(d => [d.key, d.value]), teacherPlan])).digest('hex').slice(0, 32);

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
    untouched_groups: untouched.length,
    decisions: decisions.length,
    pending,
    module2_works: works.length,
    module2_movers: new Set(m2.map(r => r.student_id)).size,
    module2_rows: m2.length,
    teachers_same: teacherChanges.filter(g => g.status === 'same').length,
    teachers_change: teacherPlan.length,
    teachers_problem: teacherChanges.filter(g => g.status === 'not_found' || g.status === 'ambiguous').length,
  };
  return {
    report: {
      token,
      summary,
      groups: groupReport,
      digital_map: digitalMap.sort(byRu('file')),
      unresolved_groups: unresolved.sort(byRu('file')),
      rows_unknown_group: rowsUnknownGroup,
      decisions,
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
      module2_works: works.map(w => ({ id: w.id, title: w.title, parallel: w.parallel, held_on: w.held_on, scores: module2.filter(r => r.work_id === w.id).reduce((a, r) => a + r.scores, 0) })),
      teachers: teacherChanges.map(({ want, ...rest }) => rest),
    },
    teacherPlan,
    pairs,
    snapshot,
    movable: m2.filter(r => r.movable),
  };
}

function cleanChosen(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 5000)) if (typeof v === 'string' || typeof v === 'number') out[String(k).slice(0, 400)] = String(v);
  return out;
}

// Сверка без записи; с решениями по спорным строкам, если они пришли.
async function run(db, data) {
  const rows = cleanRows(data && data.rows);
  if (!rows) return bad(`Нужен список строк, не больше ${MAX_ROWS}`);
  if (!rows.length) return bad('В файле нет учеников');
  return { status: 200, body: check(rows, await load(db), cleanChosen(data.decisions)).report };
}

function validDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text || ''))) return null;
  const [y, m, d] = text.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 2000 || y > 2100 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return text;
}

// Загрузка: тот же расчёт, что в сверке, с теми же решениями; если с тех пор что-то изменилось, отказ.
// Одна команда: загрузка, её группы и составы, копия составов всех групп, перенос баллов «Модуля 2» с историей.
async function apply(db, user, userId, data) {
  const rows = cleanRows(data && data.rows);
  if (!rows || !rows.length) return bad('Нет строк для загрузки');
  const fromDate = validDate(data.from_date);
  if (!fromDate) return bad('Нужна дата, с которой действуют составы');
  const result = check(rows, await load(db), cleanChosen(data.decisions));
  if (!data.token || data.token !== result.report.token) return conflict('Данные изменились после сверки. Сверьте файл ещё раз.');
  if (result.report.summary.pending) return bad(`Не решено спорных строк: ${result.report.summary.pending}`);
  if (!result.pairs.length) return bad('В файле нет групп, найденных в Пульсе');
  const keep = new Set(Array.isArray(data.keep_scores) ? data.keep_scores.map(String) : []);
  // Работа раньше даты загрузки остаётся по прежним составам, поэтому её баллы не переносятся.
  const moves = result.movable.filter(m => !keep.has(m.key) && !(m.held_on && m.held_on < fromDate));
  const flat = (list) => {
    const g = []; const s = [];
    for (const [groupId, ids] of list) for (const id of ids) { g.push(groupId); s.push(id); }
    return [g, s];
  };
  const [mg, ms] = flat(result.pairs);
  const [sg, ss] = flat(result.snapshot);
  const name = await authorName(db, user, userId);
  const r = await db.query(
    `WITH l AS (
       INSERT INTO monitoring.roster_loads (from_date, groups_count, students_count, scores_moved, created_by, created_by_name)
       VALUES ($1::date, $2, $3, $15, $4, $5) RETURNING id
     ), g AS (
       INSERT INTO monitoring.roster_load_groups (load_id, group_id) SELECT l.id, x FROM l, unnest($6::int[]) x RETURNING 1
     ), m AS (
       INSERT INTO monitoring.roster_load_members (load_id, group_id, student_id)
       SELECT l.id, x.g, x.s FROM l, unnest($7::int[], $8::int[]) AS x(g, s) RETURNING 1
     ), sn AS (
       INSERT INTO monitoring.roster_load_snapshot (load_id, group_id, student_id)
       SELECT l.id, x.g, x.s FROM l, unnest($9::int[], $10::int[]) AS x(g, s) RETURNING 1
     ), mv AS (
       SELECT * FROM unnest($11::int[], $12::int[], $13::int[], $14::int[]) AS x(work_id, student_id, from_group, to_group)
     ), ts AS (
       UPDATE monitoring.task_scores t SET group_id = mv.to_group, updated_by = $4, updated_at = now()
       FROM mv WHERE t.work_id = mv.work_id AND t.student_id = mv.student_id AND t.group_id = mv.from_group
       RETURNING t.work_id, t.task_id, t.student_id, t.group_id, t.score
     ), ps AS (
       UPDATE monitoring.part_status p SET group_id = mv.to_group, updated_by = $4, updated_at = now()
       FROM mv WHERE p.work_id = mv.work_id AND p.student_id = mv.student_id AND p.group_id = mv.from_group
       RETURNING p.work_id, p.part_id, p.student_id, p.group_id, p.status
     ), h AS (
       INSERT INTO monitoring.score_history (work_id, student_id, group_id, task_id, old_value, new_value, changed_by, note)
       SELECT work_id, student_id, group_id, task_id, score::text, score::text, $4, 'перенесено при смене состава' FROM ts
       UNION ALL
       SELECT work_id, student_id, group_id, NULL, NULL, status, $4, 'перенесено при смене состава' FROM ps
       RETURNING 1
     ), rec AS (
       INSERT INTO monitoring.roster_load_score_moves (load_id, work_id, student_id, from_group, to_group, scores)
       SELECT l.id, mv.work_id, mv.student_id, mv.from_group, mv.to_group,
              (SELECT count(*) FROM ts WHERE ts.work_id = mv.work_id AND ts.student_id = mv.student_id AND ts.score IS NOT NULL)
       FROM l, mv RETURNING scores
     )
     SELECT l.id, (SELECT count(*) FROM g)::int AS groups, (SELECT count(*) FROM m)::int AS students,
            (SELECT count(*) FROM ts WHERE score IS NOT NULL)::int AS scores, (SELECT count(*) FROM rec)::int AS moved_students,
            (SELECT count(*) FROM h)::int AS history
     FROM l`,
    [fromDate, result.pairs.length, mg.length, userId, name, result.pairs.map(p => p[0]), mg, ms, sg, ss,
      moves.map(m => m.work_id), moves.map(m => m.student_id), moves.map(m => m.from_group), moves.map(m => m.to_group),
      moves.reduce((n, m) => n + m.scores, 0)],
  );
  const row = r.rows[0];
  // Учителя групп из файла: после записи составов, теми же правилами, что «Учителя групп из файла».
  let teachers = { added: 0, changed: 0, removed: 0 };
  if (result.teacherPlan.length) {
    const want = result.teacherPlan.flatMap(([g, ids]) => ids.map(id => [g, id, 'file']));
    teachers = await groupTeachers.writeGroups(db, user, userId, result.teacherPlan.map(p => p[0]), want, 'file');
  }
  return {
    status: 200,
    body: { done: true, id: row.id, groups: row.groups, students: row.students, scores_moved: row.scores, moved_students: row.moved_students, teacher_groups: result.teacherPlan.length, teachers },
  };
}

// Отмена загрузки: составы снова прежние, перенесённые баллы возвращаются в прежнюю группу (если их с тех пор не меняли).
async function cancel(db, user, userId, loadId) {
  const name = await authorName(db, user, userId);
  const r = await db.query(
    `WITH l AS (
       UPDATE monitoring.roster_loads SET cancelled_by = $2, cancelled_by_name = $3, cancelled_at = now()
       WHERE id = $1 AND cancelled_at IS NULL RETURNING id
     ), mv AS (
       SELECT work_id, student_id, from_group, to_group FROM monitoring.roster_load_score_moves
       WHERE load_id IN (SELECT id FROM l) AND moved_back_at IS NULL
     ), ts AS (
       UPDATE monitoring.task_scores t SET group_id = mv.from_group, updated_by = $2, updated_at = now()
       FROM mv WHERE t.work_id = mv.work_id AND t.student_id = mv.student_id AND t.group_id = mv.to_group
       RETURNING t.work_id, t.task_id, t.student_id, t.group_id, t.score
     ), ps AS (
       UPDATE monitoring.part_status p SET group_id = mv.from_group, updated_by = $2, updated_at = now()
       FROM mv WHERE p.work_id = mv.work_id AND p.student_id = mv.student_id AND p.group_id = mv.to_group
       RETURNING p.work_id, p.part_id, p.student_id, p.group_id, p.status
     ), h AS (
       INSERT INTO monitoring.score_history (work_id, student_id, group_id, task_id, old_value, new_value, changed_by, note)
       SELECT work_id, student_id, group_id, task_id, score::text, score::text, $2, 'возвращено при отмене загрузки составов' FROM ts
       UNION ALL
       SELECT work_id, student_id, group_id, NULL, NULL, status, $2, 'возвращено при отмене загрузки составов' FROM ps
       RETURNING 1
     ), back AS (
       UPDATE monitoring.roster_load_score_moves SET moved_back_at = now() WHERE load_id IN (SELECT id FROM l) AND moved_back_at IS NULL RETURNING 1
     )
     SELECT (SELECT count(*) FROM l)::int AS cancelled, (SELECT count(*) FROM ts WHERE score IS NOT NULL)::int AS scores,
            (SELECT count(*) FROM h)::int AS history, (SELECT count(*) FROM back)::int AS back`,
    [loadId, userId, name],
  );
  if (!r.rows[0].cancelled) return conflict('Эта загрузка уже отменена или её нет');
  return { status: 200, body: { done: true, scores_returned: r.rows[0].scores } };
}

// Загрузки составов с даты: действующие и отменённые, с авторами.
async function status(db) {
  const r = await db.query(
    `SELECT id, from_date::text AS from_date, groups_count, students_count, scores_moved, created_by_name, created_at,
            cancelled_by_name, cancelled_at
     FROM monitoring.roster_loads ORDER BY id DESC LIMIT 20`,
  );
  return { status: 200, body: { loads: r.rows } };
}

module.exports = { run, apply, cancel, status, check, fileSurnames, normClass, cyr, levenshtein, foldName };
