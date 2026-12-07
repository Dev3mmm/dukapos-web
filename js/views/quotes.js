// Quotations and invoices (garages ask for a quote first), warranty look-up. A quote is saved, shared on WhatsApp or printed/saved as PDF, and turned into a sale in one tap.
import * as C from '../core.js';
import * as db from '../db.js';
import { h, money, num, toast, dateStr, timeStr, showPhone, normPhone, printDocument } from '../util.js';
import { modal, field, inp, sel, confirmBox, contactBtn, productSelect } from '../ui.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The document itself (also what is printed or saved as PDF).
export function quoteHtml(q) {
  const sh = C.S.shop; const rows = q.items.map((i) => '<tr><td>' + esc(i.name) + (i.serial ? '<br><small>Serial ' + esc(i.serial) + '</small>' : '') + '</td><td class="r">' + esc(i.qty) + '</td><td class="r">' + money(i.price) + '</td><td class="r">' + money(i.qty * i.price) + '</td></tr>').join('');
  const sub = q.items.reduce((a, i) => a + i.qty * i.price, 0);
  return '<div class="qdoc"><style>.qdoc{font:14px system-ui,Arial,sans-serif;color:#111;max-width:720px;margin:auto}.qdoc h2{margin:.2em 0}.qdoc table{width:100%;border-collapse:collapse;margin:.8em 0}.qdoc th,.qdoc td{border-bottom:1px solid #ddd;padding:.4em .3em;text-align:left}.qdoc .r{text-align:right}.qdoc .top{display:flex;justify-content:space-between;gap:1em;align-items:flex-start}.qdoc img{max-height:70px;max-width:160px}.qdoc .tot td{font-weight:700;border-top:2px solid #111}.qdoc small{color:#555}</style>' +
    '<div class="top"><div>' + (sh.logo ? '<img src="' + sh.logo + '" alt=""><br>' : '') + '<h2>' + esc(sh.name) + '</h2>' + (sh.phone ? 'Tel ' + esc(sh.phone) + '<br>' : '') + (sh.vatOn && sh.kraPin ? 'PIN ' + esc(sh.kraPin) : '') + '</div>' +
    '<div style="text-align:right"><h2>' + esc((q.kind || 'Quotation').toUpperCase()) + '</h2>No. ' + esc(q.no) + '<br>' + dateStr(q.ts) + (q.kind !== 'Invoice' && q.validUntil ? '<br>Valid until ' + dateStr(q.validUntil) : '') + '</div></div>' +
    '<p><b>To:</b> ' + esc(q.name || 'Customer') + (q.phone ? ' · ' + esc(showPhone(q.phone)) : '') + '</p>' +
    '<table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th></tr></thead><tbody>' + rows +
    (q.discount ? '<tr><td colspan="3" class="r">Discount</td><td class="r">-' + money(q.discount) + '</td></tr>' : '') +
    '<tr class="tot"><td colspan="3" class="r">TOTAL</td><td class="r">' + money(Math.max(0, sub - (q.discount || 0))) + '</td></tr></tbody></table>' +
    (q.note ? '<p>' + esc(q.note) + '</p>' : '') + (C.payInfoText() ? '<p><b>How to pay:</b> ' + esc(C.payInfoText()) + '</p>' : '') + '<p><small>' + esc(sh.footer || '') + '</small></p></div>';
}

const quoteText = (q) => (q.kind || 'Quotation') + ' ' + q.no + ' from ' + C.S.shop.name + '\n' + q.items.map((i) => i.qty + ' x ' + i.name + ' @ ' + money(i.price) + ' = ' + money(i.qty * i.price)).join('\n') + (q.discount ? '\nDiscount -' + money(q.discount) : '') + '\nTOTAL ' + money(q.total) + (q.kind !== 'Invoice' && q.validUntil ? '\nValid until ' + dateStr(q.validUntil) : '') + (C.payInfoText() ? '\nPay: ' + C.payInfoText() : '') + '\nThank you.';

