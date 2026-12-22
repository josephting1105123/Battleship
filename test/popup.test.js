// The desktop square popup: its text and where it goes (checklist C1-C8).
import test from 'node:test';
import assert from 'node:assert/strict';
import { squareInfo, popupPlace } from '../src/ui/popup.js';
import { SIZE, Shot, cellName } from '../src/engine/rules.js';

const SEAT = 0;
const at = (name) => ({ x: name.charCodeAt(0) - 65, y: Number(name.slice(1)) - 1 });

/** A view built from my shots in order, as ['A1', Shot.MISS] pairs. */
function view(mine = [], sunk = []) {
  const shots = new Array(SIZE * SIZE).fill(Shot.NONE);
  const log = mine.map(([name, result]) => {
    const { x, y } = at(name);
    shots[y * SIZE + x] = result;
    return { seat: SEAT, x, y };
  });
  return { shots, sunk, log };
}

const info = (v, name) => squareInfo(v, SEAT, at(name).x, at(name).y);
const ship = (id, ...names) => ({ id, cells: names.map(at) });

/** Eight shots, the 5th a hit at E9. */
const eight = () => view([
  ['A1', Shot.MISS], ['B2', Shot.MISS], ['C3', Shot.MISS], ['D4', Shot.MISS],
  ['E9', Shot.HIT], ['F6', Shot.MISS], ['G1', Shot.MISS], ['H8', Shot.MISS],
]);

test('C1: a fresh square, first shot and after eight', () => {
  assert.deepEqual(info(view(), 'G7'), {
    name: 'G7',
    fired: false,
    state: 'Not fired on yet',
    turn: 'This is turn 1/1',
    near: 'No unsunk hit next to it',
  });
  assert.equal(info(eight(), 'G7').turn, 'This is turn 9/9');
});

test('C2: a fired square counts only my entries', () => {
  const v = eight();
  const alone = info(v, 'E9');
  const theirs = (name) => ({ seat: 1 - SEAT, ...at(name) });
  const [first, ...rest] = v.log;
  const mixed = [theirs('E9'), first, theirs('J10'), ...rest.flatMap((e) => [e, theirs('A5')])];
  const got = info({ ...v, log: mixed }, 'E9');
  assert.equal(got.state, 'Hit');
  assert.equal(got.turn, 'Fired on turn 5/9');
  assert.deepEqual(got, alone);
});

test('C3: a trimmed log, then a missing entry', () => {
  const v = eight();
  assert.equal(info({ ...v, log: v.log.slice(2) }, 'E9').turn, 'Fired on turn 5/9');
  const without = v.log.filter((e) => !(e.x === at('E9').x && e.y === at('E9').y));
  assert.equal(info({ ...v, log: without }, 'E9').turn, 'Fired on an earlier turn');
});

test('C4: every cell of a sunk cruiser, and a miss', () => {
  const v = view(
    [['C2', Shot.HIT], ['C3', Shot.HIT], ['C4', Shot.HIT], ['H8', Shot.MISS]],
    [ship('cruiser', 'C2', 'C3', 'C4')],
  );
  for (const name of ['C2', 'C3', 'C4']) assert.equal(info(v, name).state, 'Hit · Cruiser sunk', name);
  assert.equal(info(v, 'H8').state, 'Miss');
});

test('C5: the neighbour line', () => {
  assert.equal(info(view([['E9', Shot.HIT]]), 'E8').near, 'Next to your hit at E9');
  assert.equal(info(view([['E9', Shot.HIT], ['D8', Shot.HIT]]), 'E8').near, 'Next to 2 of your hits');
  assert.equal(info(view([['D9', Shot.HIT]]), 'E8').near, 'No unsunk hit next to it', 'diagonal');
  const sunk = view([['E9', Shot.HIT], ['E10', Shot.HIT]], [ship('destroyer', 'E9', 'E10')]);
  assert.equal(info(sunk, 'E8').near, 'No unsunk hit next to it', 'sunk ship');
});

