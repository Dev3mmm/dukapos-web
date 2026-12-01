// Barcode labels for the shelf and the bag. Parts often arrive without a barcode: give each one its own (a valid EAN-13 that any scanner reads),
// then print sticker labels with the name, barcode and price from the phone's print / PDF service.
import * as C from '../core.js';
import * as db from '../db.js';
import { h, money, num, toast, printDocument } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const Rr = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PAR = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export const eanCheck = (d12) => { let s = 0; for (let i = 0; i < 12; i++) s += Number(d12[i]) * (i % 2 ? 3 : 1); return String((10 - (s % 10)) % 10); };
// A barcode we can draw: 13 digits with a right check digit, or 12 digits (UPC-A = EAN-13 with a leading 0).
export const drawable = (code) => { const c = String(code || ''); if (/^\d{12}$/.test(c)) return eanCheck('0' + c.slice(0, 11)) === c[11]; if (/^\d{13}$/.test(c)) return eanCheck(c.slice(0, 12)) === c[12]; return false; };
const as13 = (code) => (String(code).length === 12 ? '0' + code : String(code));

export function eanSvg(code13, height = 40) {
  const d = String(code13).split('').map(Number); let bits = '101';
  for (let i = 0; i < 6; i++) bits += (PAR[d[0]][i] === 'L' ? L : G)[d[i + 1]];
  bits += '01010'; for (let i = 7; i < 13; i++) bits += Rr[d[i]]; bits += '101';
  let rects = ''; for (let i = 0; i < bits.length; i++) if (bits[i] === '1') rects += '<rect x="' + (i + 4) + '" y="0" width="1" height="' + height + '"/>';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + (bits.length + 8) + ' ' + height + '" preserveAspectRatio="none" style="width:100%;height:' + (height * 0.6) + 'px" fill="#000">' + rects + '</svg>';
}

// Next unused in-shop barcode: 20 + 10 digits + check digit.
async function nextCode() {
  for (;;) {
    const n = (await db.getSetting('labelSeq', 0)) + 1; await db.setSetting('labelSeq', n);
    const c12 = '20' + String(n).padStart(10, '0'); const code = c12 + eanCheck(c12);
    if (!C.S.products.some((p) => C.codesOf(p).includes(code))) return code;
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SIZES = { sheet: ['A4 sticker sheet (4 per row)', 'width:47mm;height:25mm', 4], small: ['Small roll label 50 x 30 mm', 'width:50mm;height:30mm', 1], big: ['Large label 70 x 40 mm', 'width:70mm;height:40mm', 1] };

export function openLabels(rows) {
  const noCode = rows.filter((p) => !p.barcode); const withCode = rows.filter((p) => p.barcode && drawable(p.barcode));
  const scope = sel([['missing', 'Only products with no barcode (' + noCode.length + ')'], ['all', 'All products showing (' + (noCode.length + withCode.length) + ')']], noCode.length ? 'missing' : 'all');
  const size = sel(Object.entries(SIZES).map(([k, v]) => [k, v[0]]), 'sheet'); const copies = inp({ type: 'number', min: 1, value: 1 }); const showPrice = inp({ type: 'checkbox', checked: true });
  const close = modal('Print barcode labels', h('div', {}, h('p', {}, h('small', {}, 'Products with no barcode get their own number first (saved on the product, so scanning it later finds it). Labels open in the print / PDF screen.')),
    field('Which products', scope), field('Label size', size), field('Copies of each', copies), h('label', { class: 'chk' }, showPrice, h('span', {}, 'Print the price on the label')),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      try {
        const list = scope.value === 'missing' ? noCode : [...noCode, ...withCode]; if (!list.length) return toast('No products to label');
        if (noCode.length && list.some((p) => !p.barcode) && !(await confirmBox('Give ' + list.filter((p) => !p.barcode).length + ' products a new barcode and print their labels?', 'Yes, print', 'Cancel', false))) return;
        const items = [];
        for (const p of list) { let code = p.barcode; if (!code) { code = await nextCode(); await C.addBarcode(C.S.byId.get(p.id) || p, code); } items.push({ p, code: as13(code) }); }
        const [, css] = SIZES[size.value]; const n = Math.max(1, Math.round(num(copies.value) || 1));
        let html = '<style>.sheet{display:flex;flex-wrap:wrap;gap:2mm;font-family:Arial,sans-serif}.lab{' + css + ';box-sizing:border-box;border:1px dashed #bbb;padding:1.2mm 1.5mm;overflow:hidden;page-break-inside:avoid;display:flex;flex-direction:column;justify-content:space-between}.nm{font-size:8pt;line-height:1.05;max-height:2.2em;overflow:hidden;font-weight:700}.cd{font-size:7pt;text-align:center;letter-spacing:.5px}.pr{font-size:11pt;font-weight:800;text-align:right}</style><div class="sheet">';
        for (const it of items) for (let i = 0; i < n; i++) html += '<div class="lab"><div class="nm">' + esc(it.p.name) + '</div>' + eanSvg(it.code, 40) + '<div class="cd">' + it.code + '</div>' + (showPrice.checked ? '<div class="pr">' + esc(money(it.p.price)) + '</div>' : '') + '</div>';
        html += '</div>'; close(); printDocument(html); toast(items.length + ' label' + (items.length === 1 ? '' : 's') + ' ready');
      } catch (e) { toast(e.message, 4500); }
    } }, 'Print labels'))));
}
