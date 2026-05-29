// ============================================================================
// The Infinite Archive — Database layer (Netlify Database / Neon Postgres)
// ----------------------------------------------------------------------------
// Uses the Neon serverless driver over HTTP, which is the right fit for
// short-lived serverless function invocations (no connection pool to manage).
// In production Netlify injects NETLIFY_DATABASE_URL automatically when a
// Netlify Database is provisioned.
// ============================================================================

import { neon } from '@neondatabase/serverless';
import { ROOMS, INITIAL_STATE } from './world.js';

const CONNECTION_STRING =
  process.env.NETLIFY_DATABASE_URL ||
  process.env.NETLIFY_DATABASE_URL_UNPOOLED ||
  process.env.DATABASE_URL;

// Players are "present" if they've polled or acted within this window.
export const PRESENCE_WINDOW_SECONDS = 40;

let _sql = null;

/** Lazily create (and memoise) the Neon SQL tag for this cold start. */
export function db() {
  if (!_sql) {
    if (!CONNECTION_STRING) {
      throw new Error(
        'No database connection string found. Provision a Netlify Database, ' +
          'or set NETLIFY_DATABASE_URL in your environment / .env file.'
      );
    }
    _sql = neon(CONNECTION_STRING);
  }
  return _sql;
}

// ---------------------------------------------------------------------------
// Schema bootstrap. Idempotent and memoised per cold start, so the very first
// request after a deploy self-heals the database without any manual step.
// ---------------------------------------------------------------------------
let _schemaPromise = null;

export function ensureSchema() {
  if (!_schemaPromise) _schemaPromise = applySchema();
  return _schemaPromise;
}

async function applySchema() {
  const sql = db();

  await sql`
    CREATE TABLE IF NOT EXISTS rooms (
      id          TEXT PRIMARY KEY,
      name        TEXT        NOT NULL,
      description TEXT        NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;

  await sql`
    CREATE TABLE IF NOT EXISTS players (
      id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
      token      UUID        NOT NULL UNIQUE,
      name       TEXT        NOT NULL,
      room_id    TEXT        NOT NULL REFERENCES rooms(id),
      viewport   TEXT        NOT NULL DEFAULT 'recto',
      inventory  JSONB       NOT NULL DEFAULT '[]'::jsonb,
      last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;

  await sql`CREATE INDEX IF NOT EXISTS idx_players_room_seen ON players (room_id, last_seen)`;

  await sql`
    CREATE TABLE IF NOT EXISTS game_state (
      room_id    TEXT        PRIMARY KEY REFERENCES rooms(id),
      state      JSONB       NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;

  await sql`
    CREATE TABLE IF NOT EXISTS chat_logs (
      id          BIGSERIAL   PRIMARY KEY,
      room_id     TEXT        NOT NULL,
      player_name TEXT,
      type        TEXT        NOT NULL DEFAULT 'say',
      message     TEXT        NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;

  await sql`CREATE INDEX IF NOT EXISTS idx_chat_room_id ON chat_logs (room_id, id)`;

  // Seed rooms + initial shared state.
  for (const room of Object.values(ROOMS)) {
    await sql`
      INSERT INTO rooms (id, name, description)
      VALUES (${room.id}, ${room.name}, ${room.description})
      ON CONFLICT (id) DO NOTHING`;

    const initial = INITIAL_STATE[room.id] || {};
    await sql`
      INSERT INTO game_state (room_id, state)
      VALUES (${room.id}, ${JSON.stringify(initial)}::jsonb)
      ON CONFLICT (room_id) DO NOTHING`;
  }
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export async function createPlayer(name, roomId, viewport) {
  const sql = db();
  const rows = await sql`
    INSERT INTO players (token, name, room_id, viewport)
    VALUES (gen_random_uuid(), ${name}, ${roomId}, ${viewport})
    RETURNING id, token, name, room_id, viewport, inventory`;
  return rows[0];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getPlayerByToken(token) {
  // Guard the ::uuid cast so a malformed token is a clean miss, not a 500.
  if (typeof token !== 'string' || !UUID_RE.test(token)) return null;
  const sql = db();
  const rows = await sql`
    SELECT id, token, name, room_id, viewport, inventory
    FROM players
    WHERE token = ${token}::uuid`;
  return rows[0] || null;
}

export async function touchPlayer(playerId) {
  const sql = db();
  await sql`UPDATE players SET last_seen = now() WHERE id = ${playerId}::uuid`;
}

export async function movePlayer(playerId, roomId) {
  const sql = db();
  await sql`
    UPDATE players
    SET room_id = ${roomId}, last_seen = now()
    WHERE id = ${playerId}::uuid`;
}

export async function setInventory(playerId, inventory) {
  const sql = db();
  await sql`
    UPDATE players
    SET inventory = ${JSON.stringify(inventory)}::jsonb
    WHERE id = ${playerId}::uuid`;
}

/** Active player names in a room (excludes the stale / departed). */
export async function presentPlayers(roomId) {
  const sql = db();
  const rows = await sql`
    SELECT name
    FROM players
    WHERE room_id = ${roomId}
      AND last_seen > now() - (${PRESENCE_WINDOW_SECONDS} * interval '1 second')
    ORDER BY created_at ASC`;
  return rows.map((r) => r.name);
}

/** Count players ever created — used to balance recto/verso assignment. */
export async function playerCount() {
  const sql = db();
  const rows = await sql`SELECT COUNT(*)::int AS n FROM players`;
  return rows[0].n;
}

// ---------------------------------------------------------------------------
// Shared room state
// ---------------------------------------------------------------------------

export async function getRoomState(roomId) {
  const sql = db();
  const rows = await sql`SELECT state FROM game_state WHERE room_id = ${roomId}`;
  if (rows[0]) return rows[0].state;
  // Self-heal if a state row is somehow missing.
  const initial = INITIAL_STATE[roomId] || {};
  await sql`
    INSERT INTO game_state (room_id, state)
    VALUES (${roomId}, ${JSON.stringify(initial)}::jsonb)
    ON CONFLICT (room_id) DO NOTHING`;
  return initial;
}

export async function setRoomState(roomId, state) {
  const sql = db();
  await sql`
    UPDATE game_state
    SET state = ${JSON.stringify(state)}::jsonb, updated_at = now()
    WHERE room_id = ${roomId}`;
}

// ---------------------------------------------------------------------------
// Chat / event stream
// ---------------------------------------------------------------------------

export async function addChat(roomId, playerName, type, message) {
  const sql = db();
  const rows = await sql`
    INSERT INTO chat_logs (room_id, player_name, type, message)
    VALUES (${roomId}, ${playerName}, ${type}, ${message})
    RETURNING id`;
  return rows[0].id;
}

export async function getChatSince(roomId, sinceId, limit = 100) {
  const sql = db();
  const rows = await sql`
    SELECT id, room_id, player_name, type, message,
           extract(epoch from created_at) AS ts
    FROM chat_logs
    WHERE room_id = ${roomId} AND id > ${sinceId}
    ORDER BY id ASC
    LIMIT ${limit}`;
  return rows;
}

/** Global high-water mark, so a joining client starts "now" and replays nothing. */
export async function maxChatId() {
  const sql = db();
  const rows = await sql`SELECT COALESCE(MAX(id), 0)::bigint AS max FROM chat_logs`;
  return Number(rows[0].max);
}

export async function getRoom(roomId) {
  const sql = db();
  const rows = await sql`SELECT id, name, description FROM rooms WHERE id = ${roomId}`;
  return rows[0] || null;
}
