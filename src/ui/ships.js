// Top-down ship placeholders. Drawn horizontally, bow to the right, in a box
// that is length * 10 units wide and 10 units tall (one cell = 10 units).
import { s } from './dom.js';
import { FLEET } from '../engine/rules.js';

const HULL = '#3c4349';
const DECK = '#7a8288';
const DARK = '#262b2f';
const MID = '#4d555b';
const LINE = '#c3c8cb';
const EDGE = '#a9b0b4';

const lengthOf = (id) => FLEET.find((f) => f.id === id)?.length ?? 1;

/** Pointed bow, flat stern with soft corners. bt is the length of the bow taper. */
function hullPath(lu, bt) {
  const a = 0.8;
  const b = lu - 0.8;
  return `M${a + 1.4} 1.7H${b - bt}C${b - bt * 0.45} 1.7 ${b - bt * 0.18} 3 ${b} 5`
    + `C${b - bt * 0.18} 7 ${b - bt * 0.45} 8.3 ${b - bt} 8.3H${a + 1.4}`
    + `Q${a} 8.3 ${a} 7V3Q${a} 1.7 ${a + 1.4} 1.7Z`;
}

/** Light edge along the upper side of the hull, from stern corner to bow tip. */
function hullEdge(lu, bt) {
  const a = 0.8;
  const b = lu - 0.8;
  return `M${a} 3Q${a} 1.7 ${a + 1.4} 1.7H${b - bt}C${b - bt * 0.45} 1.7 ${b - bt * 0.18} 3 ${b} 5`;
}

function subEdge(lu) {
  const a = 0.8;
  const b = lu - 0.8;
  return `M${a} 5C${a} 4.2 ${a + 1} 3.4 ${a + 3} 3.4H${b - 7}C${b - 3} 3.4 ${b - 1} 4.1 ${b} 5`;
}

function subPath(lu) {
  const a = 0.8;
  const b = lu - 0.8;
  return `M${a + 3} 3.4H${b - 7}C${b - 3} 3.4 ${b - 1} 4.1 ${b} 5`
    + `C${b - 1} 5.9 ${b - 3} 6.6 ${b - 7} 6.6H${a + 3}`
    + `C${a + 1} 6.6 ${a} 5.8 ${a} 5C${a} 4.2 ${a + 1} 3.4 ${a + 3} 3.4Z`;
}

function body(d, lu, edge) {
  return [
    s('path', { d, fill: HULL }),
    s('path', {
      d, fill: DECK,
      transform: `translate(${lu / 2} 5) scale(0.9 0.76) translate(${-lu / 2} -5)`,
    }),
    s('path', { d: edge, fill: 'none', stroke: EDGE, 'stroke-opacity': 0.6, 'stroke-width': 0.4, 'stroke-linecap': 'round' }),
  ];
}

/** Gun turret; barrels point toward the bow when dir is 1, the stern when -1. */
function turret(cx, r, barrel, dir = 1) {
  return s('g', null,
    s('rect', { x: dir > 0 ? cx : cx - barrel, y: 4.6, width: barrel, height: 0.8, fill: DARK }),
    s('circle', { cx, cy: 5, r, fill: DARK }),
    s('circle', { cx, cy: 5, r: r * 0.5, fill: MID }));
}

function block(x, y, w, hgt, fill = DARK) {
  return s('rect', { x, y, width: w, height: hgt, rx: 0.5, fill });
}

function parts(id) {
  const lu = lengthOf(id) * 10;
  switch (id) {
    case 'carrier':
      return [
        ...body(hullPath(lu, 7), lu, hullEdge(lu, 7)),
        s('path', { d: `M6 5H${lu - 12}`, stroke: LINE, 'stroke-width': 0.35, 'stroke-dasharray': '2 1.4', fill: 'none' }),
        block(27, 6.3, 8, 2.1),
        block(29, 6.9, 4, 0.9, MID),
        s('circle', { cx: 8, cy: 5, r: 0.9, fill: 'none', stroke: LINE, 'stroke-width': 0.3 }),
      ];
    case 'battleship':
      return [
        ...body(hullPath(lu, 8), lu, hullEdge(lu, 8)),
        turret(28, 1.8, 3.4),
        turret(22, 1.8, 3.4),
        block(13, 3.8, 6, 2.4),
        block(15, 4.4, 2, 1.2, MID),
        turret(7, 1.8, 3.4, -1),
      ];
    case 'cruiser':
      return [
        ...body(hullPath(lu, 6), lu, hullEdge(lu, 6)),
        turret(21, 1.6, 3),
        block(11, 4, 5, 2),
        turret(6, 1.6, 2.6, -1),
      ];
    case 'submarine':
      return [
        ...body(subPath(lu), lu, subEdge(lu)),
        s('rect', { x: 13, y: 4.1, width: 5, height: 1.8, rx: 0.9, fill: DARK }),
        s('path', { d: 'M16 4.1V3.3', stroke: DARK, 'stroke-width': 0.4 }),
      ];
    case 'destroyer':
      return [
        ...body(hullPath(lu, 6), lu, hullEdge(lu, 6)),
        turret(13.5, 1.5, 2.6),
        block(6, 4, 4, 2),
        block(10.6, 4.4, 1.4, 1.2, MID),
      ];
    default:
      return body(hullPath(lu, 6), lu, hullEdge(lu, 6));
  }
}

const BOW_TAPER = { carrier: 7, battleship: 8, cruiser: 6, destroyer: 6 };

/** Hull silhouette path (ship-local units, bow right) for outlining a sunk ship. */
export function hullOutline(id) {
  const lu = lengthOf(id) * 10;
  return id === 'submarine' ? subPath(lu) : hullPath(lu, BOW_TAPER[id] ?? 6);
}

/** transform attribute value for a placement on the plate overlay. */
export function shipTransform(p) {
  return p.dir === 'v'
    ? `translate(${p.x * 10 + 10} ${p.y * 10}) rotate(90)`
    : `translate(${p.x * 10} ${p.y * 10})`;
}

/**
 * Ship group for the plate overlay. The outer group carries the position;
 * the inner group can be animated (shake) without touching it.
 */
export function shipGroup(p, extra) {
  const lu = lengthOf(p.id) * 10;
  return s('g', { class: 'ship', 'data-ship': p.id, transform: shipTransform(p), ...extra },
    s('g', { class: 'ship-inner' }, ...parts(p.id)),
    s('rect', { class: 'focus-ring', x: 0.2, y: 0.4, width: lu - 0.4, height: 9.2, rx: 1.2 }));
}

/** Small standalone silhouette for the enemy tally. */
export function shipIcon(id) {
  const lu = lengthOf(id) * 10;
  return s('svg', {
    class: 'ship-icon', viewBox: `0 0 ${lu} 10`, width: lu * 1.3, height: 13, 'aria-hidden': 'true',
  }, ...parts(id));
}

/** Placement {id, x, y, dir} from a board ship {id, cells}. */
export function placementFromShip(ship) {
  const first = ship.cells[0];
  const second = ship.cells[1];
  return { id: ship.id, x: first.x, y: first.y, dir: second && second.x === first.x ? 'v' : 'h' };
}
