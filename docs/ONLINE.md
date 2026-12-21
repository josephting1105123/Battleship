# Online rooms: build spec (v1, 2026-12-21)

Two players, one room code, on the shared Card Games server on Render. The server is
authoritative: it holds both fleets and rules on every shot with the same `rules.js`
the client uses offline. A client never receives the enemy fleet until the game ends.

## Where things live

| Piece | Repo | Files |
|---|---|---|
| Engine copy tool | Battleship | `tools/sync-engine.mjs`, `test/sync.test.js` |
| WebSocket routing | Card Games | `server/ws.js`, `server/server.js` |
| Salvo hub | Card Games | `server/battleship/hub.js`, `server/battleship/rules.js` (synced copy) |
| Hub tests | Card Games | `test/salvo.test.js` |
| Client | Battleship | `src/net/config.js`, `src/net/client.js`, `src/game/online.js`, `src/ui/screens/online.js`, changes to `main.js`, `lobby.js`, `place.js`, `battle.js`, `result.js`, `styles/app.css` |

Live endpoint: `wss://cards.entropicsoftwarelabs.com/bs`. The public host refuses any
other Host header (`PUBLIC_HOSTS`), and its allowed origins already include
`https://josephting1105123.github.io`. Free-tier Render sleeps; a cold start takes up to
about a minute.

## Engine sync

`node tools/sync-engine.mjs <card-games-dir>` copies `src/engine/rules.js` to
`<card-games-dir>/server/battleship/rules.js` with one header line prepended:

```
// Synced from Battleship src/engine/rules.js by tools/sync-engine.mjs. Do not edit. sha256:<hex>
```

