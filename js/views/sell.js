import { cameraPhoto } from '../photo.js';
import * as C from '../core.js';
import { h, money, num, normPhone, showPhone, canPickContact, pickPhoneContact, toast, dateStr, timeStr, isoDate, printReceipt, beep } from '../util.js';
import { modal, field, inp, sel, askPin, confirmBox, gotoSettings } from '../ui.js';
import { openScanner } from '../scan.js';
import { lookupBarcode } from '../lookup.js';
import { receiptBytes, toBase64, logoRaster } from '../escpos.js';
import { t } from '../i18n.js';
import * as Sync from '../sync.js';
import { saveQuoteDialog, warrantyCheck } from './quotes.js';
import { pickCustomer, attachSuggest } from './custpick.js';

let cart = [];
let discount = 0;
let pendingCustomer = null;
let level = 'retail'; // price list for this sale: retail or trade (garages and mechanics)
let fromQuote = null;
let custRec = null; // regular customer picked for this sale: their special prices apply
let orderRef = ''; // set while an online or website order is in the cart
export function loadQuote(q) {
  cart = q.items.map((i) => ({ ...i })); discount = q.discount || 0; level = q.level === 'trade' ? 'trade' : 'retail'; pendingCustomer = q.phone ? { phone: q.phone, name: q.name || '' } : null; fromQuote = q.id;
}
// An online order becomes a cart; the customer's phone and name are filled in at payment.
export function loadOrder(o) {
  cart = o.items.map((i) => { const p = C.S.byId.get(i.id); return { pid: p ? p.id : null, name: i.name, price: i.price, cost: p ? p.cost : 0, qty: i.qty, unit: i.unit, vat: (p && p.vat) || 'B' }; });
  discount = 0; pendingCustomer = { phone: o.phone, name: o.name }; orderRef = o.id;
}

