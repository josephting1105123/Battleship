import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/engine/rng.js';
import {
  SIZE, Shot, randomFleet, createMatch, shoot as engineShoot, seatView, shipCells,
} from '../src/engine/rules.js';
import { SOCKET_URL, socketUrl, healthUrlFor } from '../src/net/config.js';
import { SalvoClient, wake } from '../src/net/client.js';
import { createOnlineSession } from '../src/game/online.js';

// ---------- fakes: no network, no real timers ----------

const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeTimers() {
  let now = 0;
  let nextId = 0;
  const queue = new Map();
  return {
    setTimeout(fn, ms) {
      nextId += 1;
      queue.set(nextId, { at: now + ms, fn });
      return nextId;
    },
    clearTimeout(id) { queue.delete(id); },
    pending: () => queue.size,
    now: () => now,
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, e] of queue) if (e.at <= end && (!next || e.at < next[1].at)) next = [id, e];
        if (!next) break;
        queue.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

function makeNet() {
  const sockets = [];
  const net = { sockets, autoOpen: true, refuse: false };
  net.WebSocketImpl = class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        if (net.refuse) {
          this.readyState = 3;
          this.onerror?.({});
          this.onclose?.({});
        } else if (net.autoOpen) {
          this.open();
        }
      });
    }

    open() { this.readyState = 1; this.onopen?.({}); }

    send(data) {
      if (this.readyState !== 1) throw new Error('socket is not open');
      this.sent.push(JSON.parse(data));
    }

    close() { this.readyState = 3; this.closed = true; }

    receive(obj) { this.onmessage?.({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }

    drop() { this.readyState = 3; this.onclose?.({}); }
  };
  return net;
}

function setup() {
  const net = makeNet();
  const timers = makeTimers();
  const fetchCalls = [];
  const fetchImpl = async (url, init) => { fetchCalls.push({ url, init }); return { ok: true }; };
  // The session's wall clock follows the fake timers; `clock.skew` moves it on without firing
  // any timer, like a phone whose timers were throttled in the background.
  const clock = { skew: 0 };
  const session = createOnlineSession({
    url: 'wss://salvo.test/bs', WebSocketImpl: net.WebSocketImpl, fetchImpl, now: () => 42 + timers.now() + clock.skew, timers,
  });
  const events = { state: [], error: [], connection: [] };
  for (const name of Object.keys(events)) session.on(name, (p) => events[name].push(p));
  return { net, timers, session, events, fetchCalls, clock };
}

/** Starts the session and answers its first request with `frame`. */
async function begin(ctx, frame, opts = { join: 'ABCDE' }) {
  const p = ctx.session.start(opts);
  await flush();
  const sock = ctx.net.sockets[ctx.net.sockets.length - 1];
  sock.receive(frame);
  await p;
  return sock;
}

/** A tiny authoritative room built on the real engine, producing state frames per seat. */
function makeRoom({ first = 0 } = {}) {
  const fleets = [randomFleet(makeRng(11)), randomFleet(makeRng(22))];
  const room = {
    fleets,
    phase: 'placing',
    match: null,
    log: [],
    stats: [{ shots: 0, hits: 0 }, { shots: 0, hits: 0 }],
    lastShot: null,
    placed: [true, true],
    rematch: [false, false],
    endReason: null,
    startBattle() {
      room.match = createMatch({ fleets, first });
      room.phase = 'battle';
    },
    shoot(seat, x, y) {
      const r = engineShoot(room.match, seat, x, y);
      assert.equal(r.error, null);
      room.match = r.match;
      const entry = { seat, x, y, result: r.result };
      if (r.result === 'sunk') entry.shipId = r.shipId;
      room.log.push(entry);
      room.stats[seat].shots += 1;
      if (r.result !== 'miss') room.stats[seat].hits += 1;
      room.lastShot = { by: seat, ...entry };
      if (r.match.winner !== null) {
        room.phase = 'over';
        room.endReason = 'sunk';
      }
    },
    frame(seat, extra = {}) {
      return {
        t: 'state', v: 1, code: 'ABCDE', token: `tok${seat}`, seat, phase: room.phase,
        opponent: { present: true, connected: true },
        placed: room.placed,
        fleet: room.placed[seat] ? fleets[seat] : null,
        view: room.match ? seatView(room.match, seat) : null,
        log: room.log, stats: room.stats, shot: null, rematch: room.rematch,
        winner: room.match ? room.match.winner : null,
        endReason: room.endReason, holdUntil: null,
        ...extra,
      };
    },
  };
  return room;
}

const allCells = () => {
  const out = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) out.push({ x, y });
  return out;
};
const cellsOf = (fleet) => fleet.flatMap((p) => shipCells(p));

/** Plays a battle room (seat 0 first) until seat 0 has sunk every ship; the room ends 'over'. */
function finishGame(room) {
  const mine = cellsOf(room.fleets[1]);
  const theirs = cellsOf(room.fleets[0]);
  const misses = allCells().filter((c) => !theirs.some((o) => o.x === c.x && o.y === c.y));
  for (let i = 0; i < mine.length; i++) {
    room.shoot(0, mine[i].x, mine[i].y);
    if (i < mine.length - 1) room.shoot(1, misses[i].x, misses[i].y);
  }
}

