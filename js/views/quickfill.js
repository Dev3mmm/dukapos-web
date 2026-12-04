// Quick fill: the products now showing in Stock as one compact list, name on the left and a box each for price, cost and count.
// Made for a freshly imported catalogue (type the price and the counted quantity for a whole category in one screen). Only changed rows are saved.
import * as C from '../core.js';
import { h, num, toast, money } from '../util.js';
import { modal, inp } from '../ui.js';

export function openQuickFill(rows, onDone) {
  const list = rows.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!list.length) return toast('Nothing to fill in here');
  const showCost = C.can('cost'); const showPrice = C.can('edit');
  const boxes = list.map((p) => ({
    p, price: inp({ type: 'number', inputmode: 'decimal', placeholder: p.price > 0 ? String(p.price) : 'price', class: 'qf' }),
    cost: showCost ? inp({ type: 'number', inputmode: 'decimal', placeholder: p.cost > 0 ? String(p.cost) : 'cost', class: 'qf' }) : null,
    qty: inp({ type: 'number', inputmode: 'decimal', placeholder: String(p.stock), class: 'qf' }),
  }));
  const head = h('div', { class: 'qfrow qfhead' }, h('span', {}, list.length + ' products'), showPrice ? h('span', {}, 'Price') : null, showCost ? h('span', {}, 'Cost') : null, h('span', {}, 'Count'));
  const rowOf = new Map();
  const body = h('div', { class: 'qflist' }, boxes.map((b) => { const r = h('div', { class: 'qfrow' }, h('span', { class: 'qfname' }, b.p.name, b.p.stock > 0 || b.p.price > 0 ? h('small', {}, [b.p.price > 0 ? money(b.p.price) : '', b.p.stock > 0 ? b.p.stock + ' in stock' : ''].filter(Boolean).join(' · ')) : null), showPrice ? b.price : null, b.cost, b.qty); rowOf.set(b.p.id, r); return r; }));
  // Search hides rows instead of rebuilding them, so numbers already typed are kept.
  const find = inp({ class: 'search', placeholder: 'Search a product (name, part no, barcode)', oninput: () => {
    const w = find.value.trim(); const ok = w ? new Set(C.findProducts(w, 100000).map((x) => x.id)) : null;
    for (const [id, r] of rowOf) r.style.display = !ok || ok.has(id) ? '' : 'none';
  } });
  const close = modal('Quick fill: prices and counts', h('div', {}, h('p', {}, h('small', {}, 'Type only what you know. Price is the selling price; Count is how many are on the shelf now. Empty boxes are left as they are.')), find, head, body,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async (e) => {
      e.target.disabled = true; let n = 0;
      try {
        for (const b of boxes) {
          const pr = b.price.value.trim(), co = b.cost ? b.cost.value.trim() : '', q = b.qty.value.trim(); if (!pr && !co && !q) continue;
          const p = C.S.byId.get(b.p.id); if (!p) continue;
          if (pr || co) await C.saveProduct({ ...p, ...(pr ? { price: num(pr) } : {}), ...(co ? { cost: num(co) } : {}) });
          if (q !== '' && num(q) !== (C.S.byId.get(b.p.id) || p).stock) await C.adjustStock(b.p.id, q, 'counted');
          n++;
        }
      } catch (er) { toast(er.message, 4500); e.target.disabled = false; return; }
      close(); toast(n + ' product' + (n === 1 ? '' : 's') + ' updated'); onDone && onDone();
    } }, 'Save'))), { wide: true });
  setTimeout(() => { const f = body.querySelector('input'); if (f) f.focus(); }, 80);
}
