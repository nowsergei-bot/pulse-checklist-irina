// Сопоставление анкеты PROspeaking с учеником Пульса: ФИО + школа + класс, только при однозначном совпадении.
// Всё остальное уходит на ручную проверку с причиной.

const { normName, shortName } = require('../roster-import.cjs');
const { normClass, foldName } = require('../roster-check.cjs');

const REASONS = {
  incomplete: 'Анкета заполнена не полностью',
  not_found: 'Такого ФИО нет среди учеников Пульса',
  class: 'Класс в анкете не совпадает с Пульсом',
  patronymic: 'Отчество не совпадает или не указано',
  several: 'Подходят несколько учеников',
  account: 'У этого ученика уже есть другая учётная запись PROspeaking',
  unlinked: 'Связь снята вручную',
};

const isOurSchool = (school) => /примаков|primakov/i.test(String(school || ''));
const clean = (v, max) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max); return s || null; };

function profileOf(row) {
  const parts = [row.last_name, row.first_name, row.middle_name].map(v => clean(v, 100));
  return {
    name: parts.filter(Boolean).join(' ') || null,
    complete: Boolean(parts[0] && parts[1]),
    cls: clean(row.class_name, 32),
    school: clean(row.school, 200),
  };
}

const nameKey = (text) => normName(foldName(text));
const words = (key) => key.split(' ').filter(Boolean);

function buildIndex(students) {
  const byShort = new Map();
  for (const s of students) {
    const full = nameKey(s.full_name);
    const short = shortName(full);
    if (!short) continue;
    if (!byShort.has(short)) byShort.set(short, []);
    byShort.get(short).push({ id: s.id, full, cls: normClass(s.cls || '') });
  }
  return byShort;
}

// { studentId } или { reason, candidates }.
function matchProfile(profile, index) {
  const key = nameKey(profile.name || '');
  const found = profile.complete ? (index.get(shortName(key)) || []) : [];
  const ids = found.map(s => s.id);
  const fail = (reason, list = ids) => ({ reason, candidates: list });
  if (!profile.complete || !profile.cls || !profile.school) return fail('incomplete');
  if (!found.length) return fail('not_found');
  // Если в Пульсе записаны только фамилия и имя, отчество из анкеты сравнить не с чем: решают школа и класс.
  const sameName = found.filter(s => s.full === key || words(s.full).length === 2);
  if (!sameName.length) return fail('patronymic');
  const cls = normClass(profile.cls);
  const sameClass = sameName.filter(s => cls && s.cls === cls);
  if (!sameClass.length) return fail('class', sameName.map(s => s.id));
  if (sameClass.length > 1) return fail('several', sameClass.map(s => s.id));
  return { studentId: sameClass[0].id };
}

module.exports = { REASONS, isOurSchool, profileOf, buildIndex, matchProfile };
