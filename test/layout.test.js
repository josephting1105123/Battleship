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
    [984, 504, 38, 220, 19],
    [1264, 543, 41, 253, 22],
    [1904, 1064, 80, 300, 27],
    [1424, 884, 73, 285, 25],
    [1350, 634, 50, 270, 24],
    [1008, 752, 48, 220, 19],
    [2544, 1424, 80, 300, 27],
    [1520, 714, 57, 300, 27],
  ];
  for (const [boxW, boxH, cell, side, mini] of cases) {
    const at = `${boxW}x${boxH}`;
    assert.deepEqual(battleSizes(boxW, boxH, true), { cell, side, mini }, at);
    const plate = plateSize(cell, false, HEAD_DESKTOP);
    const map = plateSize(mini, false, HEAD_DESKTOP);
    assert.ok(2 * side + plate.w + 40 <= boxW, `${at}: too wide`);
    assert.ok(plate.h + 66 <= boxH, `${at}: too tall`);
    assert.ok(map.w <= side, `${at}: mini-map too wide`);
    assert.ok(map.h + 180 <= plate.h, `${at}: mini-map leaves the log card too short`);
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
  assert.ok(block.includes('column-gap: 20px'));
  assert.ok(block.includes('grid-template-rows: 56px var(--plate-h)'));
  // The rest of what battleSizes reserves: row gap and status. The 64px is Back to menu.
  assert.ok(block.includes('row-gap: 10px'));
  assert.match(block, /\.status\s*\{[^}]*min-height:\s*42px/);
  assert.match(block, /\.foot\s*\{[^}]*gap:\s*8px/);
  assert.match(block, /\.mid \.sheet\s*\{[^}]*grid-column:\s*3/);
  assert.match(block, /\.fire,\s*\.menu-btn\s*\{[^}]*min-height:\s*64px/);
  assert.match(block, /\.tally-row\s*\{[^}]*justify-self:\s*start/);
  assert.match(block, /\.battle \.plate-own\s*\{[^}]*--cell:\s*var\(--cell-b\)/);
  assert.match(block, /margin-top:\s*calc\(var\(--mini-h\) \+ 12px\)/);
});

// The square popup's CSS pins, one test each so that each can fail on its own.
function cssAroundDesktop() {
  const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
  const start = css.indexOf(`@media ${DESKTOP_QUERY} {`);
  const end = css.indexOf('@media (prefers-reduced-motion: reduce)');
  return { before: css.slice(0, start), block: css.slice(start, end) };
}

test('desktop block hides the log card Fire button', () => {
  assert.match(cssAroundDesktop().block, /\.foot \.fire\s*\{[^}]*display:\s*none/);
});

test('desktop block positions the square popup absolutely', () => {
  assert.match(cssAroundDesktop().block, /\.pop\s*\{[^}]*position:\s*absolute/);
});

test('desktop block shows the square popup', () => {
  assert.match(cssAroundDesktop().block, /\.pop\s*\{[^}]*display:\s*block/);
});

test('desktop block keeps a hidden square popup hidden', () => {
  assert.match(cssAroundDesktop().block, /\.pop\[hidden\]\s*\{\s*display:\s*none/);
});

test('the square popup is hidden before the desktop block', () => {
  assert.match(cssAroundDesktop().before, /\.pop\s*\{\s*display:\s*none;?\s*\}/);
});