// ---------- config ----------

function withStorage(fn) {
  const store = new Map();
  const fake = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: fake, configurable: true, writable: true });
  try {
    fn(store);
  } finally {
    if (before) Object.defineProperty(globalThis, 'sessionStorage', before);
    else delete globalThis.sessionStorage;
  }
}

test('config: the ?server= override works on local pages and is remembered', () => {
  withStorage((store) => {
    const local = { hostname: 'localhost', protocol: 'http:', search: '?server=ws://dev.test:9/x' };
    assert.equal(socketUrl(local), 'ws://dev.test:9/x');
    assert.equal(store.get('salvo.server'), 'ws://dev.test:9/x');
    assert.equal(socketUrl({ hostname: '127.0.0.1', protocol: 'http:', search: '' }), 'ws://dev.test:9/x');
    assert.equal(socketUrl({ hostname: '[::1]', protocol: 'http:', search: '?server=wss://y.test/bs' }), 'wss://y.test/bs');
    assert.equal(socketUrl({ hostname: 'app.localhost', protocol: 'http:', search: '?server=http://nope' }), 'wss://y.test/bs', 'non-ws values are ignored');
  });
});

test('config: other pages ignore and clear the override', () => {
  withStorage((store) => {
    store.set('salvo.server', 'ws://evil.test/bs');
    const lan = { hostname: '192.168.1.5', protocol: 'http:', search: '?server=ws://evil.test/bs' };
    assert.equal(socketUrl(lan), 'ws://192.168.1.5:8787/bs');
    assert.equal(store.has('salvo.server'), false);
    store.set('salvo.server', 'ws://evil.test/bs');
    const pages = { hostname: 'josephting1105123.github.io', protocol: 'https:', search: '?server=ws://evil.test/bs' };
    assert.equal(socketUrl(pages), SOCKET_URL);
    assert.equal(store.has('salvo.server'), false);
  });
});

test('config: defaults, an http local page, and blocked storage', () => {
  assert.equal(SOCKET_URL, 'wss://cards.entropicsoftwarelabs.com/bs');
  withStorage(() => {
    assert.equal(socketUrl({ hostname: 'localhost', protocol: 'http:', search: '' }), 'ws://localhost:8787/bs');
    assert.equal(socketUrl({ hostname: 'x.test', protocol: 'https:', search: '' }), SOCKET_URL);
    assert.equal(socketUrl(undefined), SOCKET_URL);
  });
  const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: throwing, configurable: true, writable: true });
  try {
    assert.equal(socketUrl({ hostname: 'localhost', protocol: 'http:', search: '?server=ws://a.test/bs' }), 'ws://a.test/bs');
    assert.equal(socketUrl({ hostname: 'localhost', protocol: 'http:', search: '' }), 'ws://localhost:8787/bs');
    assert.equal(socketUrl({ hostname: 'x.test', protocol: 'https:', search: '' }), SOCKET_URL);
  } finally {
    if (before) Object.defineProperty(globalThis, 'sessionStorage', before);
    else delete globalThis.sessionStorage;
  }
});

test('config: healthUrlFor swaps the scheme and path', () => {
  assert.equal(healthUrlFor('wss://cards.entropicsoftwarelabs.com/bs'), 'https://cards.entropicsoftwarelabs.com/healthz');
  assert.equal(healthUrlFor('ws://192.168.1.5:8787/bs?x=1#h'), 'http://192.168.1.5:8787/healthz');
});

// ---------- client ----------

test('client: connect times out, closes the socket and rejects', async () => {
  const net = makeNet();
  net.autoOpen = false;
  const timers = makeTimers();
  const client = new SalvoClient({ WebSocketImpl: net.WebSocketImpl, timers });
  const rejected = assert.rejects(client.connect('ws://x.test', 5000), /timed out/);
  await timers.tick(5000);
  await rejected;
  assert.equal(net.sockets[0].closed, true);
  assert.equal(client.send({ t: 'x' }), false);
});

test('client: a close before open rejects, and send is a no-op until open', async () => {
  const net = makeNet();
  net.autoOpen = false;
  const client = new SalvoClient({ WebSocketImpl: net.WebSocketImpl, timers: makeTimers() });
  const rejected = assert.rejects(client.connect('ws://x.test'));
  assert.equal(client.send({ t: 'x' }), false);
  net.sockets[0].drop();
  await rejected;
});

test('client: parses JSON, ignores other frames, reports drops, unsubscribes', async () => {
  const net = makeNet();
  const client = new SalvoClient({ WebSocketImpl: net.WebSocketImpl, timers: makeTimers() });
  const got = [];
  let closes = 0;
  const off = client.on('message', (m) => got.push(m));
  client.on('close', () => { closes += 1; });
  await client.connect('ws://x.test');
  const sock = net.sockets[0];
  sock.receive('not json');
  sock.receive('null');
  sock.receive('[1,2]');
  sock.receive('7');
  sock.receive({ t: 'welcome', v: 1 });
  assert.deepEqual(got, [{ t: 'welcome', v: 1 }]);
  assert.equal(client.send({ t: 'create' }), true);
  assert.deepEqual(sock.sent, [{ t: 'create' }]);
  off();
  sock.receive({ t: 'again' });
  assert.equal(got.length, 1);
  sock.drop();
  assert.equal(closes, 1);
  assert.equal(client.send({ t: 'x' }), false);
});

