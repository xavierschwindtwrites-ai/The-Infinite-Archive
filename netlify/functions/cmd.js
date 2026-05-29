// POST /api/cmd  { token, command }
// The central command handler. Authenticates the session, runs the command
// through the engine, and returns the private response lines for the actor.
// Shared effects (speech, world events) are written to the chat stream and
// reach other players via /api/state polling.

import { json, badRequest, unauthorized, readJson } from '../../lib/http.js';
import { ensureSchema, getPlayerByToken, touchPlayer } from '../../lib/db.js';
import { processCommand } from '../../lib/engine.js';

export default async (req) => {
  if (req.method !== 'POST') return badRequest('Use POST.');

  await ensureSchema();
  const body = await readJson(req);
  const token = (body.token || '').toString();
  const command = (body.command || '').toString();

  if (!token) return badRequest('Missing session token.');

  const player = await getPlayerByToken(token);
  if (!player) return unauthorized();

  await touchPlayer(player.id);

  try {
    const result = await processCommand(player, command);
    return json({
      lines: result.lines || [],
      roomId: result.roomId || player.room_id,
      moved: !!result.moved,
    });
  } catch (err) {
    console.error('cmd error:', err);
    return json(
      { lines: ['The Archive shudders. Something went wrong reading your command.'], error: true },
      500
    );
  }
};
