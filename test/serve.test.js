import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const children = [];

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

/** Start the dev server; resolves with its base URL once it prints its URL. */
async function start(cwd = REPO) {
  const port = await freePort();
  // Relative script path: the server must work out its root from where it was launched.
  const child = spawn(process.execPath, [join('tools', 'serve.mjs')], {
    cwd,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  await new Promise((resolveStart, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start within 10 s')), 10000);
    let out = '';
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('http://')) { clearTimeout(timer); resolveStart(); }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}): ${err}`));
    });
  });
  return `http://127.0.0.1:${port}`;
}

let base;
before(async () => { base = await start(); });
after(() => { for (const child of children) child.kill(); });

/** Raw request: fetch() would collapse '/%2e%2e/' before it is sent. */
function rawStatus(path) {
  const { port } = new URL(base);
  return new Promise((resolveStatus, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume();
      resolveStatus(res.statusCode);
    });
    req.once('error', reject);
    req.end();
  });
}

const get = (path, init) => fetch(base + path, { redirect: 'manual', ...init });

test('serves the app shell and modules', async () => {
  const index = await get('/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /^text\/html/);
  await index.arrayBuffer();
  const main = await get('/src/main.js');
  assert.equal(main.status, 200);
  assert.match(main.headers.get('content-type'), /^text\/javascript/);
  await main.arrayBuffer();
});

test('dotfiles and traversal are not served', async () => {
  for (const path of ['/.git/HEAD', '/%2e%2e/package.json', '/.impeccable/x', '/../package.json']) {
    assert.equal(await rawStatus(path), 404, path);
  }
});

test('only GET and HEAD are allowed', async () => {
  const res = await get('/', { method: 'POST' });
  assert.equal(res.status, 405);
  await res.arrayBuffer();
});

test('directory and missing paths answer without crashing', async () => {
  for (const path of ['/src', '/src/', '/nope', '/src/nope.js']) {
    const res = await get(path);
    assert.ok([200, 404].includes(res.status), `${path} -> ${res.status}`);
    await res.arrayBuffer();
  }
  const still = await get('/');
  assert.equal(still.status, 200);
  await still.arrayBuffer();
});

test('Windows 8.3 short names do not reach dotfiles', { skip: process.platform !== 'win32' }, async () => {
  for (const path of ['/GIT~1/HEAD', '/GIT~1/config', '/GITIGN~1']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    await res.arrayBuffer();
  }
});

test('a launch directory with a different drive-letter case still serves', { skip: process.platform !== 'win32' }, async () => {
  const flipped = REPO[0] === REPO[0].toLowerCase()
    ? REPO[0].toUpperCase() + REPO.slice(1)
    : REPO[0].toLowerCase() + REPO.slice(1);
  const other = await start(flipped);
  const res = await fetch(`${other}/`);
  assert.equal(res.status, 200);
  await res.arrayBuffer();
});
