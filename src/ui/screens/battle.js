import {
  h, announce, contentBox, isPortrait, onResize, reducedMotion, vibrate, makeToken, EASE,
} from '../dom.js';
import { createPlate, fitCell, plateSize, HEAD } from '../plate.js';
import { makeLeaveControl, chevron } from '../leave.js';
import { shipIcon, placementFromShip } from '../ships.js';
import { FLEET, SIZE, Shot, cellName } from '../../engine/rules.js';

const GAP = 8;
const SWING_MS = 280;
const nameOf = (id) => FLEET.find((f) => f.id === id).name;

/** params: {seat, pulse?: {x, y, by, result, shipId}} */
export function mount(root, { session, nav, params = {} }) {
  const seat = params.seat ?? 0;
  const cpu = session.mode === 'cpu';
  const token = makeToken();

  let cursor = null;
  let busy = false;
  let turn = 'player';
  let focus = 'enemy';
  let sheetOpen = false;
  let anims = [];
  let restoreFocus = false;
  let lastShot = null;

  const enemyName = cpu ? 'Enemy' : `Player ${2 - seat}`; // the opponent, as the current player sees them
  const enemy = createPlate({ interactive: true, name: 'Enemy waters', title: cpu ? 'Enemy waters' : `${enemyName}'s waters` });
  const own = createPlate({ name: 'Your fleet', title: 'Your fleet' });
  enemy.el.classList.add('plate-enemy');
  own.el.classList.add('plate-own');

  // ---- chrome -----------------------------------------------------------
  const word1 = h('span', null, 'YOUR');
  const word2 = h('span', null, 'SHOT');
  const strip = h('header', { class: 'strip' }, h('div', { class: 'strip-text' }, word1, ' ', word2));
  const leave = makeLeaveControl({ confirm: true, onLeave: () => nav.lobby() });
  const leaveBtn = leave.el;
  const status = h('p', { class: 'status' }, 'Tap a cell to aim');
  const logTab = h('button', {
    type: 'button', class: 'log-tab', 'aria-expanded': 'false', onclick: () => toggleSheet(),
  }, 'Log', chevron('up'));
  const fireBtn = h('button', { type: 'button', class: 'fire', disabled: true, onclick: onFire }, 'Fire');
  const foot = h('div', { class: 'foot' }, h('div', { class: 'foot-left' }, status, logTab), fireBtn);

  const tallyRows = new Map();
  const tallyHead = h('p', { class: 'tally-head' });
  const tally = h('div', { class: 'tally', role: 'group', 'aria-label': `${enemyName} fleet` },
    tallyHead,
    h('ul', { class: 'tally-list' }, FLEET.map((f) => {
      const note = h('span', { class: 'sr-only' });
      const li = h('li', { class: 'tally-row' }, shipIcon(f.id), h('span', { class: 'tally-name' }, f.name), note);
      tallyRows.set(f.id, { li, note });
      return li;
    })));

  const sheetList = h('ol', { class: 'sheet-list' });
  const sheetTab = h('button', {
    type: 'button', class: 'sheet-tab', onclick: () => toggleSheet(false),
  }, 'Log', chevron('down'));
  const sheet = h('div', { class: 'sheet', 'aria-hidden': 'true' }, sheetTab, sheetList);

  const el = h('section', { class: 'screen battle', 'data-turn': 'player', 'data-focus': 'enemy' },
    h('div', { class: 'mid' }, leaveBtn, strip, tally, foot),
    enemy.el, own.el, sheet);
  root.append(el);

  // ---- layout -----------------------------------------------------------
  function applyClasses() {
    const portrait = isPortrait();
    el.dataset.focus = focus;
    const enemyMain = !portrait || focus === 'enemy';
    const ownMain = !portrait || focus === 'own';
    enemy.setMain(enemyMain);
    enemy.setCompact(!enemyMain);
    own.setMain(ownMain);
    own.setCompact(!ownMain);
  }

  function layout() {
    anims.forEach((a) => a.cancel());
    anims = [];
    const box = contentBox(el);
    let a;
    let b;
    if (isPortrait()) {
      const free = box.h - strip.offsetHeight - foot.offsetHeight - GAP * 3;
      const roomW = box.w - 12 - 130; // keep room for the tally beside the small plate
      let found = false;
      for (a = 44; a >= 14 && !found; a--) {
        const main = plateSize(a, false, HEAD);
        if (main.w > box.w) continue;
        const cap = Math.floor(a * 0.65);
        const minB = Math.max(8, Math.floor(a * 0.45));
        for (let k = cap; k >= minB; k--) {
          const small = plateSize(k, true, HEAD);
          if (main.h + small.h <= free && small.w <= roomW) { b = k; found = true; break; }
        }
        if (found) break;
      }
      if (!found) { a = 14; b = 8; }
      el.style.setProperty('--small-w', `${plateSize(b, true, HEAD).w}px`);
    } else {
      const mid = Math.round(Math.min(190, Math.max(150, box.w * 0.24)));
      a = fitCell((box.w - mid - GAP * 3) / 2, box.h, false, 12, 56, HEAD);
      b = a;
      el.style.setProperty('--mid', `${mid}px`);
    }
    el.style.setProperty('--cell-a', `${a}px`);
    el.style.setProperty('--cell-b', `${b}px`);
    applyClasses();
  }

  function flip(node, first, last) {
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    const sx = first.width / last.width;
    const sy = first.height / last.height;
    const anim = node.animate([
      { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transformOrigin: 'top left', transform: 'none' },
    ], { duration: SWING_MS, easing: EASE });
    return anim;
  }

  /** Move the full-size slot to the named plate ('own' | 'enemy'). */
  async function swingTo(target) {
    if (focus === target) return;
    if (reducedMotion() || !isPortrait()) {
      focus = target;
      applyClasses();
      return;
    }
    const f1 = own.el.getBoundingClientRect();
    const f2 = enemy.el.getBoundingClientRect();
    focus = target;
    applyClasses();
    const l1 = own.el.getBoundingClientRect();
    const l2 = enemy.el.getBoundingClientRect();
    anims = [flip(own.el, f1, l1), flip(enemy.el, f2, l2)];
    await Promise.all(anims.map((anim) => anim.finished.catch(() => {})));
    anims = [];
  }

  // ---- state helpers ----------------------------------------------------
  const canAim = () => turn === 'player' && !busy && session.phase === 'battle' && !token.cancelled;

  function refreshInput() {
    const aim = canAim();
    const armed = aim && cursor !== null;
    fireBtn.disabled = !armed;
    fireBtn.classList.toggle('armed', armed);
    const wasDisabled = enemy.el.classList.contains('is-disabled');
    if (!aim && !wasDisabled) restoreFocus = focusIsOurs();
    enemy.setDisabled(!aim);
    if (aim && wasDisabled && restoreFocus && !token.cancelled) {
      restoreFocus = false;
      // Only when focus is on the page body, the Fire button or the enemy grid.
      if (focusIsOurs()) {
        const at = cursor ?? lastShot ?? { x: 0, y: 0 };
        enemy.focusCell(at.x, at.y);
      }
    }
  }

  /** True when focus is on <body> (it drops there when a control is disabled), Fire, or the enemy grid. Leave, Log and the sheet keep their focus. */
  function focusIsOurs() {
    const active = document.activeElement;
    if (!active || active === document.body) return true;
    return active === fireBtn || enemy.grid.contains(active);
  }

  function setTurn(next) {
    turn = next;
    el.dataset.turn = next;
    word1.textContent = next === 'player' ? 'YOUR' : 'ENEMY';
    word2.textContent = next === 'player' ? 'SHOT' : 'FIRING';
    refreshInput();
  }

  function setStatus(text) {
    status.textContent = text;
  }

  function say(text) {
    if (!token.cancelled) announce(text);
  }

  function syncEnemy(fresh = -1) {
    const v = session.view(seat);
    enemy.setShots(v.enemy.shots, fresh);
    enemy.setSunk(v.enemy.sunk);
    const sunk = new Set(v.enemy.sunk.map((e) => e.id));
    tallyHead.textContent = `${enemyName.toUpperCase()} · ${FLEET.length - sunk.size} LEFT`;
    tallyRows.forEach(({ li, note }, id) => {
      const isSunk = sunk.has(id);
      li.classList.toggle('sunk', isSunk);
      note.textContent = isSunk ? ', sunk' : '';
    });
  }

  function syncOwn(fresh = -1) {
    const v = session.view(seat);
    own.setShots(v.own.shots, fresh);
    own.setSunk(v.own.ships.filter((sh) => sh.hits >= sh.length).map((sh) => ({ id: sh.id, cells: sh.cells })));
  }

  /** Own shot: "C4 · MISS" / "C4 · HIT" / "C4 · CRUISER SUNK". */
  function ownShotText(cell, r, shipId) {
    return r === 'sunk' ? `${cell} · ${nameOf(shipId).toUpperCase()} SUNK` : `${cell} · ${r.toUpperCase()}`;
  }

  function ownShotSpeech(cell, r, shipId) {
    return r === 'sunk' ? `${cell}, ${nameOf(shipId)} sunk` : `${cell}, ${r}`;
  }

  /** The other side's shot at me, as status text and as speech. */
  function incoming(by, x, y, r, shipId) {
    const cell = cellName(x, y);
    const hitId = r === 'sunk' ? shipId : (r === 'hit' ? session.hitShipOnOwnBoard(seat, x, y) : null);
    const who = cpu ? 'Computer' : `Player ${by + 1}`;
    let text;
    let speech;
    if (cpu) {
      if (r === 'miss') text = `${cell} · ENEMY MISSED`;
      else if (r === 'hit') text = `${cell} · ENEMY HIT YOUR ${nameOf(hitId).toUpperCase()}`;
      else text = `${cell} · YOUR ${nameOf(hitId).toUpperCase()} SUNK`;
    } else {
      text = `${who} fired at ${cell} · ${r === 'sunk' ? `YOUR ${nameOf(hitId).toUpperCase()} SUNK` : r.toUpperCase()}`;
    }
    if (r === 'miss') speech = `${who} fired at ${cell}, miss`;
    else if (r === 'hit') speech = `${who} fired at ${cell}, hit your ${nameOf(hitId)}`;
    else speech = `${who} fired at ${cell}, sunk your ${nameOf(hitId)}`;
    return { text, speech };
  }

  function haptic(r) {
    if (r === 'sunk') vibrate([30, 40, 60]);
    else if (r === 'hit') vibrate(20);
  }

  // ---- log sheet --------------------------------------------------------
  function logRow(e) {
    const mine = e.seat === seat;
    const who = cpu ? (mine ? 'You' : 'Computer') : `P${e.seat + 1}`;
    let what;
    if (e.result === 'miss') what = 'Miss';
    else if (mine) what = e.result === 'sunk' ? `${nameOf(e.shipId)} sunk` : 'Hit';
    else {
      const id = e.result === 'sunk' ? e.shipId : session.hitShipOnOwnBoard(seat, e.x, e.y);
      what = e.result === 'sunk' ? `Your ${nameOf(id)} sunk` : `Hit · your ${nameOf(id)}`;
    }
    return h('li', { class: `log-row ${e.result}${mine ? ' mine' : ''}` },
      h('span', { class: 'log-who' }, who),
      h('span', { class: 'log-cell' }, cellName(e.x, e.y)),
      h('span', { class: 'log-what' }, what));
  }

  function renderLog() {
    const entries = session.view(seat).log;
    sheetList.replaceChildren(...entries.slice().reverse().map(logRow));
    if (!entries.length) sheetList.replaceChildren(h('li', { class: 'log-empty' }, 'No shots yet'));
  }

  function toggleSheet(force) {
    sheetOpen = force ?? !sheetOpen;
    sheet.classList.toggle('open', sheetOpen);
    sheet.setAttribute('aria-hidden', String(!sheetOpen));
    logTab.setAttribute('aria-expanded', String(sheetOpen));
    if (sheetOpen) renderLog();
  }

  const onOutside = (event) => {
    if (sheetOpen && !sheet.contains(event.target) && !logTab.contains(event.target)) toggleSheet(false);
  };
  document.addEventListener('pointerdown', onOutside);

  // ---- input ------------------------------------------------------------
  function aim(x, y) {
    if (!canAim() || enemy.stateAt(x, y) !== Shot.NONE) return false;
    cursor = { x, y };
    enemy.setCursor(x, y);
    setStatus(`${cellName(x, y)} · Ready to fire`);
    announce(`${cellName(x, y)}, aimed`);
    refreshInput();
    return true;
  }

  enemy.onCell((x, y) => { aim(x, y); });

  enemy.grid.addEventListener('keydown', (event) => {
    const cell = event.target.closest?.('.cell');
    if (!cell) return;
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (step) {
      event.preventDefault();
      if (!canAim()) return;
      const nx = Math.min(SIZE - 1, Math.max(0, x + step[0]));
      const ny = Math.min(SIZE - 1, Math.max(0, y + step[1]));
      enemy.focusCell(nx, ny);
      if (!aim(nx, ny)) {
        if (cursor) setStatus('Tap a cell to aim');
        cursor = null;
        enemy.setCursor(null);
        enemy.setFocusable(nx, ny);
        refreshInput();
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      // A held key must not fire the shot its first press just aimed.
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (cursor && cursor.x === x && cursor.y === y) {
        event.preventDefault();
        onFire();
      }
    }
  });

  async function onFire() {
    if (busy || !cursor || !canAim()) return;
    busy = true;
    const { x, y } = cursor;
    lastShot = { x, y };
    cursor = null;
    enemy.setCursor(null);
    refreshInput();

    const r = session.fire(seat, x, y);
    if (r.error) {
      busy = false;
      setStatus('Tap a cell to aim');
      refreshInput();
      return;
    }
    syncEnemy(y * SIZE + x);
    renderLog();
    setStatus(ownShotText(r.cell, r.result, r.shipId));
    say(ownShotSpeech(r.cell, r.result, r.shipId));
    haptic(r.result);

    if (r.winner !== null) {
      if (!(await token.sleep(900))) return;
      nav.result();
      return;
    }
    if (!cpu) {
      if (!(await token.sleep(700))) return;
      const next = 1 - seat;
      nav.cover(next, () => nav.battle(next, { pulse: { x, y, by: seat, result: r.result, shipId: r.shipId } }));
      return;
    }
    await enemyTurn();
  }

  async function enemyTurn() {
    setTurn('enemy');
    const portrait = isPortrait();
    if (!(await token.sleep(portrait ? 60 : 350))) return;

    const m = session.cpuMove();
    if (m.error) {
      setTurn('player');
      busy = false;
      refreshInput();
      return;
    }
    if (portrait) {
      await swingTo('own');
      if (token.cancelled) return;
    }
    syncOwn(m.y * SIZE + m.x);
    renderLog();
    const note = incoming(1, m.x, m.y, m.result, m.shipId);
    setStatus(note.text);
    say(note.speech);
    haptic(m.result);

    if (!(await token.sleep(180 + (portrait ? 550 : 450)))) return;
    if (m.winner !== null) {
      nav.result();
      return;
    }
    if (focus === 'own') {
      await swingTo('enemy');
      if (token.cancelled) return;
    }
    busy = false;
    setTurn('player');
  }

  // ---- start ------------------------------------------------------------
  layout();
  const v0 = session.view(seat);
  own.setShips(v0.own.ships.map(placementFromShip));
  syncOwn();
  syncEnemy();
  renderLog();
  setTurn('player');

  if (params.pulse) {
    const p = params.pulse;
    own.pulse(p.x, p.y);
    const note = incoming(p.by, p.x, p.y, p.result, p.shipId);
    setStatus(note.text);
    announce(note.speech);
  }

  const off = onResize(layout);

  return {
    destroy() {
      token.cancel();
      leave.destroy();
      anims.forEach((a) => a.cancel());
      anims = [];
      off();
      document.removeEventListener('pointerdown', onOutside);
    },
    /** Back gesture: ask "Leave game?" and stay, unless the game is already over. */
    onBack() {
      if (session.phase === 'over') return false;
      leave.arm();
      announce('Leave game? Go back again to leave.');
      return true;
    },
  };
}
