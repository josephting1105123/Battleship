// A 10x10 steel deck plate with coordinate rim, marks layer and optional ships.
import { h, s } from './dom.js';
import { SIZE, Shot, cellName } from '../engine/rules.js';
import {
  ensureDefs, missMark, hitScorch, hitCross, sunkOutline, fitSunkLabel, cursorMark, inspectMark, pulseRing,
} from './marks.js';
import { shipGroup } from './ships.js';

const COLS = 'ABCDEFGHIJ';

/** Height of the title strip on a titled plate (see .plate-head in the CSS). */
export const HEAD = 16;
/** The same strip on desktop (see the desktop block in the CSS). */
export const HEAD_DESKTOP = 22;

/** Outer size of a plate for a given cell size. Mirrors the CSS (rim, padding, title strip). */
export function plateSize(cell, compact = false, head = 0) {
  const rim = compact ? 0 : Math.max(14, cell * 0.62);
  const side = SIZE * cell + rim + 12;
  return { w: side, h: side + head };
}

/** Largest whole-pixel cell size whose plate fits the box. */
export function fitCell(maxW, maxH, compact = false, lo = 12, hi = 48, head = 0) {
  for (let c = hi; c >= lo; c--) {
    const size = plateSize(c, compact, head);
    if (size.w <= maxW && size.h <= maxH) return c;
  }
  return lo;
}

// Desktop battle spacing. The desktop block in app.css mirrors these numbers.
const COL_GAP_DESKTOP = 20; // between the three columns
const HEADING_ROW_DESKTOP = 56; // turn heading above the enemy board
const ROW_GAP_DESKTOP = 10; // between the heading row and the boards
// The log card under the mini-map: gap 12 + title 32 + status block 52 (status 42, padding 10) + about
// 3 log rows 84.
const UNDER_MINI_DESKTOP = 180;

/**
 * Battle layout sizes in a boxW x boxH space. Phone landscape: two equal boards and a middle column,
 * `{ cell, mid }`. Desktop: two side columns around one big board, `{ cell, side, mini }`, where
 * `mini` is the cell size of the player's own mini-map.
 */
export function battleSizes(boxW, boxH, desktop) {
  if (desktop) {
    const side = Math.round(Math.min(300, Math.max(220, boxW * 0.2)));
    const cell = fitCell(boxW - 2 * side - 2 * COL_GAP_DESKTOP,
      boxH - HEADING_ROW_DESKTOP - ROW_GAP_DESKTOP, false, 12, 80, HEAD_DESKTOP);
    const h = plateSize(cell, false, HEAD_DESKTOP).h;
    const mini = fitCell(side, h - UNDER_MINI_DESKTOP, false, 8, 40, HEAD_DESKTOP);
    return { cell, side, mini };
  }
  const mid = Math.round(Math.min(190, Math.max(150, boxW * 0.24)));
  const cell = fitCell((boxW - mid - 8 * 3) / 2, boxH, false, 12, 56, HEAD);
  return { cell, mid };
}

