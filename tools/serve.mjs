// Zero-dependency static server for local development.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { resolve, join, extname, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Canonical root: every containment check runs against this, so the case of the
// launch directory and Windows 8.3 short names cannot change the answer.
const REAL_ROOT = await realpath(ROOT);
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
};

function send(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return send(res, 405, 'Method Not Allowed');
  }

  // Work on the raw path so '..' is still visible (no URL normalisation).
  const rawPath = (req.url || '/').split('?')[0].split('#')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (decoded.includes('\0')) return send(res, 400, 'Bad Request');

  const segments = decoded.split(/[\\/]/).filter((seg) => seg !== '');
  // Dotfiles, Windows 8.3 short names ('~') and alternate data streams (':') are never served.
  if (segments.some((seg) => seg.startsWith('.') || seg.includes('~') || seg.includes(':'))) {
    return send(res, 404, 'Not Found');
  }

  let target = join(REAL_ROOT, ...segments);
  const lexical = relative(REAL_ROOT, target);
  if (lexical.startsWith('..') || isAbsolute(lexical)) return send(res, 403, 'Forbidden');

  try {
    let info = await stat(target);
    if (info.isDirectory()) {
      target = join(target, 'index.html');
      info = await stat(target);
    }
    if (!info.isFile()) return send(res, 404, 'Not Found');
    const real = await realpath(target);
    const rel = relative(REAL_ROOT, real);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).some((part) => part.startsWith('.'))) {
      return send(res, 404, 'Not Found');
    }

    res.writeHead(200, {
      'Content-Type': TYPES[extname(real).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(real);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    send(res, 404, 'Not Found');
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) send(res, 500, 'Server Error');
    else res.destroy();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Salvo dev server: http://${HOST}:${PORT}/`);
});