test('client: close() is silent and a missing WebSocket rejects', async () => {
  const net = makeNet();
  const client = new SalvoClient({ WebSocketImpl: net.WebSocketImpl, timers: makeTimers() });
  let closes = 0;
  client.on('close', () => { closes += 1; });
  await client.connect('ws://x.test');
  client.close();
  assert.equal(net.sockets[0].closed, true);
  assert.equal(closes, 0);
  await assert.rejects(new SalvoClient({ WebSocketImpl: null, timers: makeTimers() }).connect('ws://x.test'));
});

test('wake: fetches the health URL with no-store and calls onSlow once when slow', async () => {
  const timers = makeTimers();
  let release;
  const calls = [];
  const fetchImpl = (url, init) => { calls.push({ url, init }); return new Promise((resolve) => { release = resolve; }); };
  let slow = 0;
  const p = wake('wss://salvo.test/bs', { fetchImpl, timers, onSlow: () => { slow += 1; } });
  assert.equal(calls[0].url, 'https://salvo.test/healthz');
  assert.equal(calls[0].init.cache, 'no-store');
  await timers.tick(1999);
  assert.equal(slow, 0);
  await timers.tick(1);
  await timers.tick(10000);
  assert.equal(slow, 1);
  release({ ok: true });
  assert.equal(await p, true);
  assert.equal(timers.pending(), 0);
});

test('wake: never throws; a hung fetch is aborted at the timeout', async () => {
  assert.equal(await wake('wss://salvo.test/bs', { fetchImpl: async () => { throw new Error('offline'); } }), false);
  assert.equal(await wake('not a url', { fetchImpl: async () => ({ ok: true }) }), false);
  const timers = makeTimers();
  const hung = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const p = wake('wss://salvo.test/bs', { fetchImpl: hung, timers, timeoutMs: 60000 });
  await timers.tick(60000);
  assert.equal(await p, false);
});

// ---------- session: connecting ----------

test('start(create) wakes the host first, sends create, and resolves on the first state', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const p = ctx.session.start({ create: true });
  await flush();
  assert.equal(ctx.fetchCalls[0].url, 'https://salvo.test/healthz');
  assert.deepEqual(ctx.net.sockets[0].sent, [{ t: 'create' }]);
  ctx.net.sockets[0].receive({ t: 'welcome', v: 1 });
  ctx.net.sockets[0].receive(room.frame(0, { opponent: { present: false, connected: false } }));
  await p;
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.session.code, 'ABCDE');
  assert.equal(ctx.session.phase, 'waiting');
  assert.deepEqual(ctx.session.opponent, { present: false, connected: false });
  assert.equal(ctx.events.state.length, 1);
  assert.deepEqual({ prev: ctx.events.state[0].prev, next: ctx.events.state[0].next }, { prev: null, next: 'waiting' });
});

test('start(join) sends the code; error frames reject start with the server code', async () => {
  for (const code of ['no_room', 'room_full', 'rate_limited', 'server_full']) {
    const ctx = setup();
    const p = ctx.session.start({ join: 'ABCDE' });
    await flush();
    assert.deepEqual(ctx.net.sockets[0].sent, [{ t: 'join', code: 'ABCDE' }]);
    ctx.net.sockets[0].receive({ t: 'error', code, message: 'nope' });
    await assert.rejects(p, (e) => e instanceof Error && e.code === code && e.message === 'nope');
    assert.equal(ctx.net.sockets[0].closed, true);
    assert.equal(ctx.events.error.length, 0, 'start errors are not also emitted as events');
  }
});

test('start: an unreachable server rejects with code unreachable', async () => {
  const ctx = setup();
  ctx.net.refuse = true;
  await assert.rejects(ctx.session.start({ create: true }), { code: 'unreachable' });
  assert.equal(ctx.timers.pending(), 0);
});

test('start: a socket that closes before any state is unreachable too', async () => {
  const ctx = setup();
  const p = ctx.session.start({ create: true });
  await flush();
  ctx.net.sockets[0].drop();
  await assert.rejects(p, { code: 'unreachable' });
});

test('start twice rejects busy; bad arguments reject bad_request; a failed start can be retried', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const first = ctx.session.start({ create: true });
  await assert.rejects(ctx.session.start({ create: true }), { code: 'busy' });
  await flush();
  ctx.net.sockets[0].receive(room.frame(0));
  await first;
  await assert.rejects(ctx.session.start({ join: 'ABCDE' }), { code: 'busy' });

  const other = setup();
  await assert.rejects(other.session.start({}), { code: 'bad_request' });
  await assert.rejects(other.session.start({ create: true, join: 'ABCDE' }), { code: 'bad_request' });
  other.net.refuse = true;
  await assert.rejects(other.session.start({ create: true }), { code: 'unreachable' });
  other.net.refuse = false;
  const again = other.session.start({ create: true });
  await flush();
  other.net.sockets.at(-1).receive(room.frame(0));
  await again;
  assert.equal(other.session.connection, 'live');
});

