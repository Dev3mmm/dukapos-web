import * as C from '../core.js';
import { t } from '../i18n.js';
import * as db from '../db.js';
import { h, money, num, toast, csvParse, csvCell, download } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';
import { openScanner } from '../scan.js';
import { lookupBarcode, searchByName } from '../lookup.js';
import { openSuppliers, openReorder, supplierForm } from './suppliers.js';

const UNITS = ['pcs', 'kg', 'g', 'litre', 'bag', 'carton', 'pair', 'metre', 'box', 'dozen', 'roll'];
let filter = 'all'; let page = 0; let q = '';

export function render() {
  if (window.__stockFilter) { filter = window.__stockFilter; window.__stockFilter = ''; page = 0; }
  const root = h('div', { class: 'stockv' });
  const list = h('div', { class: 'plist' });
  const search = inp({ class: 'search', placeholder: 'Search products', value: q, oninput: (e) => { q = e.target.value; page = 0; draw(); } });
  const chips = h('div', { class: 'chips' }, [['all', t('All')], ['low', t('Low')], ['out', t('Out')]].map(([k, t]) => h('button', { class: 'chip' + (filter === k ? ' on' : ''), 'data-k': k, onclick: () => { filter = k; page = 0; chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.k === k)); draw(); } }, t)));
  const stat = h('div', { class: 'statline' });

  function draw() {
    let rows = C.findProducts(q, 5000);
    if (!q) rows = C.S.products;
    if (filter === 'low') rows = rows.filter((p) => p.stock > 0 && p.stock <= p.minStock);
    if (filter === 'out') rows = rows.filter((p) => p.stock <= 0);
    const val = C.S.products.reduce((a, p) => a + Math.max(0, p.stock) * p.cost, 0);
    const retail = C.S.products.reduce((a, p) => a + Math.max(0, p.stock) * p.price, 0);
    stat.replaceChildren(h('span', {}, C.S.products.length + ' products'), h('span', {}, C.can('cost') ? 'Stock at cost ' + money(val) : ''), h('span', {}, C.can('cost') ? 'at selling ' + money(retail) : ''));
    const slice = rows.slice(page * 40, page * 40 + 40);
    list.replaceChildren(...(slice.length ? slice.map(row) : [h('div', { class: 'empty' }, 'No products here yet. Tap Add product or Import.')]),
      rows.length > 40 ? h('div', { class: 'pager' },
        h('button', { class: 'btn ghost', disabled: page === 0, onclick: () => { page--; draw(); } }, 'Back'),
        h('span', {}, (page * 40 + 1) + '-' + Math.min(rows.length, page * 40 + 40) + ' of ' + rows.length),
        h('button', { class: 'btn ghost', disabled: (page + 1) * 40 >= rows.length, onclick: () => { page++; draw(); } }, 'Next')) : null);
  }
  const row = (p) => h('div', { class: 'prow' + (p.stock <= 0 ? ' out' : p.stock <= p.minStock ? ' low' : '') },
    h('div', { class: 'pmain' }, h('b', {}, p.name), h('small', {}, [p.barcode, p.category].filter(Boolean).join(' · '))),
    h('div', { class: 'pnum' }, h('b', {}, money(p.price)), h('small', {}, p.stock + ' ' + (p.unit || 'pcs'))),
    h('div', { class: 'pact' },
      h('button', { class: 'btn sm', onclick: () => receive(p) }, t('+ Stock')),
      C.can('edit') ? h('button', { class: 'btn sm ghost', onclick: () => edit(p) }, t('Edit')) : null));

  async function afterReceive(p, res) {
    if (res.restocked && res.waiting.length) {
      const ask = await confirmBox(res.waiting.length + ' customer(s) asked for ' + p.name + '. Send them an SMS that it is back?', 'Send SMS');
      if (ask) { const n = await C.notifyWaiters(p.id); C.flushOutbox(); toast(n + ' SMS queued'); }
    }
  }
  function receive(p) {
    const qty = inp({ type: 'number', inputmode: 'decimal', placeholder: 'Quantity received' });
    const cost = inp({ type: 'number', inputmode: 'decimal', value: C.can('cost') ? p.cost || '' : '', disabled: !C.can('cost') });
    const note = inp({ placeholder: 'Supplier / note (optional)' });
    const close = modal('Receive ' + p.name, h('div', {}, h('p', {}, 'Now in stock: ' + p.stock + ' ' + (p.unit || 'pcs')), field('Quantity', qty), field('Cost per unit (KSh)', cost), field('Note', note),
      h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
        try { const res = await C.receiveStock(p.id, qty.value, cost.value, note.value); close(); toast('Stock updated'); draw(); afterReceive(p, res); } catch (e) { toast(e.message); }
      } }, t('Save')))));
  }
  function edit(p0) {
    const p = { ...(p0 || { unit: 'pcs', stock: '', minStock: '' }) };
    const f = {
      name: inp({ value: p.name || '', placeholder: 'e.g. Blue Band 500g, T-shirt M red, Cement 50kg' }),
      barcode: inp({ value: p.barcode || '', inputmode: 'numeric', placeholder: 'Scan or type (optional)' }),
      category: inp({ value: p.category || '', placeholder: 'e.g. Foods, Paint, Cement' }),
      unit: sel(UNITS.map((u) => [u, u]), p.unit || 'pcs'),
      price: inp({ type: 'number', inputmode: 'decimal', value: p.price || '' }),
      cost: inp({ type: 'number', inputmode: 'decimal', value: p.cost || '' }),
      stock: inp({ type: 'number', inputmode: 'decimal', value: p.id ? p.stock : '', disabled: !!p.id }),
      minStock: inp({ type: 'number', inputmode: 'decimal', value: p.minStock === undefined ? '' : p.minStock }),
      vat: sel(Object.entries(C.VAT_NAMES), p.vat || 'B'),
      supplier: sel([['', 'No supplier']].concat(C.S.suppliers.map((x) => [x.id, x.name])), p.supplierId || ''),
      reorder: inp({ type: 'number', inputmode: 'decimal', value: p.reorderQty || '', placeholder: 'e.g. 24' }),
      sellBy: sel([['', 'By the piece (1, 2, 3...)'], ['weight', 'By weight or length (customer says how much)']], p.sellBy || ''),
      packName: inp({ value: p.alt ? p.alt.name : '', placeholder: 'e.g. bag, carton, roll' }),
      packQty: inp({ type: 'number', inputmode: 'decimal', value: p.alt ? p.alt.qty : '', placeholder: 'units in one pack, e.g. 25' }),
      packPrice: inp({ type: 'number', inputmode: 'decimal', value: p.alt ? p.alt.price : '', placeholder: 'price of one pack' }),
    };
    const sc = h('button', { class: 'btn ghost sm', onclick: () => openScanner({ onCode: (c) => { f.barcode.value = c; setTimeout(checkCode, 80); } }) }, t('Scan'));
    const sugg = h('div', { class: 'bcnote', hidden: true });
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
        Object.assign(p, { name: f.name.value, barcode: f.barcode.value, category: f.category.value, unit: f.unit.value, vat: f.vat.value, supplierId: f.supplier.value, reorderQty: f.reorder.value, price: f.price.value, cost: f.cost.value, minStock: f.minStock.value, sellBy: f.sellBy.value,
          alt: f.packName.value.trim() && num(f.packQty.value) > 0 && num(f.packPrice.value) > 0 ? { name: f.packName.value.trim(), qty: num(f.packQty.value), price: num(f.packPrice.value) } : null });
        if (!p.id) p.stock = f.stock.value;
        await C.saveProduct(p); close(); draw(); toast('Saved');
      } catch (e) { toast(e.message); }
    };
    const close = modal(p.id ? 'Edit product' : 'New product', h('div', {},
      field(t('Name'), f.name), sugg, h('div', { class: 'grid2' }, field('Barcode', h('div', { class: 'inrow' }, f.barcode, sc)), field('Category', f.category)), note,
      h('div', { class: 'grid2' }, field('Selling price', f.price), field('Cost price', f.cost)),
      h('div', { class: 'grid2' }, field(p.id ? 'In stock (use + Stock or Stock take)' : 'Opening stock', f.stock), field('Unit', f.unit)),
      field('How you sell it', f.sellBy, 'Weight or length: the seller types how much (2.5 kg, 3 metres, or "KSh 500 worth"). Price above is then per unit.'),
      h('details', {}, h('summary', {}, 'Also sold as a pack (optional)'), h('p', {}, 'For example nails: price per kg above, plus a 25 kg bag. Stock is always counted in the unit above.'), h('div', { class: 'grid2' }, field('Pack name', f.packName), field('Units in one pack', f.packQty)), field('Price of one pack', f.packPrice)),
      field('Warn me when stock is at or below', f.minStock, 'Blank = shop default'),
      field('Supplier', f.supplier), h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => supplierForm(null, (sv) => { f.supplier.append(h('option', { value: sv.id }, sv.name)); f.supplier.value = sv.id; }) }, '+ New supplier')), field('Order this many when low', f.reorder, 'Used when you text the supplier'),
      C.S.shop.vatOn ? field('Tax class', f.vat, 'B 16% is standard. Use A for exempt items such as unprocessed foods, E 8% for fuel.') : null,
      h('div', { class: 'row end' },
        p.id ? h('button', { class: 'btn danger ghost', onclick: async () => { if (await confirmBox('Delete ' + p.name + '?')) { await C.deleteProduct(p.id); close(); draw(); } } }, t('Delete')) : null,
        p.id ? h('button', { class: 'btn ghost', onclick: () => { close(); edit({ ...p, id: undefined, barcode: '', name: p.name + ' (variant)', stock: '' }); } }, 'Copy as variant') : null,
        h('button', { class: 'btn', onclick: save }, t('Save')))));
  }

  function scanReceive() {
    openScanner({ continuous: false, onCode: (code) => {
      const hit = C.findProducts(code, 2);
      if (hit.length === 1) setTimeout(() => receive(hit[0]), 50);
      else { toast('New barcode, create the product'); setTimeout(() => edit({ barcode: code, unit: 'pcs' }), 50); }
    } });
  }
  function stockTake() {
    const p = C.S.products; if (!p.length) return toast('No products');
    const box = h('div', { class: 'take' }, h('p', {}, 'Type the real counted quantity. Only changed rows are saved.'),
      ...p.map((x) => h('div', { class: 'trow' }, h('span', {}, x.name), h('small', {}, 'system ' + x.stock), inp({ type: 'number', inputmode: 'decimal', 'data-id': x.id, placeholder: String(x.stock) }))));
    const close = modal(t('Stock take'), h('div', {}, box, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      let n = 0; for (const i of box.querySelectorAll('input')) { if (i.value !== '') { const pr = C.S.byId.get(i.dataset.id); if (num(i.value) !== pr.stock) { await C.adjustStock(pr.id, i.value); n++; } } }
      close(); draw(); toast(n + ' product(s) corrected');
    } }, 'Save counts'))), { wide: true });
  }
  async function importCsv() {
    const f = h('input', { type: 'file', accept: '.csv,text/csv', onchange: async () => {
      const txt = await f.files[0].text(); const rows = csvParse(txt); if (rows.length < 2) return toast('File is empty');
      const head = rows[0].map((x) => x.trim().toLowerCase());
      const col = (...names) => head.findIndex((x) => names.includes(x));
      const ix = { name: col('name', 'product', 'item'), barcode: col('barcode', 'code'), price: col('price', 'selling price', 'sell'), cost: col('cost', 'buying price', 'cost price'), stock: col('stock', 'qty', 'quantity'), category: col('category'), unit: col('unit') };
      if (ix.name < 0) return toast('Need a "name" column');
      let ok = 0, bad = 0;
      for (const r of rows.slice(1)) { try { await C.saveProduct({ name: r[ix.name], barcode: ix.barcode >= 0 ? r[ix.barcode] : '', price: ix.price >= 0 ? r[ix.price] : 0, cost: ix.cost >= 0 ? r[ix.cost] : 0, stock: ix.stock >= 0 ? r[ix.stock] : 0, category: ix.category >= 0 ? r[ix.category] : '', unit: ix.unit >= 0 ? r[ix.unit] || 'pcs' : 'pcs' }); ok++; } catch { bad++; } }
      toast(ok + ' imported' + (bad ? ', ' + bad + ' skipped (duplicate barcode or no name)' : '')); draw();
    } }); f.click();
  }
  function exportCsv() {
    const rows = [['name', 'barcode', 'price', 'cost', 'stock', 'category', 'unit']].concat(C.S.products.map((p) => [p.name, p.barcode, p.price, p.cost, p.stock, p.category || '', p.unit || 'pcs']));
    download('products.csv', rows.map((r) => r.map(csvCell).join(',')).join('\n'), 'text/csv');
  }

  root.append(
    h('div', { class: 'toolbar' }, search, C.can('edit') ? h('button', { class: 'btn', onclick: () => edit() }, t('+ Add product')) : null),
    h('div', { class: 'toolbar wrap' }, chips,
      h('button', { class: 'btn ghost sm', onclick: scanReceive }, t('Scan to receive')),
      h('button', { class: 'btn ghost sm', onclick: () => openReorder() }, 'Reorder' + (C.lowStock().length ? ' (' + C.lowStock().length + ')' : '')),
      h('button', { class: 'btn ghost sm', onclick: () => openSuppliers(() => draw()) }, 'Suppliers'),
      C.can('edit') ? h('button', { class: 'btn ghost sm', onclick: stockTake }, t('Stock take')) : null,
      C.can('edit') ? h('button', { class: 'btn ghost sm', onclick: importCsv }, t('Import CSV')) : null,
      h('button', { class: 'btn ghost sm', onclick: exportCsv }, t('Export'))),
    stat, list);
  draw();
  return root;
}
