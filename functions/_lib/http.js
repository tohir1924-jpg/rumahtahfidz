// Utilitas HTTP: error terstruktur, respons JSON, pembacaan body yang aman.
export class AppError extends Error {
  constructor(status, code, message, details = undefined, headers = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

const API_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

export function json(data, status = 200, { cookies = [], headers = {} } = {}) {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', ...API_HEADERS, ...headers });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function errorResponse(e) {
  const body = { error: { code: e.code, message: e.message } };
  if (e.details) body.error.details = e.details;
  return json(body, e.status, { headers: e.headers || {} });
}

export async function readJson(request, maxBytes = 64 * 1024) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('application/json')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type harus application/json');
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Data terlalu besar');
  let data;
  try { data = JSON.parse(text); } catch { throw new AppError(400, 'BAD_JSON', 'Format JSON tidak valid'); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new AppError(400, 'BAD_JSON', 'Body harus berupa objek JSON');
  }
  return data;
}
