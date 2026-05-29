// ============================================================================
// The Infinite Archive — Command engine
// ----------------------------------------------------------------------------
// processCommand(player, rawInput) parses a single player command, mutates the
// shared world (room state, inventory, position) and the chat/event stream as
// needed, and returns the PRIVATE response lines for the acting player.
//
// Output channels are deliberately separated:
//   • PRIVATE lines  -> returned here, printed only to the actor (look,
//                       inspect, use results, errors). Never stored.
//   • SHARED events  -> written to chat_logs as 'say' / 'system' and delivered
//                       to everyone in the room by the polling /api/state call.
// This keeps multiplayer state in exactly one place and avoids double-printing.
// ============================================================================

import {
  getRoomState,
  setRoomState,
  movePlayer,
  setInventory,
  presentPlayers,
  addChat,
} from './db.js';
import {
  SECRETS,
  describeRoom,
  inspectObject,
  exitsFor,
} from './world.js';

const DIRECTIONS = {
  n: 'north', north: 'north',
  s: 'south', south: 'south',
  e: 'east', east: 'east',
  w: 'west', west: 'west',
  u: 'up', up: 'up',
  d: 'down', down: 'down',
};

// Items that can be picked up, per room. 'shared' items live in room state.
const ITEM_LABELS = {
  page: 'a torn page',
  mirror: 'the foxed mirror',
};

