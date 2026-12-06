import * as C from '../core.js';
import { t } from '../i18n.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, normPhone, isoDate, canPickContact, pickPhoneContact } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox, productSelect, contactBtn } from '../ui.js';
import { supplierForm } from './suppliers.js';
import { quotesPanel } from './quotes.js';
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
  const ds = await C.debtors(); const total = ds.reduce((a, d) => a + d.balance, 0);
  const un = await C.unmatchedMpesa(48); const hints = [];
  for (const m of un) { const d = await C.debtorForMpesa(m); if (d) hints.push([m, d]); }
  const box = h('div', {},
    hints.map(([m, d]) => h('div', { class: 'hint' }, h('div', {}, h('b', {}, 'M-Pesa ' + money(m.amount) + ' from ' + (m.name || showPhone(m.phone))), h('div', {}, 'Is this for ' + (d.name || showPhone(d.phone)) + '? (owes ' + money(d.balance) + ')')),
      h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: async () => { await C.creditPayment(d.id, m.amount, 'mpesa', m.code); await C.markMpesa(m.code, 'used', { debtor: d.id }); toast('Payment recorded'); box.parentNode.parentNode.refresh(); } }, 'Yes'),
        h('button', { class: 'btn ghost sm', onclick: async () => { await C.markMpesa(m.code, 'ignored'); box.parentNode.parentNode.refresh(); } }, 'No')))),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => debtModal(box) }, '+ Add someone who owes you')),
    h('div', { class: 'statline' }, h('span', {}, ds.length + ' owing'), h('b', {}, 'Total owed ' + money(total))),
    ds.length ? ds.map((d) => { const sch = C.creditSchedule(d); return h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, d.name || showPhone(d.phone)), h('small', {}, showPhone(d.phone) + ' · ' + sch.text + (d.by ? ' · given by ' + d.by : ''))),
      h('div', { class: 'pnum' }, h('b', { class: sch.overdue ? 'bad' : '' }, money(d.balance))),
      h('div', { class: 'pact' },
        h('button', { class: 'btn sm', onclick: () => payModal(d, box) }, t('Got paid')),
        h('button', { class: 'btn sm ghost', onclick: () => story(d, box) }, 'Details'),
        h('button', { class: 'btn sm ghost', onclick: () => dateModal(d, box) }, t('Date')),
        h('button', { class: 'btn sm ghost', onclick: async () => { await C.sendCreditReminder(d); C.flushOutbox(); toast('Reminder queued'); box.parentNode.parentNode.refresh(); } }, t('Remind')),
        h('button', { class: 'btn sm ghost' + (d.remindersOff ? '' : ' danger'), onclick: async () => {
          if (d.remindersOff && d.stoppedBy === 'customer' && !(await confirmBox('This customer replied STOP. Start texting them again?', 'Start again'))) return;
          await C.setRemindersOff(d.id, !d.remindersOff, 'owner'); box.parentNode.parentNode.refresh();
        } }, d.remindersOff ? 'Resume texts' : 'Stop texts'))); }) : h('div', { class: 'empty' }, t('Nobody owes you. Credit sales appear here.')));
  return box;
}
// Write down a debt by hand: old balances from before the till, or goods given on credit that were not rung up here.
async function debtModal(box) {
  const ph = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx' }); const nm = inp({ placeholder: 'Name' });
  const amt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How much they owe' }); const note = inp({ placeholder: 'What for, e.g. 2 brake pads, old balance' }); const due = inp({ type: 'date' });
  const sugg = attachSuggest(ph, nm, await C.allCustomers());
  const close = modal('Someone owes you', h('div', {},
    h('div', { class: 'row' }, canPickContact() ? h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickPhoneContact((n, no) => { ph.value = no; nm.value = n || nm.value; }) }, 'From phone contacts') : null, h('button', { type: 'button', class: 'btn ghost sm', onclick: () => pickCustomer((c) => { ph.value = showPhone(c.phone); nm.value = c.name || ''; }) }, 'Search saved customers')),
    h('div', { class: 'grid2' }, field(t('Phone'), ph), field(t('Name'), nm)), sugg,
    field('Amount they owe (KSh)', amt), field('For (optional)', note), field('They will pay on (optional)', due),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
      const c = await C.upsertCustomer({ phone: ph.value, name: nm.value }); await C.addOpeningDebt(c.id, amt.value, note.value);
      if (due.value) await C.setPromise(c.id, new Date(due.value + 'T09:00:00').getTime());
      close(); toast('Saved. ' + (c.name || showPhone(c.phone)) + ' now owes ' + money(await C.customerBalance(c.id))); box.parentNode.parentNode.refresh();
    } catch (e) { toast(e.message); } } }, 'Save'))));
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
  const amt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How much' }); const note = inp({ placeholder: 'What it is for, e.g. brake pads, invoice 123' }); const due = inp({ type: 'date' });
  const close = modal('Record what you owe', h('div', {}, field('Who', who), h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => supplierForm(null, (sv) => { who.append(h('option', { value: sv.id }, sv.name)); who.value = sv.id; }) }, '+ New person or supplier')),
    field('Amount (KSh)', amt), field('For', note), field('Pay by (optional)', due),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { if (!who.value) throw new Error('Choose who you owe'); await C.addLedgerEntry(who.value, { kind: 'bill', amount: amt.value, note: note.value, due: due.value ? new Date(due.value + 'T09:00:00').getTime() : null }); close(); toast('Saved'); refreshOwe(box); } catch (e) { toast(e.message); } } }, 'Save'))));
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

