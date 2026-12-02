# DOOMED

A fast top-down shooter with a demon-invasion theme. The view, pixel art and interface follow the style of classic tile-based online RPGs: a 3/4 oblique view, 32 px tiles, names and health bars above creatures, a minimap and a server log.

All sprites are drawn in code and baked into one sprite sheet (`src/assets/sprites.png` with the atlas `src/assets/sprites.json`). All sound effects and the music of each level are synthesized at runtime with WebAudio. The project has no audio files.

**Play it:** https://doomed-game.xyz/

- Game rules, enemies, weapons, items and walkthroughs of all twelve levels: [docs/gameplay.md](docs/gameplay.md)
- How to add levels, characters, sprites, sounds, music and more: [docs/extending.md](docs/extending.md)
- Ideas and plans under discussion (not built yet): [docs/ideas.md](docs/ideas.md)
- Refactor plan to prepare main for versus: [docs/refactor.md](docs/refactor.md)
- Multiplayer status, plans and design notes: [docs/multiplayer.md](docs/multiplayer.md)

## Requirements

- Node.js 26.13.1 or later (see `.nvmrc`)
- A browser with WebGL and Web Audio

## Commands

| Command | Action |
| --- | --- |
| `npm install` | Install the dependencies |
| `npm run dev` | Start the dev server (Vite) |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the `dist/` build |
| `npm run sprites` | Draw all sprites and write the sprite sheet to `src/assets/`, and the favicons to `public/` |
| `npm run dev:worker` | Run the Cloudflare Worker (signaling server) locally on port 8787. `npm run dev` sends `/signal` and `/api` there, so run both for versus. Set `VERSUS=true` in `.dev.vars` |
| `npm run deploy` | Build and deploy the game and the Worker to Cloudflare (`wrangler deploy`). The version tag is the short SHA of the last commit, with `-dirty` when there are uncommitted changes |
| `npm run types:worker` | Write `worker-configuration.d.ts` again after a change to `wrangler.jsonc` |
| `npm run linter` | Type-check the game and the Worker (`tsc --noEmit`) and run ESLint |
| `npm test` | Run the Vitest tests |

## Stack

| Part | Choice |
| --- | --- |
| Language | TypeScript 6.0.3 |
| Engine | Phaser 4.2.1 (WebGL renderer, input, camera) |
| Build | Vite 8 |
| Tests | Vitest 5 |
| Lint | ESLint 10 with typescript-eslint 8 |
| Hosting | Cloudflare Workers with static assets; a Durable Object per versus room (Wrangler 4) |

TypeScript is pinned to 6.0.x because typescript-eslint 8.73 supports only TypeScript versions below 6.1. Update it when typescript-eslint supports TypeScript 7.

## Project structure

