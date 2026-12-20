/**
 * Battleship bots. chooseShot takes a publicView (shots + sunk ships) so a bot
 * can never see unsunk enemy ships, and returns the next cell to fire at.
 */
import { FLEET, SIZE, Shot } from './rules.js';
import { randInt } from './rng.js';

export const SKILLS = Object.freeze(['recruit', 'officer', 'admiral']);

const CELLS = SIZE * SIZE;

/** All in-grid placements (as arrays of cell indexes) for each ship length. */
const PLACEMENTS = new Map();
for (const len of new Set(FLEET.map((s) => s.length))) {
  const list = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (x + len <= SIZE) list.push(Array.from({ length: len }, (_, i) => y * SIZE + x + i));
      if (y + len <= SIZE) list.push(Array.from({ length: len }, (_, i) => (y + i) * SIZE + x));
    }
  }
  PLACEMENTS.set(len, list);
}

function toXY(i) {
  return { x: i % SIZE, y: Math.floor(i / SIZE) };
}

function pick(list, rng) {
  return list[randInt(rng, list.length)];
}

function analyse(view) {
  const sunkCells = new Set();
  const sunkIds = new Set();
  for (const s of view.sunk) {
    sunkIds.add(s.id);
    for (const c of s.cells) sunkCells.add(c.y * SIZE + c.x);
  }
  const untried = [];
  const openHits = [];
  for (let i = 0; i < CELLS; i++) {
    const v = view.shots[i];
    if (v === Shot.NONE) untried.push(i);
    else if (v === Shot.HIT && !sunkCells.has(i)) openHits.push(i);
  }
  const remaining = FLEET.filter((s) => !sunkIds.has(s.id));
  return { sunkCells, untried, openHits, remaining };
}

function isUntried(view, x, y) {
  return x >= 0 && y >= 0 && x < SIZE && y < SIZE && view.shots[y * SIZE + x] === Shot.NONE;
}

function huntCell(a, rng) {
  const m = a.remaining.length ? Math.min(...a.remaining.map((s) => s.length)) : 1;
  const parity = a.untried.filter((i) => ((i % SIZE) + Math.floor(i / SIZE)) % m === 0);
  return pick(parity.length ? parity : a.untried, rng);
}

/** Untried cells just past the ends of the longest straight run of open hits. */
function runEnds(view, openSet) {
  let best = 0;
  let cands = [];
  for (const i of openSet) {
    const x = i % SIZE;
    const y = Math.floor(i / SIZE);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const px = x - dx;
      const py = y - dy;
      if (px >= 0 && py >= 0 && openSet.has(py * SIZE + px)) continue; // not the start of the run
      let n = 1;
      while (x + dx * n < SIZE && y + dy * n < SIZE && openSet.has((y + dy * n) * SIZE + x + dx * n)) n++;
      if (n < 2 || n < best) continue;
      if (n > best) { best = n; cands = []; }
      if (isUntried(view, px, py)) cands.push(py * SIZE + px);
      if (isUntried(view, x + dx * n, y + dy * n)) cands.push((y + dy * n) * SIZE + x + dx * n);
    }
  }
  return [...new Set(cands)];
}

function officerShot(view, a, rng) {
  if (a.openHits.length) {
    let cands = runEnds(view, new Set(a.openHits));
    if (!cands.length) {
      const set = new Set();
      for (const i of a.openHits) {
        const x = i % SIZE;
        const y = Math.floor(i / SIZE);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (isUntried(view, x + dx, y + dy)) set.add((y + dy) * SIZE + x + dx);
        }
      }
      cands = [...set];
    }
    if (cands.length) return pick(cands, rng);
  }
  return huntCell(a, rng);
}

function admiralShot(view, a, rng) {
  const score = new Array(CELLS).fill(0);
  const openSet = new Set(a.openHits);
  const possible = [];
  for (const ship of a.remaining) {
    for (const pl of PLACEMENTS.get(ship.length)) {
      if (pl.every((i) => view.shots[i] !== Shot.MISS && !a.sunkCells.has(i))) possible.push(pl);
    }
  }
  let targeted = false;
  if (openSet.size) {
    for (const pl of possible) {
      let covered = 0;
      for (const i of pl) if (openSet.has(i)) covered++;
      if (!covered) continue;
      const w = covered * covered * 10;
      for (const i of pl) {
        if (view.shots[i] === Shot.NONE) { score[i] += w; targeted = true; }
      }
    }
  }
  if (!targeted) {
    for (const pl of possible) for (const i of pl) score[i] += 1;
  }
  let best = -1;
  let ties = [];
  for (const i of a.untried) {
    if (score[i] > best) { best = score[i]; ties = [i]; }
    else if (score[i] === best) ties.push(i);
  }
  return pick(ties, rng);
}

/**
 * @param {{shots:number[], sunk:{id:string,cells:{x:number,y:number}[]}[]}} view a publicView
 * @param {'recruit'|'officer'|'admiral'} skill
 * @param {() => number} rng
 * @returns {{x:number,y:number}}
 */
export function chooseShot(view, skill, rng) {
  if (!SKILLS.includes(skill)) throw new Error('unknown skill');
  const a = analyse(view);
  if (!a.untried.length) throw new Error('no cells left');
  let i;
  if (skill === 'recruit') i = pick(a.untried, rng);
  else if (skill === 'officer') i = officerShot(view, a, rng);
  else i = admiralShot(view, a, rng);
  return toXY(i);
}
