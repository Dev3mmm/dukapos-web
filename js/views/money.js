import * as C from '../core.js';
import { t } from '../i18n.js';
import { h, money, toast, showPhone, dateStr, timeStr, download, csvCell } from '../util.js';
import { showSellerSales } from './team.js';
import { productReport, expiring } from '../report.js';
import { modal, field, inp, confirmBox } from '../ui.js';
import { explainPayment, explainOut } from './explain.js';

let sel = 0;
let view = 'overview';
const CAUSES = [['unpaid', 'Credit not yet paid', 'Customers took goods and have not paid'], ['overdue', 'Credit overdue (30+ days)', 'Part of the unpaid credit that is more than 30 days old'], ['expired', 'Expired stock written off', 'Thrown away because it expired'], ['damaged', 'Damaged or spoiled', 'Written off as damaged'], ['lost', 'Lost or stolen', 'Written off as lost or stolen'], ['own', 'Used by the shop', 'Taken for own use'], ['other', 'Other write-offs', ''], ['shortage', 'Stock-take shortage', 'Counted less than the system said'], ['belowCost', 'Sold below cost', 'Price was lower than what it cost you'], ['discounts', 'Discounts given', 'Money taken off at the till'], ['returns', 'Returns refunded', 'Customers brought goods back']];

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
  if (window.__moneyView) { view = window.__moneyView; window.__moneyView = ''; }
  const per = C.periods();
  const data = await Promise.all(per.map(([, a, b]) => C.stats(a, b)));
  const owed = (await C.debtors()).reduce((a, d) => a + d.balance, 0);
  const root = h('div', { class: 'money' });
  const detail = h('div', { class: 'mdetail' });

  const pills = h('div', { class: 'pills' }, per.map(([name], i) => h('button', { class: 'pill' + (i === sel ? ' on' : ''), onclick: () => { sel = i; [...pills.children].forEach((c, j) => c.classList.toggle('on', j === i)); draw(); } },
    h('small', {}, name), h('b', {}, money(data[i].sales)), h('span', { class: data[i].profit >= 0 ? 'ok' : 'bad' }, t('Profit') + ' ' + money(data[i].profit)))));

  async function productsView(from, to) {
    const R = await productReport(from, to); let only = false;
    const body = h('div', { class: 'panel wide' });
    const line = (k, v, bad) => h('div', { class: 'rl' }, h('span', {}, k), h('b', { class: bad ? 'bad' : '' }, money(v)));
    const detailOf = (r) => modal(r.name, h('div', {}, line('Sales (after discounts and returns)', r.revenue), line('Cost of what was sold', r.cost), line('Profit', r.profit, r.profit < 0), h('div', { class: 'rl' }, h('span', {}, 'Margin'), h('b', {}, Math.round(r.margin) + '%')),
      h('h4', {}, 'Where it lost money'), r.writeOff ? line('Written off (expired, damaged, lost)', r.writeOff, true) : null, r.shortage ? line('Stock-take shortage', r.shortage, true) : null, r.belowCost ? line('Sold below cost', r.belowCost, true) : null,
      r.discount ? line('Discounts given', r.discount) : null, r.returns ? line('Returned by customers', r.returns) : null, r.unpaid > 0.5 ? line('Credit not yet paid', r.unpaid, true) : null, r.overdue > 0.5 ? line('...of which overdue 30+ days', r.overdue, true) : null,
      !(r.writeOff || r.shortage || r.belowCost || r.discount || r.returns || r.unpaid > 0.5) ? h('div', { class: 'empty' }, 'No losses on this product') : null));
    const show = () => {
      const rows = R.rows.filter((r) => !only || r.profit < 0 || r.lost > 0 || r.unpaid > 0).sort((a, b) => b.profit - a.profit);
      const tot = R.rows.reduce((a, r) => ({ rev: a.rev + r.revenue, profit: a.profit + r.profit, lost: a.lost + r.lost, unpaid: a.unpaid + r.unpaid }), { rev: 0, profit: 0, lost: 0, unpaid: 0 });
      body.replaceChildren(
        h('div', { class: 'ph' }, h('h4', {}, 'Profit by product'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: only, onchange: (e) => { only = e.target.checked; show(); } }), h('span', {}, 'Only products with a problem'))),
        h('div', { class: 'statline' }, h('span', {}, 'Sales ' + money(tot.rev)), h('b', { class: tot.profit >= 0 ? 'ok' : 'bad' }, 'Profit ' + money(tot.profit)), h('span', { class: 'bad' }, 'Lost ' + money(tot.lost)), h('span', {}, 'Unpaid ' + money(tot.unpaid))),
        h('div', { class: 'tblwrap' }, h('table', { class: 'ptable' }, h('thead', {}, h('tr', {}, ['Product', 'Sold', 'Sales', 'Profit', 'Margin', 'Not paid', 'Lost'].map((x) => h('th', {}, x)))),
          h('tbody', {}, rows.length ? rows.map((r) => h('tr', { onclick: () => detailOf(r) }, h('td', {}, r.name), h('td', {}, String(Math.round(r.qty * 100) / 100)), h('td', {}, money(r.revenue)), h('td', { class: r.profit < 0 ? 'bad' : '' }, money(r.profit)), h('td', { class: r.margin < 10 ? 'bad' : '' }, Math.round(r.margin) + '%'), h('td', {}, r.unpaid > 0.5 ? money(r.unpaid) : '-'), h('td', { class: r.lost > 0.5 ? 'bad' : '' }, r.lost > 0.5 ? money(r.lost) : '-'))) : [h('tr', {}, h('td', { colspan: 7 }, 'No sales in this period'))]))));
    };
    show(); return body;
  }
  async function lossesView(from, to) {
    const R = await productReport(from, to); const L = R.L;
    const real = ['expired', 'damaged', 'lost', 'own', 'other', 'shortage', 'belowCost'].reduce((a, k) => a + L[k], 0);
    const shown = CAUSES.filter(([k]) => L[k] > 0.005); const max = Math.max(1, ...CAUSES.map(([k]) => L[k]));
    const exp = expiring(60);
    return h('div', {},
      h('div', { class: 'kpis' }, h('div', { class: 'kpi out' }, h('div', { class: 'kh' }, h('small', {}, 'Money lost (thrown away, shortages, below cost)')), h('b', {}, money(real))), h('div', { class: 'kpi flow' }, h('div', { class: 'kh' }, h('small', {}, 'Credit not yet paid')), h('b', {}, money(L.unpaid)), h('span', {}, 'overdue ' + money(L.overdue)))),
      h('div', { class: 'panel wide' }, h('h4', {}, 'Where the losses came from'), shown.length ? shown.map(([k, label, hint]) => h('button', { class: 'hbar link-row', onclick: () => modal(label, h('div', {}, h('small', {}, hint), R.top(k).map(([n, v]) => h('div', { class: 'rl' }, h('span', {}, n), h('b', {}, money(v)))))) },
        h('div', { class: 'hl' }, h('span', {}, label), h('b', {}, money(L[k]))), h('div', { class: 'track' }, h('div', { class: 'fill', style: 'width:' + Math.max(3, Math.round((L[k] / max) * 100)) + '%;background:' + (['unpaid', 'overdue'].includes(k) ? '#d99a1d' : '#c2352b') })))) : h('div', { class: 'empty' }, 'No losses recorded in this period')),
      exp.length ? h('div', { class: 'panel wide' }, h('h4', {}, 'Stock expiring in 60 days or already expired'), exp.slice(0, 15).map((x) => h('div', { class: 'rl' }, h('span', {}, x.p.name + (x.b.batch ? ' · batch ' + x.b.batch : '') + ' · ' + x.b.qty + ' ' + (x.p.unit || 'pcs')), h('b', { class: x.expired ? 'bad' : '' }, (x.expired ? 'EXPIRED ' : '') + new Date(x.b.expiry).toLocaleDateString('en-KE', { month: 'short', year: 'numeric' })))), h('small', {}, 'Stock > Write off removes expired stock and records the loss.')) : null);
  }

  // Every shilling that reached the phone: M-Pesa, banks, SACCOs. Shows which ones are not yet tied to a sale or a debt payment.
  function editPay(m) {
    const nm = inp({ value: m.name || '' }); const ph = inp({ type: 'tel', value: m.phone ? showPhone(m.phone) : '' }); const am = inp({ type: 'number', inputmode: 'decimal', value: m.amount });
    const close = modal('Edit payment ' + m.code, h('div', {}, field('Name', nm), field('Phone', ph), field('Amount (KSh)', am),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.editMpesa(m.code, { name: nm.value, phone: ph.value, amount: am.value }); close(); toast('Saved'); render().then((n) => { root.replaceWith(n); }); } catch (e) { toast(e.message); } } }, 'Save'))));
  }
  async function receivedView(from, to) {
    const all = (await C.allMpesa()).filter((m) => m.ts >= from && m.ts < to);
    const live = all.filter((m) => m.status !== 'ignored' && (m.dir || 'in') === 'in'); const outs = all.filter((m) => m.status !== 'ignored' && m.dir === 'out'); const outTot = outs.reduce((a, m) => a + m.amount, 0);
    const bySrc = new Map(); live.forEach((m) => { const k = m.source || 'M-Pesa'; const o = bySrc.get(k) || { n: 0, amt: 0, open: 0 }; o.n++; o.amt += m.amount; if (m.status === 'unmatched') o.open += m.amount; bySrc.set(k, o); });
    const total = live.reduce((a, m) => a + m.amount, 0), open = live.filter((m) => m.status === 'unmatched').reduce((a, m) => a + m.amount, 0);
    const rows = [...bySrc.entries()].sort((a, b) => b[1].amt - a[1].amt); const max = Math.max(1, ...rows.map(([, v]) => v.amt));
    let only = '';
    const list = h('div', {});
    const drawList = () => list.replaceChildren(...all.filter((m) => !only || (m.source || 'M-Pesa') === only).slice(0, 100).map((m) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, (m.dir === 'out' ? 'Sent' + (m.name ? ' to ' + m.name : '') : m.name || 'Unknown') + ' · ' + (m.dir === 'out' ? '-' : '') + money(m.amount)), h('small', {}, (m.dir === 'loan' ? 'Fuliza loan · ' : '') + (m.source || 'M-Pesa') + ' · ' + m.code + (m.phone ? ' · ' + showPhone(m.phone) : '') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts) + (m.saleNo ? ' · sale #' + m.saleNo : ''))),
      h('div', { class: 'pnum' }, h('span', { class: 'tag ' + m.status }, m.status === 'unmatched' ? 'not matched' : m.status)),
      m.status === 'used' && (m.dir || 'in') === 'in' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { if (!(await confirmBox('Take back what was recorded for this ' + money(m.amount) + '? The sale is cancelled and its stock returns, debt payments are removed. Then you can explain it again.', 'Take back'))) return; try { await C.undoPaymentMatch(m.code); toast('Taken back. Tap What for? to do it again'); render().then((n) => { root.replaceWith(n); }); } catch (e) { toast(e.message); } } }, 'Change'))
      : m.status === 'ignored' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm', onclick: () => (m.dir === 'out' ? explainOut : explainPayment)(m, () => render().then((n) => { root.replaceWith(n); })) }, 'What for?'), h('button', { class: 'btn sm ghost', onclick: () => editPay(m) }, 'Edit'), h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'unmatched'); render().then((n) => { root.replaceWith(n); }); } }, 'Un-ignore'))
      : m.status === 'unmatched' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm', onclick: () => (m.dir === 'out' ? explainOut : explainPayment)(m, () => render().then((n) => { root.replaceWith(n); })) }, 'What for?'), h('button', { class: 'btn sm ghost', onclick: () => editPay(m) }, 'Edit'), h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'ignored'); render().then((n) => { root.replaceWith(n); }); } }, 'Ignore')) : null)));
    drawList();
    return h('div', {},
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi in' }, h('div', { class: 'kh' }, h('small', {}, 'Received on this phone')), h('b', {}, money(total)), h('span', {}, live.length + ' payments')),
        h('div', { class: 'kpi ' + (open > 0.5 ? 'out' : 'flow') }, h('div', { class: 'kh' }, h('small', {}, 'Not matched to a sale or debt yet')), h('b', {}, money(open)), h('span', {}, 'check these')),
        h('div', { class: 'kpi out' }, h('div', { class: 'kh' }, h('small', {}, 'Sent out from this phone')), h('b', {}, money(outTot)), h('span', {}, outs.length + ' payments'))),
      h('div', { class: 'panel wide' }, h('div', { class: 'ph' }, h('h4', {}, 'Where it came from'),
        h('button', { class: 'btn sm ghost', onclick: () => download('received-money.csv', ['date,time,source,reference,name,phone,amount,status,sale'].concat(all.map((m) => [dateStr(m.ts), timeStr(m.ts), m.source || 'M-Pesa', m.code, m.name, m.phone, m.amount, m.status, m.saleNo || ''].map(csvCell).join(','))).join(String.fromCharCode(10)), 'text/csv') }, 'Download CSV')),
        rows.length ? rows.map(([k, v]) => h('button', { class: 'hbar link-row', onclick: () => { only = only === k ? '' : k; drawList(); } },
          h('div', { class: 'hl' }, h('span', {}, k + ' · ' + v.n), h('b', {}, money(v.amt))), h('div', { class: 'track' }, h('div', { class: 'fill', style: 'width:' + Math.max(3, Math.round((v.amt / max) * 100)) + '%' })), v.open > 0.5 ? h('small', {}, money(v.open) + ' not matched') : null))
          : h('div', { class: 'empty' }, 'Nothing received in this period. M-Pesa, bank and SACCO texts on this phone are picked up by themselves once SMS permission is on.'),
        rows.length ? h('small', {}, 'Tap a source to show only its payments below.') : null),
      h('div', { class: 'panel wide' }, h('h4', {}, 'Payments'), list));
  }

  async function draw() {
    const s = data[sel]; const [name, from, to] = per[sel];
    if (view === 'products') { detail.replaceChildren(await productsView(from, to)); return; }
    if (view === 'received') { detail.replaceChildren(await receivedView(from, to)); return; }
    if (view === 'losses') { detail.replaceChildren(await lossesView(from, to)); return; }
    const [ser, prev] = await Promise.all([C.series(from, to), C.stats(from - (to - from), from)]);
    const modes = [{ label: t('Cash'), value: s.cash, color: COL.cash }, { label: 'M-Pesa', value: s.mpesa, color: COL.mpesa }, { label: t('Card'), value: s.card, color: COL.card }, { label: 'Cheque', value: s.cheque, color: '#7a4bd6' }, { label: 'Bank transfer', value: s.bank, color: '#0e9aa7' }, { label: 'Credit given', value: s.credit, color: COL.credit }];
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
    h('div', { class: 'subtabs mview' }, [['overview', 'Overview'], ['products', 'Products'], ['received', 'Received'], ['losses', 'Losses']].map(([k, l]) => h('button', { 'data-k': k, class: view === k ? 'on' : '', onclick: (e) => { view = k; [...e.target.parentNode.children].forEach((c) => c.classList.toggle('on', c === e.target)); draw(); } }, l))),
    pills, detail);
  await draw();
  return root;
}
