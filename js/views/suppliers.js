// Suppliers (a shop can have 5 or 100): who supplies what, and one-tap order texts when stock runs low.
import * as C from '../core.js';
import { h, toast, showPhone, num, money } from '../util.js';
import { modal, field, inp, confirmBox, contactBtn } from '../ui.js';

export function supplierForm(s0, done) {
  const s = { ...(s0 || {}) };
  const name = inp({ value: s.name || '', placeholder: 'e.g. Mama Njeri Wholesalers' });
  const phone = inp({ type: 'tel', inputmode: 'tel', value: s.phone ? showPhone(s.phone) : '', placeholder: '07xx xxx xxx' });
  const note = inp({ value: s.note || '', placeholder: 'What they supply (optional)' });
  const close = modal(s.id ? 'Edit supplier' : 'New supplier', h('div', {}, field('Name', name), field('Phone (we text orders here)', phone), contactBtn(phone, name), field('Note', note),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      try { Object.assign(s, { name: name.value, phone: phone.value, note: note.value }); const saved = await C.saveSupplier(s); close(); toast('Supplier saved'); done && done(saved); } catch (e) { toast(e.message); }
    } }, 'Save'))));
}

export function openSuppliers(onChange) {
  const q = inp({ class: 'search', placeholder: 'Search suppliers' });
  const list = h('div', {});
  const draw = () => {
    const w = q.value.trim().toLowerCase();
    const rows = C.S.suppliers.filter((s) => !w || s.name.toLowerCase().includes(w) || (s.phone || '').includes(w.replace(/^0/, '254')) || (s.note || '').toLowerCase().includes(w));
    list.replaceChildren(...(rows.length ? rows.slice(0, 60).map((s) => {
      const n = C.S.products.filter((p) => p.supplierId === s.id).length;
      return h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, s.name), h('small', {}, [showPhone(s.phone), n + ' product' + (n === 1 ? '' : 's'), C.owedTo(s) > 0.5 ? 'You owe ' + money(C.owedTo(s)) : '', s.note].filter(Boolean).join(' · '))),
        h('div', {}), h('div', { class: 'pact' },
          h('button', { class: 'btn sm ghost', onclick: () => supplierForm(s, () => { draw(); onChange && onChange(); }) }, 'Edit'),
          h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Delete ' + s.name + '? Their products stay, with no supplier.', 'Delete')) { await C.deleteSupplier(s.id); draw(); onChange && onChange(); } } }, 'Delete')));
    }) : [h('div', { class: 'empty' }, C.S.suppliers.length ? 'No supplier matches.' : 'No suppliers yet. Add the people you buy from, then link each product to its supplier.')]));
  };
  q.addEventListener('input', draw);
  modal('Suppliers', h('div', {}, h('div', { class: 'toolbar' }, q, h('button', { class: 'btn', onclick: () => supplierForm(null, () => { draw(); onChange && onChange(); }) }, '+ Supplier')), list), { wide: true });
  draw();
}

// Low or finished products grouped by supplier. Tick what to order, set the quantity, send one text per supplier.
export function openReorder() {
  const low = C.lowStock();
  const body = h('div', {});
  if (!low.length) body.append(h('div', { class: 'empty' }, 'Nothing is running low.'));
  const groups = new Map();
  for (const p of low) { const k = p.supplierId && C.supplierById(p.supplierId) ? p.supplierId : ''; (groups.get(k) || groups.set(k, []).get(k)).push(p); }
  for (const [sid, items] of groups) {
    const sup = sid ? C.supplierById(sid) : null;
    if (!sup) {
      body.append(h('div', { class: 'card' }, h('h4', {}, 'No supplier set'), h('p', {}, items.map((p) => p.name + ' (' + p.stock + ' left)').join(', ')), h('small', {}, 'Open each product in Stock, tap Edit and choose its supplier to order by text.')));
      continue;
    }
    const rows = items.map((p) => {
      const tick = inp({ type: 'checkbox', checked: true });
      const qty = inp({ type: 'number', inputmode: 'decimal', value: p.reorderQty > 0 ? p.reorderQty : Math.max(10, (p.minStock || 5) * 2), style: 'max-width:90px' });
      return { p, tick, qty, el: h('div', { class: 'trow2' }, h('label', { class: 'chk' }, tick, h('span', {}, h('b', {}, p.name), h('small', {}, ' ' + p.stock + ' left, warn at ' + p.minStock))), qty) };
    });
    const btn = h('button', { class: 'btn', onclick: async () => {
      const lines = rows.filter((r) => r.tick.checked && num(r.qty.value) > 0).map((r) => ({ name: r.p.name, qty: num(r.qty.value) }));
      if (!lines.length) return toast('Tick at least one product');
      if (!sup.phone) return toast('Add ' + sup.name + "'s phone number first");
      const text = C.orderText(sup, lines);
      if (!(await confirmBox('Send this to ' + sup.name + ' (' + showPhone(sup.phone) + ')?\n\n' + text, 'Send SMS'))) return;
      await C.sendSupplierOrder(sup, lines); toast('Order text queued for ' + sup.name);
    } }, 'Text the order to ' + sup.name);
    body.append(h('div', { class: 'card' }, h('h4', {}, sup.name + (sup.phone ? ' · ' + showPhone(sup.phone) : ' · no phone yet')), rows.map((r) => r.el), h('div', { class: 'row end' }, btn)));
  }
  modal('Reorder low stock', body, { wide: true });
}
