// One product that comes in several sizes or types (carb cleaner 200 / 250 / 450 ml, nut M8 / M10 / M12, spanner 10 / 12 / 14 mm).
// Each size is a real product underneath (its own price, cost, stock, barcodes and photo, so sales, receipts and the online shop all just work);
// they share a family name and are shown and edited together as one.
import * as C from '../core.js';
import * as db from '../db.js';
import { h, num, toast } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';
import { openScanner } from '../scan.js';
import { photoFromFile, cameraPhoto } from '../photo.js';
import { cropPhoto } from '../crop.js';

const UNITS = ['pcs', 'ml', 'litre', 'kg', 'g', 'metre', 'pair', 'box', 'bag', 'carton', 'dozen', 'roll'];
const fullName = (fam, label) => (fam + ' ' + label).trim();

// seed = null (new), a product (turn it into sizes), or { family } (edit an existing family)
export async function openVariants(seed, onDone) {
  let fam = ''; let rows = []; let category = ''; let unit = 'pcs';
  const mk = (p) => ({ id: p ? p.id : '', label: p ? (p.variant || '') : '', price: p ? p.price || '' : '', cost: p ? p.cost || '' : '', stock: p ? p.stock : '', barcode: p ? p.barcode || '' : '', codes: p ? (p.codes || []).join(', ') : '', __photo: '', __had: false, keep: p });
  if (seed && seed.family) { fam = seed.family; const mem = C.membersOf(fam); rows = mem.map(mk); if (mem[0]) { category = mem[0].category || ''; unit = mem[0].unit || 'pcs'; } }
  else if (seed && seed.id) { fam = seed.family || seed.name; category = seed.category || ''; unit = seed.unit || 'pcs'; rows = seed.family ? C.membersOf(seed.family).map(mk) : [mk(seed)]; }
  for (const r of rows) if (r.id) { const ph = await db.get('photos', r.id); r.__had = !!(ph && ph.data); r.__cur = ph && ph.data ? ph.data : ''; }
  const removed = [];

  const famIn = inp({ value: fam, placeholder: 'e.g. Carb cleaner, Wheel nut, Spanner' });
  const catIn = inp({ value: category, placeholder: 'e.g. Cleaners, Nuts, Tools' });
  const unitSel = sel(UNITS.map((u) => [u, u]), unit);
  const quick = inp({ placeholder: 'e.g. 200ml, 250ml, 450ml   or   M8, M10, M12   or   10mm, 12mm, 14mm' });
  const list = h('div', {});

  const rowCard = (r) => {
    const f = { label: inp({ value: r.label, placeholder: 'Size, e.g. 250ml' }), price: inp({ type: 'number', inputmode: 'decimal', value: r.price, placeholder: 'Selling price' }), cost: C.can('cost') ? inp({ type: 'number', inputmode: 'decimal', value: r.cost, placeholder: 'Cost price' }) : null,
      stock: inp({ type: 'number', inputmode: 'decimal', value: r.stock, placeholder: r.id ? '' : 'Opening stock', disabled: !!r.id }), barcode: inp({ value: r.barcode, placeholder: 'Barcode (scan or type)' }), codes: inp({ value: r.codes, placeholder: 'Other barcodes of this size, commas' }) };
    const sync = () => { r.label = f.label.value; r.price = f.price.value; if (f.cost) r.cost = f.cost.value; if (!r.id) r.stock = f.stock.value; r.barcode = f.barcode.value; r.codes = f.codes.value; };
    for (const k of Object.keys(f)) if (f[k]) f[k].addEventListener('input', sync);
    const img = h('img', { class: 'pphoto', alt: '', style: 'max-height:64px;max-width:90px', hidden: !(r.__photo || r.__cur) }); if (r.__photo || r.__cur) img.src = r.__photo || r.__cur;
    const setPhoto = async (data) => { const c = await cropPhoto(data); r.__photo = c || data; img.src = r.__photo; img.hidden = false; };
    const file = inp({ type: 'file', accept: 'image/*', hidden: true }); file.addEventListener('change', async () => { if (!file.files[0]) return; try { await setPhoto(await photoFromFile(file.files[0])); } catch (e) { toast(e.message); } file.value = ''; });
    const sc = h('button', { class: 'btn ghost sm', type: 'button', onclick: () => openScanner({ onCode: (c) => { f.barcode.value = c; sync(); } }) }, 'Scan');
    return h('div', { class: 'card' },
      h('div', { class: 'grid2' }, field('Size', f.label), field('Selling price', f.price)),
      h('div', { class: 'grid2' }, f.cost ? field('Cost price', f.cost) : null, field(r.id ? 'In stock (use + Stock to change)' : 'Opening stock', f.stock)),
      field('Barcode', h('div', { class: 'inrow' }, f.barcode, sc)), field('Other barcodes', f.codes),
      h('div', { class: 'row wrap' }, img, h('button', { class: 'btn sm', type: 'button', onclick: async () => { const d = await cameraPhoto(); if (d) await setPhoto(d); } }, 'Take photo'), h('button', { class: 'btn sm ghost', type: 'button', onclick: () => file.click() }, 'Choose file'), file,
        h('button', { class: 'btn sm ghost danger', type: 'button', onclick: () => { if (r.id) removed.push(r); rows.splice(rows.indexOf(r), 1); draw(); } }, 'Remove this size')));
  };
  const draw = () => list.replaceChildren(...(rows.length ? rows.map(rowCard) : [h('div', { class: 'empty' }, 'No sizes yet. Type them in the box above, or tap + Add a size.')]));
  const addLabels = () => {
    const have = new Set(rows.map((r) => r.label.trim().toLowerCase()));
    for (const t of quick.value.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)) if (!have.has(t.toLowerCase())) { rows.push(mk(null)); rows[rows.length - 1].label = t; have.add(t.toLowerCase()); }
    quick.value = ''; draw();
  };

  const save = async () => {
    const name = famIn.value.trim(); if (!name) return toast('Type the product name, e.g. Carb cleaner');
    if (!rows.length) return toast('Add at least one size');
    const labels = rows.map((r) => r.label.trim().toLowerCase()); if (labels.some((l) => !l)) return toast('Every size needs a name, e.g. 250ml');
    if (new Set(labels).size !== labels.length) return toast('Two sizes have the same name');
    if (removed.length && !(await confirmBox('Delete ' + removed.length + ' size' + (removed.length === 1 ? '' : 's') + ' (' + removed.map((r) => r.label).join(', ') + ')? Past sales stay in the reports.', 'Delete'))) return;
    let republish = false;
    try {
      for (const r of removed) { await C.deleteProduct(r.id); }
      for (const r of rows) {
        const base = r.keep ? { ...C.S.byId.get(r.id) } : { unit: unitSel.value };
        const p = Object.assign(base, { family: name, variant: r.label.trim(), name: fullName(name, r.label.trim()), category: catIn.value, unit: unitSel.value, price: r.price, codes: r.codes, barcode: r.barcode });
        if (C.can('cost')) p.cost = r.cost; if (!r.id) p.stock = r.stock;
        let saved; try { saved = await C.saveProduct(p); } catch (e) { throw new Error(r.label + ': ' + e.message); }
        r.id = saved.id; r.keep = saved;
        if (r.__photo) { await db.putRaw('photos', { id: saved.id, data: r.__photo }); r.__photo = ''; republish = true; }
      }
    } catch (e) { toast(e.message, 4500); return; }
    close();
    if (republish || removed.length) import('./online.js').then(async (m) => { if ((await db.getSetting('plan', '')) === 'shop' && (await db.getSetting('onlineUrl', ''))) m.publishShop().catch(() => {}); }).catch(() => {});
    toast('Saved ' + rows.length + ' size' + (rows.length === 1 ? '' : 's') + ' of ' + name); onDone && onDone();
  };

  const close = modal('Sizes of one product', h('div', {},
    h('p', {}, h('small', {}, 'One product, several sizes or types. Each size has its own price, stock, barcode and photo. Customers see them together.')),
    h('div', { class: 'grid2' }, field('Product name', famIn), field('Category', catIn)), field('Counted in', unitSel),
    field('Add sizes quickly (separate with commas)', h('div', { class: 'inrow' }, quick, h('button', { class: 'btn sm', type: 'button', onclick: addLabels }, 'Add'))),
    list, h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { rows.push(mk(null)); draw(); } }, '+ Add a size')),
    h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', onclick: save }, 'Save all sizes'))), { wide: true });
  quick.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addLabels(); } });
  draw();
}
