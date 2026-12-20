import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/engine/rng.js';
import { SIZE, Shot, randomFleet, createBoard, fire, publicView } from '../src/engine/rules.js';
import { SKILLS, chooseShot } from '../src/engine/ai.js';

const GAMES = 1000;

function emptyView() {
  return { shots: new Array(SIZE * SIZE).fill(Shot.NONE), sunk: [] };
}

/** Cell name like 'E5' (column letter A-J, row 1-10) to a cell index. */
function at(name) {
  return (Number(name.slice(1)) - 1) * SIZE + (name.charCodeAt(0) - 65);
}

/** Bot plays alone against a board until the fleet is sunk. Returns total shots. */
function playSolo(skill, rng, board, already = 0, limit = 100) {
  let shots = already;
  for (;;) {
    const { x, y } = chooseShot(publicView(board), skill, rng);
    assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIZE && y < SIZE, 'in range');
    assert.equal(board.shots[y * SIZE + x], Shot.NONE, 'untried');
    const r = fire(board, x, y);
    board = r.board;
    shots++;
    if (r.allSunk) return shots;
    assert.ok(shots <= limit, `game must end within ${limit} shots`);
  }
}

const means = {};

for (const skill of SKILLS) {
  test(`${skill}: ${GAMES} solo games finish within 100 shots`, () => {
    let total = 0;
    for (let i = 0; i < GAMES; i++) {
      const fleet = randomFleet(makeRng('fleet' + i));
      // 100 is the hard cap for anyone; the smart bots must stay well under it.
      const limit = skill === 'recruit' ? 100 : 80;
      total += playSolo(skill, makeRng('bot' + i), createBoard(fleet), 0, limit);
    }
    means[skill] = total / GAMES;
  });
}

test('skill ordering and mean shot thresholds', () => {
  const { recruit, officer, admiral } = means;
  console.log(`mean shots: recruit=${recruit.toFixed(2)} officer=${officer.toFixed(2)} admiral=${admiral.toFixed(2)}`);
  assert.ok(admiral < officer, `admiral ${admiral} < officer ${officer}`);
  assert.ok(officer < recruit, `officer ${officer} < recruit ${recruit}`);
  assert.ok(recruit > 85, `recruit mean ${recruit}`);
  assert.ok(officer < 75, `officer mean ${officer}`);
  assert.ok(admiral < 60, `admiral mean ${admiral}`);
});

test('same seeds give the same game', () => {
  const fleet = randomFleet(makeRng('fleet7'));
  for (const skill of SKILLS) {
    assert.equal(
      playSolo(skill, makeRng('bot7'), createBoard(fleet)),
      playSolo(skill, makeRng('bot7'), createBoard(fleet)),
    );
  }
});

test('officer with one open hit at E5 picks an untried neighbour', () => {
  const view = emptyView();
  view.shots[at('E5')] = Shot.HIT;
  view.shots[at('E4')] = Shot.MISS;
  const allowed = new Set([at('D5'), at('F5'), at('E6')]);
  for (let i = 0; i < 50; i++) {
    const { x, y } = chooseShot(view, 'officer', makeRng(i));
    assert.ok(allowed.has(y * SIZE + x), `got ${x},${y}`);
  }
});

test('officer and admiral extend a run of two open hits E5, F5', () => {
  const view = emptyView();
  view.shots[at('E5')] = Shot.HIT;
  view.shots[at('F5')] = Shot.HIT;
  const allowed = new Set([at('D5'), at('G5')]);
  for (const skill of ['officer', 'admiral']) {
    for (let i = 0; i < 50; i++) {
      const { x, y } = chooseShot(view, skill, makeRng(i));
      assert.ok(allowed.has(y * SIZE + x), `${skill} got ${x},${y}`);
    }
  }
});

test('chooseShot throws on a full board and on an unknown skill', () => {
  const full = { shots: new Array(100).fill(Shot.MISS), sunk: [] };
  for (const skill of SKILLS) assert.throws(() => chooseShot(full, skill, makeRng(1)), /no cells left/);
  assert.throws(() => chooseShot(emptyView(), 'genius', makeRng(1)), /unknown skill/);
  assert.throws(() => chooseShot(emptyView(), undefined, makeRng(1)), /unknown skill/);
});

test('sunk ship cells are never treated as open hits', () => {
  // Destroyer sunk at A1-B1 and nothing else hit: the officer must hunt (parity of the
  // cruiser, length 3), not probe the neighbours of the sunk ship.
  const view = emptyView();
  view.shots[at('A1')] = Shot.HIT;
  view.shots[at('B1')] = Shot.HIT;
  view.sunk = [{ id: 'destroyer', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }];
  for (const skill of ['officer', 'admiral']) {
    for (let i = 0; i < 30; i++) {
      const { x, y } = chooseShot(view, skill, makeRng(i));
      assert.equal(view.shots[y * SIZE + x], Shot.NONE);
      if (skill === 'officer') assert.equal((x + y) % 3, 0);
    }
  }
});

test('admiral ignores sunk-ship cells exactly like misses', () => {
  // Destroyer sunk in the middle of the board. The copy keeps the sunk id (so the
  // remaining fleet is the same) but marks those cells as plain misses.
  const cells = [{ x: 4, y: 4 }, { x: 5, y: 4 }];
  const sunkView = emptyView();
  const missView = emptyView();
  for (const c of cells) {
    sunkView.shots[c.y * SIZE + c.x] = Shot.HIT;
    missView.shots[c.y * SIZE + c.x] = Shot.MISS;
  }
  sunkView.sunk = [{ id: 'destroyer', cells }];
  missView.sunk = [{ id: 'destroyer', cells: [] }];
  for (let i = 0; i < 40; i++) {
    assert.deepEqual(chooseShot(sunkView, 'admiral', makeRng(i)), chooseShot(missView, 'admiral', makeRng(i)));
  }
});

test('adjacent ships both hit, neither sunk: bots finish both quickly', () => {
  const fleet = [
    { id: 'carrier', x: 0, y: 3, dir: 'h' },
    { id: 'battleship', x: 0, y: 5, dir: 'h' },
    { id: 'cruiser', x: 0, y: 1, dir: 'h' }, // A2-C2
    { id: 'submarine', x: 0, y: 7, dir: 'h' },
    { id: 'destroyer', x: 0, y: 0, dir: 'h' }, // A1-B1
  ];
  for (const skill of ['officer', 'admiral']) {
    let worst = 0;
    for (let i = 0; i < 50; i++) {
      const rng = makeRng('adj' + i);
      let board = createBoard(fleet);
      board = fire(board, 0, 0).board; // destroyer, A1
      board = fire(board, 0, 1).board; // cruiser, A2
      assert.deepEqual(publicView(board).sunk, []);
      let extra = 0;
      const sunkIds = () => publicView(board).sunk.map((s) => s.id);
      while (!(sunkIds().includes('cruiser') && sunkIds().includes('destroyer'))) {
        const { x, y } = chooseShot(publicView(board), skill, rng);
        assert.equal(board.shots[y * SIZE + x], Shot.NONE);
        board = fire(board, x, y).board;
        extra++;
        assert.ok(extra <= 6, `${skill} seed ${i}: needed more than 6 shots to sink both`);
      }
      worst = Math.max(worst, extra);
      // And the rest of the game still finishes.
      const n = playSolo(skill, rng, board, 2 + extra, 80);
      assert.ok(n <= 80, `${skill} took ${n}`);
    }
    console.log(`adjacent ships ${skill}: worst case ${worst} shots after the two opening hits`);
  }
});