test('leave() during start rejects it and sends leave', async () => {
  const ctx = setup();
  const p = ctx.session.start({ join: 'ABCDE' });
  await flush();
  ctx.session.leave();
  await assert.rejects(p, { code: 'left' });
  assert.deepEqual(ctx.net.sockets[0].sent.at(-1), { t: 'leave' });
  assert.equal(ctx.net.sockets[0].closed, true);
});

test('start: an open socket that never answers is unreachable after 10 s', async () => {
  const ctx = setup();
  const p = ctx.session.start({ create: true });
  p.catch(() => {});
  await flush();
  assert.deepEqual(ctx.net.sockets[0].sent, [{ t: 'create' }]);
  await ctx.timers.tick(9999);
  assert.equal(ctx.session.connection, 'starting');
  await ctx.timers.tick(1);
  await assert.rejects(p, { code: 'unreachable' });
  assert.equal(ctx.net.sockets[0].closed, true);
  assert.equal(ctx.session.connection, 'idle');
  assert.equal(ctx.timers.pending(), 0);
});

test('start: an answer at 9.9 s is handled and nothing times out later', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const p = ctx.session.start({ create: true });
  await flush();
  await ctx.timers.tick(9900);
  ctx.net.sockets[0].receive(room.frame(0));
  await p;
  assert.equal(ctx.timers.pending(), 0, 'the answer cleared the timer');
  await ctx.timers.tick(60000);
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.net.sockets[0].closed, false);
});

test('start: an error frame clears the answer timer', async () => {
  const ctx = setup();
  const p = ctx.session.start({ join: 'ABCDE' });
  await flush();
  ctx.net.sockets[0].receive({ t: 'error', code: 'no_room', message: 'nope' });
  await assert.rejects(p, { code: 'no_room' });
  assert.equal(ctx.timers.pending(), 0);
});

test('resume: a socket that opens but never answers is dropped and the next retry is scheduled', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000);
  assert.equal(ctx.net.sockets.length, 2);
  await ctx.timers.tick(9999);
  assert.equal(ctx.net.sockets[1].closed, false);
  await ctx.timers.tick(1);
  assert.equal(ctx.net.sockets[1].closed, true);
  assert.equal(ctx.session.connection, 'lost');
  assert.equal(ctx.timers.pending(), 1, 'the next retry (2 s) is scheduled');
  await ctx.timers.tick(1999);
  assert.equal(ctx.net.sockets.length, 2);
  await ctx.timers.tick(1);
  assert.equal(ctx.net.sockets.length, 3);
  assert.deepEqual(ctx.net.sockets[2].sent, [{ t: 'resume', code: 'ABCDE', token: 'tok0' }]);
  ctx.net.sockets[2].receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.timers.pending(), 0);
});

test('resume: silent sockets run the schedule out to gone', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(70 * 1000);
  assert.equal(ctx.session.connection, 'lost', 'still trying past the 60 s battle hold');
  const at70 = ctx.net.sockets.length;
  assert.ok(at70 > 3);
  await ctx.timers.tick(230 * 1000);
  assert.equal(ctx.session.connection, 'lost', 'still trying at 5 min');
  assert.ok(ctx.net.sockets.length > at70);
  assert.ok(ctx.timers.pending() >= 1);
  await ctx.timers.tick(299 * 1000);
  assert.equal(ctx.session.connection, 'lost');
  await ctx.timers.tick(1000);
  assert.equal(ctx.session.connection, 'gone', 'gone after 10 min of failed tries');
  assert.deepEqual(ctx.events.connection, ['lost', 'gone']);
  assert.equal(ctx.timers.pending(), 0);
  const total = ctx.net.sockets.length;
  await ctx.timers.tick(120000);
  assert.equal(ctx.net.sockets.length, total, 'nothing is retried after gone');
});

test('resume: a timer firing after gone, leave or a new socket does nothing', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000); // attempt 1 is open and waiting for its answer
  ctx.net.sockets[1].receive({ t: 'error', code: 'resume_failed', message: 'seat gone' });
  assert.equal(ctx.session.connection, 'gone');
  await ctx.timers.tick(600000);
  assert.equal(ctx.net.sockets.length, 2);
  assert.deepEqual(ctx.events.connection, ['lost', 'gone']);
});

test('leave() clears the answer timer during start and during a resume', async () => {
  const starting = setup();
  const p = starting.session.start({ create: true });
  await flush();
  starting.session.leave();
  await assert.rejects(p, { code: 'left' });
  assert.equal(starting.timers.pending(), 0);
  await starting.timers.tick(60000);
  assert.equal(starting.session.connection, 'left');

  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000);
  assert.equal(ctx.timers.pending(), 1);
  ctx.session.leave();
  assert.equal(ctx.timers.pending(), 0);
  await ctx.timers.tick(120000);
  assert.equal(ctx.net.sockets.length, 2);
  assert.equal(ctx.session.connection, 'left');
});

// ---------- session: views and mapping ----------

