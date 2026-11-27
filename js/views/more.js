import * as C from '../core.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, download, isoDate, printReceipt } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox, askPin } from '../ui.js';
import { receiptHtml, showReceipt } from './sell.js';

export function render(start) {
  const panels = [
    ['sales', 'Sales', salesPanel],
    ['expenses', 'Expenses', expensesPanel],
    ['outbox', 'SMS outbox', outboxPanel],
  ];
  if (C.can('settings')) panels.push(['settings', 'Settings', settingsPanel]);
  return subtabs(panels, start);
}

async function salesPanel() {
  const ss = await C.recentSales(60); const box = h('div', {});
  add(box, ss.length ? ss.map((s) => h('div', { class: 'prow' + (s.voided ? ' out' : ''), onclick: () => showSale(s, box) },
    h('div', { class: 'pmain' }, h('b', {}, s.no + (s.voided ? ' (returned)' : '')), h('small', {}, dateStr(s.ts) + ' ' + timeStr(s.ts) + ' · ' + s.items.length + ' item(s) · ' + s.cashier)),
    h('div', { class: 'pnum' }, h('b', {}, money(s.total)), h('small', {}, ['cash', 'mpesa', 'card', 'credit'].filter((k) => s.pay[k]).join(' + ').replace('mpesa', 'M-Pesa'))))) : h('div', { class: 'empty' }, 'No sales yet.'));
  return box;
}
async function showSale(s, box) {
  const bal = s.customerId ? await C.customerBalance(s.customerId) : 0;
  const close = modal('Sale ' + s.no, h('div', {}, h('div', { id: 'print-area' }, receiptHtml(s, bal)),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: printReceipt }, 'Print again'),
      !s.voided ? h('button', { class: 'btn danger ghost', onclick: async () => {
        if (!C.can('void')) { const pin = await askPin('Owner PIN to return this sale'); if (pin !== C.S.shop.ownerPin) return toast('Wrong PIN'); }
        if (!(await confirmBox('Return this whole sale? Stock goes back and any credit is cancelled.', 'Return sale'))) return;
        await C.voidSale(s.id, C.S.role); close(); toast('Sale returned'); box.parentNode.parentNode.refresh();
      } }, 'Return / void') : null)));
}

async function expensesPanel() {
  const t0 = new Date(); const from = new Date(t0.getFullYear(), t0.getMonth(), 1).getTime();
  const es = (await db.range('expenses', 'ts', from, Date.now() + 1)).sort((a, b) => b.ts - a.ts); const tot = es.reduce((a, e) => a + e.amount, 0); const box = h('div', {});
  const amt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Amount' }); const cat = sel(['Rent', 'Salaries', 'Electricity', 'Transport', 'Stock bought (cash)', 'Airtime / data', 'Licences / tax', 'Other'].map((x) => [x, x]), 'Other'); const note = inp({ placeholder: 'Note (optional)' }); const mode = sel([['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['bank', 'Bank']], 'cash');
  add(box, h('div', { class: 'card' }, h('div', { class: 'grid2' }, field('Amount', amt), field('Type', cat)), h('div', { class: 'grid2' }, field('Paid from', mode), field('Note', note)),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addExpense({ amount: amt.value, category: cat.value, note: note.value, mode: mode.value }); toast('Expense saved'); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, 'Add expense'))),
    h('div', { class: 'statline' }, h('span', {}, 'This month'), h('b', {}, money(tot))),
    es.length ? es.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.category), h('small', {}, dateStr(e.ts) + (e.note ? ' · ' + e.note : ''))), h('div', { class: 'pnum' }, h('b', {}, money(e.amount)), h('small', {}, e.mode)),
      C.can('settings') ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmBox('Delete this expense?')) { await db.del('expenses', e.id); box.parentNode.parentNode.refresh(); } } }, 'Delete')) : null)) : h('div', { class: 'empty' }, 'No expenses this month.'));
  return box;
}

