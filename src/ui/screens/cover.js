import { h, announce } from '../dom.js';

/** Full-screen hand-over cover for pass-and-play. params: {player, then} */
export function mount(root, { params }) {
  let done = false;
  const name = `Player ${params.player + 1}`;

  // Taps and key repeats from the previous screen must not pass the cover.
  const t0 = performance.now();
  const proceed = () => {
    if (done || performance.now() - t0 < 600) return;
    done = true;
    params.then();
  };
  const onKeydown = (event) => {
    if (event.repeat) event.preventDefault();
  };

  const sub = h('span', { class: 'cover-sub' }, 'Tap when ready');
  const el = h('button', { type: 'button', class: 'cover', onclick: proceed, onkeydown: onKeydown },
    h('span', { class: 'cover-title' }, `Pass to Player\u00a0${params.player + 1}`),
    sub);
  let hintTimer = 0;

  root.append(el);
  announce(`Pass to ${name}. Tap when ready.`);
  el.focus({ preventScroll: true });
  return {
    destroy() { clearTimeout(hintTimer); },
    /** Back gesture: say how to leave for 3 s, and stay. */
    onBack() {
      sub.textContent = 'Go back again to leave';
      announce('Go back again to leave');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { sub.textContent = 'Tap when ready'; }, 3000);
      return true;
    },
  };
}
