// Online session: the same surface the screens use offline (controller.js), driven by a
// server. Local seat 0 is always me and seat 1 the opponent, whatever the server's
// seats are. No DOM; timers and the socket class are injected so node can test it.
import { makeRng } from '../engine/rng.js';
import { FLEET, SIZE, Shot, shipCells, validateFleet } from '../engine/rules.js';
import { SalvoClient, wake } from '../net/client.js';

// Milliseconds to wait before each resume attempt after a drop; the last delay repeats.
const RETRY_MS = [1000, 2000, 4000, 8000, 15000, 30000];
// How long after a drop we keep trying. It mirrors the hub's idleMs (10 min): the server
// holds a seat that long, and a battle seat for 60-70 s even after a timeout forfeit, so
// giving up sooner would abandon a seat the server still holds. Measured on the wall
// clock, not by counting attempts, because phones throttle timers in the background.
const GIVE_UP_MS = 600_000;
// An open socket that never answers its first request (create/join/resume) is as good as dead.
const FIRST_ANSWER_MS = 10000;
const SERVER_PHASES = ['waiting', 'placing', 'battle', 'over'];
const PHASE_NAME = { waiting: 'waiting', placing: 'place0', battle: 'battle', over: 'over' };
const EVENTS = ['state', 'error', 'connection'];
const CELLS = SIZE * SIZE;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSeat = (v) => v === 0 || v === 1;
const isBool = (v) => typeof v === 'boolean';
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isCell = (v) => Number.isInteger(v) && v >= 0 && v < SIZE;
const clone = (v) => JSON.parse(JSON.stringify(v));
const emptyShots = () => new Array(CELLS).fill(Shot.NONE);

function sessionError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

const isLogEntry = (e) => isObj(e) && isSeat(e.seat) && isCell(e.x) && isCell(e.y) && typeof e.result === 'string';
const isStat = (s) => isObj(s) && isCount(s.shots) && isCount(s.hits);

/** Ships for a fleet placed but not yet fought: same shape createBoard produces. */
function shipsFromFleet(fleet) {
  if (!Array.isArray(fleet)) return [];
  try {
    return FLEET.map((def) => {
      const p = fleet.find((q) => q && q.id === def.id);
      return { id: def.id, length: def.length, cells: shipCells(p), hits: 0 };
    });
  } catch {
    return [];
  }
}

/**
 * Reads one untrusted state frame into the local point of view, or null when it is
 * malformed. Never throws.
 */
