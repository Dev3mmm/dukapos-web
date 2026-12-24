// Shared UI pieces: modal, form fields, sub-tabs.
import { h, canPickContact, pickPhoneContact } from './util.js';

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

// A product dropdown with a search box above it: typing narrows the options so nobody scrolls a long list.
// Returns { select, box }; put box in the form, read select.value.
export function productSelect(products, label = (p) => p.name, findFn) {
  const select = h('select', {}); const note = h('small', {});
  const fill = (list) => { const keep = select.value; select.replaceChildren(...list.map((p) => h('option', { value: p.id, selected: p.id === keep }, label(p)))); note.textContent = list.length ? '' : 'No product matches'; };
  fill(products);
  const search = inp({ class: 'search', placeholder: 'Search product (name, part no, barcode)', oninput: () => { const w = search.value.trim(); fill(w && findFn ? findFn(w) : products); } });
  return { select, box: h('div', {}, search, select, note) };
}

// Sub-tabs that keep every panel in one screen. panels = [[key, label, renderFn]]
// Any long list of rows (more than 5) gets a quick "type to filter" box, unless the panel already has its own search.
function addFilter(body) {
  const rows = [...body.querySelectorAll('.prow, .srow')];
  if (rows.length < 6 || body.querySelector('.search, input[type=search]')) return;
  const q = h('input', { class: 'search listfilter', type: 'search', placeholder: 'Search this list' });
  q.addEventListener('input', () => { const w = q.value.trim().toLowerCase(); rows.forEach((r) => { r.hidden = !!w && !r.textContent.toLowerCase().includes(w); }); });
  body.prepend(h('div', { class: 'toolbar' }, q));
}
export function subtabs(panels, start) {
  const body = h('div', { class: 'subbody' });
  const bar = h('div', { class: 'subtabs' });
  let cur;
  const show = async (key) => {
    cur = key;
    [...bar.children].forEach((b) => b.classList.toggle('on', b.dataset.k === key));
    body.replaceChildren(); const p = panels.find((x) => x[0] === key);
    body.append(await p[2]());
    addFilter(body);
  };
  panels.forEach(([k, label]) => bar.append(h('button', { 'data-k': k, onclick: () => show(k) }, label)));
  const root = h('div', { class: 'subwrap' }, bar, body);
  root.refresh = () => show(cur);
  show(start || panels[0][0]);
  return root;
}

export function confirmBox(msg, yesLabel = 'Yes', noLabel = 'Cancel', danger = true) {
  return new Promise((res) => {
    const close = modal('Please confirm', h('div', {},
      h('p', {}, msg),
      h('div', { class: 'row end' },
        h('button', { class: 'btn ghost', onclick: () => { res(false); close(); } }, noLabel),
        h('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: () => { res(true); close(); } }, yesLabel))), { onClose: () => res(false) });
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

// Jumps to More > Settings and scrolls to one card (cloud-card, stk-card, hub-card, methods-card). Used by every "turn this on in Settings" message.
export function gotoSettings(id) {
  document.querySelectorAll('.modal-wrap').forEach((m) => m.remove());
  const more = document.querySelector('.nav button[data-k="more"]'); if (more) more.click();
  let tries = 0;
  const step = () => {
    const tab = document.querySelector('.subtabs [data-k="settings"]');
    if (tab && !document.getElementById(id)) tab.click();
    const el = document.getElementById(id);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2500); return; }
    if (++tries < 25) setTimeout(step, 200);
  };
  setTimeout(step, 150);
}
export const settingsLink = (text, id) => h('button', { class: 'link', type: 'button', onclick: () => gotoSettings(id) }, text);

// "From phone contacts" button for a phone + name pair (only inside the Android app). Fills the phone, and the name when it is still empty.
export function contactBtn(phone, name) {
  if (!canPickContact()) return null;
  return h('button', { type: 'button', class: 'link', onclick: () => pickPhoneContact((n, no) => { phone.value = no; if (name && !name.value) name.value = n; phone.dispatchEvent(new Event('input')); }) }, 'Choose from phone contacts');
}
