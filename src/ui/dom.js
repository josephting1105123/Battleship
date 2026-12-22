// Small DOM helpers shared by the screens.
const SVG_NS = 'http://www.w3.org/2000/svg';

export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

function build(el, attrs, children) {
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === false || value == null) continue;
      if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child.nodeType ? child : String(child));
  }
  return el;
}

/** h('button', {class: 'x', onclick: fn}, 'Label') */
export function h(tag, attrs, ...children) {
  return build(document.createElement(tag), attrs, children);
}

/** Same as h, for SVG elements. */
export function s(tag, attrs, ...children) {
  return build(document.createElementNS(SVG_NS, tag), attrs, children);
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

let announceTimer = 0;
/** Write to the polite live region. Clears first so repeated text is read again. */
export function announce(text) {
  const region = document.getElementById('announce');
  if (!region) return;
  clearTimeout(announceTimer);
  region.textContent = '';
  if (!text) return;
  announceTimer = setTimeout(() => { region.textContent = text; }, 30);
}

export function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isPortrait() {
  return window.matchMedia('(orientation: portrait)').matches;
}

/** Laptop and desktop screens. app.css repeats this query word for word. */
export const DESKTOP_QUERY = '(orientation: landscape) and (min-width: 1000px) and (min-height: 520px)';

export function isDesktop() {
  return window.matchMedia(DESKTOP_QUERY).matches;
}

/** A mouse or trackpad is the primary pointer. */
export function hasMouse() {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/** The verb for player-facing text. */
export const tapWord = () => (hasMouse() ? 'Click' : 'Tap');

export function vibrate(pattern) {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
  } catch {
    // Not allowed or unsupported: ignore.
  }
}

/** Inner size of an element after padding. */
export function contentBox(el) {
  const cs = getComputedStyle(el);
  const px = (v) => parseFloat(v) || 0;
  return {
    w: el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight),
    h: el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom),
  };
}

/** Call fn (once per frame) on resize or rotation. Returns a remover. */
export function onResize(fn) {
  let frame = 0;
  const run = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(fn);
  };
  window.addEventListener('resize', run);
  window.addEventListener('orientationchange', run);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', run);
    window.removeEventListener('orientationchange', run);
  };
}

/** Cancellation token whose sleep() resolves false when cancelled. */
export function makeToken() {
  let cancelled = false;
  const waiting = new Set();
  return {
    get cancelled() { return cancelled; },
    cancel() {
      cancelled = true;
      for (const wake of [...waiting]) wake();
      waiting.clear();
    },
    /** Resolves true after ms, or false right away if cancelled. */
    sleep(ms) {
      return new Promise((resolve) => {
        if (cancelled) { resolve(false); return; }
        const wake = () => { clearTimeout(timer); waiting.delete(wake); resolve(false); };
        const timer = setTimeout(() => { waiting.delete(wake); resolve(true); }, ms);
        waiting.add(wake);
      });
    },
  };
}
