-- ============================================================================
-- The Infinite Archive — Postgres schema (Netlify Database / Neon)
-- ----------------------------------------------------------------------------
-- Idempotent: safe to run repeatedly. The application also applies this same
-- schema lazily at runtime (see lib/db.js -> ensureSchema), so running this
-- file by hand is optional. Provided for clarity, review, and manual setup.
-- ============================================================================

-- --------------------------------------------------------------------------
-- rooms: static-ish definition of every location in the Archive.
-- The narrative/puzzle behaviour lives in code (lib/world.js); this table
-- exists so the world is queryable and the foreign keys below have a home.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rooms (
  id          TEXT PRIMARY KEY,
  name        TEXT        NOT NULL,
  description TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------------
-- players: one row per live session.
--   token      -> opaque session secret held by the browser (localStorage)
--   room_id    -> the player's currently-active room
--   viewport   -> 'recto' | 'verso'; drives the asymmetric-information puzzle
--   inventory  -> JSON array of carried item ids
--   last_seen  -> heartbeat; presence is "active within the last ~40s"
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS players (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  token      UUID        NOT NULL UNIQUE,
  name       TEXT        NOT NULL,
  room_id    TEXT        NOT NULL REFERENCES rooms(id),
  viewport   TEXT        NOT NULL DEFAULT 'recto',
  inventory  JSONB       NOT NULL DEFAULT '[]'::jsonb,
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_players_room_seen
  ON players (room_id, last_seen);

-- --------------------------------------------------------------------------
-- game_state: shared, room-scoped puzzle state. Everyone standing in a room
-- sees the SAME state row, so one player's progress mutates the room for all.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS game_state (
  room_id    TEXT        PRIMARY KEY REFERENCES rooms(id),
  state      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- --------------------------------------------------------------------------
-- chat_logs: the synchronised, room-localised message stream.
--   type        -> 'say' (player speech) | 'system' (world events)
--   player_name -> NULL for system lines
--   id          -> global BIGSERIAL; the client polls "everything since id N"
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chat_logs (
  id          BIGSERIAL   PRIMARY KEY,
  room_id     TEXT        NOT NULL,
  player_name TEXT,
  type        TEXT        NOT NULL DEFAULT 'say',
  message     TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_room_id
  ON chat_logs (room_id, id);

-- --------------------------------------------------------------------------
-- Seed rooms + their initial shared state.
-- (The application re-applies these on boot with ON CONFLICT DO NOTHING.)
-- --------------------------------------------------------------------------
INSERT INTO rooms (id, name, description) VALUES
  ('reading_room',
   'The Reading Room of Silences',
   'A lamplit reading room whose shelves climb past the reach of sight. A clock ticks backward; a keyless door waits.'),
  ('catalogue',
   'The Catalogue of Forgotten Names',
   'An endless card catalogue. Each reader sees only alternate strokes of every name; what one eye refuses, another reads.'),
  ('threshold',
   'The Threshold',
   'The place where the Archive admits it has an edge.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO game_state (room_id, state) VALUES
  ('reading_room', '{"clockStopped": false, "wordSpoken": false, "doorOpen": false}'::jsonb),
  ('catalogue',    '{"mirrorTaken": false, "nameSpoken": false, "exitOpen": false}'::jsonb),
  ('threshold',    '{}'::jsonb)
ON CONFLICT (room_id) DO NOTHING;
