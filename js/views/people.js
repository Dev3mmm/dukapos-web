import * as C from '../core.js';
import { t } from '../i18n.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, normPhone, isoDate, canPickContact, pickPhoneContact } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox, productSelect, contactBtn } from '../ui.js';
import { supplierForm } from './suppliers.js';
import { itemList } from './linelist.js';
import { cameraPhoto } from '../photo.js';
import { quotesPanel } from './quotes.js';
import { explainPayment } from './explain.js';
import { pickCustomer, attachSuggest } from './custpick.js';

export function render(start) {
  return subtabs([
    ['credit', t('Credit book'), creditPanel],
    ['quotes', t('Quotes'), quotesPanel],
    ['owe', t('You owe'), owePanel],
    ['customers', t('Customers'), customersPanel],
    ['waitlist', t('Waitlist'), waitPanel],
    ['offers', t('Offers'), offersPanel],
    ['mpesa', t('Received'), mpesaPanel],
  ], start);
}

async function creditPanel() {
  const ds = await C.debtors(); const total = ds.reduce((a, d) => a + d.balance, 0); const held = await C.depositors();
  const un = await C.unmatchedMpesa(48); const hints = [];
  for (const m of un) { const d = await C.debtorForMpesa(m); if (d) hints.push([m, d]); }
  const box = h('div', {},
    hints.map(([m, d]) => h('div', { class: 'hint' }, h('div', {}, h('b', {}, 'M-Pesa ' + money(m.amount) + ' from ' + (m.name || showPhone(m.phone))), h('div', {}, 'Is this for ' + (d.name || showPhone(d.phone)) + '? (owes ' + money(d.balance) + ')')),
      h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: async () => { await C.creditPayment(d.id, m.amount, 'mpesa', m.code); await C.markMpesa(m.code, 'used', { debtor: d.id }); toast('Payment recorded'); box.parentNode.parentNode.refresh(); } }, 'Yes'),
        h('button', { class: 'btn ghost sm', onclick: async () => { await C.markMpesa(m.code, 'ignored'); box.parentNode.parentNode.refresh(); } }, 'No')))),
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: () => debtModal(box) }, '+ Someone owes you'), h('button', { class: 'btn ghost', onclick: () => depositModal(box) }, '+ Customer left money')),
    h('div', { class: 'statline' }, h('span', {}, ds.length + ' owing'), h('b', {}, 'Total owed ' + money(total))),
    ...(held.length ? [h('div', { class: 'statline' }, h('b', {}, 'Money left with you (to use later)')), ...held.map((d) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, d.name || showPhone(d.phone)), h('small', {}, showPhone(d.phone))), h('div', { class: 'pnum' }, h('b', { class: 'ok' }, money(d.held))), h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => depositModal(box, d) }, '+ Top up'), h('button', { class: 'btn sm ghost', onclick: () => story({ ...d, balance: -d.held }, box) }, 'Details'))))] : []),
    ds.length ? ds.map((d) => { const sch = C.creditSchedule(d); return h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, d.name || showPhone(d.phone)), h('small', {}, showPhone(d.phone) + ' · ' + sch.text + (d.by ? ' · given by ' + d.by : ''))),
      h('div', { class: 'pnum' }, h('b', { class: sch.overdue ? 'bad' : '' }, money(d.balance))),
      h('div', { class: 'pact' },
        h('button', { class: 'btn sm', onclick: () => payModal(d, box) }, t('Got paid')),
        h('button', { class: 'btn sm ghost', onclick: () => debtModal(box, d) }, '+ Debt'),
        h('button', { class: 'btn sm ghost', onclick: () => story(d, box) }, 'Details'),
        h('button', { class: 'btn sm ghost', onclick: () => dateModal(d, box) }, t('Date')),
        h('button', { class: 'btn sm ghost', onclick: async () => { await C.sendCreditReminder(d); C.flushOutbox(); toast('Reminder queued'); box.parentNode.parentNode.refresh(); } }, t('Remind')),
        h('button', { class: 'btn sm ghost' + (d.remindersOff ? '' : ' danger'), onclick: async () => {
          if (d.remindersOff && d.stoppedBy === 'customer' && !(await confirmBox('This customer replied STOP. Start texting them again?', 'Start again'))) return;
          await C.setRemindersOff(d.id, !d.remindersOff, 'owner'); box.parentNode.parentNode.refresh();
        } }, d.remindersOff ? 'Resume texts' : 'Stop texts'))); }) : h('div', { class: 'empty' }, t('Nobody owes you. Credit sales appear here.')));
  const q = inp({ class: 'search', type: 'search', placeholder: 'Search a name or phone number' });
  q.addEventListener('input', () => {
    const w = q.value.trim().toLowerCase(); let n = 0;
    box.querySelectorAll('.prow').forEach((r) => { const hit = !w || r.textContent.toLowerCase().includes(w); r.hidden = !hit; if (hit && r.querySelector('.pact')) n += 1; });
    const sl = box.querySelector('.statline'); if (sl && sl.firstChild) sl.firstChild.textContent = w ? n + ' of ' + ds.length + ' owing' : ds.length + ' owing';
  });
  box.insertBefore(h('div', { class: 'toolbar' }, q), box.querySelector('.statline'));
  return box;
}
// Write down a debt by hand: old balances from before the till, or goods given on credit that were not rung up here.
// A customer leaves money with the shop. It waits on their name until they take goods (use it at the till) or top up.
async function depositModal(box, d0) {
  const ph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx' }); const nm = inp({ placeholder: 'Name' });
  const amt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How much they left' }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['bank', 'Bank transfer']], 'cash'); const ref = inp({ placeholder: 'M-Pesa code (optional)' });
  if (d0) { ph.value = showPhone(d0.phone); nm.value = d0.name || ''; }
  const sugg = attachSuggest(ph, nm, await C.allCustomers());
  const close = modal(d0 ? 'Top up ' + (d0.name || showPhone(d0.phone)) : 'Customer left money', h('div', {}, h('p', {}, 'The money waits on their name. When they take goods, tap "Use" at the till.'),
    h('div', { class: 'row wrap' }, canPickContact() ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickPhoneContact((n, no) => { ph.value = no; nm.value = n || nm.value; }) }, 'From phone contacts') : null, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickCustomer((c) => { ph.value = showPhone(c.phone); nm.value = c.name || ''; }) }, 'Search saved customers')),
    h('div', { class: 'grid2' }, field(t('Phone'), ph), field(t('Name'), nm)), sugg, field('Amount (KSh)', amt), field('Paid by', mode), field('Code', ref),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
      if (!(num(amt.value) > 0)) throw new Error('Type how much they left');
      const c = await C.upsertCustomer({ phone: ph.value, name: nm.value }); await C.addDeposit(c.id, amt.value, mode.value, ref.value.toUpperCase());
      const b = await C.customerBalance(c.id); close(); toast(b < -0.5 ? (c.name || showPhone(c.phone)) + ' has ' + money(-b) + ' with you' : 'Saved. They still owe ' + money(b)); box.parentNode.parentNode.refresh();
    } catch (e) { toast(e.message); } } }, 'Save'))));
}
async function debtModal(box, d0) {
  const ph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx' }); const nm = inp({ placeholder: 'Name' });
  const due = inp({ type: 'date' }); const took = inp({ type: 'date', value: isoDate(Date.now()) });
  const items = itemList(); const takeStock = h('input', { type: 'checkbox' });
  const sugg = attachSuggest(ph, nm, await C.allCustomers());
  if (d0) { ph.value = showPhone(d0.phone); nm.value = d0.name || ''; }
  // Auto-match: a number or name already saved fills the other field and shows what they owe now, so the new amount adds to it.
  const known = await C.allCustomers(); const match = h('div', { class: 'hint', hidden: true });
  const autoMatch = async (src) => {
    const q = src.value.trim(); let c = null;
    if (src === ph && q.replace(/\D/g, '').length >= 9) c = known.find((x) => x.phone === normPhone(q));
    if (src === nm && q.length >= 2) { const hs = known.filter((x) => (x.name || '').toLowerCase() === q.toLowerCase()); if (hs.length === 1) c = hs[0]; }
    if (!c) { match.hidden = true; return; }
    if (src === ph && !nm.value.trim()) nm.value = c.name || ''; if (src === nm && !ph.value.trim()) ph.value = showPhone(c.phone);
    const b = await C.customerBalance(c.id); match.hidden = false;
    match.textContent = (c.name || showPhone(c.phone)) + (b > 0.5 ? ' already owes ' + money(b) + '. What you type is added to it.' : ' is saved. Nothing owed now.');
  };
  ph.addEventListener('input', () => autoMatch(ph)); nm.addEventListener('input', () => autoMatch(nm)); if (d0) autoMatch(ph);
  const close = modal(d0 ? 'Add more debt for ' + (d0.name || showPhone(d0.phone)) : 'Someone owes you', h('div', {},
    h('div', { class: 'row wrap' }, canPickContact() ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickPhoneContact((n, no) => { ph.value = no; nm.value = n || nm.value; }) }, 'From phone contacts') : null, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickCustomer((c) => { ph.value = showPhone(c.phone); nm.value = c.name || ''; }) }, 'Search saved customers')),
    h('div', { class: 'grid2' }, field(t('Phone'), ph), field(t('Name'), nm)), sugg, match,
    field('Date they took it', took), h('b', {}, 'What they took (add each item with its price)'), items.el, h('label', { class: 'chk' }, takeStock, h('span', {}, 'Leaving the shop today: take them out of stock (the date above is then today)')), field('They will pay on (optional)', due),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
      const ls = items.lines(); if (!ls.length) throw new Error('Add at least one item with a price');
      const c = await C.upsertCustomer({ phone: ph.value, name: nm.value });
      if (takeStock.checked) await C.makeSale({ items: ls.map((l) => ({ ...l, qty: num(l.qty), price: num(l.price) })), pay: { credit: items.total() }, customer: { phone: c.phone, name: c.name } });
      else for (const l of ls) await C.addOpeningDebt(c.id, num(l.qty) * num(l.price), l.name + (num(l.qty) !== 1 ? ' x' + num(l.qty) : ''), took.value ? new Date(took.value + 'T12:00:00').getTime() : 0);
      if (due.value) await C.setPromise(c.id, new Date(due.value + 'T09:00:00').getTime());
      close(); toast('Saved. ' + (c.name || showPhone(c.phone)) + ' now owes ' + money(await C.customerBalance(c.id))); box.parentNode.parentNode.refresh();
    } catch (e) { toast(e.message); } } }, 'Save'))));
}
function editDebtModal(d, e, done) {
  const amt = inp({ type: 'number', inputmode: 'decimal', value: e.amount }); const note = inp({ value: e.text === 'Earlier balance' ? '' : e.text });
  const close = modal('Edit debt', h('div', {}, field('Amount (KSh)', amt), field('For (optional)', note),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.editOpeningDebt(d.id, e.ts, amt.value, note.value); close(); toast('Saved'); done(); } catch (x) { toast(x.message); } } }, 'Save'))));
}
// ---------- people the shop owes (suppliers and others): the mirror of the credit book ----------
async function owePanel() {
  const rows = C.S.suppliers.map((s) => ({ s, b: C.owedTo(s) })).filter((x) => x.b > 0.5).sort((a, b) => b.b - a.b);
  const due = C.billsDue(3);
  const box = h('div', {},
    due.length ? h('div', { class: 'hint' }, h('b', {}, due.length + ' bill' + (due.length === 1 ? ' is' : 's are') + ' due or late: '), due.slice(0, 4).map((x) => x.s.name + ' ' + money(x.left) + (x.e.due < Date.now() ? ' (late)' : ' (due ' + dateStr(x.e.due) + ')')).join(', ')) : null,
    h('div', { class: 'statline' }, h('span', {}, rows.length + ' to pay'), h('b', {}, 'Total you owe ' + money(rows.reduce((a, x) => a + x.b, 0)))),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => billModal(null, box) }, '+ Record what you owe')),
    rows.length ? rows.map(({ s, b }) => { const nx = C.ledgerOf(s).filter((e) => e.kind === 'bill' && e.due).map((e) => e.due).sort((a, c) => a - c)[0];
      return h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, s.name), h('small', {}, [showPhone(s.phone), nx ? 'next due ' + dateStr(nx) : ''].filter(Boolean).join(' · '))),
        h('div', { class: 'pnum' }, h('b', { class: nx && nx < Date.now() ? 'bad' : '' }, money(b))),
        h('div', { class: 'pact' }, h('button', { class: 'btn sm', onclick: () => payOweModal(s, box) }, 'I paid'), h('button', { class: 'btn sm ghost', onclick: () => billModal(s, box) }, '+ Bill'), h('button', { class: 'btn sm ghost', onclick: () => oweStory(s, box) }, 'Details'))); })
      : h('div', { class: 'empty' }, 'You owe nobody. Record a supplier bill or a loan and it shows here until you pay it.'));
  return box;
}
const refreshOwe = (box) => box.parentNode.parentNode.refresh();
function billModal(s0, box) {
  const who = sel([['', 'Choose who you owe...'], ...C.S.suppliers.map((x) => [x.id, x.name])], s0 ? s0.id : '');
  const items = itemList({ useCost: true }); const due = inp({ type: 'date' });
  const close = modal('Record what you owe', h('div', {}, field('Who', who), h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => supplierForm(null, (sv) => { who.append(h('option', { value: sv.id }, sv.name)); who.value = sv.id; }) }, '+ New person or supplier')),
    h('b', {}, 'What you owe (add each item with its price)'), items.el, field('Pay by (optional)', due),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { if (!who.value) throw new Error('Choose who you owe'); const ls = items.lines(); if (!ls.length) throw new Error('Add at least one item with a price'); for (const l of ls) await C.addLedgerEntry(who.value, { kind: 'bill', amount: num(l.qty) * num(l.price), note: l.name + (num(l.qty) !== 1 ? ' x' + num(l.qty) : ''), due: due.value ? new Date(due.value + 'T09:00:00').getTime() : null }); close(); toast('Saved'); refreshOwe(box); } catch (e) { toast(e.message); } } }, 'Save'))));
}
function payOweModal(s, box) {
  const b = C.owedTo(s); const amt = inp({ type: 'number', inputmode: 'decimal', value: b }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['bank', 'Bank transfer'], ['cheque', 'Cheque']], 'cash'); const ref = inp({ placeholder: 'M-Pesa code / cheque number (optional)' });
  const close = modal('You paid ' + s.name, h('div', {}, h('p', {}, 'You owe ' + money(b)), field('Amount paid', amt), field('Paid by', mode), field('Code', ref),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addLedgerEntry(s.id, { kind: 'paid', amount: amt.value, note: mode.value, ref: ref.value.toUpperCase() }); close(); const left = C.owedTo(C.supplierById(s.id)); toast(left > 0.5 ? 'You still owe ' + money(left) : 'Fully paid'); refreshOwe(box); } catch (e) { toast(e.message); } } }, 'Save'))));
}
function oweStory(s, box) {
  const body = h('div', {}); let close;
  const draw = () => {
    const cur = C.supplierById(s.id) || s; const ev = C.ledgerOf(cur).slice().sort((a, b) => b.ts - a.ts);
    body.replaceChildren(h('p', {}, 'You owe ' + money(C.owedTo(cur))), ...(ev.length ? ev.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.kind === 'bill' ? 'Bill' + (e.note ? ' · ' + e.note : '') : 'You paid' + (e.note ? ' (' + e.note + ')' : '')), h('small', {}, dateStr(e.ts) + ' ' + timeStr(e.ts) + (e.due ? ' · pay by ' + dateStr(e.due) : '') + (e.ref ? ' · ' + e.ref : '') + (e.by ? ' · ' + e.by : ''))),
      h('div', { class: 'pnum' }, h('b', { class: e.kind === 'bill' ? 'bad' : 'ok' }, (e.kind === 'bill' ? '+' : '-') + money(e.amount))),
      h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => editEntry(cur, e) }, 'Edit'), h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Delete this entry?', 'Delete')) { await C.deleteLedgerEntry(s.id, e.id); draw(); } } }, 'Delete')))) : [h('div', { class: 'empty' }, 'Nothing recorded')]));
  };
  function editEntry(cur, e) {
    const amt = inp({ type: 'number', inputmode: 'decimal', value: e.amount }); const note = inp({ value: e.note || '' }); const due = inp({ type: 'date', value: e.due ? isoDate(e.due) : '' });
    const c2 = modal('Edit entry', h('div', {}, field('Amount', amt), field('Note', note), e.kind === 'bill' ? field('Pay by', due) : null,
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.editLedgerEntry(s.id, e.id, { amount: amt.value, note: note.value, ...(e.kind === 'bill' ? { due: due.value ? new Date(due.value + 'T09:00:00').getTime() : null } : {}) }); c2(); draw(); } catch (er) { toast(er.message); } } }, 'Save'))));
  }
  close = modal(s.name, body, { onClose: () => refreshOwe(box) }); draw();
}

