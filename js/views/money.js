import * as C from '../core.js';
import { t } from '../i18n.js';
import { h, money } from '../util.js';

let sel = 0;

export async function render() {
  const per = C.periods();
  const data = await Promise.all(per.map(([, a, b]) => C.stats(a, b)));
  const owed = (await C.debtors()).reduce((a, d) => a + d.balance, 0);
  const root = h('div', { class: 'money' });
  const detail = h('div', { class: 'mdetail' });

  const grid = h('div', { class: 'pgrid' }, per.map(([name], i) => h('button', { class: 'pcard' + (i === sel ? ' on' : ''), onclick: () => { sel = i; [...grid.children].forEach((c, j) => c.classList.toggle('on', j === i)); draw(); } },
    h('small', {}, name), h('b', {}, money(data[i].sales)), h('span', { class: data[i].profit >= 0 ? 'ok' : 'bad' }, 'Profit ' + money(data[i].profit)))));

  function bar(label, v, max, cls) {
    return h('div', { class: 'mbar' }, h('span', {}, label), h('div', { class: 'track' }, h('div', { class: 'fill ' + cls, style: 'width:' + (max ? Math.max(2, Math.round(v / max * 100)) : 0) + '%' })), h('b', {}, money(v)));
  }
  function draw() {
    const s = data[sel]; const name = per[sel][0];
    const mx = Math.max(s.cash, s.mpesa, s.card, s.credit, 1);
    const top = Object.entries(s.top).sort((a, b) => b[1].amt - a[1].amt).slice(0, 6);
    detail.replaceChildren(
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi in' }, h('small', {}, t('Money in')), h('b', {}, money(s.moneyIn)), h('span', {}, 'sales + debts collected')),
        h('div', { class: 'kpi out' }, h('small', {}, t('Money out')), h('b', {}, money(s.moneyOut)), h('span', {}, 'expenses ' + money(s.expenses) + ' · stock ' + money(s.stockBought))),
        h('div', { class: 'kpi made' }, h('small', {}, t('Money made (profit)')), h('b', {}, money(s.profit)), h('span', {}, 'sales - cost of goods - expenses')),
        h('div', { class: 'kpi net' }, h('small', {}, t('Cash flow (in - out)')), h('b', {}, money(s.net)), h('span', {}, s.count + ' sales · ' + s.items + ' items'))),
      h('div', { class: 'cols' },
        h('div', { class: 'panel' }, h('h4', {}, 'How customers paid · ' + name),
          bar(t('Cash'), s.cash, mx, 'c1'), bar('M-Pesa', s.mpesa, mx, 'c2'), bar(t('Card'), s.card, mx, 'c3'), bar('Credit given', s.credit, mx, 'c4'),
          h('div', { class: 'sub' }, 'Debts collected: cash ' + money(s.collected.cash) + ' · M-Pesa ' + money(s.collected.mpesa) + ' · card ' + money(s.collected.card))),
        h('div', { class: 'panel' }, h('h4', {}, t('Best sellers')), top.length ? top.map(([n, v]) => h('div', { class: 'rl' }, h('span', {}, n + ' x' + v.qty), h('b', {}, money(v.amt)))) : h('div', { class: 'empty' }, 'No sales in this period'),
          Object.keys(s.cashier).length > 1 || true ? h('div', { class: 'sub' }, 'By cashier: ' + (Object.entries(s.cashier).map(([k, v]) => k + ' ' + v.count + ' sales ' + money(v.amt)).join(' · ') || 'none')) : null)));
  }
  root.append(
    h('div', { class: 'alertrow' },
      h('div', { class: 'alert' + (C.lowStock().length ? ' warn' : '') }, h('b', {}, String(C.lowStock().length)), ' low or out of stock'),
      h('div', { class: 'alert' + (owed ? ' warn' : '') }, h('b', {}, money(owed)), ' owed by customers')),
    grid, detail);
  draw();
  return root;
}
