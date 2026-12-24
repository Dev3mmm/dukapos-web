import * as C from '../core.js';
import * as db from '../db.js';
import { h, add, money, num, toast, dateStr, timeStr, showPhone, download, isoDate, printReceipt } from '../util.js';
import { modal, field, inp, sel, subtabs, confirmBox, askPin, settingsLink, productSelect } from '../ui.js';
import { openLink } from '../util.js';
import { receiptHtml, showReceipt, doPrint, shareReceipt } from './sell.js';
import { t } from '../i18n.js';
import * as Sync from '../sync.js';
import * as esc from '../escpos.js';
import { checkUpdate, downloadUpdate } from '../update.js';
import { teamPanel, messagesPanel, hubCard, smsPhoneCard } from './team.js';
import { methodsCard } from './paymethods.js';
import { cropLogo } from '../crop.js';
import { PRESETS, applyTheme, safeColor, DEFAULT } from '../theme.js';
import { onlinePanel } from './online.js';
import { deliveriesPanel } from './deliveries.js';
window.__esc = esc;

export function render(start) {
  const panels = [
    ['sales', t('Sales'), salesPanel],
    ['expenses', t('Expenses'), expensesPanel],
    ['messages', t('Messages'), messagesPanel],
    ['deliveries', 'Deliveries', deliveriesPanel],
    ['outbox', t('SMS outbox'), outboxPanel],
  ];
  if (C.can('settings')) panels.splice(2, 0, ['team', t('Sellers'), teamPanel], ['online', t('Online shop'), onlinePanel]);
  if (C.can('settings')) panels.push(['log', 'Activity log', logPanel], ['settings', t('Settings'), settingsPanel]);
  const root = subtabs(panels, start); root.classList.add('morewrap'); return root;
}