test('before battle: phase maps to place0 and view(0) shows the placed fleet with empty shots', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.placed = [true, false];
  await begin(ctx, room.frame(0));
  assert.equal(ctx.session.phase, 'place0');
  assert.equal(ctx.session.mode, 'online');
  assert.equal(typeof ctx.session.rng(), 'number');
  assert.deepEqual(ctx.session.placed, [true, false]);
  const v = ctx.session.view(0);
  assert.equal(v.seat, 0);
  assert.equal(v.turn, null);
  assert.equal(v.winner, null);
  assert.equal(v.phase, 'place0');
  assert.equal(v.mode, 'online');
  assert.equal(v.own.ships.length, 5);
  for (const ship of v.own.ships) {
    assert.equal(ship.hits, 0);
    assert.equal(ship.cells.length, ship.length);
    assert.deepEqual(Object.keys(ship).sort(), ['cells', 'hits', 'id', 'length']);
  }
  assert.deepEqual(v.own.ships.map((s) => s.cells), room.fleets[0].map((p) => shipCells(p)));
  for (const shots of [v.own.shots, v.enemy.shots]) {
    assert.equal(shots.length, SIZE * SIZE);
    assert.ok(shots.every((s) => s === Shot.NONE));
  }
  assert.deepEqual(v.enemy.sunk, []);
  assert.deepEqual(v.log, []);
  assert.equal(ctx.session.view(1), null);
  // The returned view is a copy: editing it must not leak into the session.
  v.own.ships.length = 0;
  assert.equal(ctx.session.view(0).own.ships.length, 5);
});

test('before battle with no fleet placed yet, own.ships is empty', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.placed = [false, false];
  await begin(ctx, room.frame(1));
  assert.deepEqual(ctx.session.view(0).own.ships, []);
  assert.equal(ctx.session.hitShipOnOwnBoard(0, 0, 0), null);
});

test('during battle as seat 0: view comes straight from the server view, and hitShipOnOwnBoard works', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.startBattle();
  await begin(ctx, room.frame(0));
  const v = ctx.session.view(0);
  assert.equal(ctx.session.phase, 'battle');
  assert.equal(v.turn, 0);
  assert.equal(v.winner, null);
  assert.deepEqual(v.own, seatView(room.match, 0).own);
  assert.deepEqual(v.enemy, seatView(room.match, 0).enemy);
  const first = room.fleets[0][0];
  const cell = shipCells(first)[1];
  assert.equal(ctx.session.hitShipOnOwnBoard(0, cell.x, cell.y), first.id);
  const empty = allCells().find((c) => !cellsOf(room.fleets[0]).some((o) => o.x === c.x && o.y === c.y));
  assert.equal(ctx.session.hitShipOnOwnBoard(0, empty.x, empty.y), null);
  assert.equal(ctx.session.hitShipOnOwnBoard(1, cell.x, cell.y), null);
});

test('seat mapping when I am server seat 1: turn, log, stats, placed and rematch flip', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  await begin(ctx, room.frame(1));
  let v = ctx.session.view(0);
  assert.equal(v.turn, 1, 'server seat 0 moves first, so it is the opponent turn');

  room.shoot(0, 0, 0);
  ctx.net.sockets[0].receive(room.frame(1, { shot: room.lastShot }));
  v = ctx.session.view(0);
  assert.equal(v.turn, 0);
  assert.equal(v.log[0].seat, 1);
  assert.equal(v.log[0].shipId, null);
  assert.equal(v.stats[1].shots, 1);
  assert.equal(v.stats[0].shots, 0);
  assert.equal(ctx.events.state.at(-1).shot.by, 1);

  room.shoot(1, 5, 5);
  ctx.net.sockets[0].receive(room.frame(1, { shot: room.lastShot }));
  v = ctx.session.view(0);
  assert.equal(v.turn, 1);
  assert.equal(v.log[1].seat, 0);
  assert.deepEqual(v.stats.map((s) => s.shots), [1, 1]);
  assert.equal(ctx.events.state.at(-1).shot.by, 0);

  room.placed = [true, false];
  room.rematch = [false, true];
  ctx.net.sockets[0].receive(room.frame(1));
  assert.deepEqual(ctx.session.placed, [false, true]);
  assert.deepEqual(ctx.session.rematchAsked, [true, false]);
});

test('a finished game: winner maps to local seats and the enemy fleet is revealed', async () => {
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const mine = cellsOf(room.fleets[0]); // targets for server seat 1
  const theirs = cellsOf(room.fleets[1]);
  const misses = allCells().filter((c) => !theirs.some((o) => o.x === c.x && o.y === c.y));
  for (let i = 0; i < mine.length; i++) {
    room.shoot(0, misses[i].x, misses[i].y);
    room.shoot(1, mine[i].x, mine[i].y);
  }
  assert.equal(room.phase, 'over');
  assert.equal(room.match.winner, 1);

  const asWinner = setup();
  await begin(asWinner, room.frame(1));
  const w = asWinner.session.view(0);
  assert.equal(asWinner.session.phase, 'over');
  assert.equal(w.winner, 0);
  assert.equal(asWinner.session.endReason, 'sunk');
  assert.equal(w.enemy.ships.length, 5);

  const asLoser = setup();
  await begin(asLoser, room.frame(0));
  assert.equal(asLoser.session.view(0).winner, 1);
});

// ---------- session: actions ----------

