// Проверка ссылки на запись на ТЕСТОВОЙ попытке. Запускает тот, у кого есть ключ, на сервере:
//   PROSPEAKING_BASE_URL=... PROSPEAKING_PULSE_API_KEY=... node modules/monitoring/server/prospeaking/check-audio.cjs НОМЕР_ПОПЫТКИ [минут ожидания]
// Печатает только выводы: без адресов, ключа и ФИО.
const { readConfig } = require('./config.cjs');
const { fetchStudents } = require('./client.cjs');

const probe = async (url) => {
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-15' }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
    await r.arrayBuffer();
    return { status: r.status, type: r.headers.get('content-type') || 'не указан' };
  } catch { return { status: 0, type: 'нет ответа' }; }
};

async function main() {
  const attemptId = Number(process.argv[2]);
  const minutes = Number(process.argv[3] || 0);
  if (!Number.isInteger(attemptId)) throw new Error('Укажите номер тестовой попытки');
  const config = readConfig();
  const rows = await fetchStudents({ config });
  const attempt = rows.flatMap(s => s.attempts || []).find(a => a.id === attemptId);
  if (!attempt) throw new Error('Попытка не найдена');
  const answers = attempt.answers || [];
  console.log(`Попытка: вид ${attempt.type}, экзамен ${attempt.exam_type}, ответов ${answers.length}`);
  const urls = [];
  for (const a of answers) {
    const task = a.task || {};
    console.log(`Ответ: тип задания ${task.type || 'нет'}, название задания «${task.title || 'нет'}», запись ${a.audio_url ? 'есть' : 'нет'}`);
    console.log(`  задание: вопросов ${(task.questions || []).length}, картинок ${(task.images || []).length}, аудио вопросов ${(task.audio_questions || []).length}, серверы материалов: ${[...new Set([...(task.images || []), task.audio, ...(task.audio_questions || [])].filter(Boolean).map(u => new URL(u, `${config.baseUrl}/`).host))].join(', ') || 'нет'}`);
    if (!a.audio_url) continue;
    const url = new URL(a.audio_url, `${config.baseUrl}/`);
    urls.push(url);
    const p = await probe(url);
    console.log(`  сервер ${url.host}, в разрешённых: ${config.mediaHosts.includes(url.host) ? 'да' : 'НЕТ'}; параметры ссылки: ${[...url.searchParams.keys()].join(', ') || 'нет'}`);
    console.log(`  открывается посторонним (без входа и ключа): ${[200, 206].includes(p.status) ? 'ДА' : 'нет'} (код ${p.status}, тип ${p.type})`);
  }
  if (minutes > 0 && urls.length) {
    console.log(`Жду ${minutes} мин и проверяю первую ссылку ещё раз`);
    await new Promise(r => setTimeout(r, minutes * 60000));
    console.log(`Та же ссылка через ${minutes} мин: код ${(await probe(urls[0])).status}`);
  }
}

main().catch(e => { console.error('Проверка не выполнена:', e.code || e.message); process.exitCode = 1; });