```
index.html            Page layout: game view, server log, side panel
public/
  favicon.png         32x32 tab icon: the "D" from the logo (generated)
  favicon-dev.png     Green version of the tab icon; only `npm run dev` uses it (generated)
  apple-touch-icon-dev.png, icon-192-dev.png, icon-512-dev.png, manifest-dev.webmanifest
                      Green phone icons and manifest; `npm run dev` swaps them in (the first three are generated)
  apple-touch-icon.png  180x180 icon for phones and bookmarks (generated)
  icon-192.png, icon-512.png  Icons for the web manifest (generated)
  manifest.webmanifest  Lets phones install the game fullscreen in landscape
  early.js            Tiny classic script that sets the touch and portrait classes before the game loads
  og.png              1200x630 link preview image (generated)
scripts/
  build-sprites.mjs   Builds the sprite sheet and the favicons from the art code (npm run sprites)
  png.mjs             Small PNG encoder and decoder (Node zlib, no dependencies)
src/
  main.ts             Creates the Phaser game, the boot scene and the shared services
  style.css           Interface styles (stone panels, bars, slots, screens)
  assets/
    sprites.png       Sprite sheet with every sprite frame (generated). Vite adds a hash to the name, so phones cache it for a year
    sprites.json      Phaser atlas (JSON hash) with the frame rectangles (generated, hashed the same way)
  sim/                Game rules. Pure TypeScript, no Phaser, fully testable
    defs.ts           Items, keycards, sounds, difficulties: tuning values
    level.ts          ASCII map parser, tile types, hazard damage
    grid.ts           Tiles, doors and door groups, rooms, collision, raycasts
    pathfind.ts       A* path search (8 directions, no corner cutting)
    world.ts          The simulation: player, monster AI, combat, pickups, events
    arena.ts          Versus simulation: a list of Marines, frags, respawns, item respawns, snapshots
    players.ts        Player count in one place: MIN_PLAYERS, MAX_PLAYERS, slots, and each team's tint and label color
    rng.ts            Seeded random numbers
    types.ts          Small shared types and helpers
  characters/         Everything about each character, one name per character
    index.ts          MONSTERS and MARINE (data only, used by the simulation)
    types.ts          MonsterKind, MonsterDef, MarineDef and their trait types
    art.ts            CHARACTER_ART registry and CharacterKind (used by the sprite sheet)
    humanoid.art.ts   Shared humanoid body: legs, torso, head, forearms, corpse (calls the weapon art)
    marine.ts         MARINE: speed, size, starting loadout
    marine.art.ts     MARINE_ART: one sprite set per weapon, corpse
    husk.ts           HUSK: stats and traits      husk.art.ts    HUSK_ART
    shotgunner.ts     SHOTGUNNER (Shotgun Husk)   shotgunner.art.ts  SHOTGUNNER_ART
    fiend.ts          FIEND                       fiend.art.ts   FIEND_ART
    brute.ts          BRUTE                       brute.art.ts   BRUTE_ART (and BRUTE_PALETTE)
    shade.ts          SHADE                       shade.art.ts   SHADE_ART (a ghostly Brute)
    sergeant.ts       SERGEANT                    sergeant.art.ts  SERGEANT_ART (camo helmet, aviators, own face art)
  weapons/            Everything about each weapon, one name per weapon
    index.ts          WEAPONS, WEAPON_ORDER, FALLBACK_ORDER, MAX_AMMO (data only, used by the simulation)
    types.ts          WeaponId, AmmoType, WeaponDef
    art.ts            WEAPON_ART registry (used by the sprite sheet)
    held.art.ts       WeaponArt and HeldPose types, shared gun colors
    knife.ts          KNIFE: stats                 knife.art.ts    KNIFE_ART: held poses, icon
    pistol.ts         PISTOL                       pistol.art.ts   PISTOL_ART
    shotgun.ts        SHOTGUN                      shotgun.art.ts  SHOTGUN_ART
    rotary.ts         ROTARY                       rotary.art.ts   ROTARY_ART
    launcher.ts       LAUNCHER                     launcher.art.ts LAUNCHER_ART
    flamer.ts         FLAMER                       flamer.art.ts   FLAMER_ART
    arc.ts            ARC                          arc.art.ts      ARC_ART
    rift.ts           RIFT                         rift.art.ts     RIFT_ART
  levels/
    index.ts          LEVELS (play order), TRAINING, ALL_LEVELS, levelInfo()
    types.ts          LevelInfo and Tip types
    levelN.ts         Level N settings (N = 1 to 12): title, briefing, darkness, par, music, loader
    levelN.map.ts     Level N ASCII map
    levelN.heights.ts Level N height map (raised floor and stairs), where the level has one
    levelN.music.ts   Level N music track
    training.ts       Training settings (tips, start loadout, alert-on-entry), shown once
    training.map.ts   Training ASCII map
    training.music.ts Training music track
    arena.ts          Versus arena settings (title, darkness, music, loader)
    arena.map.ts      Versus arena ASCII map (two or more `P` starts)
    death.music.ts    Death screen music loop

    Levels: 1 = E1: Outpost Breach, 2 = E2: Toxin Refinery, 3 = E3: Ember Gate, 4 = E4: Freight Lift,
    5 = E5: Coolant Works, 6 = E6: Furnace Deck, 7 = E7: Hunting Grounds, 8 = E8: Arc Foundry,
    9 = E9: Iron Bastion, 10 = E10: Drowned Pit, 11 = E11: The Gauntlet, 12 = E12: The Gate (boss).
  render/             Everything visual and audible
    GameScene.ts      Builds the map sprites, syncs them with the world, effects, input
    ArenaScene.ts     Versus match: draws the arena, runs the host or guest loop over the link
    lighting.ts       Darkness overlay and colored glow
    heights.ts        Raised floor rows, stairs and ledge shadows
    devParams.ts      Dev-only URL parameters (the production build drops them)
    atlas.ts          Atlas paths, frame names, frame-to-canvas helper
    sheet.ts          Packs sprites into one RGBA sheet and its atlas data
    art/catalog.ts    The list of every sprite in the sheet (including door pieces for all levels)
    art/favicon.ts    Favicons drawn from the logo's "D" glyph
    pixel.ts          Small pixel canvas with outline, mirror and shading helpers
    art/tiles.ts      Floors, walls, doors, exit switch
    art/items.ts      Items, decorations, barrels, effects
    art/raised.ts     Stairs and raised floor pieces
    sfx.ts            WebAudio sound effects (class Sfx)
    music.ts          Music engine: look-ahead step sequencer, guitar, bass, lead and drum voices
    tracks.ts         Track type, pattern parser and validation
  net/
    peer.ts           WebRTC data channel, set up through the signaling server with trickle ICE
    signal.ts         Room codes, signaling messages and room rules, shared by the game and the Worker
    protocol.ts       Versus messages, name cleaning and strict checks in both directions
    handshake.ts      Hello and start messages before a match
    localLink.ts      Dev only: pairs two tabs over a BroadcastChannel (?versus=host / ?versus=join)
  ui/
    hud.ts            Side panel, minimap, server log, center messages
    screens.ts        Menu, title, pause, death and victory screens
    logo.ts           Generated title logo
    progress.ts       Training flag and the saved game (level, difficulty, loadout) in localStorage
    storage.ts        Safe localStorage access (flags and text: training, save, music, sound, panel and log state)
    touch.ts          Touch controls: floating move and aim sticks, buttons, fullscreen and landscape lock
    stick.ts          Stick math (dead zone, strength, knob position)
    collapse.ts       Collapsible panel and log
    install.ts        Hint for Add to Home Screen
worker/
  index.ts            Cloudflare Worker: serves /signal/host and /signal/join, checks the origin, picks free room codes
  room.ts             Durable Object Room: one per code, relays signaling between host and guest (WebSocket hibernation)
  turn.ts             Gets short-lived TURN credentials from Cloudflare when a guest joins
  limiter.ts          Durable Object Limiter: at most 20 rooms or joins per address in 10 minutes
  env.d.ts            Types of the TURN secrets
wrangler.jsonc        Worker config: dist/ as static assets, the Room binding and its SQLite migration, keep_vars for VERSUS
worker-configuration.d.ts  Worker types (generated by npm run types:worker)
tests/                Vitest tests for the simulation, the levels and the sprite sheet
```

