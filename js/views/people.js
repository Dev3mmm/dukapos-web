import * as C from '../core.js';
import { t } from '../i18n.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, normPhone, isoDate } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox } from '../ui.js';

export function render(start) {
  return subtabs([
    ['credit', t('Credit book'), creditPanel],
    ['customers', t('Customers'), customersPanel],
    ['waitlist', t('Waitlist'), waitPanel],
    ['offers', t('Offers'), offersPanel],
    ['mpesa', t('M-Pesa feed'), mpesaPanel],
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
    h('div', { class: 'statline' }, h('span', {}, ds.length + ' owing'), h('b', {}, 'Total owed ' + money(total))),
    ds.length ? ds.map((d) => { const sch = C.creditSchedule(d); return h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, d.name || showPhone(d.phone)), h('small', {}, showPhone(d.phone) + ' · ' + sch.text + (d.by ? ' · given by ' + d.by : ''))),
      h('div', { class: 'pnum' }, h('b', { class: sch.overdue ? 'bad' : '' }, money(d.balance))),
      h('div', { class: 'pact' },
        h('button', { class: 'btn sm', onclick: () => payModal(d, box) }, t('Got paid')),
        h('button', { class: 'btn sm ghost', onclick: () => story(d) }, 'Details'),
        h('button', { class: 'btn sm ghost', onclick: () => dateModal(d, box) }, t('Date')),
        h('button', { class: 'btn sm ghost', onclick: async () => { await C.sendCreditReminder(d); C.flushOutbox(); toast('Reminder queued'); box.parentNode.parentNode.refresh(); } }, t('Remind')),
        h('button', { class: 'btn sm ghost' + (d.remindersOff ? '' : ' danger'), onclick: async () => {
          if (d.remindersOff && d.stoppedBy === 'customer' && !(await confirmBox('This customer replied STOP. Start texting them again?', 'Start again'))) return;
          await C.setRemindersOff(d.id, !d.remindersOff, 'owner'); box.parentNode.parentNode.refresh();
        } }, d.remindersOff ? 'Resume texts' : 'Stop texts'))); }) : h('div', { class: 'empty' }, t('Nobody owes you. Credit sales appear here.')));
  return box;
}
async function story(d) {
  const ev = await C.creditStory(d.id);
  modal((d.name || showPhone(d.phone)) + ' owes ' + money(d.balance), h('div', {}, ev.length ? ev.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.kind === 'credit' ? 'Took on credit' + (e.no ? ' · ' + e.no : '') : 'Paid (' + e.by + ')'),
    h('small', {}, dateStr(e.ts) + ' ' + timeStr(e.ts) + (e.kind === 'credit' ? ' · given by ' + e.by + ' · ' + e.text.slice(0, 80) : e.text ? ' · ' + e.text : ''))), h('div', { class: 'pnum' }, h('b', { class: e.kind === 'credit' ? 'bad' : 'ok' }, (e.kind === 'credit' ? '+' : '-') + money(e.amount))))) : h('div', { class: 'empty' }, 'Nothing recorded')));
}
function payModal(d, box) {
  const amt = inp({ type: 'number', inputmode: 'decimal', value: d.balance }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['card', t('Card')], ['cheque', 'Cheque'], ['bank', 'Bank transfer']], 'cash'); const ref = inp({ placeholder: 'M-Pesa code / cheque number / bank reference (optional)' });
  const close = modal('Payment from ' + (d.name || showPhone(d.phone)), h('div', {}, h('p', {}, 'Owes ' + money(d.balance)), field('Amount', amt), field('Paid by', mode), field('Code', ref),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const left = await C.creditPayment(d.id, amt.value, mode.value, ref.value.toUpperCase()); close(); toast(left > 0.5 ? 'Balance now ' + money(left) : 'Fully paid'); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
}
function dateModal(d, box) {
  const gap = Number(C.S.shop.credGap) || 2;
  const dt = inp({ type: 'date', value: d.promise ? isoDate(d.promise) : '' });
  const save = async (ts) => { await C.setPromise(d.id, ts); close(); box.parentNode.parentNode.refresh(); };
  const close = modal('When will they pay?', h('div', {}, dt, h('p', {}, 'With a date they get a text that day. With no date they get a text every ' + gap + ' days. Either way it repeats until they pay or you stop it.'),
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
    const close = modal('New customer', h('div', {}, field(t('Phone'), p), field(t('Name'), n), h('label', { class: 'chk' }, o, h('span', {}, 'Agreed to get offers and restock alerts')), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.upsertCustomer({ phone: p.value, name: n.value, offers: o.checked }); close(); toast('Saved'); list.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Save')))));
  };
  async function history_(c) {
    const ss = sales.filter((s) => s.customerId === c.id).sort((a, b) => b.ts - a.ts).slice(0, 30); const bal = await C.customerBalance(c.id);
    const close = modal(c.name || showPhone(c.phone), h('div', {}, h('p', {}, showPhone(c.phone) + (bal > 0 ? ' · owes ' + money(bal) : '')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn sm ghost', onclick: async () => { c.optOut = !c.optOut; c.offers = !c.optOut && c.offers; await db.put('customers', c); close(); list.parentNode.parentNode.refresh(); } }, c.optOut ? 'Allow offers again' : 'Stop offers'),
        h('button', { class: 'btn sm ghost', onclick: async () => { const nm = inp({ value: c.name || '' }); const c2 = modal(t('Name'), h('div', {}, nm, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { c.name = nm.value; await db.put('customers', c); c2(); close(); list.parentNode.parentNode.refresh(); } }, t('Save'))))); } }, 'Rename')),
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
    const ps = C.S.products; const pid = sel(ps.map((p) => [p.id, p.name + ' (' + p.stock + ')']), ps[0] && ps[0].id); const ph = inp({ type: 'tel', placeholder: '07xx xxx xxx' }), nm = inp({ placeholder: 'Name (optional)' });
    const close = modal('Customer wants an item that is out', h('div', {}, field('Item', pid), field(t('Phone'), ph), field(t('Name'), nm), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addWaiter({ pid: pid.value, phone: ph.value, name: nm.value }); close(); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, 'Add'))));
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
  const prod = sel(C.S.products.map((p) => [p.id, p.name]), C.S.products[0] && C.S.products[0].id); const days = inp({ type: 'number', value: 30 });
  const msg = h('textarea', { rows: 4, placeholder: 'Write your message', maxlength: 300 });
  const prodF = field('Product', prod); const dayF = field('Days since last visit', days);
  const prev = h('div', { class: 'payinfo' }); let aud = [];
  const upd = async () => { prodF.hidden = kind.value !== 'bought'; dayF.hidden = kind.value !== 'inactive'; aud = await C.audience({ kind: kind.value, pid: prod.value, days: num(days.value) || 30 }); const segs = Math.ceil((msg.value.length + C.STOP_NOTE.length) / 160) || 1; prev.replaceChildren(h('b', {}, aud.length + ' customer(s)'), h('span', {}, ' · ' + segs + ' SMS each · ' + aud.length * segs + ' SMS total (about ' + money(aud.length * segs * 1) + ' if not in a bundle)')); };
  [kind, prod, days, msg].forEach((e) => e.addEventListener('input', upd));
  const tpl = (t) => h('button', { class: 'chip', onclick: () => { msg.value = t.replace('{shop}', C.S.shop.name); upd(); } }, t.split(':')[0]);
  upd();
  return h('div', { class: 'offers' },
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
  const paste = h('textarea', { rows: 3, placeholder: 'On a PC or without the Android app: paste an M-Pesa message here' });
  add(box, h('div', { class: 'toolbar' }, paste, h('button', { class: 'btn', onclick: async () => { const r = await C.ingestMpesa(paste.value); toast(r ? 'Added ' + money(r.amount) + ' from ' + (r.name || r.code) : 'Not a new M-Pesa received message'); paste.value = ''; box.parentNode.parentNode.refresh(); } }, 'Add')),
    ms.length ? ms.slice(0, 60).map((m) => h('div', { class: 'prow' },
      h('div', { class: 'pmain' }, h('b', {}, (m.name || 'Unknown') + ' · ' + money(m.amount)), h('small', {}, m.code + (m.phone ? ' · ' + showPhone(m.phone) : '') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts))),
      h('div', { class: 'pnum' }, h('span', { class: 'tag ' + m.status }, m.status)),
      m.status === 'unmatched' ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { await C.markMpesa(m.code, 'ignored'); box.parentNode.parentNode.refresh(); } }, 'Ignore')) : null))
      : h('div', { class: 'empty' }, 'No M-Pesa messages yet. The Android app adds them by itself.'));
  return box;
}