async function outboxPanel() {
  const list = await C.outboxList(); const box = h('div', {}); const bridge = !!(window.AndroidBridge && AndroidBridge.sendSms);
  const counts = list.reduce((a, m) => { a[m.status] = (a[m.status] || 0) + 1; return a; }, {});
  add(box, h('div', { class: 'statline' }, h('span', {}, bridge ? 'Sending from this phone\'s SIM' : 'Android app not connected: send each text by hand'), h('span', {}, Object.entries(counts).map(([k, v]) => v + ' ' + k).join(' · ')),
    bridge ? h('button', { class: 'btn sm', onclick: async () => { const n = await C.flushOutbox(); toast(n + ' handed to the SIM'); box.parentNode.parentNode.refresh(); } }, 'Send queued now') : null),
    list.length ? list.slice(0, 80).map((m) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, showPhone(m.phone) + ' · ' + m.type), h('small', {}, m.text.slice(0, 110))),
      h('div', { class: 'pnum' }, h('span', { class: 'tag ' + m.status }, m.status), h('small', {}, dateStr(m.ts) + ' ' + timeStr(m.ts))),
      h('div', { class: 'pact' },
        !bridge && m.status !== 'sent' ? h('a', { class: 'btn sm', href: 'sms:+' + m.phone + '?body=' + encodeURIComponent(m.text), onclick: () => C.markOutbox(m.id, 'sent') }, 'SMS') : null,
        !bridge && m.status !== 'sent' ? h('a', { class: 'btn sm ghost', href: 'https://wa.me/' + m.phone + '?text=' + encodeURIComponent(m.text), target: '_blank', rel: 'noopener', onclick: () => C.markOutbox(m.id, 'sent') }, 'WhatsApp') : null,
        m.status === 'failed' ? h('button', { class: 'btn sm ghost', onclick: async () => { await C.retryOutbox(m.id); box.parentNode.parentNode.refresh(); } }, 'Retry') : null))) : h('div', { class: 'empty' }, 'No texts yet. Receipts, reminders and offers appear here.'));
  return box;
}

async function settingsPanel() {
  const s = C.S.shop;
  const f = { name: inp({ value: s.name }), phone: inp({ value: s.phone, type: 'tel' }), footer: inp({ value: s.footer }), low: inp({ type: 'number', value: s.lowDefault }), op: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.ownerPin, placeholder: 'Owner PIN (blank = no login)' }), cp: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.cashierPin, placeholder: 'Cashier PIN' }) };
  const restore = () => { const i = h('input', { type: 'file', accept: '.json', onchange: async () => { try { if (!(await confirmBox('Replace ALL data on this device with the backup?', 'Restore'))) return; await db.importAll(JSON.parse(await i.files[0].text())); await C.boot(); toast('Restored'); location.reload(); } catch (e) { toast(e.message); } } }); i.click(); };
  const connected = !!(window.AndroidBridge);
  return h('div', {},
    h('div', { class: 'card' }, h('h4', {}, 'Shop'), h('div', { class: 'grid2' }, field('Shop name', f.name), field('Shop phone', f.phone)), field('Receipt footer', f.footer), field('Low stock warning (default)', f.low),
      h('h4', {}, 'Staff PINs'), h('div', { class: 'grid2' }, field('Owner PIN', f.op, 'Sees money, costs, settings'), field('Cashier PIN', f.cp, 'Can sell, scan, receive stock, take credit payments')),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { await C.saveShop({ name: f.name.value, phone: f.phone.value, footer: f.footer.value, lowDefault: num(f.low.value) || 5, ownerPin: f.op.value, cashierPin: f.cp.value }); toast('Saved'); } }, 'Save settings'))),
    h('div', { class: 'card' }, h('h4', {}, 'Backup'), h('p', {}, 'Download a backup file often. Cloud sync (paid add-on) does this for you.'),
      h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: async () => download('dukapos-backup-' + isoDate(Date.now()) + '.json', JSON.stringify(await db.exportAll())) }, 'Download backup'), h('button', { class: 'btn ghost', onclick: restore }, 'Restore from backup'))),
    h('div', { class: 'card' }, h('h4', {}, 'This device'), h('p', {}, connected ? 'Android app connected: texts go out from this phone and M-Pesa messages are read automatically.' : 'Running in the browser. Install the Android app for automatic SMS and M-Pesa reading.'),
      connected ? simBox() : null, h('small', {}, 'Device code ' + s.device + (connected && AndroidBridge.version ? ' · app ' + AndroidBridge.version() : ''))));
}
function simBox() {
  const B = window.AndroidBridge; let sims = []; try { sims = JSON.parse(B.sims()); } catch { /* none */ }
  const ok = B.smsAllowed();
  return h('div', {},
    ok ? h('p', { class: 'ok' }, 'SMS permission given') : h('div', {}, h('p', { class: 'bad' }, 'SMS permission is missing, so texts cannot be sent.'), h('button', { class: 'btn sm', onclick: () => B.askPermissions() }, 'Give permission')),
    sims.length > 1 ? field('Send texts from which SIM?', sel(sims.map((x) => [String(x.subId), 'SIM ' + x.slot + ' ' + x.name]), String((sims.find((x) => x.chosen) || sims[0]).subId), { onchange: (e) => { B.setSim(parseInt(e.target.value, 10)); toast('SIM saved'); } })) : null);
}
export { showReceipt };