// Stock can always be added; selling starts when the shop has paid for a licence (a cloud or e-commerce plan).
function needLicence() {
  const close = modal('Licence needed to sell', h('div', {},
    h('p', {}, 'You can add and manage your stock for free. To sell and record sales, the shop needs a licence.'),
    h('p', {}, 'Already paid? Type your activation code in Settings.'),
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => { close(); gotoSettings('cloud-card'); } }, 'Enter activation code'),
      h('a', { class: 'btn ghost', href: 'https://wa.me/254748440645?text=' + encodeURIComponent('Hello, I want a DukaPOS licence for my shop.'), target: '_blank', rel: 'noopener' }, 'Ask us on WhatsApp'))));
}
export function render() {
  const root = h('div', { class: 'sell' });
  const search = inp({ id: 'q', class: 'search', placeholder: 'Scan or type name / barcode / last digits', enterkeyhint: 'search' });
  const results = h('div', { class: 'plist' });
  const cartBox = h('div', { class: 'cart' });
  const bar = h('div', { class: 'chargebar' });

  const lastAdded = [];
  const undoLast = () => {
    const l = lastAdded.pop(); if (!l) return 'Nothing to undo';
    const idx = cart.findIndex((x) => x.pid === l.pid && (x.mult || 1) === (l.mult || 1)); if (idx < 0) return 'Already removed';
    cart[idx].qty = Math.round((cart[idx].qty - l.qty) * 1000) / 1000; const nm = cart[idx].name; if (cart[idx].qty <= 0) cart.splice(idx, 1); drawCart(); return 'Removed ' + nm;
  };
  // o = { mult, price, name, unit } for a pack (one bag = 25 units of stock). Lines are told apart by product AND pack.
  const addProduct = (p, qty = 1, o = {}) => {
    const mult = o.mult || 1;
    lastAdded.push({ pid: p.id, qty, mult }); if (lastAdded.length > 30) lastAdded.shift();
    const line = cart.find((l) => l.pid === p.id && (l.mult || 1) === mult);
    if (line) line.qty = Math.round((line.qty + qty) * 1000) / 1000;
    else cart.push({ pid: p.id, name: o.name || p.name, price: o.price != null ? o.price : (C.specialPrice(custRec, p.id) ?? C.priceOf(p, level)), cost: (p.cost || 0) * mult, ...(o.price == null && C.specialPrice(custRec, p.id) ? { sp: true } : {}), qty, unit: o.unit || p.unit, vat: p.vat || 'B', ...(mult !== 1 ? { mult } : {}), ...(p.warrantyMonths > 0 ? { warranty: p.warrantyMonths } : {}) });
    drawCart();
  };
  // Items sold by weight/length, or also as a pack (cement bag, carton): ask how much before adding.
  const proceed = (p) => { if (p.sellBy === 'weight' || C.packsOf(p).length) { askAmount(p); return 'Type how much ' + p.name + ' the customer wants'; } addProduct(p); return 'Added ' + p.name; };
  const choose = (p) => {
    const e = C.expiryOf(p);
    if (e && e.expired) { confirmBox(p.name + ' has stock that expired in ' + new Date(e.expiry).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }) + '. Sell anyway?', 'Sell anyway').then((ok) => { if (ok) proceed(p); }); return 'Expired stock: confirm to sell ' + p.name; }
    return proceed(p);
  };
  function askAmount(p) {
    const u = p.unit && p.unit !== 'pcs' ? p.unit : 'units'; const packs = C.packsOf(p); const whole = p.sellBy !== 'weight';
    const qty = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How many ' + u }); const money$ = inp({ type: 'number', inputmode: 'decimal', placeholder: 'or amount in KSh' });
    const live = h('b', {});
    const calc = () => { const q = num(qty.value) || (num(money$.value) > 0 && p.price > 0 ? num(money$.value) / p.price : 0); live.textContent = q > 0 ? (Math.round(q * 1000) / 1000) + ' ' + u + ' = ' + money(Math.round(q * p.price * 100) / 100) : ''; return q; };
    qty.addEventListener('input', () => { money$.value = ''; calc(); }); money$.addEventListener('input', () => { qty.value = ''; calc(); });
    const addIt = () => { const q = Math.round(calc() * 1000) / 1000; if (!(q > 0)) return toast('Type how much'); close(); addProduct(p, q); };
    const chipVals = whole ? [1, 2, 3, 4, 5, 10] : [0.25, 0.5, 1, 2, 5];
    const packBtns = packs.map((k) => h('button', { class: 'packbtn', onclick: () => { close(); addProduct(p, 1, { mult: k.qty, price: k.price, name: p.name + ' (' + k.name + ')', unit: k.name }); } }, h('b', {}, k.name), h('span', {}, k.qty + ' ' + u + ' · ' + money(k.price))));
    const close = modal(p.name + ' · ' + money(p.price) + ' per ' + (p.unit || 'unit'), h('div', {},
      packBtns.length ? h('div', { class: 'packrow' }, packBtns) : null,
      h('div', { class: 'packbox' }, h('b', {}, packBtns.length ? 'Or a loose amount' : 'How much?'), h('div', { class: 'chips' }, chipVals.map((v) => h('button', { class: 'btn sm ghost', onclick: () => { qty.value = v; money$.value = ''; calc(); } }, v + ' ' + u))), field('How many (' + u + ')', qty), field('Or customer pays this much (KSh)', money$), h('div', {}, live), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: addIt }, 'Add')))));
    setTimeout(() => qty.focus(), 80);
  }
  let selCat = ''; let catsOpen = false; let shown = 40;
  const catBar = h('div', { class: 'catbar' });
  const drawCats = () => {
    const m = new Map(); for (const p of C.S.products) { const k = (p.category || '').trim(); if (!k) continue; const lk = k.toLowerCase(); const e = m.get(lk) || { name: k, n: 0 }; e.n++; m.set(lk, e); }
    const cats = [...m.values()].sort((a, b) => b.n - a.n).slice(0, 40); catBar.hidden = !cats.length;
    const cap = 7; const vis = catsOpen ? cats : cats.slice(0, cap);
    const pick = (name) => { selCat = name; shown = 40; if (name) search.value = ''; drawCats(); showResults(); };
    catBar.replaceChildren(h('button', { class: 'chip' + (!selCat ? ' on' : ''), onclick: () => pick('') }, 'All'), ...vis.map((c) => h('button', { class: 'chip' + (selCat === c.name.toLowerCase() ? ' on' : ''), onclick: () => pick(c.name.toLowerCase()) }, c.name)),
      cats.length > cap ? h('button', { class: 'chip more', onclick: () => { catsOpen = !catsOpen; drawCats(); } }, catsOpen ? 'Less \u25B4' : '+' + (cats.length - cap) + ' more \u25BE') : null);
  };
  // A product that comes in several types (sizes, models, brands) is one row; tapping it lists the types.
  const stockTxt = (p) => (p.stock <= 0 ? 'Out of stock' : p.stock + ' ' + (p.unit || 'left'));
  const famTile = (fam, members) => {
    const prices = members.map((x) => C.priceOf(x, level)).filter((v) => v > 0); const stock = members.reduce((a, x) => a + Math.max(0, x.stock), 0);
    return h('button', { class: 'prd fam' + (stock <= 0 ? ' out' : ''), onclick: () => {
      const close = modal(fam, h('div', {}, members.map((x) => h('button', { class: 'tile wide', onclick: () => { close(); if (x.stock <= 0) outOfStock(x); else choose(x); } }, h('b', {}, x.variant || x.name), h('span', {}, money(C.priceOf(x, level))), h('small', {}, [x.brand, x.stock <= 0 ? 'Out of stock' : x.stock + ' ' + (x.unit || 'left')].filter(Boolean).join(' \u00B7 '))))));
    } }, h('div', { class: 'pd-main' }, h('b', {}, fam), h('small', {}, members.length + ' types' + (stock <= 0 ? ' \u00B7 out of stock' : ''))), h('div', { class: 'pd-price' }, h('b', {}, prices.length ? 'from ' + money(Math.min(...prices)) : ''), h('small', {}, 'Choose')), h('span', { class: 'pd-add', 'aria-hidden': 'true' }, '\u203A'));
  };
  const tiles = (list) => { const out = []; const seen = new Set();
    for (const p of list) { if (p.family) { if (seen.has(p.family)) continue; const mem = list.filter((x) => x.family === p.family); if (mem.length > 1) { seen.add(p.family); out.push(famTile(p.family, mem)); continue; } } out.push(tile(p)); }
    return out; };
  // Long lists show 40 at a time, with a button for the rest.
  const paged = (list) => { const out = tiles(list.slice(0, shown)); if (list.length > shown) out.push(h('button', { class: 'btn ghost showmore', onclick: () => { shown += 40; showResults(); } }, 'Show more (' + (list.length - shown) + ' left)')); return out; };
  // The home of Sell is what sold most: today, this week, this month or this year. Search or a category lists the rest.
  const PERIODS = [['day', 'Today', 'today'], ['week', 'Week', 'in the last 7 days'], ['month', 'Month', 'in the last 30 days'], ['year', 'Year', 'in the last 12 months']];
  let per = 'day'; let freq = []; const soldMap = new Map(); let showSold = false;
  const perBar = h('div', { class: 'pertabs' });
  const sinceOf = (k) => (k === 'day' ? new Date().setHours(0, 0, 0, 0) : Date.now() - { week: 7, month: 30, year: 365 }[k] * 86400000);
  const drawPer = () => perBar.replaceChildren(...PERIODS.map(([k, l]) => h('button', { class: 'pertab' + (per === k ? ' on' : ''), onclick: () => { per = k; shown = 40; drawPer(); loadFrequent(); } }, l)));
  const loadFrequent = async () => {
    const top = await C.topSold(sinceOf(per), 24); soldMap.clear(); top.forEach((x) => soldMap.set(x.p.id, x.qty)); freq = top.map((x) => x.p);
    if (!search.value.trim() && !selCat) showResults();
  };
  const showResults = () => {
    const q = search.value.trim(); perBar.hidden = !!(q || selCat);
    if (!q && selCat) {
      const list = C.S.products.filter((p) => (p.category || '').trim().toLowerCase() === selCat).sort((a, b) => a.name.localeCompare(b.name));
      results.replaceChildren(...(list.length ? paged(list) : [h('div', { class: 'empty' }, 'Nothing in this category.')])); return;
    }
    if (!q) {
      if (!C.S.products.length) { results.replaceChildren(h('div', { class: 'empty' }, 'No products yet. Add them in Stock (+ Add product or Import CSV), or scan a barcode and add it on the spot.')); return; }
      showSold = true;
      results.replaceChildren(...(freq.length ? [h('div', { class: 'tiles-head' }, 'Sold most ' + PERIODS.find((x) => x[0] === per)[2]), ...tiles(freq)]
        : [h('div', { class: 'empty' }, 'Nothing sold ' + PERIODS.find((x) => x[0] === per)[2] + ' yet. Search a product above, or pick a category.')]));
      showSold = false; return;
    }
    const list = C.findProducts(q, 60);
    results.replaceChildren(...(list.length ? paged(list) : [h('div', { class: 'empty' }, 'Nothing found. ',
      C.can('stock') ? h('button', { class: 'link', onclick: () => customItem(search.value) }, 'Sell it as a custom item') : null, ' ',
      h('button', { class: 'link', onclick: () => asked(search.value) }, 'Customer asked for it? Add to waitlist'))]));
  };
  function asked(text) {
    const want = inp({ placeholder: 'What they asked for', value: text || '' }); const ph = inp({ type: 'tel', placeholder: 'Customer phone 07xx xxx xxx' }); const nm = inp({ placeholder: 'Name (optional)' });
    // As they type: "someone already asked for this" (tap Yes and this customer is counted with them) or "you already sell this".
    let pid = null; const sg = h('div', { class: 'askhits' });
    const hits = () => {
      pid = null; sg.replaceChildren(); const txt = want.value.trim().toLowerCase(); if (txt.length < 2) return;
      const ws = txt.split(/\s+/).map((w) => w.replace(/s$/, '')).filter(Boolean);
      C.demandList().filter((o) => ws.every((w) => o.label.toLowerCase().includes(w))).slice(0, 3).forEach((o) => sg.append(h('div', { class: 'hint' },
        h('div', {}, h('b', {}, 'Already asked for: ' + o.label), h('div', {}, o.n + (o.n === 1 ? ' person has' : ' people have') + ' asked' + (o.n >= 3 ? ' · worth stocking' : '') + '. Is it the same item?')),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { want.value = o.label; pid = o.pid; sg.replaceChildren(h('small', { class: 'ok' }, 'Counted with the others. Save to add this customer.')); } }, 'Yes, same'))));
      C.S.products.filter((p) => !p.deleted && ws.every((w) => [p.name, p.brand, p.partNo].join(' ').toLowerCase().includes(w))).slice(0, 3).forEach((p) => sg.append(h('div', { class: 'hint' },
        h('div', {}, h('b', {}, 'In your shop: ' + p.name), h('div', {}, p.stock > 0 ? p.stock + ' in stock, you can sell it now.' : 'Out of stock right now.')),
        h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { want.value = p.name; pid = p.id; sg.replaceChildren(h('small', { class: 'ok' }, 'Linked to ' + p.name + '. Save to add this customer.')); } }, 'Use this item'))));
    };
    want.addEventListener('input', hits); if (want.value) hits();
    let photo = ''; const pv = h('img', { alt: '', hidden: true, style: 'max-height:80px;max-width:140px;border-radius:.4rem' });
    const shot = h('button', { type: 'button', class: 'btn sm ghost', onclick: async () => { const d = await cameraPhoto(); if (d) { photo = d; pv.src = d; pv.hidden = false; } } }, 'Add photo of the item');
    const close = modal('Customer asked for an item you do not have', h('div', {}, h('p', {}, 'Write it down so you know what to stock. Add their phone and they get a text when it arrives.'), field('Item', want), sg, h('div', { class: 'row wrap' }, shot, pv), field('Phone (optional)', ph), field(t('Name'), nm),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.addWaiter({ pid, want: want.value, phone: ph.value, name: nm.value, photo }); close();
          const k = pid ? 'p' + pid : 'w' + want.value.toLowerCase().replace(/\s+/g, ' ').trim(); const o = C.demandList().find((x) => x.key === k);
          toast('Saved. ' + (o ? o.n + (o.n === 1 ? ' person has' : ' people have') + ' asked for it' + (o.n >= 3 ? ' · stock it!' : '') : '') + (ph.value.trim() ? ' They get a text when it arrives.' : ''), 4500); } catch (e) { toast(e.message); } } }, t('Save request')))));
  }
  function outOfStock(p) {
    const ph = inp({ type: 'tel', placeholder: 'Customer phone 07xx xxx xxx' }); const nm = inp({ placeholder: 'Name (optional)' });
    const close = modal(p.name + ' is out of stock', h('div', {}, h('p', {}, 'Take the customer\'s number. When it is back, you can tell them with one tap.'), field(t('Phone'), ph), field(t('Name'), nm),
      h('div', { class: 'row wrap end' },
        h('button', { class: 'btn ghost', onclick: () => { close(); addProduct(p); } }, t('Sell anyway')),
        h('button', { class: 'btn', onclick: async () => { try { await C.addWaiter({ pid: p.id, phone: ph.value, name: nm.value }); close(); toast('Added to waitlist'); } catch (e) { toast(e.message); } } }, t('Save request')))));
  }
  const tile = (p) => h('button', { 'data-i': p.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(), class: 'prd' + (p.stock <= 0 ? ' out' : p.stock <= p.minStock ? ' low' : ''), onclick: () => (p.stock <= 0 ? outOfStock(p) : choose(p)) },
    h('div', { class: 'pd-main' }, h('b', {}, p.name), (p.partNo || p.brand || p.loc) ? h('small', {}, [p.partNo, p.brand && (p.brand + (p.grade ? ' ' + p.grade : '')), p.loc && ('Shelf ' + p.loc)].filter(Boolean).join(' \u00B7 ')) : null),
    h('div', { class: 'pd-price' }, h('b', {}, money(C.priceOf(p, level))), h('small', {}, (showSold && soldMap.get(p.id) ? soldMap.get(p.id) + ' sold \u00B7 ' : '') + stockTxt(p) + (p.sellBy === 'weight' ? ' \u00B7 by weight' : ''))),
    h('span', { class: 'pd-add', 'aria-hidden': 'true' }, p.stock <= 0 ? '!' : '+'));

  // Cashier typed a name in the scanner after a barcode was not found: add it, and save the barcode on it so it scans next time.
  const pickFound = (p, code) => {
    choose(p);
    if (code && !C.codesOf(p).includes(code)) { C.addBarcode(p, code).catch(() => {}); return 'Added ' + p.name + '. This bar code is saved on it too, so both scan to the same product.'; }
    return 'Added ' + p.name;
  };
  const createFromScan = async ({ code, name, price, stock }) => {
    const p = await C.saveProduct({ name, barcode: code, price, cost: 0, stock, unit: 'pcs' });
    addProduct(p); showResults();
    return 'Added ' + p.name + ' at ' + money(p.price) + '. Saved, it scans next time.';
  };
  const fromCode = (code) => {
    const hit = C.findProducts(code, 5);
    if (hit.length === 1) return choose(hit[0]);
    if (!hit.length) return { msg: C.can('edit') ? 'Not in the system: ' + code + '. Fill in the name and price below, or pick an existing product.' : 'Not in the system: ' + code + '. Ask the owner to add it, or pick an existing product below.', unknown: true };
    search.value = code; showResults(); return hit.length + ' matches, choose from the list';
  };
  // If drawing the results ever fails on this phone's data, say why on screen instead of showing nothing.
  const safeResults = () => { try { showResults(); } catch (e) { console.error(e); results.replaceChildren(h('div', { class: 'empty' }, 'Search error: ' + (e && e.message) + ' (tell Dev3mmm)')); } };
  // Some phone keyboards (and a field that kept focus from before) skip the input event, so the list stayed empty until a category was tapped.
  // Listen to every typing event, and also check the box a few times a second as a safety net.
  let lastQ = null;
  const onType = () => { if (search.value === lastQ) return; lastQ = search.value; shown = 40; safeResults(); };
  ['input', 'keyup', 'change', 'compositionend', 'paste', 'search'].forEach((ev) => search.addEventListener(ev, onType));
  const poll = setInterval(() => { if (!search.isConnected) { if (root.isConnected === false && lastQ !== null) clearInterval(poll); return; } onType(); }, 250);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const hit = C.findProducts(search.value, 5);
    if (hit.length === 1) { choose(hit[0]); search.value = ''; showResults(); }
  });

  function customItem(name = '') {
    const n = inp({ value: name, placeholder: 'Item name' }); const p = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Price' });
    const close = modal('Custom item', h('div', {}, field(t('Name'), n), field('Price', p),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => {
        if (!n.value.trim() || num(p.value) <= 0) return toast('Name and price needed');
        cart.push({ pid: null, name: n.value.trim(), price: num(p.value), cost: 0, qty: 1, vat: 'B' }); close(); drawCart();
      } }, 'Add'))));
  }

  // Switching the price list re-prices the lines (except ones whose price was typed by hand, and packs).
  function setLevel(l) {
    level = l; for (const ln of cart) { if (!ln.pid || ln.manual || (ln.mult || 1) > 1) continue; const p = C.S.byId.get(ln.pid); if (p) ln.price = C.specialPrice(custRec, p.id) ?? C.priceOf(p, level); }
    drawCart(); showResults();
  }
  const custBar = h('div', { class: 'custbar' });
  function drawCust() {
    const n = custRec ? Object.keys(custRec.prices || {}).length : 0;
    custBar.replaceChildren(h('button', { class: 'custbtn' + (custRec ? ' on' : ''), onclick: () => pickCustomer(setCust) },
      h('b', {}, custRec ? (custRec.name || showPhone(custRec.phone)) : 'Walk-in customer'),
      h('small', {}, custRec ? showPhone(custRec.phone) + (n ? ' \u00B7 ' + n + ' special price' + (n > 1 ? 's' : '') : ' \u00B7 no special prices yet') : 'Tap to choose a regular customer. Their special prices apply.')),
      custRec ? h('button', { class: 'btn sm', onclick: () => specialModal() }, 'Set prices') : null,
      custRec ? h('button', { class: 'btn sm ghost', onclick: () => setCust(null) }, 'Clear') : null);
  }
  // Search a product and type the price this customer always pays. It shows at once if that price is below cost.
  function specialModal() {
    if (!custRec) return; const who = custRec.name || showPhone(custRec.phone);
    const q = inp({ class: 'search', placeholder: 'Search product for ' + who }); const list = h('div', {});
    const draw = () => list.replaceChildren(...C.findProducts(q.value, 30).map((p) => {
      const i = inp({ type: 'number', inputmode: 'decimal', value: C.specialPrice(custRec, p.id) || '', placeholder: String(p.price) }); const warn = h('small', {});
      const chk = () => { const v = num(i.value); const see = C.can('stock');
        if (v > 0 && p.cost > 0 && v < p.cost - 0.005) { warn.className = 'bad'; warn.textContent = lossNote(p.cost - v, p.cost); }
        else if (v > 0 && p.cost > 0 && see) { warn.className = 'ok'; warn.textContent = 'Profit ' + money(v - p.cost) + ' each'; } else { warn.className = ''; warn.textContent = ''; } };
      i.addEventListener('input', chk); chk();
      return h('div', { class: 'sprow' }, h('div', { class: 'pd-main' }, h('b', {}, p.name), h('small', {}, 'Normal ' + money(p.price))), h('div', { class: 'sp-in' }, i, warn),
        h('button', { class: 'btn sm', onclick: async () => { custRec = await C.setSpecialPrice(custRec.id, p.id, i.value); toast(num(i.value) > 0 ? p.name + ' is ' + money(num(i.value)) + ' for ' + who : 'Special price removed'); setCust(custRec); } }, 'Save'));
    }));
    q.addEventListener('input', draw);
    modal('Prices for ' + who, h('div', {}, q, list)); draw(); setTimeout(() => q.focus(), 50);
  }
  // Choosing a customer re-prices the cart with their special prices; clearing puts normal prices back.
  function setCust(c) {
    custRec = c; pendingCustomer = c ? { phone: c.phone, name: c.name || '' } : null;
    for (const ln of cart) {
      if (!ln.pid || (ln.mult || 1) > 1 || (ln.manual && !ln.sp)) continue;
      const p = C.S.byId.get(ln.pid); if (!p) continue; const sp = C.specialPrice(c, p.id);
      if (sp != null) { ln.price = sp; ln.sp = true; } else if (ln.sp) { ln.price = C.priceOf(p, level); ln.sp = false; }
    }
    drawCust(); drawCart();
  }
  // Below cost: the price is lower than what the product cost. The amount is shown to people who may see stock costs.
  const lossOf = (l) => (l.cost > 0 && l.price < l.cost - 0.005 ? l.cost - l.price : 0);
  const lossNote = (loss, cost) => (C.can('stock') ? 'Loss of ' + money(loss) + ' each (cost ' + money(cost) + ')' : 'Below cost');
  function drawCart() {
    const tot = C.cartTotals(cart, discount); const costTot = cart.reduce((a, l) => a + (l.cost || 0) * l.qty, 0); const wholeLoss = costTot > 0 && tot.total < costTot - 0.5 ? costTot - tot.total : 0;
    cartBox.classList.toggle('filled', cart.length > 0);
    cartBox.replaceChildren(
      cart.length ? h('div', { class: 'lines' }, cart.map((l, idx) => h('div', { class: 'line' },
        h('div', { class: 'ln-name' }, h('b', {}, l.name), l.warranty ? inp({ class: 'serial', placeholder: 'Serial no. (' + l.warranty + ' month warranty)', value: l.serial || '', onchange: (e) => { l.serial = e.target.value.trim(); } }) : null,
          lossOf(l) ? h('small', { class: 'bad lossnote' }, lossNote(lossOf(l), l.cost)) : null,
          C.can('price') ? inp({ class: 'price-in', type: 'number', inputmode: 'decimal', value: l.price, onchange: async (e) => {
            l.price = num(e.target.value); l.manual = true; l.sp = false; drawCart();
            const p = custRec && l.pid && (l.mult || 1) === 1 ? C.S.byId.get(l.pid) : null;
            if (p && l.price > 0 && Math.abs(C.priceOf(p, level) - l.price) > 0.5 && C.specialPrice(custRec, p.id) !== l.price && await confirmBox('Always sell ' + l.name + ' to ' + (custRec.name || showPhone(custRec.phone)) + ' at ' + money(l.price) + '?', 'Yes, remember')) {
              custRec = await C.setSpecialPrice(custRec.id, p.id, l.price); l.manual = false; l.sp = true; drawCust(); toast('Saved. ' + l.name + ' is ' + money(l.price) + ' for them from now on.');
            }
          } }) : h('small', {}, money(l.price))),
        h('div', { class: 'qty' },
          h('button', { onclick: () => { l.qty = Math.max(0, l.qty - 1); if (!l.qty) cart.splice(idx, 1); drawCart(); } }, '−'),
          inp({ type: 'number', inputmode: 'decimal', value: l.qty, onchange: (e) => { l.qty = num(e.target.value); if (l.qty <= 0) cart.splice(idx, 1); drawCart(); } }),
          h('button', { onclick: () => { l.qty += 1; drawCart(); } }, '+')),
        h('div', { class: 'ln-total' }, money(l.qty * l.price)),
        h('button', { class: 'rm', 'aria-label': 'Remove ' + l.name, onclick: () => { cart.splice(idx, 1); drawCart(); } }, '×')))) : h('div', { class: 'empty' }, t('Cart empty. Scan or tap a product.')),
      wholeLoss ? h('div', { class: 'lossbar' }, C.can('stock') ? 'This sale is below cost: you lose ' + money(wholeLoss) : 'This sale is below cost') : null,
      h('div', { class: 'cart-foot' },
        h('button', { class: 'link', onclick: async () => {
          if (!C.can('discount')) { const pin = await askPin('Owner PIN to give a discount'); if (pin !== C.S.shop.ownerPin) return toast('Wrong PIN'); }
          const v = inp({ type: 'number', inputmode: 'decimal', value: discount || '' });
          const close = modal('Discount (KSh)', h('div', {}, v, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { discount = num(v.value); close(); drawCart(); } }, 'Apply'))));
        } }, discount ? 'Discount ' + money(discount) + ' (change)' : 'Add discount'),
        C.S.products.some((p) => p.price2 > 0) ? h('button', { class: 'link', onclick: () => setLevel(level === 'trade' ? 'retail' : 'trade') }, level === 'trade' ? 'Trade prices (tap for retail)' : 'Retail prices (tap for trade)') : null,
        cart.length ? h('button', { class: 'link', onclick: () => saveQuoteDialog(cart, discount, level) }, 'Quote / invoice') : null,
        h('button', { class: 'link', onclick: () => warrantyCheck() }, 'Warranty check'),
        h('button', { class: 'link', onclick: () => customItem() }, t('+ custom item')),
        cart.length ? h('button', { class: 'link red', onclick: () => { cart = []; discount = 0; level = 'retail'; fromQuote = null; orderRef = ''; custRec = null; pendingCustomer = null; drawCust(); drawCart(); } }, t('Clear')) : null));
    bar.replaceChildren(h('div', {}, h('small', {}, cart.reduce((a, l) => a + l.qty, 0) + ' items'), h('b', { class: 'big' }, money(tot.total))),
      h('button', { class: 'btn big-btn', disabled: !cart.length, onclick: () => pay() }, C.licensed() ? t('Charge') : 'Licence needed'));
  }

  const sel2 = (ms) => sel(ms.map((m) => [m.id, m.label + (m.number ? ' ' + m.number : '')]), ms[0].id);
  async function pay() {
    if (!C.licensed()) return needLicence();
    const tot = C.cartTotals(cart, discount);
    const f = { cash: inp({ type: 'number', inputmode: 'decimal', value: tot.total }), mpesa: inp({ type: 'number', inputmode: 'decimal', value: '' }), card: inp({ type: 'number', inputmode: 'decimal', value: '' }), cheque: inp({ type: 'number', inputmode: 'decimal', value: '' }), bank: inp({ type: 'number', inputmode: 'decimal', value: '' }), credit: inp({ type: 'number', inputmode: 'decimal', value: '' }) };
    const on = (k) => C.kindOn(k);
    const pickTo = {}; for (const k of ['mpesa', 'bank', 'cheque', 'card']) { const ms = C.methodsOfKind(k); if (ms.length > 1) pickTo[k] = sel2(ms); }
    const chequeNo = inp({ placeholder: 'Cheque number' }); const bankRef = inp({ placeholder: 'Bank reference / slip no.' });
    const tender = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Cash received' });
    const ref = inp({ placeholder: 'M-Pesa code (e.g. UAB12CD34E)', style: 'text-transform:uppercase' });
    const phone = inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx', value: pendingCustomer ? showPhone(pendingCustomer.phone) : '' });
    const cname = inp({ placeholder: 'Name (optional)', value: pendingCustomer ? pendingCustomer.name : '' });
    const rcpt = inp({ type: 'checkbox', checked: true }); const offers = inp({ type: 'checkbox' });
    const promise = inp({ type: 'date', value: '' });
    const later = inp({ type: 'checkbox' });
    // Delivery: the goods leave the shop with a rider, who is texted the job and the customer's place.
    const dlv = inp({ type: 'checkbox' }); const dAddr = inp({ placeholder: 'Where to? e.g. Kamara, near the stage' }); const dFee = inp({ type: 'number', inputmode: 'decimal', placeholder: '0' });
    const dBy = sel([['customer', 'The customer pays the rider'], ['shop', 'We pay the rider']], 'customer');
    const dRiders = C.riders().map((r) => ({ r, c: inp({ type: 'checkbox' }) }));
    const dBox = h('div', { class: 'cust', hidden: true }, field('Delivery address', dAddr), h('div', { class: 'grid2' }, field('Rider fee', dFee), field('Who pays the rider?', dBy)),
      dRiders.length ? h('div', {}, h('small', {}, 'Tick one rider to give the job to them, or several: the first to reply YES by SMS gets it. Tick none to send it later from More, Deliveries.'), ...dRiders.map((x) => h('label', { class: 'chk' }, x.c, h('span', {}, x.r.name + ' · ' + showPhone(x.r.phone))))) : h('small', {}, 'No riders yet. Add them in More, Deliveries, then send the job from there.'));
    dlv.addEventListener('change', () => { dBox.hidden = !dlv.checked; });
    const info = h('div', { class: 'payinfo' });
    const mp = h('div', { class: 'mpesa-pick' });
    const gapD = num(C.S.shop.credGap) || 2;
    const dateNote = h('small', {}, 'No date: the system texts them every ' + gapD + ' days until they pay.');
    let exactMs = 0; // set by the minutes/hours chips: the first reminder goes out that long after the sale
    const dChips = h('div', { class: 'quick' }, [['No date', null, 0], ['In 30 min', null, 30], ['In 1 hr', null, 60], ['In 2 hrs', null, 120], ['Tomorrow', 1, 0], ['In 3 days', 3, 0], ['In 1 week', 7, 0], ['In 2 weeks', 14, 0]].map(([l, n, m], i) => h('button', { type: 'button', class: 'chip' + (i === 0 ? ' on' : ''), onclick: (e) => {
      exactMs = m * 60000; promise.value = n === null ? '' : isoDate(Date.now() + n * 86400000); dChips.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === e.target)); dateText();
    } }, l)));
    const dateText = () => { dateNote.textContent = exactMs ? 'The first text goes out ' + Math.round(exactMs / 60000) + ' minutes after the sale, then every ' + gapD + ' days until they pay.' : promise.value ? 'They promise to pay on ' + dateStr(new Date(promise.value + 'T09:00:00').getTime()) + '. The first text goes out that day, then every ' + gapD + ' days until they pay.' : 'No date: the system texts them every ' + gapD + ' days until they pay.'; };
    promise.addEventListener('input', () => { exactMs = 0; dChips.querySelectorAll('.chip').forEach((x) => x.classList.remove('on')); dateText(); });
    const credRow = h('div', { class: 'credrow', hidden: true }, h('b', {}, 'When will they pay?'), dChips, field('Or pick a date', promise), dateNote);
    const vals = () => ({ cash: num(f.cash.value), mpesa: num(f.mpesa.value), card: num(f.card.value) + num(f.cheque.value) + num(f.bank.value), credit: num(f.credit.value) });
    const raw = () => ({ cash: num(f.cash.value), mpesa: num(f.mpesa.value), card: num(f.card.value), cheque: num(f.cheque.value), bank: num(f.bank.value), credit: num(f.credit.value) });
    let autoLater = false; let depUsed = 0;
    const refresh = () => {
      // paid less than the total and the customer's phone is typed: the rest is saved as credit by itself
      const pp = vals(); const shortBy = tot.total - pp.cash - pp.mpesa - pp.card; const hasPhone = !!normPhone(phone.value);
      if (!later.checked && pp.credit === 0 && shortBy > 0.5 && hasPhone) { later.checked = true; autoLater = true; }
      else if (later.checked && autoLater && (shortBy <= 0.5 || !hasPhone)) { later.checked = false; autoLater = false; f.credit.value = ''; }
      if (later.checked) { const p0 = vals(); f.credit.value = Math.max(0, tot.total - p0.cash - p0.mpesa - p0.card) || ''; f.credit.readOnly = true; } else f.credit.readOnly = false;
      const v = vals(); const left = tot.total - v.cash - v.mpesa - v.card - v.credit;
      const change = v.cash > 0 && num(tender.value) > v.cash ? num(tender.value) - v.cash : 0;
      const who = cname.value.trim() || showPhone(normPhone(phone.value)) || 'this customer';
      const note = later.checked && v.credit > 0 && depUsed ? h('b', { class: 'ok' }, money(v.credit) + ' comes from their deposit.')
        : later.checked && v.credit > 0 ? h('b', { class: 'ok' }, money(v.credit) + ' will be saved as credit for ' + who + '. They get reminder texts until it is paid.')
        : Math.abs(left) < 0.5 ? h('b', { class: 'ok' }, 'Ready')
        : left > 0 ? h('b', { class: 'bad' }, 'Short by ' + money(left) + '. Type the customer phone below and the balance is saved as credit.')
        : h('b', { class: 'bad' }, 'Over by ' + money(Math.abs(left)));
      info.replaceChildren(note, change ? h('span', {}, ' · Change ' + money(change)) : null);
      credRow.hidden = !(v.credit > 0);
      markQuick();
    };
    // The "All cash / All M-Pesa / All credit" chip that matches what is typed lights up, so the cashier sees which one is on.
    const chipEls = {};
    const markQuick = () => { const act = Object.keys(f).find((k) => num(f[k].value) >= tot.total - 0.5 && Object.keys(f).every((o) => o === k || !num(f[o].value))); Object.entries(chipEls).forEach(([m, el]) => { el.classList.toggle('on', m === act); el.setAttribute('aria-pressed', m === act ? 'true' : 'false'); }); };
    const all = (m) => { Object.keys(f).forEach((k) => (f[k].value = k === m ? tot.total : '')); refresh(); };
    Object.values(f).forEach((i) => i.addEventListener('input', refresh)); tender.addEventListener('input', refresh); phone.addEventListener('input', refresh); cname.addEventListener('input', refresh);
    later.addEventListener('change', () => {
      autoLater = false;
      if (later.checked) { if (num(f.cash.value) >= tot.total) f.cash.value = ''; phone.focus(); } else { f.credit.value = ''; if (!vals().cash && !vals().mpesa && !vals().card) f.cash.value = tot.total; }
      refresh();
    });
    const un = await C.unmatchedMpesa();
    const sugg = attachSuggest(phone, cname, await C.allCustomers());
    const matching = un.filter((m) => Math.abs(m.amount - tot.total) < 0.5 || (num(f.mpesa.value) && m.amount === num(f.mpesa.value)));
    if (un.length) mp.append(h('small', {}, 'Money received lately: M-Pesa, bank, SACCO (tap the right one):'), ...un.slice(0, 5).map((m) => h('button', { class: 'chip' + (matching.includes(m) ? ' hot' : ''), onclick: () => { const pk = m.channel === 'bank' && f.bank ? 'bank' : 'mpesa'; all(pk); f[pk].value = Math.min(m.amount, tot.total); f.cash.value = tot.total - num(f[pk].value) || ''; ref.value = m.code; mp.dataset.pick = m.code; if (m.phone && !phone.value) phone.value = showPhone(m.phone); if (m.name && !cname.value) cname.value = m.name; refresh(); } }, (m.channel === 'bank' ? m.source + ' ' : '') + (m.name || '').split(' ')[0] + ' ' + money(m.amount))));
    refresh();

    // --- M-Pesa STK push: the customer gets the PIN prompt on their own phone ---
    const stkMsg = h('div', { class: 'stkmsg' });
    const stkBtn = h('button', { class: 'btn', onclick: () => startStk() }, 'Ask customer to pay by M-Pesa (STK push)');
    const openSettings = h('button', { class: 'link', hidden: true, onclick: () => { close(); gotoSettings(Sync.status().linked ? 'stk-card' : 'cloud-card'); } }, 'Click here to open it in Settings');
    const stkBox = h('div', { class: 'stk' }, stkBtn, stkMsg, openSettings);
    let stkOk = false;
    const stkWhy = () => (!navigator.onLine ? 'No internet right now. STK push needs a connection; you can still type the M-Pesa code by hand.'
      : Sync.status().linked ? 'Not set up yet. Add your Safaricom details in More, Settings, M-Pesa STK push.' : 'Needs the cloud plan. Turn it on in More, Settings, Cloud sync, then add your Safaricom details under M-Pesa STK push.');
    (async () => { stkOk = await Sync.stkReady(); if (!stkOk) { stkMsg.className = 'stkmsg hint'; stkMsg.textContent = stkWhy(); openSettings.hidden = !navigator.onLine; } })();
    const alive = () => document.body.contains(stkBox);
    async function startStk() {
      if (!stkOk) { stkOk = await Sync.stkReady(); if (!stkOk) { stkMsg.className = 'stkmsg hint'; stkMsg.textContent = stkWhy(); openSettings.hidden = !navigator.onLine; return; } openSettings.hidden = true; }
      const ph = normPhone(phone.value); if (!ph) return toast('Type the customer phone number first');
      const v0 = vals(); let amt = num(f.mpesa.value);
      if (!amt) amt = Math.max(0, tot.total - v0.cash - v0.card - v0.credit) || tot.total;
      if (amt <= 0) return toast('Nothing left to pay');
      if (amt % 1) return toast('STK push needs a whole amount, change the M-Pesa amount');
      f.mpesa.value = amt; if (v0.cash + amt > tot.total) f.cash.value = Math.max(0, tot.total - amt - v0.card - v0.credit) || ''; refresh();
      stkBtn.disabled = true; stkMsg.className = 'stkmsg'; stkMsg.textContent = 'Sending the request to ' + showPhone(ph) + '...';
      try {
        const { id } = await Sync.stkPush(ph, amt, C.S.shop.name);
        stkMsg.textContent = 'Request sent. Ask the customer to enter their M-Pesa PIN...';
        for (let i = 0; i < 56; i++) {
          await new Promise((r) => setTimeout(r, 2500)); if (!alive()) return;
          const s = await Sync.stkStatus(id);
          if (s.status === 'success') {
            beep(); stkMsg.className = 'stkmsg ok';
            if (s.receipt) { ref.value = s.receipt; mp.dataset.pick = s.receipt; await C.addStkReceipt({ code: s.receipt, amount: amt, phone: ph }); stkMsg.textContent = 'Paid ' + money(amt) + '. M-Pesa code ' + s.receipt + ' filled in.'; }
            else stkMsg.textContent = 'Paid ' + money(amt) + '. ' + (s.reason || 'Pick the code from the M-Pesa list above.');
            refresh(); stkBtn.disabled = false; return;
          }
          if (s.status === 'failed' || s.status === 'timeout') { stkMsg.className = 'stkmsg bad'; stkMsg.textContent = s.reason || 'The payment did not go through.'; stkBtn.disabled = false; return; }
        }
        stkMsg.className = 'stkmsg bad'; stkMsg.textContent = 'No answer yet. Check the M-Pesa list above, or try again.';
      } catch (e) { stkMsg.className = 'stkmsg bad'; stkMsg.textContent = e.message; }
      stkBtn.disabled = false;
    }
    // --- the M-Pesa SMS read by the Android app fills the code in as soon as it arrives ---
    const onMp = (ev) => {
      if (!alive()) return removeEventListener('mpesa-in', onMp);
      const m = ev.detail; if (!m || ref.value.trim()) return;
      const want = num(f.mpesa.value); const v1 = vals(); const left = tot.total - v1.cash - v1.card - v1.credit;
      if (!((want && Math.abs(m.amount - want) < 0.5) || (!want && (Math.abs(m.amount - tot.total) < 0.5 || Math.abs(m.amount - left) < 0.5)))) return;
      if (!want) { f.mpesa.value = m.amount; f.cash.value = Math.max(0, tot.total - m.amount - v1.card - v1.credit) || ''; }
      ref.value = m.code; mp.dataset.pick = m.code; if (m.phone && !phone.value) phone.value = showPhone(m.phone); if (m.name && !cname.value) cname.value = m.name;
      stkMsg.className = 'stkmsg ok'; stkMsg.textContent = 'M-Pesa received: ' + money(m.amount) + (m.name ? ' from ' + m.name : '') + '. Code ' + m.code + ' filled in.'; stkBox.hidden = false; beep(); refresh();
    };
    addEventListener('mpesa-in', onMp);

    // A customer who left money with us: one tap uses it, the rest is paid in cash.
    const depBox = h('div', { class: 'hint', hidden: true });
    const checkDep = async () => {
      const c = normPhone(phone.value) ? await C.customerByPhone(phone.value) : null; const held = c ? await C.depositHeld(c.id) : 0;
      if (held <= 0.5) { depBox.hidden = true; depUsed = 0; return; }
      const use = Math.min(held, tot.total); depBox.hidden = false;
      depBox.replaceChildren(h('b', {}, (c.name || showPhone(c.phone)) + ' has ' + money(held) + ' left with us. '), h('button', { type: 'button', class: 'chip hot', onclick: () => {
        depUsed = use; later.checked = true; autoLater = false; f.cash.value = tot.total - use > 0.5 ? tot.total - use : ''; f.mpesa.value = ''; f.card.value = ''; refresh();
        info.append(h('div', {}, tot.total - use > 0.5 ? 'Collect ' + money(tot.total - use) + ' more.' : 'Nothing more to collect.'));
      } }, 'Use ' + money(use) + ' of it'));
    };
    phone.addEventListener('input', checkDep); setTimeout(checkDep, 0);
    const doSale = async (btn) => {
      const v = vals();
      if (v.credit > 0 && !normPhone(phone.value)) return toast('Credit needs the customer phone number');
      if (phone.value && !normPhone(phone.value)) return toast('Phone number looks wrong');
      if (dlv.checked && !normPhone(phone.value)) return toast('A delivery needs the customer phone number (the rider calls them)');
      if (dlv.checked && !dAddr.value.trim()) return toast('Type where the goods must be delivered');
      // The seller typed an M-Pesa amount but did not pick the money that came in: ask, so the code is attached to this sale.
      if (v.mpesa > 0 && !ref.value.trim() && !mp.dataset.pick) {
        const lately = (await C.unmatchedMpesa()).filter((m) => m.channel !== 'bank');
        const exact = lately.filter((m) => Math.abs(m.amount - v.mpesa) < 0.5 || Math.abs(m.amount - tot.total) < 0.5);
        const list = (exact.length ? exact : lately).slice(0, 3);
        if (list.length) {
          const pick = await new Promise((res) => {
            let done = false; const fin = (x) => { if (!done) { done = true; close(); res(x); } };
            const close = modal('Did this money come in for this sale?', h('div', {},
              h('p', {}, exact.length ? 'You are charging ' + money(v.mpesa) + ' by M-Pesa. This payment just came in:' : 'No received payment is ' + money(v.mpesa) + '. The latest ones are below. Is one of them for this sale?'),
              ...list.map((m) => h('div', { class: 'card' }, h('b', {}, money(m.amount) + (m.name ? ' from ' + m.name : '')), h('div', {}, m.code + ' · ' + timeStr(m.ts)),
                h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => fin(m) }, 'Yes, this one')))),
              h('div', { class: 'row end' }, h('button', { class: 'btn ghost', onclick: () => fin(false) }, 'No, none of these'))), { onClose: () => fin(false) });
          });
          if (pick) { ref.value = pick.code; mp.dataset.pick = pick.code; if (pick.phone && !phone.value) phone.value = showPhone(pick.phone); if (pick.name && !cname.value) cname.value = pick.name; }
        }
      }
      btn.disabled = true;
      try {
        const customer = normPhone(phone.value) ? { phone: phone.value, name: cname.value, receipts: rcpt.checked, offers: offers.checked } : null;
        const { sale, low, customer: cust } = await C.makeSale({ level, orderRef, depositUsed: depUsed, items: cart.map((l) => ({ ...l })), discount, pay: raw(), customer, mpesaRef: ref.value.trim().toUpperCase(), cashier: C.S.role, refs: { cheque: chequeNo.value, bank: bankRef.value }, payTo: Object.fromEntries(Object.entries(pickTo).filter(([k]) => num(f[k].value) > 0).map(([k, el]) => [k, el.value])), delivery: dlv.checked ? { address: dAddr.value, fee: dFee.value, feePaidBy: dBy.value } : null });
        if (dlv.checked) { const ids = dRiders.filter((x) => x.c.checked).map((x) => x.r.id); if (ids.length) { try { await C.dispatchDelivery(sale, ids); toast(ids.length > 1 ? 'Job texted to ' + ids.length + ' riders, first YES gets it' : 'Rider texted the job', 4000); } catch (e) { toast('Sale saved, but the rider was not texted: ' + e.message, 5000); } } else toast('Delivery saved. Send it to a rider in More, Deliveries.', 4000); }
        if (mp.dataset.pick || ref.value.trim()) { const code = (mp.dataset.pick || ref.value.trim()).toUpperCase(); try { await C.markMpesa(code, 'used', { saleNo: sale.no }); } catch { /* typed code not in feed */ } }
        if (v.credit > 0 && cust && !depUsed) await C.setPromise(cust.id, exactMs ? Date.now() + exactMs : promise.value ? new Date(promise.value + 'T09:00:00').getTime() : null, !!exactMs);
        const bal = cust ? await C.customerBalance(cust.id) : 0;
        if (cust && rcpt.checked) { await C.queueSms(cust.phone, C.receiptText(sale, bal), 'receipt', { saleNo: sale.no }); C.flushOutbox(); }
        cart = []; discount = 0; level = 'retail'; fromQuote = null; orderRef = ''; pendingCustomer = null; custRec = null; close(); drawCust(); drawCart(); search.value = ''; loadFrequent();
        if (low.length) toast('Low stock: ' + low.map((p) => p.name).join(', '), 5000);
        if (fromQuote) { C.markQuote(fromQuote, sale.no); fromQuote = null; }
        C.queueReceipt(sale, bal).then(() => import('./online.js')).then((m) => m.flushReceipts()).catch(() => {});
        showReceipt(sale, bal);
      } catch (e) { toast(e.message); btn.disabled = false; }
    };
    setTimeout(markQuick, 0);
    const go = h('button', { class: 'btn big-btn', onclick: (e) => doSale(e.target) }, t('Complete sale'));
    const close = modal('Pay ' + money(tot.total), h('div', { class: 'pay' },
      h('label', { class: 'chk later' }, later, h('span', {}, 'Customer is taking the goods on credit, or did not pay in full')),
      depBox,
      h('div', { class: 'quick' }, ['cash', 'mpesa', 'card', 'cheque', 'bank', 'credit'].filter((m) => m === 'credit' || on(m)).map((m) => (chipEls[m] = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => all(m) }, 'All ' + C.payName(m).replace('Bank transfer', 'bank'))))),
      h('div', { class: 'grid2' }, field(t('Cash'), f.cash), field('M-Pesa', f.mpesa), on('card') ? field(t('Card'), f.card) : null, on('cheque') ? field('Cheque', f.cheque) : null, on('bank') ? field('Bank transfer', f.bank) : null, field(t('Credit (pay later)'), f.credit)),
      on('cheque') ? field('Cheque number', chequeNo) : null, on('bank') ? field('Bank reference', bankRef) : null,
      Object.entries(pickTo).map(([k, el]) => field('Paid to which ' + C.payName(k) + ' account?', el)),
      C.payInfoText() ? h('small', { class: 'hint' }, 'Customers pay to: ' + C.payInfoText()) : null,
      tender, mp, stkBox, field('M-Pesa code', ref), credRow, info,
      h('hr'),
      h('label', { class: 'chk' }, dlv, h('span', {}, 'Deliver this order (a rider takes it to the customer)')), dBox,
      h('div', { class: 'cust' }, h('b', {}, t('Customer (optional, for receipt)')),
        h('div', { class: 'grid2' }, field(t('Phone'), phone), field(t('Name'), cname)), sugg,
        canPickContact() ? h('button', { type: 'button', class: 'link', onclick: () => pickPhoneContact((nm, no) => { phone.value = no; cname.value = nm || cname.value; phone.dispatchEvent(new Event('input')); cname.dispatchEvent(new Event('input')); }) }, 'Choose from phone contacts') : null,
        h('button', { type: 'button', class: 'link', onclick: () => pickCustomer((c) => { phone.value = showPhone(c.phone); cname.value = c.name || ''; phone.dispatchEvent(new Event('input')); cname.dispatchEvent(new Event('input')); }) }, 'Search all saved customers'),
        h('label', { class: 'chk' }, rcpt, h('span', {}, t('Send receipt by SMS'))),
        h('label', { class: 'chk' }, offers, h('span', {}, t('Customer agrees to get offers and restock alerts')))),
      go));
  }

  root.append(
    h('div', { class: 'sell-top' }, search, h('button', { class: 'btn scanbtn', onclick: () => openScanner({ continuous: true, onCode: fromCode, search: (q) => C.findProducts(q, 6), pick: pickFound, create: C.can('edit') ? createFromScan : null, lookup: lookupBarcode, undo: undoLast, cartApi: { lines: () => cart.map((l) => ({ name: l.name, qty: l.qty, total: l.qty * l.price, hot: !!(lastAdded.length && lastAdded[lastAdded.length - 1].pid === l.pid) })), adjust: (i, d) => { const l = cart[i]; if (!l) return; l.qty += d; if (l.qty <= 0) cart.splice(i, 1); drawCart(); }, remove: (i) => { cart.splice(i, 1); drawCart(); } } }) }, t('Scan')), h('button', { class: 'btn ghost askbtn', title: 'A customer asked for something you do not have: write it down', onclick: () => asked(search.value) }, '+ ', t('Missing item'))),
    custBar, h('div', { class: 'sell-grid' }, h('div', {}, catBar, perBar, results), h('div', { class: 'sellside' }, cartBox, bar)));
  drawCats(); drawPer(); showResults(); drawCust(); drawCart(); loadFrequent();
  setTimeout(() => { if (matchMedia('(pointer:fine)').matches) search.focus(); }, 50);
  return root;
}

