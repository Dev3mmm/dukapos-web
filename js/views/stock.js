import * as C from '../core.js';
import { t } from '../i18n.js';
import * as db from '../db.js';
import { h, money, num, toast, csvParse, csvCell, download } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';
import { openScanner } from '../scan.js';
import { lookupBarcode, searchByName } from '../lookup.js';
import { openSuppliers, openReorder, supplierForm } from './suppliers.js';
import { REASONS, expiring } from '../report.js';
import { photoFromFile, cameraPhoto } from '../photo.js';
import { cropPhoto } from '../crop.js';
import { openVariants } from './variants.js';
import { openLabels } from './labels.js';
import { openInsights } from './insights.js';
import { openQuickFill } from './quickfill.js';

const UNITS = ['pcs', 'tablet', 'capsule', 'ml', 'sachet', 'strip', 'bottle', 'tube', 'kg', 'g', 'litre', 'bag', 'carton', 'pair', 'metre', 'box', 'dozen', 'roll'];
let filter = 'all'; let page = 0; let q = ''; let cat = ''; let group = false; let pageSize = 25; const openFam = new Set();
// Remember where the owner was (filter, search, category, page) so a reload puts them back.
try { const v = JSON.parse(localStorage.getItem('duka.stock') || '{}'); filter = v.filter || filter; page = v.page || 0; q = v.q || ''; cat = v.cat || ''; group = !!v.group; pageSize = [25, 50, 100].includes(v.size) ? v.size : 25; } catch { /* first run */ }
const saveView = () => { try { localStorage.setItem('duka.stock', JSON.stringify({ filter, page, q, cat, group, size: pageSize })); } catch { /* private mode */ } };

