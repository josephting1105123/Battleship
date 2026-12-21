import { startOcean } from './ui/ocean.js';
import { createBackGuard } from './ui/back.js';
import { createSession } from './game/controller.js';
import { clear, announce } from './ui/dom.js';
import * as lobby from './ui/screens/lobby.js';
import * as place from './ui/screens/place.js';
import * as cover from './ui/screens/cover.js';
import * as battle from './ui/screens/battle.js';
import * as result from './ui/screens/result.js';
import * as onlineScreen from './ui/screens/online.js';

const app = document.getElementById('app');
let session = null;
let current = null;
let roomOpen = false; // the room screen is up before any session is handed to main
let unlockTimer = 0;
let nextLock = 250;

/** Swap screens. Input is ignored briefly so a double tap cannot hit the next screen. */
function show(screen, params = {}, lockMs = nextLock) {
  nextLock = 250;
  current?.destroy?.();
  current = null;
  roomOpen = screen === onlineScreen;
  clear(app);
  announce('');
  app.dataset.locked = '';
  clearTimeout(unlockTimer);
  unlockTimer = setTimeout(() => { delete app.dataset.locked; }, lockMs);
  current = screen.mount(app, { session, nav, params });
}

/** Leaving an online game for good tells the server; the session cannot be reused. */
function endOnline() {
  if (session?.mode === 'online') session.leave();
}

// A freshly created or joined room is owned by the room screen until it hands the session over.
const live = () => session ?? current?.roomSession?.() ?? null;

// Back during a game asks the screen first; with nothing to protect it goes to the lobby.
const backGuard = createBackGuard({
  isActive: () => session !== null || roomOpen,
  atRisk: () => {
    const s = live();
    // A session still "Connecting" has no code yet: nothing to lose, so no prompt.
    if (s?.mode === 'online') return s.code !== null && ['waiting', 'place0', 'battle'].includes(s.phase);
    return s?.phase === 'battle' || s?.phase === 'place1';
  },
  onBack() {
    if (current?.onBack?.()) return true;
    endOnline();
    session = null;
    show(lobby);
    return false;
  },
});

const nav = {
  lobby() {
    endOnline();
    session = null;
    show(lobby);
    backGuard.exit();
  },
  start(mode, skill) {
    session = createSession({ mode, skill });
    backGuard.enter();
    nav.place(0);
  },
  /** params: {} | {join: code} | {session} to reuse a live online session. */
  online(params = {}) {
    show(onlineScreen, params);
    backGuard.enter();
  },
  /** The room screen found an opponent: the online session becomes the game. */
  onlineReady(s) {
    session = s;
    backGuard.enter();
    nav.place(0);
  },
  place(seat) {
    show(place, { seat });
  },
  cover(player, then) {
    // Whatever the cover reveals gets a longer lock: a double tap on the cover must not press its buttons.
    show(cover, { player, then: () => { nextLock = 600; then(); } });
  },
  battle(seat, extra = {}) {
    show(battle, { seat, ...extra });
  },
  result() {
    show(result);
  },
  rematch() {
    if (session?.mode === 'online') {
      return session.rematch(); // false when not sent; the result screen moves when the phase goes back to placing
    }
    session = session.rematch();
    backGuard.enter();
    nav.place(0);
  },
};

// A socket that dropped while the page was hidden is tried again at once, not after the next timer.
document.addEventListener('visibilitychange', () => {
  const s = live();
  if (!document.hidden && s?.mode === 'online') s.retryNow();
});

startOcean(document.getElementById('ocean'));
nav.lobby();

// An invite link carries the room code in the hash: join it and clear the hash so a reload does not re-join.
function openInvite() {
  const code = onlineScreen.codeFromHash(location.hash);
  if (!code) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  nav.online({ join: code });
}
openInvite();

// A link pasted into a tab that is already open only changes the hash. Mid-game it is ignored (and kept).
window.addEventListener('hashchange', () => {
  if (session === null && !roomOpen) openInvite();
});