export function receiptHtml(sale, balance) {
  const shop = C.S.shop;
  return h('div', { class: 'receipt' },
    shop.logo ? h('div', { class: 'c' }, h('img', { src: shop.logo, alt: '', style: 'max-width:60%;max-height:80px' })) : null, h('h3', {}, shop.name), shop.phone ? h('div', { class: 'c' }, 'Tel ' + shop.phone) : null, shop.vatOn && shop.kraPin ? h('div', { class: 'c' }, 'PIN ' + shop.kraPin) : null,
    h('div', { class: 'c' }, h('b', {}, 'SALES RECEIPT')), h('div', { class: 'rl' }, h('span', {}, 'No: ' + sale.no), h('span', {}, dateStr(sale.ts) + ' ' + timeStr(sale.ts))), h('hr'),
    sale.items.map((i) => [h('div', { class: 'rl' }, h('span', {}, i.name), h('span', {}, money(i.qty * i.price))), h('small', {}, i.qty + ' x ' + money(i.price)), (i.serial || i.warrantyUntil) ? h('small', {}, [i.serial && 'Serial ' + i.serial, i.warrantyUntil && 'Warranty to ' + dateStr(i.warrantyUntil)].filter(Boolean).join(', ')) : null]).flat(),
    h('hr'),
    sale.discount ? h('div', { class: 'rl' }, h('span', {}, 'Discount'), h('span', {}, '-' + money(sale.discount))) : null,
    h('div', { class: 'rl tot' }, h('span', {}, 'TOTAL'), h('span', {}, money(sale.total))),
    sale.pay.cash ? h('div', { class: 'rl' }, h('span', {}, 'Paid by Cash'), h('span', {}, money(sale.pay.cash))) : null,
    sale.pay.mpesa ? h('div', { class: 'rl' }, h('span', {}, 'Paid by M-Pesa' + (sale.mpesaRef ? ' ' + sale.mpesaRef : '')), h('span', {}, money(sale.pay.mpesa))) : null,
    sale.pay.card ? h('div', { class: 'rl' }, h('span', {}, 'Paid by Card'), h('span', {}, money(sale.pay.card))) : null,
    sale.pay.cheque ? h('div', { class: 'rl' }, h('span', {}, 'Paid by Cheque' + (sale.refs && sale.refs.cheque ? ' ' + sale.refs.cheque : '')), h('span', {}, money(sale.pay.cheque))) : null,
    sale.pay.bank ? h('div', { class: 'rl' }, h('span', {}, 'Paid by Bank transfer' + (sale.refs && sale.refs.bank ? ' ' + sale.refs.bank : '')), h('span', {}, money(sale.pay.bank))) : null,
    sale.pay.credit ? h('div', { class: 'rl' }, h('span', {}, sale.depositUsed ? 'Paid from deposit' : 'On credit'), h('span', {}, money(sale.pay.credit))) : null,
    shop.vatOn ? C.receiptData(sale).vat.map(([k, v]) => h('div', { class: 'rl' }, h('span', {}, k), h('span', {}, v))) : null,
    balance > 0 ? h('div', { class: 'rl' }, h('span', {}, 'Your balance'), h('span', {}, money(balance))) : null,
    h('hr'), h('div', { class: 'c' }, shop.footer || 'Thank you.'), C.receiptUrl(sale) ? h('div', { class: 'c' }, h('small', {}, C.receiptUrl(sale))) : null);
}

