import * as C from '../core.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, download, isoDate, printReceipt } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox, askPin } from '../ui.js';
import { receiptHtml, showReceipt, doPrint } from './sell.js';
import { t } from '../i18n.js';
import * as Sync from '../sync.js';
import * as esc from '../escpos.js';
import { checkUpdate, downloadUpdate } from '../update.js';
import { teamPanel, messagesPanel, hubCard } from './team.js';
import { onlinePanel } from './online.js';
window.__esc = esc;

export function render(start) {
  const panels = [
    ['sales', t('Sales'), salesPanel],
    ['expenses', t('Expenses'), expensesPanel],
    ['messages', t('Messages'), messagesPanel],
    ['outbox', t('SMS outbox'), outboxPanel],
  ];
  if (C.can('settings')) panels.splice(2, 0, ['team', t('Sellers'), teamPanel], ['online', t('Online shop'), onlinePanel]);
  if (C.can('settings')) panels.push(['settings', t('Settings'), settingsPanel]);
  return subtabs(panels, start);
}

async function salesPanel() {
  const ss = await C.recentSales(60); const box = h('div', {});
  add(box, h('div', { class: 'toolbar' }, h('b', {}, 'Last ' + ss.length + ' sales'), h('button', { class: 'btn sm ghost', onclick: exportSales }, 'Export all sales (CSV)')), ss.length ? ss.map((s) => h('div', { class: 'prow' + (s.voided ? ' out' : ''), onclick: () => showSale(s, box) },
    h('div', { class: 'pmain' }, h('b', {}, s.no + (s.voided ? ' (returned)' : '')), h('small', {}, dateStr(s.ts) + ' ' + timeStr(s.ts) + ' · ' + s.items.length + ' item(s) · ' + s.cashier)),
    h('div', { class: 'pnum' }, h('b', {}, money(s.total)), h('small', {}, ['cash', 'mpesa', 'card', 'cheque', 'bank', 'credit'].filter((k) => s.pay[k]).join(' + ').replace('mpesa', 'M-Pesa').replace('bank', 'bank transfer'))))) : h('div', { class: 'empty' }, 'No sales yet.'));
  return box;
}
async function exportSales() {
  const all = (await db.all('sales')).sort((a, b) => a.ts - b.ts);
  const rows = [['date', 'time', 'receipt', 'item', 'qty', 'unit price', 'tax class', 'vat in line', 'line total', 'cash', 'mpesa', 'card', 'cheque', 'bank', 'credit', 'cheque no', 'mpesa code', 'customer phone', 'status']];
  for (const s of all) {
    const f = s.sub ? s.total / s.sub : 1;
    for (const i of s.items) {
      const k = i.vat || 'B'; const g = i.qty * i.price * f; const r = C.VAT_RATES[k] || 0;
      rows.push([dateStr(s.ts), timeStr(s.ts), s.no, i.name, i.qty, i.price, k, (g - g / (1 + r / 100)).toFixed(2), g.toFixed(2), s.pay.cash, s.pay.mpesa, s.pay.card, s.pay.cheque || 0, s.pay.bank || 0, s.pay.credit, (s.refs && s.refs.cheque) || '', s.mpesaRef || '', s.customerPhone || '', s.voided ? 'returned' : 'ok']);
    }
  }
  const cell = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  download('sales-' + isoDate(Date.now()) + '.csv', rows.map((r) => r.map(cell).join(',')).join('\n'), 'text/csv');
}
async function returnLine(s, idx, left, owes, after) {
  const it = s.items[idx];
  const q = inp({ type: 'number', inputmode: 'decimal', value: left, min: 0, max: left });
  const how = sel([['cash', 'Give the money back in cash'], ['mpesa', 'Give the money back by M-Pesa']].concat(owes ? [['credit', 'Take it off what the customer owes']] : []), 'cash');
  const close = modal('Return ' + it.name, h('div', {}, h('p', {}, 'Sold ' + it.qty + ' at ' + money(it.price) + '. The item goes back into stock.'), field('How many are coming back?', q), field('Money', how),
    h('div', { class: 'row end' }, h('button', { class: 'btn danger', onclick: async () => {
      if (!C.can('void')) { const pin = await askPin('Owner PIN to take an item back'); if (pin !== C.S.shop.ownerPin) return toast('Wrong PIN'); }
      try { const r = await C.returnItems(s.id, [{ i: idx, qty: q.value }], how.value, C.S.role); close(); toast('Returned. ' + money(r.amount) + ' ' + (r.mode === 'credit' ? 'taken off their balance' : 'to give back')); after(); } catch (e) { toast(e.message); }
    } }, 'Return item'))));
}
async function showSale(s, box) {
  const bal = s.customerId ? await C.customerBalance(s.customerId) : 0;
  const retBox = !s.voided ? h('div', { class: 'retlist' }, h('b', {}, 'Customer changed their mind?'), s.items.map((it, idx) => {
    const left = it.qty - C.returnedQty(s, idx);
    return h('div', { class: 'retrow' }, h('span', {}, it.name + ' x' + it.qty + (left < it.qty ? ' (' + (it.qty - left) + ' returned)' : '')),
      left > 0 ? h('button', { class: 'btn sm ghost', onclick: () => returnLine(s, idx, left, bal > 0.5, () => { close(); box.parentNode.parentNode.refresh(); }) }, 'Return') : h('small', {}, 'all returned'));
  })) : null;
  const close = modal('Sale ' + s.no, h('div', {}, h('div', { id: 'print-area' }, receiptHtml(s, bal)), retBox,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: () => doPrint(s, bal) }, 'Print again'),
      !s.voided ? h('button', { class: 'btn danger ghost', onclick: async () => {
        if (!C.can('void')) { const pin = await askPin('Owner PIN to return this sale'); if (pin !== C.S.shop.ownerPin) return toast('Wrong PIN'); }
        if (!(await confirmBox('Return this whole sale? Stock goes back and any credit is cancelled.', 'Return sale'))) return;
        await C.voidSale(s.id, C.S.role); close(); toast('Sale returned'); box.parentNode.parentNode.refresh();
      } }, 'Return / void') : null)));
}

