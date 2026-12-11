// Группы и ученики из pulse_read. Почты из представлений не читаются.

async function currentYear(db) {
  const r = await db.query('SELECT id, label FROM pulse_read.academic_years WHERE is_current ORDER BY starts_on DESC NULLS LAST LIMIT 1');
  return r.rows[0] || null;
}

// Действующие учителя текущих групп: подзапрос со столбцами group_id, user_id, source.
// Если у группы есть назначение в модуле (monitoring.group_teacher_assignments), учителя только оттуда
// (source file или manual). Если нет, по Пульсу (source pulse):
// group_teachers.teacher_id -> english_teachers.id -> english_teachers.user_id = users.id.
const TEACHER_GROUPS_SQL = `(
  SELECT a.group_id, a.user_id, a.source
  FROM monitoring.group_teacher_assignments a
  JOIN pulse_read.groups g ON g.id = a.group_id
  JOIN pulse_read.academic_years y ON y.id = g.academic_year_id
  WHERE g.archived_at IS NULL AND y.is_current
  UNION
  SELECT g.id, t.user_id, 'pulse'
  FROM pulse_read.english_teachers t
  JOIN pulse_read.group_teachers gt ON gt.teacher_id = t.id
  JOIN pulse_read.groups g ON g.id = gt.group_id
  JOIN pulse_read.academic_years y ON y.id = g.academic_year_id
  WHERE t.user_id IS NOT NULL AND t.archived_at IS NULL AND g.archived_at IS NULL AND y.is_current
    AND NOT EXISTS (SELECT 1 FROM monitoring.group_teacher_assignments a WHERE a.group_id = g.id)
)`;

async function teacherGroupIds(db, userId) {
  const r = await db.query(`SELECT DISTINCT tg.group_id FROM ${TEACHER_GROUPS_SQL} tg WHERE tg.user_id = $1`, [userId]);
  return r.rows.map(row => Number(row.group_id)).sort((a, b) => a - b);
}

async function parallelGroups(db, academicYearId, parallel) {
  const r = await db.query(
    `SELECT id, title, code, campus, parallel
     FROM pulse_read.groups
     WHERE academic_year_id = $1 AND parallel = $2 AND archived_at IS NULL
     ORDER BY campus, code, title`,
    [academicYearId, parallel],
  );
  return r.rows;
}

// Основной состав группы $n: из действующей загрузки файла, если группа в ней есть, иначе из Пульса.
// Возвращает подзапрос со столбцом student_id.
function baseRosterSql(param) {
  const fromFile = `SELECT 1 FROM monitoring.roster_import_groups ig JOIN monitoring.roster_imports i ON i.id = ig.import_id AND i.active WHERE ig.group_id = ${param}`;
  return `(SELECT im.student_id FROM monitoring.roster_import_members im JOIN monitoring.roster_imports i ON i.id = im.import_id AND i.active
           WHERE im.group_id = ${param}
           UNION
           SELECT gm.student_id FROM pulse_read.group_memberships gm
           WHERE gm.group_id = ${param} AND NOT EXISTS (${fromFile}))`;
}

// Группа $n входит в действующую загрузку файла.
function fromFileSql(param) {
  return `EXISTS (SELECT 1 FROM monitoring.roster_import_groups ig JOIN monitoring.roster_imports i ON i.id = ig.import_id AND i.active WHERE ig.group_id = ${param})`;
}

// Состав группы на дату (параметр date, тип date).
// Если есть действующая загрузка составов с даты (monitoring.roster_loads), которая включает группу и началась
// не позже этой даты, основной состав берётся из последней такой загрузки; поверх неё действуют поправки,
// сделанные после неё: «Перевод с даты» с датой не раньше даты загрузки и «Исправить состав», внесённые позже.
// Иначе основной состав (файл или Пульс) с поправками модуля (monitoring.roster_overrides):
// «Исправить состав» (fix) действует на все работы, «Перевод с даты» (transfer) с даты.
function rosterAtSql(group, date) {
  return `(WITH ld AS (
       SELECT l.id, l.from_date, l.created_at FROM monitoring.roster_loads l
       JOIN monitoring.roster_load_groups lg ON lg.load_id = l.id AND lg.group_id = ${group}
       WHERE l.cancelled_at IS NULL AND l.from_date <= ${date}
       ORDER BY l.from_date DESC, l.id DESC LIMIT 1
     ), o AS (
       SELECT o.student_id, o.action FROM monitoring.roster_overrides o
       WHERE o.group_id = ${group} AND o.cancelled_at IS NULL AND (o.kind = 'fix' OR o.from_date <= ${date})
         AND (NOT EXISTS (SELECT 1 FROM ld)
              OR (o.kind = 'transfer' AND o.from_date >= (SELECT from_date FROM ld))
              OR (o.kind = 'fix' AND o.created_at > (SELECT created_at FROM ld)))
     ), b AS (
       SELECT m.student_id FROM monitoring.roster_load_members m JOIN ld ON ld.id = m.load_id WHERE m.group_id = ${group}
       UNION
       SELECT x.student_id FROM ${baseRosterSql(group)} x WHERE NOT EXISTS (SELECT 1 FROM ld)
     )
     (SELECT student_id FROM b EXCEPT SELECT student_id FROM o WHERE action = 'remove')
     UNION SELECT student_id FROM o WHERE action = 'add')`;
}

// Дата работы для состава: первая дата проведения частей; без работы или без дат сегодняшний день.
async function workDate(db, workId) {
  const r = await db.query(
    'SELECT coalesce((SELECT min(held_on) FROM monitoring.work_parts WHERE work_id = $1), current_date)::text AS d',
    [workId],
  );
  return r.rows[0].d;
}

// Состав группы для работы: состав на дату работы (см. rosterAtSql).
async function groupStudents(db, groupId, workId = null) {
  const date = await workDate(db, workId);
  const r = await db.query(
    `SELECT DISTINCT s.id, s.full_name
     FROM ${rosterAtSql('$1', '$2::date')} ids JOIN pulse_read.students s ON s.id = ids.student_id
     ORDER BY s.full_name`,
    [groupId, date],
  );
  return r.rows;
}

module.exports = { TEACHER_GROUPS_SQL, currentYear, teacherGroupIds, parallelGroups, groupStudents, baseRosterSql, fromFileSql, rosterAtSql, workDate };
