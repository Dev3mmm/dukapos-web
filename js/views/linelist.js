// A receipt-style list to build up in one go: search a product from the shop (or type something else, like "Delivery fee"), set quantity and price, see the total.
// Used for what customers owe us and what we owe suppliers.
import * as C from '../core.js';
import { h, money, num } from '../util.js';
import { inp } from '../ui.js';

export function itemList({ useCost = false } = {}) {
  const lines = [];
  const q = inp({ class: 'search', placeholder: 'Search a product, or type e.g. Delivery fee' });
  const hits = h('div', { class: 'chips scroll' }); const list = h('div', {}); const tot = h('div', { class: 'rl tot' });
  const price = (p) => (useCost && p.cost > 0 ? p.cost : C.priceOf(p));
  const add = (p, name) => { lines.push(p ? { pid: p.id, name: p.name, qty: 1, price: price(p), cost: p.cost || 0, vat: p.vat || 'B' } : { pid: null, name, qty: 1, price: 0, cost: 0, vat: 'B' }); q.value = ''; hits.replaceChildren(); draw(); };
  const total = () => lines.reduce((a, l) => a + num(l.qty) * num(l.price), 0);
  q.addEventListener('input', () => {
    const w = q.value.trim(); if (!w) { hits.replaceChildren(); return; }
    hits.replaceChildren(...C.findProducts(w, 6).map((p) => h('button', { type: 'button', class: 'chip hot', onclick: () => add(p) }, p.name + ' · ' + money(price(p)))),
      h('button', { type: 'button', class: 'chip', onclick: () => add(null, w) }, '+ Add "' + w + '"'));
  });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && q.value.trim()) { e.preventDefault(); const f = C.findProducts(q.value, 1)[0]; if (f) add(f); else add(null, q.value.trim()); } });
  function draw() {
    list.replaceChildren(...lines.map((l, i) => {
      const sub = h('b', {}, money(num(l.qty) * num(l.price)));
      return h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, l.name), sub),
        inp({ type: 'number', inputmode: 'decimal', value: l.qty, style: 'width:3.6em', 'aria-label': 'Quantity', oninput: (e) => { l.qty = num(e.target.value); sub.textContent = money(num(l.qty) * num(l.price)); sum(); } }),
        inp({ type: 'number', inputmode: 'decimal', value: l.price || '', placeholder: 'Price', style: 'width:6em', 'aria-label': 'Price', oninput: (e) => { l.price = num(e.target.value); sub.textContent = money(num(l.qty) * num(l.price)); sum(); } }),
        h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Remove', onclick: () => { lines.splice(i, 1); draw(); } }, '×'));
    }));
    sum();
  }
  const sum = () => tot.replaceChildren(h('span', {}, 'TOTAL'), h('span', {}, money(total())));
  draw();
  return { el: h('div', {}, q, hits, list, tot), lines: () => lines.filter((l) => num(l.qty) > 0 && num(l.price) > 0), total };
}
