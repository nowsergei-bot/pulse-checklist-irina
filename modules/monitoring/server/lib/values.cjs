// Допустимые значения балла задания (миграции 011, 017 и 021). Общая проверка для сохранения на сервере;
// экран ввода (pages/SheetPage.tsx) повторяет её, база проверяет ещё раз (check_task_score).
// task: { title, max_points, half, zero_or_max, step }. step: шаг балла (2: только чётные), null без шага.

// «Задание 27», блок «Задания 29-34» (название уже со словом «Задание»/«Задания» не дублируем).
function taskName(task) {
  const title = String(task.title || '').trim();
  if (/^задани/i.test(title)) return title;
  // Блок с подписью из спецификации («Task 2», номер в бланке «26-30»): «Grammar, Task 2, 26-30».
  if (!/^\d/.test(title) && task.section && (task.blank_label || /^(task|ex)\b/i.test(title) || /^\w+ (task|ex)\b/i.test(title))) {
    const named = title.toLowerCase().startsWith(String(task.section).toLowerCase()) ? title : `${task.section}, ${title}`;
    return task.blank_label && !named.includes(task.blank_label) ? `${named}, ${task.blank_label}` : named;
  }
  return /^\d+\s*-\s*\d+$/.test(title) ? `Задания ${title}` : `Задание ${title}`;
}

// Текст правила для подсказок и сообщений.
function valuesText(task) {
  const max = Number(task.max_points);
  if (task.zero_or_max) return `только 0 или ${max}`;
  if (Number(task.step) > 1) return `только ${Number(task.step) === 2 ? 'чётные: ' : ''}${stepValues(max, Number(task.step))}`;
  if (task.half) return `от 0 до ${max} с шагом 0,5`;
  return `целое число от 0 до ${max}`;
}

// «0, 2, 4, 6, 8 или 10»; длинный ряд сокращается: «0, 2, 4 ... 20».
function stepValues(max, step) {
  const list = [];
  for (let v = 0; v <= max; v += step) list.push(v);
  if (list.length > 6) return `0, ${step}, ${2 * step} ... ${max} (шаг ${step})`;
  return `${list.slice(0, -1).join(', ')} или ${list[list.length - 1]}`;
}

// null, если балл подходит; иначе сообщение с названием задания.
function scoreError(task, score) {
  if (score === null) return null;
  const max = Number(task.max_points);
  const step = task.half ? 2 : 1;
  const ok = Number.isFinite(score) && score >= 0 && score <= max && Number.isInteger(score * step)
    && (!task.zero_or_max || score === 0 || score === max)
    && (!(Number(task.step) > 1) || score % Number(task.step) === 0);
  return ok ? null : `${taskName(task)}: ${valuesText(task)}`;
}

module.exports = { taskName, valuesText, scoreError, stepValues };
