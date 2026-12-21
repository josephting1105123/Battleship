import { h, announce } from '../dom.js';
import { makeLeaveControl } from '../leave.js';
import { createOnlineSession } from '../../game/online.js';
import { socketUrl } from '../../net/config.js';

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
const SITE = 'https://josephting1105123.github.io/Battleship/';
const UNREACHABLE = "Can't reach the server. Check your connection and try again.";
const ERRORS = {
  no_room: 'No room with that code',
  room_full: 'That room is full',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  server_full: 'The server is full right now. Try again in a few minutes.',
};

/** Typed or pasted text -> a room code prefix: upper case, only the code alphabet, at most five. */
export function normalizeCode(text) {
  let out = '';
  for (const ch of String(text ?? '').toUpperCase()) {
    if (CODE_ALPHABET.includes(ch)) out += ch;
  }
  return out.slice(0, CODE_LENGTH);
}

/** '#ab3cd' -> 'AB3CD'; null unless the whole hash is a valid code. */
export function codeFromHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '').toUpperCase();
  return raw.length === CODE_LENGTH && [...raw].every((c) => CODE_ALPHABET.includes(c)) ? raw : null;
}

/** The one plain line shown for a failed start. */
export function errorCopy(code) {
  return typeof code === 'string' && Object.hasOwn(ERRORS, code) ? ERRORS[code] : UNREACHABLE;
}

