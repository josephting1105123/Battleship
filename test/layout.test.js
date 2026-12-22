// Desktop layout sizes, and the media query the CSS and the JS have to share.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESKTOP_QUERY } from '../src/ui/dom.js';
import { battleSizes, plateSize, HEAD_DESKTOP } from '../src/ui/plate.js';

test('battleSizes keeps phone landscape sizes', () => {
  assert.deepEqual(battleSizes(828, 374, false), { cell: 27, mid: 190 });
  assert.deepEqual(battleSizes(651, 359, false), { cell: 20, mid: 156 });
});

test('battleSizes on desktop fills the box without overflowing it', () => {
  const cases = [
    [984, 504, 33, 220],
    [1264, 543, 46, 220],
    [1904, 1064, 74, 267],
    [1424, 884, 54, 220],
    [1350, 634, 50, 220],
    [1008, 752, 34, 220],
    [2544, 1424, 80, 300],
  ];
  for (const [boxW, boxH, cell, mid] of cases) {
    const at = `${boxW}x${boxH}`;
    assert.deepEqual(battleSizes(boxW, boxH, true), { cell, mid }, at);
    const plate = plateSize(cell, false, HEAD_DESKTOP);
    assert.ok(2 * plate.w + mid + 32 <= boxW, `${at}: too wide`);
    assert.ok(plate.h <= boxH, `${at}: too tall`);
  }
});

test('app.css has one desktop block, gated like isDesktop()', () => {
  const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
  const open = `@media ${DESKTOP_QUERY} {`;
  assert.equal(css.split(open).length - 1, 1);
  const start = css.indexOf(open);
  const shortLandscape = css.lastIndexOf('@media (orientation: landscape) and (max-height: 430px)');
  const reducedMotion = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(shortLandscape >= 0 && shortLandscape < start);
  assert.ok(start < reducedMotion);
  const block = css.slice(start, reducedMotion);
  assert.ok(block.includes(`--head: ${HEAD_DESKTOP}px`));
  assert.ok(block.includes('column-gap: 16px'));
});