function normalizeWords(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Build the full "look" output for a player in their current room. */
async function renderLook(player, roomId, state) {
  const present = await presentPlayers(roomId);
  const others = present.filter((n) => n !== player.name);
  return describeRoom(roomId, { state, player, others });
}

export async function processCommand(player, rawInput) {
  const input = (rawInput || '').trim();
  const roomId = player.room_id;

  if (!input) {
    return { lines: ['Say something. Or say nothing — the room is patient.'], roomId };
  }

  // Tokenise while preserving the original (for `say`).
  const lower = input.toLowerCase();
  const parts = lower.split(/\s+/);
  const verb = parts[0];
  const rest = input.slice(input.indexOf(parts[0]) + parts[0].length).trim();

  // Bare direction word -> movement.
  if (DIRECTIONS[verb] && parts.length === 1) {
    return handleMove(player, roomId, DIRECTIONS[verb]);
  }

  switch (verb) {
    case 'look':
    case 'l': {
      const state = await getRoomState(roomId);
      return { lines: await renderLook(player, roomId, state), roomId };
    }

    case 'move':
    case 'go':
    case 'walk': {
      const dir = DIRECTIONS[normalizeWords(rest)] || normalizeWords(rest);
      if (!dir) return { lines: ['Move where? (try: move north)'], roomId };
      return handleMove(player, roomId, dir);
    }

    case 'say':
    case 'speak':
    case "'": {
      if (!rest) return { lines: ['Say what?'], roomId };
      return handleSay(player, roomId, rest);
    }

    case 'inspect':
    case 'examine':
    case 'x':
    case 'read':
      if (!rest) return { lines: ['Inspect what?'], roomId };
      return handleInspect(player, roomId, rest);

    case 'use':
      return handleUse(player, roomId, rest);

    case 'take':
    case 'get':
    case 'pick':
      return handleTake(player, roomId, rest.replace(/^up\s+/, ''));

    case 'drop':
      return handleDrop(player, rest);

    case 'inventory':
    case 'inv':
    case 'i':
      return handleInventory(player);

    case 'who':
      return handleWho(player, roomId);

    case 'help':
    case '?':
    case 'commands':
      return { lines: helpText(), roomId };

    default:
      return {
        lines: [
          `The Archive does not understand "${verb}".`,
          'Known commands: look, move, say, inspect, use … on …, take, inventory, who, help.',
        ],
        roomId,
      };
  }
}

// ---------------------------------------------------------------------------
// say
// ---------------------------------------------------------------------------
async function handleSay(player, roomId, message) {
  // Speech is always broadcast aloud to the room.
  await addChat(roomId, player.name, 'say', message);

  const words = normalizeWords(message).split(' ');
  const secret = SECRETS[roomId];
  if (secret && words.includes(secret)) {
    await triggerWord(player, roomId);
  }

  // No private echo — the spoken line returns via polling to everyone, the
  // actor included, so it appears exactly once.
  return { lines: [], roomId, spoke: true };
}

/** The room reacts to hearing its secret word spoken aloud. */
async function triggerWord(player, roomId) {
  const state = await getRoomState(roomId);

  if (roomId === 'reading_room') {
    if (state.doorOpen) return;
    if (!state.clockStopped) {
      await addChat(
        roomId,
        null,
        'system',
        'The word hangs in the air — and the backward ticking devours it, ' +
          'syllable by syllable, before the door can hear. Nothing opens.'
      );
      return;
    }
    state.wordSpoken = true;
    state.doorOpen = true;
    await setRoomState(roomId, state);
    await addChat(
      roomId,
      null,
      'system',
      'The word SILENCE settles into the stillness and is not unsaid. The ' +
        'keyless door exhales, and swings inward. A passage opens to the NORTH.'
    );
    return;
  }

  if (roomId === 'catalogue') {
    if (state.exitOpen) return;
    state.nameSpoken = true;
    state.exitOpen = true;
    await setRoomState(roomId, state);
    await addChat(
      roomId,
      null,
      'system',
      'LETHE — the forgotten name, remembered aloud. Every drawer in the ' +
        'catalogue slides shut at once, a sound like the sea withdrawing. ' +
        'Where the cabinet meets the wall, a low door uncovers itself: EAST.'
    );
  }
}

// ---------------------------------------------------------------------------
// move
// ---------------------------------------------------------------------------
async function handleMove(player, roomId, dir) {
  const state = await getRoomState(roomId);
  const exits = exitsFor(roomId, state);
  const target = exits[dir];

  if (!target) {
    // Tailored refusals for the locked routes.
    if (roomId === 'reading_room' && dir === 'north') {
      return {
        lines: [
          'The keyless door does not yield. It has no handle to pull and no',
          'lock to pick. It is, you understand, waiting to be told something.',
        ],
        roomId,
      };
    }
    if (roomId === 'catalogue' && dir === 'east') {
      return {
        lines: ['There is no door to the east. Only shelves that fold into shelves.'],
        roomId,
      };
    }
    return { lines: ['You cannot go that way.'], roomId };
  }

  // Announce departure to the old room, move, announce arrival, render new room.
  await addChat(roomId, null, 'system', `${player.name} departs ${dir}, out of sight.`);
  await movePlayer(player.id, target);
  player.room_id = target;

  const arriveFrom = oppositeOf(dir);
  await addChat(
    target,
    null,
    'system',
    arriveFrom
      ? `${player.name} arrives from the ${arriveFrom}.`
      : `${player.name} arrives.`
  );

  const newState = await getRoomState(target);
  const lines = await renderLook(player, target, newState);
  return { lines, roomId: target, moved: true };
}

function oppositeOf(dir) {
  return { north: 'south', south: 'north', east: 'west', west: 'east', up: 'below', down: 'above' }[dir] || '';
}

// ---------------------------------------------------------------------------
// inspect
// ---------------------------------------------------------------------------
async function handleInspect(player, roomId, object) {
  const state = await getRoomState(roomId);
  const lines = inspectObject(roomId, object, { state, player });
  if (lines) return { lines, roomId };
  return {
    lines: [`You look for "${object}", but it is not among the things here that matter.`],
    roomId,
  };
}

// ---------------------------------------------------------------------------
// use <item> on <object>
// ---------------------------------------------------------------------------
async function handleUse(player, roomId, rest) {
  const m = rest.match(/^(.+?)\s+(?:on|with|against|to)\s+(.+)$/i);
  if (!m) {
    return { lines: ['Use it how? (try: use mirror on card)'], roomId };
  }
  const item = normalizeWords(m[1]);
  const target = normalizeWords(m[2]);
  const state = await getRoomState(roomId);
  const inventory = player.inventory || [];

  if (roomId === 'reading_room') {
    // Stopping the backward clock — "hand"/"hands" are always available.
    const usingHand = item === 'hand' || item === 'hands' || item === 'my hand' || item === 'my hands';
    if (target === 'clock' || target === 'the clock' || target === 'grandfather clock' || target === 'pendulum') {
      if (!usingHand) {
        return {
          lines: ['It is not a thing to be wound or struck. It wants only to be stilled — by hand.'],
          roomId,
        };
      }
      if (state.clockStopped) {
        return { lines: ['The clock is already still. The silence keeps its place.'], roomId };
      }
      state.clockStopped = true;
      await setRoomState(roomId, state);
      await addChat(
        roomId,
        null,
        'system',
        `${player.name} closes a hand around the brass pendulum. The backward ` +
          'ticking shudders, slows, and stops. The room holds its breath, and ' +
          'for the first time seems ready to listen.'
      );
      return { lines: [], roomId };
    }
  }

  if (roomId === 'catalogue') {
    if (target === 'card' || target === 'the card' || target === 'cards' || target === 'catalogue' || target === 'cabinet') {
      if (item === 'mirror' || item === 'the mirror') {
        if (!inventory.includes('mirror')) {
          return { lines: ["You aren't holding the mirror. It hangs by the cabinet — take it first."], roomId };
        }
        // Reveal handled by inspectObject (it checks inventory); echo it here.
        const reveal = inspectObject(roomId, 'card', { state, player });
        return { lines: reveal, roomId };
      }
      return { lines: [`Holding "${item}" to the card does nothing the card will admit to.`], roomId };
    }
  }

  return { lines: ['Nothing happens. The Archive is unimpressed.'], roomId };
}

// ---------------------------------------------------------------------------
// take / get
// ---------------------------------------------------------------------------
async function handleTake(player, roomId, rawItem) {
  const item = normalizeWords(rawItem);
  const inventory = player.inventory || [];

  if (roomId === 'reading_room' && item === 'page') {
    if (inventory.includes('page')) {
      return { lines: ['You have already torn a page free. One feels like theft enough.'], roomId };
    }
    inventory.push('page');
    await setInventory(player.id, inventory);
    player.inventory = inventory;
    return {
      lines: [
        'You tear the loose page from the spine. It weighs nothing and yet your',
        'hand remembers carrying something heavier. You pocket it.',
      ],
      roomId,
    };
  }

  if (roomId === 'catalogue' && item === 'mirror') {
    const state = await getRoomState(roomId);
    if (inventory.includes('mirror')) {
      return { lines: ['You are already holding the mirror.'], roomId };
    }
    if (state.mirrorTaken) {
      return {
        lines: [
          'The hook is bare — another reader holds the mirror. You will have to',
          'trade what you see for what they see. (try: say what you can read)',
        ],
        roomId,
      };
    }
    state.mirrorTaken = true;
    await setRoomState(roomId, state);
    inventory.push('mirror');
    await setInventory(player.id, inventory);
    player.inventory = inventory;
    await addChat(roomId, null, 'system', `${player.name} lifts the foxed mirror from its hook.`);
    return { lines: ['You take the foxed mirror down from its hook. (try: use mirror on card)'], roomId };
  }

  return { lines: [`You cannot take "${rawItem || 'that'}".`], roomId };
}

// ---------------------------------------------------------------------------
// drop
// ---------------------------------------------------------------------------
async function handleDrop(player, rawItem) {
  const roomId = player.room_id;
  const item = normalizeWords(rawItem);
  const inventory = player.inventory || [];
  if (!inventory.includes(item)) {
    return { lines: [`You aren't carrying "${rawItem || 'that'}".`], roomId };
  }
  const next = inventory.filter((i) => i !== item);
  await setInventory(player.id, next);
  player.inventory = next;

  // Returning the mirror frees it for other readers.
  if (item === 'mirror' && roomId === 'catalogue') {
    const state = await getRoomState(roomId);
    state.mirrorTaken = false;
    await setRoomState(roomId, state);
    await addChat(roomId, null, 'system', `${player.name} hangs the foxed mirror back on its hook.`);
  }
  return { lines: [`You set down ${ITEM_LABELS[item] || item}.`], roomId };
}

// ---------------------------------------------------------------------------
// inventory / who / help
// ---------------------------------------------------------------------------
function handleInventory(player) {
  const inv = player.inventory || [];
  if (!inv.length) {
    return { lines: ['You carry nothing but the weight of having read this far.'], roomId: player.room_id };
  }
  const lines = ['You are carrying:'];
  for (const item of inv) lines.push(`  • ${ITEM_LABELS[item] || item}`);
  return { lines, roomId: player.room_id };
}

async function handleWho(player, roomId) {
  const present = await presentPlayers(roomId);
  const lines = [`Readers present (${present.length}):`];
  for (const name of present) {
    lines.push(name === player.name ? `  • ${name} (you)` : `  • ${name}`);
  }
  return { lines, roomId };
}

function helpText() {
  return [
    '── COMMANDS ──',
    '  look            (l)   — survey the room and who shares it',
    '  move <dir>            — north / south / east / west  (or just: north, n)',
    '  say <message>         — speak aloud; everyone in the room hears it',
    '  inspect <object> (x)  — examine a thing closely',
    '  use <item> on <object>— combine an item with something in the room',
    '  take <item>           — pick something up',
    '  inventory       (i)   — list what you carry',
    '  who                   — list the readers present',
    '  help            (?)   — this list',
    '',
    'Some doors do not want keys. Some answers must be spoken. And some things',
    'only one reader can see — so speak, and listen.',
  ];
}
