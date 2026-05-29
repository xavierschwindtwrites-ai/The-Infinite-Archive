#!/usr/bin/env node
// Local helper: apply the schema + seed against NETLIFY_DATABASE_URL.
//
//   NETLIFY_DATABASE_URL="postgres://..." npm run init-db
//
// In production you don't need this — every function self-heals the schema on
// first request. This is just a convenience for local setup / CI.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Minimal .env loader (no dependency) so `npm run init-db` works locally.
try {
  const here = dirname(fileURLToPath(import.meta.url));
  const envPath = join(here, '..', '.env');
  const text = readFileSync(envPath, 'utf8');
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
} catch {
  // No .env — rely on the ambient environment.
}

const { ensureSchema, db } = await import('../lib/db.js');

await ensureSchema();
const sql = db();
const rooms = await sql`SELECT id, name FROM rooms ORDER BY id`;
console.log('✓ Schema applied. Rooms seeded:');
for (const r of rooms) console.log(`   • ${r.id} — ${r.name}`);
process.exit(0);
