// ============================================================================
// The Infinite Archive — World definition
// ----------------------------------------------------------------------------
// Pure data + pure render functions. No database access lives here, so the
// world can be reasoned about (and unit-tested) in isolation. The engine
// (lib/engine.js) wires this to the database.
// ============================================================================

// The words that open each room. Lowercase, matched as whole tokens.
export const SECRETS = {
  reading_room: 'silence',
  catalogue: 'lethe',
};

// The shared, per-room puzzle state every player in the room sees.
export const INITIAL_STATE = {
  reading_room: { clockStopped: false, wordSpoken: false, doorOpen: false },
  catalogue: { mirrorTaken: false, nameSpoken: false, exitOpen: false },
  threshold: {},
};

// Seed metadata for the `rooms` table.
export const ROOMS = {
  reading_room: {
    id: 'reading_room',
    name: 'The Reading Room of Silences',
    description:
      'A lamplit reading room whose shelves climb past the reach of sight. A clock ticks backward; a keyless door waits.',
  },
  catalogue: {
    id: 'catalogue',
    name: 'The Catalogue of Forgotten Names',
    description:
      'An endless card catalogue. Each reader sees only alternate strokes of every name; what one eye refuses, another reads.',
  },
  threshold: {
    id: 'threshold',
    name: 'The Threshold',
    description: 'The place where the Archive admits it has an edge.',
  },
};

export const START_ROOM = 'reading_room';

// The "forgotten name" the catalogue puzzle assembles, split across viewports.
const LETHE = 'LETHE';
// recto eyes hold the odd strokes (L_T_E), verso eyes the even ones (_E_H_).
const rectoStrokes = () =>
  LETHE.split('')
    .map((c, i) => (i % 2 === 0 ? c : '·'))
    .join(' ');
const versoStrokes = () =>
  LETHE.split('')
    .map((c, i) => (i % 2 === 1 ? c : '·'))
    .join(' ');

// ---------------------------------------------------------------------------
// Exits available from a room GIVEN its current shared state.
// Returns { direction: targetRoomId }.
// ---------------------------------------------------------------------------
export function exitsFor(roomId, state) {
  switch (roomId) {
    case 'reading_room':
      return state.doorOpen ? { north: 'catalogue' } : {};
    case 'catalogue': {
      const exits = { south: 'reading_room' };
      if (state.exitOpen) exits.east = 'threshold';
      return exits;
    }
    default:
      return {};
  }
}

// ---------------------------------------------------------------------------
// Render a room for a specific player. Returns an array of text lines.
//   ctx = { state, player, others }  (others = names of other present players)
// ---------------------------------------------------------------------------
export function describeRoom(roomId, ctx) {
  const { state, player, others } = ctx;
  const lines = [];

  if (roomId === 'reading_room') {
    lines.push('── THE READING ROOM OF SILENCES ──');
    lines.push('');
    lines.push(
      'The air is the colour of old paper. Shelves climb past the reach of the',
      'lamplight and decline to stop. A single reading desk waits beneath a',
      'green-shaded lamp, and upon it lies an open BOOK.'
    );
    lines.push('');
    if (state.clockStopped) {
      lines.push(
        'Against the far wall the GRANDFATHER CLOCK stands frozen, its hands',
        'stalled mid-retreat. The silence it leaves behind has weight.'
      );
    } else {
      lines.push(
        'Against the far wall a GRANDFATHER CLOCK ticks — wrongly. Each tock',
        'drags the hands a little further backward, unwinding the hour.'
      );
    }
    lines.push('');
    if (state.doorOpen) {
      lines.push(
        'In the north wall the keyless DOOR stands open, exhaled inward upon a',
        'darkness that smells of card-stock and dust. A passage leads NORTH.'
      );
    } else {
      lines.push(
        'In the north wall there is a DOOR: no handle, no visible hinge, and no',
        'keyhole at all. It seems, somehow, to be listening.'
      );
    }
  } else if (roomId === 'catalogue') {
    lines.push('── THE CATALOGUE OF FORGOTTEN NAMES ──');
    lines.push('');
    lines.push(
      'Drawers without number recede in every direction, each labelled in a',
      'hand that changes whenever you stop reading it. A tall CABINET stands',
      'open before you, a single CARD half-drawn from its slot. A foxed silver',
      'MIRROR hangs from a hook beside it. A heavy LEDGER rests on a lectern.'
    );
    lines.push('');
    lines.push(
      `(Your eyes are tuned to the ${player.viewport.toUpperCase()} strokes. What`,
      'you cannot read, another reader can.)'
    );
    lines.push('');
    if (state.exitOpen) {
      lines.push(
        'Where the cabinet met the wall, a low DOOR has uncovered itself. A way',
        'leads EAST. A way leads SOUTH, back the way you came.'
      );
    } else {
      lines.push('A way leads SOUTH, back toward the reading room.');
    }
  } else if (roomId === 'threshold') {
    lines.push('── THE THRESHOLD ──');
    lines.push('');
    lines.push(
      'The shelves thin. The floor admits it is a floor. Ahead, the Archive',
      'simply ends — not in a wall, but in a pale and patient nothing, the',
      'colour of a page no one has written on yet.',
      '',
      'You have read your way to the edge of the place that was reading you.',
      'Whatever you carry, you carry no further. Here the Archive lets go.',
      '',
      '          ~ You have escaped The Infinite Archive. ~'
    );
  } else {
    lines.push('You are nowhere describable.');
  }

  // Presence.
  lines.push('');
  if (others && others.length) {
    lines.push(`Also here: ${others.join(', ')}.`);
  } else {
    lines.push('You are, as far as you can tell, alone here.');
  }

  return lines;
}

