/**
 * Deterministic pseudo-random number generation.
 *
 * Every fleet layout and every bot decision draws from a seeded generator so
 * that a Battleship game can be replayed exactly from its seed. The same module
 * runs in the browser (offline modes) and on the authoritative server.
 *
 * mulberry32: 32-bit state, one multiply-xor-shift round per draw. O(1) per
 * call, period 2^32. Good enough for a board game, not for anything security
 * related.
 */

/** @typedef {() => number} Rng A function returning a float in [0, 1). */

/**
 * @param {number|string} seed
 * @returns {Rng}
 */
export function makeRng(seed) {
  let state = typeof seed === 'string' ? hashString(seed) : (seed >>> 0);
  if (state === 0) state = 0x9e3779b9;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a, 32-bit. O(n) in string length. */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Integer in [0, n).
 * @param {Rng} rng
 * @param {number} n
 */
export function randInt(rng, n) {
  return Math.floor(rng() * n);
}