/** params: {} | {join: code} | {session} (a live session whose opponent left, back to waiting). */
export function mount(root, { nav, params = {} }) {
  let session = params.session ?? null;
  let handedOff = false; // once the next screen owns the session, this screen must not leave it
  let destroyed = false;
  let attempt = 0; // a late answer from an abandoned attempt is ignored
  let again = showChoice;
  let shown = '';
  let waitNote = 'Waiting for an opponent';
  let waitLine = null;
  let shareBtn = null;
  let copyTimer = 0;
  let offs = [];

  const leave = makeLeaveControl({ confirm: false, onLeave: () => nav.lobby() });
  const title = h('h1', { class: 'wordmark' }, 'Salvo');
  const controls = h('div', { class: 'lobby-controls' });
  const el = h('section', { class: 'screen lobby online' },
    leave.el,
    h('div', { class: 'slab' }, title),
    controls);
  root.append(el);

  function setTitle(code) {
    title.textContent = code ?? 'Salvo';
    title.classList.toggle('code', code !== null);
    if (code) title.setAttribute('aria-label', `Room code ${[...code].join(' ')}`);
    else title.removeAttribute('aria-label');
  }

  function dropSession() {
    offs.forEach((off) => off());
    offs = [];
    if (session && !handedOff) session.leave();
    session = null;
  }

  // ---- views ---------------------------------------------------------------
  function showChoice() {
    shown = 'choice';
    setTitle(null);
    controls.replaceChildren(
      h('button', { type: 'button', class: 'btn primary', onclick: () => connect({ create: true }) }, 'Create room'),
      h('button', { type: 'button', class: 'btn', onclick: showJoin }, 'Join room'));
    announce('Online room');
  }

  function showJoin() {
    shown = 'join';
    setTitle(null);
    const input = h('input', {
      type: 'text', class: 'code-input', inputmode: 'text', autocapitalize: 'characters',
      autocomplete: 'off', spellcheck: 'false', maxlength: CODE_LENGTH, 'aria-label': 'Room code',
      placeholder: 'CODE',
    });
    const joinBtn = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: submit }, 'Join');
    function sync() {
      const code = normalizeCode(input.value);
      if (input.value !== code) input.value = code;
      joinBtn.disabled = code.length !== CODE_LENGTH;
    }
    function submit() {
      const code = normalizeCode(input.value);
      if (code.length === CODE_LENGTH) connect({ join: code });
    }
    input.addEventListener('input', sync);
    // maxlength would cut a pasted "AB3 CD-E" before it could be cleaned, so clean it first.
    input.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text');
      if (typeof text !== 'string') return;
      event.preventDefault();
      input.value = normalizeCode(text);
      sync();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
    controls.replaceChildren(
      input,
      joinBtn,
      h('button', { type: 'button', class: 'btn', onclick: showChoice }, 'Back'));
    input.focus();
    announce('Join room. Enter the five character code.');
  }

  function showConnecting() {
    shown = 'connecting';
    setTitle(null);
    const slow = h('p', { class: 'room-line', hidden: true }, 'Waking the server. This can take up to a minute.');
    controls.replaceChildren(h('p', { class: 'room-line', role: 'status' }, 'Connecting'), slow);
    announce('Connecting');
    return () => { slow.hidden = false; announce(slow.textContent); };
  }

  function showWaiting(note = waitNote) {
    shown = 'waiting';
    waitNote = note;
    setTitle(session.code);
    shareBtn = h('button', { type: 'button', class: 'btn primary', onclick: share }, 'Share');
    waitLine = h('p', { class: 'room-line', role: 'status' }, note);
    controls.replaceChildren(shareBtn, waitLine);
    announce(`Room ${[...(session.code ?? '')].join(' ')}. ${note}`);
  }

  function showError(code) {
    shown = 'error';
    setTitle(null);
    const retry = again;
    controls.replaceChildren(
      h('p', { class: 'room-line room-error', role: 'alert' }, errorCopy(code)),
      h('button', { type: 'button', class: 'btn primary', onclick: () => retry() }, 'Try again'));
  }

  // ---- sharing -------------------------------------------------------------
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(session?.code ?? '');
    } catch {
      return; // no clipboard here: the code is on screen to read out
    }
    if (destroyed || !shareBtn) return;
    shareBtn.textContent = 'Copied';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { if (shareBtn) shareBtn.textContent = 'Share'; }, 2000);
  }

  async function share() {
    const code = session?.code;
    if (!code) return;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: `Join my Salvo game: ${code}`, url: `${SITE}#${code}` });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return; // the player closed the share sheet
      }
    }
    await copyCode();
  }

  // ---- connecting ------------------------------------------------------------
  function connect(opts) {
    dropSession();
    const mine = ++attempt;
    again = () => connect(opts);
    const s = createOnlineSession({ url: socketUrl(location) });
    session = s;
    const onSlow = showConnecting();
    s.start({ ...opts, onSlow: () => { if (mine === attempt && !destroyed) onSlow(); } }).then(
      () => {
        if (mine !== attempt || destroyed) return;
        watch(s);
        check(s);
      },
      (err) => {
        if (mine !== attempt || destroyed) return;
        session = null;
        showError(err?.code);
      });
  }

  function watch(s) {
    offs.push(
      s.on('state', () => check(s)),
      s.on('connection', (state) => {
        if (destroyed || s !== session) return;
        if (state === 'gone') {
          dropSession();
          again = showChoice;
          showError('unreachable');
        } else if (waitLine) {
          waitLine.textContent = state === 'lost' ? 'Reconnecting…' : waitNote;
        }
      }));
  }

  function check(s) {
    if (destroyed || !s || s !== session) return;
    if (s.phase === 'place0') {
      handedOff = true;
      offs.forEach((off) => off());
      offs = [];
      nav.onlineReady(s);
    } else if (s.phase === 'waiting' && shown !== 'waiting') {
      showWaiting();
    }
  }

  if (session) {
    watch(session);
    showWaiting('Your opponent left. Waiting for a new opponent.');
    // The opponent may already be back: look once the screen is the current one.
    queueMicrotask(() => check(session));
  } else if (params.join) {
    connect({ join: params.join });
  } else {
    showChoice();
  }

  return {
    /** The session this screen still owns, so main can guard it before any hand-off. */
    roomSession: () => (handedOff ? null : session),
    destroy() {
      destroyed = true;
      clearTimeout(copyTimer);
      leave.destroy();
      offs.forEach((off) => off());
      offs = [];
      if (session && !handedOff) session.leave();
    },
  };
}