test('setFleet validates locally, sends place, and returns pending', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  assert.deepEqual(ctx.session.setFleet(1, room.fleets[0]), { ok: false, reason: 'bad seat' });
  const bad = ctx.session.setFleet(0, room.fleets[0].slice(1));
  assert.equal(bad.ok, false);
  assert.ok(bad.reason);
  assert.equal(sock.sent.some((m) => m.t === 'place'), false);
  assert.deepEqual(ctx.session.setFleet(0, room.fleets[0]), { ok: true, pending: true });
  assert.deepEqual(sock.sent.at(-1), { t: 'place', fleet: room.fleets[0].map((p) => ({ id: p.id, x: p.x, y: p.y, dir: p.dir })) });
});

test('setFleet outside placing is refused', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  await begin(ctx, room.frame(0));
  assert.deepEqual(ctx.session.setFleet(0, room.fleets[0]), { ok: false, reason: 'wrong phase' });
});

test('fire: validates locally, sends once, stays pending until the answer', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.placed = [true, true];
  const sock = await begin(ctx, room.frame(0));
  assert.deepEqual(ctx.session.fire(0, 3, 3), { error: 'not started' });

  room.startBattle();
  sock.receive(room.frame(0));
  assert.deepEqual(ctx.session.fire(1, 3, 3), { error: 'bad seat' });
  assert.deepEqual(ctx.session.fire(0, 10, 0), { error: 'bad cell' });
  assert.deepEqual(ctx.session.fire(0, 1.5, 0), { error: 'bad cell' });
  assert.deepEqual(ctx.session.fire(0, 3, 3), { pending: true });
  assert.deepEqual(sock.sent.at(-1), { t: 'fire', x: 3, y: 3 });
  assert.deepEqual(ctx.session.fire(0, 4, 4), { error: 'pending' });
  assert.equal(sock.sent.filter((m) => m.t === 'fire').length, 1);

  room.shoot(0, 3, 3);
  sock.receive(room.frame(0, { shot: room.lastShot }));
  assert.deepEqual(ctx.session.fire(0, 4, 4), { error: 'not your turn' });

  room.shoot(1, 0, 0);
  sock.receive(room.frame(0, { shot: room.lastShot }));
  assert.deepEqual(ctx.session.fire(0, 3, 3), { error: 'already fired there' });
  assert.deepEqual(ctx.session.fire(0, 4, 4), { pending: true });
});

test('fire: a server error frame frees the pending shot and is emitted', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  assert.deepEqual(ctx.session.fire(0, 2, 2), { pending: true });
  sock.receive({ t: 'error', code: 'bad_shot', message: 'repeat' });
  assert.deepEqual(ctx.events.error, [{ code: 'bad_shot', message: 'repeat' }]);
  assert.deepEqual(ctx.session.fire(0, 2, 2), { pending: true });
});

test('fire after the game is over, and rematch only sends once it is over', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  assert.equal(ctx.session.rematch(), false);
  assert.equal(sock.sent.some((m) => m.t === 'rematch'), false);

  finishGame(room);
  sock.receive(room.frame(0));
  assert.equal(ctx.session.phase, 'over');
  assert.deepEqual(ctx.session.fire(0, 9, 9), { error: 'game over' });
  assert.equal(ctx.session.rematch(), true);
  assert.deepEqual(sock.sent.at(-1), { t: 'rematch' });
});

test('rematch() returns false while the connection is not live, and true once it is back', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  finishGame(room);
  sock.receive(room.frame(0));
  assert.equal(ctx.session.phase, 'over');

  sock.drop();
  assert.equal(ctx.session.connection, 'lost');
  assert.equal(ctx.session.rematch(), false, 'a tap while reconnecting is not sent');
  await ctx.timers.tick(1000);
  assert.equal(ctx.net.sockets[1].sent.some((m) => m.t === 'rematch'), false);
  ctx.net.sockets[1].receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.session.rematch(), true);
  assert.deepEqual(ctx.net.sockets[1].sent.at(-1), { t: 'rematch' });
});

// ---------- session: events ----------

test('shot is delivered once per new log entry; a resend carries shot null', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  room.shoot(0, 3, 3);
  const frame = room.frame(0, { shot: room.lastShot });
  sock.receive(frame);
  sock.receive(frame);
  const states = ctx.events.state;
  assert.equal(states.length, 3);
  assert.equal(states[1].shot.by, 0);
  assert.deepEqual({ x: states[1].shot.x, y: states[1].shot.y }, { x: 3, y: 3 });
  assert.equal(states[1].shot.shipId, null);
  assert.equal(states[2].shot, null);
  assert.deepEqual({ prev: states[1].prev, next: states[1].next }, { prev: 'battle', next: 'battle' });

  room.shoot(1, 0, 0);
  sock.receive(room.frame(0, { shot: room.lastShot }));
  assert.equal(states[3].shot.by, 1);
});

test('a phase change reports prev and next, including place0 after a rematch', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  room.placed = [true, true];
  room.startBattle();
  sock.receive(room.frame(0));
  assert.deepEqual({ prev: ctx.events.state[1].prev, next: ctx.events.state[1].next }, { prev: 'place0', next: 'battle' });
});