`<hex>` is the SHA-256 of the body, which is the original file's bytes exactly, LF line
endings. `--check` writes nothing and exits 1 with a message when the copy is missing,
hand-edited (its body doesn't match its stamp) or stale (its body differs from
Battleship's file). Card Games' `test/salvo.test.js` checks that the copy's body matches
its own stamp, so a hand edit fails CI there.

## Server

### Routing (`server/ws.js`, `server/server.js`)

`attachWebSocket` accepts `path` as a string or an array of strings. The 400 for an
unknown path stays. `server.js` attaches once with `['/lan', '/bs']`, keeping the same
`verifyUpgrade` (host pin, origin check, upgrade rate, connection caps) and per-IP
bookkeeping for both. Then `onConnection` routes on the request's pathname: `/bs` goes
to `salvoHub.attach(conn)` and everything else to `hub.attach(conn)`. `close()` also
closes the Salvo hub. `/api/info` adds `salvoRooms`. Card Games' own behaviour on
`/lan` must not change: every existing test passes untouched.

### Hub (`server/battleship/hub.js`, class `SalvoHub`)

Frames are JSON objects with a string `t`, as in Card Games. The constructor options
`maxRooms` (300), `maxRoomsPerIp` (3), `holdMs` (60 000, a dropped seat in battle),
`idleMs` (600 000, a dropped seat outside battle and an empty room), `pickFirst`
(`() => crypto.randomInt(2)`) and `log`. A sweep runs every 10 s, is unref'd, and is
stopped by `close()`.

Room: `{code, seats: [member|null, member|null], phase, fleets: [p|null, p|null],
match, first, rematch: [bool, bool], log: [], stats, creatorIp, endReason}`.
Member: `{conn, token (24 hex), connected, droppedAt, ip}`. Codes come from Card Games'
`src/net/roomcode.js` (`generateCode`, the same alphabet). Phases are `waiting` (one
seat), `placing`, `battle` and `over`.

Client to server:

| t | fields | effect |
|---|---|---|
| `create` | | New room, caller in seat 0, phase `waiting`. |
| `join` | `code` | Seat 1 of a `waiting` room; phase goes to `placing`. |
| `resume` | `code, token` | Takes back a held seat on this new connection. |
| `place` | `fleet` | Phase `placing` only; `validateFleet` must pass; a seat may re-place until the other has placed too. When both have placed, the match starts (`createMatch({fleets, first})`) and the phase goes to `battle`. |
| `fire` | `x, y` | Phase `battle`; uses `shoot()` with the caller's seat. |
| `rematch` | | Phase `over`; when both seats have asked, fleets clear, `first` flips, and the phase goes to `placing`. |
| `leave` | | Leaves the room for good (see the edge cases). |

Server to client:

- `welcome {v: 1}` on connect.
- `state` after every change, to each connected seat, from that seat's point of view:

```
{t:'state', v:1, code, token, seat, phase,
 opponent: {present: bool, connected: bool} ,
 placed: [seat0: bool, seat1: bool],  // absolute, like every seat-indexed field
 fleet: myPlacements|null,            // what I placed, so a resumed client can redraw
 view: seatView(match, seat)|null,    // null before battle
 log: [{seat, x, y, result, shipId}], // shipId only when result is 'sunk'
 stats: [{shots, hits}, {shots, hits}],
 shot: {by, x, y, result, shipId}|null, // the shot that caused this frame, else null
 rematch: [bool, bool], winner: seat|null, endReason: 'sunk'|'left'|'timeout'|null,
 holdUntil: epoch ms|null}             // set while the opponent's dropped seat is held in battle
```

  `token` goes only to its own seat. Seats in `log`, `stats`, `rematch`, `placed` and
  `shot.by` are absolute: the client maps them to its own point of view.
- `error {message, code?}`. Codes: `server_full`, `rate_limited`, `no_room`,
  `room_full`, `resume_failed`, `bad_fleet`, `not_your_turn`, `bad_shot`,
  `wrong_phase`.

### Edge cases (server)

1. Unknown `t`, a non-object message, or bad JSON gets `error`. It never throws out of
   `attach`; a throw inside the handler becomes `error` with the message.
2. `join` on an unknown code counts a lookup miss, as does `resume` with a bad code or
   token. The fifth miss on one connection sends `rate_limited` and closes it with 1008.
3. `join` on a room with both seats taken (including a dropped seat that is still held)
   gets `room_full`. A join on your own room is a no-op that resends `state`.
4. `create` or `join` while already in a room first leaves the old room, as an explicit
   leave would.
5. `create` checks the per-address cap first. Before counting, it frees that
   address's own dropped seats in rooms outside `battle` that have no connected member
   (abandoned tabs must not lock a household out); a seat held by another address is
   never touched. It then counts the rooms created from that address in which any
   seat is still held; `maxRoomsPerIp` of those gets `rate_limited`. Addresses with
   `ipTrusted === false` are exempt. A member's `ip` is the address it joined from; a
   `resume` from another address does not change it or the room's `creatorIp`.
   Then, at `maxRooms`, it evicts rooms with no connected member, oldest drop first and
   rooms outside `battle` before held battles, only until the count is under the cap;
   if still full, `server_full`. Both checks run before the player leaves a current
   room, so a refused `create` costs nothing.
6. `place` gets `bad_fleet` with the validator's reason when the fleet is invalid,
   `wrong_phase` outside `placing`. A malformed `fleet` (not an array, extra keys,
   strings for numbers) is invalid, never a throw.
7. `fire` out of turn gets `not_your_turn`. A repeat cell, a non-integer or an
   out-of-grid cell gets `bad_shot`. Outside `battle` it gets `wrong_phase`.
8. Drop (socket closes without `leave`): the seat is held. Phase `battle`: the
   opponent's `state` shows `opponent.connected: false` and `holdUntil`. When the hold
   runs out, the opponent wins with `endReason: 'timeout'`. A seat that dropped during
   `placing` starts its battle hold when the battle starts, not when it dropped. The
   sweep runs every 10 s, so a hold can last up to 10 s past `holdUntil`. Other phases: the seat is
   held for `idleMs`, then freed. Freeing seat 0 in `waiting` deletes the room; freeing a
   seat in `placing` returns the room to `waiting` with both fleets cleared, keeping the
   code. In `over`, it clears that seat's rematch request.
9. `resume` with the right token reattaches, clears `droppedAt`, closes any older
   socket still on that seat (close code 4000), and sends `state` to both seats.
10. `leave` in `battle`: the opponent wins with `endReason: 'left'`, and the leaver's
    seat is emptied. In `waiting` the room is deleted. In `placing`, the room goes
    back to `waiting` with fleets cleared. In `over` the seat is emptied. Rematch is
    impossible once a seat is empty, and the remaining player's `state` shows
    `opponent.present: false`. A room with no member left is deleted at once.
11. The winning shot sets `phase: 'over'`, `winner`, and `endReason: 'sunk'`. From then
    on, `view.enemy.ships` shows the full enemy fleet (this is how `seatView` works).
12. A message from a connection that isn't in a room, other than `create`, `join` or
    `resume`, gets `wrong_phase`.
13. The sweep deletes rooms whose connected members are all gone for `idleMs`, and
    forfeits battle seats past `holdMs`. Timers never fire into a deleted room.

## Client

### Connection (`src/net/config.js`, `src/net/client.js`)

- `socketUrl(location)`: on a local page (`localhost`, `127.0.0.1`), `?server=ws…`
  wins and is kept in sessionStorage, as in Card Games. Any other `http:` page uses
  `ws://<hostname>:8787/bs`. Otherwise it is `wss://cards.entropicsoftwarelabs.com/bs`.
  `healthUrlFor(socketUrl)` swaps in https or http and the `/healthz` path.
- `SalvoClient`: `connect(url, timeoutMs = 10000)` resolves on open and rejects on
  error or timeout. Then `send(obj)`, `on('message' | 'close', fn)` and `close()`.
  It never reconnects by itself.
- Before the first connect, the client fetches `healthUrlFor(url)` (no-store, 60 s
  timeout) so a sleeping host starts. If that takes more than 2 s, the screen says
  "Waking the server. This can take up to a minute." A failed fetch still tries the
  socket.

### Session (`src/game/online.js`, `createOnlineSession`)

The screens already call methods on a session object: `phase`, `mode`, `rng`,
`view(seat)`, `setFleet`, `fire`, `hitShipOnOwnBoard`, `rematch`. The online session
offers the same surface from the local seat's point of view: local seat 0 is me and
local seat 1 is the opponent, whatever the server's seats are. Screens always pass seat
0 in online mode.

- `mode: 'online'`. `phase` is the server phase mapped to the screens' names:
  `waiting` stays `waiting`, `placing` becomes `place0`, and `battle` and `over` stay
  as they are.
- `view(0)` returns `{seat: 0, turn, winner, own, enemy, phase, log, stats, mode}`
  built from the last `state`, with seats mapped. Before battle, `own.ships` comes
  from `fleet` and `own.shots` and `enemy.shots` are empty. `turn` and `winner` are
  mapped.
- `setFleet(0, fleet)` validates locally, sends `place`, and returns `{ok: true,
  pending: true}`.
- `fire(0, x, y)` checks locally (my turn, cell untried), sends `fire`, and returns
  `{pending: true}`. The answer arrives as a `state` with `shot.by === me`.
- `on('state', fn)` fires after each `state` with the previous and next phase and the
  mapped `shot`. `on('error', fn)` and `on('connection', fn)` (`'live' | 'lost' |
  'gone'`) also exist.
- Socket drop: the session reconnects with `resume` after 1, 2, 4, 8 and 15 s, then
  every 30 s, for as long as the server could still hold the seat (`idleMs`, 10 min,
  from the drop). It fires `connection: 'lost'` at once and `'gone'` when that time is
  up or the server says `resume_failed`. Giving up sooner than the server would lose
  a seat the server still holds (the battle hold alone is 60-70 s). A
  `visibilitychange` back to visible tries again at once.
- `rematch()` sends `rematch` and returns whether it was sent. Screens move when the
  phase changes back to `place0`. `leave()` sends `leave` and closes the socket.
- `rng` is `makeRng(Date.now())` for the "Random" placement button.

### Screens

- **Lobby:** "Online room" is enabled and goes to `nav.online()`.
- **Online room screen (new):** two choices, "Create room" and "Join room". Join
  shows a five-character input that upper-cases, strips spaces and dashes, only accepts
  the room-code alphabet, and enables Join at exactly five characters. While
  connecting, the screen says "Connecting" (and the wake-up line after 2 s). A created
  room shows its code large in the stencil face, a "Share" button (`navigator.share`
  with the text `Join my Salvo game: <code> https://josephting1105123.github.io/Battleship/#<code>`,
  falling back to copying the code, with "Copied" for 2 s), and "Waiting for an
  opponent". Opening the site with `#<valid code>` goes straight to joining that
  room and clears the hash. A Leave control goes back to the lobby and sends `leave`.
  Errors appear as one plain line: "No room with that code", "That room is full",
  "Can't reach the server. Check your connection and try again." When the phase
  becomes `place0`, it goes to `nav.place(0)`.
- **Placement:** the screen is unchanged up to Ready. In online mode, Ready sends the
  fleet and then shows "Waiting for your opponent to place their fleet". Ready and
  Random are disabled after that, and dragging is locked. When the phase becomes
  `battle`, it goes to `nav.battle(0)`. Leave confirms first, as Player 2 does in
  pass-and-play.
- **Battle:** `cpu`-style labels, with "Opponent" in place of "Computer" and "Enemy".
  Fire sends the shot and waits. The own-shot rendering runs when `state.shot.by` is
  me. The enemy turn is the existing `enemyTurn` rendering, driven by
  `state.shot.by === opponent` in place of `cpuMove()`. Turn changes come from the
  state's `turn`: the opponent can be slow, so "ENEMY FIRING" stays up until their
  shot arrives. A shot that comes in during a running animation queues and plays
  after it. While `opponent.connected` is false, the status reads "Opponent
  disconnected · <seconds left>s" and the countdown updates each second. While my
  own connection is lost, the status reads "Reconnecting…" and Fire is disabled.
  `'gone'` shows "Connection lost" with a "Back to menu" button. When the phase
  becomes `over`, it goes to `nav.result()` after the usual delay.
- **Result:** Victory or Defeat. `endReason: 'left'` adds "Your opponent left" and
  `'timeout'` adds "Your opponent disconnected". Rematch sends `rematch` and then reads
  "Waiting for opponent". If the opponent asked first, the line reads "Opponent wants a
  rematch". Rematch is disabled with "Opponent left" when the opponent isn't present.
  When the phase becomes `place0`, it goes to `nav.place(0)`.
- **Back guard:** an online session counts as active. Leaving by Back or Leave
  calls `session.leave()`. In online mode, `atRisk` is true in `place0`, `battle`
  and `waiting`.

### Edge cases (client)

1. Two quick taps on Fire send one `fire`: the battle screen's `busy` flag covers the
   whole wait.
2. A `state` that comes in after the screen has been destroyed is ignored. Every
   screen unsubscribes in `destroy()`.
3. A `state` showing a shot the client has already drawn (for example a resend after
   resume) is drawn again without animation: screens redraw from `view`, and only
   `shot` drives animation, once, keyed on the log length.
4. On resume mid-battle, the screen redraws from `view`, `log` and `turn`, and plays
   no animations.
5. An `error` for my own action (`not_your_turn`, `bad_shot`) puts back the input
   state, shows "Tap a cell to aim", and keeps `busy` false.
6. The server is unreachable: the room screen shows the error line with a "Try again"
   button. Nothing throws to the console.
7. On a reload or new tab, the hold forfeits after 60 s in battle. v1 does not
   resume across reloads.

## Not in v1

Names, chat, spectators, turn timers, resuming across reloads, and "hit and go again".
