const ENTRY = 'game';

/**
 * Keeps one history entry on top of the stack while a game is active, so the
 * Back gesture can be answered inside the app instead of leaving the page.
 * Everything goes through `win`, so a fake can stand in for window in tests.
 *
 * isActive(): a game session exists. atRisk(): leaving the page would lose real progress.
 * onBack(): called on Back during a game; true means the app asked the player and stays,
 * false means it has gone to the lobby by itself.
 */
export function createBackGuard({ win = window, isActive, atRisk, onBack }) {
  let unwinding = false; // exit() called history.back(); its popstate is ours
  let gestureArmed = false;
  let unloadArmed = false;

  const isEntry = () => win.history.state?.salvo === ENTRY;

  function push() {
    if (!isEntry()) win.history.pushState({ salvo: ENTRY }, '');
  }

  function onUnload(event) {
    if (!atRisk()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function armUnload() {
    if (unloadArmed) return;
    unloadArmed = true;
    win.addEventListener('beforeunload', onUnload);
  }

  function disarmUnload() {
    if (!unloadArmed) return;
    unloadArmed = false;
    win.removeEventListener('beforeunload', onUnload);
  }

  // Chrome skips entries pushed without a user gesture, so a blocked Back is restored on the next one.
  function onGesture() {
    disarmGesture();
    if (isActive()) push();
  }

  function armGesture() {
    if (gestureArmed) return;
    gestureArmed = true;
    win.addEventListener('click', onGesture, true);
    win.addEventListener('keydown', onGesture, true);
    win.addEventListener('pointerup', onGesture, true); // a touch drag fires no click
  }

  function disarmGesture() {
    if (!gestureArmed) return;
    gestureArmed = false;
    win.removeEventListener('click', onGesture, true);
    win.removeEventListener('keydown', onGesture, true);
    win.removeEventListener('pointerup', onGesture, true);
  }

  function onPop() {
    if (unwinding) {
      unwinding = false;
      // A new game started before this popstate arrived: it still needs its entry.
      if (isActive()) push();
      return;
    }
    if (isEntry()) { // Forward onto our entry
      disarmGesture();
      if (!isActive()) { unwinding = true; win.history.back(); }
      return;
    }
    if (!isActive()) return;
    if (onBack()) {
      armGesture();
    } else {
      disarmUnload();
      disarmGesture();
    }
  }

  win.addEventListener('popstate', onPop);
  // A reload mid-game leaves our entry behind. The nav.lobby() call at startup runs exit(), which unwinds it.

  return {
    /** A game starts or restarts. */
    enter() {
      armUnload();
      push();
    },
    /** The app returns to the lobby by itself. */
    exit() {
      disarmUnload();
      disarmGesture();
      if (isEntry() && !unwinding) {
        unwinding = true;
        win.history.back();
      }
    },
  };
}
