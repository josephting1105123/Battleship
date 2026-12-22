// The desktop popup beside a square of the enemy grid: what is known about it, and Fire.
import { h } from './dom.js';
import { FLEET, SIZE, Shot, cellName } from '../engine/rules.js';

/**
 * The popup's text for square (x, y). `shots` and `sunk` are view.enemy.*, `log` is view.log.
 * Returns `{ name, fired, state, turn, near }`.
 */
export function squareInfo({ shots, sunk, log }, seat, x, y) {
  const shotAt = (cx, cy) => shots[cy * SIZE + cx];
  const sunkAt = (cx, cy) => sunk.find((ship) => ship.cells.some((c) => c.x === cx && c.y === cy));
  const fired = shotAt(x, y) !== Shot.NONE;
  const total = shots.filter((v) => v !== Shot.NONE).length;
  const current = total + 1;

  let state = 'Not fired on yet';
  if (shotAt(x, y) === Shot.MISS) state = 'Miss';
  else if (fired) {
    const ship = sunkAt(x, y);
    state = ship ? `Hit · ${FLEET.find((f) => f.id === ship.id).name} sunk` : 'Hit';
  }

  let turn = `This is turn ${current}/${current}`;
  if (fired) {
    const mine = log.filter((e) => e.seat === seat);
    const i = mine.findIndex((e) => e.x === x && e.y === y);
    // Counted back from the newest shot, so it holds even if old entries were trimmed off.
    turn = i < 0 ? 'Fired on an earlier turn' : `Fired on turn ${total - (mine.length - 1 - i)}/${current}`;
  }

  const leads = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([cx, cy]) => (
    cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && shotAt(cx, cy) === Shot.HIT && !sunkAt(cx, cy)
  ));
  let near = 'No unsunk hit next to it';
  if (leads.length === 1) near = `Next to your hit at ${cellName(...leads[0])}`;
  else if (leads.length > 1) near = `Next to ${leads.length} of your hits`;

  return { name: cellName(x, y), fired, state, turn, near };
}

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

/**
 * Where the popup goes. All rects are `{left, top, width, height}` in the same coordinates, `pop`
 * is `{width, height}` and `box` the containing size. `flip` means the popup is left of the cell;
 * `arrow` is the cell's centre measured from the popup's top.
 */
export function popupPlace(cell, board, box, pop, gap = 14) {
  const right = cell.left + cell.width + gap;
  const left = cell.left - gap - pop.width;
  let flip;
  if (right + pop.width <= board.left + board.width) flip = false;
  else if (left >= board.left) flip = true;
  else flip = cell.left > box.width - (cell.left + cell.width);

  const centre = cell.top + cell.height / 2;
  const onBoard = clamp(centre - pop.height / 2, board.top, board.top + board.height - pop.height);
  const top = clamp(onBoard, 0, box.height - pop.height);
  return {
    left: clamp(flip ? left : right, 0, box.width - pop.width), top, arrow: centre - top, flip,
  };
}

export function createPopup({ onFire }) {
  const cell = h('p', { class: 'pop-cell' });
  const state = h('p', { class: 'pop-state' });
  const turn = h('p', { class: 'pop-turn' });
  const near = h('p', { class: 'pop-near' });
  const fireBtn = h('button', { type: 'button', class: 'fire', disabled: true, onclick: onFire }, 'Fire');
  const el = h('div', { class: 'pop', role: 'group', hidden: true }, cell, state, turn, near, fireBtn);

  return {
    el,
    fireBtn,

    show(info, armed) {
      el.setAttribute('aria-label', `Square ${info.name}`);
      cell.textContent = info.name;
      state.textContent = info.state;
      turn.textContent = info.turn;
      near.textContent = info.near;
      fireBtn.disabled = !armed;
      fireBtn.classList.toggle('armed', armed);
      el.hidden = false;
    },

    hide() {
      el.hidden = true;
    },

    /** Put the shown popup beside cellEl, inside containerEl. */
    place(cellEl, boardEl, containerEl) {
      const box = containerEl.getBoundingClientRect();
      const local = (node) => {
        const r = node.getBoundingClientRect();
        return { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height };
      };
      const at = popupPlace(local(cellEl), local(boardEl), { width: box.width, height: box.height },
        { width: el.offsetWidth, height: el.offsetHeight });
      el.style.left = `${at.left}px`;
      el.style.top = `${at.top}px`;
      el.style.setProperty('--arrow', `${at.arrow}px`);
      el.classList.toggle('flip', at.flip);
    },

    get open() {
      return !el.hidden;
    },
  };
}
