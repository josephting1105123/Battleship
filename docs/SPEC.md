# Battleship: design spec (draft 1, 2026-12-20)

## Decisions so far

| Topic | Decision |
|---|---|
| Orientation | Both, designed portrait first |
| Repo | New repo for the client; online rooms run on the Card Games server |
| Ship art | User generates raster images from the prompts below; code does the HUD, ocean and effects |
| v1 modes | Online rooms (room code), vs computer, pass-and-play |
| Not in v1 | Salvo variant |

## Architecture

**Battleship repo** (new, same habits as Card Games: no build step, zero dependencies, installable PWA, `node --test`, Node 22+).

`src/engine/rules.js` has no imports, so the sync script can copy it alone. A shot result names the
ship only when it sinks; a plain hit says "hit" and nothing more.

```
index.html  manifest.webmanifest  sw.js
src/engine/   rules.js (board, placement, shots, win check; pure, seeded RNG)
src/ai/       bot.js (three levels, see below)
src/net/      client.js protocol.js
src/ui/       lobby.js place.js battle.js hud.js ocean.js (WebGL)
styles/       app.css place.css battle.css
assets/ships/ carrier.webp battleship.webp cruiser.webp submarine.webp destroyer.webp
test/
```

Hosted on GitHub Pages at `josephting1105123.github.io/Battleship`. That origin is already in the
Card Games server's `ALLOWED_ORIGINS`, because the check compares scheme and host, not the path.

**Card Games server** gets a separate module, not a fifth adapter in `rooms.js`:

- `rooms.js` is built around chips, stakes, pots and one seat acting at a time. Battleship has no
  chips and opens with both players placing ships at once, so forcing it into that machinery means
  changing code all four card games depend on.
- New `server/battleship/hub.js` with its own room map, mounted by `server.js` on WebSocket path
  `/bs`. It reuses `ws.js`, the origin check and the per-IP upgrade limits that already exist.
- The server is authoritative. It holds both fleets, rules on every shot, and only ever sends a
  player their own fleet plus the shot results on the enemy grid. The client never receives
  enemy ship positions until the game ends.

**Engine drift.** The rules engine has to exist in both repos (the client needs it offline for vs
computer and pass-and-play; the server needs it to rule on shots). The Battleship repo owns it.
`tools/sync-engine.mjs` copies `src/engine/rules.js` into Card Games' `server/battleship/`, and a
Card Games test compares a hash stamped in the copy's header so a stale copy fails CI.

## Rules (classic)

- 10x10 grid, columns A-J, rows 1-10.
- Fleet: carrier 5, battleship 4, cruiser 3, submarine 3, destroyer 2.
- Ships are horizontal or vertical, inside the grid, may not overlap. Touching is allowed.
- Players alternate one shot per turn whatever the result. Repeat shots on a known cell are rejected.
- "Sunk" is announced with the ship's name. A player wins when all 17 enemy cells are hit.

## Screens and layouts

Aiming cell size on a 390px-wide phone is about 35px in portrait and about 30px in landscape with
the browser bar showing. Both are under the 44px touch target, so aiming is **tap a cell to lock the
crosshair, then press Fire**. Never fire on the first tap. With a mouse, a second click on the aimed
cell also fires.

| Screen | Portrait | Landscape |
|---|---|---|
| Lobby | Stacked: mode buttons, room code entry, profile | Two columns: modes left, room/join right |
| Placement | Grid full width; ship tray below; Rotate / Random / Ready under the tray | Grid left, tray and buttons right |
| Battle | Enemy grid full width on top; own fleet as a mini-map below with ships-left status | Phone: both grids side by side at equal size. Desktop: ships-left list left, enemy grid large in the middle, own fleet as a mini-map on the right. Clicking a square opens a popup beside it (square name, state, turn, neighbouring hits, Fire; Fire is grey on fired squares). The shot log with the status line is under the fleet map |
| Result | Full-screen overlay, both fleets revealed | Same |

Placement: drag a ship from the tray onto the grid, tap a placed ship to rotate it (pivots on its
first cell, refuses if it would leave the grid or overlap), "Random" fills the fleet legally.

Layout switches on `(orientation: landscape)` and a height check, not on user-agent sniffing. The
desktop layout applies to landscape windows of at least 1000x520.
The manifest sets no `orientation`, so the installed app rotates freely.

## Look: realistic, slight high tech

