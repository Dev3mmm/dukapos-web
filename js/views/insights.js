// Owner reports on the catalogue: what sells, what sleeps on the shelf, what earns, what to reorder. Computed from sales and stock moves on this phone.
import * as C from '../core.js';
import * as db from '../db.js';
import { h, money } from '../util.js';
import { modal } from '../ui.js';

const DAY = 864e5;
export async function openInsights() {
  const now = Date.now(); const sales = (await db.all('sales')).filter((s) => !s.voided); const moves = await db.all('stockMoves');
  const per = new Map(); // pid -> { q30, rev30, profit30, last }
  for (const s of sales) for (const i of s.items) {
    const e = per.get(i.pid) || { q30: 0, rev30: 0, profit30: 0, last: 0 }; e.last = Math.max(e.last, s.ts);
    if (now - s.ts <= 30 * DAY) { const mult = i.mult || 1; e.q30 += i.qty * mult; e.rev30 += i.qty * i.price; e.profit30 += i.qty * (i.price - (i.cost || 0)); }
    per.set(i.pid, e);
  }
  const first = new Map(); for (const m of moves) first.set(m.pid, Math.min(first.get(m.pid) || Infinity, m.ts));
  const prods = C.S.products;
  const best = [...per.entries()].filter(([, e]) => e.q30 > 0).sort((a, b) => b[1].rev30 - a[1].rev30).slice(0, 8).map(([pid, e]) => [C.S.byId.get(pid), e]).filter(([p]) => p);
  const dead = prods.filter((p) => p.stock > 0 && (first.get(p.id) || now) < now - 90 * DAY && !(per.get(p.id) && per.get(p.id).last > now - 90 * DAY)).sort((a, b) => b.stock * b.cost - a.stock * a.cost);
  const cats = new Map(); for (const p of prods) { const e = per.get(p.id); if (!e || !e.rev30) continue; const k = (p.category || 'No category').trim(); const c = cats.get(k) || { rev: 0, profit: 0 }; c.rev += e.rev30; c.profit += e.profit30; cats.set(k, c); }
  const reorder = prods.map((p) => { const e = per.get(p.id); const daily = e ? e.q30 / 30 : 0; return { p, daily, cover: daily > 0 ? p.stock / daily : Infinity, want: Math.ceil(daily * 30 - p.stock) }; })
    .filter((x) => x.daily > 0 && x.cover < 14 && x.want > 0).sort((a, b) => a.cover - b.cover).slice(0, 10);
  const sec = (title, note, rows) => h('div', { class: 'card' }, h('h4', {}, title), h('small', {}, note), ...(rows.length ? rows : [h('div', { class: 'empty' }, 'Nothing to show yet.')]));
  const row = (a, b, c) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, a), b ? h('small', {}, b) : null), h('div', { class: 'pnum' }, h('b', {}, c)));
  modal('Stock insights', h('div', {},
    sec('Best sellers (last 30 days)', 'By money taken.', best.map(([p, e]) => row(p.name, Math.round(e.q30 * 10) / 10 + ' sold · profit ' + money(Math.round(e.profit30)), money(Math.round(e.rev30))))),
    sec('Running out soon', 'Less than 2 weeks of stock at the current selling speed. Suggested order covers about a month.', reorder.map((x) => row(x.p.name, x.p.stock + ' left · sells ' + (Math.round(x.daily * 10) / 10) + ' a day', 'order ' + x.want))),
    sec('Profit by category (last 30 days)', 'Where the money is made.', [...cats.entries()].sort((a, b) => b[1].profit - a[1].profit).slice(0, 8).map(([k, c]) => row(k, 'sales ' + money(Math.round(c.rev)), money(Math.round(c.profit))))),
    sec('Sleeping stock (no sale in 90 days)', 'Money tied up on the shelf. Think of a discount or a return to the supplier.', dead.slice(0, 10).map((p) => row(p.name, p.stock + ' ' + (p.unit || 'pcs') + ' · cost ' + money(p.cost), money(Math.round(p.stock * p.cost)))))), { wide: true });
}