### How the parts connect

1. `World.update(dt, input)` advances the game in steps of at most 1/30 s.
2. The world pushes events (sounds, messages, damage numbers, tracers, effects) into a queue.
3. `GameScene` reads the input, calls `update`, drains the events, and moves the sprites to match the world state.
4. The `sim/` folder never imports Phaser or the DOM. Tests run the real rules in Node.

## Extending the game

[docs/extending.md](docs/extending.md) explains, step by step, how to add levels, maps, monsters, sprites, sound effects, music, weapons, items, keycards, decorations, floors, walls and difficulties, and lists the rules that the parser and the tests enforce.

In short:

- **Sprites** are drawn in code (`src/render/art/`, `src/characters/*.art.ts`) and baked into `src/assets/sprites.png` with `npm run sprites`. Commit the sheet after art changes. A test fails if it is out of date.
- **Levels** are `src/levels/levelN.ts` (settings), `levelN.map.ts` (ASCII map) and `levelN.music.ts` (music track), listed in play order in `LEVELS`.
- **Characters** are `src/characters/<name>.ts` (stats) and `<name>.art.ts` (sprites), registered in `MONSTERS` and `CHARACTER_ART`.
- **Sounds** are synthesized cases in `Sfx.play()` (`src/render/sfx.ts`), named in `SoundId`.

