// Запросы к PROspeaking. Ошибки наружу только кодами: без адресов, ключа и содержимого ответов.

const PER_PAGE = 100;
const MAX_PAGES = 1000;
const TIMEOUT_MS = 30000;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const TYPES = {
  audio: /^(audio\/[\w.+-]+|video\/(webm|mp4)|application\/octet-stream)$/,
  image: /^image\/(png|jpeg|webp|gif)$/,
};

class ProspeakingError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function getPage({ config, fetch, since, page, retryMs }) {
  const url = new URL(`${config.baseUrl}/api/integrations/pulse/students`);
  url.searchParams.set('page', String(page));
  url.searchParams.set('per_page', String(PER_PAGE));
  if (since) url.searchParams.set('updated_since', since);
  for (let attempt = 1; ; attempt += 1) {
    let response = null;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json', 'X-Pulse-Api-Key': config.apiKey },
        redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch { /* сеть или время ожидания: повтор ниже */ }
    if (response && response.status === 401) throw new ProspeakingError('key_rejected');
    if (response && response.status === 422) throw new ProspeakingError('bad_request');
    if (response && response.ok) {
      const body = await response.json().catch(() => null);
      const last = Number(body && body.meta && body.meta.last_page);
      if (!body || !Array.isArray(body.data) || !Number.isInteger(last) || last < 1) throw new ProspeakingError('bad_response');
      return { rows: body.data, last };
    }
    if (attempt >= 3) throw new ProspeakingError('unavailable');
    await wait(retryMs * attempt);
  }
}

// Все страницы целиком. Сбой на любой странице отменяет всю загрузку.
async function fetchStudents({ config, fetch = globalThis.fetch, since = null, retryMs = 1000 }) {
  if (!config.baseUrl) throw new ProspeakingError('no_base_url');
  if (!config.apiKey) throw new ProspeakingError('no_key');
  const byId = new Map();
  let last = 1;
  for (let page = 1; page <= last; page += 1) {
    if (page > MAX_PAGES) throw new ProspeakingError('too_many_pages');
    const result = await getPage({ config, fetch, since, page, retryMs });
    last = result.last;
    for (const row of result.rows) {
      if (!row || !Number.isSafeInteger(row.id)) throw new ProspeakingError('bad_response');
      byId.set(row.id, row);
    }
  }
  return [...byId.values()];
}

// Запись ответа или файл задания (kind: audio или image) берёт сервер Пульса. Ключ интеграции в этот запрос не передаётся, чужие серверы и переходы запрещены.
async function fetchMedia({ config, fetch = globalThis.fetch, url, kind = 'audio' }) {
  if (!config.baseUrl) throw new ProspeakingError('media_address');
  let target;
  try { target = new URL(url, `${config.baseUrl}/`); } catch { throw new ProspeakingError('media_address'); }
  if (target.protocol !== 'https:' || target.username || !config.mediaHosts.includes(target.host.toLowerCase())) throw new ProspeakingError('media_address');
  let response;
  try {
    response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch { throw new ProspeakingError('unavailable'); }
  if ([401, 403].includes(response.status)) throw new ProspeakingError('media_closed');
  if ([404, 410].includes(response.status)) throw new ProspeakingError('media_gone');
  if (!response.ok) throw new ProspeakingError('unavailable');
  const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[kind].test(type)) throw new ProspeakingError('media_type');
  if (Number(response.headers.get('content-length')) > MAX_MEDIA_BYTES) throw new ProspeakingError('media_size');
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_MEDIA_BYTES) throw new ProspeakingError('media_size');
      chunks.push(chunk);
    }
  } catch (e) { throw e instanceof ProspeakingError ? e : new ProspeakingError('unavailable'); }
  if (kind === 'image') return { content: Buffer.concat(chunks), mediaType: type };
  const isMp4 = type === 'video/mp4' || (type === 'application/octet-stream' && /\.(mp4|m4a)$/i.test(target.pathname));
  const mediaType = type.startsWith('audio/') ? type : isMp4 ? 'audio/mp4' : 'audio/webm';
  return { content: Buffer.concat(chunks), mediaType };
}

module.exports = { ProspeakingError, fetchStudents, fetchMedia };
