// GET or POST /api/init-db
// Explicitly applies the schema and seeds the world. Optional: every other
// endpoint already self-heals the schema on first use. Handy as a one-shot
// "is my database wired up?" check after linking a Netlify Database.

import { json } from '../../lib/http.js';
import { ensureSchema, db } from '../../lib/db.js';

export default async () => {
  try {
    await ensureSchema();
    const sql = db();
    const rooms = await sql`SELECT id, name FROM rooms ORDER BY id`;
    return json({
      ok: true,
      message: 'Schema applied and world seeded.',
      rooms: rooms.map((r) => ({ id: r.id, name: r.name })),
    });
  } catch (err) {
    console.error('init-db error:', err);
    return json({ ok: false, error: String(err && err.message ? err.message : err) }, 500);
  }
};