export function render() {
  if (window.__stockFilter) { filter = window.__stockFilter; window.__stockFilter = ''; page = 0; }
  const root = h('div', { class: 'stockv' });
  const list = h('div', { class: 'plist' });
  const search = inp({ class: 'search', placeholder: 'Search products', value: q, oninput: (e) => { q = e.target.value; page = 0; draw(); } });
  // Filters. Counts for the "needs fixing" ones help the owner finish setting up the catalogue.
  let withPhoto = new Set();
  const loadPhotos = async () => { try { withPhoto = new Set((await db.all('photos')).filter((r) => r.data).map((r) => r.id)); } catch { withPhoto = new Set(); } draw(); };
  const FILTERS = [['all', t('All'), () => true], ['low', 'Almost finished', (p) => p.stock > 0 && p.stock <= p.minStock], ['out', t('Out'), (p) => p.stock <= 0],
    ['exp', 'Expiring', (p) => expIds().has(p.id)], ['noprice', 'No price', (p) => !(p.price > 0)], ['nocost', 'No cost', (p) => !(p.cost > 0)], ['nophoto', 'No photo', (p) => !withPhoto.has(p.id)], ['nocat', 'No category', (p) => !p.category]];
  const expIds = () => new Set(expiring(60).map((x) => x.p.id));
  const FIX = new Set(['noprice', 'nocost', 'nophoto', 'nocat']);
  const chips = h('div', { class: 'chips scroll' });
  const drawChips = () => chips.replaceChildren(...FILTERS.filter(([k]) => C.can('cost') || (k !== 'nocost')).map(([k, label, fn]) => {
    const n = k === 'all' ? '' : C.S.products.filter(fn).length; if (FIX.has(k) && !n && filter !== k) return null;
    return h('button', { class: 'chip' + (filter === k ? ' on' : ''), onclick: () => { filter = k; page = 0; draw(); } }, label + (n !== '' && (FIX.has(k) || k === 'low' || k === 'out') ? ' (' + n + ')' : ''));
  }).filter(Boolean));
  const catSel = sel([['', 'All categories']], '', { onchange: (e) => { cat = e.target.value; page = 0; draw(); } });
  const groupCb = inp({ type: 'checkbox', checked: group, onchange: (e) => { group = e.target.checked; page = 0; draw(); } });
  const stat = h('div', { class: 'statline' });
  // Categories, case-insensitive ("Arm bushing" and "ARM BUSHING" are one). Key = the most used spelling; count = products.
  const catList = () => { const spell = new Map(); for (const p of C.S.products) { const k = (p.category || '').trim(); if (!k) continue; const lk = k.toLowerCase(); const e = spell.get(lk) || new Map(); e.set(k, (e.get(k) || 0) + 1); spell.set(lk, e); }
    const best = new Map(); for (const [lk, e] of spell) best.set(lk, [...e.entries()].sort((a, b) => b[1] - a[1])[0][0]);
    const m = new Map(); for (const p of C.S.products) { const k = (p.category || '').trim(); const key = k ? best.get(k.toLowerCase()) : ''; m.set(key, (m.get(key) || 0) + 1); } return m; };
  // Tap-to-fill suggestions under a category box (the phone's own drop-down list covered the form, so we draw our own).
  const catChips = (input) => {
    const box = h('div', { class: 'chips', style: 'margin:.3em 0 0' });
    const draw = () => { const w = input.value.trim().toLowerCase(); const list = [...catList().keys()].filter((k) => k && k.toLowerCase() !== w && (!w || k.toLowerCase().includes(w))).sort((a, b) => a.localeCompare(b)).slice(0, 8);
      box.replaceChildren(...list.map((k) => h('button', { class: 'chip', type: 'button', onclick: () => { input.value = k; draw(); } }, k))); };
    input.addEventListener('input', draw); draw(); return box;
  };
  const rowsNow = () => {
    let rows = C.findProducts(q, 5000); if (!q) rows = C.S.products;
    const f = FILTERS.find((x) => x[0] === filter); if (f) rows = rows.filter(f[2]);
    if (cat === '\u0000none') rows = rows.filter((p) => !p.category); else if (cat) rows = rows.filter((p) => (p.category || '').trim().toLowerCase() === cat.toLowerCase());
    return group || cat ? rows.slice().sort((a, b) => (!a.category - !b.category) || (a.category || '').toLowerCase().localeCompare((b.category || '').toLowerCase()) || a.name.localeCompare(b.name)) : rows;
  };

  // Numbered pages with Back and Next, a page-size picker, and a jump to the top of the list when the page changes.
  function pager(total) {
    const pages = Math.ceil(total / pageSize); const go = (n) => { page = Math.max(0, Math.min(pages - 1, n)); draw(); const m = document.getElementById('main'); if (m) m.scrollTop = 0; };
    const nums = []; const near = new Set([0, pages - 1, page - 1, page, page + 1]); let last = -1;
    for (let i = 0; i < pages; i++) { if (!near.has(i)) continue; if (i - last > 1) nums.push(h('span', { class: 'pg-gap' }, '…')); nums.push(h('button', { class: 'pg' + (i === page ? ' on' : ''), 'aria-label': 'Page ' + (i + 1), 'aria-current': i === page ? 'page' : null, onclick: () => go(i) }, String(i + 1))); last = i; }
    const size = sel([['25', '25 per page'], ['50', '50 per page'], ['100', '100 per page']], String(pageSize), { onchange: (e) => { pageSize = Number(e.target.value); page = 0; draw(); } });
    return h('div', { class: 'pager pg-bar' }, h('span', { class: 'pg-info' }, (page * pageSize + 1) + '–' + Math.min(total, page * pageSize + pageSize) + ' of ' + total),
      h('div', { class: 'pg-nums' }, h('button', { class: 'pg', disabled: page === 0, onclick: () => go(page - 1) }, '‹ Back'), ...nums, h('button', { class: 'pg', disabled: page >= pages - 1, onclick: () => go(page + 1) }, 'Next ›')), size);
  }

  function draw() {
    const cats = catList(); const sorted = [...cats.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
    catSel.replaceChildren(h('option', { value: '' }, 'All categories (' + C.S.products.length + ')'), ...sorted.map((k) => h('option', { value: k, selected: k === cat }, k + ' (' + cats.get(k) + ')')), ...(cats.get('') ? [h('option', { value: '\u0000none', selected: cat === '\u0000none' }, 'No category (' + cats.get('') + ')')] : []));
    catSel.value = cat; drawChips();
    const rows = rowsNow();
    const val = C.S.products.reduce((a, p) => a + Math.max(0, p.stock) * p.cost, 0);
    const retail = C.S.products.reduce((a, p) => a + Math.max(0, p.stock) * p.price, 0);
    stat.replaceChildren(h('span', {}, rows.length + ' of ' + C.S.products.length + ' products'), C.can('cost') ? h('span', {}, 'cost ' + money(val) + ' · selling ' + money(retail)) : null);
    // Sizes of one product are shown as one line that opens to its sizes; searching or filtering opens them all.
    const units = []; const seen = new Set();
    for (const p of rows) { if (p.family) { if (seen.has(p.family)) continue; seen.add(p.family); units.push({ fam: p.family, members: rows.filter((x) => x.family === p.family), p }); } else units.push({ p }); }
    const expandAll = !!q || filter !== 'all' || !!cat;
    if (page * pageSize >= units.length) page = Math.max(0, Math.ceil(units.length / pageSize) - 1); saveView();
    const slice = units.slice(page * pageSize, page * pageSize + pageSize); const out = []; let lastCat = null;
    for (const u of slice) {
      const p = u.p;
      if ((group || cat) && (p.category || '').trim().toLowerCase() !== lastCat) { lastCat = (p.category || '').trim().toLowerCase(); out.push(h('div', { class: 'cathead' }, (lastCat ? (sorted.find((k) => k.toLowerCase() === lastCat) || p.category) : 'No category') + ' (' + rows.filter((x) => (x.category || '').trim().toLowerCase() === lastCat).length + ')')); }
      if (!u.fam) { out.push(row(p)); continue; }
      const open = expandAll || openFam.has(u.fam); const all = C.membersOf(u.fam); const prices = all.map((x) => x.price).filter((v) => v > 0);
      out.push(h('div', { class: 'srow fam' }, h('div', { class: 'sinfo' }, h('b', {}, u.fam), h('small', {}, all.length + ' types' + (prices.length ? ' · ' + (Math.min(...prices) === Math.max(...prices) ? money(prices[0]) : money(Math.min(...prices)) + ' to ' + money(Math.max(...prices))) : ''))),
        h('div', { class: 'sright' }, h('small', {}, all.reduce((a, x) => a + Math.max(0, x.stock), 0) + ' in stock')),
        h('div', { class: 'sacts' }, expandAll ? null : h('button', { class: 'btn sm ghost', 'aria-label': 'Show or hide the types', onclick: () => { if (openFam.has(u.fam)) openFam.delete(u.fam); else openFam.add(u.fam); draw(); } }, open ? '\u25B2' : '\u25BC'), C.can('edit') ? h('button', { class: 'btn sm', 'aria-label': 'Edit the types', onclick: () => openVariants({ family: u.fam }, draw) }, '\u270E') : null)));
      if (open) for (const m of u.members) out.push(row(m, true));
    }
    list.replaceChildren(...(units.length > pageSize ? [pager(units.length)] : []), ...(out.length ? out : [h('div', { class: 'empty' }, filter === 'all' && !cat && !q ? 'No products here yet. Tap Add product or Import.' : 'Nothing matches these filters.')]),
      ...(units.length > pageSize ? [pager(units.length)] : []));
  }
  // Put all the products now showing under one category (for example every arm bush under "Arm bushing").
  function bulkCategory(rows) {
    const v = inp({ placeholder: 'e.g. Arm bushing' });
    const close = modal('Set category', h('div', {}, h('p', {}, 'Put these ' + rows.length + ' products under one category:'), field('Category', v), catChips(v),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { let name = v.value.trim(); if (!name) return toast('Type the category'); name = [...catList().keys()].find((k) => k && k.toLowerCase() === name.toLowerCase()) || name; for (const p of rows) { p.category = name; await db.put('products', p); } await C.loadProducts(); close(); draw(); toast(rows.length + ' products now in ' + name); } }, 'Apply'))));
  }
  const expTag = (p) => { const e = C.expiryOf(p); if (!e) return null; const d = Math.ceil((e.expiry - Date.now()) / 864e5); return h('small', { class: e.expired ? 'bad' : d <= 60 ? 'warnx' : '' }, e.expired ? 'EXPIRED ' + new Date(e.expiry).toLocaleDateString('en-KE', { month: 'short', year: 'numeric' }) : 'Expires ' + new Date(e.expiry).toLocaleDateString('en-KE', { month: 'short', year: 'numeric' })); };
  const gapTags = (p) => (FIX.has(filter) ? [!(p.price > 0) && 'no price', !(p.cost > 0) && C.can('cost') && 'no cost', !withPhoto.has(p.id) && 'no photo', !p.category && 'no category'].filter(Boolean).join(', ') : '');
  // One compact line per product: name and details on the left, price and stock in the middle, + (receive stock) and edit on the right. Tapping the name also opens it.
  const row = (p, sub = false) => {
    const st = p.stock <= 0 ? 'out' : p.stock <= p.minStock ? 'low' : '';
    const meta = [p.partNo, p.brand && (p.brand + (p.grade ? ' ' + p.grade : '')), p.barcode, p.category, p.loc && ('Shelf ' + p.loc)].filter(Boolean).join(' · ');
    return h('div', { 'data-i': p.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(), class: 'srow' + (sub ? ' sub' : '') + (st ? ' ' + st : '') },
      h('div', { class: 'sinfo', onclick: () => (C.can('edit') ? edit(p) : receive(p)) }, h('b', {}, p.name), meta ? h('small', {}, meta) : null, p.fits ? h('small', {}, 'Fits: ' + p.fits) : null, gapTags(p) ? h('small', { class: 'bad' }, 'Missing: ' + gapTags(p)) : null, expTag(p)),
      h('div', { class: 'sright' }, h('b', {}, money(p.price)), h('span', { class: 'qty ' + st }, p.stock + ' ' + (p.unit || 'pcs'))),
      h('div', { class: 'sacts' }, h('button', { class: 'btn sm', 'aria-label': 'Add stock', title: 'Add stock', onclick: () => receive(p) }, '+'), C.can('edit') ? h('button', { class: 'btn sm ghost', 'aria-label': 'Edit', title: 'Edit', onclick: () => edit(p) }, '\u270E') : null));
  };

  async function afterReceive(p, res) {
    if (res.notified) toast(res.notified + ' waiting customer(s) texted that ' + p.name + ' is back');
  }
  function receive(p) {
    const packs = C.packsOf(p); const unitName = p.unit || 'pcs';
    const inUnit = sel([['1', unitName], ...packs.map((k) => [String(k.qty), k.name + ' (' + k.qty + ' ' + unitName + ')']), ['set', 'Set (I type how many ' + unitName + ' in one set)']], '1');
    const setSize = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How many ' + unitName + ' in one set? e.g. 2 or 4', hidden: true });
    const mult = () => (inUnit.value === 'set' ? num(setSize.value) : num(inUnit.value)) || 1;
    const qty = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How many' });
    const cost = inp({ type: 'number', inputmode: 'decimal', value: C.can('cost') ? p.cost || '' : '', disabled: !C.can('cost'), placeholder: 'Cost of one (as chosen above)' });
    const note = inp({ placeholder: 'Supplier / note (optional)' });
    const onCredit = inp({ type: 'checkbox' }); const supSel = sel([['', 'Which supplier?'], ...C.S.suppliers.map((x) => [x.id, x.name])], p.supplierId || ''); const dueIn = inp({ type: 'date' });
    const creditBox = C.can('cost') ? h('div', { class: 'card' }, h('label', { class: 'chk' }, onCredit, h('span', {}, 'I have not paid for this yet (add it to what I owe)')), field('Supplier', supSel), field('Pay by (optional)', dueIn)) : null;
    const batch = inp({ placeholder: 'Batch number (optional)' }); const exp = inp({ type: 'month', placeholder: 'Expiry' });
    const live = h('small', {}, '');
    const calc = () => { setSize.hidden = inUnit.value !== 'set'; const m = mult(); live.textContent = num(qty.value) > 0 ? '= ' + (num(qty.value) * m) + ' ' + unitName + ' added to stock' + (num(cost.value) > 0 ? ', cost ' + money(num(cost.value) / m) + ' per ' + unitName : '') : ''; };
    [inUnit, setSize, qty, cost].forEach((e) => e.addEventListener('input', calc));
    const close = modal('Receive ' + p.name, h('div', {}, h('p', {}, 'Now in stock: ' + p.stock + ' ' + unitName), field('Receiving in', h('div', {}, inUnit, setSize)), field('Quantity', qty), field('Cost price of one', cost), live, field('Note', note), creditBox,
      h('div', { class: 'grid2' }, field('Batch no.', batch), field('Expires (month)', exp)),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
        try {
          if (inUnit.value === 'set' && !(num(setSize.value) > 0)) throw new Error('Type how many ' + unitName + ' are in one set'); const m = mult(); const expTs = exp.value ? new Date(exp.value + '-01T00:00:00').setMonth(new Date(exp.value + '-01').getMonth() + 1) - 1 : 0; // end of that month
          const res = await C.receiveStock(p.id, num(qty.value) * m, num(cost.value) > 0 ? num(cost.value) / m : 0, note.value, { batch: batch.value, expiry: expTs });
          if (onCredit.checked) { const total = num(qty.value) * num(cost.value); if (!supSel.value) throw new Error('Choose the supplier you owe'); if (!(total > 0)) throw new Error('Type the cost so we can record what you owe'); await C.addLedgerEntry(supSel.value, { kind: 'bill', amount: total, note: 'Stock: ' + p.name + ' x' + num(qty.value), due: dueIn.value ? new Date(dueIn.value + 'T09:00:00').getTime() : null }); }
          close(); toast(onCredit.checked ? 'Stock updated and added to what you owe' : 'Stock updated'); draw(); afterReceive(p, res);
        } catch (e) { toast(e.message); }
      } }, t('Save')))));
  }
  // A small photo (about 400 px) kept on this phone and sent to the online shop page when you publish. Products sync without it.
  function photoBox(p) {
    const img = h('img', { class: 'pphoto', alt: '', hidden: true }); const file = inp({ type: 'file', accept: 'image/*', hidden: true });
    const show = (data) => { if (data) { img.src = data; img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; } rm.hidden = !data; };
    const use = async (data) => { const c = await cropPhoto(data); data = c || data; p.__photo = data; p.__photoDel = false; show(data); toast('Photo ready. Press Save.'); };
    const rm = h('button', { class: 'btn sm ghost danger', type: 'button', hidden: true, onclick: () => { p.__photo = ''; p.__photoDel = true; show(''); } }, 'Remove photo');
    if (p.id) db.get('photos', p.id).then((r) => { if (r && r.data && !p.__photoDel) show(r.data); });
    file.addEventListener('change', async () => { if (!file.files[0]) return; try { use(await photoFromFile(file.files[0])); } catch (e) { toast(e.message); } file.value = ''; });
    return h('div', {}, img, h('div', { class: 'row wrap' },
      h('button', { class: 'btn sm', type: 'button', onclick: async () => { const d = await cameraPhoto(); if (d) use(d); } }, 'Take photo'),
      h('button', { class: 'btn sm ghost', type: 'button', onclick: () => file.click() }, 'Choose file'), rm, file),
      h('small', {}, 'Shown on your online shop. Kept on this phone, and sent to the shop page each time you publish.'));
  }
  function writeOff(p) {
    const e = C.expiryOf(p); const qty = inp({ type: 'number', inputmode: 'decimal', placeholder: 'How many', value: e && e.expired ? ((p.batches || []).filter((b) => b.expiry < Date.now()).reduce((a, b) => a + b.qty, 0) || '') : '' });
    const why = sel(REASONS, e && e.expired ? 'expired' : 'damaged');
    const close = modal('Write off ' + p.name, h('div', {}, h('p', {}, 'Takes it out of stock and records the loss at cost in the Money reports.'), field('How many (' + (p.unit || 'pcs') + ')', qty), field('Why', why),
      h('div', { class: 'row end' }, h('button', { class: 'btn danger', onclick: async () => {
        const n = num(qty.value); if (!(n > 0)) return toast('Type how many');
        const why2 = why.options[why.selectedIndex].text; const loss = C.can('cost') && p.cost > 0 ? ' About ' + money(n * p.cost) + ' is recorded as a loss.' : '';
        if (!(await confirmBox('Write off ' + n + ' ' + (p.unit || 'pcs') + ' of ' + p.name + ' (' + why2 + ')? Stock goes down from ' + p.stock + ' to ' + Math.max(0, Math.round((p.stock - n) * 1000) / 1000) + '.' + loss + ' This changes your reports and is not for selling. Continue?', 'Yes, write off'))) return;
        try { await C.writeOff(p.id, qty.value, why.value); close(); toast('Written off'); draw(); } catch (er) { toast(er.message); } } }, 'Write off'))));
  }
  function edit(p0) {
    const p = { ...(p0 || { unit: 'pcs', stock: '', minStock: '' }) };
    const f = {
      name: inp({ value: p.name || '', placeholder: 'e.g. Blue Band 500g, T-shirt M red, Cement 50kg' }),
      barcode: inp({ value: p.barcode || '', inputmode: 'numeric', placeholder: 'Scan or type (optional)' }),
      codes: inp({ value: (p.codes || []).join(', '), placeholder: 'Other barcodes of the same item, separated by commas' }),
      category: inp({ value: p.category || '', placeholder: 'e.g. Arm bushing, Brake pads, Rims' }),
      unit: sel([...UNITS, ...(p.unit && !UNITS.includes(p.unit) ? [p.unit] : []), '__other'].map((u) => [u, u === '__other' ? 'Other (type my own)...' : u]), p.unit || 'pcs'),
      price: inp({ type: 'number', inputmode: 'decimal', value: p.price || '' }), price2: inp({ type: 'number', inputmode: 'decimal', value: p.price2 || '', placeholder: 'Trade price (optional)' }), warranty: inp({ type: 'number', inputmode: 'decimal', value: p.warrantyMonths || '', placeholder: 'Months (blank = none)' }),
      cost: inp({ type: 'number', inputmode: 'decimal', value: p.cost || '' }),
      stock: inp({ type: 'number', inputmode: 'decimal', value: p.id ? p.stock : '', disabled: !!p.id }),
      minStock: inp({ type: 'number', inputmode: 'decimal', value: p.minStock === undefined ? '' : p.minStock }),
      vat: sel(Object.entries(C.VAT_NAMES), p.vat || 'B'),
      supplier: sel([['', 'No supplier']].concat(C.S.suppliers.map((x) => [x.id, x.name])), p.supplierId || ''),
      reorder: inp({ type: 'number', inputmode: 'decimal', value: p.reorderQty || '', placeholder: 'e.g. 24' }),
      desc: inp({ value: p.desc || '', maxlength: 300, placeholder: 'Short description for the online shop (optional)' }),
      partNo: inp({ value: p.partNo || '', placeholder: 'e.g. 04465-02220' }), oeNo: inp({ value: p.oeNo || '', placeholder: 'OE / genuine number' }), brand: inp({ value: p.brand || '', placeholder: 'e.g. Toyota, Bosch, TRW' }),
      grade: sel([['', 'Grade (optional)'], ['OE', 'OE / genuine'], ['Aftermarket', 'Aftermarket'], ['Used', 'Used (ex-Japan)'], ['Reconditioned', 'Reconditioned']], p.grade || ''),
      fits: inp({ value: p.fits || '', placeholder: 'e.g. Toyota Corolla 2008-2013; Probox; Fielder' }), loc: inp({ value: p.loc || '', placeholder: 'e.g. A3, back store' }), xref: inp({ value: p.xref || '', placeholder: 'Other part numbers that replace it' }),
      sellBy: sel([['', 'By the piece (1, 2, 3...)'], ['weight', 'By weight or length (customer says how much)']], p.sellBy || ''),
    };
    const unitOwn = inp({ placeholder: 'Type your unit, e.g. heap, bunch, sack, tin', hidden: true, maxlength: 20 });
    f.unit.addEventListener('change', () => { unitOwn.hidden = f.unit.value !== '__other'; if (!unitOwn.hidden) unitOwn.focus(); });
    const unitVal = () => { if (f.unit.value !== '__other') return f.unit.value; const u = unitOwn.value.trim().toLowerCase(); if (!u) throw new Error('Type your unit'); return u; };
    const pk0 = C.packsOf(p); const pk = [0, 1, 2].map((n) => ({ name: inp({ value: pk0[n] ? pk0[n].name : '', placeholder: ['e.g. 2 tabs', 'e.g. strip', 'e.g. box'][n] }), qty: inp({ type: 'number', inputmode: 'decimal', value: pk0[n] ? pk0[n].qty : '', placeholder: 'units' }), price: inp({ type: 'number', inputmode: 'decimal', value: pk0[n] ? pk0[n].price : '', placeholder: 'price' }) }));
    const sc = h('button', { class: 'btn ghost sm', onclick: () => openScanner({ onCode: (c) => { f.barcode.value = c; setTimeout(checkCode, 80); } }) }, t('Scan'));
    // Scan any number of other bar codes of the same item: each one is added to the box, the camera stays open.
    const scMore = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => openScanner({ continuous: true, onCode: (c) => {
      const have = [f.barcode.value.trim(), ...f.codes.value.split(/[\s,;|]+/).map((x) => x.trim())].filter(Boolean);
      if (have.includes(c)) return c + ' is already on this product';
      const other = C.S.products.find((x) => x.id !== p.id && C.codesOf(x).includes(c)); if (other) return c + ' already belongs to ' + other.name;
      if (!f.barcode.value.trim()) { f.barcode.value = c; return 'Main barcode set: ' + c + '. Scan the next one, or close.'; }
      f.codes.value = f.codes.value.trim() ? f.codes.value.trim().replace(/[,;|\s]+$/, '') + ', ' + c : c; return 'Added ' + c + ' (' + (have.length + 1) + ' codes now). Scan the next one, or close.';
    } }) }, 'Scan other codes');
    const sugg = h('div', { class: 'bcnote', hidden: true });
    // Products already in this shop whose name matches what is being typed (all typed words found), with a warning when it is the same name.
    const have = h('div', { class: 'bcnote', hidden: true });
    const showHave = () => {
      have.replaceChildren(); have.hidden = true;
      const ws = f.name.value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); if (!ws.length || ws.join('').length < 2) return;
      const nk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); const me = nk(f.name.value);
      const list = C.S.products.filter((x) => x.id !== p.id && !x.deleted && ws.every((w) => nk(x.name + ' ' + (x.partNo || '')).includes(w))).slice(0, 6); if (!list.length) return;
      have.hidden = false; have.append(h('b', {}, 'Already in your shop'), ...list.map((x) => h('button', { class: 'scan-hit light', type: 'button', onclick: () => { close(); edit(x); } }, h('b', {}, x.name), h('small', {}, (x.category || 'No category') + ' · ' + money(x.price) + ' · ' + x.stock + ' ' + (x.unit || 'pcs') + (nk(x.name) === me ? ' · SAME NAME' : C.similarProducts(f.name.value, '', p.id).includes(x) ? ' · LOOKS THE SAME' : '')))), h('small', {}, 'Tap one to open it and add stock. The same name in the same category cannot be saved twice.'));
    };
    f.name.addEventListener('input', showHave);
    let sTimer;
    f.name.addEventListener('input', () => {
      clearTimeout(sTimer); sugg.hidden = true; sugg.replaceChildren();
      if (p.id || f.barcode.value.trim()) return;
      sTimer = setTimeout(async () => {
        const list = await searchByName(f.name.value); if (!list.length || p.id || f.barcode.value.trim()) return;
        sugg.hidden = false; sugg.append(h('b', {}, 'Is it one of these?'), ...list.slice(0, 5).map((r) => h('button', { class: 'scan-hit light', type: 'button', onclick: () => { f.name.value = r.name; f.barcode.value = r.code; if (r.category && !f.category.value) f.category.value = r.category; sugg.hidden = true; checkCode(); } }, h('b', {}, r.name), h('small', {}, r.code + (r.source ? ' · ' + r.source : '')))), h('small', {}, 'Suggested by free online product databases. Tap one to fill the name and barcode, or keep typing your own.'));
      }, 600);
    });
    const note = h('div', { class: 'bcnote', hidden: true });
    const checkCode = async () => {
      const code = f.barcode.value.trim(); note.hidden = true; note.replaceChildren();
      if (!code) return;
      const ex = C.S.products.find((x) => x.barcode === code && x.id !== p.id);
      if (ex) {
        note.hidden = false;
        note.append(h('b', {}, 'Already in your shop'), h('div', {}, ex.name + ' · ' + money(ex.price) + ' · ' + ex.stock + ' ' + (ex.unit || 'pcs') + ' in stock'),
          h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { close(); edit(ex); } }, 'Open it'), h('button', { class: 'btn sm ghost', onclick: () => { close(); receive(ex); } }, '+ Stock')));
        return;
      }
      if (!p.id && !f.name.value.trim()) {
        const r = await lookupBarcode(code);
        if (r && f.barcode.value.trim() === code && !f.name.value.trim()) {
          note.hidden = false;
          note.append(h('b', {}, 'Found online'), h('div', {}, r.name), h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { f.name.value = r.name; if (r.category && !f.category.value) f.category.value = r.category; note.hidden = true; } }, 'Use this name')),
            h('small', {}, 'Suggested by ' + (r.source || 'an online product database') + '. Check it, then set your own price.'));
        }
      }
    };
    f.barcode.addEventListener('change', checkCode);
    const save = async () => {
      try {
        const nameWas = p.name;
        Object.assign(p, { name: f.name.value, barcode: f.barcode.value, codes: f.codes.value, category: f.category.value, unit: unitVal(), vat: f.vat.value, supplierId: f.supplier.value, reorderQty: f.reorder.value, price: f.price.value, price2: f.price2.value, warrantyMonths: f.warranty.value, cost: C.can('cost') ? f.cost.value : p.cost, minStock: f.minStock.value, sellBy: f.sellBy.value, desc: f.desc.value.trim(), partNo: f.partNo.value, oeNo: f.oeNo.value, brand: f.brand.value, grade: f.grade.value, fits: f.fits.value, loc: f.loc.value, xref: f.xref.value,
          alt: null, packs: pk.filter((k) => k.name.value.trim() && num(k.qty.value) > 0 && num(k.price.value) > 0).map((k) => ({ name: k.name.value.trim(), qty: num(k.qty.value), price: num(k.price.value) })) });
        if (!p.id) p.stock = f.stock.value;
        const alike = C.similarProducts(p.name, p.partNo, p.id);
        if (alike.length && (!p.id || nameWas !== p.name)) {
          const a = alike[0]; const ok = await confirmBox('Warning: "' + p.name + '" looks the same as "' + a.name + '" (' + a.stock + ' ' + (a.unit || 'pcs') + ' in stock, ' + money(a.price) + ')' + (alike.length > 1 ? ' and ' + (alike.length - 1) + ' more' : '') + '. Keying it twice splits your stock. Cancel, then open the one that is already there and add stock to it. Save only if it is truly a different item.', 'Save anyway', 'Cancel', false);
          if (!ok) return;
        }
        let republish = false; const saved = await C.saveProduct(p); if (p.__photo) { await db.put('photos', { id: saved.id, data: p.__photo }); p.__photo = ''; republish = true; } else if (p.__photoDel && p.id) { await db.put('photos', { id: p.id, data: '', deleted: true }); republish = true; } if (republish) import('./online.js').then(async (m) => { if ((await db.getSetting('plan', '')) === 'shop' && (await db.getSetting('onlineUrl', ''))) m.publishShop().catch(() => {}); }).catch(() => {}); close(); loadPhotos(); toast('Saved');
      } catch (e) { toast(e.message); }
    };
    const close = modal(p.id ? 'Edit product' : 'New product', h('div', {},
      h('div', { class: 'pcard' }, h('h4', {}, '1. What is it?'), field(t('Name'), f.name), have, sugg, field('Category', h('div', {}, f.category, catChips(f.category))), field('Barcode (scan or type, optional)', h('div', { class: 'inrow' }, f.barcode, sc)), note),
      h('div', { class: 'pcard' }, h('h4', {}, '2. Price and stock'),
      h('div', { class: 'grid2' }, field('Selling price', f.price), C.can('cost') ? field('Cost price', f.cost) : null),
      h('div', { class: 'grid2' }, field(p.id ? 'In stock (use + Stock or Stock take)' : 'Opening stock', f.stock), field('Unit', h('div', {}, f.unit, unitOwn))),
      field('Warn me when stock is at or below', f.minStock, 'Blank = shop default'),
      ),
      h('details', { open: true }, h('summary', {}, 'Photo and description for the online shop'), photoBox(p), field('Description', f.desc)),
      h('details', { class: 'pmore' }, h('summary', {}, '3. More options (trade price, other barcodes, car fitment, packs, supplier, tax)'),
        field('Other barcodes (same item, different pack or batch)', h('div', { class: 'inrow' }, f.codes, scMore), 'Tap Scan other codes and point the camera at each pack, one after another. Save when done. Any of these codes then sells this same product.'),
      h('div', { class: 'grid2' }, field('Trade price (garages, mechanics)', f.price2), field('Warranty (months)', f.warranty)),
      h('details', { open: !!(p.partNo || p.oeNo || p.brand || p.fits) }, h('summary', {}, 'Spare part details (part number, brand, fits car, shelf)'), h('div', { class: 'grid2' }, field('Part number', f.partNo), field('OE number', f.oeNo)), h('div', { class: 'grid2' }, field('Brand', f.brand), field('Grade', f.grade)), field('Fits (make, model, years)', f.fits), h('div', { class: 'grid2' }, field('Shelf / bin', f.loc), field('Replaces / cross-reference', f.xref))),
      field('How you sell it', f.sellBy, 'Weight or length: the seller types how much (2.5 kg, 3 metres, or "KSh 500 worth"). Price above is then per unit.'),
      h('details', { open: pk.some((k) => k.name.value) }, h('summary', {}, 'Packs and bundles (optional)'), h('p', {}, 'Stock is counted in the unit above (for example one tablet). Add the ways you also sell it: "2 tabs" = 2 units for KSh 10, "strip" = 10 units for KSh 40, "box" = 100 units for KSh 350. The seller taps the pack, or types any loose amount.'), ...pk.map((k) => h('div', { class: 'grid3' }, k.name, k.qty, k.price))),
      field('Supplier', f.supplier), h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => supplierForm(null, (sv) => { f.supplier.append(h('option', { value: sv.id }, sv.name)); f.supplier.value = sv.id; }) }, '+ New supplier')), field('Order this many when low', f.reorder, 'Used when you text the supplier'),
      C.S.shop.vatOn ? field('Tax class', f.vat, 'B 16% is standard. Use A for exempt items such as unprocessed foods, E 8% for fuel.') : null,
      ),
      h('div', { class: 'row end savebar' },
        p.id ? h('button', { class: 'btn danger ghost', onclick: async () => { if (await confirmBox('Delete ' + p.name + '? It goes to the Recycle bin (Stock, three dots menu) and you can bring it back with its sales history.', 'Delete')) { await C.deleteProduct(p.id); close(); draw(); } } }, t('Delete')) : null,
        p.id && p.stock > 0 ? h('button', { class: 'btn ghost', onclick: () => { close(); writeOff(p); } }, 'Write off') : null,
        p.id ? h('button', { class: 'btn ghost', onclick: () => { close(); openVariants(p.family ? { family: p.family } : p, draw); } }, 'Other types / sizes...') : null,
        p.id ? h('button', { class: 'btn ghost', onclick: () => { close(); edit({ ...p, id: undefined, barcode: '', codes: [], name: p.name + ' (variant)', stock: '' }); } }, 'Copy as separate product') : null,
        h('button', { class: 'btn', onclick: save }, t('Save')))));
  }

  // Search box + list; calls onPick with the product tapped.
  function pickProduct(title, onPick) {
    const q = inp({ class: 'search', placeholder: 'Type the product name or part number' }); const list = h('div', {});
    const close = modal(title, h('div', {}, q, list));
    const drawList = () => list.replaceChildren(...C.findProducts(q.value, 12).map((p) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, p.name), h('small', {}, [p.partNo, p.brand, p.barcode].filter(Boolean).join(' · '))), h('div', { class: 'pact' }, h('button', { class: 'btn sm', onclick: () => { close(); onPick(p); } }, 'This one')))));
    q.addEventListener('input', drawList); drawList();
  }
  function scanReceive() {
    openScanner({ continuous: false, onCode: (code) => {
      const hit = C.findProducts(code, 2);
      if (hit.length === 1) setTimeout(() => receive(hit[0]), 50);
      else setTimeout(async () => {
        if (C.S.products.length && await confirmBox('New barcode ' + code + '. Is it another pack of a product you already have (same item, different bar code)?', 'Yes, pick the product', 'No, new product', false)) pickProduct('Which product is barcode ' + code + '?', async (p) => { try { await C.addBarcode(p, code); toast('Saved. ' + code + ' now sells ' + p.name); draw(); receive(C.S.byId.get(p.id) || p); } catch (e) { toast(e.message, 4000); } });
        else { toast('New barcode, create the product'); edit({ barcode: code, unit: 'pcs' }); }
      }, 50);
    } });
  }
  function stockTake() {
    const p = C.S.products; if (!p.length) return toast('No products');
    const rowFor = new Map();
    const box = h('div', { class: 'take' }, h('p', {}, 'Type the real counted quantity. Only changed rows are saved.'),
      ...p.map((x) => { const r = h('div', { class: 'trow' }, h('span', {}, x.name), h('small', {}, 'system ' + x.stock), inp({ type: 'number', inputmode: 'decimal', 'data-id': x.id, placeholder: String(x.stock) })); rowFor.set(x.id, r); return r; }));
    // Search hides rows instead of rebuilding them, so counts already typed are kept.
    const find = inp({ class: 'search', placeholder: 'Search a product to count (name, part no, barcode)', oninput: () => {
      const w = find.value.trim(); const ok = w ? new Set(C.findProducts(w, 100000).map((x) => x.id)) : null;
      for (const [id, r] of rowFor) r.style.display = !ok || ok.has(id) ? '' : 'none';
    } });
    const close = modal(t('Stock take'), h('div', {}, find, box, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      let n = 0; for (const i of box.querySelectorAll('input')) { if (i.value !== '') { const pr = C.S.byId.get(i.dataset.id); if (num(i.value) !== pr.stock) { await C.adjustStock(pr.id, i.value); n++; } } }
      close(); draw(); toast(n + ' product(s) corrected');
    } }, 'Save counts'))), { wide: true });
  }
  async function importCsv() {
    const f = h('input', { type: 'file', accept: '.csv,text/csv', onchange: async () => {
      const txt = await f.files[0].text(); const rows = csvParse(txt); if (rows.length < 2) return toast('File is empty');
      const head = rows[0].map((x) => x.trim().toLowerCase());
      const col = (...names) => head.findIndex((x) => names.includes(x));
      const ix = { name: col('name', 'product', 'item'), barcode: col('barcode', 'code'), price: col('price', 'selling price', 'sell'), cost: col('cost', 'buying price', 'cost price'), stock: col('stock', 'qty', 'quantity'), category: col('category'), unit: col('unit'), codes: col('other barcodes', 'barcodes'), family: col('family', 'product family', 'group'), variant: col('size', 'variant', 'type'), partNo: col('part no', 'part number', 'partno', 'part'), oeNo: col('oe no', 'oe number', 'oe'), brand: col('brand', 'make'), grade: col('grade'), fits: col('fits', 'fitment', 'vehicle'), loc: col('shelf', 'location', 'bin'), xref: col('replaces', 'cross reference', 'xref') };
      if (ix.name < 0 && ix.family < 0) return toast('Need a "name" column');
      let ok = 0, bad = 0;
      for (const r of rows.slice(1)) { try { await C.saveProduct({ __allowDup: true, name: (ix.name >= 0 && r[ix.name]) || ((ix.family >= 0 ? r[ix.family] : '') + ' ' + (ix.variant >= 0 ? r[ix.variant] : '')).trim(), family: ix.family >= 0 ? r[ix.family] : '', variant: ix.variant >= 0 ? r[ix.variant] : '', barcode: ix.barcode >= 0 ? r[ix.barcode] : '', price: ix.price >= 0 ? r[ix.price] : 0, cost: ix.cost >= 0 ? r[ix.cost] : 0, stock: ix.stock >= 0 ? r[ix.stock] : 0, category: ix.category >= 0 ? r[ix.category] : '', unit: ix.unit >= 0 ? r[ix.unit] || 'pcs' : 'pcs', ...Object.fromEntries(['codes', 'partNo', 'oeNo', 'brand', 'grade', 'fits', 'loc', 'xref'].map((k) => [k, ix[k] >= 0 ? r[ix[k]] : ''])) }); ok++; } catch { bad++; } }
      toast(ok + ' imported' + (bad ? ', ' + bad + ' skipped (duplicate barcode or no name)' : '')); draw();
    } }); f.click();
  }
  function exportCsv() {
    const rows = [['name', 'barcode', 'price', 'cost', 'stock', 'category', 'unit', 'part no', 'oe no', 'brand', 'grade', 'fits', 'shelf', 'replaces', 'other barcodes', 'family', 'size']].concat(C.S.products.map((p) => [p.name, p.barcode, p.price, p.cost, p.stock, p.category || '', p.unit || 'pcs', p.partNo || '', p.oeNo || '', p.brand || '', p.grade || '', p.fits || '', p.loc || '', p.xref || '', (p.codes || []).join('|'), p.family || '', p.variant || '']));
    download('products.csv', rows.map((r) => r.map(csvCell).join(',')).join('\n'), 'text/csv');
  }

  // Deleted products wait here: restore one with a tap, or remove it for good from this list.
  async function recycleBin() {
    const body = h('div', {}); let close;
    const drawBin = async () => {
      const list = await C.deletedProducts();
      body.replaceChildren(h('p', {}, h('small', {}, 'Deleted products are kept here with their sales history, stock moves and photo. Restore brings one back as it was.')),
        ...(list.length ? list.map((p) => h('div', { class: 'srow' }, h('div', { class: 'sinfo' }, h('b', {}, p.name), h('small', {}, [p.category, 'deleted ' + new Date(p.deletedAt || p.updatedAt || Date.now()).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' }) + (p.deletedBy ? ' by ' + p.deletedBy : '')].filter(Boolean).join(' · '))),
          h('div', { class: 'sright' }, h('b', {}, money(p.price)), h('span', { class: 'qty' }, p.stock + ' ' + (p.unit || 'pcs'))),
          h('div', { class: 'sacts' }, h('button', { class: 'btn sm', onclick: async () => { try { await C.restoreProduct(p.id); toast(p.name + ' is back'); drawBin(); loadPhotos(); } catch (e) { toast(e.message, 5000); } } }, 'Restore'),
            h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Remove ' + p.name + ' for good? It will no longer appear here. Past sales stay in the reports.', 'Remove for good')) { await C.purgeProduct(p.id); drawBin(); } } }, '\u2715')))) : [h('div', { class: 'empty' }, 'The recycle bin is empty.')]));
    };
    close = modal('Recycle bin', body, { wide: true }); drawBin();
  }
  // Everything that is not a daily action lives in one menu, so the list starts high on a small screen.
  function menu() {
    const items = [];
    const go = (fn) => () => { close(); fn(); };
    if (C.can('edit')) items.push(['Add a product with types or sizes (brands, models)', () => openVariants(null, draw)]);
    if (C.can('edit')) items.unshift(['Quick fill: type prices and counts for the ' + rowsNow().length + ' products now showing', () => openQuickFill(rowsNow(), () => { loadPhotos(); })]);
    items.push(['Scan to receive stock', scanReceive], ['Reorder low stock' + (C.lowStock().length ? ' (' + C.lowStock().length + ')' : ''), () => openReorder()], ['Suppliers', () => openSuppliers(() => draw())]);
    if (C.can('edit')) items.push(['Stock take (count the shelves)', stockTake], ['Set one category for the ' + rowsNow().length + ' products now showing', () => bulkCategory(rowsNow())], ['Import from CSV', importCsv]);
    if (C.can('edit')) items.push(['Print barcode labels for the products now showing', () => openLabels(rowsNow())]);
    if (C.can('cost')) items.push(['Insights: best sellers, sleeping stock, profit by category', openInsights]);
    if (C.can('edit')) items.push(['Recycle bin (deleted products)', recycleBin]);
    items.push(['Export to CSV', exportCsv]);
    const close = modal('Stock', h('div', { class: 'menu' }, items.map(([label, fn]) => h('button', { class: 'btn ghost', onclick: go(fn) }, label))));
  }
  root.append(
    h('div', { class: 'stbar' }, search, C.can('edit') ? h('button', { class: 'btn', onclick: () => edit() }, '+ Add') : null, h('button', { class: 'btn ghost', 'aria-label': 'More stock actions', onclick: menu }, '\u22EF')),
    chips,
    h('div', { class: 'catrow' }, catSel, h('label', { class: 'chk' }, groupCb, h('span', {}, 'Group'))),
    stat, list);
  loadPhotos();
  draw();
  return root;
}
