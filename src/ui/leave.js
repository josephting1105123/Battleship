import { h, s } from './dom.js';

const CHEVRONS = { left: 'M8 1.5 3.5 6 8 10.5', up: 'M1.5 8 6 3.5 10.5 8', down: 'M1.5 4 6 8.5 10.5 4' };

export function chevron(dir = 'left') {
  return s('svg', { viewBox: '0 0 12 12', width: 12, height: 12, 'aria-hidden': 'true', class: 'chev' },
    s('path', { d: CHEVRONS[dir], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }));
}

/**
 * The Leave control shared by battle and placement. With confirm, the first tap
 * asks "Leave game?" for 3 s and a second tap inside that window leaves.
 * arm() puts it into the same asking state without a tap (the Back gesture uses it).
 */
export function makeLeaveControl({ confirm, onLeave }) {
  let armed = false;
  let timer = 0;
  const label = h('span', { class: 'leave-label' }, 'Leave');
  const el = h('button', { type: 'button', class: 'leave', onclick: press }, chevron('left'), label);

  function arm() {
    armed = true;
    label.textContent = 'Leave game?';
    el.classList.add('armed');
    clearTimeout(timer);
    timer = setTimeout(() => {
      armed = false;
      label.textContent = 'Leave';
      el.classList.remove('armed');
    }, 3000);
  }

  function press() {
    if (!confirm || armed) {
      clearTimeout(timer);
      onLeave();
      return;
    }
    arm();
  }

  return { el, arm, destroy() { clearTimeout(timer); } };
}