## Development aids

In dev mode (`npm run dev`) only, these URL parameters help with testing:

| Parameter | Effect |
| --- | --- |
| `?autostart` | Skip the title screen. Sound starts at your first click or key press, because browsers allow audio only after one |
| `?god` | Take no damage; health and armor items stay on the floor |
| `?arsenal` | Give all weapons at full ammo, and shots spend no ammo |
| `?overview` | Show the whole level from above: every room revealed, no darkness, the camera zoomed out to fit the map |
| `?pos=x,y` | Start the player on map cell (x, y) |
| `?level=n` | Start on level n (1 to 12), or 0 for the training |
| `?sight` | Show the enemy sight layer (view cones) |
| `?touch` | Turn on touch mode on a desktop browser, to test the phone layout and controls (works on the live site too) |
| `?noMonster` | Remove every monster at the start, to look around a level in peace |
| `?versus=host` / `?versus=join` | Start a local versus match between two tabs or an iframe, without WebRTC |

Example: `http://localhost:5173/?autostart&god&pos=50,26` starts in the hell vault.

Dev mode also sets `window.__doomed` to `{ world, scene }` for inspection in the browser console. The production build has none of these aids.

## Tests

`npm test` runs the tests in `tests/`:

- `level.test.ts`: for every level: one start, enough monsters, a secret and one exit. No floor touches the void. The exit faces a room. Every keycard is reachable without its own door, and the exit needs the keycards. All entities are reachable. Also map parsing of colored doors, keycards and shades.
- `grid.test.ts`: collision, sliding along walls, raycasts, door timing, door groups, path search.
- `devParams.test.ts`: the dev URL parameters, also bad values.
- `weapons.test.ts`: the grenade launcher (over crates, splash, self-damage), the flamer (cone, range, burning), the arc rifle (piercing), the rift cannon (cell cost, blast, no self-damage), the new pickups and slots 5 to 8.
- `enemies.test.ts`: the Gunner burst, the Stalker leap, the Warden shield, the Hollow floating and homing wisps, the Sergeant burst and flank, and the Gatekeeper phases (no backstab, summons that do not count, the fireball ring).
- `heights.test.ts`: the height map, ledges, stairs, shots and melee across heights, and monster paths over stairs.
- `storage.test.ts`: the stored sound and music choices, also when storage is blocked.
- `training.test.ts`: the localStorage flag (also when storage is blocked), the hurt start and a tip for every room and monster.
- `music.test.ts`: every track is whole bars with matching parts, each level has its own track, and the pattern parser.
- `puzzles.test.ts`: levers open their gates for good, gates refuse the player and monsters and point to their lever, link errors, enemies that face the doors, and the boss seal that breaks when the boss dies.
- `sprites.test.mjs`: the committed sprite sheet and favicons match the art code, and no frames overlap.
- `marineLayers.test.ts`: the versus Marine splits into a base layer and a gray team layer that cover each frame exactly once, and the green tint rebuilds the green Marine.
- `arena.test.ts`: the versus arena: teams and spawns, frags and respawns, the frag limit, armor, medical aid coming back, and a host snapshot copied to the guest.
- `signal.test.ts`: room codes (format and cleaning of typed codes), who may join a room, strict checks on every signaling message, the origin check and the signaling URL.
- `protocol.test.ts`: player names (length, markup, control characters), and the checks on client and host messages: size, types, value ranges and unknown events.
- `world.test.ts`: pickups, weapons, ammo fallback, combat, armor, hazards, barrels, doors and keys, secrets, death, exit, resting, view cones, crate cover, knife backstabs, the lost-sight behavior of each enemy kind, monsters and doors, difficulty scaling, room reveal, colored keycards, carry-over between levels and the Shade.