export async function doPrint(sale, balance) {
  const B = window.AndroidBridge; const sh = C.S.shop;
  if (B && B.btPrint && sh.printer) { const w = Number(sh.paper) || 32; const rc = C.receiptData(sale, balance); rc.logoBytes = await logoRaster(sh.logo, w > 40 ? 576 : 384); B.btPrint(sh.printer, toBase64(receiptBytes(rc, w))); toast('Printing...'); return; }
  printReceipt();
}

// Share the receipt as a PDF through the phone's share sheet (WhatsApp, Telegram, SMS, email...). Browsers without it share the text.
export async function shareReceipt(sale, balance) {
  const B = window.AndroidBridge;
  if (B && B.shareReceiptPdf) { if (!B.shareReceiptPdf(JSON.stringify({ ...C.receiptData(sale, balance), logo: C.S.shop.logo || '' }), 'receipt-' + sale.no)) toast('Could not make the PDF'); return; }
  const text = C.receiptText(sale, balance);
  if (navigator.share) { try { await navigator.share({ title: 'Receipt ' + sale.no, text }); } catch (e) { /* cancelled */ } return; }
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
}

export function showReceipt(sale, balance) {
  const rc = receiptHtml(sale, balance);
  const text = C.receiptText(sale, balance);
  const wa = sale.customerPhone ? 'https://wa.me/' + sale.customerPhone + '?text=' + encodeURIComponent(text) : 'https://wa.me/?text=' + encodeURIComponent(text);
  if (C.S.shop.autoPrint && window.AndroidBridge && AndroidBridge.btPrint && C.S.shop.printer) setTimeout(() => doPrint(sale, balance), 300);
  const close = modal(t('Sale complete'), h('div', {}, h('div', { id: 'print-area' }, rc),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: () => doPrint(sale, balance) }, t('Print')),
      h('button', { class: 'btn ghost', onclick: () => shareReceipt(sale, balance) }, t('Share PDF')),
      h('a', { class: 'btn ghost', href: wa, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      h('button', { class: 'btn big-btn', onclick: () => { close(); const q = document.getElementById('q'); if (q && matchMedia('(pointer:fine)').matches) q.focus(); } }, t('New sale')))));
}