- **Base layer, realistic.** Animated ocean in WebGL (a Gerstner-wave or normal-mapped shader, dark
  navy with soft specular), top-down ship renders on your own grid, real-feeling hit fire and smoke.
- **Overlay, high tech, kept light.** Thin cyan grid lines with a faint glow, a slow radar sweep on
  the enemy grid, monospace coordinate labels, a corner-bracket HUD frame, amber for alerts.
- Enemy grid shows no ships, only sonar-style pings: miss is a small white ripple, hit is a red
  pulse with a burn mark, sunk draws the ship's outline in red.
- Sound: optional, off by default (sonar ping, splash, explosion). Haptics on hit via `navigator.vibrate`.
- Respect `prefers-reduced-motion`: radar sweep and wave motion freeze, effects become fades.
- Fallback: if WebGL is unavailable, a static ocean image with a CSS shimmer.

## Vs computer

| Level | Behaviour |
|---|---|
| Recruit | Random untried cells |
| Officer | Hunt on a parity grid spaced by the shortest ship still afloat ((x + y) % m == 0), then target the neighbours of a hit until the ship sinks |
| Admiral | Probability map: counts every legal placement of each remaining ship over unknown cells and fires at the highest count |

Bot ships are placed by the same random placer. Tests run each level for 1,000 seeded games and
check that Admiral averages fewer shots than Officer, which averages fewer than Recruit.

## Pass-and-play

After each shot, a full-screen cover ("Pass to Player 2", tap to continue) hides both boards, so
neither player sees the other's fleet. Placement uses the same cover between players.

## Online protocol (draft)

Client to server: `create`, `join {code}`, `place {ships}`, `fire {x,y}`, `rematch`, `leave`.
Server to client: `room {code, you, opponent}`, `placed` (opponent ready, no positions),
`turn {yours}`, `shot {by, x, y, result: miss|hit|sunk, ship?}`, `over {winner, fleets}`, `error {msg}`.

The server validates placement (fleet exactly as above, legal, no overlap), rejects a shot out of
turn or on a tried cell, and holds a seat for 60 seconds after a disconnect before forfeiting it.

## Ship art: prompts for you to run

Use the same tool and settings for all five so the lighting matches. Each image:

- Strictly **top-down orthographic** view, no perspective, bow pointing **right**.
- **Plain flat background** in one colour (pure black or pure green), so it can be cut out. A
  transparent PNG is better if your tool offers one.
- The hull fills the frame edge to edge, lengthwise. Aspect ratio matches the ship's length in cells.
- Light from the top-left, soft, matching across all five.

Prompt template (fill in the bracket):

> Top-down orthographic photograph of a modern grey naval [SHIP], viewed from directly above,
> bow pointing right, hull filling the frame from edge to edge, realistic deck detail, soft light
> from the top-left, subtle wake, isolated on a plain solid black background, no water, no text,
> no frame, high detail.

| Ship | [SHIP] | Aspect | Suggested size |
|---|---|---|---|
| Carrier | aircraft carrier with a flat flight deck and island superstructure | 5:1 | 2000x400 |
| Battleship | battleship with gun turrets fore and aft | 4:1 | 1600x400 |
| Cruiser | guided-missile cruiser | 3:1 | 1200x400 |
| Submarine | surfaced attack submarine with a conning tower | 3:1 | 1200x400 |
| Destroyer | destroyer | 2:1 | 800x400 |

If your tool can't do wide ratios, generate the closest wide option and I'll crop it. Also useful
but optional: one app icon (a stylised radar scope with a ship silhouette, 1024x1024).

## Open before building

1. Repo name and folder. Proposal: `Battleship`, in `C:\Users\josep\AndroidStudioProjects\Battleship`,
   GitHub `josephting1105123/Battleship`.
2. Attribution: Battleship is not on the contributor list, so no attribution anywhere until you add it.
3. Name on screen: "Battleship" is a trademark (Hasbro). For a public release a different title is
   safer, for example "Fleet Command" or "Broadside". The repo name can stay.

## Build order

1. Engine + tests (rules, placement validator, random placer, seeded RNG).
2. Bots + the 1,000-game test.
3. Placement and battle screens, portrait then landscape, with placeholder ship shapes.
4. Pass-and-play and vs computer wired end to end.
5. Server hub in Card Games (`server/battleship/`, `/bs` path) + engine sync check + client net code.
6. Visual pass: ocean shader, HUD, effects, your ship art.
7. PWA (manifest, service worker, icons), Pages workflow, release.
