import {
  h, announce, contentBox, hasMouse, isDesktop, isPortrait, onResize, reducedMotion, tapWord, vibrate, makeToken, EASE,
} from '../dom.js';
import { createPlate, battleSizes, plateSize, HEAD, HEAD_DESKTOP } from '../plate.js';
import { makeLeaveControl, chevron } from '../leave.js';
import { shipIcon, placementFromShip } from '../ships.js';
import { createPopup, squareInfo } from '../popup.js';
import { FLEET, SIZE, Shot, cellName } from '../../engine/rules.js';

const GAP = 8;
const SWING_MS = 280;
const nameOf = (id) => FLEET.find((f) => f.id === id).name;

/** Whether a click on (x, y) fires: only a real mouse click (detail 0 is the keyboard's) on the aimed cell. */
export function firesOnClick(cursor, x, y, detail, mouse) {
  return mouse && detail > 0 && cursor !== null && cursor.x === x && cursor.y === y;
}

/** params: {seat, pulse?: {x, y, by, result, shipId}} */
export function mount(root, { session, nav, params = {} }) {
  const seat = params.seat ?? 0;
  const cpu = session.mode === 'cpu';
  const online = session.mode === 'online';
  const token = makeToken();

  let cursor = null;
  // Desktop only: a fired square whose popup is open. Never set together with cursor.
  let inspect = null;
  // What the last press came from: a laptop can have both a mouse and a touchscreen.
  let mouseInput = hasMouse();
  let busy = false;
  let turn = 'player';
  let focus = 'enemy';
  let sheetOpen = false;
  let anims = [];
  let restoreFocus = false;
  let lastShot = null;
  // Online only: my own socket, and the status line that replaces the turn text while either side is away.
  let connLost = session.connection === 'lost';
  let gone = session.connection === 'gone';
  let overriding = false;
  let ticker = 0;
  let chain = Promise.resolve(); // state events play one at a time, in order
  let offs = [];

  // The opponent, as the current player sees them.
  const enemyName = online ? 'Opponent' : (cpu ? 'Enemy' : `Player ${2 - seat}`);
  const enemy = createPlate({
    interactive: true,
    name: online ? 'Opponent waters' : 'Enemy waters',
    title: cpu ? 'Enemy waters' : `${enemyName}'s waters`,
  });
  const own = createPlate({ name: 'Your fleet', title: 'Your fleet' });
  enemy.el.classList.add('plate-enemy');
  own.el.classList.add('plate-own');

  // ---- chrome -----------------------------------------------------------
  const word1 = h('span', null, 'YOUR');
  const word2 = h('span', null, 'SHOT');
  const strip = h('header', { class: 'strip' }, h('div', { class: 'strip-text' }, word1, ' ', word2));
  const leave = makeLeaveControl({ confirm: true, onLeave: () => nav.lobby() });
  const leaveBtn = leave.el;
  const status = h('p', { class: 'status' }, `${tapWord()} a cell to aim`);
  const logTab = h('button', {
    type: 'button', class: 'log-tab', 'aria-expanded': 'false', onclick: () => toggleSheet(),
  }, 'Log', chevron('up'));
  const fireBtn = h('button', { type: 'button', class: 'fire', disabled: true, onclick: onFire }, 'Fire');
  const menuBtn = h('button', { type: 'button', class: 'btn menu-btn', onclick: () => nav.lobby() }, 'Back to menu');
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

  const midCol = h('div', { class: 'mid' }, leaveBtn, strip, tally, foot);
  const popup = createPopup({ onFire });
  // The popup follows the enemy board so Tab goes from the grid to its Fire button.
  const el = h('section', { class: 'screen battle', 'data-turn': 'player', 'data-focus': 'enemy' },
    midCol, enemy.el, popup.el, own.el, sheet);
  root.append(el);
  // A Fire button that a media query has just hidden is already blurred when layout() runs.
  let fireHadFocus = false;
  el.addEventListener('focusin', (event) => {
    fireHadFocus = event.target === fireBtn || event.target === popup.fireBtn;
  });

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
    // Desktop shows the log as a panel in the right column (its parent stays .mid) with the status
    // under its title (Fire is in the square popup); elsewhere it is the bottom sheet and .foot
    // stays in .mid.
    const desktop = isDesktop();
    const logHome = desktop ? midCol : el;
    const footHome = desktop ? sheet : midCol;
    let refocusFire = false;
    if (!desktop && inspect) {
      inspect = null;
      enemy.setCursor(null);
    }
    if (sheet.parentElement !== logHome || foot.parentElement !== footHome) {
      const active = document.activeElement;
      // Each layout has its own Fire button; the other one is focused once it is on show.
      refocusFire = active === fireBtn || active === popup.fireBtn
        || ((!active || active === document.body) && fireHadFocus);
      const inSheet = sheet.contains(active) && !foot.contains(active);
      // .foot moves first, so on phones it is out of the sheet and back at the end of .mid.
      footHome.append(foot);
      if (sheet.parentElement !== logHome) {
        logHome.append(sheet);
        sheetOpen = false;
        sheet.classList.remove('open');
        sheet.setAttribute('aria-hidden', String(!desktop));
        logTab.setAttribute('aria-expanded', 'false');
      }
      // The moves drop focus to <body>; give it back, or hand it to a control that is still on show.
      if (active === menuBtn) active.focus({ preventScroll: true });
      else if (inSheet || (desktop && active === logTab)) {
        (desktop ? leaveBtn : logTab).focus({ preventScroll: true });
      }
    }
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
    } else if (desktop) {
      const { cell, side, mini } = battleSizes(box.w, box.h, true);
      a = cell;
      b = mini;
      el.style.setProperty('--side', `${side}px`);
      el.style.setProperty('--plate-h', `${plateSize(cell, false, HEAD_DESKTOP).h}px`);
      el.style.setProperty('--mini-h', `${plateSize(mini, false, HEAD_DESKTOP).h}px`);
    } else {
      const { cell, mid } = battleSizes(box.w, box.h, false);
      a = cell;
      b = cell;
      el.style.setProperty('--mid', `${mid}px`);
    }
    el.style.setProperty('--cell-a', `${a}px`);
    el.style.setProperty('--cell-b', `${b}px`);
    applyClasses();
    syncPopup();
    const fire = desktop ? popup.fireBtn : fireBtn;
    if (refocusFire && !fire.disabled) fire.focus({ preventScroll: true });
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
  const canAim = () => turn === 'player' && !busy && session.phase === 'battle' && !token.cancelled && !connLost && !gone;

  function refreshInput() {
    const aim = canAim();
    const armed = aim && cursor !== null;
    for (const btn of [fireBtn, popup.fireBtn]) {
      btn.disabled = !armed;
      btn.classList.toggle('armed', armed);
    }
    const wasDisabled = enemy.el.classList.contains('is-disabled');
    if (!aim && !wasDisabled) restoreFocus = focusIsOurs();
    enemy.setDisabled(!aim);
    if (aim && wasDisabled && restoreFocus && !token.cancelled) {
      restoreFocus = false;
      // Only when focus is on the page body, a Fire button or the enemy grid.
      if (focusIsOurs()) {
        const at = cursor ?? lastShot ?? { x: 0, y: 0 };
        enemy.focusCell(at.x, at.y);
      }
    }
    syncPopup();
  }

  /** Desktop: show the popup beside the aimed or inspected square, or hide it. */
  function syncPopup() {
    const at = cursor ?? inspect;
    if (!at || !isDesktop() || !canAim()) {
      popup.hide();
      return;
    }
    popup.show(infoFor(at.x, at.y), cursor !== null);
    popup.place(enemy.cellEl(at.x, at.y), enemy.el, el);
  }

  function infoFor(x, y) {
    const v = session.view(seat);
    return squareInfo({ shots: v.enemy.shots, sunk: v.enemy.sunk, log: v.log }, seat, x, y);
  }

  /** True when focus is on <body> (it drops there when a control is disabled), a Fire button, or the enemy grid. Leave, Log and the sheet keep their focus. */
  function focusIsOurs() {
    const active = document.activeElement;
    if (!active || active === document.body) return true;
    return active === fireBtn || active === popup.fireBtn || enemy.grid.contains(active);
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
    const who = online ? 'Opponent' : (cpu ? 'Computer' : `Player ${by + 1}`);
    const foe = online ? 'OPPONENT' : 'ENEMY';
    let text;
    let speech;
    if (cpu || online) {
      if (r === 'miss') text = `${cell} · ${foe} MISSED`;
      else if (r === 'hit') text = `${cell} · ${foe} HIT YOUR ${nameOf(hitId).toUpperCase()}`;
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
    const who = online ? (mine ? 'You' : 'Opp') : (cpu ? (mine ? 'You' : 'Computer') : `P${e.seat + 1}`);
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
    if (sheet.parentElement === midCol) return; // desktop: the log is always on show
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
  const aimedStatus = (x, y) => `${cellName(x, y)} · ${mouseInput ? 'Click again or Fire' : 'Ready to fire'}`;

  /** The status line with nothing aimed. An "away" line (the disconnect countdown) wins. */
  const restingStatus = () => overrideText() ?? `${tapWord()} a cell to aim`;

  function aim(x, y) {
    if (!canAim() || enemy.stateAt(x, y) !== Shot.NONE) return false;
    inspect = null;
    cursor = { x, y };
    enemy.setCursor(x, y);
    setStatus(aimedStatus(x, y));
    announce(`${cellName(x, y)}, aimed`);
    refreshInput();
    return true;
  }

  /** Desktop: open the popup on a square already fired on. */
  function inspectSquare(x, y) {
    cursor = null;
    inspect = { x, y };
    enemy.setInspect(x, y);
    setStatus(restingStatus());
    const info = infoFor(x, y);
    const state = info.state.startsWith('Hit · ') ? info.state.slice('Hit · '.length) : info.state.toLowerCase();
    announce(`${info.name}, ${state}, ${info.turn[0].toLowerCase()}${info.turn.slice(1)}`);
    refreshInput();
  }

  function closePopup() {
    cursor = null;
    inspect = null;
    enemy.setCursor(null);
    setStatus(restingStatus());
    refreshInput();
  }

  const onPressAway = (event) => {
    if (popup.open && !popup.el.contains(event.target) && !enemy.grid.contains(event.target)) closePopup();
  };
  const onEscape = (event) => {
    if (event.key !== 'Escape' || !popup.open) return;
    const at = cursor ?? inspect;
    const inPopup = popup.el.contains(document.activeElement);
    closePopup();
    if (inPopup) enemy.focusCell(at.x, at.y);
  };
  document.addEventListener('pointerdown', onPressAway);
  document.addEventListener('keydown', onEscape);

  enemy.grid.addEventListener('pointerdown', (event) => {
    if (event.button === 0) mouseInput = event.pointerType === 'mouse';
  });
  enemy.onCell((x, y, event) => {
    if (firesOnClick(cursor, x, y, event.detail, mouseInput)) onFire();
    else if (isDesktop() && canAim() && enemy.stateAt(x, y) !== Shot.NONE) inspectSquare(x, y);
    else aim(x, y);
  });

  enemy.grid.addEventListener('keydown', (event) => {
    const cell = event.target.closest?.('.cell');
    if (!cell) return;
    mouseInput = false; // keyboard aiming keeps the keyboard wording; a pointerdown sets it back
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
        if (isDesktop()) {
          inspectSquare(nx, ny);
          return;
        }
        if (cursor) setStatus(`${tapWord()} a cell to aim`);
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

  /** Draw my shot's result: the mark, the log, the status line, speech and a buzz. */
  function showOwnShot(x, y, cell, result, shipId) {
    syncEnemy(y * SIZE + x);
    renderLog();
    setStatus(ownShotText(cell, result, shipId));
    say(ownShotSpeech(cell, result, shipId));
    haptic(result);
  }

  async function onFire() {
    if (busy || !cursor || !canAim()) return;
    busy = true;
    const { x, y } = cursor;
    lastShot = { x, y };
    cursor = null;
    inspect = null;
    enemy.setCursor(null);
    refreshInput();

    const r = session.fire(seat, x, y);
    if (r.error) {
      busy = false;
      setStatus(`${tapWord()} a cell to aim`);
      refreshInput();
      return;
    }
    if (r.pending) {
      // Online: busy stays on until the server's answer arrives as a state event.
      setStatus(`${cellName(x, y)} · Firing`);
      return;
    }
    showOwnShot(x, y, r.cell, r.result, r.shipId);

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
    if (!(await showIncoming(m, portrait))) return;
    busy = false;
    setTurn('player');
  }

  /**
   * Draw the other side's shot at me. Shared by the computer and the online opponent.
   * Resolves false when the screen went away or the game ended; true when play goes on.
   */
  async function showIncoming(m, portrait = isPortrait()) {
    if (portrait) {
      await swingTo('own');
      if (token.cancelled) return false;
    }
    syncOwn(m.y * SIZE + m.x);
    renderLog();
    const note = incoming(1, m.x, m.y, m.result, m.shipId);
    setStatus(note.text);
    say(note.speech);
    haptic(m.result);

    if (!(await token.sleep(180 + (portrait ? 550 : 450)))) return false;
    if (m.winner !== null) {
      nav.result();
      return false;
    }
    if (focus === 'own') {
      await swingTo('enemy');
      if (token.cancelled) return false;
    }
    return true;
  }

  // ---- online ------------------------------------------------------------
  const opponentAway = () => online && session.phase === 'battle' && !session.opponent.connected && session.holdUntil !== null;

  function overrideText() {
    if (gone) return 'Connection lost';
    if (connLost) return 'Reconnecting…';
    if (opponentAway()) return `Opponent disconnected · ${Math.max(0, Math.ceil((session.holdUntil - Date.now()) / 1000))}s`;
    return null;
  }

  function restoreStatus() {
    if (turn === 'player') setStatus(cursor ? aimedStatus(cursor.x, cursor.y) : `${tapWord()} a cell to aim`);
    else setStatus('Waiting for opponent');
  }

  /** Show whichever "someone is away" line applies, or put the turn line back when none does. */
  function applyOverride() {
    if (token.cancelled) return;
    const text = overrideText();
    const countdown = text !== null && !gone && !connLost; // only the hold countdown needs a clock
    if (countdown && !ticker) ticker = setInterval(applyOverride, 1000);
    if (!countdown && ticker) {
      clearInterval(ticker);
      ticker = 0;
    }
    if (text === null) {
      if (overriding) {
        overriding = false;
        restoreStatus();
      }
      return;
    }
    overriding = true;
    setStatus(text);
    if (gone) showMenuButton();
  }

  function showMenuButton() {
    if (menuBtn.isConnected) return;
    fireBtn.replaceWith(menuBtn);
    announce('Connection lost');
  }

  /** Set who may shoot from the server's turn. The opponent's turn keeps input off through busy. */
  function applyTurn(serverTurn) {
    busy = serverTurn !== 0;
    setTurn(serverTurn === 0 ? 'player' : 'enemy');
  }

  /** Redraw everything from the session with no animation. */
  function resync() {
    const v = session.view(seat);
    syncOwn();
    syncEnemy();
    renderLog();
    if (cursor && enemy.stateAt(cursor.x, cursor.y) !== Shot.NONE) {
      cursor = null;
      enemy.setCursor(null);
    }
    if (inspect) {
      inspect = null;
      enemy.setCursor(null);
    }
    applyTurn(v.turn);
  }

  async function playState(shot, snap) {
    if (token.cancelled) return;
    if (!shot) {
      if (snap.next === 'over') nav.result(); // the opponent left or timed out
      else applyOverride();
      return;
    }
    if (shot.by === 0) {
      showOwnShot(shot.x, shot.y, cellName(shot.x, shot.y), shot.result, shot.shipId);
      if (snap.winner !== null) {
        if (!(await token.sleep(900))) return;
        nav.result();
        return;
      }
    } else if (!(await showIncoming({ x: shot.x, y: shot.y, result: shot.result, shipId: shot.shipId, winner: snap.winner }))) {
      return;
    }
    applyTurn(snap.turn);
    applyOverride();
  }

  function queue(job) {
    // A bug in a job must still surface, but must not stop the shots behind it.
    chain = chain.then(job).catch((e) => { queueMicrotask(() => { throw e; }); });
  }

  // ---- start ------------------------------------------------------------
  layout();
  const v0 = session.view(seat);
  own.setShips(v0.own.ships.map(placementFromShip));
  syncOwn();
  syncEnemy();
  renderLog();
  setTurn('player');

  if (online) {
    applyTurn(v0.turn);
    if (v0.turn !== 0) setStatus('Waiting for opponent');
    applyOverride();
    offs = [
      session.on('state', ({ next, shot }) => {
        if (token.cancelled) return;
        // Read the turn and winner now: by the time a queued shot plays, newer states may have replaced them.
        const snap = { next, turn: session.view(seat).turn, winner: session.view(seat).winner };
        queue(() => playState(shot, snap));
      }),
      session.on('error', () => {
        // Something I sent was refused: put the input back as the server sees it.
        if (token.cancelled) return;
        const t = session.view(seat).turn;
        busy = false;
        setTurn(t === 0 ? 'player' : 'enemy');
        setStatus(t === 0 ? `${tapWord()} a cell to aim` : 'Waiting for opponent');
        refreshInput();
      }),
      session.on('connection', (state) => {
        if (token.cancelled) return;
        if (state === 'lost') {
          connLost = true;
          cursor = null;
          inspect = null;
          enemy.setCursor(null);
          refreshInput();
          applyOverride();
        } else if (state === 'gone') {
          gone = true;
          cursor = null;
          inspect = null;
          enemy.setCursor(null);
          refreshInput();
          applyOverride();
        } else if (state === 'live') {
          connLost = false;
          queue(() => {
            if (token.cancelled) return;
            if (session.phase === 'over') nav.result();
            else {
              resync();
              applyOverride();
            }
          });
        }
      }),
    ];
  }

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
      offs.forEach((fn) => fn());
      offs = [];
      clearInterval(ticker);
      ticker = 0;
      leave.destroy();
      anims.forEach((a) => a.cancel());
      anims = [];
      off();
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('pointerdown', onPressAway);
      document.removeEventListener('keydown', onEscape);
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
