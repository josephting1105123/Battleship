import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stamp, checkCopy, sha256, run, COPY_RELATIVE } from '../tools/sync-engine.mjs';

const SRC = 'export const A = 1;\nexport const B = 2;\n';

test('stamp prepends one header line and keeps the body byte for byte', () => {
  const copy = stamp(SRC);
  const [header, ...rest] = copy.split('\n');
  assert.equal(
    header,
    `// Synced from Battleship src/engine/rules.js by tools/sync-engine.mjs. Do not edit. sha256:${sha256(SRC)}`,
  );
  assert.equal(rest.join('\n'), SRC);
  assert.match(sha256(SRC), /^[0-9a-f]{64}$/);
});

test('a fresh stamp passes the check', () => {
  assert.deepEqual(checkCopy(SRC, stamp(SRC)), { ok: true, reason: 'in sync' });
});

test('a missing copy is reported', () => {
  const r = checkCopy(SRC, null);
  assert.equal(r.ok, false);
  assert.match(r.reason, /missing/);
});

test('a hand edit is detected: body no longer matches its stamp', () => {
  const edited = stamp(SRC).replace('A = 1', 'A = 99');
  const r = checkCopy(SRC, edited);
  assert.equal(r.ok, false);
  assert.match(r.reason, /hand-edited/);
});

test('a stale copy is detected: valid stamp, older source', () => {
  const r = checkCopy(`${SRC}export const C = 3;\n`, stamp(SRC));
  assert.equal(r.ok, false);
  assert.match(r.reason, /stale/);
});

test('a copy without a header or with a mangled one fails', () => {
  assert.match(checkCopy(SRC, SRC).reason, /no sync header/);
  const mangled = stamp(SRC).replace(/sha256:[0-9a-f]{4}/, 'sha256:zzzz');
  assert.equal(checkCopy(SRC, mangled).ok, false);
});

test('a source with CR is refused', () => {
  assert.throws(() => stamp('a\r\nb\r\n'), /CR/);
});

test('run: writes the copy, then --check passes, then a hand edit fails it', () => {
  const root = mkdtempSync(join(tmpdir(), 'salvo-sync-'));
  try {
    const sourcePath = join(root, 'rules.js');
    writeFileSync(sourcePath, SRC);
    const cg = join(root, 'cg');
    mkdirSync(cg);
    const io = { out: () => {}, err: () => {}, sourcePath };

    assert.equal(run([cg, '--check'], io), 1, 'missing copy fails the check');
    assert.equal(existsSync(join(cg, COPY_RELATIVE)), false, '--check writes nothing');
    assert.equal(run([cg], io), 0);
    assert.equal(readFileSync(join(cg, COPY_RELATIVE), 'utf8'), stamp(SRC));
    assert.equal(run([cg, '--check'], io), 0);

    writeFileSync(join(cg, COPY_RELATIVE), stamp(SRC).replace('B = 2', 'B = 3'));
    assert.equal(run([cg, '--check'], io), 1);
    assert.equal(run([cg], io), 0, 'a plain run repairs it');
    assert.equal(run([cg, '--check'], io), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('run: usage errors exit 2', () => {
  const messages = [];
  const io = { out: () => {}, err: (m) => messages.push(m) };
  assert.equal(run([], io), 2);
  assert.equal(run(['/definitely/not/here/salvo'], io), 2);
  assert.equal(run(['x', 'y'], io), 2);
  assert.equal(run(['x', '--nope'], io), 2);
  assert.ok(messages.every((m) => m.includes('usage')));
});

test('run: refuses a CRLF source without writing', () => {
  const root = mkdtempSync(join(tmpdir(), 'salvo-sync-'));
  try {
    const sourcePath = join(root, 'rules.js');
    writeFileSync(sourcePath, 'a\r\nb\r\n');
    const cg = join(root, 'cg');
    mkdirSync(cg);
    assert.equal(run([cg], { out: () => {}, err: () => {}, sourcePath }), 1);
    assert.equal(existsSync(join(cg, COPY_RELATIVE)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