## Deploying to Cloudflare

The game and the signaling server deploy together as one Worker (free plan).

1. Run `npm run deploy` (`scripts/deploy.mjs`). It:
   - stops if there are uncommitted changes (`npm run deploy -- --allow-dirty` deploys them anyway, tagged `-dirty`) or if the branch is behind its upstream, and warns about unpushed commits;
   - opens the Cloudflare login in the browser if you are not logged in;
   - runs the linter and the tests, and stops if they fail;
   - warns if the TURN secrets are missing;
   - builds `dist/` and runs `wrangler deploy`, tagged with the short SHA of the last commit.

   The first deploy creates the Room Durable Object.
2. The game is live at https://doomed-game.xyz/ (a Workers Custom Domain, set in `routes` in `wrangler.jsonc`; Cloudflare makes its DNS record and certificate on deploy) and still at `https://doomed.<your-subdomain>.workers.dev`. The credits line in the side panel shows the deployed commit, the same as the deploy tag, with a link to it on GitHub. A build with uncommitted changes shows `<sha>-dirty` without a link, and `npm run dev` shows `dev`.

### Deploy on every push (Workers Builds)

Every push to `versus-multiplayer` deploys through Workers Builds. The build steps live in `package.json`, so the dashboard only names them:

| Setting (Worker `doomed`, Settings, Build) | Value |
| --- | --- |
| Git repository | `eduronqui/doomed` |
| Production branch | `versus-multiplayer` (`main` after the merge) |
| Build command | `npm run ci:build` (linter, tests, Vite build) |
| Deploy command | `npm run ci:deploy` (`wrangler deploy`, tagged with the short commit SHA) |
| Builds for non-production branches | Off |

The Node version comes from `.nvmrc`. A failing linter or test stops the build before the deploy.

### What is code and what is not

Everything about the Worker is in `wrangler.jsonc`: the name, the static assets, the Durable Objects and their migrations, the custom domain `doomed-game.xyz` (each deploy makes its DNS record and certificate if they are missing) and the `workers.dev` address. Only these live outside the repo:

