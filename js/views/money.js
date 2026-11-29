import * as C from '../core.js';
import { t } from '../i18n.js';
import { h, money } from '../util.js';
import { showSellerSales } from './team.js';

let sel = 0;
const COL = { cash: '#0a7a4b', mpesa: '#3aa655', card: '#2457a6', credit: '#d99a1d', a: '#7a4bd6', b: '#0e9aa7', c: '#c2352b', d: '#8a6d3b', e: '#5b6b63' };

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  kids.flat().forEach((k) => k != null && el.append(k.nodeType ? k : document.createTextNode(String(k))));
  return el;
}
const short = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace('.0', '') + 'k' : String(Math.round(n)));

// Donut with the total in the middle and a legend with percentages.
function donut(items, centreLabel) {
  const total = items.reduce((a, i) => a + i.value, 0);
  const R = 62, CIRC = 2 * Math.PI * R;
  const ring = svg('svg', { viewBox: '0 0 160 160', class: 'donut', role: 'img', 'aria-label': centreLabel });
  ring.append(svg('circle', { cx: 80, cy: 80, r: R, fill: 'none', stroke: '#eef2ef', 'stroke-width': 24 }));
  let off = 0;
  if (total > 0) items.filter((i) => i.value > 0).forEach((i) => {
    const len = (i.value / total) * CIRC;
    const c = svg('circle', { cx: 80, cy: 80, r: R, fill: 'none', stroke: i.color, 'stroke-width': 24, 'stroke-dasharray': `${Math.max(0, len - 1.5)} ${CIRC - Math.max(0, len - 1.5)}`, 'stroke-dashoffset': -off, transform: 'rotate(-90 80 80)' }, svg('title', {}, `${i.label}: ${money(i.value)}`));
    ring.append(c); off += len;
  });
  ring.append(svg('text', { x: 80, y: 76, 'text-anchor': 'middle', class: 'dn-big' }, total > 0 ? short(total) : '0'), svg('text', { x: 80, y: 94, 'text-anchor': 'middle', class: 'dn-sm' }, centreLabel));
  const legend = h('div', { class: 'legend' }, items.map((i) => h('div', { class: 'lg' + (i.value ? '' : ' zero') }, h('i', { style: 'background:' + i.color }), h('span', {}, i.label), h('b', {}, money(i.value)), h('small', {}, total ? Math.round((i.value / total) * 100) + '%' : '0%'))));
  return h('div', { class: 'donutbox' }, ring, legend);
}