/** title: optional stencil header strip on the plate's rim. */
export function createPlate({ interactive = false, name = 'Waters', title = null } = {}) {
  ensureDefs();

  const cellEls = [];
  const rows = [];
  for (let y = 0; y < SIZE; y++) {
    const rowCells = [];
    for (let x = 0; x < SIZE; x++) {
      const idx = y * SIZE + x;
      const cell = interactive
        ? h('button', {
          type: 'button', class: 'cell', role: 'gridcell', tabindex: idx === 0 ? 0 : -1,
          'aria-label': `${cellName(x, y)}, untried`, 'data-x': x, 'data-y': y, 'data-state': 'untried',
        })
        : h('div', { class: 'cell' });
      cellEls.push(cell);
      rowCells.push(cell);
    }
    rows.push(h('div', { class: 'plate-row', role: interactive ? 'row' : null }, rowCells));
  }

  const scorchLayer = s('g', { class: 'layer-scorch', 'aria-hidden': 'true' });
  const shipLayer = s('g', { class: 'layer-ships', 'aria-hidden': 'true' });
  const marksLayer = s('g', { class: 'layer-marks', 'aria-hidden': 'true' });
  const sunkLayer = s('g', { class: 'layer-sunk', 'aria-hidden': 'true' });
  const cursorLayer = s('g', { class: 'layer-cursor', 'aria-hidden': 'true' });
  // Hidden by default; the placement plate shows it because its ships are focusable controls.
  const overlay = s('svg', { class: 'overlay', viewBox: '0 0 100 100', 'aria-hidden': 'true' },
    scorchLayer, shipLayer, marksLayer, sunkLayer, cursorLayer);

  const grid = h('div', {
    class: 'plate-grid', role: interactive ? 'grid' : null, 'aria-label': interactive ? name : null,
  }, rows, h('div', { class: 'seam', 'aria-hidden': 'true' }), overlay);

  const el = h('div', { class: `plate${interactive ? ' interactive' : ''}${title ? ' titled' : ''}` },
    title ? h('div', { class: 'plate-head', 'aria-hidden': 'true' }, title) : null,
    h('div', { class: 'plate-cols', 'aria-hidden': 'true' }, [...COLS].map((c) => h('span', null, c))),
    h('div', { class: 'plate-rows', 'aria-hidden': 'true' }, Array.from({ length: SIZE }, (_, i) => h('span', null, String(i + 1)))),
    grid);

  const marks = new Map(); // cell index -> { state, nodes }
  const sunk = new Map(); // ship id -> node
  let focusIdx = 0;
  let pulseTimer = 0;
  let lastShots = new Array(SIZE * SIZE).fill(Shot.NONE);

  // Sunk-ship names only show where they fit at a legible size, so refit on every size change.
  function fitLabels() {
    const cell = grid.offsetWidth / SIZE; // layout size: unaffected by the swing transforms
    sunk.forEach((node) => fitSunkLabel(node, cell));
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitLabels).observe(grid);
  document.fonts?.ready.then(fitLabels);

  function removeMark(idx) {
    const entry = marks.get(idx);
    if (entry) entry.nodes.forEach((n) => n.remove());
    marks.delete(idx);
  }

  function addMark(idx, state, fresh) {
    const x = idx % SIZE;
    const y = Math.floor(idx / SIZE);
    if (state === Shot.MISS) {
      const node = missMark(x, y, fresh);
      marksLayer.append(node);
      marks.set(idx, { state, nodes: [node] });
    } else {
      const scorch = hitScorch(x, y, fresh);
      const cross = hitCross(x, y, fresh);
      scorchLayer.append(scorch);
      marksLayer.append(cross);
      marks.set(idx, { state, nodes: [scorch, cross] });
    }
    if (interactive) {
      const word = state === Shot.MISS ? 'miss' : 'hit';
      cellEls[idx].setAttribute('aria-label', `${cellName(x, y)}, ${word}`);
      cellEls[idx].dataset.state = word;
    }
  }

  const api = {
    el,
    grid,
    shipLayer,
    cellEl: (x, y) => cellEls[y * SIZE + x],

    /** Draw shots (0 none, 1 miss, 2 hit). `fresh` is the index to animate. */
    setShots(shots, fresh = -1) {
      lastShots = shots.slice();
      if (marks.size && shots.every((v) => v === Shot.NONE)) {
        [...marks.keys()].forEach(removeMark);
        if (interactive) {
          cellEls.forEach((c, i) => {
            c.setAttribute('aria-label', `${cellName(i % SIZE, Math.floor(i / SIZE))}, untried`);
            c.dataset.state = 'untried';
          });
        }
      }
      for (let i = 0; i < shots.length; i++) {
        const v = shots[i];
        if (v === Shot.NONE) continue;
        const prev = marks.get(i);
        if (prev && prev.state === v) continue;
        if (prev) removeMark(i);
        addMark(i, v, i === fresh);
      }
    },

    stateAt: (x, y) => lastShots[y * SIZE + x],

    /** Outline sunk ships: [{id, cells}]. */
    setSunk(list) {
      if (sunk.size > list.length) {
        sunk.forEach((n) => n.remove());
        sunk.clear();
      }
      for (const entry of list) {
        if (sunk.has(entry.id)) continue;
        const node = sunkOutline(entry, true);
        sunkLayer.append(node);
        sunk.set(entry.id, node);
        // The crosses under a sunk ship step back so the outline and name read first.
        for (const c of entry.cells) marks.get(c.y * SIZE + c.x)?.nodes[1]?.classList.add('dimmed');
      }
      fitLabels();
    },

    /** Static ships from placements [{id, x, y, dir}], or null to hide them. */
    setShips(placements) {
      shipLayer.replaceChildren(...(placements ?? []).map((p) => shipGroup(p)));
    },

    /** Registration crosshair on a cell, or setCursor(null) to remove it (or the inspect outline). */
    setCursor(x, y) {
      cursorLayer.replaceChildren();
      if (x == null) return;
      cursorLayer.append(cursorMark(x, y));
      api.setFocusable(x, y);
    },

    /** Plain outline on a fired cell being looked at; replaces the crosshair. */
    setInspect(x, y) {
      cursorLayer.replaceChildren(inspectMark(x, y));
      api.setFocusable(x, y);
    },

    /** Roving tabindex: which cell is the tab stop. */
    setFocusable(x, y) {
      if (!interactive) return;
      cellEls[focusIdx].tabIndex = -1;
      focusIdx = y * SIZE + x;
      cellEls[focusIdx].tabIndex = 0;
    },

    focusCell(x, y) {
      if (!interactive) return;
      api.setFocusable(x, y);
      cellEls[focusIdx].focus({ preventScroll: true });
    },

    /** Brief ring on a cell (the opponent's last shot). */
    pulse(x, y) {
      const node = pulseRing(x, y);
      marksLayer.append(node);
      clearTimeout(pulseTimer);
      pulseTimer = setTimeout(() => node.remove(), 700);
    },

    setDisabled(flag) {
      if (interactive) cellEls.forEach((c) => { c.disabled = flag; });
      el.classList.toggle('is-disabled', flag);
    },

    setCompact: (flag) => el.classList.toggle('compact', flag),
    setMain: (flag) => el.classList.toggle('is-main', flag),
    setEditable(flag) {
      el.classList.toggle('editable', flag);
      shipLayer.setAttribute('aria-hidden', String(!flag));
      overlay.setAttribute('aria-hidden', String(!flag));
    },

    onCell(fn) {
      grid.addEventListener('click', (event) => {
        const cell = event.target.closest?.('.cell');
        if (!cell || cell.dataset.x === undefined) return;
        fn(Number(cell.dataset.x), Number(cell.dataset.y), event);
      });
    },
  };
  return api;
}