1. The `doomed-game.xyz` zone on Cloudflare (nameservers at the registrar point to Cloudflare).
2. The Workers Builds connection and the settings in the table above.
3. The TURN secrets (see below). They stay on the Worker across deploys; `npm run deploy` warns when they are missing.
4. The [`VERSUS` and `MAX_PLAYERS` variables](#versus-on-or-off-versus-flag). They stay on the Worker across deploys (`keep_vars`). Without them, versus is off and a room holds 2 players.

To rebuild everything from scratch: add the zone, run `npm run deploy` once, set the TURN secrets, `VERSUS` and `MAX_PLAYERS`, and connect the repository with the settings above.

There is no `www.doomed-game.xyz`. A redirect from `www` needs a Cloudflare redirect rule, or the Worker in front of every static file, which counts each file as a Worker request against the free plan.

### Versus on or off (`VERSUS` flag)

The Worker variable `VERSUS` turns versus on or off at runtime, with no commit and no build. It lives on the Worker, not in the repo: `wrangler.jsonc` sets `"keep_vars": true`, so a deploy keeps the value.

**To change it:** Workers & Pages, Worker `doomed`, Settings, Variables and Secrets. Add or edit `VERSUS` with type Text and value `true` or `false`, then deploy. The change is live in a few seconds. A page that is already open keeps its menu until the next reload. A match that is already running goes on, because the players talk to each other directly after the start; only new matches are refused.

One value controls two layers:

- **Worker (the lock):** when versus is off, `/signal/host` and `/signal/join` answer 404 before any other check. Without signaling and TURN credentials, no client can start a match, so changing the page or the browser at runtime does not help.
- **Menu:** at start, the page asks `GET /api/flags` and shows the Versus entry only for `{ "versus": true }`. If the request fails or takes more than 3 seconds, the menu has no Versus entry. The menu is only for convenience; the Worker is the lock.

Only `true` (type JSON) or `true` (type Text) turns versus on. A missing variable, `false`, `TRUE` or a typo keeps it off, so a new setup starts with versus off.

**Player limit (`MAX_PLAYERS`):** a second Worker variable, set the same way (type Text, a whole number). It sets how many players a room accepts, host included. It can never go above `MAX_PLAYERS` in `src/sim/players.ts`, the most the code supports, so a value that is too high is capped. A missing or invalid value gives 2. The room refuses a guest over the limit as `full`, and `/api/flags` reports the limit as `maxPlayers`. With this, new code for more players can ship while the live limit stays at 2, and you raise it when you are ready.

**Local:** `npm run dev:worker` has no `VERSUS` either. Add `VERSUS=true` to `.dev.vars` (not committed) to see versus with `npm run dev`. The `?versus=host` and `?versus=join` dev test between two tabs does not use the Worker, so it works without the variable.

### TURN relay (for strict networks)

Without TURN, players behind strict networks (most mobile data, some offices) cannot connect. To turn it on:

1. In the Cloudflare dashboard, open Realtime, then TURN Server, and create a TURN key.
2. In your own terminal, store the key ID and its API token as Worker secrets. Never put them in code or in `wrangler.jsonc`:
   ```
   npx wrangler secret put TURN_KEY_ID
   npx wrangler secret put TURN_KEY_TOKEN
   ```
3. Run `npm run deploy` again.

When a guest joins a room, the Worker asks Cloudflare for separate credentials for the host and the guest. They expire after 30 minutes, enough for a match, so stolen credentials are worth little. They cannot be hidden from the browser: WebRTC needs them there. Without the secrets (for example in local dev), versus uses STUN only.

**Cost control.** TURN is free up to 1,000 GB per month and then costs $0.05 per GB. To stop TURN at once, run `npx wrangler secret delete TURN_KEY_TOKEN` or revoke the key in the dashboard. Check Realtime usage in the dashboard from time to time. Stay on the Workers Free plan: its limits block requests instead of billing them.

## Security notes

- `index.html` sets a Content Security Policy: scripts from the same origin only, no plugins, no form targets.
- On Cloudflare, `public/_headers` also sends the policy as an HTTP header, with `frame-ancestors 'none'`, HSTS, `nosniff`, `Referrer-Policy` and `Permissions-Policy`. `vercel.json` sends the same headers on Vercel.
- The interface writes dynamic text with `textContent`, never with `innerHTML`.
- The episode makes no network requests. Only versus connects to the signaling server (`/signal` on the same site) and to Cloudflare's STUN server. The Worker accepts only WebSocket requests from the same site (or localhost in dev), checks every message, limits size and count, and never logs the connection data. A guest's signals go only to the host, and the host must name the guest each signal is for; guest ids are never reused in a room. Rooms close after 5 minutes, when the host leaves, or when the host starts the match, so nobody can join a running match. A room holds at most `MAX_PLAYERS` players. One address can open or join at most 20 rooms in 10 minutes (the Limiter stores a hash of the address in memory only). TURN credentials go only to the players of a room, one set for each host and guest pair, live 30 minutes, and the TURN key stays in Worker secrets. In a match, the host limits the messages of each guest and drops a guest who floods.
- `localStorage` holds the training flag, the saved game, the music and sound choices, and the panel and log state.

## License

MIT. See [LICENSE](LICENSE).