async function story(d, box) {
  const ev = await C.creditStory(d.id); let close;
  close = modal((d.name || showPhone(d.phone)) + ' owes ' + money(d.balance), h('div', {}, ev.length ? ev.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.kind === 'credit' ? 'Took on credit' + (e.no ? ' · ' + e.no : '') : 'Paid (' + e.by + ')'),
    h('small', {}, dateStr(e.ts) + ' ' + timeStr(e.ts) + (e.kind === 'credit' ? ' · given by ' + e.by + ' · ' + e.text.slice(0, 80) : e.text ? ' · ' + e.text : ''))), h('div', { class: 'pnum' }, h('b', { class: e.kind === 'credit' ? 'bad' : 'ok' }, (e.kind === 'credit' ? '+' : '-') + money(e.amount))),
    e.kind === 'credit' && e.id ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { const sale = await db.get('sales', e.id); if (!sale) return toast('Sale not found'); (await import('./more.js')).editSaleModal(sale, () => { close(); box.parentNode.parentNode.refresh(); }); } }, 'Fix price')) : null)) : h('div', { class: 'empty' }, 'Nothing recorded')));
}
function payModal(d, box) {
  const amt = inp({ type: 'number', inputmode: 'decimal', value: d.balance }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['card', t('Card')], ['cheque', 'Cheque'], ['bank', 'Bank transfer']], 'cash'); const ref = inp({ placeholder: 'M-Pesa code / cheque number / bank reference (optional)' });
  const close = modal('Payment from ' + (d.name || showPhone(d.phone)), h('div', {}, h('p', {}, 'Owes ' + money(d.balance)), field('Amount', amt), field('Paid by', mode), field('Code', ref),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const left = await C.creditPayment(d.id, amt.value, mode.value, ref.value.toUpperCase()); close(); toast(left > 0.5 ? 'Balance now ' + money(left) : 'Fully paid'); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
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
    const close = modal('New customer', h('div', {}, field(t('Phone'), p), contactBtn(p, n), field(t('Name'), n), h('label', { class: 'chk' }, o, h('span', {}, 'Agreed to get offers and restock alerts')), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.upsertCustomer({ phone: p.value, name: n.value, offers: o.checked }); close(); toast('Saved'); list.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
  };
  async function history_(c) {
    const ss = sales.filter((s) => s.customerId === c.id).sort((a, b) => b.ts - a.ts).slice(0, 30); const bal = await C.customerBalance(c.id);
    const close = modal(c.name || showPhone(c.phone), h('div', {}, h('p', {}, showPhone(c.phone) + (bal > 0 ? ' · owes ' + money(bal) : '')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn sm ghost', onclick: async () => { c.optOut = !c.optOut; c.offers = !c.optOut && c.offers; await db.put('customers', c); close(); list.parentNode.parentNode.refresh(); } }, c.optOut ? 'Allow offers again' : 'Stop offers'),
        h('button', { class: 'btn sm ghost', onclick: async () => { const nm = inp({ value: c.name || '' }); const c2 = modal(t('Name'), h('div', {}, nm, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { c.name = nm.value; await db.put('customers', c); c2(); close(); list.parentNode.parentNode.refresh(); } }, t('Save'))))); } }, 'Rename')),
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
  const by = new Map(); ws.forEach((w) => { (by.get(w.pid) || by.set(w.pid, []).get(w.pid)).push(w); });
  const box = h('div', {});
  const addDialog = () => {
    const ps = C.S.products; const ps2 = productSelect(ps, (p) => p.name + ' (' + p.stock + ')', (w) => C.findProducts(w, 100)); const pid = ps2.select; const ph = inp({ type: 'tel', placeholder: '07xx xxx xxx' }), nm = inp({ placeholder: 'Name (optional)' });
    const close = modal('Customer wants an item that is out', h('div', {}, field('Item', ps2.box), field(t('Phone'), ph), contactBtn(ph, nm), field(t('Name'), nm), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addWaiter({ pid: pid.value, phone: ph.value, name: nm.value }); close(); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, 'Add'))));
  };
  add(box, h('div', { class: 'toolbar' }, h('b', {}, ws.length + ' waiting'), h('button', { class: 'btn', onclick: addDialog }, t('+ Add to waitlist'))),
    by.size ? [...by.entries()].map(([pid, arr]) => { const p = C.S.byId.get(pid); return h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, p ? p.name : 'Item removed'), h('small', {}, arr.length + ' waiting · ' + (p ? p.stock + ' in stock now' : ''))),
      h('div', { class: 'pact' }, h('button', { class: 'btn sm', disabled: !p || p.stock <= 0, onclick: async () => { const n = await C.notifyWaiters(pid); C.flushOutbox(); toast(n + ' SMS queued'); box.parentNode.parentNode.refresh(); } }, t('Tell them it is back')),
        h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmBox('Remove all waiting for this item?')) { for (const w of arr) { w.deleted = true; await db.put('waitlist', w); } box.parentNode.parentNode.refresh(); } } }, t('Clear')))); })
      : h('div', { class: 'empty' }, 'Nobody waiting. When an item is out, tap it at the till to add the customer here.'));
  return box;
}