// ---------------------------------------------------------------------------
// inspect <object>  — returns lines, viewport-aware. Returns null if the
// object isn't something this room recognises.
// ---------------------------------------------------------------------------
export function inspectObject(roomId, object, ctx) {
  const { state, player } = ctx;
  const o = object.toLowerCase().trim();

  if (roomId === 'reading_room') {
    if (o === 'book' || o === 'the book') {
      return [
        'The book lies open to a page you do not remember turning to. The ink',
        'is still wet. It reads:',
        '',
        '   "I am what remains when every question has been asked and none',
        '    answered. I am the room\'s true name and its only key. The door',
        '    does not want a key of brass. It wants to hear its name spoken —',
        '    but a name cannot be heard while the hour keeps unsaying itself."',
        '',
        'Beneath, smaller, as if added later: "First still the unwinding. Then',
        'speak the absence of sound." A single PAGE is loose at the spine.',
      ];
    }
    if (o === 'clock' || o === 'grandfather clock' || o === 'the clock') {
      return state.clockStopped
        ? [
            'The grandfather clock is still. Its pendulum hangs straight down,',
            'a plumb-line dropped into silence. The backward hours have stopped',
            'eating themselves.',
          ]
        : [
            'The grandfather clock runs backward. The pendulum swings, the hands',
            'crawl counter-clockwise, and with every reverse tock the room feels',
            'a half-second younger and less sure of itself. The brass pendulum',
            'is within reach. You could, perhaps, simply STOP it with your hand.',
            '(try: use hand on clock)',
          ];
    }
    if (o === 'door' || o === 'the door') {
      if (state.doorOpen) {
        return ['The keyless door stands open. North is dark and waiting.'];
      }
      return [
        'A door without a keyhole, without a handle. It is cool, and faintly it',
        'thrums — the way a throat does just before it speaks. It is waiting to',
        'be told its name. But not, you sense, while the clock still runs.',
      ];
    }
    if (o === 'page' || o === 'the page') {
      return ['A single page, loose at the spine. You could TAKE it. (try: take page)'];
    }
    if (o === 'shelves' || o === 'shelf' || o === 'desk' || o === 'lamp') {
      return [
        'You inspect it closely. It declines to be important. The book, the',
        'clock, and the door are what matter here.',
      ];
    }
  }

  if (roomId === 'catalogue') {
    if (o === 'card' || o === 'the card' || o === 'cards') {
      const holdingMirror = (player.inventory || []).includes('mirror');
      if (holdingMirror) {
        return [
          'You raise the foxed mirror to the card. The strokes your eye refused',
          'surface in reverse, then right themselves:',
          '',
          `        ${LETHE.split('').join(' ')}`,
          '',
          'Five letters. A name like a slow river. A name made to be forgotten.',
        ];
      }
      const visible = player.viewport === 'verso' ? versoStrokes() : rectoStrokes();
      return [
        'Card 1140-A, water-stained. Only alternate strokes of the name will',
        'hold still long enough to read; the rest swim away from your eye:',
        '',
        `        ${visible}`,
        '',
        'Another reader — seated, impossibly, where you are not — surely sees',
        'precisely the strokes you cannot. (Ask them: say what you see. Or hold',
        'the MIRROR to the card.)',
      ];
    }
    if (o === 'mirror' || o === 'the mirror') {
      if ((player.inventory || []).includes('mirror')) {
        return ['You are holding the foxed mirror. (try: use mirror on card)'];
      }
      if (state.mirrorTaken) {
        return [
          'The hook beside the cabinet is bare. Another reader has lifted the',
          'mirror. You will have to ask them what it shows — or trade what you',
          'see for what they see.',
        ];
      }
      return [
        'A small mirror in a tarnished silver frame, foxed with age. Held to a',
        'thing, it shows that thing reversed — which, in this room, is the same',
        'as showing it true. You could TAKE it. (try: take mirror)',
      ];
    }
    if (o === 'ledger' || o === 'the ledger') {
      return [
        'The ledger lists names that have been struck out — deliberately,',
        'lovingly, each one drowned under a single horizontal line. A marginal',
        'note explains: "When a name is forgotten on purpose, it does not die.',
        'It pools. There is a river, in the old books, made entirely of such',
        'pooled forgetting. Speak ITS name and the catalogue will let you go."',
      ];
    }
    if (o === 'cabinet' || o === 'drawers' || o === 'drawer') {
      return [
        'You open a drawer at random. Inside are more drawers. You decline to',
        'pursue the matter. The CARD, the MIRROR, and the LEDGER are what speak',
        'to you here.',
      ];
    }
  }

  return null;
}