function show(q, after) {
  const body = h('div', {}); body.innerHTML = quoteHtml(q);
  const wa = (q.phone ? 'https://wa.me/' + q.phone : 'https://wa.me/') + '?text=' + encodeURIComponent(quoteText(q));
  const close = modal((q.kind || 'Quotation') + ' ' + q.no, h('div', {}, body,
    h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: () => printDocument(quoteHtml(q)) }, 'Print / save as PDF'), h('a', { class: 'btn ghost', href: wa, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      h('button', { class: 'btn ghost', onclick: () => { close(); after && after(); } }, 'Close'))), { wide: true, onClose: () => after && after() });
}

// Change a saved quote: customer, note, and every line (quantity, price, remove, add an item from the shop).
function editQuote(q, done) {
  let items = q.items.map((i) => ({ ...i }));
  const name = inp({ value: q.name || '' }); const phone = inp({ type: 'tel', value: q.phone ? showPhone(q.phone) : '' }); const note = inp({ value: q.note || '' }); const disc = inp({ type: 'number', inputmode: 'decimal', value: q.discount || 0 });
  const rows = h('div', {}); const tot = h('b', {});
  const ps = productSelect(C.S.products, (p) => p.name + ' (' + money(p.price) + ')', (w) => C.findProducts(w, 100)); const qty = inp({ type: 'number', value: 1, min: 1 });
  const draw = () => {
    rows.replaceChildren(...items.map((i, k) => h('div', { class: 'retrow' }, h('span', {}, i.name),
      inp({ type: 'number', inputmode: 'decimal', value: i.qty, 'aria-label': 'Quantity', oninput: (e) => { i.qty = e.target.value; sum(); } }),
      inp({ type: 'number', inputmode: 'decimal', value: i.price, 'aria-label': 'Price', oninput: (e) => { i.price = e.target.value; sum(); } }),
      h('button', { class: 'btn sm ghost danger', onclick: () => { items.splice(k, 1); draw(); } }, 'Remove'))));
    sum();
  };
  const sum = () => { tot.textContent = 'Total ' + money(Math.max(0, items.reduce((a, i) => a + num(i.qty) * num(i.price), 0) - num(disc.value))); };
  disc.addEventListener('input', sum);
  const addItem = () => { const p = C.S.byId.get(ps.select.value); if (!p) return toast('Pick an item'); const ex = items.find((i) => i.pid === p.id); if (ex) ex.qty = num(ex.qty) + (num(qty.value) || 1); else items.push({ pid: p.id, name: p.name, qty: num(qty.value) || 1, price: p.price, cost: p.cost || 0, unit: p.unit, vat: p.vat || 'B' }); draw(); };
  draw();
  const close = modal('Edit ' + q.no, h('div', {}, field('For', name), field('Phone', phone), field('Note', note), h('b', {}, 'Items (quantity, price)'), rows,
    h('b', {}, 'Add an item'), ps.box, h('div', { class: 'inrow' }, qty, h('button', { class: 'btn sm', onclick: addItem }, '+ Add')), field('Discount (KSh)', disc), tot,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { const nq = await C.updateQuote(q.id, { name: name.value, phone: phone.value, note: note.value, items, discount: disc.value }); close(); toast('Saved'); done && done(nq); } catch (e) { toast(e.message); } } }, 'Save'))), { wide: true });
}

// From the cart: ask who it is for, save it, show it.
export function saveQuoteDialog(cart, discount, level, done) {
  const name = inp({ placeholder: 'Customer or garage name' }); const phone = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx (to send it on WhatsApp)' });
  const kind = sel([['Quotation', 'Quotation (price offer)'], ['Invoice', 'Invoice (to be paid)']], 'Quotation'); const days = inp({ type: 'number', value: 7, min: 1 }); const note = inp({ placeholder: 'Note on the document (optional)' });
  const close = modal('Make a quotation or invoice', h('div', {}, field('Type', kind), field('For', name), field('Phone', phone), contactBtn(phone, name), field('Valid for (days)', days), field('Note', note),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      try {
        const ph = phone.value.trim() ? normPhone(phone.value) : ''; if (phone.value.trim() && !ph) throw new Error('Phone number looks wrong');
        const items = cart.map((l) => ({ pid: l.pid, name: l.name, qty: l.qty, price: l.price, cost: l.cost || 0, unit: l.unit, vat: l.vat || 'B', ...(l.mult ? { mult: l.mult } : {}), ...(l.serial ? { serial: l.serial } : {}), ...(l.warranty ? { warranty: l.warranty } : {}) }));
        const q = await C.saveQuote({ kind: kind.value, name: name.value.trim(), phone: ph, items, discount, level, validUntil: Date.now() + (num(days.value) || 7) * 864e5, note: note.value.trim() });
        close(); done && done(q); show(q);
      } catch (e) { toast(e.message); }
    } }, 'Save and show'))));
}

