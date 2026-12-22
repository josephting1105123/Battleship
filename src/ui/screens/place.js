import {
  h, announce, contentBox, isDesktop, isPortrait, onResize, reducedMotion, tapWord, EASE,
} from '../dom.js';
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
  const online = session.mode === 'online';
  let offs = [];
  let savedHint = null; // the hint to put back after a reconnect, null while connected

  const plate = createPlate({ name: 'Your waters' });
  plate.setMain(true);
  plate.setEditable(true);

  // Player 2 leaving would throw away Player 1's fleet, so that one asks first.
  // Online, leaving also gives up the room, so it asks first too.
  const confirmLeave = (session.mode === 'local' && seat === 1) || online;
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
  const hint = h('p', { class: 'hint' }, `Drag a ship to move it. ${tapWord()} to rotate.`);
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
    if (drag || done) return;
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
    if (drag || done || (event.pointerType === 'mouse' && event.button !== 0)) return;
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
    plate.el.classList.add('dragging'); // grabbing cursor; :active is lost when the ship is re-appended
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
    plate.el.classList.remove('dragging');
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
    plate.el.classList.remove('dragging');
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
    if (online) {
      lockForOpponent();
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

  /** Online: the fleet is sent. Nothing can change until the opponent is ready too. */
  function lockForOpponent() {
    done = true;
    shuffleBtn.disabled = true;
    readyBtn.disabled = true;
    hint.textContent = 'Waiting for your opponent to place their fleet';
    announce(hint.textContent);
    layout(); // the hint can wrap to another line
  }

  /** Online: the server never got my fleet (a resume proved it, or place was refused). Place again. */
  function unlock() {
    done = false;
    shuffleBtn.disabled = false;
    readyBtn.disabled = false;
    hint.textContent = `Drag a ship to move it. ${tapWord()} to rotate.`;
    announce('Place your fleet again');
    layout();
  }

  function connectionGone() {
    done = true;
    drag = null;
    plate.el.classList.remove('dragging');
    shuffleBtn.disabled = true;
    readyBtn.disabled = true;
    hint.textContent = 'Connection lost';
    actions.replaceChildren(h('button', { type: 'button', class: 'btn', onclick: () => nav.lobby() }, 'Back to menu'));
    announce('Connection lost');
    layout();
  }

  function layout() {
    const box = contentBox(el);
    let c;
    if (isPortrait()) {
      const free = box.h - title.offsetHeight - actions.offsetHeight - hint.offsetHeight - GAP * 3;
      c = fitCell(box.w, free, false, 12, 44);
    } else if (isDesktop()) {
      // The 320 px side column and its 40 px gap (see the desktop block in the CSS).
      c = fitCell(box.w - 320 - 40, box.h, false, 12, 72);
    } else {
      c = fitCell(box.w - SIDE - GAP * 2, box.h, false, 12, 56);
    }
    el.style.setProperty('--cell-a', `${c}px`);
  }

  const off = onResize(layout);
  renderShips();
  layout();
  announce(heading);

  if (online) {
    if (session.connection === 'gone') connectionGone();
    else if (session.placed[0]) lockForOpponent(); // came back after sending the fleet
    offs = [
      session.on('state', ({ next }) => {
        if (next === 'battle') nav.battle(0);
        else if (next === 'waiting') nav.online({ session }); // the opponent left: the room is open again
      }),
      session.on('connection', (state) => {
        if (state === 'gone') connectionGone();
        else if (state === 'lost') {
          // Ready and Shuffle would be dropped while reconnecting; say so instead of looking dead.
          // A second 'lost' without 'live' between must keep the first remembered hint.
          if (savedHint === null) savedHint = hint.textContent;
          hint.textContent = 'Reconnecting…';
          shuffleBtn.disabled = true;
          readyBtn.disabled = true;
          announce('Reconnecting');
          layout();
        } else if (state === 'live') {
          if (savedHint !== null) {
            hint.textContent = savedHint;
            savedHint = null;
            shuffleBtn.disabled = done;
            readyBtn.disabled = done;
            layout();
          }
          // Only the resume frame proves my place was lost; an ordinary state frame built before
          // the server handled it legitimately shows placed[0] false, so those never unlock.
          if (done && session.phase === 'place0' && !session.placed[0]) unlock();
        }
      }),
      session.on('error', () => { if (done && session.phase === 'place0') unlock(); }),
    ];
  }

  return {
    destroy() {
      off();
      offs.forEach((fn) => fn());
      offs = [];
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
