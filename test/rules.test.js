import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeRng } from '../src/engine/rng.js';
import {
  SIZE, FLEET, Shot, shipCells, validateFleet, randomFleet, createBoard, fire,
  isFleetSunk, publicView, createMatch, shoot, seatView, cellName,
} from '../src/engine/rules.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

// A fixed legal fleet: horizontal ships from x = 0, two rows apart.
const FIXED = [
  { id: 'carrier', x: 0, y: 0, dir: 'h' },
  { id: 'battleship', x: 0, y: 2, dir: 'h' },
  { id: 'cruiser', x: 0, y: 4, dir: 'h' },
  { id: 'submarine', x: 0, y: 6, dir: 'h' },
  { id: 'destroyer', x: 0, y: 8, dir: 'h' },
];

function allShipCells(board) {
  return board.ships.flatMap((s) => s.cells);
}

function waterCells(board) {
  const ship = new Set(allShipCells(board).map((c) => c.y * SIZE + c.x));
  const out = [];
  for (let i = 0; i < SIZE * SIZE; i++) if (!ship.has(i)) out.push({ x: i % SIZE, y: Math.floor(i / SIZE) });
  return out;
}

test('FLEET totals 17 cells', () => {
  assert.equal(FLEET.length, 5);
  assert.equal(FLEET.reduce((n, s) => n + s.length, 0), 17);
});

test('shipCells horizontal and vertical', () => {
  assert.deepEqual(shipCells({ id: 'destroyer', x: 3, y: 4, dir: 'h' }), [{ x: 3, y: 4 }, { x: 4, y: 4 }]);
  assert.deepEqual(shipCells({ id: 'cruiser', x: 1, y: 2, dir: 'v' }), [{ x: 1, y: 2 }, { x: 1, y: 3 }, { x: 1, y: 4 }]);
  assert.throws(() => shipCells({ id: 'raft', x: 0, y: 0, dir: 'h' }), /unknown ship/);
});

test('validateFleet accepts randomFleet output for 500 seeds', () => {
  for (let i = 0; i < 500; i++) {
    const fleet = randomFleet(makeRng('seed' + i));
    assert.deepEqual(validateFleet(fleet), { ok: true }, `seed ${i}`);
    assert.deepEqual(fleet.map((p) => p.id), FLEET.map((s) => s.id));
  }
});

test('validateFleet rejects garbage without throwing', () => {
  const bad = (v) => {
    const r = validateFleet(v);
    assert.equal(r.ok, false);
    assert.equal(typeof r.reason, 'string');
    return r;
  };
  bad(null);
  bad(undefined);
  bad('fleet');
  bad(42);
  bad({});
  bad(FIXED.slice(0, 4));
  bad([...FIXED, { id: 'carrier', x: 0, y: 9, dir: 'h' }]);
  bad([null, null, null, null, null]);
  bad(['a', 'b', 'c', 'd', 'e']);
  bad(new Array(5));
  bad(FIXED.map((p, i) => (i === 1 ? { ...p, id: 'carrier' } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, x: 4.5 } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, x: NaN } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, y: '3' } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, x: 1e300 } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, x: -1 } : p)));
  bad(FIXED.map((p, i) => (i === 0 ? { ...p, dir: 'x' } : p)));
  bad(FIXED.map((p, i) => (i === 4 ? { ...p, x: 9 } : p)));
  assert.match(bad(FIXED.map((p, i) => (i === 2 ? { ...p, x: 8 } : p))).reason, /out of bounds: cruiser/);
  const overlap = bad(FIXED.map((p, i) => (i === 1 ? { ...p, y: 0, x: 2 } : p)));
  assert.match(overlap.reason, /overlap at C1/);
});

test('validateFleet survives throwing getters, revoked proxies and bad iterators', () => {
  const noThrow = (v) => {
    let r;
    assert.doesNotThrow(() => { r = validateFleet(v); });
    assert.equal(r.ok, false);
    assert.equal(typeof r.reason, 'string');
  };
  const withEntry = (entry) => FIXED.map((p, i) => (i === 0 ? entry : p));

  noThrow(withEntry({ get id() { throw new Error('boom'); }, x: 0, y: 0, dir: 'h' }));
  noThrow(withEntry({ id: 'carrier', get x() { throw new Error('boom'); }, y: 0, dir: 'h' }));

  const revokedArray = Proxy.revocable([], {});
  revokedArray.revoke();
  noThrow(revokedArray.proxy);

  const revokedEntry = Proxy.revocable({}, {});
  revokedEntry.revoke();
  noThrow(withEntry(revokedEntry.proxy));

  // The fleet is read by index and never iterated, so a hostile iterator is harmless.
  const goodWithBadIterator = FIXED.map((p) => ({ ...p }));
  goodWithBadIterator[Symbol.iterator] = () => { throw new Error('boom'); };
  assert.deepEqual(validateFleet(goodWithBadIterator), { ok: true });
});

