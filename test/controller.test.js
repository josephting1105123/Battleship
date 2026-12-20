import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../src/engine/rng.js';
import { SIZE, Shot, randomFleet, shipCells } from '../src/engine/rules.js';
import { createSession } from '../src/game/controller.js';

const fleetFor = (seed) => randomFleet(makeRng(seed));

/** Human (seat 0) fires at the first untried enemy cell; computer replies. */
function playCpuToEnd(session) {
  let guard = 0;
  while (session.phase === 'battle') {
    assert.ok(guard++ < 400, 'game did not finish');
    const v = session.view(0);
    if (v.turn === 0) {
      const idx = v.enemy.shots.findIndex((s) => s === Shot.NONE);
      const r = session.fire(0, idx % SIZE, Math.floor(idx / SIZE));
      assert.equal(r.error, undefined);
    } else {
      const r = session.cpuMove();
      assert.equal(r.error, undefined);
      assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y));
    }
  }
}

test('cpu flow: setFleet starts the battle and the game runs to a winner', () => {
  const s = createSession({ mode: 'cpu', skill: 'officer', seed: 7 });
  assert.equal(s.phase, 'place0');
  assert.deepEqual(s.setFleet(0, fleetFor(1)), { ok: true });
  assert.equal(s.phase, 'battle');
  assert.ok(s.fleets[1], 'computer fleet placed');
  playCpuToEnd(s);
  assert.equal(s.phase, 'over');
  const v = s.view(0);
  assert.notEqual(v.winner, null);
  assert.ok(v.enemy.ships, 'enemy fleet revealed at the end');
  assert.equal(s.fire(0, 0, 0).error, 'game over');
});

test('cpu mode: cpuMove refuses on the human turn', () => {
  const s = createSession({ mode: 'cpu', seed: 3 });
  assert.ok(s.cpuMove().error, 'not started');
  s.setFleet(0, fleetFor(2));
  assert.ok(s.cpuMove().error, 'seat 0 to move');
});

test('local flow: place0 -> place1 -> battle', () => {
  const s = createSession({ mode: 'local', seed: 5 });
  assert.equal(s.phase, 'place0');
  assert.equal(s.setFleet(1, fleetFor(1)).ok, false, 'seat 1 cannot place first');
  assert.deepEqual(s.setFleet(0, fleetFor(1)), { ok: true });
  assert.equal(s.phase, 'place1');
  assert.equal(s.setFleet(0, fleetFor(3)).ok, false, 'seat 0 cannot place twice');
  assert.deepEqual(s.setFleet(1, fleetFor(2)), { ok: true });
  assert.equal(s.phase, 'battle');
  assert.equal(s.view(0).turn, 0);
  assert.ok(s.cpuMove().error, 'no computer in local mode');
});

test('invalid fleet is rejected with a reason and the phase does not move', () => {
  const s = createSession({ mode: 'cpu', seed: 1 });
  const bad = fleetFor(1).map((p) => ({ ...p }));
  bad[1] = { ...bad[0] }; // duplicate / overlapping ship
  const r = s.setFleet(0, bad);
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, 'string');
  assert.equal(s.setFleet(0, []).ok, false);
  assert.equal(s.setFleet(0, null).ok, false);
  assert.equal(s.phase, 'place0');
  assert.equal(s.match, null);
});

test('firing out of turn returns an error and changes nothing', () => {
  const s = createSession({ mode: 'local', seed: 9 });
  s.setFleet(0, fleetFor(1));
  s.setFleet(1, fleetFor(2));
  const before = s.view(0);
  assert.equal(s.fire(1, 0, 0).error, 'not your turn');
  assert.equal(s.log.length, 0);
  assert.deepEqual(s.stats, [{ shots: 0, hits: 0 }, { shots: 0, hits: 0 }]);
  assert.deepEqual(s.view(0).enemy.shots, before.enemy.shots);
  assert.equal(s.fire(0, 3, 3).error, undefined);
  assert.equal(s.fire(1, 3, 3).error, undefined);
  assert.equal(s.fire(0, 3, 3).error, 'already fired there');
  assert.equal(s.fire(0, 11, 3).error, 'bad cell');
});

