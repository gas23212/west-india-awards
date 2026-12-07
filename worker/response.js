export const security = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'",
};

export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { ...security, 'Cache-Control': 'no-store', ...headers } });
}

export function error(message, status = 400) {
  return json({ error: message }, status);
}

