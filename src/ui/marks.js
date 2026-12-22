// Marks drawn on a plate. Everything is in plate units: one cell = 10 units.
import { s } from './dom.js';
import { FLEET } from '../engine/rules.js';
import { hullOutline, placementFromShip, shipTransform } from './ships.js';

/** Shared gradients and patterns, referenced by id from every plate. */
export function ensureDefs() {
  if (document.getElementById('salvo-defs')) return;
  const svg = s('svg', {
    id: 'salvo-defs', width: 0, height: 0, 'aria-hidden': 'true',
    style: { position: 'absolute', width: '0', height: '0', overflow: 'hidden' },
  },
  s('defs', null,
    s('radialGradient', { id: 'scorch', cx: '50%', cy: '50%', r: '50%' },
      s('stop', { offset: '0%', 'stop-color': '#000', 'stop-opacity': '0.72' }),
      s('stop', { offset: '60%', 'stop-color': '#000', 'stop-opacity': '0.34' }),
      s('stop', { offset: '100%', 'stop-color': '#000', 'stop-opacity': '0' })),
    s('pattern', { id: 'hatch-bad', width: 2, height: 2, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      s('rect', { width: 2, height: 2, fill: '#3a4045' }),
      s('rect', { width: 1, height: 2, fill: '#c8352b' }))));
  document.body.append(svg);
}

const at = (x, y) => `translate(${x * 10} ${y * 10})`;

export function missMark(x, y, fresh) {
  return s('g', { class: `mark mark-miss${fresh ? ' fresh' : ''}`, transform: at(x, y) },
    fresh ? s('circle', { class: 'ripple', cx: 5, cy: 5, r: 2.9 }) : null,
    // Stencil ring: three bridges of about 14 degrees, one at the top.
    s('circle', { class: 'ring', cx: 5, cy: 5, r: 2.6, transform: 'rotate(37 5 5)' }));
}

export function hitScorch(x, y, fresh) {
  return s('g', { class: `scorch${fresh ? ' fresh' : ''}`, transform: at(x, y) },
    s('circle', { cx: 5, cy: 5, r: 5, fill: 'url(#scorch)' }));
}

export function hitCross(x, y, fresh) {
  return s('g', { class: `mark mark-hit${fresh ? ' fresh' : ''}`, transform: at(x, y) },
    s('path', { class: 'cross', d: 'M2.7 2.7L7.3 7.3M7.3 2.7L2.7 7.3' }));
}

/**
 * Sunk ship: its own hull silhouette in paint, with the ship name on a solid
 * band along the hull. The band is sized and shown by fitSunkLabel().
 */
export function sunkOutline(entry, fresh) {
  const p = placementFromShip(entry);
  const len = entry.cells.length;
  const name = (FLEET.find((f) => f.id === entry.id)?.name ?? entry.id).toUpperCase();
  const mid = len * 5;
  const label = s('g', { class: 'sunk-name off' },
    s('rect', { class: 'sunk-band', x: mid, y: 5, width: 0, height: 0, rx: 0.6 }),
    s('text', {
      class: 'sunk-label', x: mid, y: 5, 'text-anchor': 'middle', 'dominant-baseline': 'central',
    }, name));
  return s('g', { class: `sunk${fresh ? ' fresh' : ''}`, 'data-ship': entry.id, 'data-len': len },
    s('g', { transform: shipTransform(p) },
      s('path', { class: 'sunk-hull', d: hullOutline(entry.id) }),
      label));
}

/**
 * Show the name only if it fits inside the ship at a legible size (10px or more
 * on screen); otherwise hide it. cellPx is the plate's cell size in CSS pixels.
 */
export function fitSunkLabel(group, cellPx) {
  const label = group.querySelector('.sunk-name');
  const text = label.querySelector('text');
  const band = label.querySelector('rect');
  const lu = Number(group.dataset.len) * 10;
  label.classList.remove('off'); // it must be rendered to be measured
  let fits = false;
  if (cellPx > 0) {
    const fontPx = Math.min(13, Math.max(10, cellPx * 0.4));
    const fu = (fontPx * 10) / cellPx;
    text.setAttribute('font-size', fu.toFixed(2));
    let width = 0;
    try { width = text.getComputedTextLength(); } catch { width = 0; }
    const bandH = Math.min(fu * 1.4, 6);
    const bandW = width + fu * 0.9;
    fits = width > 0 && fu * 1.4 <= 8.6 && bandW <= lu - 3;
    if (fits) {
      band.setAttribute('x', (lu / 2 - bandW / 2).toFixed(2));
      band.setAttribute('y', (5 - bandH / 2).toFixed(2));
      band.setAttribute('width', bandW.toFixed(2));
      band.setAttribute('height', bandH.toFixed(2));
    }
  }
  label.classList.toggle('off', !fits);
}

/** Registration crosshair: two thin lines through the centre and four corner ticks. */
export function cursorMark(x, y) {
  const lines = 'M0 5H10M5 0V10';
  const ticks = 'M0.6 3V0.6H3M7 0.6H9.4V3M9.4 7V9.4H7M3 9.4H0.6V7';
  return s('g', { class: 'cursor', transform: at(x, y) },
    s('path', { class: 'cursor-under', d: lines + ticks }),
    s('path', { class: 'cursor-line', d: lines + ticks }));
}

/** A plain square outline on a fired cell that is being looked at. */
export function inspectMark(x, y) {
  return s('g', { class: 'inspect', transform: at(x, y) },
    s('rect', { x: 0.3, y: 0.3, width: 9.4, height: 9.4 }));
}

export function pulseRing(x, y) {
  return s('g', { transform: at(x, y) },
    s('circle', { class: 'pulse', cx: 5, cy: 5, r: 4 }));
}