test('unsubscribe stops delivery, listener errors do not break the session', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  const seen = [];
  const off = ctx.session.on('state', (p) => seen.push(p));
  sock.receive(room.frame(0));
  off();
  sock.receive(room.frame(0));
  assert.equal(seen.length, 1);
  assert.throws(() => ctx.session.on('nope', () => {}), /unknown event/);
});

test('malformed frames are ignored and never throw', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  const before = JSON.stringify(ctx.session.view(0));
  const good = room.frame(0);
  const broken = [
    'not json', 'null', '[]', '12', '{}', { t: 'state' }, { t: 'nope' }, { t: 'error' },
    { ...good, seat: 'a' }, { ...good, seat: 2 }, { ...good, phase: 'dancing' }, { ...good, code: 5 },
    { ...good, log: 'x' }, { ...good, log: [{ seat: 0, x: 'a', y: 0, result: 'hit' }] },
    { ...good, stats: [{ shots: 1 }] }, { ...good, placed: [true] }, { ...good, rematch: 'no' },
    { ...good, opponent: null }, { ...good, view: null }, { ...good, view: { ...good.view, turn: 5 } },
    { ...good, view: { ...good.view, own: { ships: [], shots: [] } } },
    { ...good, shot: { by: 7, x: 0, y: 0, result: 'hit' } }, { ...good, winner: 9 },
    { ...good, holdUntil: 'soon' },
  ];
  for (const frame of broken) sock.receive(frame);
  assert.equal(JSON.stringify(ctx.session.view(0)), before);
  assert.equal(ctx.events.state.length, 1);
  assert.equal(ctx.session.connection, 'live');
  // A frame with a bad cell is not a fire it can mistake for progress.
  assert.deepEqual(ctx.session.fire(0, 3, 3), { pending: true });
});

// ---------- session: dropping and resuming ----------

test('a drop fires lost at once, resumes with code and token after 1 s, then live', async () => {
  const ctx = setup();
  const room = makeRoom({ first: 0 });
  room.startBattle();
  const sock = await begin(ctx, room.frame(0));
  assert.deepEqual(ctx.session.fire(0, 3, 3), { pending: true });
  sock.drop();
  assert.deepEqual(ctx.events.connection, ['lost']);
  assert.equal(ctx.session.connection, 'lost');
  assert.deepEqual(ctx.session.fire(0, 4, 4), { error: 'not connected' });

  await ctx.timers.tick(999);
  assert.equal(ctx.net.sockets.length, 1);
  await ctx.timers.tick(1);
  assert.equal(ctx.net.sockets.length, 2);
  assert.deepEqual(ctx.net.sockets[1].sent, [{ t: 'resume', code: 'ABCDE', token: 'tok0' }]);
  assert.deepEqual(ctx.events.connection, ['lost'], 'live waits for the server to accept the resume');

  room.shoot(0, 3, 3);
  room.shoot(1, 0, 0);
  ctx.net.sockets[1].receive(room.frame(0, { shot: room.lastShot }));
  assert.deepEqual(ctx.events.connection, ['lost', 'live']);
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.events.state.at(-1).shot, null, 'a resume replays the log without animation');
  assert.equal(ctx.timers.pending(), 0);

  // The pending shot from before the drop must not block the next one.
  assert.deepEqual(ctx.session.fire(0, 4, 4), { pending: true });
  // And a second drop starts the schedule over at 1 s.
  ctx.net.sockets[1].drop();
  await ctx.timers.tick(1000);
  assert.equal(ctx.net.sockets.length, 3);
});

test('retries back off 1, 2, 4, 8, 15 s, then every 30 s until 10 min, then the connection is gone', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  ctx.net.refuse = true;
  sock.drop();
  let sockets = 1;
  for (const wait of [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000]) {
    await ctx.timers.tick(wait - 1);
    assert.equal(ctx.net.sockets.length, sockets, `no attempt before ${wait} ms`);
    await ctx.timers.tick(1);
    sockets += 1;
    assert.equal(ctx.net.sockets.length, sockets);
    assert.deepEqual(ctx.events.connection, ['lost']);
  }
  // Elapsed is 1+2+4+8+15+30*3 = 120 s; the rest runs on to the deadline.
  await ctx.timers.tick(480000 - 1);
  assert.deepEqual(ctx.events.connection, ['lost']);
  await ctx.timers.tick(1);
  assert.deepEqual(ctx.events.connection, ['lost', 'gone']);
  assert.equal(ctx.session.connection, 'gone');
  assert.equal(ctx.timers.pending(), 0);
  const total = ctx.net.sockets.length;
  assert.equal(total, 24, '5 early attempts + 18 at 60..570 s + the first socket; none at 600 s');
  await ctx.timers.tick(120000);
  assert.equal(ctx.net.sockets.length, total, 'nothing is retried after gone');
});

test('a resume answered at 8 min returns to live', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  ctx.net.refuse = true;
  sock.drop();
  await ctx.timers.tick(480000);
  assert.equal(ctx.session.connection, 'lost');
  ctx.net.refuse = false;
  await ctx.timers.tick(30000);
  const last = ctx.net.sockets.at(-1);
  assert.deepEqual(last.sent, [{ t: 'resume', code: 'ABCDE', token: 'tok0' }]);
  last.receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  assert.deepEqual(ctx.events.connection, ['lost', 'live']);
  assert.equal(ctx.timers.pending(), 0);
});

