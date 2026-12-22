// Mouse input: which clicks fire, and the Click / Tap wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { tapWord } from '../src/ui/dom.js';
import { firesOnClick } from '../src/ui/screens/battle.js';

const aimed = { x: 2, y: 3 };

test('a mouse click on the aimed cell fires, a double-click included', () => {
  assert.equal(firesOnClick(aimed, 2, 3, 1, true), true);
  assert.equal(firesOnClick(aimed, 2, 3, 2, true), true);
});

test('every other click only aims', () => {
  assert.equal(firesOnClick(null, 2, 3, 1, true), false, 'nothing aimed');
  assert.equal(firesOnClick(aimed, 3, 3, 1, true), false, 'another column');
  assert.equal(firesOnClick(aimed, 2, 4, 1, true), false, 'another row');
  assert.equal(firesOnClick(aimed, 2, 3, 0, true), false, 'keyboard click');
  assert.equal(firesOnClick(aimed, 2, 3, 1, false), false, 'touch or pen');
});

test('the wording follows the pointer', (t) => {
  const before = globalThis.window;
  t.after(() => {
    if (before === undefined) delete globalThis.window;
    else globalThis.window = before;
  });
  const pointer = (mouse) => ({
    matchMedia: (query) => ({ matches: mouse && query === '(hover: hover) and (pointer: fine)' }),
  });
  globalThis.window = pointer(true);
  assert.equal(tapWord(), 'Click');
  globalThis.window = pointer(false);
  assert.equal(tapWord(), 'Tap');
});

test('no screen hard-codes "Tap"', () => {
  const dir = new URL('../src/ui/screens/', import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith('.js'));
  assert.ok(files.length > 0);
  for (const name of files) {
    assert.doesNotMatch(readFileSync(new URL(name, dir), 'utf8'), /['"`]Tap |\. Tap /, name);
  }
});
