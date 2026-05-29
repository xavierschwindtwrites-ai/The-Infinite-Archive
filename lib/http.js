// Tiny helpers for Netlify Functions v2 (Web Request/Response).

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export function badRequest(message) {
  return json({ error: message }, 400);
}

export function unauthorized(message = 'Unknown or expired session.') {
  return json({ error: message, code: 'NO_SESSION' }, 401);
}

export async function readJson(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}