test('stats and log match the shots that were fired', () => {
  const s = createSession({ mode: 'cpu', skill: 'recruit', seed: 11 });
  s.setFleet(0, fleetFor(4));
  playCpuToEnd(s);
  const bySeat = [0, 1].map((seat) => s.log.filter((e) => e.seat === seat));
  for (const seat of [0, 1]) {
    assert.equal(s.stats[seat].shots, bySeat[seat].length);
    assert.equal(s.stats[seat].hits, bySeat[seat].filter((e) => e.result !== 'miss').length);
  }
  assert.equal(s.log.length, s.match.shots);
  assert.equal(s.view(1).log.length, s.log.length);
  const last = s.log[s.log.length - 1];
  assert.equal(last.result, 'sunk');
  assert.ok(last.shipId);
});

test('fire result carries the cell name and winner', () => {
  const s = createSession({ mode: 'local', seed: 2 });
  s.setFleet(0, fleetFor(1));
  s.setFleet(1, fleetFor(2));
  const r = s.fire(0, 2, 3);
  assert.equal(r.cell, 'C4');
  assert.ok(['miss', 'hit', 'sunk'].includes(r.result));
  assert.equal(r.winner, null);
});

test('hitShipOnOwnBoard finds the player ship at a cell', () => {
  const s = createSession({ mode: 'cpu', seed: 6 });
  const fleet = fleetFor(8);
  assert.equal(s.hitShipOnOwnBoard(0, 0, 0), null, 'no match yet');
  s.setFleet(0, fleet);
  const p = fleet.find((q) => q.id === 'cruiser');
  for (const c of shipCells(p)) assert.equal(s.hitShipOnOwnBoard(0, c.x, c.y), 'cruiser');
  const occupied = new Set(fleet.flatMap((q) => shipCells(q).map((c) => c.y * SIZE + c.x)));
  const free = [...Array(SIZE * SIZE).keys()].find((i) => !occupied.has(i));
  assert.equal(s.hitShipOnOwnBoard(0, free % SIZE, Math.floor(free / SIZE)), null);
});

test('rematch resets the phase and keeps mode and skill', () => {
  const s = createSession({ mode: 'cpu', skill: 'admiral', seed: 21 });
  s.setFleet(0, fleetFor(1));
  s.fire(0, 0, 0);
  const r = s.rematch();
  assert.notEqual(r, s);
  assert.equal(r.phase, 'place0');
  assert.equal(r.skill, 'admiral');
  assert.equal(r.mode, 'cpu');
  assert.equal(r.log.length, 0);
  assert.equal(r.match, null);
  assert.deepEqual(r.stats, [{ shots: 0, hits: 0 }, { shots: 0, hits: 0 }]);
  const twin = createSession({ mode: 'cpu', skill: 'admiral', seed: 21 });
  twin.setFleet(0, fleetFor(1));
  twin.fire(0, 0, 0);
  assert.equal(twin.rematch().seed, r.seed, 'deterministic');
});

test('bad mode throws and bad skill falls back to officer', () => {
  assert.throws(() => createSession({ mode: 'online' }));
  assert.equal(createSession({ mode: 'cpu', skill: 'nonsense' }).skill, 'officer');
});

test('view before the match exists carries phase, log and stats only', () => {
  const s = createSession({ mode: 'local', seed: 4 });
  const v = s.view(0);
  assert.equal(v.phase, 'place0');
  assert.deepEqual(v.log, []);
  assert.equal(v.mode, 'local');
  assert.equal(v.own, undefined);
});

