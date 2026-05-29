// POST /api/join  { name }
// Creates a live player session in the starting room and returns a session
// token the browser stores in localStorage. Also returns a chat cursor so the
// client replays no history and begins streaming "from now".

import { json, badRequest, readJson, serverError } from '../../lib/http.js';
import {
  ensureSchema,
  createPlayer,
  playerCount,
  maxChatId,
} from '../../lib/db.js';
import { START_ROOM } from '../../lib/world.js';

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  // Drop control characters (codepoint < 0x20 and 0x7f), collapse whitespace,
  // and cap length. Built with a codepoint filter to avoid control-char
  // regex literals.
  const cleaned = Array.from(raw)
    .filter((ch) => {
      const c = ch.codePointAt(0);
      return c >= 0x20 && c !== 0x7f;
    })
    .join('');
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, 24);
}

export default async (req) => {
  if (req.method !== 'POST') return badRequest('Use POST.');

  try {
    await ensureSchema();
    const body = await readJson(req);
    let name = sanitizeName(body.name);
    if (!name) {
      name = `Reader-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    // Alternate recto/verso so co-located players hold complementary halves of
    // the catalogue puzzle.
    const count = await playerCount();
    const viewport = count % 2 === 0 ? 'recto' : 'verso';

    const player = await createPlayer(name, START_ROOM, viewport);
    const cursor = await maxChatId();

    return json({
      token: player.token,
      playerId: player.id,
      name: player.name,
      roomId: player.room_id,
      viewport: player.viewport,
      cursor,
    });
  } catch (err) {
    console.error('join error:', err);
    return serverError(err);
  }
};
