// Settings card: the list of ways customers can pay. Add a type, fill its details, remove it later. Shown on receipts, credit texts and the online shop.
import * as C from '../core.js';
import { h, toast } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';

// compact = the same list shown inside Settings > Credit reminders. Both copies refresh together when one is changed.
export function methodsCard({ compact = false } = {}) {
  const card = h('div', compact ? { class: 'inner' } : { class: 'card', id: 'methods-card' });
  const redraw = () => dispatchEvent(new Event('methodschanged'));
  const onChange = () => { if (!card.isConnected) { removeEventListener('methodschanged', onChange); return; } build(); };
  addEventListener('methodschanged', onChange);
  function build() { card.replaceChildren(...body()); }
  function body() {
  const out = []; const card = { append: (...x) => out.push(...x) };
  if (!compact) card.append(h('h4', {}, 'Payment methods'), h('p', {}, 'The ways customers can pay you. These appear in the till, on receipts, in credit reminder texts and on your online shop. Tick "Tell customers" for the ones they should see.'));
  else card.append(h('small', {}, 'How customers pay you. These words go into the reminder text. Add, change or remove a way to pay here.'));
  for (const m of C.S.methods) {
    const t = C.METHOD_TYPES[m.type]; const txt = C.methodText(m);
    card.append(h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, m.label), h('small', {}, (t ? t.label : m.type) + (txt ? ' · ' + txt : ''))),
      h('div', { class: 'pnum' }, h('small', {}, m.show === false ? 'not shown to customers' : 'shown to customers')),
      h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => edit(m) }, 'Edit'), h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Remove ' + m.label + '?', 'Remove')) { await C.deleteMethod(m.id); redraw(); } } }, 'Remove'))));
  }
  if (!C.S.methods.length) card.append(h('div', { class: 'empty' }, 'No payment methods yet.'));
  card.append(h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => edit(null) }, '+ Add a payment method')),
    C.payInfoText() ? h('small', {}, 'Customers are told: Please pay ' + C.payInfoText()) : null);
  return out;
  }

  function edit(m0) {
    const m = { ...(m0 || { type: '', show: true }) };
    const body = h('div', {}); let close;
    const typeSel = sel([['', 'Choose what it is...'], ...Object.entries(C.METHOD_TYPES).map(([k, v]) => [k, v.label])], m.type);
    const inputs = {}; const label = inp({ value: m.label || '', placeholder: 'Name shown in the list (optional)' }); const show = inp({ type: 'checkbox', checked: m.show !== false });
    const drawFields = () => {
      const t = C.METHOD_TYPES[typeSel.value]; body.replaceChildren();
      if (!t) return;
      for (const k in inputs) delete inputs[k];
      t.fields.forEach(([k, lab]) => { inputs[k] = inp({ value: m[k] || '', inputmode: /number|paybill/.test(k) ? 'numeric' : undefined, placeholder: lab }); body.append(field(lab, inputs[k])); });
      body.append(field('Name in my list', label), h('label', { class: 'chk' }, show, h('span', {}, 'Tell customers (receipts, credit texts, online shop)')),
        h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
          try { const o = { ...m, type: typeSel.value, label: label.value, show: show.checked }; for (const k in inputs) o[k] = inputs[k].value.trim(); await C.saveMethod(o); close(); redraw(); toast('Saved'); } catch (e) { toast(e.message, 3500); }
        } }, 'Save')));
    };
    typeSel.addEventListener('change', drawFields);
    close = modal(m0 ? 'Edit payment method' : 'Add a payment method', h('div', {}, field('Type', typeSel), body)); drawFields();
  }
  build();
  return card;
}
