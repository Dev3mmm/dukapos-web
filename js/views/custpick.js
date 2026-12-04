import * as C from '../core.js';
import { h, money, toast, showPhone, normPhone, canPickContact, pickPhoneContact } from '../util.js';
import { modal, field, inp } from '../ui.js';

const label = (c) => c.name || showPhone(c.phone);
// Matches a typed name, or any part of the number (07xx..., 254..., or just the last digits).
const match = (c, q) => {
  q = String(q || '').trim().toLowerCase(); if (!q) return true;
  const d = q.replace(/\D/g, '');
  return (c.name || '').toLowerCase().includes(q) || (d.length >= 2 && (c.phone.includes(d) || c.phone.includes(d.replace(/^0/, '254'))));
};

// Under a phone + name pair: as the cashier types, saved customers that match show as chips. Tap one to fill both fields.
export function attachSuggest(phone, name, customers, onFill) {
  const box = h('div', { class: 'sugg', hidden: true });
  const upd = (src) => {
    const q = src.value; const digits = q.replace(/\D/g, '');
    if ((src === name && q.trim().length < 2) || (src === phone && digits.length < 3)) { box.hidden = true; return; }
    const hits = customers.filter((c) => match(c, q)).slice(0, 5);
    const exact = hits.length === 1 && normPhone(phone.value) === hits[0].phone && (!name.value || name.value === hits[0].name);
    box.hidden = !hits.length || exact;
    box.replaceChildren(h('small', {}, 'Saved customers:'), ...hits.map((c) => h('button', { type: 'button', class: 'chip hot', onclick: () => {
      phone.value = showPhone(c.phone); name.value = c.name || ''; box.hidden = true;
      phone.dispatchEvent(new Event('input')); name.dispatchEvent(new Event('input')); if (onFill) onFill(c);
    } }, label(c) + ' · ' + showPhone(c.phone))));
  };
  phone.addEventListener('input', () => upd(phone)); name.addEventListener('input', () => upd(name));
  return box;
}

// Full list of saved customers with search, plus a quick form to add a new one.
export async function pickCustomer(onPick) {
  const all = (await C.allCustomers()).sort((a, b) => label(a).localeCompare(label(b)));
  const owing = new Map((await C.debtors()).map((d) => [d.id, d.balance]));
  const q = inp({ class: 'search', placeholder: 'Search name or phone' }); const list = h('div', { class: 'plist' });
  let close;
  const draw = () => {
    const f = all.filter((c) => match(c, q.value)).slice(0, 60);
    list.replaceChildren(...(f.length ? f.map((c) => h('button', { type: 'button', class: 'prd', onclick: () => { close(); onPick(c); } },
      h('div', { class: 'pd-main' }, h('b', {}, label(c)), h('small', {}, showPhone(c.phone))),
      h('div', { class: 'pd-price' }, owing.has(c.id) ? h('b', { class: 'bad' }, 'owes ' + money(owing.get(c.id))) : null),
      h('span', { class: 'pd-add', 'aria-hidden': 'true' }, '\u203A'))) : [h('div', { class: 'empty' }, all.length ? 'No match. Add them below.' : 'No saved customers yet. Add the first one below.')]));
  };
  q.addEventListener('input', draw);
  const nm = inp({ placeholder: 'Name' }); const ph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx' });
  const fromContacts = canPickContact() ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickPhoneContact((n, no) => { ph.value = no; nm.value = n || nm.value; }) }, 'Fill from phone contacts') : null;
  close = modal('Choose customer', h('div', {}, q, list, h('hr'), h('b', {}, 'New customer'), fromContacts,
    h('div', { class: 'grid2' }, field('Phone', ph), field('Name', nm)),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const c = await C.upsertCustomer({ phone: ph.value, name: nm.value }); close(); onPick(c); } catch (e) { toast(e.message); } } }, 'Save and use'))));
  draw(); setTimeout(() => q.focus(), 50);
}
