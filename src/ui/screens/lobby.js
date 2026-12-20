import { h } from '../dom.js';
import { SKILLS } from '../../engine/ai.js';

const KEY = 'salvo.skill';
const LABELS = { recruit: 'Recruit', officer: 'Officer', admiral: 'Admiral' };

function readSkill() {
  try {
    const stored = localStorage.getItem(KEY);
    if (SKILLS.includes(stored)) return stored;
  } catch {
    // Storage blocked: use the default.
  }
  return 'officer';
}

function saveSkill(skill) {
  try {
    localStorage.setItem(KEY, skill);
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
}

export function mount(root, { nav }) {
  let skill = readSkill();
  let started = false;

  const segs = SKILLS.map((id) => h('button', {
    type: 'button', class: 'seg', role: 'radio', 'data-skill': id,
    onclick: () => select(id),
  }, LABELS[id]));

  function select(id, focus = false) {
    skill = id;
    saveSkill(id);
    segs.forEach((seg) => {
      const on = seg.dataset.skill === id;
      seg.setAttribute('aria-checked', String(on));
      seg.tabIndex = on ? 0 : -1;
      if (on && focus) seg.focus();
    });
  }

  const group = h('div', {
    class: 'segments', role: 'radiogroup', 'aria-label': 'Computer skill',
    onkeydown: (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = (SKILLS.indexOf(skill) + step + SKILLS.length) % SKILLS.length;
      select(SKILLS[next], true);
    },
  }, segs);

  const start = (mode) => {
    if (started) return;
    started = true;
    nav.start(mode, skill);
  };

  const el = h('section', { class: 'screen lobby' },
    h('div', { class: 'slab' }, h('h1', { class: 'wordmark' }, 'Salvo')),
    h('div', { class: 'lobby-controls' },
      group,
      h('button', { type: 'button', class: 'btn primary', onclick: () => start('cpu') }, 'Play the computer'),
      h('button', { type: 'button', class: 'btn', onclick: () => start('local') }, 'Pass and play'),
      h('button', { type: 'button', class: 'btn', disabled: true },
        h('span', null, 'Online room'),
        h('span', { class: 'btn-note' }, 'Coming next'))));

  root.append(el);
  select(skill);
  return { destroy() {} };
}