async function offersPanel() {
  const kind = sel([['all', 'Everyone who accepts offers'], ['bought', 'People who bought a product'], ['inactive', 'Not visited for a while'], ['top', 'Top 20 spenders']], 'all');
  const prodS = productSelect(C.S.products, (p) => p.name, (w) => C.findProducts(w, 100)); const prod = prodS.select; const days = inp({ type: 'number', value: 30 });
  const msg = h('textarea', { rows: 4, placeholder: 'Write your message', maxlength: 300 });
  const prodF = field('Product', prodS.box); const dayF = field('Days since last visit', days);
  const prev = h('div', { class: 'payinfo' }); let aud = [];
  const upd = async () => { prodF.hidden = kind.value !== 'bought'; dayF.hidden = kind.value !== 'inactive'; aud = await C.audience({ kind: kind.value, pid: prod.value, days: num(days.value) || 30 }); const segs = Math.ceil((msg.value.length + C.STOP_NOTE.length) / 160) || 1; prev.replaceChildren(h('b', {}, aud.length + ' customer(s)'), h('span', {}, ' · ' + segs + ' SMS each · ' + aud.length * segs + ' SMS total (about ' + money(aud.length * segs * 1) + ' if not in a bundle)')); };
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
    field('Send to', kind), prodF, dayF, field('Message', msg, 'Only customers who agreed to offers get this. "Reply STOP to opt out." is added for you.'), prev,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      if (!msg.value.trim()) return toast('Write the message first'); if (!aud.length) return toast('No customers match');
      if (!(await confirmBox('Send this to ' + aud.length + ' customer(s)?', 'Send'))) return;
      const n = await C.sendCampaign(aud, msg.value.trim()); C.flushOutbox(); toast(n + ' SMS queued');
    } }, t('Send offer'))));
}

async function mpesaPanel() {
  const ms = await C.allMpesa(); const box = h('div', {});
  const paste = h('textarea', { rows: 3, placeholder: 'On a PC or without the Android app: paste an M-Pesa, bank or SACCO message here' });
  add(box, h('div', { class: 'toolbar' }, paste, h('button', { class: 'btn', onclick: async () => { const r = await C.ingestMpesa(paste.value); toast(r ? 'Added ' + money(r.amount) + ' from ' + (r.name || r.code) : 'Not a new M-Pesa received message'); paste.value = ''; box.parentNode.parentNode.refresh(); } }, 'Add')),
    ms.length ? ms.slice(0, 60).map((m) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, (m.name || 'Unknown') + ' · ' + money(m.amount)), h('small', {}, (m.source || 'M-Pesa') + ' · ' + m.code + (m.phone ? ' · ' + showPhone(m.phone) : '') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
      h('div', { class: 'pnum' }, h('span', { class: 'tag ' + m.status }, m.status)),
      m.status === 'unmatched' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'ignored'); box.parentNode.parentNode.refresh(); } }, 'Ignore')) : null))
      : h('div', { class: 'empty' }, 'No payments yet. The Android app adds M-Pesa, bank and SACCO money-in texts by itself.'));
  return box;
}
