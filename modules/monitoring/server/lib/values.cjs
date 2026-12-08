// Допустимые значения балла задания (миграции 011 и 017). Общая проверка для сохранения на сервере;
// экран ввода (pages/SheetPage.tsx) повторяет её, база проверяет ещё раз (check_task_score).
// task: { title, max_points, half, zero_or_max }.

// «Задание 27», блок «Задания 29-34» (название уже со словом «Задание»/«Задания» не дублируем).
function taskName(task) {
  const title = String(task.title || '').trim();
  if (/^задани/i.test(title)) return title;
  return /^\d+\s*-\s*\d+$/.test(title) ? `Задания ${title}` : `Задание ${title}`;
}

// Текст правила для подсказок и сообщений.
function valuesText(task) {
  const max = Number(task.max_points);
  if (task.zero_or_max) return `только 0 или ${max}`;
  if (task.half) return `от 0 до ${max} с шагом 0,5`;
  return `целое число от 0 до ${max}`;
}

// null, если балл подходит; иначе сообщение с названием задания.
function scoreError(task, score) {
  if (score === null) return null;
  const max = Number(task.max_points);
  const step = task.half ? 2 : 1;
  const ok = Number.isFinite(score) && score >= 0 && score <= max && Number.isInteger(score * step)
    && (!task.zero_or_max || score === 0 || score === max);
  return ok ? null : `${taskName(task)}: ${valuesText(task)}`;
}

module.exports = { taskName, valuesText, scoreError };
