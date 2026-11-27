// Shared UI pieces: modal, form fields, sub-tabs.
import { h } from './util.js';

export function modal(title, body, { wide = false, onClose } = {}) {
  const close = () => { wrap.remove(); onClose && onClose(); };
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'modal' + (wide ? ' wide' : '') },
      h('div', { class: 'modal-head' }, h('b', {}, title), h('button', { class: 'x', onclick: close, 'aria-label': 'Close' }, '×')),
      h('div', { class: 'modal-body' }, body)));
  document.body.append(wrap);
  const first = wrap.querySelector('input:not(.search),select,textarea'); if (first && !first.readOnly) setTimeout(() => first.focus(), 30);
  return close;
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);
}
export const inp = (attrs = {}) => h('input', { autocomplete: 'off', ...attrs });
export const sel = (opts, value, attrs = {}) => h('select', attrs, opts.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));

// Sub-tabs that keep every panel in one screen. panels = [[key, label, renderFn]]
export function subtabs(panels, start) {
  const body = h('div', { class: 'subbody' });
  const bar = h('div', { class: 'subtabs' });
  let cur;
  const show = async (key) => {
    cur = key;
    [...bar.children].forEach((b) => b.classList.toggle('on', b.dataset.k === key));
    body.replaceChildren(); const p = panels.find((x) => x[0] === key);
    body.append(await p[2]());
  };
  panels.forEach(([k, label]) => bar.append(h('button', { 'data-k': k, onclick: () => show(k) }, label)));
  const root = h('div', { class: 'subwrap' }, bar, body);
  root.refresh = () => show(cur);
  show(start || panels[0][0]);
  return root;
}

export function confirmBox(msg, yesLabel = 'Yes') {
  return new Promise((res) => {
    const close = modal('Please confirm', h('div', {},
      h('p', {}, msg),
      h('div', { class: 'row end' },
        h('button', { class: 'btn ghost', onclick: () => { res(false); close(); } }, 'Cancel'),
        h('button', { class: 'btn danger', onclick: () => { res(true); close(); } }, yesLabel))), { onClose: () => res(false) });
  });
}
export function askPin(label = 'Owner PIN') {
  return new Promise((res) => {
    const i = inp({ type: 'password', inputmode: 'numeric', maxlength: 8, placeholder: '••••' });
    const go = () => { res(i.value); close(); };
    i.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    const close = modal(label, h('div', {}, i, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: go }, 'OK'))), { onClose: () => res(null) });
  });
}

// Android Back button: close the scanner or the top dialog first. Returns true when something was closed.
window.dukaBack = () => {
  const layers = [...document.querySelectorAll('.scan-overlay, .modal-wrap')];
  const top = layers[layers.length - 1]; if (!top) return false;
  const btn = top.querySelector('.x') || [...top.querySelectorAll('button')].find((b) => /^(Done|Cancel)$/.test(b.textContent.trim()));
  if (btn) { btn.click(); return true; }
  top.remove(); return true;
};