// Line graph: sales as a filled green line, gross profit as a blue line, one point per hour, day or month.
function trend(s) {
  const W = 640, H = 230, L = 40, B = 28, T = 14, R = 14;
  const max = Math.max(1, ...s.sales, ...s.profit); const n = s.sales.length;
  const step = (W - L - R) / n; const X = (i) => L + (i + 0.5) * step; const Y = (v) => T + (H - T - B) * (1 - v / max);
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend', role: 'img', 'aria-label': 'Sales and profit over time' });
  el.append(svg('defs', {}, svg('linearGradient', { id: 'areag', x1: 0, y1: 0, x2: 0, y2: 1 }, svg('stop', { offset: '0%', 'stop-color': '#0a7a4b', 'stop-opacity': 0.32 }), svg('stop', { offset: '100%', 'stop-color': '#0a7a4b', 'stop-opacity': 0.02 }))));
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4; const yy = Y(v);
    el.append(svg('line', { x1: L, x2: W - R, y1: yy, y2: yy, stroke: i ? '#e6ece8' : '#cfd8d2', 'stroke-width': 1 }), svg('text', { x: L - 6, y: yy + 4, 'text-anchor': 'end', class: 'ax' }, short(v)));
  }
  s.labels.forEach((lb, i) => { if (n <= 14 || i % Math.ceil(n / 12) === 0) el.append(svg('text', { x: X(i), y: H - 9, 'text-anchor': 'middle', class: 'ax' }, lb)); });
  const path = (arr) => arr.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ');
  if (s.sales.some((v) => v > 0)) {
    el.append(svg('path', { d: path(s.sales) + ` L${X(n - 1).toFixed(1)},${Y(0)} L${X(0).toFixed(1)},${Y(0)} Z`, fill: 'url(#areag)' }),
      svg('path', { d: path(s.sales), fill: 'none', stroke: '#0a7a4b', 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      svg('path', { d: path(s.profit), fill: 'none', stroke: '#2457a6', 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': '1 0' }));
    s.sales.forEach((v, i) => {
      if (v > 0) el.append(svg('circle', { cx: X(i), cy: Y(v), r: 4, fill: '#fff', stroke: '#0a7a4b', 'stroke-width': 2.4 }));
      if (s.profit[i] > 0) el.append(svg('circle', { cx: X(i), cy: Y(s.profit[i]), r: 3, fill: '#fff', stroke: '#2457a6', 'stroke-width': 2 }));
      el.append(svg('circle', { cx: X(i), cy: Y(v), r: Math.max(8, step / 2), fill: 'transparent' }, svg('title', {}, `${s.labels[i]}: ${money(v)} sales, ${money(s.profit[i])} profit`)));
    });
  } else el.append(svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'ax' }, 'No sales in this period yet'));
  return el;
}

function delta(now, before) {
  if (!before) return now ? h('span', { class: 'dl up' }, 'new') : null;
  const p = Math.round(((now - before) / Math.abs(before)) * 100);
  return h('span', { class: 'dl ' + (p >= 0 ? 'up' : 'down') }, (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '%');
}

export async function render() {
  const per = C.periods();
  const data = await Promise.all(per.map(([, a, b]) => C.stats(a, b)));
  const owed = (await C.debtors()).reduce((a, d) => a + d.balance, 0);
  const root = h('div', { class: 'money' });
  const detail = h('div', { class: 'mdetail' });

  const pills = h('div', { class: 'pills' }, per.map(([name], i) => h('button', { class: 'pill' + (i === sel ? ' on' : ''), onclick: () => { sel = i; [...pills.children].forEach((c, j) => c.classList.toggle('on', j === i)); draw(); } },
    h('small', {}, name), h('b', {}, money(data[i].sales)), h('span', { class: data[i].profit >= 0 ? 'ok' : 'bad' }, t('Profit') + ' ' + money(data[i].profit)))));

  async function draw() {
    const s = data[sel]; const [name, from, to] = per[sel];
    const [ser, prev] = await Promise.all([C.series(from, to), C.stats(from - (to - from), from)]);
    const modes = [{ label: t('Cash'), value: s.cash, color: COL.cash }, { label: 'M-Pesa', value: s.mpesa, color: COL.mpesa }, { label: t('Card'), value: s.card, color: COL.card }, { label: 'Credit given', value: s.credit, color: COL.credit }];
    const exp = Object.entries(s.expByCat).map(([k, v], i) => ({ label: k, value: v, color: [COL.a, COL.b, COL.c, COL.d, COL.e][i % 5] }));
    if (s.stockBought) exp.push({ label: 'Stock bought', value: s.stockBought, color: COL.credit });
    const top = Object.entries(s.top).sort((a, b) => b[1].amt - a[1].amt).slice(0, 6); const topMax = Math.max(1, ...top.map(([, v]) => v.amt));
    const kpi = (cls, ico, label, val, sub, d) => h('div', { class: 'kpi ' + cls }, h('div', { class: 'kh' }, h('i', { class: 'kic' }, ico), h('small', {}, label), d || null), h('b', {}, money(val)), h('span', {}, sub));
    detail.replaceChildren(
      h('div', { class: 'kpis' },
        kpi('in', '↘', t('Money in'), s.moneyIn, 'sales and debts collected', delta(s.moneyIn, prev.moneyIn)),
        kpi('out', '↗', t('Money out'), s.moneyOut, 'expenses ' + money(s.expenses) + ' · stock ' + money(s.stockBought), delta(s.moneyOut, prev.moneyOut)),
        kpi('made', '★', t('Money made (profit)'), s.profit, 'sales minus cost of goods and expenses', delta(s.profit, prev.profit)),
        kpi('flow', '⇄', t('Cash flow (in - out)'), s.net, s.count + ' sales · ' + s.items + ' items sold', delta(s.net, prev.net))),
      h('div', { class: 'cols two' },
        h('div', { class: 'panel wide' }, h('div', { class: 'ph' }, h('h4', {}, 'Sales over time · ' + name), h('div', { class: 'key' }, h('span', {}, h('i', { style: 'background:#0a7a4b' }), 'Sales'), h('span', {}, h('i', { style: 'background:#2457a6' }), 'Profit'))), trend(ser)),
        h('div', { class: 'panel' }, h('h4', {}, 'How customers paid'), donut(modes, 'total sales'), h('div', { class: 'sub' }, 'Debts collected: cash ' + money(s.collected.cash) + ' · M-Pesa ' + money(s.collected.mpesa) + ' · card ' + money(s.collected.card)))),
      h('div', { class: 'cols three' },
        h('div', { class: 'panel' }, h('h4', {}, t('Best sellers')), top.length ? top.map(([n, v], i) => h('div', { class: 'hbar' }, h('div', { class: 'hl' }, h('span', {}, h('em', {}, i + 1), n), h('b', {}, money(v.amt))), h('div', { class: 'track' }, h('div', { class: 'fill', style: 'width:' + Math.max(3, Math.round((v.amt / topMax) * 100)) + '%' })), h('small', {}, v.qty + ' sold'))) : h('div', { class: 'empty' }, 'No sales in this period')),
        h('div', { class: 'panel' }, h('h4', {}, 'Where the money went'), exp.length ? donut(exp, 'money out') : h('div', { class: 'empty' }, 'No expenses or stock bought in this period')),
        h('div', { class: 'panel' }, h('h4', {}, 'Sellers'), Object.keys(s.cashier).length ? Object.entries(s.cashier).sort((a, b) => b[1].amt - a[1].amt).map(([k, v]) => h('button', { class: 'rl link-row', onclick: () => showSellerSales(v.name, k, from, to, name) }, h('span', {}, v.name + ' · ' + v.count + ' sales' + (v.credit ? ' · credit ' + money(v.credit) : '')), h('b', {}, money(v.amt)))) : h('div', { class: 'empty' }, 'No sales yet'))));;
  }
  root.append(
    h('div', { class: 'alertrow' },
      h('button', { class: 'alert' + (C.lowStock().length ? ' warn' : ''), onclick: () => { window.__stockFilter = 'low'; document.querySelector('.nav button[data-k="stock"]').click(); } }, h('b', {}, String(C.lowStock().length)), ' low or out of stock', h('span', { class: 'go' }, ' See them →')),
      h('button', { class: 'alert' + (owed ? ' warn' : ''), onclick: () => document.querySelector('.nav button[data-k="people"]').click() }, h('b', {}, money(owed)), ' owed by customers', h('span', { class: 'go' }, ' Open the credit book →'))),
    pills, detail);
  await draw();
  return root;
}