async function salesPanel() {
  const box = h('div', {});
  const recent = await C.recentSales(60);
  let all = null;
  const q = inp({ class: 'search', type: 'search', placeholder: 'Find a receipt: number, item, M-Pesa code, phone or amount' });
  const list = h('div', { class: 'saleslist' });
  const payTxt = (s) => ['cash', 'mpesa', 'card', 'cheque', 'bank', 'credit'].filter((k) => s.pay[k]).join(' + ').replace('mpesa', 'M-Pesa').replace('bank', 'bank transfer');
  const row = (s) => h('div', { class: 'prow' + (s.voided ? ' out' : ''), onclick: () => showSale(s, box) },
    h('div', { class: 'pmain' }, h('b', {}, s.no + (s.voided ? ' (returned)' : '')), h('small', {}, dateStr(s.ts) + ' ' + timeStr(s.ts) + ' · ' + s.items.length + ' item(s) · ' + s.cashier)),
    h('div', { class: 'pnum' }, h('b', {}, money(s.total)), h('small', {}, payTxt(s))));
  const hay = (s) => [s.no, s.mpesaRef, s.customerPhone, s.cashier, String(Math.round(s.total)), dateStr(s.ts), ...s.items.map((i) => i.name)].filter(Boolean).join(' ').toLowerCase();
  let seq = 0;
  const draw = async () => {
    const my = ++seq; const term = q.value.trim().toLowerCase();
    if (!term) { list.replaceChildren(...(recent.length ? recent.map(row) : [h('div', { class: 'empty' }, 'No sales yet.')])); head.textContent = 'Last ' + recent.length + ' sales'; return; }
    if (!all) all = (await db.all('sales')).sort((a, b) => b.ts - a.ts);
    if (my !== seq) return;
    const words = term.split(/\s+/); const hits = all.filter((s) => { const x = hay(s); return words.every((w) => x.includes(w)); });
    head.textContent = hits.length + (hits.length === 1 ? ' receipt found' : ' receipts found') + (hits.length > 100 ? ', showing 100' : '');
    list.replaceChildren(...(hits.length ? hits.slice(0, 100).map(row) : [h('div', { class: 'empty' }, 'No receipt matches "' + q.value.trim() + '". Try the receipt number, an item name or the amount.')]));
  };
  q.addEventListener('input', draw);
  const head = h('b', {}, '');
  add(box, h('div', { class: 'toolbar' }, q), h('div', { class: 'toolbar' }, head, h('button', { class: 'btn sm ghost', onclick: exportSales }, 'Export all sales (CSV)')), list);
  draw();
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
const KIND = { cash: 'cash', mpesa: 'M-Pesa', card: 'card', cheque: 'cheque', bank: 'bank transfer', credit: 'what they owe' };
// A line sold as a custom item ("Other"): tie it to a real product, or add the product if the shop does not have it yet.
function linkItemModal(s, k, done) {
  const it = s.items[k]; const ps = productSelect(C.S.products, (p) => p.name + ' (' + p.stock + ' in stock)', (w) => C.findProducts(w, 100)); const pid = ps.select; pid.insertBefore(h('option', { value: '' }, 'Not in my shop yet (add it below)'), pid.firstChild); pid.value = '';
  const nm = inp({ value: it.name }); const cost = inp({ type: 'number', inputmode: 'decimal', placeholder: 'What it cost you (each)' }); const now = inp({ type: 'number', inputmode: 'decimal', value: 0 });
  const take = inp({ type: 'checkbox', checked: true }); const newBox = h('div', {}, field('Name for the new product', nm), field('Cost price (each)', cost), field('How many are on the shelf now', now));
  const oldBox = h('label', { class: 'chk' }, take, h('span', {}, 'Take ' + it.qty + ' out of its stock (this sale was never taken out)'));
  const sw = () => { newBox.hidden = !!pid.value; oldBox.hidden = !pid.value; }; pid.addEventListener('change', sw); sw();
  const close = modal('Link ' + it.name + ' to a product', h('div', {}, h('p', {}, 'The money stays ' + money(it.price) + ' x' + it.qty + '. Pick the product it really was.'), field('Product in my shop', ps.box), newBox, oldBox,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try {
      await C.linkSaleItem(s.id, k, { pid: pid.value, newName: nm.value, cost: cost.value, stockNow: now.value, takeStock: take.checked, by: C.S.role }); close(); toast(pid.value ? 'Linked, stock updated' : 'Product added and linked'); done();
    } catch (e) { toast(e.message); } } }, 'Save'))));
}
export function editSaleModal(s, after) {
  const ins = s.items.map((it, k) => inp({ type: 'number', inputmode: 'decimal', value: it.price, disabled: C.returnedQty(s, k) > 0 }));
  const how = sel([['cash', 'Cash']], 'cash'); const info = h('div', { class: 'payinfo' });
  const warns = s.items.map(() => h('small', { class: 'bad' }));
  const remember = inp({ type: 'checkbox', checked: !!s.customerId });
  const delta = () => { const sub = s.items.reduce((a, it, k) => a + it.qty * num(ins[k].value), 0); return Math.round((sub - Math.min(s.discount || 0, sub) - s.total) * 100) / 100; };
  const refresh = () => {
    s.items.forEach((it, k) => { const v = num(ins[k].value); warns[k].textContent = it.cost > 0 && v < it.cost - 0.005 ? (C.can('stock') ? 'Loss of ' + money(it.cost - v) + ' each (cost ' + money(it.cost) + ')' : 'Below cost') : ''; });
    const d = delta(); const keep = how.value;
    const opts = d < 0 ? ['cash', 'mpesa', 'card', 'cheque', 'bank', 'credit'].filter((k) => (s.pay[k] || 0) >= -d - 0.01).map((k) => [k, k === 'credit' ? 'Take it off what they owe' : 'Take it off the ' + KIND[k] + ' they paid'])
      : ['cash', 'mpesa'].map((k) => [k, 'They paid the extra in ' + KIND[k]]).concat(s.customerId ? [['credit', 'Add it to what they owe']] : []);
    if (s.pay.credit > 0) opts.sort((a, b) => (b[0] === 'credit') - (a[0] === 'credit'));
    how.replaceChildren(...opts.map(([v, l]) => h('option', { value: v }, l))); how.value = opts.some(([v]) => v === keep) && keep !== 'cash' ? keep : opts.length ? opts[0][0] : 'cash';
    info.replaceChildren(Math.abs(d) < 0.5 ? h('span', {}, 'Change a price above.') : h('b', { class: d < 0 ? 'ok' : 'bad' }, 'New total ' + money(s.total + d) + ' (' + (d < 0 ? 'customer pays ' + money(-d) + ' less' : 'customer pays ' + money(d) + ' more') + ')'));
    how.parentNode && (how.parentNode.hidden = Math.abs(d) < 0.5);
  };
  ins.forEach((i) => i.addEventListener('input', refresh));
  const close = modal('Fix prices on ' + s.no, h('div', {}, h('p', {}, 'Type the price that was agreed. Stock does not change.'),
    ...s.items.map((it, k) => h('div', {}, field(it.name + ' x' + it.qty + (C.returnedQty(s, k) > 0 ? ' (part returned, locked)' : '') + ' \u00B7 was ' + money(it.price), ins[k]), warns[k],
      !it.pid && C.can('stock') && C.returnedQty(s, k) === 0 ? h('button', { class: 'btn sm ghost', type: 'button', onclick: () => linkItemModal(s, k, () => { close(); after(); }) }, 'Link to a product') : null)),
    info, field('What happens to the difference?', how),
    s.customerId ? h('label', { class: 'chk' }, remember, h('span', {}, 'Remember these prices for this customer')) : null,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      if (!C.can('price')) { const pin = await askPin('Owner PIN to change a sale price'); if (pin !== C.S.shop.ownerPin) return toast('Wrong PIN'); }
      try {
        const prices = ins.map((i) => num(i.value)); await C.editSalePrices(s.id, prices, how.value, C.S.role);
        if (s.customerId && remember.checked) for (let k = 0; k < s.items.length; k++) { const it = s.items[k]; if (it.pid && !it.mult && prices[k] > 0 && prices[k] !== it.price) await C.setSpecialPrice(s.customerId, it.pid, prices[k]); }
        close(); toast('Prices fixed'); after();
      } catch (e) { toast(e.message); }
    } }, 'Save prices'))));
  refresh();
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
      h('button', { class: 'btn ghost', onclick: () => shareReceipt(s, bal) }, 'Share PDF'),
      !s.voided ? h('button', { class: 'btn ghost', onclick: () => editSaleModal(s, () => { close(); box.parentNode.parentNode.refresh(); }) }, 'Fix prices') : null,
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