export async function quotesPanel() {
  const list = await C.quotesList(); const box = h('div', {});
  const refresh = () => box.parentNode.parentNode.refresh();
  const loadQ = async (q) => { const m = await import('./sell.js'); m.loadQuote(q); document.querySelector('.nav button[data-k="sell"]').click(); toast('Loaded into the till. Charge it when the customer pays.', 4000); };
  box.append(h('div', { class: 'statline' }, h('span', {}, list.filter((q) => q.status === 'open').length + ' open'), h('small', {}, 'Make a quote from the Sell tab: add the items, then tap "Quote / invoice".')),
    ...(list.length ? list.slice(0, 100).map((q) => { const late = q.status === 'open' && q.validUntil && q.validUntil < Date.now();
      return h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, (q.kind || 'Quotation') + ' ' + q.no + (q.name ? ' · ' + q.name : '')), h('small', {}, dateStr(q.ts) + ' · ' + q.items.length + ' item' + (q.items.length === 1 ? '' : 's') + ' · ' + (q.status === 'sold' ? 'sold ' + (q.saleNo || '') : late ? 'expired' : 'open'))),
        h('div', { class: 'pnum' }, h('b', {}, money(q.total))),
        h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => show(q) }, 'View'), q.status !== 'sold' && C.can('sell') ? h('button', { class: 'btn sm ghost', onclick: () => editQuote(q, refresh) }, 'Edit') : null, q.status !== 'sold' && C.can('sell') ? h('button', { class: 'btn sm', onclick: () => loadQ(q) }, 'Make the sale') : null,
          h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Delete ' + q.no + '?', 'Delete')) { await C.deleteQuote(q.id); refresh(); } } }, '✕'))); })
      : [h('div', { class: 'empty' }, 'No quotations yet.')]));
  return box;
}

// Warranty look-up: type a serial number, a receipt number or the customer's phone.
export async function warrantyCheck() {
  const q = inp({ placeholder: 'Serial number, receipt number or customer phone' }); const out = h('div', {});
  const run = async () => {
    const w = q.value.trim().toLowerCase(); if (w.length < 3) { out.replaceChildren(h('small', {}, 'Type at least 3 characters.')); return; }
    const ph = normPhone(q.value); const hits = [];
    for (const s of await db.all('sales')) { if (s.voided) continue; for (const i of s.items) { if ((i.serial && i.serial.toLowerCase().includes(w)) || s.no.toLowerCase() === w || (ph && s.customerPhone === ph && (i.warrantyUntil || i.serial))) hits.push({ s, i }); } }
    out.replaceChildren(...(hits.length ? hits.slice(0, 30).map(({ s, i }) => { const ok = i.warrantyUntil && i.warrantyUntil > Date.now();
      return h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, i.name), h('small', {}, [i.serial && 'Serial ' + i.serial, 'Receipt ' + s.no, 'sold ' + dateStr(s.ts), s.customerPhone && showPhone(s.customerPhone)].filter(Boolean).join(' · '))),
        h('div', { class: 'pnum' }, i.warrantyUntil ? h('b', { class: ok ? 'ok' : 'bad' }, ok ? 'In warranty' : 'Expired') : h('small', {}, 'No warranty'), i.warrantyUntil ? h('small', {}, 'to ' + dateStr(i.warrantyUntil)) : null)); })
      : [h('div', { class: 'empty' }, 'Nothing found.')]));
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  modal('Warranty check', h('div', {}, q, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: run }, 'Look up')), out));
}
