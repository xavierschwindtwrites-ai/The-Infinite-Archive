# The Infinite Archive

A multiplayer, philosophical-horror **escape-room MUD**. Players wake in an
endless liminal library where geometry shifts, memory pools like water, and the
building quietly reads *them*. They explore rooms, inspect lore-soaked objects,
talk to one another, and solve collaborative logic puzzles to find the edge of a
place that has no edges.

Built to run entirely on **Netlify**: a static CRT-terminal client, serverless
**Netlify Functions** for the game engine, and a **Netlify Database (Postgres /
Neon)** for shared state. With no persistent WebSocket on serverless, the client
**short-polls every 2 seconds** to sync the live player roster, room puzzle
state, and the room-localised chat stream.

---

## Gameplay

You drive everything from one terminal input. Commands:

| Command | Aliases | What it does |
| --- | --- | --- |
| `look` | `l` | Survey the room and who shares it |
| `move <dir>` | `go`, `north`/`n`, … | Travel between rooms |
| `say <message>` | `speak` | Speak aloud — everyone in the room hears it |
| `inspect <object>` | `examine`, `x`, `read` | Examine a thing closely |
| `use <item> on <object>` | `with`/`against` | Combine an item with the world |
| `take <item>` | `get` | Pick something up |
| `inventory` | `inv`, `i` | List what you carry |
| `who` | | List readers present |
| `help` | `?` | Command list |

### The two rooms

**1. The Reading Room of Silences.** A door with no keyhole; a grandfather clock
ticking *backward*; an open book. The book's subtext tells you the door opens to
a spoken *word*, not a key — but a name can't be heard while the hour keeps
unsaying itself. So: **`use hand on clock`** to still the backward ticking, then
**`say silence`** to open the way north. (Any reader can stop the clock; any
reader can speak the word — collaboration just makes it faster.)

**2. The Catalogue of Forgotten Names.** *Asymmetric information.* Each reader's
eyes are tuned to alternate strokes of a name on a card: **recto** readers see
`L · T · E`, **verso** readers see `· E · H ·`. They must **`say`** what they see
and combine it — the forgotten name is **LETHE**. Speak it (`say lethe`) and the
catalogue lets you out, east, to the Threshold. A scarce silver **mirror** lets
a lone reader solve it solo (`take mirror`, then `use mirror on card`), but only
one reader can hold it at a time — so talking is usually the way.

Reach **The Threshold** and you've escaped the Archive.

---

## Architecture

```
Browser (public/)  ──POST /api/join────────►  netlify/functions/join.js
   CRT terminal     ──POST /api/cmd─────────►  netlify/functions/cmd.js ─► lib/engine.js
   poll every 2s    ──GET  /api/state───────►  netlify/functions/state.js
                     ──GET  /api/init-db─────►  netlify/functions/init-db.js
                                                        │
                                                 lib/db.js  ◄─► Netlify DB (Postgres/Neon)
                                                 lib/world.js (rooms, puzzles, prose)
```

- **Private vs shared output.** A command's direct result (look/inspect/use
  text, errors) returns straight to the actor and is never stored. Speech and
  world events are written to `chat_logs` and delivered to *everyone* in the
  room by the polling `state` endpoint — so each line appears exactly once.
- **Shared room state.** `game_state` holds one JSON row per room; one player
  stopping the clock or speaking a word mutates the room for all present.
- **Presence.** `last_seen` is bumped on every command and poll; a reader is
  "present" if active within ~40s.
- **Schema self-heals.** Every function calls `ensureSchema()` (idempotent
  `CREATE TABLE IF NOT EXISTS` + seed) on first use, so a fresh database needs
  no manual migration step.

### Project layout

```
.
├── netlify.toml                 Build, publish dir, functions dir, /api redirects
├── package.json                 ESM, @neondatabase/serverless dependency
├── db/
│   └── schema.sql               Canonical schema (also applied at runtime)
├── lib/                         Shared modules bundled into each function
│   ├── db.js                    Neon connection, schema bootstrap, data access
│   ├── world.js                 Rooms, secrets, puzzle logic, room prose
│   ├── engine.js                Command parser + dispatch
│   └── http.js                  JSON / error response helpers
├── netlify/functions/
│   ├── join.js                  Create a session
│   ├── cmd.js                   Process a command
│   ├── state.js                 Poll: room, roster, inventory, chat-since
│   └── init-db.js               One-shot schema/seed + health check
├── public/                      Static CRT terminal client (no build step)
│   ├── index.html
│   ├── style.css
│   └── game.js
└── scripts/
    └── init-db.mjs              Local `npm run init-db` helper
```

---

## Deploy to Netlify (with GitHub)

1. **Push to GitHub** (see commands below).
2. In the **Netlify dashboard → Add new site → Import an existing project**, pick
   this GitHub repo. The settings come from `netlify.toml` automatically:
   - Publish directory: `public`
   - Functions directory: `netlify/functions`
3. **Add a database.** In the site, go to **Project configuration → Database →
   Add Netlify Database** (Postgres, powered by Neon). Netlify injects
   `NETLIFY_DATABASE_URL` into your functions automatically — no manual env var.
4. **Deploy.** On first request the schema self-applies. (Optional sanity check:
   visit `https://<your-site>/api/init-db` — it should report the seeded rooms.)
5. Open the site and enter the Archive.

### Local development

```bash
npm install
# put a Postgres/Neon URL in .env (see .env.example), then:
npm run init-db        # optional — functions also self-heal the schema
npm run dev            # netlify dev -> http://localhost:8888
```

`netlify dev` serves the static client and the functions together and applies
the `/api/*` redirects, so the local experience matches production.

To test multiplayer locally, open the site in two browser windows (or one
normal + one private window so they get distinct sessions). Co-located readers
are assigned complementary `recto`/`verso` viewports for the catalogue puzzle.

---

## Notes & tuning

- Poll interval: `POLL_MS` in `public/game.js` (default 2000 ms).
- Presence window: `PRESENCE_WINDOW_SECONDS` in `lib/db.js` (default 40 s).
- Secrets/answers live in `lib/world.js` (`SECRETS`) — change them freely.
- The client pauses polling when the tab is hidden and catches up on return.
