// "What was this payment for?" Every M-Pesa, bank or SACCO payment that reaches this phone can be explained in a few taps:
// pick what was sold (one or several items, each with its own price, so one payment can cover a bulb set and a cover), and the sale is recorded and the stock goes down.
import * as C from '../core.js';
import * as db from '../db.js';
import { h, money, num, toast, showPhone, dateStr, timeStr, isoDate } from '../util.js';
import { modal, inp } from '../ui.js';
import { pickCustomer } from './custpick.js';

const key = (m) => (m.channel === 'bank' ? 'bank' : 'mpesa');
const who = (m) => (m.name || (m.phone ? showPhone(m.phone) : '') || m.source || m.code);

export async function pendingPayments() { return [...(await C.unmatchedMpesa(24 * 7)), ...(await C.unmatchedOut())].sort((a, b) => b.ts - a.ts); }

// The list of payments still waiting for an answer. One payment goes straight to its question.
export async function explainList() {
  const list = await pendingPayments();
  const open = (m, again) => (m.dir === 'out' ? explainOut(m, again) : explainPayment(m, again));
  if (list.length === 1) return open(list[0]);
  const box = h('div', {});
  let close;
  const draw = async () => {
    const un = await pendingPayments();
    box.replaceChildren(...(un.length ? un.map((m) => h('button', { type: 'button', class: 'prd', onclick: () => { close(); open(m, () => explainList()); } },
      h('div', { class: 'pd-main' }, h('b', {}, who(m)), h('small', {}, (m.dir === 'out' ? 'Sent out · ' : '') + (m.source || 'M-Pesa') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
      h('div', { class: 'pd-price' }, h('b', { class: m.dir === 'out' ? 'bad' : '' }, (m.dir === 'out' ? '-' : '') + money(m.amount))), h('span', { class: 'pd-add', 'aria-hidden': 'true' }, '›')))
      : [h('div', { class: 'empty' }, 'Nothing to explain. Every payment has an answer.')]));
  };
  close = modal('Payments to explain', box); await draw();
}

export async function explainPayment(m, done, editing = false) {
  const lines = []; let close; let restMode = 'cash';
  // Part of one payment can pay a debt (even one that was never written down): the items take the rest.
  const dp = { c: null, amt: 0 }; const appl = () => Math.max(0, Math.round((m.amount - dp.amt) * 100) / 100);
  const dAmt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How much of it paid the debt' }); const dWho = h('small', {}, 'Some of it paid a debt? Choose who.');
  dAmt.addEventListener('input', () => { dp.amt = Math.min(num(dAmt.value), m.amount); sumUp(); });
  const debtPart = h('div', { class: 'credrow' }, dWho, h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickCustomer(async (c) => {
    dp.c = c; const b = await C.customerBalance(c.id); dWho.textContent = (c.name || showPhone(c.phone)) + (b > 0.5 ? ' owes ' + money(b) : ' owes nothing recorded (add what they took in Credit book first)');
    if (!num(dAmt.value) && b > 0.5) { dAmt.value = Math.min(b, m.amount); dp.amt = num(dAmt.value); } sumUp(); }) }, '+ Part paid a debt'), dAmt));
  const cph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx', value: m.phone ? showPhone(m.phone) : '' }); const cnm = inp({ placeholder: 'Name', value: m.name || '' }); const cdate = inp({ type: 'date', value: isoDate(Date.now() + 7 * 86400000) });
  const creditBox = h('div', { class: 'credrow' });
  const q = inp({ class: 'search', placeholder: 'What was sold? Search the product' });
  const sug = h('div', { class: 'sugg' }); const hits = h('div', { class: 'chips scroll' }); const list = h('div', {}); const sum = h('div', { class: 'payinfo' });
  const total = () => lines.reduce((a, l) => a + num(l.price) * num(l.qty), 0);
  const add = (p) => { lines.push(p ? { pid: p.id, name: p.name, price: C.priceOf(p), cost: p.cost || 0, qty: 1, vat: p.vat || 'B' } : { pid: null, name: q.value.trim() || 'Other', price: 0, cost: 0, qty: 1, vat: 'B' }); q.value = ''; hits.replaceChildren(); draw(); };
  q.addEventListener('input', () => {
    const w = q.value.trim(); if (!w) { hits.replaceChildren(); return; }
    hits.replaceChildren(...C.findProducts(w, 8).map((p) => h('button', { type: 'button', class: 'chip hot', onclick: () => add(p) }, p.name + ' · ' + money(C.priceOf(p)))),
      h('button', { type: 'button', class: 'chip', onclick: () => add(null) }, 'Not in my stock list: "' + w + '"'));
  });
  function draw() {
    list.replaceChildren(...lines.map((l, i) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, l.name), h('small', {}, l.pid ? 'in stock list' : 'not in stock list')),
      inp({ type: 'number', inputmode: 'numeric', value: l.qty, style: 'width:3.6em', 'aria-label': 'Quantity', oninput: (e) => { l.qty = Math.max(1, num(e.target.value) || 1); sumUp(); } }),
      inp({ type: 'number', inputmode: 'decimal', value: l.price || '', placeholder: 'Price', style: 'width:6em', 'aria-label': 'Price', oninput: (e) => { l.price = num(e.target.value); sumUp(); } }),
      h('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Remove', onclick: () => { lines.splice(i, 1); draw(); } }, '×'))));
    sumUp();
  }
  const dayChip = (label, n) => h('button', { type: 'button', class: 'chip', onclick: () => { cdate.value = isoDate(Date.now() + n * 86400000); } }, label);
  creditBox.append(h('small', {}, 'Who owes the rest, and when will they pay?'), h('div', { class: 'grid2' }, cph, cnm), h('div', { class: 'row' }, dayChip('Tomorrow', 1), dayChip('3 days', 3), dayChip('1 week', 7), dayChip('2 weeks', 14)), cdate);
  function sumUp() {
    const t = total(), d = Math.round((t - appl()) * 100) / 100; const ok = (lines.length || dp.amt > 0) && d > -0.5;
    sum.replaceChildren(
      h('div', { class: 'rl' }, h('span', {}, 'Items add up to'), h('b', {}, money(t))),
      h('div', { class: 'rl' }, h('span', {}, 'Payment received'), h('b', {}, money(m.amount))),
      dp.amt > 0 ? h('div', { class: 'rl' }, h('span', {}, 'Paid the debt of ' + (dp.c ? dp.c.name || showPhone(dp.c.phone) : '?')), h('b', {}, money(dp.amt))) : null,
      !lines.length && !dp.amt ? h('small', {}, 'Pick what the customer bought. Add several items if one payment covered more than one thing.')
        : Math.abs(d) < 0.5 ? h('small', { class: 'ok' }, 'The payment covers the items exactly.')
          : d > 0 ? h('div', {}, h('small', {}, money(d) + ' more than the payment. The rest:'),
            h('div', { class: 'row' }, h('button', { type: 'button', class: 'chip' + (restMode === 'cash' ? ' on' : ''), onclick: () => { restMode = 'cash'; sumUp(); } }, 'Paid in cash'), h('button', { type: 'button', class: 'chip' + (restMode === 'credit' ? ' on' : ''), onclick: () => { restMode = 'credit'; sumUp(); } }, 'Will pay later')),
            restMode === 'credit' ? creditBox : null)
            : h('div', {}, h('small', { class: 'bad' }, money(-d) + ' of the payment is not placed yet. Change a price or add another item.'),
              h('div', { class: 'row' }, lines.length === 1 ? h('button', { type: 'button', class: 'chip hot', onclick: () => { lines[0].price = Math.round((appl() / lines[0].qty) * 100) / 100; draw(); } }, 'Sold for ' + money(appl())) : null,
                h('button', { type: 'button', class: 'chip', onclick: () => { lines.push({ pid: null, name: 'Other', price: -d, cost: 0, qty: 1, vat: 'B' }); draw(); } }, 'Put the rest on "Other"'))));
    rec.disabled = !ok;
  }
  const finish = () => { close(); toast('Done'); window.dukaPayBar && window.dukaPayBar(); if (done) done(); };
  const rec = h('button', { type: 'button', class: 'btn', onclick: async () => {
    try {
      const rest = Math.round((total() - appl()) * 100) / 100; const onCredit = rest > 0.5 && restMode === 'credit';
      if (dp.amt > 0 && !dp.c) return toast('Choose who paid the debt');
      if (onCredit && !cph.value.trim()) return toast('Add the phone number of the person who will pay the rest');
      if (onCredit && !cdate.value) return toast('Pick the date they will pay');
      const cust = onCredit ? { phone: cph.value, name: cnm.value } : m.phone ? { phone: m.phone, name: m.name } : null;
      const spec = { lines: lines.map((l) => ({ ...l, price: num(l.price), qty: num(l.qty) })), restMode, cust, promise: onCredit ? new Date(cdate.value + 'T09:00:00').getTime() : null, debt: dp.amt > 0 ? { cid: dp.c.id, amt: dp.amt } : null };
      if (editing) { await C.editPaymentMatch(m.code, spec); toast('Changes saved'); } else { await C.recordPaymentMatch(m, spec); toast(dp.amt > 0 ? 'Sale and debt payment recorded' : lines.length ? 'Sale recorded, stock updated' : 'Debt payment recorded'); }
      finish();
    } catch (e) { toast(e.message); }
  } }, editing ? 'Save changes' : 'Record this sale');
  // Not a product at all (an ad, a service, a deposit): just write what it was for. It is kept as income with that note; no stock moves. Products can be linked later.
  const why = inp({ placeholder: 'Or just write what it was for, e.g. advertising, delivery fee' });
  const whyBtn = h('button', { type: 'button', class: 'btn ghost sm', onclick: () => {
    const w = why.value.trim(); if (!w) return toast('Write what the payment was for');
    lines.length = 0; lines.push({ pid: null, name: w, price: appl(), cost: 0, qty: 1, vat: 'B' }); draw(); rec.click();
  } }, 'Save with this note');
  const whyBox = editing ? null : h('div', { class: 'credrow' }, why, whyBtn);
  const debt = h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => {
    const ds = await C.debtors(); if (!ds.length) return toast('Nobody owes you right now');
    const c2 = modal('Whose debt was this?', h('div', {}, ds.map((d) => h('button', { type: 'button', class: 'prd', onclick: async () => { await C.creditPayment(d.id, m.amount, key(m), m.code); await C.markMpesa(m.code, 'used', { debtor: d.id }); c2(); toast('Debt payment recorded'); finish(); } },
      h('div', { class: 'pd-main' }, h('b', {}, d.name || showPhone(d.phone)), h('small', {}, 'owes ' + money(d.balance)))))));
  } }, 'It paid a debt');
  const skip = h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => { await C.markMpesa(m.code, 'ignored'); finish(); } }, 'Not for the shop');
  close = modal(editing ? 'Change what this payment was for' : 'What was this payment for?', h('div', {},
    h('div', { class: 'payinfo' }, h('b', {}, money(m.amount) + ' from ' + who(m)), h('small', { style: 'display:block' }, (m.source || 'M-Pesa') + ' · ' + m.code + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
    sug, q, hits, list, whyBox, debtPart, sum, h('div', { class: 'row end' }, ...(editing ? [h('button', { type: 'button', class: 'btn ghost sm danger', onclick: async () => { try { await C.undoPaymentMatch(m.code); toast('Taken back, the payment is open again'); finish(); } catch (e) { toast(e.message); } } }, 'Take back everything')] : [skip, debt]), rec)));
  if (editing) {
    const spec = await C.getPaymentMatch(m.code);
    if (spec) {
      spec.lines.forEach((l) => lines.push(l)); restMode = spec.restMode;
      if (spec.cust && spec.restMode === 'credit') { cph.value = showPhone(spec.cust.phone); cnm.value = spec.cust.name || ''; if (spec.promise) cdate.value = isoDate(spec.promise); }
      if (spec.debt) { const dc = (await db.get('customers', spec.debt.cid)); dp.c = dc; dp.amt = spec.debt.amt; dAmt.value = spec.debt.amt; dWho.textContent = (dc && (dc.name || showPhone(dc.phone))) + ' paid ' + money(spec.debt.amt) + ' of it'; }
    }
  }
  draw(); if (!editing) suggest();
  // Likely answers, one tap each: a debtor with the same phone, products that cost exactly this amount, two products that add up to it, what this phone bought last time.
  async function suggest() {
    const out = [];
    const d = await C.debtorForMpesa(m);
    if (d) out.push(h('button', { type: 'button', class: 'chip hot', onclick: async () => { await C.creditPayment(d.id, m.amount, key(m), m.code); await C.markMpesa(m.code, 'used', { debtor: d.id }); toast('Debt payment recorded'); finish(); } }, 'Payment of debt: ' + (d.name || showPhone(d.phone)) + ' owes ' + money(d.balance)));
    const ps = C.S.products.filter((p) => !p.deleted && p.price > 0);
    const exact = ps.filter((p) => Math.abs(C.priceOf(p) - m.amount) < 0.5).slice(0, 4);
    exact.forEach((p) => out.push(h('button', { type: 'button', class: 'chip hot', onclick: () => add(p) }, p.name + ' · ' + money(C.priceOf(p)))));
    if (!exact.length && ps.length <= 600) {
      const pairs = []; const a = ps.slice().sort((x, y) => C.priceOf(x) - C.priceOf(y));
      for (let i = 0; i < a.length && pairs.length < 3; i++) for (let j = i + 1; j < a.length && pairs.length < 3; j++) { const t = C.priceOf(a[i]) + C.priceOf(a[j]); if (Math.abs(t - m.amount) < 0.5) pairs.push([a[i], a[j]]); else if (t > m.amount) break; }
      pairs.forEach(([x, y]) => out.push(h('button', { type: 'button', class: 'chip', onclick: () => { add(x); add(y); } }, x.name + ' + ' + y.name)));
    }
    if (m.phone) { const c = await C.customerByPhone(m.phone); if (c) { const l = (await db.all('sales')).filter((x) => !x.voided && x.customerId === c.id).sort((x, y) => y.ts - x.ts)[0]; if (l) l.items.slice(0, 2).forEach((i) => { const p = C.S.byId.get(i.pid); if (p) out.push(h('button', { type: 'button', class: 'chip', onclick: () => add(p) }, 'Bought before: ' + p.name)); }); } }
    sug.replaceChildren(...(out.length ? [h('small', {}, 'Looks like:'), ...out] : []));
  }
}

// Money that LEFT this phone: say what it was for (delivery, stock from a supplier, rent ...). It becomes an expense, or a payment to a supplier.
const OUT_KINDS = ['Delivery / transport', 'Stock bought', 'Rent', 'Salaries / wages', 'Electricity / water', 'Airtime / data', 'Licences / tax', 'Other'];
export function explainOut(m, done) {
  let close; let cat = m.airtime ? 'Airtime / data' : ''; let supplier = '';
  const note = inp({ placeholder: 'Note (optional), e.g. delivery of brake pads to Kasarani', value: m.name ? 'To ' + m.name : '' });
  const chips = h('div', { class: 'chips' }); const supBox = h('div', {});
  const finish = () => { close(); window.dukaPayBar && window.dukaPayBar(); if (done) done(); };
  const drawKinds = () => { chips.replaceChildren(...OUT_KINDS.map((k) => h('button', { type: 'button', class: 'chip' + (cat === k ? ' on' : ''), onclick: () => { cat = k; drawKinds(); drawSup(); } }, k))); };
  const drawSup = () => {
    supBox.replaceChildren();
    if (cat !== 'Stock bought' || !C.S.suppliers.length) return;
    supBox.append(h('small', {}, 'Was it paid to a supplier you owe? Tap one (it reduces what you owe them):'), h('div', { class: 'chips' }, C.S.suppliers.map((s) => h('button', { type: 'button', class: 'chip' + (supplier === s.id ? ' on' : ''), onclick: () => { supplier = supplier === s.id ? '' : s.id; drawSup(); } }, s.name))));
  };
  const save = h('button', { type: 'button', class: 'btn', onclick: async () => {
    if (!cat) return toast('Pick what it was for');
    try {
      if (supplier) await C.addLedgerEntry(supplier, { kind: 'paid', amount: m.amount, note: note.value, ref: m.code });
      else await C.addExpense({ amount: m.amount, category: cat, note: note.value, mode: key(m), ref: m.code });
      await C.markMpesa(m.code, 'used', { expense: cat }); toast(supplier ? 'Payment to the supplier recorded' : 'Saved as an expense'); finish();
    } catch (e) { toast(e.message); }
  } }, 'Save');
  const skip = h('button', { type: 'button', class: 'btn ghost sm', onclick: async () => { await C.markMpesa(m.code, 'ignored'); finish(); } }, 'Not a shop expense');
  close = modal('What was this payment for?', h('div', {},
    h('div', { class: 'payinfo' }, h('b', {}, money(m.amount) + ' sent' + (m.name ? ' to ' + m.name : '')), h('small', { style: 'display:block' }, (m.source || 'M-Pesa') + ' · ' + m.code + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
    chips, supBox, note, h('div', { class: 'row end' }, skip, save)));
  drawKinds(); drawSup();
}
