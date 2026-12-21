// Номер задания устной части по данным задания: тип или явный номер в названии.
// Порядок ответов и task_id для номера не используются.

// Типы и номера взяты из самого тренажёра (подписи «Task 1» ... «Task 4» у заданий ЕГЭ).
const EGE_NUMBER = { reading: 1, picture_question: 2, audio_interview: 3, pictures_compare: 4 };
const EGE_NAMES = { 1: 'Чтение вслух', 2: 'Вопросы', 3: 'Интервью', 4: 'Голосовое сообщение' };

function titleNumber(title) {
  const m = String(title || '').match(/(?:задани[ея]|task)\s*(?:№\s*)?([1-4])(?!\d)/i);
  return m ? Number(m[1]) : null;
}

// ЕГЭ: по типу; если в названии стоит другой номер, данные противоречивы, номер не угадываем.
// ОГЭ и прочее: только явный номер в названии, потому что нумерация там другая.
function taskNumber(examType, task) {
  if (!task) return null;
  const byTitle = titleNumber(task.title);
  if (examType !== 'use') return byTitle;
  const byType = EGE_NUMBER[task.type] || null;
  if (byType && byTitle && byType !== byTitle) return null;
  return byType || byTitle;
}

// Материалы задания в одном виде. Вопросы приходят объектами { question }, на всякий случай понимаем и строки.
function taskContent(task) {
  const line = (v, max) => { const s = String(v ?? '').trim().slice(0, max); return s || null; };
  const list = (v) => (Array.isArray(v) ? v.slice(0, 20) : []);
  const urls = (v) => list(v).filter(u => typeof u === 'string' && u);
  return {
    id: task.id,
    description: line(task.description, 5000),
    body: line(task.text, 20000),
    questions: list(task.questions).map(q => line(q && typeof q === 'object' ? q.question : q, 2000)).filter(Boolean),
    images: urls(task.images),
    audio: typeof task.audio === 'string' && task.audio ? task.audio : null,
    audio_questions: urls(task.audio_questions),
  };
}

module.exports = { taskNumber, taskContent, EGE_NAMES };
