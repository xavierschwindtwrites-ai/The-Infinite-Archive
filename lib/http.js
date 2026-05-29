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

// Turn any thrown error into a readable JSON response (never a raw 502).
// Detects the "no database wired up yet" case and explains it plainly.
export function serverError(err) {
  const message = (err && err.message) || String(err);
  const dbMissing = /connection string|NETLIFY_DATABASE_URL|DATABASE_URL/i.test(message);
  if (dbMissing) {
    return json(
      {
        error:
          'The Archive has no memory yet — its database is not connected. ' +
          'Add a Netlify Database to this site (Project configuration → Database), then redeploy.',
        code: 'NO_DATABASE',
      },
      503
    );
  }
  return json({ error: `The Archive faltered: ${message}`, code: 'SERVER_ERROR' }, 500);
}
