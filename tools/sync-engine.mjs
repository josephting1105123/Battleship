// Copies src/engine/rules.js into the Card Games server with a stamped header.
//   node tools/sync-engine.mjs <card-games-dir> [--check]
// The server must run the exact rules the client does, so the copy carries a hash of
// its body: a hand edit or a stale copy is caught by --check (and by Card Games' CI).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SOURCE_PATH = join(HERE, '..', 'src', 'engine', 'rules.js');
export const COPY_RELATIVE = join('server', 'battleship', 'rules.js');

const HEADER_PREFIX = '// Synced from Battleship src/engine/rules.js by tools/sync-engine.mjs. Do not edit. sha256:';
const HEX_LENGTH = 64;

export function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The file text to write on the server: one header line, then the source untouched. */
export function stamp(sourceText) {
  if (typeof sourceText !== 'string') throw new TypeError('source must be a string');
  // A CRLF checkout would hash differently from the LF file the server tests see.
  if (sourceText.includes('\r')) throw new Error('source contains CR (CRLF line endings); convert it to LF first');
  return `${HEADER_PREFIX}${sha256(sourceText)}\n${sourceText}`;
}

/**
 * @param {string} sourceText Battleship's rules.js
 * @param {string|null|undefined} copyText the server copy, or null when it does not exist
 * @returns {{ok:boolean, reason:string}}
 */
export function checkCopy(sourceText, copyText) {
  if (copyText === null || copyText === undefined) return { ok: false, reason: 'the copy is missing' };
  if (!copyText.startsWith(HEADER_PREFIX)) return { ok: false, reason: 'the copy has no sync header' };
  const hexEnd = HEADER_PREFIX.length + HEX_LENGTH;
  const stamped = copyText.slice(HEADER_PREFIX.length, hexEnd);
  if (!/^[0-9a-f]{64}$/.test(stamped) || copyText[hexEnd] !== '\n') {
    return { ok: false, reason: 'the copy has a malformed sync header' };
  }
  const body = copyText.slice(hexEnd + 1);
  if (sha256(body) !== stamped) {
    return { ok: false, reason: 'the copy was hand-edited: its body does not match its stamp' };
  }
  if (body !== sourceText) {
    return { ok: false, reason: 'the copy is stale: its body differs from src/engine/rules.js' };
  }
  return { ok: true, reason: 'in sync' };
}

const USAGE = 'usage: node tools/sync-engine.mjs <card-games-dir> [--check]';

/**
 * @returns {number} exit code: 0 ok, 1 check failed, 2 usage error
 */
export function run(argv, { out = console.log, err = console.error, sourcePath = SOURCE_PATH } = {}) {
  const flags = argv.filter((a) => a.startsWith('--'));
  const positional = argv.filter((a) => !a.startsWith('--'));
  if (flags.some((f) => f !== '--check') || positional.length !== 1) {
    err(USAGE);
    return 2;
  }
  const check = flags.length > 0;
  const dir = resolve(positional[0]);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    err(`${USAGE}\nnot a directory: ${dir}`);
    return 2;
  }

  const sourceText = readFileSync(sourcePath, 'utf8');
  const target = join(dir, COPY_RELATIVE);
  const copyText = existsSync(target) ? readFileSync(target, 'utf8') : null;

  if (check) {
    const r = checkCopy(sourceText, copyText);
    if (!r.ok) {
      err(`${target}: ${r.reason}. Run: node tools/sync-engine.mjs ${positional[0]}`);
      return 1;
    }
    out(`${target}: ${r.reason}`);
    return 0;
  }

  let stamped;
  try {
    stamped = stamp(sourceText);
  } catch (e) {
    err(e.message);
    return 1;
  }
  if (copyText === stamped) {
    out(`${target}: already in sync`);
    return 0;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, stamped, 'utf8');
  out(`wrote ${target}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = run(process.argv.slice(2));
}