test('C6: a neighbour never wraps past a row end', () => {
  assert.equal(info(view([['J1', Shot.HIT]]), 'A2').near, 'No unsunk hit next to it', 'A2');
  assert.equal(info(view([['A2', Shot.HIT]]), 'J1').near, 'No unsunk hit next to it', 'J1');
});

const BOARD = { left: 292, top: 76, width: 416, height: 438 };
const BOX = { width: 1000, height: 520 };
const POP = { width: 216, height: 210 };
const cellRect = (x, y) => ({ left: 322 + 38 * x, top: 128 + 38 * y, width: 38, height: 38 });
const place = (name) => popupPlace(cellRect(at(name).x, at(name).y), BOARD, BOX, POP);

test('C1/C2: fired is false on a fresh square and true on a fired one', () => {
  assert.equal(info(eight(), 'G7').fired, false);
  assert.equal(info(eight(), 'E9').fired, true);
});

test('C2: a missed square has its turn too', () => {
  assert.equal(info(eight(), 'H8').turn, 'Fired on turn 8/9');
});

test('C2: seat 1 counts its own entries', () => {
  const v = eight();
  const log = v.log.flatMap((e) => [{ ...e, seat: 1 }, { seat: 0, ...at('A5') }]);
  log.unshift({ seat: 0, ...at('E9') });
  assert.equal(squareInfo({ ...v, log }, 1, at('E9').x, at('E9').y).turn, 'Fired on turn 5/9');
});

test('C4: each sunk ship is named by its own squares', () => {
  const names = ['C2', 'C3', 'C4', 'E9', 'E10', 'G6'];
  const v = view(
    names.map((name) => [name, Shot.HIT]),
    [ship('cruiser', 'C2', 'C3', 'C4'), ship('destroyer', 'E9', 'E10')],
  );
  assert.equal(info(v, 'E9').state, 'Hit · Destroyer sunk');
  assert.equal(info(v, 'G6').state, 'Hit');
  assert.equal(info(v, 'G7').near, 'Next to your hit at G6');
});

test('C5: each of the four neighbours counts, and a miss does not', () => {
  for (const name of ['D8', 'F8', 'E7', 'E9']) {
    assert.equal(info(view([[name, Shot.HIT]]), 'E8').near, `Next to your hit at ${name}`);
  }
  assert.equal(info(view([['E9', Shot.MISS]]), 'E8').near, 'No unsunk hit next to it');
});

test('C7: popupPlace stays inside a box smaller than the board', () => {
  const inBox = (name, box) => popupPlace(cellRect(at(name).x, at(name).y), BOARD, box, POP);
  assert.equal(inBox('A1', { width: 500, height: 520 }).left, 284);
  const low = inBox('J10', { width: 1000, height: 500 });
  assert.equal(low.top, 290);
  assert.equal(low.arrow, 199);
});

test('C7: popupPlace beside A1, J10, E5 and F5', () => {
  assert.deepEqual(place('A1'), { left: 374, top: 76, arrow: 71, flip: false });
  assert.deepEqual(place('J10'), { left: 434, top: 304, arrow: 185, flip: true });
  assert.deepEqual(place('E5'), { left: 526, top: 194, arrow: 105, flip: false });
  assert.deepEqual(place('F5'), { left: 282, top: 194, arrow: 105, flip: true });
});

test('C8: popupPlace never covers its cell or leaves the box', () => {
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const name = cellName(x, y);
      const cell = cellRect(x, y);
      const { left, top, arrow } = popupPlace(cell, BOARD, BOX, POP);
      const overlaps = left < cell.left + cell.width && left + POP.width > cell.left
        && top < cell.top + cell.height && top + POP.height > cell.top;
      assert.ok(!overlaps, `${name}: covers its cell`);
      assert.ok(left >= 0 && left + POP.width <= BOX.width, `${name}: outside the box sideways`);
      assert.ok(top >= 0 && top + POP.height <= BOX.height, `${name}: outside the box vertically`);
      assert.ok(arrow >= 0 && arrow <= POP.height, `${name}: arrow off the popup`);
    }
  }
});