test('a new drop after a resume gets a fresh schedule and a fresh deadline', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  ctx.net.refuse = true;
  sock.drop();
  await ctx.timers.tick(300000);
  ctx.net.refuse = false;
  await ctx.timers.tick(30000);
  ctx.net.sockets.at(-1).receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  const before = ctx.net.sockets.length;
  ctx.net.refuse = true;
  ctx.net.sockets.at(-1).drop();
  await ctx.timers.tick(999);
  assert.equal(ctx.net.sockets.length, before);
  await ctx.timers.tick(1);
  assert.equal(ctx.net.sockets.length, before + 1, 'the schedule starts over at 1 s');
  await ctx.timers.tick(590000);
  assert.equal(ctx.session.connection, 'lost', 'the 10 min counts from the second drop');
  await ctx.timers.tick(9000);
  assert.equal(ctx.session.connection, 'gone');
});

test('resume_failed means gone at once', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000);
  ctx.net.sockets[1].receive({ t: 'error', code: 'resume_failed', message: 'seat gone' });
  assert.deepEqual(ctx.events.connection, ['lost', 'gone']);
  assert.equal(ctx.net.sockets[1].closed, true);
  assert.equal(ctx.timers.pending(), 0);
  assert.equal(ctx.events.error.length, 0);
});

test('an error frame without a code on a resume socket schedules a retry and does not reach the screens', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000);
  ctx.net.sockets[1].receive({ t: 'error', message: 'try later' });
  assert.equal(ctx.net.sockets[1].closed, true, 'the dead resume socket is dropped');
  assert.equal(ctx.session.connection, 'lost');
  assert.equal(ctx.events.error.length, 0, 'not a failure the player caused');
  assert.equal(ctx.timers.pending(), 1, 'the next retry is scheduled');
  await ctx.timers.tick(2000);
  assert.equal(ctx.net.sockets.length, 3);
  assert.deepEqual(ctx.net.sockets[2].sent, [{ t: 'resume', code: 'ABCDE', token: 'tok0' }]);
  ctx.net.sockets[2].receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  assert.deepEqual(ctx.events.connection, ['lost', 'live']);
});

test('a socket that drops again before answering the resume goes on to the next delay', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  await ctx.timers.tick(1000);
  ctx.net.sockets[1].drop();
  await ctx.timers.tick(1999);
  assert.equal(ctx.net.sockets.length, 2);
  await ctx.timers.tick(1);
  assert.equal(ctx.net.sockets.length, 3);
  ctx.net.sockets[2].receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
});

test('retryNow tries again at once while lost, and does nothing otherwise', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 1, 'nothing to retry while live');
  sock.drop();
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 2);
  assert.deepEqual(ctx.net.sockets[1].sent, [{ t: 'resume', code: 'ABCDE', token: 'tok0' }]);
  assert.equal(ctx.timers.pending(), 1, 'the scheduled retry was replaced; only the resume answer timer is left');
  ctx.net.sockets[1].receive(room.frame(0));
  assert.equal(ctx.session.connection, 'live');
  assert.equal(ctx.timers.pending(), 0);
});

test('retryNow after 5 min with no timer fired still tries at once; after 10 min it goes gone without connecting', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  ctx.clock.skew = 5 * 60 * 1000; // the page was frozen: no timer fired
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 2);
  assert.equal(ctx.session.connection, 'lost');
  ctx.net.sockets[1].drop(); // fails again; the schedule carries on
  ctx.clock.skew = 10 * 60 * 1000;
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 2, 'no connection past the deadline');
  assert.equal(ctx.session.connection, 'gone');
  assert.deepEqual(ctx.events.connection, ['lost', 'gone']);
  assert.equal(ctx.timers.pending(), 0);
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 2);
});

test('leave() sends leave, closes, stops reconnecting and ignores later frames', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  ctx.session.leave();
  assert.deepEqual(sock.sent.at(-1), { t: 'leave' });
  assert.equal(sock.closed, true);
  sock.receive(room.frame(0, { phase: 'placing' }));
  assert.equal(ctx.session.phase, 'waiting');
  assert.equal(ctx.events.state.length, 1);
  ctx.session.leave();
  assert.equal(sock.sent.filter((m) => m.t === 'leave').length, 1);
  assert.equal(ctx.events.connection.length, 0);
});

test('leave() while lost cancels the pending retry', async () => {
  const ctx = setup();
  const room = makeRoom();
  room.phase = 'waiting';
  room.placed = [false, false];
  const sock = await begin(ctx, room.frame(0));
  sock.drop();
  assert.equal(ctx.timers.pending(), 1);
  ctx.session.leave();
  assert.equal(ctx.timers.pending(), 0);
  await ctx.timers.tick(120000);
  assert.equal(ctx.net.sockets.length, 1);
  assert.deepEqual(ctx.events.connection, ['lost']);
  ctx.session.retryNow();
  await flush();
  assert.equal(ctx.net.sockets.length, 1);
});
