/**
 * Where the browser finds the Salvo online host.
 *
 * No DOM here: callers pass `location` in, so node tests can exercise it.
 */

export const SOCKET_URL = 'wss://cards.entropicsoftwarelabs.com/bs';

const SERVER_KEY = 'salvo.server';
const LAN_PORT = 8787;

/**
 * The override is a developer aid, so only a page served from this machine may use
 * it. On the public deploy a crafted link could otherwise point the app at someone
 * else's server and read the room traffic.
 */
export function isLocalPage(location) {
  const host = String(location?.hostname ?? '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost');
}

function readOverride(location) {
  if (!isLocalPage(location)) {
    // Drop anything an earlier visit stored, so it cannot outlive the check.
    try {
      globalThis.sessionStorage?.removeItem(SERVER_KEY);
    } catch { /* storage blocked: nothing was stored */ }
    return null;
  }
  const fromQuery = new URLSearchParams(location?.search ?? '').get('server');
  if (fromQuery && /^wss?:\/\//i.test(fromQuery)) {
    try {
      globalThis.sessionStorage?.setItem(SERVER_KEY, fromQuery);
    } catch { /* storage blocked: the override just will not outlive this load */ }
    return fromQuery;
  }
  try {
    const stored = globalThis.sessionStorage?.getItem(SERVER_KEY);
    return stored && /^wss?:\/\//i.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * ?server=ws... wins on a local page only (and is remembered for this tab); any other
 * page served over http is a LAN or dev host, which runs its own server on 8787;
 * otherwise the public deploy.
 */
export function socketUrl(location) {
  const override = readOverride(location);
  if (override) return override;
  if (location?.protocol === 'http:' && location.hostname) return `ws://${location.hostname}:${LAN_PORT}/bs`;
  return SOCKET_URL;
}

/** The keep-alive target for a socket URL: wss -> https, ws -> http, path /healthz. */
export function healthUrlFor(url) {
  const u = new URL(url);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  u.pathname = '/healthz';
  u.search = '';
  u.hash = '';
  return u.toString();
}
