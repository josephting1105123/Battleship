import { h, announce, contentBox, isPortrait, onResize } from '../dom.js';
import { createPlate, fitCell, plateSize } from '../plate.js';
import { placementFromShip } from '../ships.js';

const GAP = 12;
const CAPTION = 22;
const SIDE = 260;

export function mount(root, { session, nav }) {
  let busy = false;
  const cpu = session.mode === 'cpu';
  const v = session.view(0);
  const win = v.winner;

  const verdict = cpu ? (win === 0 ? 'Victory' : 'Defeat') : `Player ${win + 1} wins`;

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

  const rematch = h('button', {
    type: 'button', class: 'btn primary',
    onclick: () => { if (busy) return; busy = true; nav.rematch(); },
  }, 'Rematch');
  const menu = h('button', {
    type: 'button', class: 'btn',
    onclick: () => { if (busy) return; busy = true; nav.lobby(); },
  }, 'Menu');

  const head = h('div', { class: 'result-head' },
    h('div', { class: 'slab' }, h('h1', { class: 'verdict' }, verdict),
      cpu ? statLine(null, v.stats[0]) : [statLine('Player 1', v.stats[0]), statLine('Player 2', v.stats[1])]));
  const fleets = h('div', { class: 'fleets' },
    h('figure', null, own.el, h('figcaption', null, cpu ? 'Your fleet' : 'Player 1 fleet')),
    h('figure', null, enemy.el, h('figcaption', null, cpu ? 'Enemy fleet' : 'Player 2 fleet')));
  const actions = h('div', { class: 'actions' }, rematch, menu);
  const el = h('section', { class: 'screen result' }, head, fleets, actions);
  root.append(el);

  function layout() {
    const box = contentBox(el);
    let c;
    if (isPortrait()) {
      const free = box.h - head.offsetHeight - actions.offsetHeight - GAP * 2;
      c = fitCell(box.w, (free - GAP) / 2 - CAPTION, true, 10, 56);
    } else {
      const w = box.w - SIDE - GAP;
      c = fitCell((w - GAP) / 2, box.h - CAPTION, true, 10, 56);
    }
    el.style.setProperty('--cell-a', `${c}px`);
    el.style.setProperty('--plate', `${plateSize(c, true).w}px`);
  }

  const off = onResize(layout);
  layout();
  announce(cpu ? `${verdict}. ${v.stats[0].shots} shots, ${v.stats[0].hits} hits.` : verdict);
  return { destroy() { off(); } };
}
