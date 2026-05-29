// GET /api/state?token=...&since=<chatId>
// The short-poll synchronisation endpoint. Returns the player's current room,
// the live roster of co-located readers, the player's inventory, and every
// chat/event line newer than `since`. Called by the client every ~2000ms.

import { json, badRequest, unauthorized, serverError } from '../../lib/http.js';
import {
  ensureSchema,
  getPlayerByToken,
  touchPlayer,
  presentPlayers,
  getChatSince,
  getRoom,
} from '../../lib/db.js';

export default async (req) => {
  try {
    await ensureSchema();

    const url = new URL(req.url);
    const token = url.searchParams.get('token') || '';
    const since = Number(url.searchParams.get('since') || '0') || 0;

    if (!token) return badRequest('Missing session token.');

    const player = await getPlayerByToken(token);
    if (!player) return unauthorized();

    // Polling doubles as the presence heartbeat.
    await touchPlayer(player.id);

    const roomId = player.room_id;
    const [room, present, chat] = await Promise.all([
      getRoom(roomId),
      presentPlayers(roomId),
      getChatSince(roomId, since),
    ]);

    return json({
      player: {
        name: player.name,
        roomId,
        viewport: player.viewport,
        inventory: player.inventory || [],
      },
      room: room
        ? { id: room.id, name: room.name }
        : { id: roomId, name: roomId },
      players: present,
      chat: chat.map((c) => ({
        id: Number(c.id),
        type: c.type,
        name: c.player_name,
        message: c.message,
        ts: c.ts ? Number(c.ts) : null,
      })),
    });
  } catch (err) {
    console.error('state error:', err);
    return serverError(err);
  }
};