function parseState(m) {
  try {
    if (!isObj(m) || !isSeat(m.seat) || typeof m.code !== 'string' || !SERVER_PHASES.includes(m.phase)) return null;
    const me = m.seat;
    const local = (s) => (s === me ? 0 : 1);
    // Server seats are absolute: local 0 is the server seat that is mine.
    const pair = (a, ok) => (Array.isArray(a) && a.length === 2 && a.every(ok) ? [a[me], a[1 - me]] : null);
    const placed = pair(m.placed, isBool);
    const rematch = pair(m.rematch, isBool);
    const stats = pair(m.stats, isStat);
    if (!placed || !rematch || !stats) return null;
    if (!isObj(m.opponent) || !isBool(m.opponent.present) || !isBool(m.opponent.connected)) return null;
    if (!Array.isArray(m.log) || !m.log.every(isLogEntry)) return null;

    let shot = null;
    if (m.shot !== null && m.shot !== undefined) {
      if (!isObj(m.shot) || !isSeat(m.shot.by) || !isCell(m.shot.x) || !isCell(m.shot.y) || typeof m.shot.result !== 'string') return null;
      shot = { by: local(m.shot.by), x: m.shot.x, y: m.shot.y, result: m.shot.result, shipId: typeof m.shot.shipId === 'string' ? m.shot.shipId : null };
    }
    if (m.winner !== null && m.winner !== undefined && !isSeat(m.winner)) return null;
    if (m.endReason !== null && m.endReason !== undefined && typeof m.endReason !== 'string') return null;
    if (m.holdUntil !== null && m.holdUntil !== undefined && !Number.isFinite(m.holdUntil)) return null;

    let view = null;
    let viewWinner = null;
    if (m.phase === 'battle' || m.phase === 'over') {
      const v = m.view;
      const boardOk = (b, key) => isObj(b) && Array.isArray(b.shots) && b.shots.length === CELLS && Array.isArray(b[key]);
      if (!isObj(v) || !isSeat(v.turn) || !boardOk(v.own, 'ships') || !boardOk(v.enemy, 'sunk')) return null;
      if (!v.own.ships.every((s) => isObj(s) && Array.isArray(s.cells))) return null;
      view = { turn: local(v.turn), own: clone(v.own), enemy: clone(v.enemy) };
      viewWinner = isSeat(v.winner) ? v.winner : null;
    }
    const winner = isSeat(m.winner) ? m.winner : viewWinner;

    return {
      phase: m.phase,
      code: m.code,
      token: typeof m.token === 'string' ? m.token : null,
      opponent: { present: m.opponent.present, connected: m.opponent.connected },
      placed,
      rematch,
      stats: stats.map((s) => ({ shots: s.shots, hits: s.hits })),
      fleet: Array.isArray(m.fleet) ? clone(m.fleet) : null,
      log: m.log.map((e) => ({ seat: local(e.seat), x: e.x, y: e.y, result: e.result, shipId: typeof e.shipId === 'string' ? e.shipId : null })),
      shot,
      winner: isSeat(winner) ? local(winner) : null,
      endReason: m.endReason ?? null,
      holdUntil: m.holdUntil ?? null,
      view,
    };
  } catch {
    return null;
  }
}

class OnlineSession {
  #url;
  #WebSocketImpl;
  #fetchImpl;
  #timers;
  #now;
  #lostAt = 0; // wall-clock time of the drop that started the current 'lost' spell
  #status = 'idle'; // idle | starting | live | lost | gone | left
  #client = null;
  #last = null;
  #code = null;
  #token = null;
  #listeners = { state: new Set(), error: new Set(), connection: new Set() };
  #startDefer = null;
  #pendingFire = null;
  #retryIdx = 0;
  #retryTimer = null;
  #attempting = false;
  #suppressShot = false;
  #answerTimer = null;

  constructor({ url, WebSocketImpl, fetchImpl, now = Date.now, timers = globalThis } = {}) {
    this.#url = url;
    this.#WebSocketImpl = WebSocketImpl;
    this.#fetchImpl = fetchImpl;
    this.#timers = timers;
    this.#now = now;
    this.mode = 'online';
    this.rng = makeRng(now());
  }

  // ---- read-only state ----

