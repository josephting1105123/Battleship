import { startOcean } from './ui/ocean.js';
import { createBackGuard } from './ui/back.js';
import { createSession } from './game/controller.js';
import { clear, announce } from './ui/dom.js';
import * as lobby from './ui/screens/lobby.js';
import * as place from './ui/screens/place.js';
import * as cover from './ui/screens/cover.js';
import * as battle from './ui/screens/battle.js';
import * as result from './ui/screens/result.js';

const app = document.getElementById('app');
let session = null;
let current = null;
let unlockTimer = 0;
let nextLock = 250;

/** Swap screens. Input is ignored briefly so a double tap cannot hit the next screen. */
function show(screen, params = {}, lockMs = nextLock) {
  nextLock = 250;
  current?.destroy?.();
  current = null;
  clear(app);
  announce('');
  app.dataset.locked = '';
  clearTimeout(unlockTimer);
  unlockTimer = setTimeout(() => { delete app.dataset.locked; }, lockMs);
  current = screen.mount(app, { session, nav, params });
}

// Back during a game asks the screen first; with nothing to protect it goes to the lobby.
const backGuard = createBackGuard({
  isActive: () => session !== null,
  atRisk: () => session?.phase === 'battle' || session?.phase === 'place1',
  onBack() {
    if (current?.onBack?.()) return true;
    session = null;
    show(lobby);
    return false;
  },
});

const nav = {
  lobby() {
    session = null;
    show(lobby);
    backGuard.exit();
  },
  start(mode, skill) {
    session = createSession({ mode, skill });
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
    session = session.rematch();
    backGuard.enter();
    nav.place(0);
  },
};

startOcean(document.getElementById('ocean'));
nav.lobby();
