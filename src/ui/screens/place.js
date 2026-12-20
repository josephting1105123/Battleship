import { h, announce, contentBox, isPortrait, onResize, reducedMotion, EASE } from '../dom.js';
import { createPlate, fitCell } from '../plate.js';
import { makeLeaveControl } from '../leave.js';
import { shipGroup, shipTransform } from '../ships.js';
import { FLEET, SIZE, cellName, randomFleet, validateFleet } from '../../engine/rules.js';

const GAP = 12;
const SIDE = 240;
const nameOf = (id) => FLEET.find((f) => f.id === id).name;
const legal = (fleet) => validateFleet(fleet).ok;

export function mount(root, { session, nav, params }) {
  const seat = params.seat;
  let fleet = randomFleet(session.rng);
  let drag = null;
  let done = false;

  const plate = createPlate({ name: 'Your waters' });
  plate.setMain(true);
  plate.setEditable(true);

  // Player 2 leaving would throw away Player 1's fleet, so that one asks first.
  const confirmLeave = session.mode === 'local' && seat === 1;
  const leave = makeLeaveControl({
    confirm: confirmLeave,
    onLeave: () => {
      drag = null; // end any drag: nothing commits or announces after this
      done = true;
      nav.lobby();
    },
  });

  const heading = session.mode === 'local' ? `Player ${seat + 1}, place your fleet` : 'Place your fleet';
  const title = h('h1', { class: 'place-title' }, heading);
  const shuffleBtn = h('button', { type: 'button', class: 'btn', onclick: shuffle }, 'Shuffle');
  const readyBtn = h('button', { type: 'button', class: 'btn primary', onclick: ready }, 'Ready');
  const actions = h('div', { class: 'actions' }, shuffleBtn, readyBtn);
  const hint = h('p', { class: 'hint' }, 'Drag a ship to move it. Tap to rotate.');
  const el = h('section', { class: 'screen place' },
    h('div', { class: 'place-side' }, leave.el, title, actions, hint),
    h('div', { class: 'place-plate' }, plate.el));
  root.append(el);

  const indexOf = (id) => fleet.findIndex((p) => p.id === id);
  const label = (p) => `${nameOf(p.id)}, ${cellName(p.x, p.y)}, ${p.dir === 'h' ? 'horizontal' : 'vertical'}. Arrow keys move, R rotates.`;

  function commit(p, group) {
    fleet = fleet.map((q) => (q.id === p.id ? { ...p } : q));
    group.setAttribute('transform', shipTransform(p));
    group.setAttribute('aria-label', label(p));
  }

  function renderShips() {
    plate.shipLayer.replaceChildren(...fleet.map((p) => {
      const g = shipGroup(p, { tabindex: 0, role: 'button', 'aria-label': label(p) });
      g.addEventListener('pointerdown', (event) => onDown(event, g, p.id));
      g.addEventListener('pointermove', onMove);
      g.addEventListener('pointerup', onUp);
      g.addEventListener('pointercancel', onCancel);
      g.addEventListener('lostpointercapture', onCancel);
      g.addEventListener('keydown', (event) => onKey(event, g, p.id));
      return g;
    }));
  }

  function shake(group) {
    if (reducedMotion()) return;
    const inner = group.querySelector('.ship-inner');
    inner?.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-1.2px)' }, { transform: 'translateX(1.2px)' },
        { transform: 'translateX(-0.6px)' }, { transform: 'translateX(0)' }],
      { duration: 120, easing: EASE });
  }

  function tryRotate(group, id) {
    const cur = fleet[indexOf(id)];
    const cand = { ...cur, dir: cur.dir === 'h' ? 'v' : 'h' };
    if (legal(fleet.map((q) => (q.id === id ? cand : q)))) {
      commit(cand, group);
      announce(`${nameOf(id)} ${cand.dir === 'h' ? 'horizontal' : 'vertical'}`);
    } else {
      shake(group);
      announce("Can't rotate there");
    }
  }

  function onKey(event, group, id) {
    if (drag) return;
    const cur = fleet[indexOf(id)];
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (move) {
      event.preventDefault();
      const cand = { ...cur, x: cur.x + move[0], y: cur.y + move[1] };
      if (legal(fleet.map((q) => (q.id === id ? cand : q)))) {
        commit(cand, group);
        announce(cellName(cand.x, cand.y));
      }
    } else if (event.key === 'r' || event.key === 'R' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      tryRotate(group, id);
    }
  }

  function onDown(event, group, id) {
    if (drag || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const cur = fleet[indexOf(id)];
    const rect = plate.grid.getBoundingClientRect();
    const size = rect.width / SIZE;
    const gx = Math.floor((event.clientX - rect.left) / size);
    const gy = Math.floor((event.clientY - rect.top) / size);
    drag = {
      id, group, pointerId: event.pointerId, rect, size, orig: { ...cur }, cand: { ...cur },
      startX: event.clientX, startY: event.clientY, grabX: gx - cur.x, grabY: gy - cur.y,
      moved: false, ok: true,
    };
    plate.shipLayer.append(group); // draw the dragged ship above the others
    group.setPointerCapture(event.pointerId);
    group.focus({ preventScroll: true });
    event.preventDefault();
  }

  function onMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
    drag.moved = true;
    const gx = Math.floor((event.clientX - drag.rect.left) / drag.size);
    const gy = Math.floor((event.clientY - drag.rect.top) / drag.size);
    const cand = { ...drag.orig, x: gx - drag.grabX, y: gy - drag.grabY };
    if (cand.x === drag.cand.x && cand.y === drag.cand.y) return;
    drag.cand = cand;
    drag.ok = legal(fleet.map((q) => (q.id === drag.id ? cand : q)));
    drag.group.setAttribute('transform', shipTransform(cand));
    drag.group.classList.toggle('invalid', !drag.ok);
  }

  function onUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    d.group.classList.remove('invalid');
    if (!d.moved) {
      tryRotate(d.group, d.id);
    } else if (legal(fleet.map((q) => (q.id === d.id ? d.cand : q)))) {
      commit(d.cand, d.group);
      announce(`${nameOf(d.id)}, ${cellName(d.cand.x, d.cand.y)}`);
    } else {
      d.group.setAttribute('transform', shipTransform(d.orig));
    }
  }

  function onCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    d.group.classList.remove('invalid');
    d.group.setAttribute('transform', shipTransform(d.orig));
  }

  function shuffle() {
    if (drag || done) return;
    fleet = randomFleet(session.rng);
    renderShips();
    announce('Fleet shuffled');
  }

  function ready() {
    if (done || drag) return;
    done = true;
    const result = session.setFleet(seat, fleet);
    if (!result.ok) {
      done = false;
      announce(result.reason);
      return;
    }
    if (session.mode === 'cpu') {
      nav.battle(0);
    } else if (seat === 0) {
      nav.cover(1, () => nav.place(1));
    } else {
      nav.cover(0, () => nav.battle(0));
    }
  }

  function layout() {
    const box = contentBox(el);
    let c;
    if (isPortrait()) {
      const free = box.h - title.offsetHeight - actions.offsetHeight - hint.offsetHeight - GAP * 3;
      c = fitCell(box.w, free, false, 12, 44);
    } else {
      c = fitCell(box.w - SIDE - GAP * 2, box.h, false, 12, 56);
    }
    el.style.setProperty('--cell-a', `${c}px`);
  }

  const off = onResize(layout);
  renderShips();
  layout();
  announce(heading);
  return {
    destroy() {
      off();
      leave.destroy();
      drag = null;
    },
    /** Back gesture: only Player 2 has something to lose; everyone else goes to the lobby. */
    onBack() {
      if (!confirmLeave) return false;
      leave.arm();
      announce('Leave game? Go back again to leave.');
      return true;
    },
  };
}
