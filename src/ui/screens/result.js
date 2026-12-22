import { h, announce, contentBox, isDesktop, isPortrait, onResize } from '../dom.js';
import { createPlate, fitCell, plateSize } from '../plate.js';
import { placementFromShip } from '../ships.js';

const GAP = 12;
const CAPTION = 22;
const SIDE = 260;

/**
 * The line under an online verdict. A timeout ends the game for whoever was away, so the
 * wording depends on who won (win is the local seat: 0 is me). 'left' is only ever seen by the winner.
 */
export function resultNote(endReason, win) {
  if (endReason === 'left') return 'Your opponent left';
  if (endReason === 'timeout') return win === 0 ? 'Your opponent disconnected' : 'You were disconnected too long';
  return undefined;
}

export function mount(root, { session, nav }) {
  let busy = false;
  const cpu = session.mode === 'cpu';
  const online = session.mode === 'online';
  const v = session.view(0);
  const win = v.winner;

  let verdict;
  if (online) verdict = win === 0 ? 'Victory' : (win === 1 ? 'Defeat' : 'Game over');
  else verdict = cpu ? (win === 0 ? 'Victory' : 'Defeat') : `Player ${win + 1} wins`;
  const note = online ? resultNote(session.endReason, win) : undefined;

  const own = createPlate({ name: 'Fleet' });
  const enemy = createPlate({ name: 'Fleet' });
  for (const plate of [own, enemy]) { plate.setCompact(true); plate.setMain(true); }

  own.setShips(v.own.ships.map(placementFromShip));
  own.setShots(v.own.shots);
  own.setSunk(v.own.ships.filter((sh) => sh.hits >= sh.length));
  enemy.setShips((v.enemy.ships ?? []).map(placementFromShip));
  enemy.setShots(v.enemy.shots);
  enemy.setSunk(v.enemy.sunk);

  const summary = (t) => {
    const pct = t.shots ? Math.round((t.hits / t.shots) * 100) : 0;
    return `${t.shots} ${t.shots === 1 ? 'shot' : 'shots'} · ${t.hits} ${t.hits === 1 ? 'hit' : 'hits'} · ${pct}% accuracy`;
  };
  const statLine = (prefix, t) => h('p', { class: 'stat-line' }, prefix ? `${prefix}: ${summary(t)}` : summary(t));

  // Online, Rematch waits for the other side, so it must not lock the Menu button the way an offline press does.
  let asked = false;
  const rematch = h('button', {
    type: 'button', class: 'btn primary',
    onclick: () => {
      if (online) {
        if (asked) return;
        // Only a request that actually went out counts: one tapped while reconnecting is lost.
        if (nav.rematch()) asked = true;
        refresh();
        return;
      }
      if (busy) return;
      busy = true;
      nav.rematch();
    },
  }, 'Rematch');
  const rematchLine = h('p', { class: 'result-ask', role: 'status' });
  const menu = h('button', {
    type: 'button', class: 'btn',
    onclick: () => { if (busy) return; busy = true; nav.lobby(); },
  }, 'Menu');

  const head = h('div', { class: 'result-head' },
    h('div', { class: 'slab' }, h('h1', { class: 'verdict' }, verdict),
      note ? h('p', { class: 'result-note' }, note) : null,
      online
        ? [statLine('You', v.stats[0]), statLine('Opponent', v.stats[1])]
        : (cpu ? statLine(null, v.stats[0]) : [statLine('Player 1', v.stats[0]), statLine('Player 2', v.stats[1])])));
  const fleets = h('div', { class: 'fleets' },
    h('figure', null, own.el, h('figcaption', null, cpu || online ? 'Your fleet' : 'Player 1 fleet')),
    h('figure', null, enemy.el, h('figcaption', null, online ? 'Opponent fleet' : (cpu ? 'Enemy fleet' : 'Player 2 fleet'))));
  const actions = h('div', { class: 'actions' }, rematch, menu);
  if (online) head.append(rematchLine);
  const el = h('section', { class: 'screen result' }, head, fleets, actions);
  root.append(el);

  function layout() {
    const box = contentBox(el);
    let c;
    if (isPortrait()) {
      const free = box.h - head.offsetHeight - actions.offsetHeight - GAP * 2;
      c = fitCell(box.w, (free - GAP) / 2 - CAPTION, true, 10, 56);
    } else if (isDesktop()) {
      // 300 px column, 24 px column gap, 12 px between plates; 26 = caption plus the figure gap.
      c = fitCell((box.w - 300 - 24 - 12) / 2, box.h - 26, true, 10, 64);
    } else {
      const w = box.w - SIDE - GAP;
      c = fitCell((w - GAP) / 2, box.h - CAPTION, true, 10, 56);
    }
    el.style.setProperty('--cell-a', `${c}px`);
    el.style.setProperty('--plate', `${plateSize(c, true).w}px`);
  }

  /** Online: the Rematch label and the line under the verdict follow the room. */
  function refresh() {
    const gone = session.connection === 'gone';
    const left = !session.opponent.present;
    const connected = session.connection === 'live';
    const waiting = !gone && !left && (asked || session.rematchAsked[0]);
    if (gone) {
      rematch.textContent = 'Connection lost';
      rematch.disabled = true;
      rematch.style.display = 'none';
      menu.classList.add('primary');
    } else if (left) {
      rematch.textContent = 'Opponent left';
      rematch.disabled = true;
      rematch.style.display = 'none';
      menu.classList.add('primary');
    } else if (waiting) {
      rematch.textContent = 'Rematch';
      rematch.disabled = true;
      rematch.style.display = '';
      menu.classList.remove('primary');
    } else {
      rematch.textContent = 'Rematch';
      rematch.disabled = !connected; // a tap while reconnecting would be dropped
      rematch.style.display = '';
      menu.classList.remove('primary');
    }
    // endReason 'left' is already said under the verdict; don't say it twice.
    // While the client is still retrying the buttons are dead, so say why instead of showing nothing.
    const line = gone ? 'Connection lost'
      : session.connection === 'lost' ? 'Reconnecting…'
      : left ? (session.endReason !== 'left' ? 'Your opponent left' : '')
      : waiting ? 'Waiting for your opponent'
      : session.rematchAsked[1] && !session.rematchAsked[0] ? 'Opponent wants a rematch' : '';
    if (rematchLine.textContent !== line) {
      rematchLine.textContent = line;
      if (line) announce(line);
      layout();
    }
  }

  const off = onResize(layout);
  const offs = [];
  if (online) {
    offs.push(
      session.on('state', ({ next }) => {
        if (next === 'place0') nav.place(0);
        else refresh();
      }),
      session.on('connection', (state) => {
        // A request sent just before the drop may never have arrived: trust the server's view once back.
        if (state === 'live') asked = session.rematchAsked[0];
        refresh();
      }));
    refresh();
  }
  layout();
  announce(cpu || online ? `${verdict}. ${v.stats[0].shots} shots, ${v.stats[0].hits} hits.` : verdict);
  return { destroy() { off(); offs.forEach((fn) => fn()); } };
}