async function expensesPanel() {
  const t0 = new Date(); const from = new Date(t0.getFullYear(), t0.getMonth(), 1).getTime();
  const es = (await db.range('expenses', 'ts', from, Date.now() + 1)).filter((e) => !e.deleted).sort((a, b) => b.ts - a.ts); const tot = es.reduce((a, e) => a + e.amount, 0); const box = h('div', {});
  const amt = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Amount' }); const cat = sel(['Rent', 'Salaries', 'Electricity', 'Transport', 'Stock bought (cash)', 'Airtime / data', 'Licences / tax', 'Other'].map((x) => [x, x]), 'Other'); const note = inp({ placeholder: 'Note (optional)' }); const mode = sel([['cash', t('Cash')], ['mpesa', 'M-Pesa'], ['bank', 'Bank']], 'cash');
  add(box, h('div', { class: 'card' }, h('div', { class: 'grid2' }, field('Amount', amt), field('Type', cat)), h('div', { class: 'grid2' }, field('Paid from', mode), field('Note', note)),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addExpense({ amount: amt.value, category: cat.value, note: note.value, mode: mode.value }); toast('Expense saved'); box.parentNode.parentNode.refresh(); } catch (e) { toast(e.message); } } }, t('Add expense')))),
    h('div', { class: 'statline' }, h('span', {}, 'This month'), h('b', {}, money(tot))),
    es.length ? es.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.category), h('small', {}, dateStr(e.ts) + (e.note ? ' · ' + e.note : ''))), h('div', { class: 'pnum' }, h('b', {}, money(e.amount)), h('small', {}, e.mode)),
      C.can('settings') ? h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmBox('Delete this expense?')) { e.deleted = true; await db.put('expenses', e); box.parentNode.parentNode.refresh(); } } }, t('Delete'))) : null)) : h('div', { class: 'empty' }, 'No expenses this month.'));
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
  const prevLang = s.lang || 'en';
  const f = { name: inp({ value: s.name }), phone: inp({ value: s.phone, type: 'tel' }), footer: inp({ value: s.footer }), low: inp({ type: 'number', value: s.lowDefault }), op: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.ownerPin, placeholder: 'Owner PIN (blank = no login)' }), cp: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.cashierPin, placeholder: 'Cashier PIN' }),
    share: inp({ type: 'checkbox', checked: s.shareNames !== false }),
    gap: inp({ type: 'number', min: 1, value: s.credGap || 2 }), pay: inp({ value: s.payInfo || '', placeholder: 'e.g. Till 5551234' }),
    till: inp({ value: s.tillNo || '', inputmode: 'numeric', placeholder: 'Till number (Buy Goods)' }), pbn: inp({ value: s.paybillNo || '', inputmode: 'numeric', placeholder: 'Paybill number' }), pba: inp({ value: s.paybillAcc || '', placeholder: 'Account name or number' }), bank: inp({ value: s.bankInfo || '', placeholder: 'e.g. Equity 0123456789 Mama Duka' }),
    pm: Object.fromEntries(C.PAY.filter(([k]) => k !== 'cash' && k !== 'mpesa').map(([k, l]) => [k, inp({ type: 'checkbox', checked: (s.payMethods || []).includes(k) })])),
    kra: inp({ value: s.kraPin, placeholder: 'e.g. P051234567Z' }), vat: inp({ type: 'checkbox', checked: !!s.vatOn }), lang: sel([['en', 'English'], ['sw', 'Kiswahili']], s.lang || 'en') };
  const restore = () => { const i = h('input', { type: 'file', accept: '.json', onchange: async () => { try { if (!(await confirmBox('Replace ALL data on this device with the backup?', 'Restore'))) return; await db.importAll(JSON.parse(await i.files[0].text())); await C.boot(); toast('Restored'); location.reload(); } catch (e) { toast(e.message); } } }); i.click(); };
  const connected = !!(window.AndroidBridge);
  return h('div', {},
    h('div', { class: 'card' }, h('h4', {}, t('Shop')), h('div', { class: 'grid2' }, field('Shop name', f.name), field('Shop phone', f.phone)), field('Receipt footer', f.footer), field('Low stock warning (default)', f.low), field(t('Language'), f.lang),
      h('h4', {}, 'Product catalogue'), h('label', { class: 'chk' }, f.share, h('span', {}, 'Share my product names and barcodes with other DukaPOS shops, and use theirs. Never prices, stock or customers.')),
      h('h4', {}, 'How customers can pay you'), h('p', {}, 'Cash and M-Pesa are always on. Tick what else you accept.'), h('div', { class: 'row wrap' }, Object.entries(f.pm).map(([k, i]) => h('label', { class: 'chk' }, i, h('span', {}, C.payName(k))))),
      h('div', { class: 'grid2' }, field('M-Pesa Till number', f.till), field('M-Pesa Paybill number', f.pbn)), h('div', { class: 'grid2' }, field('Paybill account', f.pba), field('Bank details (optional)', f.bank)), h('small', {}, 'These are shown on receipts and in the credit reminder texts, so customers know where to pay.'),
      h('h4', {}, 'Credit reminders'), h('div', { class: 'grid2' }, field('Text customers who owe every (days)', f.gap), field('How they pay you (shown in the text)', f.pay)),
      h('h4', {}, 'Tax (KRA)'), h('label', { class: 'chk' }, f.vat, h('span', {}, 'My prices include VAT: show VAT and my KRA PIN on receipts')), field('KRA PIN', f.kra, 'Receipts show VAT by tax class. Sending receipts live to KRA (eTIMS) needs your KRA device approval and is a separate step.'),
      h('h4', {}, 'Staff PINs'), h('div', { class: 'grid2' }, field('Owner PIN', f.op, 'Sees money, costs, settings'), field('Cashier PIN', f.cp, 'Can sell, scan, receive stock, take credit payments')),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { await C.saveShop({ name: f.name.value, phone: f.phone.value, footer: f.footer.value, lowDefault: num(f.low.value) || 5, ownerPin: f.op.value, cashierPin: f.cp.value, kraPin: f.kra.value.trim().toUpperCase(), credGap: Math.max(1, Number(f.gap.value) || 2), shareNames: f.share.checked, payMethods: ['cash', 'mpesa', ...Object.entries(f.pm).filter(([, i]) => i.checked).map(([k]) => k)], tillNo: f.till.value.trim(), paybillNo: f.pbn.value.trim(), paybillAcc: f.pba.value.trim(), bankInfo: f.bank.value.trim(), payInfo: f.pay.value.trim() || [f.till.value.trim() && 'Till ' + f.till.value.trim(), f.pbn.value.trim() && 'Paybill ' + f.pbn.value.trim() + (f.pba.value.trim() ? ' account ' + f.pba.value.trim() : '')].filter(Boolean).join(' or '), vatOn: f.vat.checked, lang: f.lang.value }); toast('Saved'); if (f.lang.value !== prevLang) location.reload(); } }, t('Save settings')))),
    cloudCard(),
    hubCard(),
    stkCard(),
    h('div', { class: 'card' }, h('h4', {}, t('Backup')), h('p', {}, 'Download a backup file often. Cloud sync (paid add-on) does this for you.'),
      h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: async () => download('dukapos-backup-' + isoDate(Date.now()) + '.json', JSON.stringify(await db.exportAll())) }, t('Download backup')), h('button', { class: 'btn ghost', onclick: restore }, t('Restore from backup')))),
    h('div', { class: 'card' }, h('h4', {}, 'This device'), h('p', {}, connected ? 'Android app connected: texts go out from this phone and M-Pesa messages are read automatically.' : 'Running in the browser. Install the Android app for automatic SMS and M-Pesa reading.'),
      connected ? simBox() : null, h('small', {}, 'Device code ' + s.device + (connected && AndroidBridge.version ? ' · app ' + AndroidBridge.version() : '')),
      connected ? h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: async (e) => { e.target.disabled = true; const u = await checkUpdate(); e.target.disabled = false; if (!u) return toast('Could not check. Are you online?', 3500); if (!u.newer) return toast('You have the latest version (' + u.current + ')', 3500); if (await confirmBox('Version ' + u.latest + ' is ready' + (u.notes ? ': ' + u.notes : '') + '. Download it now? Open the file when it finishes to install. Your shop data stays.')) downloadUpdate(u.url); } }, 'Check for updates')) : null));
}
function cloudCard() {
  const st = Sync.status(); const card = h('div', { class: 'card' }, h('h4', {}, 'Cloud sync (paid add-on)'));
  const redraw = () => { const n = cloudCard(); card.replaceWith(n); };
  const urlIn = inp({ value: Sync.url(), placeholder: 'https://… (cloud address)' });
  if (!st.linked) {
    const code = inp({ placeholder: 'Activation code DUKA-XXXX-XXXX' }); const key = inp({ placeholder: 'Shop key from your other device' });
    card.append(h('p', {}, 'Keeps a safe copy of the shop in the cloud and lets the owner watch sales from their own phone. The till keeps working offline even if you never connect.'),
      field('Cloud address', urlIn), field('Activation code', code),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { try { await Sync.activate(urlIn.value.trim(), code.value, C.S.shop.name); toast('Cloud sync is on'); redraw(); } catch (e) { toast(e.message, 4000); } } }, 'Activate'),),
      h('hr'), h('p', {}, 'Already have it on another device? Enter that shop key:'), field('Shop key', key),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: async () => { try { await Sync.link(urlIn.value.trim(), key.value); toast('Linked. Loading the shop...'); setTimeout(() => location.reload(), 600); } catch (e) { toast(e.message, 4000); } } }, 'Link this device')));
    return card;
  }
  const left = st.expires ? Math.ceil((st.expires - Date.now()) / 86400000) : 0;
  const renewIn = inp({ placeholder: 'New activation code' });
  card.append(h('p', { class: st.error ? 'bad' : 'ok' }, st.error || (st.last ? 'Last synced ' + timeStr(st.last) : 'Linked')),
    h('p', {}, left > 0 ? 'Plan active, ' + left + ' day(s) left.' : 'Plan expired. The till works offline; add a code to sync again.'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: async () => { await Sync.syncNow(true); redraw(); } }, 'Sync now'),
      h('button', { class: 'btn ghost', onclick: () => { const k = Sync.shopKey(); const c = modal('Shop key', h('div', {}, h('p', {}, 'Type this on the owner\'s phone or another till (Settings, Cloud sync, Link this device). Keep it private.'), h('textarea', { rows: 2, readonly: true }, k), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => c() }, 'Close')))); } }, 'Show shop key'),
      h('button', { class: 'btn ghost danger', onclick: async () => { if (await confirmBox('Stop syncing on this device? Your shop data stays here.', 'Disconnect')) { await Sync.unlink(); location.reload(); } } }, 'Disconnect')),
    field('Extend plan', renewIn), h('button', { class: 'btn sm', onclick: async () => { try { await Sync.renew(renewIn.value); toast('Plan extended'); redraw(); } catch (e) { toast(e.message, 4000); } } }, 'Add code'));
  return card;
}
function stkCard() {
  const card = h('div', { class: 'card' }, h('h4', {}, 'M-Pesa STK push'));
  if (!Sync.status().linked) { card.append(h('p', {}, 'Turn on cloud sync above first. STK push needs the internet and the cloud plan: the customer gets a PIN prompt on their own phone and the M-Pesa code fills in by itself.')); return card; }
  const box = h('div', {}); card.append(box);
  const f = { env: sel([['sandbox', 'Sandbox (testing, no real money)'], ['live', 'Live (real money)']], 'sandbox'), type: sel([['till', 'Till number (Buy Goods)'], ['paybill', 'Paybill']], 'till'),
    key: inp({ placeholder: 'Consumer key' }), secret: inp({ type: 'password', placeholder: 'Consumer secret' }), shortcode: inp({ inputmode: 'numeric', placeholder: 'Business shortcode (store or paybill number)' }),
    partyB: inp({ inputmode: 'numeric', placeholder: 'Till number customers pay (if different)' }), passkey: inp({ type: 'password', placeholder: 'Lipa na M-Pesa passkey' }), account: inp({ placeholder: 'Account reference, max 12 letters (optional)' }) };
  const draw = async () => {
    let info = {}; try { info = await Sync.stkInfo(); } catch (e) { box.replaceChildren(h('p', { class: 'bad' }, navigator.onLine ? e.message : 'Connect to the internet to change this.')); return; }
    box.replaceChildren(
      h('p', { class: info.configured ? 'ok' : '' }, info.configured ? 'Set up: ' + (info.env === 'live' ? 'LIVE' : 'sandbox') + ', ' + (info.type === 'paybill' ? 'paybill ' : 'till ') + (info.partyB || info.shortcode) + '. Re-enter all the details to change them.' : 'Not set up yet. Enter the details from your Safaricom Daraja app (developer.safaricom.co.ke). Going live needs Safaricom approval for your Till or Paybill.'),
      h('div', { class: 'grid2' }, field('Mode', f.env), field('Type', f.type)), h('div', { class: 'grid2' }, field('Consumer key', f.key), field('Consumer secret', f.secret)),
      h('div', { class: 'grid2' }, field('Shortcode', f.shortcode), field('Till (Buy Goods only)', f.partyB)), h('div', { class: 'grid2' }, field('Passkey', f.passkey), field('Account reference', f.account)),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async (e) => {
        e.target.disabled = true;
        try { await Sync.stkConfigure({ env: f.env.value, type: f.type.value, key: f.key.value, secret: f.secret.value, shortcode: f.shortcode.value, partyB: f.partyB.value, passkey: f.passkey.value, account: f.account.value }); ['key', 'secret', 'passkey'].forEach((k) => (f[k].value = '')); toast('Saved. Safaricom accepted the key and secret.', 4000); draw(); }
        catch (er) { toast(er.message, 5000); e.target.disabled = false; }
      } }, 'Save and test')));
  };
  draw(); return card;
}
function printerBox() {
  const B = window.AndroidBridge; if (!B || !B.btDevices) return null;
  let devs = []; try { devs = JSON.parse(B.btDevices()); } catch { /* none */ }
  const s = C.S.shop;
  const pr = sel([['', 'No receipt printer (use Print dialog)']].concat(devs.map((d) => [d.address, d.name])), s.printer || '', { onchange: async (e) => { await C.saveShop({ printer: e.target.value }); toast('Printer saved'); } });
  const paper = sel([['32', '58 mm paper'], ['48', '80 mm paper']], String(s.paper || 32), { onchange: async (e) => { await C.saveShop({ paper: Number(e.target.value) }); } });
  const auto = inp({ type: 'checkbox', checked: !!s.autoPrint, onchange: async (e) => { await C.saveShop({ autoPrint: e.target.checked }); } });
  return h('div', {}, h('b', {}, 'Bluetooth receipt printer'), h('p', {}, devs.length ? 'Pair the printer in the phone Bluetooth settings first, then pick it here.' : 'No paired Bluetooth devices found. Pair the printer in the phone Bluetooth settings, then open this page again.'),
    field('Printer', pr), field('Paper', paper), h('label', { class: 'chk' }, auto, h('span', {}, 'Print the receipt automatically after each sale')),
    s.printer ? h('button', { class: 'btn sm ghost', onclick: () => { const { receiptBytes, toBase64 } = window.__esc || {}; if (window.__esc) B.btPrint(s.printer, toBase64(receiptBytes({ shop: s.name, phone: s.phone, pin: '', no: 'TEST', when: 'Printer test', items: [{ name: 'Test item', qty: 1, price: '100', total: '100' }], discount: '', total: '100', pays: [[t('Cash'), '100']], vat: [], balance: '', footer: s.footer }, Number(s.paper) || 32))); } }, 'Print a test receipt') : null);
}
function simBox() {
  const B = window.AndroidBridge; let sims = []; try { sims = JSON.parse(B.sims()); } catch { /* none */ }
  const ok = B.smsAllowed();
  return h('div', {},
    ok ? h('p', { class: 'ok' }, 'SMS permission given') : h('div', {}, h('p', { class: 'bad' }, 'SMS permission is missing, so texts cannot be sent.'), h('button', { class: 'btn sm', onclick: () => B.askPermissions() }, 'Give permission')),
    printerBox(),
    sims.length > 1 ? field('Send texts from which SIM?', sel(sims.map((x) => [String(x.subId), 'SIM ' + x.slot + ' ' + x.name]), String((sims.find((x) => x.chosen) || sims[0]).subId), { onchange: (e) => { B.setSim(parseInt(e.target.value, 10)); toast('SIM saved'); } })) : null);
}
export { showReceipt };
