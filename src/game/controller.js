// Game session: pure state, no DOM and no timers. The UI drives it.
import { makeRng } from '../engine/rng.js';
import {
  validateFleet, randomFleet, createMatch, shoot, seatView, publicView, cellName,
} from '../engine/rules.js';
import { SKILLS, chooseShot } from '../engine/ai.js';

const MODES = ['cpu', 'local'];

class Session {
  constructor({ mode, skill = 'officer', seed } = {}) {
    if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
    this.mode = mode;
    this.skill = SKILLS.includes(skill) ? skill : 'officer';
    this.seed = seed ?? Date.now();
    this.rng = makeRng(this.seed);
    this.phase = 'place0';
    this.fleets = [null, null];
    this.match = null;
    this.log = [];
    this.stats = [{ shots: 0, hits: 0 }, { shots: 0, hits: 0 }];
  }

  _start() {
    this.match = createMatch({ fleets: this.fleets, first: 0 });
    this.phase = 'battle';
  }

  /** @returns {{ok:boolean, reason?:string}} */
  setFleet(seat, placements) {
    if (seat !== 0 && seat !== 1) return { ok: false, reason: 'bad seat' };
    const expected = seat === 0 ? 'place0' : 'place1';
    const allowed = this.mode === 'cpu' ? seat === 0 && this.phase === 'place0' : this.phase === expected;
    if (!allowed) return { ok: false, reason: 'wrong phase' };
    const check = validateFleet(placements);
    if (!check.ok) return { ok: false, reason: check.reason };
    this.fleets[seat] = placements.map((p) => ({ id: p.id, x: p.x, y: p.y, dir: p.dir }));
    if (this.mode === 'cpu') {
      this.fleets[1] = randomFleet(this.rng);
      this._start();
    } else if (seat === 0) {
      this.phase = 'place1';
    } else {
      this._start();
    }
    return { ok: true };
  }

  /** @returns {{error:string}|{result:string, shipId:string|null, cell:string, winner:number|null}} */
  fire(seat, x, y) {
    if (!this.match || this.phase === 'place0' || this.phase === 'place1') return { error: 'not started' };
    const r = shoot(this.match, seat, x, y);
    if (r.error) return { error: r.error };
    this.match = r.match;
    this.log.push({ seat, x, y, result: r.result, shipId: r.shipId });
    this.stats[seat].shots += 1;
    if (r.result === 'hit' || r.result === 'sunk') this.stats[seat].hits += 1;
    if (this.match.winner !== null) this.phase = 'over';
    return { result: r.result, shipId: r.shipId, cell: cellName(x, y), winner: this.match.winner };
  }

  /** The computer's shot. Only legal in cpu mode on seat 1's turn. */
  cpuMove() {
    if (this.mode !== 'cpu' || this.phase !== 'battle' || !this.match || this.match.turn !== 1) {
      return { error: 'not the computer turn' };
    }
    const { x, y } = chooseShot(publicView(this.match.boards[0]), this.skill, this.rng);
    const r = this.fire(1, x, y);
    return r.error ? r : { ...r, x, y };
  }

  view(seat) {
    const base = {
      phase: this.phase,
      log: this.log.map((e) => ({ ...e })),
      stats: this.stats.map((t) => ({ ...t })),
      mode: this.mode,
    };
    if (!this.match) return { seat, ...base };
    return { ...seatView(this.match, seat), ...base };
  }

  /** Id of this seat's own ship at the cell, or null. */
  hitShipOnOwnBoard(seat, x, y) {
    if (!this.match || (seat !== 0 && seat !== 1)) return null;
    const ship = this.match.boards[seat].ships.find((sh) => sh.cells.some((c) => c.x === x && c.y === y));
    return ship ? ship.id : null;
  }

  /** A fresh session with the same mode and skill. */
  rematch() {
    return new Session({ mode: this.mode, skill: this.skill, seed: Math.floor(this.rng() * 2147483647) });
  }
}

export function createSession(options) {
  return new Session(options);
}