// Shop logo: shows on the top bar, the printed and shared receipt, and the online shop page.
// App colour: top bar, buttons and highlights. Saved with the shop settings, so every till and phone gets the same colour.
function themeBox() {
  const box = h('div', { class: 'field' });
  const set = async (c) => { await C.saveShop({ theme: c }); draw(); };
  const draw = () => {
    const cur = safeColor(C.S.shop.theme || DEFAULT);
    const custom = h('input', { type: 'color', value: cur, style: 'width:3rem;min-height:2.2rem;padding:0', onchange: () => set(custom.value) });
    box.replaceChildren(h('span', {}, 'App colour'), h('div', { class: 'row wrap' }, PRESETS.map(([name, c]) => h('button', { type: 'button', title: name, 'aria-label': name, onclick: () => set(c), style: 'width:2.2rem;height:2.2rem;border-radius:50%;border:3px solid ' + (cur.toLowerCase() === safeColor(c).toLowerCase() ? '#000' : '#fff') + ';box-shadow:0 0 0 1px #bbb;background:' + c }, '')), custom, C.S.shop.theme ? h('button', { class: 'btn sm ghost', type: 'button', onclick: () => set('') }, 'Reset') : null),
      h('small', {}, 'Changes the top bar, buttons and highlights on every phone. Very light colours are darkened so the words stay readable.'));
  };
  draw(); return box;
}

function logoBox() {
  const box = h('div', { class: 'field' });
  const draw = () => {
    const lg = C.S.shop.logo;
    const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { try { const d = await cropLogo(pick.files[0]); pick.value = ''; if (!d) return; await C.saveShop({ logo: d }); toast('Logo saved. It now shows on receipts.'); draw(); } catch (e) { toast(e.message); } } });
    box.replaceChildren(h('span', {}, 'Shop logo (shown on receipts and your online shop)'), h('div', { class: 'row wrap' }, lg ? h('img', { src: lg, alt: '', style: 'max-height:56px;max-width:140px;border:1px solid #ddd;border-radius:.4rem;background:#fff' }) : h('small', {}, 'No logo yet'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => pick.click() }, lg ? 'Change logo' : 'Add logo'), lg ? h('button', { class: 'btn sm ghost', type: 'button', onclick: async () => { const d = await cropLogo(lg); if (d) { await C.saveShop({ logo: d }); draw(); } } }, 'Crop') : null, lg ? h('button', { class: 'btn sm ghost danger', type: 'button', onclick: async () => { await C.saveShop({ logo: '' }); draw(); } }, 'Remove') : null, pick));
  };
  draw(); return box;
}

