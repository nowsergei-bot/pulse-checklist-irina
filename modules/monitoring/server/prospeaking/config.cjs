// Настройки PROspeaking берутся только из окружения сервера. Ключ и адрес не пишутся в журнал и не уходят в браузер.
//   PROSPEAKING_ENABLED=on          показать раздел (без этого вкладки нет, все адреса отвечают 404)
//   PROSPEAKING_BASE_URL            адрес сервера PROspeaking (https). Пустой или с ошибкой: раздел выключен
//   PROSPEAKING_PULSE_API_KEY       ключ для заголовка X-Pulse-Api-Key
//   PROSPEAKING_AUDIO_ENABLED=on    разрешить прослушивание (включать после проверки audio_url, см. README)
//   PROSPEAKING_MEDIA_HOSTS         необязательно, через запятую: с каких серверов можно брать записи и картинки

// Только https, без логина, пароля, параметров и якоря. Иначе null: раздел выключен, остальной модуль работает.
function parseBaseUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function readConfig(env = process.env) {
  const baseUrl = parseBaseUrl(env.PROSPEAKING_BASE_URL);
  const hosts = baseUrl
    ? String(env.PROSPEAKING_MEDIA_HOSTS || new URL(baseUrl).host).split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
    : [];
  return {
    enabled: env.PROSPEAKING_ENABLED === 'on' && Boolean(baseUrl),
    audioEnabled: env.PROSPEAKING_AUDIO_ENABLED === 'on',
    apiKey: env.PROSPEAKING_PULSE_API_KEY || '',
    baseUrl,
    mediaHosts: hosts,
  };
}

module.exports = { readConfig };
