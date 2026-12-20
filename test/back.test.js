import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackGuard } from '../src/ui/back.js';

/** A window stand-in: a history stack whose back() lands on popstate only when flush() is called. */
function fakeWin(entries = [null]) {
  const stack = [...entries];
  let index = stack.length - 1;
  let pending = 0;
  const listeners = new Map(); // type -> Set of fns
  const win = {
    history: {
      get state() { return stack[index]; },
      pushState(state) { stack.splice(index + 1); stack.push(state); index++; },
      replaceState(state) { stack[index] = state; },
      back() { pending++; },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    fire(type, event = {}) { [...(listeners.get(type) ?? [])].forEach((fn) => fn(event)); },
    count(type) { return listeners.get(type)?.size ?? 0; },
    /** Deliver every queued history.back(). */
    flush() {
      while (pending > 0) {
        pending--;
        if (index === 0) continue; // nothing below: a real browser fires no popstate
        index--;
        win.fire('popstate', { state: stack[index] });
      }
    },
    /** The user presses Forward. */
    forward() {
      if (index >= stack.length - 1) return;
      index++;
      win.fire('popstate', { state: stack[index] });
    },
    get index() { return index; },
    /** The user presses Back. */
    userBack() { win.history.back(); win.flush(); },
    get length() { return stack.length; },
  };
  return win;
}

function setup(over = {}) {
  const win = fakeWin(over.entries);
  const st = { active: false, risk: false, asked: 0, block: true };
  const guard = createBackGuard({
    win,
    isActive: () => st.active,
    atRisk: () => st.risk,
    onBack: () => { st.asked++; if (!st.block) st.active = false; return st.block; },
  });
  return { win, st, guard };
}

test('enter twice pushes one entry', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  guard.enter();
  assert.equal(win.length, 2);
  assert.equal(win.history.state.salvo, 'game');
});

test('exit unwinds the entry and ignores its own popstate', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  st.active = false;
  guard.exit();
  win.flush();
  assert.equal(win.history.state, null);
  assert.equal(st.asked, 0);
});

test('a new game started while unwinding keeps its entry', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  st.active = false;
  guard.exit();
  st.active = true; // new game before the popstate arrives
  guard.enter();
  win.flush();
  assert.equal(win.history.state.salvo, 'game');
  assert.equal(st.asked, 0);
  assert.equal(win.length, 2);
});

test('several games in a row never stack entries', () => {
  const { win, st, guard } = setup();
  for (let i = 0; i < 4; i++) {
    st.active = true;
    guard.enter();
    st.active = false;
    guard.exit();
    win.flush();
  }
  assert.equal(win.history.state, null);
  assert.equal(win.length, 2); // the one slot is reused, never more than one entry above the lobby
});

test('a blocked Back re-pushes on the next gesture only, once', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  win.userBack();
  assert.equal(st.asked, 1);
  assert.equal(win.history.state, null); // not pushed inside popstate
  assert.equal(win.count('click'), 1);
  assert.equal(win.count('keydown'), 1);
  win.fire('click');
  assert.equal(win.history.state.salvo, 'game');
  assert.equal(win.length, 2);
  assert.equal(win.count('click'), 0);
  assert.equal(win.count('keydown'), 0);
  const after = win.length;
  win.fire('click');
  win.fire('keydown');
  assert.equal(win.length, after);
  // and a later Back asks again
  win.userBack();
  assert.equal(st.asked, 2);
});

test('Back that reaches the lobby does nothing more and drops beforeunload', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  assert.equal(win.count('beforeunload'), 1);
  st.block = false;
  win.userBack();
  assert.equal(st.asked, 1);
  assert.equal(win.count('beforeunload'), 0);
  assert.equal(win.count('click'), 0);
  assert.equal(win.history.state, null);
});

test('Back in the lobby is left alone', () => {
  const { win, st } = setup();
  win.userBack();
  assert.equal(st.asked, 0);
});

test('beforeunload only blocks when at risk', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  const calm = { preventDefault() { this.stopped = true; }, returnValue: undefined };
  st.risk = false;
  win.fire('beforeunload', calm);
  assert.equal(calm.stopped, undefined);
  assert.equal(calm.returnValue, undefined);
  const risky = { preventDefault() { this.stopped = true; }, returnValue: undefined };
  st.risk = true;
  win.fire('beforeunload', risky);
  assert.equal(risky.stopped, true);
  assert.equal(risky.returnValue, '');
});

test('listeners are removed after exit', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  win.userBack(); // arms the gesture listeners
  assert.equal(win.count('click'), 1);
  st.active = false;
  guard.exit();
  assert.equal(win.count('beforeunload'), 0);
  assert.equal(win.count('click'), 0);
  assert.equal(win.count('keydown'), 0);
});

test('a reload mid-game: the startup exit() unwinds the stale entry', () => {
  const { win, st, guard } = setup({ entries: [null, { salvo: 'game' }] });
  assert.equal(win.index, 1);
  guard.exit(); // main.js calls nav.lobby() at startup
  win.flush();
  assert.equal(win.history.state, null);
  assert.equal(win.index, 0);
  assert.equal(st.asked, 0);
});

test('pointerup alone restores the entry, and a click after it pushes nothing more', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  win.userBack();
  assert.equal(win.count('pointerup'), 1);
  win.fire('pointerup');
  assert.equal(win.history.state.salvo, 'game');
  assert.equal(win.length, 2);
  assert.equal(win.count('pointerup'), 0);
  win.fire('click');
  assert.equal(win.length, 2);
});

test('Forward onto our entry during a game is not treated as Back', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  win.userBack();
  assert.equal(st.asked, 1);
  win.forward();
  assert.equal(st.asked, 1);
  assert.equal(win.history.state.salvo, 'game');
  assert.equal(win.count('click'), 0);
});

test('Forward from the lobby onto our entry unwinds it and starts nothing', () => {
  const { win, st, guard } = setup();
  st.active = true;
  guard.enter();
  st.active = false;
  guard.exit();
  win.flush();
  assert.equal(win.index, 0);
  win.forward();
  win.flush();
  assert.equal(win.index, 0);
  assert.equal(win.history.state, null);
  assert.equal(st.asked, 0);
});

test('a second exit() while unwinding does not go back twice', () => {
  const { win, st, guard } = setup({ entries: ['page', null] });
  st.active = true;
  guard.enter();
  st.active = false;
  guard.exit();
  guard.exit();
  win.flush();
  assert.equal(win.index, 1); // stops at the base, not the page below it
});

test('Back that reaches the lobby after a blocked Back drops every gesture listener', () => {
  const { win, st, guard } = setup({ entries: [null, null] });
  st.active = true;
  guard.enter();
  win.userBack(); // blocked: armed
  assert.equal(win.count('click'), 1);
  assert.equal(win.count('pointerup'), 1);
  st.block = false;
  win.userBack(); // reaches the lobby
  assert.equal(st.asked, 2);
  assert.equal(win.count('click'), 0);
  assert.equal(win.count('keydown'), 0);
  assert.equal(win.count('pointerup'), 0);
  assert.equal(win.count('beforeunload'), 0);
});