async function logPanel() {
  const q = inp({ class: 'search', placeholder: 'Search the log (name, person, price...)' }); const list = h('div', {});
  const all = (await db.all('audit')).sort((a, b) => b.ts - a.ts).slice(0, 400);
  const draw = () => { const w = q.value.trim().toLowerCase(); const rows = all.filter((e) => !w || (e.text + ' ' + e.by + ' ' + e.kind).toLowerCase().includes(w)).slice(0, 150);
    list.replaceChildren(...(rows.length ? rows.map((e) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, e.text), h('small', {}, (e.by || '?') + ' · ' + dateStr(e.ts) + ' ' + timeStr(e.ts))), h('div', { class: 'pnum' }, h('small', {}, e.kind)))) : [h('div', { class: 'empty' }, 'Nothing logged yet. Price changes, deletes, write-offs and quotes appear here.')])); };
  q.addEventListener('input', draw); draw(); return h('div', {}, q, list);
}

async function settingsPanel() {
  const s = C.S.shop;
  const prevLang = s.lang || 'en';
  const f = { name: inp({ value: s.name }), phone: inp({ value: s.phone, type: 'tel' }), footer: inp({ value: s.footer }), low: inp({ type: 'number', value: s.lowDefault }), op: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.ownerPin, placeholder: 'Owner PIN (blank = no login)' }), cp: inp({ type: 'password', inputmode: 'numeric', maxlength: 8, value: s.cashierPin, placeholder: 'Cashier PIN' }),
    share: inp({ type: 'checkbox', checked: s.shareNames !== false }),
    gap: inp({ type: 'number', min: 1, value: s.credGap || 2 }), hour: inp({ type: 'number', min: 0, max: 23, value: C.credHour() }), pay: inp({ value: s.payInfo || '', placeholder: 'e.g. Till 5551234' }),
    kra: inp({ value: s.kraPin, placeholder: 'e.g. P051234567Z' }), vat: inp({ type: 'checkbox', checked: !!s.vatOn }), lang: sel([['en', 'English'], ['sw', 'Kiswahili']], s.lang || 'en') };
  const restore = () => { const i = h('input', { type: 'file', accept: '.json', onchange: async () => { try { if (!(await confirmBox('Replace ALL data on this device with the backup?', 'Restore'))) return; await db.importAll(JSON.parse(await i.files[0].text())); await C.boot(); toast('Restored'); location.reload(); } catch (e) { toast(e.message); } } }); i.click(); };
  const connected = !!(window.AndroidBridge);
  const lb = await db.getSetting('lastBackup', 0); const backupAgo = lb ? 'Last backup: ' + dateStr(lb) + ' ' + timeStr(lb) + '.' : 'No backup made on this phone yet.';
  return h('div', {},
    h('div', { class: 'card' }, h('h4', {}, t('Shop')), h('div', { class: 'grid2' }, field('Shop name', f.name), field('Shop phone', f.phone)), logoBox(), themeBox(), field('Receipt footer', f.footer), field('Low stock warning (default)', f.low), field(t('Language'), f.lang),
      h('h4', {}, 'Product catalogue'), h('label', { class: 'chk' }, f.share, h('span', {}, 'Share my product names and barcodes with other DukaPOS shops, and use theirs. Never prices, stock or customers.')),
      h('h4', {}, 'Credit reminders'), h('div', { class: 'grid2' }, field('Text customers who owe every (days)', f.gap), field('Send the texts at (hour, 0 to 23)', f.hour, 'The evening before, the app tells you who will be texted.')), methodsCard({ compact: true }), field('Other words for how to pay (used only when no payment method is set above)', f.pay),
      h('h4', {}, 'Tax (KRA)'), h('label', { class: 'chk' }, f.vat, h('span', {}, 'My prices include VAT: show VAT and my KRA PIN on receipts')), field('KRA PIN', f.kra, 'Receipts show VAT by tax class. Sending receipts live to KRA (eTIMS) needs your KRA device approval and is a separate step.'),
      h('h4', {}, 'Staff PINs'), h('div', { class: 'grid2' }, field('Owner PIN', f.op, 'Sees money, costs, settings'), field('Cashier PIN', f.cp, 'Can sell, scan, receive stock, take credit payments')),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { await C.saveShop({ name: f.name.value, phone: f.phone.value, footer: f.footer.value, lowDefault: num(f.low.value) || 5, ownerPin: f.op.value, cashierPin: f.cp.value, kraPin: f.kra.value.trim().toUpperCase(), credGap: Math.max(1, Number(f.gap.value) || 2), credHour: Math.min(23, Math.max(0, Math.round(Number(f.hour.value)) || 0)), shareNames: f.share.checked, payInfo: f.pay.value.trim(), vatOn: f.vat.checked, lang: f.lang.value }); toast('Saved'); if (f.lang.value !== prevLang) location.reload(); } }, t('Save settings')))),
    methodsCard(),
    cloudCard(),
    hubCard(),
    smsPhoneCard(),
    stkCard(),
    h('div', { class: 'card' }, h('h4', {}, t('Backup')), h('p', {}, 'Download a backup file often. Cloud sync (paid add-on) does this for you. This phone also saves a small backup (no photos) in Downloads once a day by itself. ', h('b', {}, backupAgo)),
      h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: async () => { await C.backupNow(true, true); toast('Backup saved'); } }, t('Download backup')), h('button', { class: 'btn ghost', onclick: restore }, t('Restore from backup')))),
    h('div', { class: 'card' }, h('h4', {}, 'This device'), h('p', {}, connected ? 'Android app connected: texts go out from this phone and M-Pesa messages are read automatically.' : 'Running in the browser. Install the Android app for automatic SMS and M-Pesa reading.'),
      connected ? simBox() : null, h('small', {}, 'Device code ' + s.device + (connected && AndroidBridge.version ? ' · app ' + AndroidBridge.version() : '')),
      connected ? h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: async (e) => { e.target.disabled = true; const u = await checkUpdate(); e.target.disabled = false; if (!u) return toast('Could not check. Are you online?', 3500); if (!u.newer) return toast('You have the latest version (' + u.current + ')', 3500); if (await confirmBox('Version ' + u.latest + ' is ready' + (u.notes ? ': ' + u.notes : '') + '. Download it now? Open the file when it finishes to install. Your shop data stays.')) downloadUpdate(u.url); } }, 'Check for updates')) : null));
}
function cloudCard() {
  const st = Sync.status(); const card = h('div', { class: 'card', id: 'cloud-card' }, h('h4', {}, 'Licence and cloud sync (paid)'));
  const redraw = () => { const n = cloudCard(); card.replaceWith(n); };
  const urlIn = inp({ value: Sync.url(), placeholder: 'https://… (cloud address)' });
  if (!st.linked) {
    const code = inp({ placeholder: 'Activation code DUKA-XXXX-XXXX' }); const key = inp({ placeholder: 'Shop key from your other device' });
    card.append(h('p', {}, h('button', { class: 'link', type: 'button', onclick: () => openLink(Sync.url().replace(/\/$/, '') + '/') }, 'Open me to see the plans, what you pay for, and how to subscribe')), h('p', {}, 'Keeps a safe copy of the shop in the cloud and lets the owner watch sales from their own phone. The till keeps working offline even if you never connect.'),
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
      h('button', { class: 'btn ghost', onclick: () => { const k = Sync.shopKey(); const c = modal('Shop key', h('div', {}, h('p', {}, 'Type this on the owner\'s phone or another till (Settings, Cloud sync, Link this device). Keep it private.'), h('textarea', { rows: 2, readonly: true }, k), h('p', {}, 'Or send the owner a link that opens the whole shop on a computer by itself:'), h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => { const l = Sync.appUrl() + '#cloud=' + k; window.open('https://wa.me/?text=' + encodeURIComponent('Open the shop on your computer: ' + l), '_blank'); } }, 'Send web link on WhatsApp'), h('button', { class: 'btn', onclick: () => c() }, 'Close')))); } }, 'Show shop key'),
      h('button', { class: 'btn ghost danger', onclick: async () => { if (await confirmBox('Stop syncing on this device? Your shop data stays here.', 'Disconnect')) { await Sync.unlink(); location.reload(); } } }, 'Disconnect')),
    h('div', { class: 'hubbox' }, h('b', {}, 'Open the shop from anywhere'), h('div', {}, 'On the owner\'s phone or any computer, open: ', h('a', { href: Sync.appUrl(), target: '_blank', rel: 'noopener' }, Sync.appUrl())), h('small', {}, 'Choose Link this device and type the shop key. With an own web address this opens on that address.')),
    field('Extend plan', renewIn), h('button', { class: 'btn sm', onclick: async () => { try { await Sync.renew(renewIn.value); toast('Plan extended'); redraw(); } catch (e) { toast(e.message, 4000); } } }, 'Add code'));
  return card;
}
function stkCard() {
  const card = h('div', { class: 'card', id: 'stk-card' }, h('h4', {}, 'M-Pesa STK push'));
  if (!Sync.status().linked) { card.append(h('p', {}, 'Turn on cloud sync above first ', settingsLink('(click here)', 'cloud-card'), '. STK push needs the internet and the cloud plan: the customer gets a PIN prompt on their own phone and the M-Pesa code fills in by itself.')); return card; }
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
// Steps for when the phone does not show the permission box (denied before, or Android blocks it for apps installed from a downloaded file).
function smsHelp() {
  const B = window.AndroidBridge;
  modal('Turn on SMS in the phone settings', h('div', {}, h('p', {}, 'The phone is not showing the permission box. Do this once:'),
    h('ol', {}, h('li', {}, 'Tap the button below. The app page in the phone settings opens.'), h('li', {}, 'If you see three dots at the top right, tap them and choose "Allow restricted settings". Some phones ask for your PIN.'), h('li', {}, 'Tap Permissions, then SMS, then choose Allow.'), h('li', {}, 'Come back here and open Settings again. It should say given.')),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { try { B.openAppSettings(); } catch { toast('Open Settings > Apps > this app > Permissions > SMS', 5000); } } }, 'Open app settings'))));
}
function simBox() {
  const B = window.AndroidBridge; let sims = []; try { sims = JSON.parse(B.sims()); } catch { /* none */ }
  const ok = B.smsAllowed(); const canRead = B.smsReadAllowed ? B.smsReadAllowed() : ok;
  // The phone shows the permission box only once or twice. If it stays missing after the tap, send the owner to the app's settings page.
  const ask = (what) => { B.askPermissions(); setTimeout(() => { const now = what === 'read' ? (B.smsReadAllowed ? B.smsReadAllowed() : B.smsAllowed()) : B.smsAllowed(); if (now) { toast('Permission given. Open this page again to see it.', 4000); return; } smsHelp(); }, 2500); };
  return h('div', {},
    ok ? h('p', { class: 'ok' }, 'Permission to send texts: given') : h('div', {}, h('p', { class: 'bad' }, 'SMS permission is missing, so texts cannot be sent.'), h('button', { class: 'btn sm', onclick: () => ask('send') }, 'Give permission')),
    canRead ? h('p', { class: 'ok' }, 'Permission to read M-Pesa messages: given') : h('div', {}, h('p', { class: 'bad' }, 'The app cannot read M-Pesa messages yet, so payments will not be matched by themselves.'), h('button', { class: 'btn sm', onclick: () => ask('read') }, 'Allow reading M-Pesa messages'), h('button', { class: 'btn sm ghost', onclick: () => smsHelp() }, 'It does nothing? Open settings')),
    B.batteryExempt ? (B.batteryExempt() ? h('p', { class: 'ok' }, 'Running in the background with the screen off: allowed') : h('div', {}, h('p', { class: 'bad' }, 'Android may stop the app when the phone sleeps. Then texts, the shop hub and M-Pesa matching stop.'), h('button', { class: 'btn sm', onclick: () => { B.askBatteryExempt(); } }, 'Let the app run in the background'))) : null,
    B.notifAllowed && !B.notifAllowed() ? h('div', {}, h('p', { class: 'bad' }, 'Notifications are off, so you do not see the hub is running or the alerts.'), h('button', { class: 'btn sm', onclick: () => { B.askNotif(); setTimeout(() => { if (!B.notifAllowed()) B.openAppSettings(); }, 2500); } }, 'Allow notifications')) : null,
    printerBox(),
    sims.length > 1 ? field('Send texts from which SIM?', sel(sims.map((x) => [String(x.subId), 'SIM ' + x.slot + ' ' + x.name]), String((sims.find((x) => x.chosen) || sims[0]).subId), { onchange: (e) => { B.setSim(parseInt(e.target.value, 10)); toast('SIM saved'); } })) : null);
}
export { showReceipt };