// The debt as a statement, like the shop notebook: who took what, on which date, the price, and a tick when it is paid or returned.
async function story(d, box) {
  const sales = (await db.byIndex('sales', 'customerId', d.id)).filter((x) => !x.voided && (x.pay.credit || 0) > 0);
  const cu = await db.get('customers', d.id); const opening = ((cu && cu.opening) || []);
  const pays = (await db.byIndex('payments', 'customerId', d.id)).filter((x) => !x.voided).sort((x, y) => x.ts - y.ts);
  const open = new Map((await C.creditLines(d.id)).map((l) => [l.key, l.owed]));
  let close; const again = () => { close(); box.parentNode.parentNode.refresh(); };
  const row = (l, r, cls = '', sub = '') => h('div', { class: 'rl ' + cls }, h('span', {}, l, sub ? h('small', { style: 'display:block' }, sub) : null), h('span', {}, r));
  const payBtn = (key, amount, label) => open.has(key) ? h('button', { class: 'btn sm', onclick: async () => { await C.creditPayment(d.id, open.get(key), 'cash', '', key); again(); } }, 'Mark paid') : h('span', { class: 'tag used' }, 'Paid');
  const cards = [];
  for (const o of opening) cards.push({ ts: o.ts, el: h('div', { class: 'card' }, row(o.note || 'Earlier balance', money(o.amount), 'tot', dateStr(o.ts)),
    h('div', { class: 'row end' }, payBtn('o:' + o.ts), h('button', { class: 'btn sm ghost', onclick: () => editDebtModal(d, { ts: o.ts, amount: o.amount, text: o.note || '' }, again) }, 'Edit'), h('button', { class: 'btn sm ghost danger', onclick: async () => { if (!(await confirmBox('Returned or wrong? Remove ' + (o.note || 'this debt') + ' ' + money(o.amount) + ' from what they owe?', 'Remove'))) return; await C.removeOpeningDebt(d.id, o.ts); again(); } }, 'Returned / remove'))) });
  for (const x of sales) {
    const paidNow = x.total - x.pay.credit;
    cards.push({ ts: x.ts, el: h('div', { class: 'card' }, h('small', {}, dateStr(x.ts) + ' · ' + x.no),
      ...x.items.map((i) => row(i.name, money(i.qty * i.price), '', i.qty + ' x ' + money(i.price))),
      x.discount ? row('Discount', '-' + money(x.discount)) : null,
      paidNow > 0.5 ? row('Paid at the till', '-' + money(paidNow)) : null,
      row('Owed', money(x.pay.credit), 'tot'),
      h('div', { class: 'row end' }, payBtn('s:' + x.id), h('button', { class: 'btn sm ghost', onclick: async () => { (await import('./more.js')).editSaleModal(x, again); } }, 'Fix price'))) });
  }
  const parts = cards.sort((x, y) => x.ts - y.ts).map((c) => c.el);
  if (pays.length) parts.push(h('div', { class: 'card' }, h('b', {}, 'Paid so far'), ...pays.map((p) => h('div', {}, row(dateStr(p.ts) + ' · ' + p.mode + (p.ref ? ' ' + p.ref : ''), '-' + money(p.amount)),
    h('div', { class: 'row end' }, h('button', { class: 'btn sm ghost danger', onclick: async () => { if (!(await confirmBox('Remove this payment of ' + money(p.amount) + '? The debt comes back.', 'Remove'))) return; await C.voidCreditPayment(p.id); again(); } }, 'Remove'))))));
  parts.unshift(h('div', { class: 'row end' }, h('button', { class: 'btn sm', onclick: () => { close(); debtModal(box, d); } }, '+ Add debt')));
  parts.push(h('div', { class: 'rl tot' }, h('span', {}, d.balance < 0 ? 'HELD FOR THEM' : 'TOTAL OWED'), h('span', {}, money(Math.abs(d.balance)))));
  close = modal(d.name || showPhone(d.phone), h('div', {}, parts.length > 2 ? parts : [parts[0], h('div', { class: 'empty' }, 'Nothing recorded'), parts[parts.length - 1]]));
}
async function payModal(d, box) {
  const amt = inp({ type: 'number', inputmode: 'decimal', value: d.balance }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['card', t('Card')], ['cheque', 'Cheque'], ['bank', 'Bank transfer']], 'cash'); const ref = inp({ placeholder: 'M-Pesa code / cheque number / bank reference (optional)' });
  // Several things owed: say which one this money is for (or leave it for the oldest first).
  const lines = await C.creditLines(d.id); let forKey = '';
  const pick = h('div', {});
  const drawPick = () => {
    if (lines.length < 2) { pick.replaceChildren(); return; }
    pick.replaceChildren(h('small', {}, 'What is this payment for?'),
      h('div', { class: 'chips' }, h('button', { type: 'button', class: 'chip' + (!forKey ? ' on' : ''), onclick: () => { forKey = ''; amt.value = d.balance; drawPick(); } }, 'Everything (oldest first)'),
        lines.map((l) => h('button', { type: 'button', class: 'chip' + (forKey === l.key ? ' on' : ''), onclick: () => { forKey = l.key; amt.value = l.owed; drawPick(); } }, l.items.slice(0, 28) + ' · ' + dateStr(l.ts) + ' · owes ' + money(l.owed)))));
  };
  drawPick();
  const close = modal('Payment from ' + (d.name || showPhone(d.phone)), h('div', {}, h('p', {}, 'Owes ' + money(d.balance) + (lines.length > 1 ? ' in ' + lines.length + ' parts' : '')), pick, field('Amount (part payments are fine)', amt), field('Paid by', mode), field('Code', ref),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const left = await C.creditPayment(d.id, amt.value, mode.value, ref.value.toUpperCase(), forKey); close(); toast(left > 0.5 ? 'Balance now ' + money(left) : 'Fully paid'); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
}
function dateModal(d, box) {
  const gap = Number(C.S.shop.credGap) || 2;
  const dt = inp({ type: 'date', value: d.promise ? isoDate(d.promise) : '' });
  const save = async (ts, exact = false) => { await C.setPromise(d.id, ts, exact); close(); box.parentNode.parentNode.refresh(); };
  const soon = (ms) => save(Date.now() + ms, true);
  const mins = inp({ type: 'number', inputmode: 'numeric', placeholder: 'or in how many minutes' });
  const close = modal('When will they pay?', h('div', {},
    h('b', {}, 'Text them soon'), h('div', { class: 'quick' }, [['30 min', 30], ['1 hr', 60], ['2 hrs', 120], ['4 hrs', 240]].map(([l, m]) => h('button', { type: 'button', class: 'chip', onclick: () => soon(m * 60000) }, 'In ' + l))),
    h('div', { class: 'inrow' }, mins, h('button', { class: 'btn sm', onclick: () => { const m = num(mins.value); if (!(m > 0)) return toast('Type the minutes'); soon(m * 60000); } }, 'Set')),
    h('hr'), h('b', {}, 'Or pick a day'), dt, h('p', {}, 'With a date they get a text that day. With no date they get a text every ' + gap + ' days. Either way it repeats until they pay or you stop it.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => save(null) }, 'No date'), h('button', { class: 'btn', onclick: () => (dt.value ? save(new Date(dt.value + 'T09:00:00').getTime()) : save(null)) }, 'Save'))));
}

async function customersPanel() {
  const cs = (await db.all('customers')).sort((a, b) => (a.name || a.phone).localeCompare(b.name || b.phone));
  const sales = (await db.all('sales')).filter((s) => !s.voided); const spent = new Map(); const last = new Map();
  sales.forEach((s) => { if (s.customerId) { spent.set(s.customerId, (spent.get(s.customerId) || 0) + s.total); last.set(s.customerId, Math.max(last.get(s.customerId) || 0, s.ts)); } });
  const list = h('div', {});
  const draw = (q = '') => {
    const f = cs.filter((c) => !q || (c.name || '').toLowerCase().includes(q.toLowerCase()) || c.phone.includes(q.replace(/^0/, '254')) || c.phone.includes(q));
    list.replaceChildren(...(f.length ? f.slice(0, 80).map((c) => h('div', { class: 'prow', onclick: () => history_(c) },
      h('div', { class: 'pmain' }, h('b', {}, c.name || showPhone(c.phone)), h('small', {}, showPhone(c.phone) + (last.get(c.id) ? ' · last visit ' + dateStr(last.get(c.id)) : ''))),
      h('div', { class: 'pnum' }, h('b', {}, money(spent.get(c.id) || 0)), h('small', {}, c.optOut ? 'opted out' : c.offers ? 'offers OK' : 'no offers'))))
      : [h('div', { class: 'empty' }, 'No customers yet. Ask for the phone number at checkout.')]));
  };
  const add = () => {
    const p = inp({ type: 'tel', placeholder: '07xx xxx xxx' }), n = inp({ placeholder: 'Name' }), o = inp({ type: 'checkbox' });
    const hit = h('div', { class: 'hint', hidden: true });
    p.addEventListener('input', () => { const k = cs.find((x) => x.phone === normPhone(p.value)); hit.hidden = !k; if (k) { hit.textContent = 'Already saved: ' + (k.name || showPhone(k.phone)) + '. Saving updates them, no duplicate.'; if (!n.value.trim()) n.value = k.name || ''; } });
    const close = modal('New customer', h('div', {}, field(t('Phone'), p), hit, contactBtn(p, n), field(t('Name'), n), h('label', { class: 'chk' }, o, h('span', {}, 'Agreed to get offers and restock alerts')), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.upsertCustomer({ phone: p.value, name: n.value, offers: o.checked }); close(); toast('Saved'); list.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
  };
  async function history_(c) {
    const ss = sales.filter((s) => s.customerId === c.id).sort((a, b) => b.ts - a.ts).slice(0, 30); const bal = await C.customerBalance(c.id);
    const close = modal(c.name || showPhone(c.phone), h('div', {}, h('p', {}, showPhone(c.phone) + (bal > 0 ? ' · owes ' + money(bal) : '')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn sm ghost', onclick: async () => { c.optOut = !c.optOut; c.offers = !c.optOut && c.offers; await db.put('customers', c); close(); list.parentNode.parentNode.refresh(); } }, c.optOut ? 'Allow offers again' : 'Stop offers'),
        h('button', { class: 'btn sm ghost', onclick: () => { const nm = inp({ value: c.name || '' }); const ph = inp({ type: 'tel', value: showPhone(c.phone) }); const c2 = modal('Edit customer', h('div', {}, field(t('Name'), nm), field(t('Phone'), ph), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.editCustomer(c.id, { name: nm.value, phone: ph.value }); c2(); close(); toast('Saved'); list.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save'))))); } }, 'Edit name / phone')),
      Object.keys(c.prices || {}).length ? h('div', { class: 'retlist' }, h('b', {}, 'Special prices'), Object.entries(c.prices).map(([pid, pr]) => { const pd = C.S.byId.get(Number(pid)) || C.S.byId.get(pid);
        return h('div', { class: 'retrow' }, h('span', {}, (pd ? pd.name : 'Removed product') + ' \u00B7 ' + money(pr) + (pd ? ' (normal ' + money(pd.price) + ')' : '')),
          h('button', { class: 'btn sm ghost danger', onclick: async () => { await C.setSpecialPrice(c.id, pid, 0); close(); list.parentNode.parentNode.refresh(); } }, 'Remove')); })) : null,
      ss.length ? ss.map((s) => h('div', { class: 'rl' }, h('span', {}, dateStr(s.ts) + ' · ' + s.items.map((i) => i.name).join(', ').slice(0, 60)), h('b', {}, money(s.total)))) : h('div', { class: 'empty' }, 'No purchases yet.')), { wide: true });
  }
  const s = inp({ class: 'search', placeholder: 'Search name or phone', oninput: (e) => draw(e.target.value) });
  draw();
  return h('div', {}, h('div', { class: 'toolbar' }, s, h('button', { class: 'btn', onclick: add }, t('+ Customer'))), h('div', { class: 'statline' }, h('span', {}, cs.length + ' customers'), h('span', {}, cs.filter((c) => c.offers && !c.optOut).length + ' accept offers')), list);
}

async function waitPanel() {
  await C.loadWaiters(); const ws = C.S.waiters.filter((w) => !w.notified);
  const by = new Map(); ws.forEach((w) => { (by.get(w.phone) || by.set(w.phone, []).get(w.phone)).push(w); });
  const box = h('div', {}); const refresh = () => box.parentNode.parentNode.refresh();
  // One dialog for add and edit: pick a product from the shop, or just type what they asked for.
  const itemDialog = (phone0, w0) => {
    const ps2 = productSelect(C.S.products, (p) => p.name + ' (' + p.stock + ')', (q) => C.findProducts(q, 100)); const pid = ps2.select; pid.insertBefore(h('option', { value: '' }, 'Not in my shop yet (type it below)'), pid.firstChild);
    pid.value = w0 && w0.pid ? w0.pid : '';
    const want = inp({ placeholder: 'e.g. brake pads for Toyota Axio, brake fluid DOT4', value: w0 ? (w0.want || '') : '' });
    const ph = inp({ type: 'tel', placeholder: '07xx xxx xxx', value: phone0 ? showPhone(phone0) : '' }), nm = inp({ placeholder: 'Name (optional)', value: (w0 && w0.name) || '' });
    if (phone0) ph.disabled = true;
    let photo = w0 ? w0.photo || '' : '';
    const pv = h('img', { alt: '', style: 'max-height:80px;max-width:140px;border-radius:.4rem', hidden: !photo, src: photo || '' });
    const shot = h('button', { type: 'button', class: 'btn sm ghost', onclick: async () => { const d = await cameraPhoto(); if (d) { photo = d; pv.src = d; pv.hidden = false; } } }, 'Add photo of the item');
    const hint = h('div', { class: 'hint', hidden: true });
    ph.addEventListener('input', () => { const n = normPhone(ph.value); const k = n && C.S.waiters.find((x) => x.phone === n && x.name); if (k && !nm.value.trim()) nm.value = k.name; const c = n ? C.S.waiters.filter((x) => x.phone === n && !x.notified) : []; hint.hidden = !c.length; hint.textContent = 'Already waiting for: ' + c.map(C.waiterLabel).join(', ') + '. This is added to the same person.'; });
    const close = modal(w0 ? 'Change what they want' : 'Customer wants an item that is out', h('div', {}, field(t('Phone'), ph), field(t('Name'), nm), hint, field('Item in my shop', ps2.box), field('Or type what they asked for', want), h('div', { class: 'row wrap' }, shot, pv),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
        if (w0) { await C.editWaiter(w0.id, { pid: pid.value, want: want.value, name: nm.value, photo }); } else { await C.addWaiter({ pid: pid.value, want: want.value, phone: ph.value, name: nm.value, photo }); }
        close(); toast('Saved. They get a text when it is in stock'); refresh(); } catch (e) { toast(e.message); } } }, 'Save'))));
    if (phone0) ph.dispatchEvent(new Event('input'));
  };
  const emptyMsg = 'Nobody waiting. When an item is out, tap it at the till, or add what they asked for here (even if it is not in your shop). They get a text by themselves when it is in stock.';
  // Most asked for: how many different people want each item, with the photo, so you know what to stock.
  const demandBox = () => { const dl = C.demandList().slice(0, 8); if (!dl.length) return null;
    return h('div', { class: 'card' }, h('b', {}, 'Most asked for'), ...dl.map((o) => h('div', { class: 'retrow' }, o.photo ? h('img', { src: o.photo, alt: '', style: 'width:42px;height:42px;object-fit:cover;border-radius:.3rem' }) : null,
      h('span', {}, o.label + (o.pid ? '' : ' · not in shop')), h('b', { class: o.n >= 3 ? 'bad' : '' }, o.n + (o.n === 1 ? ' person' : ' people') + (o.n >= 3 ? ' · STOCK IT' : ''))))); };
  const list = h('div', {});
  const draw = (q) => { q = String(q || '').toLowerCase().trim(); const m = [...by.entries()].filter(([phone, arr]) => !q || (phone + ' ' + showPhone(phone) + ' ' + arr.map((w) => (w.name || '') + ' ' + C.waiterLabel(w)).join(' ')).toLowerCase().includes(q)); list.replaceChildren(...(m.length ? m.map(row) : [h('div', { class: 'empty' }, by.size ? 'Nothing matches.' : emptyMsg)])); };
  const row = ([phone, arr]) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, arr[0].name || (phone ? showPhone(phone) : 'Customer (no phone)')), h('small', {}, phone ? showPhone(phone) : 'No phone, a note of what people ask for'),
        ...arr.map((w) => { const p = w.pid && C.S.byId.get(w.pid); return h('div', { class: 'retrow' }, h('span', {}, C.waiterLabel(w) + (p ? ' \u00B7 ' + p.stock + ' in stock' : ' \u00B7 not in shop yet')),
          h('button', { class: 'btn sm ghost', onclick: () => itemDialog(phone, w) }, 'Edit'),
          p && p.stock > 0 ? h('button', { class: 'btn sm', onclick: async () => { const n = await C.notifyWaiters(w.pid); C.flushOutbox(); toast(n + ' SMS queued'); refresh(); } }, 'Text now') : null,
          h('button', { class: 'btn sm ghost danger', onclick: async () => { await C.removeWaiter(w.id); refresh(); } }, 'Remove')); })),
      h('div', { class: 'pact' }, h('button', { class: 'btn sm', onclick: () => itemDialog(phone) }, '+ Item'),
        h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Remove ' + (arr[0].name || showPhone(phone)) + ' from the waitlist?')) { for (const w of arr) await C.removeWaiter(w.id); refresh(); } } }, t('Clear'))));
  add(box, h('div', { class: 'toolbar' }, inp({ class: 'search', placeholder: 'Search name, phone or item', oninput: (e) => draw(e.target.value) }), h('button', { class: 'btn', onclick: () => itemDialog() }, t('+ Add to waitlist'))),
    h('div', { class: 'statline' }, h('span', {}, by.size + ' people waiting')), demandBox(), list);
  draw();
  return box;
}

// Add (or find) one person for offers. A number already saved is matched and switched on, never copied.
function addOfferPerson(done) {
  const ph = inp({ type: 'tel', placeholder: '07xx xxx xxx' }), nm = inp({ placeholder: 'Name (optional)' }); const hit = h('div', { class: 'hint', hidden: true });
  ph.addEventListener('input', async () => { const k = await C.customerByPhone(ph.value); hit.hidden = !k; if (k) { hit.textContent = 'Already saved: ' + (k.name || showPhone(k.phone)) + (k.optOut ? ' (opted out, cannot add)' : k.offers ? ' (already gets offers)' : '. Saving turns offers on.'); if (!nm.value.trim()) nm.value = k.name || ''; } });
  const close = modal('Add a person to offers', h('div', {}, field(t('Phone'), ph), hit, field(t('Name'), nm), h('p', {}, 'Only add people who agreed to get offers.'),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const k = await C.customerByPhone(ph.value); if (k && k.optOut) throw new Error('They opted out'); await C.upsertCustomer({ phone: ph.value, name: nm.value, offers: true }); close(); toast('Added to offers'); done(); } catch (e) { toast(e.message); } } }, 'Save'))));
}
async function offersPanel() {
  const kind = sel([['all', 'Everyone who accepts offers'], ['bought', 'People who bought a product'], ['inactive', 'Not visited for a while'], ['top', 'Top 20 spenders']], 'all');
  const prodS = productSelect(C.S.products, (p) => p.name, (w) => C.findProducts(w, 100)); const prod = prodS.select; const days = inp({ type: 'number', value: 30 });
  const msg = h('textarea', { rows: 4, placeholder: 'Write your message', maxlength: 300 });
  const prodF = field('Product', prodS.box); const dayF = field('Days since last visit', days);
  const prev = h('div', { class: 'payinfo' }); const who = h('div', {}); let aud = []; const skip = new Set();
  const upd = async () => { prodF.hidden = kind.value !== 'bought'; dayF.hidden = kind.value !== 'inactive'; aud = (await C.audience({ kind: kind.value, pid: prod.value, days: num(days.value) || 30 })).filter((c) => !skip.has(c.id)); who.replaceChildren(...aud.slice(0, 40).map((c) => h('div', { class: 'retrow' }, h('span', {}, (c.name || showPhone(c.phone)) + ' \u00B7 ' + showPhone(c.phone)), h('button', { class: 'btn sm ghost danger', onclick: () => { skip.add(c.id); upd(); } }, 'Skip'))), skip.size ? h('button', { class: 'btn sm ghost', onclick: () => { skip.clear(); upd(); } }, 'Put back ' + skip.size + ' skipped') : null); const segs = Math.ceil((msg.value.length + C.STOP_NOTE.length) / 160) || 1; prev.replaceChildren(h('b', {}, aud.length + ' customer(s)'), h('span', {}, ' · ' + segs + ' SMS each · ' + aud.length * segs + ' SMS total (about ' + money(aud.length * segs * 1) + ' if not in a bundle)')); };
  [kind, prod, days, msg].forEach((e) => e.addEventListener('input', upd));
  const tpl = (t) => h('button', { class: 'chip', onclick: () => { msg.value = t.replace('{shop}', C.S.shop.name); upd(); } }, t.split(':')[0]);
  upd();
  return h('div', { class: 'offers' },
    canPickContact() ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickPhoneContact(async (picked) => {
      if (!picked.length || !(await confirmBox('Add ' + picked.length + ' ' + (picked.length === 1 ? 'person' : 'people') + ' from your phone to the offers list? Only add people who agreed to get offers.', 'Add'))) return;
      let n = 0; for (const [nm2, no] of picked) { try { await C.upsertCustomer({ phone: no, name: nm2, offers: true }); n++; } catch { /* number looks wrong */ } }
      toast(n + ' added to the offers list'); upd();
    }, { multi: true }) }, 'Add people from phone contacts')) : null,
    h('div', { class: 'quick' }, tpl('Restocked: {shop}: new stock just arrived. Come and see.'), tpl('New arrivals: {shop}: new arrivals this week. Visit us today.'), tpl('Discount: {shop}: 10% off this weekend only. Show this SMS at the till.')),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => addOfferPerson(upd) }, '+ Add one person')),
    field('Send to', kind), prodF, dayF, field('Message', msg, 'Only customers who agreed to offers get this. "Reply STOP to opt out." is added for you.'), prev, who,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      if (!msg.value.trim()) return toast('Write the message first'); if (!aud.length) return toast('No customers match');
      if (!(await confirmBox('Send this to ' + aud.length + ' customer(s)?', 'Send'))) return;
      const n = await C.sendCampaign(aud, msg.value.trim()); C.flushOutbox(); toast(n + ' SMS queued');
    } }, t('Send offer'))));
}