test('createBoard reads each input value once (mutating getter)', () => {
  let reads = 0;
  const sneaky = {
    id: 'carrier',
    get x() { return reads++ === 0 ? 0 : 50; },
    y: 0,
    dir: 'h',
  };
  const board = createBoard(FIXED.map((p, i) => (i === 0 ? sneaky : p)));
  assert.equal(reads, 1);
  for (const c of allShipCells(board)) {
    assert.ok(c.x >= 0 && c.x < SIZE && c.y >= 0 && c.y < SIZE, `cell ${c.x},${c.y} outside grid`);
  }
  assert.deepEqual(board.ships[0].cells[0], { x: 0, y: 0 });
});

test('rules.js has no import statements', () => {
  const text = readFileSync(new URL('../src/engine/rules.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import[\s{*"']/m.test(text), 'rules.js must stay import-free');
  assert.ok(!/\bfrom\s+['"]/.test(text), 'rules.js must not import anything');
  assert.ok(!/\bimport\s*\(/.test(text), 'rules.js must not use dynamic import');
});

test('validateFleet accepts touching ships and ignores extra properties', () => {
  const touching = FIXED.map((p, i) => ({ ...p, y: i, extra: 'ignored' }));
  assert.deepEqual(validateFleet(touching), { ok: true });
});

test('randomFleet is deterministic per seed and varies across seeds', () => {
  assert.deepEqual(randomFleet(makeRng('same')), randomFleet(makeRng('same')));
  const seen = new Set();
  for (let i = 0; i < 10; i++) seen.add(JSON.stringify(randomFleet(makeRng(i))));
  assert.ok(seen.size > 1);
});

test('randomFleet with a degenerate rng throws instead of hanging', () => {
  assert.throws(() => randomFleet(() => 0.37), /could not place fleet/);
});

test('fire: miss, hit, sunk, repeat, invalid; input never mutated', () => {
  const board = createBoard(FIXED);
  const before = clone(board);

  const miss = fire(board, 9, 9);
  assert.equal(miss.result, 'miss');
  assert.equal(miss.shipId, null);
  assert.equal(miss.allSunk, false);
  assert.equal(miss.board.shots[99], Shot.MISS);

  const hit = fire(board, 0, 8);
  assert.equal(hit.result, 'hit');
  assert.equal(hit.shipId, null); // a plain hit does not name the ship
  assert.equal(hit.board.shots[80], Shot.HIT);

  const sunk = fire(hit.board, 1, 8);
  assert.equal(sunk.result, 'sunk');
  assert.equal(sunk.shipId, 'destroyer');
  assert.equal(sunk.allSunk, false);

  const repeat = fire(sunk.board, 1, 8);
  assert.equal(repeat.result, 'repeat');
  assert.equal(repeat.board, sunk.board);
  assert.equal(repeat.shipId, null);

  const garbage = [[-1, 0], [0, 10], [10, 0], [1.5, 2], [NaN, 0], [null, 0], [undefined, 0], ['1', 1], [1e9, 1e9]];
  for (const [x, y] of garbage) {
    const r = fire(board, x, y);
    assert.equal(r.result, 'invalid');
    assert.equal(r.board, board);
  }
  assert.deepEqual(board, before);
});

test('allSunk fires on the 17th hit', () => {
  let board = createBoard(FIXED);
  const cells = allShipCells(board);
  assert.equal(cells.length, 17);
  cells.forEach((c, i) => {
    const r = fire(board, c.x, c.y);
    board = r.board;
    assert.equal(r.allSunk, i === 16, `hit ${i + 1}`);
  });
  assert.ok(isFleetSunk(board));
});

test('createBoard works after a JSON round trip', () => {
  const board = createBoard(randomFleet(makeRng('rt')));
  const revived = JSON.parse(JSON.stringify(board));
  assert.deepEqual(revived, board);
  const c = revived.ships[0].cells[0];
  assert.equal(fire(revived, c.x, c.y).result, 'hit');
  assert.throws(() => createBoard(null));
  assert.throws(() => createBoard([]), /fleet needs 5 ships/);
});

test('createBoard stores ships in FLEET order whatever the input order', () => {
  const board = createBoard([...FIXED].reverse());
  assert.deepEqual(board.ships.map((s) => s.id), FLEET.map((s) => s.id));
});

test('publicView never contains an unsunk ship', () => {
  let board = createBoard(FIXED);
  assert.deepEqual(publicView(board), { shots: new Array(100).fill(0), sunk: [] });
  board = fire(board, 0, 0).board; // carrier hit, not sunk
  board = fire(board, 0, 8).board; // destroyer hit
  let view = publicView(board);
  assert.deepEqual(view.sunk, []);
  assert.ok(!JSON.stringify(view).includes('cells'));
  board = fire(board, 1, 8).board; // destroyer sunk
  view = publicView(board);
  assert.equal(view.sunk.length, 1);
  assert.equal(view.sunk[0].id, 'destroyer');
  assert.deepEqual(view.sunk[0].cells, [{ x: 0, y: 8 }, { x: 1, y: 8 }]);
  view.shots[0] = 99; // a copy, not a reference
  assert.equal(board.shots[0], Shot.HIT);
});

function fixedMatch(first = 0) {
  return createMatch({ fleets: [FIXED, FIXED], first });
}

test('createMatch validates first', () => {
  assert.throws(() => createMatch({ fleets: [FIXED, FIXED], first: 2 }));
  assert.equal(fixedMatch(1).turn, 1);
});

test('shoot: turn alternates on miss and on hit', () => {
  const m = fixedMatch();
  let r = shoot(m, 0, 9, 9); // miss
  assert.equal(r.error, null);
  assert.equal(r.result, 'miss');
  assert.equal(r.match.turn, 1);
  assert.equal(m.turn, 0); // original untouched
  r = shoot(r.match, 1, 0, 0); // hit
  assert.equal(r.result, 'hit');
  assert.equal(r.shipId, null);
  assert.equal(r.match.turn, 0);
  assert.equal(r.match.shots, 2);
});

test('shoot: errors leave the match unchanged', () => {
  const m = fixedMatch();
  let r = shoot(m, 1, 0, 0);
  assert.equal(r.error, 'not your turn');
  assert.equal(r.match, m);
  assert.equal(shoot(m, 2, 0, 0).error, 'bad seat');
  assert.equal(shoot(m, '0', 0, 0).error, 'bad seat');
  r = shoot(m, 0, 10, 0);
  assert.equal(r.error, 'bad cell');
  assert.equal(r.match, m);
  assert.equal(shoot(m, 0, 'x', null).error, 'bad cell');

  const m1 = shoot(m, 0, 9, 9).match;
  const m2 = shoot(m1, 1, 9, 9).match;
  const rep = shoot(m2, 0, 9, 9);
  assert.equal(rep.error, 'already fired there');
  assert.equal(rep.match, m2);
  assert.equal(rep.match.turn, 0);
});

test('shoot: win sets winner, keeps turn, then game over', () => {
  let m = fixedMatch();
  const targets = allShipCells(m.boards[1]);
  const water = waterCells(m.boards[0]);
  let last;
  for (let i = 0; i < targets.length; i++) {
    last = shoot(m, 0, targets[i].x, targets[i].y);
    assert.equal(last.error, null);
    m = last.match;
    if (i < targets.length - 1) {
      assert.equal(m.winner, null);
      const reply = shoot(m, 1, water[i].x, water[i].y);
      assert.equal(reply.error, null);
      m = reply.match;
    }
  }
  assert.equal(last.result, 'sunk');
  assert.equal(m.winner, 0);
  assert.equal(m.turn, 0);
  const after = shoot(m, 1, 5, 5);
  assert.equal(after.error, 'game over');
  assert.equal(after.match, m);
  assert.equal(shoot(m, 0, 5, 5).error, 'game over');
});

test('seatView hides the enemy fleet until the win, then reveals it', () => {
  let m = createMatch({ fleets: [randomFleet(makeRng('a')), randomFleet(makeRng('b'))] });
  let v = seatView(m, 0);
  assert.equal(v.enemy.ships, undefined);
  assert.ok(!JSON.stringify(v.enemy).includes('cells'));
  assert.equal(v.own.ships.length, 5);
  assert.equal(v.own.shots.length, 100);

  const targets = allShipCells(m.boards[1]);
  const water = waterCells(m.boards[0]);
  targets.forEach((c, i) => {
    m = shoot(m, 0, c.x, c.y).match;
    if (i < targets.length - 1) m = shoot(m, 1, water[i].x, water[i].y).match;
  });
  assert.equal(m.winner, 0);
  v = seatView(m, 0);
  assert.equal(v.winner, 0);
  assert.equal(v.enemy.ships.length, 5);
  assert.equal(v.enemy.ships[0].cells.length, 5);
  assert.equal(seatView(m, 1).enemy.ships.length, 5);
});

test('seatView shows only the sunk ship, never other ship ids or hit counts', () => {
  let m = fixedMatch();
  // Each seat hits the carrier and battleship once (no sink) and sinks the destroyer.
  const volley = [[0, 0], [0, 2], [0, 8], [1, 8]];
  for (const [x, y] of volley) {
    m = shoot(m, 0, x, y).match;
    m = shoot(m, 1, x, y).match;
  }
  assert.equal(m.winner, null);
  for (const seat of [0, 1]) {
    const enemy = JSON.stringify(seatView(m, seat).enemy);
    assert.ok(enemy.includes('destroyer'), `seat ${seat} sees the sunk ship`);
    for (const id of ['carrier', 'battleship', 'cruiser', 'submarine']) {
      assert.ok(!enemy.includes(id), `seat ${seat} must not see ${id}`);
    }
    assert.ok(!enemy.includes('"hits"'), 'no hit counters on the enemy view');
  }
});

test('seatView rejects a bad seat', () => {
  const m = fixedMatch();
  for (const seat of [2, -1, '0', null, undefined]) {
    assert.throws(() => seatView(m, seat), /bad seat/);
  }
});

test('cellName', () => {
  assert.equal(cellName(0, 0), 'A1');
  assert.equal(cellName(9, 9), 'J10');
  assert.equal(cellName(2, 4), 'C5');
});
