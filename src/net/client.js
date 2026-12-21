/**
 * A thin WebSocket wrapper. It never reconnects by itself: the session owns that
 * policy. No DOM types are touched, so tests inject a fake socket class.
 */
import { healthUrlFor } from './config.js';

const OPEN = 1;

export class SalvoClient {
  #Impl;
  #timers;
  #ws = null;
  #abortConnect = null;
  #listeners = { message: new Set(), close: new Set() };

  constructor({ WebSocketImpl = globalThis.WebSocket, timers = globalThis } = {}) {
    this.#Impl = WebSocketImpl;
    this.#timers = timers;
  }

  /** Resolves when the socket is open; rejects on error, early close or timeout. */
  connect(url, timeoutMs = 10000) {
    this.close();
    return new Promise((resolve, reject) => {
      if (typeof this.#Impl !== 'function') {
        reject(new Error('WebSocket is not available'));
        return;
      }
      let ws;
      try {
        ws = new this.#Impl(url);
      } catch (e) {
        reject(e);
        return;
      }
      this.#ws = ws;
      let settled = false;
      let opened = false;
      const timer = this.#timers.setTimeout(() => fail(new Error('connection timed out')), timeoutMs);
      const fail = (error) => {
        if (settled) return;
        settled = true;
        this.#timers.clearTimeout(timer);
        this.#abortConnect = null;
        this.#release(ws);
        reject(error);
      };
      this.#abortConnect = fail;

      ws.onopen = () => {
        if (settled || this.#ws !== ws) return;
        settled = true;
        opened = true;
        this.#timers.clearTimeout(timer);
        this.#abortConnect = null;
        resolve();
      };
      ws.onerror = () => {
        // After open, browsers follow an error with a close event; that one is reported.
        if (!opened) fail(new Error('connection failed'));
      };
      ws.onclose = () => {
        if (!opened) {
          fail(new Error('closed before it opened'));
          return;
        }
        if (this.#ws !== ws) return;
        this.#ws = null;
        this.#emit('close', undefined);
      };
      ws.onmessage = (event) => {
        if (!opened || this.#ws !== ws || typeof event?.data !== 'string') return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) return;
        this.#emit('message', msg);
      };
    });
  }

  /** @returns {boolean} false when the socket is not open and nothing was sent */
  send(obj) {
    const ws = this.#ws;
    if (!ws || ws.readyState !== OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  /** @returns {() => void} unsubscribe */
  on(type, fn) {
    const set = this.#listeners[type];
    if (!set) throw new Error(`unknown event: ${type}`);
    if (typeof fn !== 'function') throw new TypeError('listener must be a function');
    const entry = (payload) => fn(payload);
    set.add(entry);
    return () => { set.delete(entry); };
  }

  /** Closes silently: 'close' listeners only hear about drops the caller did not ask for. */
  close() {
    if (this.#abortConnect) this.#abortConnect(new Error('closed'));
    if (this.#ws) this.#release(this.#ws);
  }

  #release(ws) {
    ws.onopen = ws.onerror = ws.onclose = ws.onmessage = null;
    if (this.#ws === ws) this.#ws = null;
    try {
      ws.close();
    } catch { /* already closed */ }
  }

  #emit(type, payload) {
    for (const fn of [...this.#listeners[type]]) fn(payload);
  }
}

/**
 * Hits the host's health URL so a sleeping free-tier server starts. Always resolves:
 * a failed or slow fetch must not stop the socket attempt that follows.
 * @returns {Promise<boolean>} whether the host answered ok
 */
export async function wake(url, {
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = 60000,
  onSlow,
  slowMs = 2000,
  timers = globalThis,
} = {}) {
  let slowTimer = null;
  let killTimer = null;
  try {
    const target = healthUrlFor(url);
    const controller = new AbortController();
    if (typeof onSlow === 'function') {
      slowTimer = timers.setTimeout(() => {
        try {
          onSlow();
        } catch { /* a UI callback must not break the wake-up */ }
      }, slowMs);
    }
    killTimer = timers.setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetchImpl(target, { cache: 'no-store', signal: controller.signal });
    return Boolean(res?.ok);
  } catch {
    return false;
  } finally {
    if (slowTimer !== null) timers.clearTimeout(slowTimer);
    if (killTimer !== null) timers.clearTimeout(killTimer);
  }
}