// A payment that arrived and settles a debt: pick the person (phone or name search), say what they took and its price, and the rest is worked out.
async function paidDebtModal(m, box, c0) {
  const ph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx', value: c0 ? showPhone(c0.phone) : (m.phone ? showPhone(m.phone) : '') }); const nm = inp({ placeholder: 'Name', value: c0 ? (c0.name || '') : (m.name || '') });
  const note = inp({ placeholder: 'What they took, e.g. 2 brake pads' }); const total = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Price of what they took (leave empty if already on their debt)' });
  const sugg = attachSuggest(ph, nm, await C.allCustomers()); const info = h('div', { class: 'payinfo' });
  const upd = async () => {
    const c = ph.value.trim() ? await C.customerByPhone(ph.value) : null; const bal = c ? await C.customerBalance(c.id) : 0; const tot = num(total.value);
    const left = bal + tot - m.amount;
    info.replaceChildren(h('span', {}, (c ? (c.name || showPhone(c.phone)) + (bal > 0.5 ? ' already owes ' + money(bal) + '. ' : ' is saved, owes nothing now. ') : 'New person. ') + 'Paid ' + money(m.amount) + ' \u00B7 '),
      h('b', { class: left > 0.5 ? 'bad' : 'ok' }, left > 0.5 ? 'still owes ' + money(left) : left < -0.5 ? 'paid ' + money(-left) + ' extra' : 'fully paid'));
  };
  [ph, nm, total].forEach((e) => e.addEventListener('input', upd)); upd();
  const close = modal('Payment of ' + money(m.amount) + ' from ' + (m.name || showPhone(m.phone) || 'unknown'), h('div', {},
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickCustomer((c) => { ph.value = showPhone(c.phone); nm.value = c.name || ''; upd(); }) }, 'Search saved customers')),
    h('div', { class: 'grid2' }, field(t('Phone'), ph), field(t('Name'), nm)), sugg, field('What they took (optional)', note), field('Price of what they took (KSh)', total), info,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
      const c = await C.upsertCustomer({ phone: ph.value, name: nm.value }); const left = await C.matchPaymentToDebt(m.code, c.id, { total: total.value, note: note.value });
      close(); toast(left > 0.5 ? 'Saved. ' + (c.name || showPhone(c.phone)) + ' still owes ' + money(left) : 'Saved. Fully paid'); box.parentNode.parentNode.refresh();
    } catch (e) { toast(e.message); } } }, 'Save'))));
}
async function mpesaPanel() {
  const ms = await C.allMpesa(); const box = h('div', {}); const sg = new Map();
  for (const m of ms.slice(0, 60)) if ((m.status === 'unmatched' || m.status === 'ignored') && (m.dir || 'in') === 'in') { const c = await C.suggestCustomerForPayment(m); if (c) sg.set(m.code, c); }
  const paste = h('textarea', { rows: 3, placeholder: 'On a PC or without the Android app: paste an M-Pesa, bank or SACCO message here' });
  add(box, h('div', { class: 'toolbar' }, paste, h('button', { class: 'btn', onclick: async () => { const r = await C.ingestMpesa(paste.value); toast(r ? 'Added ' + money(r.amount) + ' from ' + (r.name || r.code) : 'Not a new M-Pesa received message'); paste.value = ''; box.parentNode.parentNode.refresh(); } }, 'Add')),
    ms.length ? ms.slice(0, 60).map((m) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, (m.name || 'Unknown') + ' · ' + money(m.amount)), h('small', {}, (m.source || 'M-Pesa') + ' · ' + m.code + (m.phone ? ' · ' + showPhone(m.phone) : '') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
      h('div', { class: 'pnum' }, h('span', { class: 'tag ' + m.status }, m.status)),
      m.status === 'used' && (m.dir || 'in') === 'in' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => explainPayment(m, () => box.parentNode.parentNode.refresh(), true) }, 'Change'))
      : (m.status === 'unmatched' || m.status === 'ignored') && (m.dir || 'in') === 'in' ? h('div', { class: 'pact' },
        sg.has(m.code) ? h('button', { class: 'btn sm', onclick: () => paidDebtModal(m, box, sg.get(m.code)) }, 'Match: ' + (sg.get(m.code).name || showPhone(sg.get(m.code).phone)) + (sg.get(m.code).balance > 0.5 ? ' (owes ' + money(sg.get(m.code).balance) + ')' : '')) : null,
        h('button', { class: 'btn sm' + (sg.has(m.code) ? ' ghost' : ''), onclick: () => paidDebtModal(m, box) }, 'Paid a debt'),
        m.status === 'unmatched' ? h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'ignored'); box.parentNode.parentNode.refresh(); } }, 'Ignore')
          : h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'unmatched'); box.parentNode.parentNode.refresh(); } }, 'Un-ignore')) : null))
      : h('div', { class: 'empty' }, 'No payments yet. The Android app adds M-Pesa, bank and SACCO money-in texts by itself.'));
  return box;
}