  get phase() { return this.#last ? PHASE_NAME[this.#last.phase] : 'waiting'; }
  get code() { return this.#code; }
  get connection() { return this.#status; }
  get opponent() { return this.#last ? { ...this.#last.opponent } : { present: false, connected: false }; }
  get placed() { return this.#last ? [...this.#last.placed] : [false, false]; }
  get rematchAsked() { return this.#last ? [...this.#last.rematch] : [false, false]; }
  get endReason() { return this.#last ? this.#last.endReason : null; }
  get holdUntil() { return this.#last ? this.#last.holdUntil : null; }

  view(seat = 0) {
    if (seat !== 0) return null;
    const last = this.#last;
    const base = {
      phase: this.phase,
      log: last ? last.log.map((e) => ({ ...e })) : [],
      stats: last ? last.stats.map((s) => ({ ...s })) : [{ shots: 0, hits: 0 }, { shots: 0, hits: 0 }],
      mode: this.mode,
    };
    if (last?.view) {
      return { seat: 0, turn: last.view.turn, winner: last.winner, own: clone(last.view.own), enemy: clone(last.view.enemy), ...base };
    }
    return {
      seat: 0,
      turn: null,
      winner: last ? last.winner : null,
      own: { ships: shipsFromFleet(last?.fleet), shots: emptyShots() },
      enemy: { shots: emptyShots(), sunk: [] },
      ...base,
    };
  }

  /** Id of my own ship at the cell, or null. */
  hitShipOnOwnBoard(seat, x, y) {
    if (seat !== 0) return null;
    const ships = this.#last?.view ? this.#last.view.own.ships : shipsFromFleet(this.#last?.fleet);
    const ship = ships.find((sh) => sh.cells.some((c) => c.x === x && c.y === y));
    return ship ? ship.id : null;
  }

  // ---- events ----

  /** @returns {() => void} unsubscribe */
  on(event, fn) {
    if (!EVENTS.includes(event)) throw new Error(`unknown event: ${event}`);
    if (typeof fn !== 'function') throw new TypeError('listener must be a function');
    const set = this.#listeners[event];
    const entry = (payload) => fn(payload);
    set.add(entry);
    return () => { set.delete(entry); };
  }

  #emit(event, payload) {
    for (const fn of [...this.#listeners[event]]) {
      try {
        fn(payload);
      } catch (e) {
        // One bad listener must not stop the rest or corrupt the session, but a bug in
        // it should still surface rather than vanish.
        queueMicrotask(() => { throw e; });
      }
    }
  }

  // ---- connecting ----

  /**
   * Creates or joins a room. Resolves on the first state; rejects with an Error whose
   * .code is the server's error code, 'unreachable', 'busy', 'bad_request' or 'left'.
   * @param {{create?:boolean, join?:string, onSlow?:() => void}} opts
   */
  start(opts) {
    if (this.#status !== 'idle') return Promise.reject(sessionError('busy', 'This session was already started'));
    const create = opts?.create === true;
    const join = typeof opts?.join === 'string' && opts.join ? opts.join : null;
    if (create === (join !== null)) return Promise.reject(sessionError('bad_request', 'Pass either create or join'));
    this.#status = 'starting';
    return new Promise((resolve, reject) => {
      this.#startDefer = { resolve, reject };
      this.#begin(create ? { t: 'create' } : { t: 'join', code: join }, opts.onSlow);
    });
  }

  async #begin(first, onSlow) {
    try {
      await wake(this.#url, { fetchImpl: this.#fetchImpl, onSlow, timers: this.#timers });
      if (this.#status !== 'starting') return; // leave() already settled it
      const c = this.#newClient();
      try {
        await c.connect(this.#url);
      } catch {
        if (this.#client === c) this.#failStart(sessionError('unreachable', 'Cannot reach the server'));
        return;
      }
      if (this.#status !== 'starting' || this.#client !== c) return;
      c.send(first);
      this.#armAnswerTimer(c, () => {
        if (this.#status === 'starting') this.#failStart(sessionError('unreachable', 'The server did not answer'));
      });
    } catch {
      this.#failStart(sessionError('unreachable', 'Cannot reach the server'));
    }
  }

  #failStart(error) {
    this.#dropClient();
    this.#status = 'idle';
    const d = this.#startDefer;
    this.#startDefer = null;
    if (d) d.reject(error);
  }

  #newClient() {
    this.#clearAnswerTimer();
    const c = new SalvoClient({ WebSocketImpl: this.#WebSocketImpl, timers: this.#timers });
    this.#client = c;
    c.on('message', (m) => this.#onFrame(c, m));
    c.on('close', () => this.#onClose(c));
    return c;
  }

  #dropClient() {
    this.#clearAnswerTimer();
    const c = this.#client;
    this.#client = null;
    if (c) c.close();
  }

  /** Runs onExpire if socket `c` is still the current one and nothing has answered in time. */
  #armAnswerTimer(c, onExpire) {
    this.#clearAnswerTimer();
    this.#answerTimer = this.#timers.setTimeout(() => {
      this.#answerTimer = null;
      if (this.#client === c) onExpire();
    }, FIRST_ANSWER_MS);
  }

  #clearAnswerTimer() {
    if (this.#answerTimer === null) return;
    this.#timers.clearTimeout(this.#answerTimer);
    this.#answerTimer = null;
  }

  #onClose(c) {
    if (c !== this.#client) return;
    this.#clearAnswerTimer();
    this.#client = null;
    if (this.#status === 'starting') {
      this.#failStart(sessionError('unreachable', 'The connection closed'));
    } else if (this.#status === 'live') {
      this.#status = 'lost';
      this.#pendingFire = null;
      this.#retryIdx = 0;
      this.#lostAt = this.#now();
      this.#emit('connection', 'lost');
      this.#scheduleRetry();
    } else if (this.#status === 'lost') {
      this.#scheduleRetry();
    }
  }

  // ---- reconnecting ----

  #scheduleRetry() {
    this.#attempting = false;
    const remaining = GIVE_UP_MS - (this.#now() - this.#lostAt);
    if (remaining <= 0) {
      this.#goGone();
      return;
    }
    // Cap the wait at the deadline so 'gone' lands on time rather than one delay late.
    const delay = Math.min(RETRY_MS[Math.min(this.#retryIdx++, RETRY_MS.length - 1)], remaining);
    this.#retryTimer = this.#timers.setTimeout(() => {
      this.#retryTimer = null;
      this.#attempt();
    }, delay);
  }

  async #attempt() {
    if (this.#status !== 'lost' || this.#attempting) return;
    // Also covers retryNow and a capped timer: past the deadline we never connect again.
    if (this.#now() - this.#lostAt >= GIVE_UP_MS) {
      this.#goGone();
      return;
    }
    if (!this.#code || !this.#token) {
      this.#goGone();
      return;
    }
    this.#attempting = true;
    const c = this.#newClient();
    try {
      await c.connect(this.#url);
    } catch {
      if (this.#client === c && this.#status === 'lost') {
        this.#client = null;
        this.#scheduleRetry();
      }
      return;
    }
    if (this.#client !== c || this.#status !== 'lost') return;
    // The server's resume answer may replay shots missed while away: no animation.
    this.#suppressShot = true;
    c.send({ t: 'resume', code: this.#code, token: this.#token });
    this.#armAnswerTimer(c, () => {
      if (this.#status !== 'lost') return;
      this.#dropClient();
      this.#scheduleRetry();
    });
  }

  /** The UI calls this when the page becomes visible again. */
  retryNow() {
    if (this.#status !== 'lost') return;
    if (this.#retryTimer !== null) {
      this.#timers.clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
    this.#dropClient();
    this.#attempting = false;
    this.#attempt();
  }

  #goGone() {
    if (this.#status === 'gone' || this.#status === 'left') return;
    if (this.#retryTimer !== null) {
      this.#timers.clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
    this.#dropClient();
    this.#status = 'gone';
    this.#attempting = false;
    this.#pendingFire = null;
    this.#emit('connection', 'gone');
  }

  // ---- frames ----

  #onFrame(c, m) {
    if (c !== this.#client || this.#status === 'left' || !isObj(m)) return;
    if (m.t === 'state') this.#onState(m);
    else if (m.t === 'error') this.#onError(m);
  }

  #onError(m) {
    this.#clearAnswerTimer();
    const code = typeof m.code === 'string' ? m.code : 'error';
    const message = typeof m.message === 'string' ? m.message : code;
    if (this.#status === 'starting') {
      this.#failStart(sessionError(code, message));
      return;
    }
    if (code === 'resume_failed') {
      this.#goGone();
      return;
    }
    if (this.#status === 'lost') {
      // An error on a resume socket is not an answer to anything the player did. Without this the
      // socket stayed open, the answer timer was already cleared, and no retry was ever scheduled.
      this.#dropClient();
      this.#scheduleRetry();
      return;
    }
    this.#pendingFire = null;
    this.#emit('error', { code, message });
  }

  #onState(m) {
    const rec = parseState(m);
    if (!rec) return;
    this.#clearAnswerTimer();
    const prev = this.#last;
    const prevPhase = prev ? PHASE_NAME[prev.phase] : null;
    const prevLen = prev ? prev.log.length : 0;
    this.#last = rec;
    this.#code = rec.code;
    if (rec.token) this.#token = rec.token;

    // A frame that repeats a known log (a resend) must not trigger a second animation.
    const shot = !this.#suppressShot && rec.shot && rec.log.length > prevLen ? rec.shot : null;
    this.#suppressShot = false;
    if (this.#pendingFire && (rec.log.length > this.#pendingFire.len || rec.phase !== 'battle')) this.#pendingFire = null;

    if (this.#status === 'starting') {
      this.#status = 'live';
      const d = this.#startDefer;
      this.#startDefer = null;
      if (d) d.resolve(this);
    } else if (this.#status === 'lost') {
      this.#status = 'live';
      this.#attempting = false;
      this.#retryIdx = 0;
      this.#emit('connection', 'live');
    }
    this.#emit('state', { prev: prevPhase, next: PHASE_NAME[rec.phase], shot });
  }

  // ---- actions ----

  #send(obj) {
    return this.#status === 'live' && this.#client ? this.#client.send(obj) : false;
  }

  /** @returns {{ok:false, reason:string}|{ok:true, pending:true}} */
  setFleet(seat, placements) {
    if (seat !== 0) return { ok: false, reason: 'bad seat' };
    if (this.#status !== 'live') return { ok: false, reason: 'not connected' };
    if (this.phase !== 'place0') return { ok: false, reason: 'wrong phase' };
    const check = validateFleet(placements);
    if (!check.ok) return { ok: false, reason: check.reason };
    const fleet = placements.map((p) => ({ id: p.id, x: p.x, y: p.y, dir: p.dir }));
    if (!this.#send({ t: 'place', fleet })) return { ok: false, reason: 'not connected' };
    return { ok: true, pending: true };
  }

  /** @returns {{error:string}|{pending:true}} the answer arrives as a state with shot.by === 0 */
  fire(seat, x, y) {
    if (seat !== 0) return { error: 'bad seat' };
    if (this.#status !== 'live') return { error: 'not connected' };
    if (this.#pendingFire) return { error: 'pending' };
    const last = this.#last;
    if (!last || last.phase === 'waiting' || last.phase === 'placing') return { error: 'not started' };
    if (last.phase === 'over') return { error: 'game over' };
    if (last.view.turn !== 0) return { error: 'not your turn' };
    if (!isCell(x) || !isCell(y)) return { error: 'bad cell' };
    if (last.view.enemy.shots[y * SIZE + x] !== Shot.NONE) return { error: 'already fired there' };
    if (!this.#send({ t: 'fire', x, y })) return { error: 'not connected' };
    this.#pendingFire = { len: last.log.length };
    return { pending: true };
  }

  /**
   * Asks for a rematch. The phase going back to place0 is the answer.
   * @returns {boolean} whether the request was actually sent (false while reconnecting)
   */
  rematch() {
    return this.#last?.phase === 'over' && this.#send({ t: 'rematch' }) === true;
  }

  /** Leaves the room for good and stops any reconnecting. */
  leave() {
    if (this.#status === 'left') return;
    this.#clearAnswerTimer();
    if (this.#retryTimer !== null) {
      this.#timers.clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
    if (this.#client) this.#client.send({ t: 'leave' });
    this.#status = 'left';
    this.#attempting = false;
    this.#pendingFire = null;
    this.#dropClient();
    const d = this.#startDefer;
    this.#startDefer = null;
    if (d) d.reject(sessionError('left', 'Left before the room was ready'));
  }
}

export function createOnlineSession(options) {
  return new OnlineSession(options);
}