/** Both seats fire at the first untried cell until someone wins. */
function playLocalToEnd(session) {
  let guard = 0;
  while (session.phase === 'battle') {
    assert.ok(guard++ < 400, 'game did not finish');
    const seat = session.view(0).turn;
    const v = session.view(seat);
    const idx = v.enemy.shots.findIndex((x) => x === Shot.NONE);
    assert.equal(session.fire(seat, idx % SIZE, Math.floor(idx / SIZE)).error, undefined);
  }
}

test('enemy fleet stays hidden during battle in both modes', () => {
  const cpu = createSession({ mode: 'cpu', seed: 1 });
  cpu.setFleet(0, fleetFor(1));
  assert.equal(cpu.view(0).enemy.ships, undefined);

  const local = createSession({ mode: 'local', seed: 1 });
  local.setFleet(0, fleetFor(1));
  local.setFleet(1, fleetFor(2));
  local.fire(0, 0, 0);
  assert.equal(local.view(0).enemy.ships, undefined);
  assert.equal(local.view(1).enemy.ships, undefined);
});

test('local game to over: winner, per-seat stats, rematch keeps mode', () => {
  const s = createSession({ mode: 'local', skill: 'recruit', seed: 12 });
  s.setFleet(0, fleetFor(1));
  s.setFleet(1, fleetFor(2));
  playLocalToEnd(s);
  assert.equal(s.phase, 'over');
  const winner = s.view(0).winner;
  assert.ok(winner === 0 || winner === 1);
  assert.equal(s.log[s.log.length - 1].seat, winner);
  for (const seat of [0, 1]) {
    const mine = s.log.filter((e) => e.seat === seat);
    assert.equal(s.stats[seat].shots, mine.length);
    assert.equal(s.stats[seat].hits, mine.filter((e) => e.result !== 'miss').length);
  }
  assert.equal(s.stats[winner].hits, 17, 'winner sank every ship cell');
  const r = s.rematch();
  assert.equal(r.phase, 'place0');
  assert.equal(r.mode, 'local');
  assert.equal(r.skill, 'recruit');
});

test('after over: no more shots, computer moves or fleet changes', () => {
  const s = createSession({ mode: 'cpu', seed: 8 });
  s.setFleet(0, fleetFor(3));
  playCpuToEnd(s);
  const logLength = s.log.length;
  const stats = JSON.stringify(s.stats);
  assert.ok(s.cpuMove().error);
  assert.equal(s.fire(0, 0, 0).error, 'game over');
  assert.equal(s.fire(1, 0, 0).error, 'game over');
  assert.equal(s.setFleet(0, fleetFor(4)).ok, false);
  assert.equal(s.log.length, logLength);
  assert.equal(JSON.stringify(s.stats), stats);
  assert.equal(s.phase, 'over');
});

test('setFleet after the battle starts is refused and changes nothing', () => {
  const local = createSession({ mode: 'local', seed: 2 });
  local.setFleet(0, fleetFor(1));
  local.setFleet(1, fleetFor(2));
  const before = JSON.stringify(local.fleets);
  assert.equal(local.setFleet(0, fleetFor(5)).ok, false);
  assert.equal(local.setFleet(1, fleetFor(6)).ok, false);
  assert.equal(JSON.stringify(local.fleets), before);
  assert.equal(local.phase, 'battle');
});

test('setFleet copies its input', () => {
  const s = createSession({ mode: 'cpu', seed: 3 });
  const fleet = fleetFor(1);
  const snapshot = JSON.parse(JSON.stringify(fleet));
  s.setFleet(0, fleet);
  for (const p of fleet) { p.x = 9; p.y = 9; p.dir = 'v'; }
  fleet.length = 0;
  assert.deepEqual(s.fleets[0], snapshot);
  const ship = snapshot.find((p) => p.id === 'cruiser');
  assert.equal(s.hitShipOnOwnBoard(0, ship.x, ship.y), 'cruiser');
});
