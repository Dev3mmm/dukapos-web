// Business logic: products, sales, credit, stock, stats, SMS outbox, M-Pesa matching, campaigns.
import * as db from './db.js';
import { normPhone, showPhone, startOfDay, addDays, num, parseMpesa, parseIncoming, ksh, dateStr, timeStr, validGtin } from './util.js';
import { setLang } from './i18n.js';

const state = { products: [], byId: new Map(), role: null, user: null, shop: {}, suppliers: [], staff: [], methods: [] };
export const S = state;
// Ways money can come in. Credit is not money in: it is a debt. Which extra ones show in the till is a shop setting (payMethods).
export const PAY = [['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['card', 'Card'], ['cheque', 'Cheque'], ['bank', 'Bank transfer']];
export const payName = (k) => (PAY.find((x) => x[0] === k) || [k, k])[1];

// ---------- payment methods: the list of ways customers can pay, edited in Settings (like the accounts list in Abicasa) ----------
// type -> what it is, which money bucket it counts in, and the fields to fill in
export const METHOD_TYPES = {
  cash: { label: 'Cash', kind: 'cash', fields: [] },
  till: { label: 'M-Pesa Till (Buy Goods)', kind: 'mpesa', fields: [['number', 'Till number'], ['name', 'Business name shown to customer (optional)']] },
  paybill: { label: 'M-Pesa Paybill', kind: 'mpesa', fields: [['number', 'Paybill number'], ['account', 'Account number or name']] },
  mpesaphone: { label: 'M-Pesa to a phone number', kind: 'mpesa', fields: [['number', 'Phone number'], ['name', 'Name on the number']] },
  bank: { label: 'Bank transfer / deposit', kind: 'bank', fields: [['bank', 'Bank name'], ['number', 'Account number'], ['name', 'Account name'], ['paybill', 'Bank paybill (optional)']] },
  cheque: { label: 'Cheque', kind: 'cheque', fields: [['name', 'Cheques payable to'], ['note', 'Where to drop it (optional)']] },
  card: { label: 'Card (POS machine)', kind: 'card', fields: [['name', 'Machine or bank (optional)']] },
  other: { label: 'Other', kind: 'bank', fields: [['name', 'Name'], ['note', 'How to pay']] },
};
export async function loadMethods() {
  let all = (await db.all('paymethods')).filter((m) => !m.deleted);
  if (!all.length && !(await db.getSetting('methodsSeeded', false))) {
    // first run (or an older shop): start with cash and M-Pesa, plus whatever was typed in the older settings
    const seed = [{ id: 'm-cash', type: 'cash', label: 'Cash', show: false }];
    if (state.shop.tillNo) seed.push({ id: 'm-till', type: 'till', label: 'M-Pesa Till', number: state.shop.tillNo, show: true });
    if (state.shop.paybillNo) seed.push({ id: 'm-paybill', type: 'paybill', label: 'M-Pesa Paybill', number: state.shop.paybillNo, account: state.shop.paybillAcc || '', show: true });
    if (!state.shop.tillNo && !state.shop.paybillNo) seed.push({ id: 'm-mpesa', type: 'mpesaphone', label: 'M-Pesa', number: '', name: '', show: false });
    if (state.shop.bankInfo) seed.push({ id: 'm-bank', type: 'bank', label: 'Bank', note: state.shop.bankInfo, show: true });
    for (const m of seed) await db.put('paymethods', m);
    await db.setSetting('methodsSeeded', true); all = (await db.all('paymethods')).filter((m) => !m.deleted);
  }
  state.methods = all.sort((a, b) => (a.created || a.updatedAt || 0) - (b.created || b.updatedAt || 0));
}
export async function saveMethod(m) {
  const t = METHOD_TYPES[m.type]; if (!t) throw new Error('Choose what kind of payment it is');
  m.label = String(m.label || '').trim() || t.label;
  for (const [k, label] of t.fields) if (!label.includes('optional') && !String(m[k] || '').trim() && !(m.type === 'mpesaphone' && k === 'name')) throw new Error('Fill in: ' + label);
  if (!m.created) m.created = Date.now();
  await db.put('paymethods', m); await loadMethods(); return m;
}
export async function deleteMethod(id) { const m = await db.get('paymethods', id); if (!m) return; m.deleted = true; await db.put('paymethods', m); await loadMethods(); }
// The money buckets a till shows. Cash is always there; M-Pesa too (people also pay to a number not listed).
export const kindOn = (k) => k === 'cash' || k === 'mpesa' || state.methods.some((m) => METHOD_TYPES[m.type] && METHOD_TYPES[m.type].kind === k);
export const methodsOfKind = (k) => state.methods.filter((m) => METHOD_TYPES[m.type] && METHOD_TYPES[m.type].kind === k);
export function methodText(m) {
  const n = m.number, a = m.account, nm = m.name;
  switch (m.type) {
    case 'till': return 'Till ' + n + (nm ? ' (' + nm + ')' : '');
    case 'paybill': return 'Paybill ' + n + (a ? ' account ' + a : '');
    case 'mpesaphone': return n ? 'send M-Pesa to ' + showPhone(n) + (nm ? ' (' + nm + ')' : '') : '';
    case 'bank': return [m.bank, m.paybill ? 'paybill ' + m.paybill : '', n ? 'account ' + n : '', nm, m.note].filter(Boolean).join(' ');
    case 'cheque': return 'cheque payable to ' + (nm || state.shop.name) + (m.note ? ', ' + m.note : '');
    case 'card': return 'card' + (nm ? ' (' + nm + ')' : '');
    case 'other': return [nm, m.note].filter(Boolean).join(': ');
    default: return '';
  }
}
const uid = db.uid;

export async function boot() {
  await db.open();
  db.persist();
  state.licUntil = await db.getSetting('licenseUntil', 0);
  state.shop = {
    name: await db.getSetting('shopName', 'My Shop'),
    theme: await db.getSetting('theme', ''), logo: await db.getSetting('logo', ''), credHour: await db.getSetting('credHour', 10), siteUrl: await db.getSetting('siteUrl', ''),
    phone: await db.getSetting('shopPhone', ''),
    footer: await db.getSetting('footer', 'Thank you for shopping with us'),
    ownerPin: await db.getSetting('ownerPin', ''),
    cashierPin: await db.getSetting('cashierPin', ''),
    device: await db.getSetting('device', null),
    lowDefault: await db.getSetting('lowDefault', 5),
    credGap: await db.getSetting('credGap', 2),
    shareNames: await db.getSetting('shareNames', true),
    payInfo: await db.getSetting('payInfo', ''),
    kraPin: await db.getSetting('kraPin', ''),
    vatOn: await db.getSetting('vatOn', false),
    lang: await db.getSetting('lang', 'en'),
    printer: await db.getSetting('printer', ''),
    paper: await db.getSetting('paper', 32),
    autoPrint: await db.getSetting('autoPrint', false),
    payMethods: await db.getSetting('payMethods', ['cash', 'mpesa', 'card']),
    tillNo: await db.getSetting('tillNo', ''),
    paybillNo: await db.getSetting('paybillNo', ''),
    paybillAcc: await db.getSetting('paybillAcc', ''),
    bankInfo: await db.getSetting('bankInfo', ''),
    smsGateway: await db.getSetting('smsGateway', ''),
  };
  setLang(state.shop.lang);
  if (!state.shop.device) {
    state.shop.device = Math.random().toString(36).slice(2, 4).toUpperCase();
    await db.setSetting('device', state.shop.device);
  }
  await loadProducts();
  await loadSuppliers();
  await loadRiders();
  await loadStaff();
  await loadMethods();
}
// Shop-wide settings that every till must share (owner PIN, name on receipts...) travel through the synced `config` record.
const CFG_KEYS = ['name', 'phone', 'footer', 'ownerPin', 'cashierPin', 'lowDefault', 'credGap', 'payInfo', 'kraPin', 'vatOn', 'lang', 'payMethods', 'tillNo', 'paybillNo', 'paybillAcc', 'bankInfo', 'smsGateway', 'logo', 'credHour', 'theme'];
const CFG_DB = { name: 'shopName', phone: 'shopPhone' };
// Licence: stock can always be added, but selling needs a paid plan. The owner's phone learns the plan end date from the cloud; other phones get it through the synced config record.
export const licensed = () => (state.licUntil || 0) > Date.now();
export async function setLicense(until) {
  until = Number(until) || 0; if (until === state.licUntil) return;
  state.licUntil = until; await db.setSetting('licenseUntil', until); await db.put('config', { id: 'license', until }); dispatchEvent(new Event('licensechanged'));
}
export async function applyConfig(rec) {
  if (rec.id === 'license') { if ((Number(rec.until) || 0) !== state.licUntil) { state.licUntil = Number(rec.until) || 0; await db.setSetting('licenseUntil', state.licUntil); dispatchEvent(new Event('licensechanged')); } return; }
  for (const k of CFG_KEYS) if (rec[k] !== undefined && rec[k] !== state.shop[k]) { state.shop[k] = rec[k]; await db.setSetting(CFG_DB[k] || k, rec[k]); dispatchEvent(new Event('shopchanged')); }
}
export async function saveShop(patch) {
  let shared = false;
  for (const [k, v] of Object.entries(patch)) { state.shop[k] = v; await db.setSetting(k === 'name' ? 'shopName' : k === 'phone' ? 'shopPhone' : k, v); if (CFG_KEYS.includes(k)) shared = true; }
  if (shared) { const rec = { id: 'shop' }; for (const k of CFG_KEYS) rec[k] = state.shop[k]; await db.put('config', rec); }
  dispatchEvent(new Event('shopchanged'));
}
// Backup: a small file (no photos) in the phone's Downloads once a day when the owner opens the app. The cloud plan keeps a copy of everything anyway.
export async function backupNow(withPhotos = false, manual = false) {
  const data = await db.exportAll(); if (!withPhotos) delete data.photos;
  const name = 'dukapos-backup-' + new Date().toISOString().slice(0, 10) + (withPhotos ? '-with-photos' : '') + '.json';
  const B = window.AndroidBridge; let ok = true;
  if (B && B.saveFile) ok = !!B.saveFile(name, JSON.stringify(data), 'application/json');
  else if (manual) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })); a.download = name; document.body.append(a); a.click(); a.remove(); } else return false;
  if (ok) await db.setSetting('lastBackup', Date.now());
  return ok;
}
export async function autoBackup() {
  if (state.role !== 'owner' || !(window.AndroidBridge && window.AndroidBridge.saveFile)) return;
  const last = await db.getSetting('lastBackup', 0); if (Date.now() - last < 864e5) return;
  try { await backupNow(false, false); } catch { /* try tomorrow */ }
}
export async function loadStaff() { state.staff = (await db.all('staff')).filter((x) => !x.deleted).sort((a, b) => a.name.localeCompare(b.name)); }
export async function saveStaff(m) {
  m.name = String(m.name || '').trim(); m.pin = String(m.pin || '').trim();
  if (!m.name) throw new Error('Name needed');
  if (!/^\d{4,8}$/.test(m.pin)) throw new Error('PIN must be 4 to 8 digits');
  if (m.phone) m.phone = normPhone(m.phone) || '';
  if (!state.shop.ownerPin) throw new Error('Set an owner PIN first (More > Settings > Staff PINs), so you can still sign in as the owner once sellers have PINs');
  if (m.pin === state.shop.ownerPin || m.pin === state.shop.cashierPin || state.staff.some((x) => x.pin === m.pin && x.id !== m.id)) throw new Error('Another person already uses that PIN');
  await db.put('staff', m); await loadStaff(); return m;
}
export async function deleteStaff(id) { const m = await db.get('staff', id); if (!m) return; m.deleted = true; await db.put('staff', m); await loadStaff(); }
export const myId = () => (state.user ? state.user.id : state.role === 'owner' ? 'owner' : 'cashier');
export const myName = () => (state.user ? state.user.name : state.role === 'owner' ? 'Owner' : 'Cashier');
// ---------- messages between the owner and each seller (travel with sync, work over the shop hub or the cloud) ----------
export async function sendMessage(to, text) {
  text = String(text || '').trim().slice(0, 500); if (!text) throw new Error('Type a message');
  await db.put('messages', { from: myId(), fromName: myName(), to, text, ts: Date.now() });
  await markSeen();
}
export async function inbox() {
  const me = myId(); const all = (await db.all('messages')).filter((m) => !m.deleted);
  return all.filter((m) => m.from === me || m.to === 'all' || m.to === me || (me === 'owner')).sort((a, b) => a.ts - b.ts);
}
export async function unreadCount() {
  const seen = await db.getSetting('msgSeen:' + myId(), 0); const me = myId();
  return (await inbox()).filter((m) => m.from !== me && m.ts > seen).length;
}
export const markSeen = () => db.setSetting('msgSeen:' + myId(), Date.now());

// ---------- products ----------
export async function loadProducts() {
  state.products = (await db.all('products')).filter((p) => !p.deleted);
  state.products.sort((a, b) => a.name.localeCompare(b.name));
  state.byId = new Map(state.products.map((p) => [p.id, p]));
}
// Stock is the sum of the append-only movements, so tills that sold offline never overwrite each other's numbers.
export async function recomputeStock() {
  const moves = await db.all('stockMoves'); const sum = new Map();
  for (const m of moves) sum.set(m.pid, (sum.get(m.pid) || 0) + m.qty);
  for (const p of await db.all('products')) {
    if (!sum.has(p.id)) continue;
    const s = Math.round(sum.get(p.id) * 1000) / 1000;
    if (p.stock !== s) { p.stock = s; await db.putRaw('products', p); }
  }
  await loadProducts();
}
// Same thing typed twice in a different word order ("baiyun z-1903 brake pads suzuki" and "baiyun z-1903 suzuki brake pads"): same set of words, or the same part number.
const wordSet = (t) => new Set(String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => w.length > 3 ? w.replace(/s$/, '') : w));
export function similarProducts(name, partNo = '', excludeId = null) {
  const a = wordSet(name); const pn = String(partNo || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (a.size < 2 && !pn) return [];
  return state.products.filter((x) => x.id !== excludeId && !x.deleted).filter((x) => {
    if (pn.length >= 3 && String(x.partNo || '').toLowerCase().replace(/[^a-z0-9]+/g, '') === pn) return true;
    const b = wordSet(x.name); if (a.size < 2 || b.size < 2) return false;
    const both = [...a].filter((w) => b.has(w)).length; const all = new Set([...a, ...b]).size;
    return both / all >= 0.8;
  });
}
export async function saveProduct(p) {
  p.name = String(p.name || '').trim();
  if (!p.name) throw new Error('Name needed');
  p.barcode = String(p.barcode || '').trim();
  p.vat = p.vat || 'B';
  p.supplierId = p.supplierId || '';
  for (const k of ['partNo', 'oeNo', 'brand', 'grade', 'fits', 'loc', 'xref', 'family', 'variant']) p[k] = String(p[k] || '').trim();
  p.price2 = p.price2 === '' || p.price2 == null ? 0 : num(p.price2); p.warrantyMonths = p.warrantyMonths === '' || p.warrantyMonths == null ? 0 : num(p.warrantyMonths);
  p.category = String(p.category || '').trim(); if (p.category) { const same = state.products.find((x) => x.id !== p.id && (x.category || '').trim().toLowerCase() === p.category.toLowerCase()); if (same) p.category = same.category.trim(); }
  p.reorderQty = p.reorderQty === '' || p.reorderQty == null ? 0 : num(p.reorderQty);
  p.price = num(p.price); p.cost = num(p.cost); p.stock = num(p.stock);
  p.minStock = p.minStock === '' || p.minStock == null ? state.shop.lowDefault : num(p.minStock);
  p.codes = [...new Set((Array.isArray(p.codes) ? p.codes : String(p.codes || '').split(/[\s,;|]+/)).map((c) => String(c).trim()).filter((c) => c && c !== p.barcode))];
  for (const c of codesOf(p)) {
    const dup = state.products.find((x) => x.id !== p.id && codesOf(x).includes(c));
    if (dup) throw new Error('Barcode ' + c + ' already used by ' + dup.name);
  }
  // Same name AND same category as a live product = the same product typed twice: refused. Same name in another category is allowed. Imports pass __allowDup.
  const nk = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!p.__allowDup) { const same = state.products.find((x) => x.id !== p.id && !x.deleted && nk(x.name) === nk(p.name) && nk(x.category) === nk(p.category)); if (same) throw new Error('Already in your shop: ' + same.name + (same.category ? ' (' + same.category + ')' : '') + ', ' + same.stock + ' ' + (same.unit || 'pcs') + ' in stock. Open it and add stock instead of adding it again.'); }
  const isNew = !p.id; const before = isNew ? null : state.byId.get(p.id);
  if (before && before !== p) { const ch = []; if (num(before.price) !== p.price) ch.push('price ' + before.price + ' to ' + p.price); if (num(before.cost) !== p.cost) ch.push('cost ' + before.cost + ' to ' + p.cost); if ((before.price2 || 0) !== p.price2) ch.push('trade price ' + (before.price2 || 0) + ' to ' + p.price2); if (before.name !== p.name) ch.push('name was ' + before.name); if (ch.length) audit('edit', p.name + ': ' + ch.join(', ')); }
  // Form helpers such as __photo (a whole picture) must never be stored on the product: it made the record too big to sync, so the product never reached the other phones.
  const tmp = {}; for (const k of Object.keys(p)) if (k.startsWith('__')) { tmp[k] = p[k]; delete p[k]; }
  await db.put('products', p); Object.assign(p, tmp);
  if (isNew && p.barcode && state.shop.shareNames !== false && validGtin(p.barcode) && /^\d{8,14}$/.test(p.barcode)) {
    const q = await db.getSetting('catalogQueue', []);
    if (!q.some((x) => x.code === p.barcode && x.name === p.name)) { q.push({ code: p.barcode, name: p.name, category: p.category || '' }); await db.setSetting('catalogQueue', q.slice(-200)); }
  }
  if (isNew && p.stock > 0) await db.put('stockMoves', { pid: p.id, ts: Date.now(), qty: p.stock, type: 'opening', cost: p.cost });
  await loadProducts();
  if (isNew && p.stock > 0) await autoNotifyWaiters(state.byId.get(p.id) || p);
  return p;
}
// Activity log: who changed a price, cost or name, deleted or restored a product, or wrote stock off. Shown to the owner in More > Activity log.
export async function audit(kind, text) { try { await db.put('audit', { ts: Date.now(), by: myName(), kind, text }); } catch { /* never block the real work */ } }
// ---------- quotations / invoices ----------
export async function saveQuote(q) {
  if (!q.items || !q.items.length) throw new Error('Nothing in the cart');
  const seq = (await db.getSetting('qseq', 0)) + 1; await db.setSetting('qseq', seq); const d = new Date();
  const sub = q.items.reduce((a, i) => a + i.qty * i.price, 0);
  const rec = { ...q, no: 'Q' + state.shop.device + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(seq).padStart(3, '0'), ts: Date.now(), total: Math.max(0, sub - (q.discount || 0)), status: 'open', by: myName() };
  await db.put('quotes', rec); await audit('quote', (rec.kind || 'Quotation') + ' ' + rec.no + ' for ' + (rec.name || 'customer') + ' ' + ksh(rec.total)); return rec;
}
export async function quotesList() { return (await db.all('quotes')).filter((q) => !q.deleted).sort((a, b) => b.ts - a.ts); }
// Change a saved quote that is not sold yet: who it is for, the note, the items (qty, price, remove, add). The total is worked out again.
export async function updateQuote(id, { name, phone, note, items, discount }) {
  const q = await db.get('quotes', id); if (!q) throw new Error('Quote not found'); if (q.status === 'sold') throw new Error('Already sold, cannot change');
  if (name !== undefined) q.name = String(name).trim();
  if (phone !== undefined) { const ph = String(phone).trim() ? normPhone(phone) : ''; if (String(phone).trim() && !ph) throw new Error('Phone number looks wrong'); q.phone = ph; }
  if (note !== undefined) q.note = String(note).trim();
  if (discount !== undefined) q.discount = Math.max(0, num(discount));
  if (items) { if (!items.length) throw new Error('A quote needs at least one item'); q.items = items.map((i) => ({ ...i, qty: num(i.qty), price: num(i.price) })); if (q.items.some((i) => !(i.qty > 0))) throw new Error('Quantity must be above 0'); }
  q.total = Math.max(0, q.items.reduce((a, i) => a + i.qty * i.price, 0) - (q.discount || 0));
  await db.put('quotes', q); await audit('quote', 'Edited ' + q.no + ' now ' + ksh(q.total)); return q;
}
export async function markQuote(id, saleNo) { const q = await db.get('quotes', id); if (!q) return; q.status = 'sold'; q.saleNo = saleNo; await db.put('quotes', q); }
export async function deleteQuote(id) { const q = await db.get('quotes', id); if (!q) return; q.deleted = true; await db.put('quotes', q); }
export async function deleteProduct(id) {
  const p = state.byId.get(id); if (!p) return;
  p.deleted = true; p.deletedAt = Date.now(); p.deletedBy = myName(); await db.put('products', p); await loadProducts(); audit('delete', 'Deleted ' + p.name);
}
// Recycle bin: a deleted product is only hidden. Its sales, stock moves and photo stay, and it can come back with everything.
export async function deletedProducts() { return (await db.all('products')).filter((p) => p.deleted && !p.purged).sort((a, b) => (b.deletedAt || b.updatedAt || 0) - (a.deletedAt || a.updatedAt || 0)); }
export async function restoreProduct(id) {
  const p = await db.get('products', id); if (!p) return;
  for (const c of codesOf(p)) { const dup = state.products.find((x) => x.id !== id && codesOf(x).includes(c)); if (dup) throw new Error('Barcode ' + c + ' is now used by ' + dup.name + '. Change it there first, or restore after that.'); }
  p.deleted = false; delete p.deletedAt; await db.put('products', p); await loadProducts(); audit('restore', 'Restored ' + p.name);
}
export async function purgeProduct(id) { const p = await db.get('products', id); if (!p) return; p.purged = true; await db.put('products', p); }
// Exact barcode -> product; digits-only query of 3+ -> every barcode ending in it; else name words.
// Everything a customer might ask a spare parts shop by: name, part numbers, brand, the car it fits, shelf.
const partHay = (p) => [p.name, p.category, p.partNo, p.oeNo, p.brand, p.fits, p.xref, p.loc].filter(Boolean).join(' ').toLowerCase();
// A product can carry more codes than its main barcode: the same item from the same maker often arrives with different bar codes (new pack, new batch, other country).
// Sizes of one product (carb cleaner 200ml / 250ml / 450ml) share a family name; each size is its own product record.
export const membersOf = (fam) => state.products.filter((p) => p.family === fam).sort((a, b) => String(a.variant).localeCompare(String(b.variant), undefined, { numeric: true }));
// Two price lists: retail (price) and trade (price2, for garages and mechanics). A product without a trade price sells at retail.
export const priceOf = (p, level = 'retail') => (level === 'trade' && p.price2 > 0 ? p.price2 : p.price);
export const codesOf = (p) => [p.barcode, ...(p.codes || [])].filter(Boolean);
export async function addBarcode(p, code) {
  code = String(code || '').trim(); if (!code || codesOf(p).includes(code)) return p;
  const dup = state.products.find((x) => x.id !== p.id && codesOf(x).includes(code)); if (dup) throw new Error('Barcode already used by ' + dup.name);
  if (!p.barcode) p.barcode = code; else p.codes = [...(p.codes || []), code];
  return saveProduct(p);
}
// "2008-2013", "2008-13", "2010+" inside the Fits text: does the car year fall in a range?
export function yearFits(fits, y) {
  const s = String(fits || ''); let hit = false;
  for (const m of s.matchAll(/(\d{4})\s*(?:-|–|to)\s*(\d{2,4})/gi)) { const lo = +m[1]; let hi = +m[2]; if (hi < 100) hi += Math.floor(lo / 100) * 100; if (y >= lo && y <= hi) hit = true; }
  for (const m of s.matchAll(/(\d{4})\s*\+/g)) if (y >= +m[1]) hit = true;
  return hit;
}
export function findProducts(q, limit = 30) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return state.products.slice(0, limit);
  const exact = state.products.find((p) => codesOf(p).some((c) => c.toLowerCase() === q));
  if (exact) return [exact];
  let out = [];
  if (/^\d{3,}$/.test(q)) out = state.products.filter((p) => codesOf(p).some((c) => c.endsWith(q)));
  if (!out.length) {
    const words = q.split(/\s+/);
    out = state.products.filter((p) => { const hay = partHay(p); return words.every((w) => hay.includes(w) || codesOf(p).some((c) => c.includes(w)) || (/^(19|20)\d\d$/.test(w) && yearFits(p.fits, +w))); });
    // part numbers are often typed without dashes or spaces
    if (!out.length) { const k = q.replace(/[\s\-./]/g, ''); if (k.length >= 3) out = state.products.filter((p) => partHay(p).replace(/[\s\-./]/g, '').includes(k)); }
  }
  return out.slice(0, limit);
}
// The products sold most in the last 60 days: the only tiles the Sell page shows by itself.
export async function frequent(n = 12, days = 60) {
  const sales = (await db.range('sales', 'ts', Date.now() - days * 86400000, Date.now() + 1)).filter((s) => !s.voided);
  const q = new Map();
  for (const s of sales) for (const i of s.items) if (i.pid) q.set(i.pid, (q.get(i.pid) || 0) + i.qty);
  return [...q.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => state.byId.get(id)).filter(Boolean).slice(0, n);
}
// Best sellers since a moment in time: [{ p, qty }], most sold first.
export async function topSold(since, n = 20) {
  const sales = (await db.range('sales', 'ts', since, Date.now() + 1)).filter((s) => !s.voided);
  const q = new Map();
  for (const s of sales) for (const i of s.items) if (i.pid) q.set(i.pid, (q.get(i.pid) || 0) + i.qty * (i.mult || 1));
  return [...q.entries()].sort((a, b) => b[1] - a[1]).map(([id, qty]) => ({ p: state.byId.get(id), qty })).filter((x) => x.p).slice(0, n);
}
// ---------- suppliers ----------
export async function loadSuppliers() {
  state.suppliers = (await db.all('suppliers')).filter((s) => !s.deleted).sort((a, b) => a.name.localeCompare(b.name));
}
export const supplierById = (id) => state.suppliers.find((s) => s.id === id);
export async function saveSupplier(s) {
  s.name = String(s.name || '').trim(); if (!s.name) throw new Error('Supplier name needed');
  if (String(s.phone || '').trim()) { const n = normPhone(s.phone); if (!n) throw new Error('Phone number looks wrong'); s.phone = n; } else s.phone = '';
  if (!s.id) {
    // Auto-match: same phone or same name already saved = use that person, never a second copy.
    const nk = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const same = state.suppliers.find((x) => !x.deleted && ((s.phone && x.phone === s.phone) || nk(x.name) === nk(s.name)));
    if (same) { if (s.phone && !same.phone) same.phone = s.phone; if (s.note && !same.note) same.note = s.note; await db.put('suppliers', same); await loadSuppliers(); return same; }
  }
  await db.put('suppliers', s); await loadSuppliers(); return s;
}
export async function deleteSupplier(id) {
  const s = await db.get('suppliers', id); if (!s) return;
  s.deleted = true; await db.put('suppliers', s);
  for (const p of state.products) if (p.supplierId === id) { p.supplierId = ''; await db.put('products', p); }
  await loadSuppliers(); await loadProducts();
}
export const orderText = (sup, lines) => 'Hello ' + sup.name.split(' ')[0] + ', this is ' + state.shop.name + '. Please supply: ' + lines.map((l) => l.name + ' x' + l.qty).join(', ') + '. Thank you.';
export async function sendSupplierOrder(sup, lines) {
  await queueSms(sup.phone, orderText(sup, lines), 'supplier', { supplierId: sup.id }); flushOutbox();
}

// ---------- payables: what the shop owes its suppliers. The ledger lives on the supplier record, so it syncs with no new store. ----------
// entry: { id, ts, kind: 'bill' (we owe more) | 'paid', amount, note, due (ms, bills only), ref, by }
export const ledgerOf = (s) => (s.ledger || []).filter((e) => !e.deleted);
export const owedTo = (s) => Math.round(ledgerOf(s).reduce((a, e) => a + (e.kind === 'bill' ? e.amount : -e.amount), 0) * 100) / 100;
export const owedTotal = () => state.suppliers.reduce((a, s) => a + Math.max(0, owedTo(s)), 0);
export async function addLedgerEntry(sid, { kind, amount, note = '', due = null, ref = '' }) {
  const s = await db.get('suppliers', sid); if (!s) throw new Error('Supplier not found');
  amount = num(amount); if (!(amount > 0)) throw new Error('Amount must be above 0');
  if (kind !== 'bill' && kind !== 'paid') throw new Error('Bad entry');
  s.ledger = [...(s.ledger || []), { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ts: Date.now(), kind, amount, note: String(note).trim(), due: due || null, ref: String(ref).trim(), by: myName() }];
  await db.put('suppliers', s); await loadSuppliers(); return s;
}
export async function editLedgerEntry(sid, eid, patch) {
  const s = await db.get('suppliers', sid); const e = (s.ledger || []).find((x) => x.id === eid); if (!e) return;
  if (patch.amount !== undefined) { const a = num(patch.amount); if (!(a > 0)) throw new Error('Amount must be above 0'); e.amount = a; }
  for (const k of ['note', 'due', 'ref']) if (patch[k] !== undefined) e[k] = patch[k];
  await db.put('suppliers', s); await loadSuppliers();
}
export async function deleteLedgerEntry(sid, eid) {
  const s = await db.get('suppliers', sid); const e = (s.ledger || []).find((x) => x.id === eid); if (!e) return;
  e.deleted = true; await db.put('suppliers', s); await loadSuppliers();
}
// Bills that are late or due within `days` days, oldest first. A payment is taken off the oldest bills first.
export function billsDue(days = 3) {
  const out = [];
  for (const s of state.suppliers) {
    let credit = ledgerOf(s).filter((e) => e.kind === 'paid').reduce((a, e) => a + e.amount, 0);
    for (const e of ledgerOf(s).filter((x) => x.kind === 'bill').sort((a, b) => a.ts - b.ts)) {
      const left = Math.max(0, e.amount - credit); credit = Math.max(0, credit - e.amount);
      if (left > 0.5 && e.due && e.due - Date.now() <= days * 864e5) out.push({ s, e, left });
    }
  }
  return out.sort((a, b) => a.e.due - b.e.due);
}

export const lowStock = () => state.products.filter((p) => p.stock <= p.minStock);

// Packs a product is also sold as (a strip of 10 tablets, a box of 100, a 25 kg bag). Older products kept a single `alt`.
export const packsOf = (p) => (p.packs && p.packs.length ? p.packs : p.alt ? [p.alt] : []);
// Oldest expiry first: a sale takes stock from the batch that expires soonest.
export function fefo(p, qty) {
  if (!p.batches || !p.batches.length) return;
  let left = qty; p.batches.sort((a, b) => (a.expiry || 9e15) - (b.expiry || 9e15));
  for (const b of p.batches) { if (left <= 0) break; const t = Math.min(b.qty, left); b.qty = Math.round((b.qty - t) * 1000) / 1000; left -= t; }
  p.batches = p.batches.filter((b) => b.qty > 0);
}
export function expiryOf(p) {
  const b = (p.batches || []).filter((x) => x.qty > 0 && x.expiry).sort((x, y) => x.expiry - y.expiry)[0];
  return b ? { expiry: b.expiry, expired: b.expiry < Date.now(), batch: b.batch } : null;
}
// Stock that is thrown away or lost: counted as a loss (at cost) in the Money reports, with the reason.
export async function writeOff(pid, qty, reason, batchId = '') {
  const p = state.byId.get(pid); if (!p) throw new Error('No such product');
  qty = num(qty); if (qty <= 0) throw new Error('Quantity must be above 0'); if (qty > p.stock + 1e-9) throw new Error('Only ' + p.stock + ' in stock');
  if (batchId && p.batches) { const b = p.batches.find((x) => x.id === batchId); if (b) { b.qty = Math.max(0, Math.round((b.qty - qty) * 1000) / 1000); p.batches = p.batches.filter((x) => x.qty > 0); } else fefo(p, qty); } else fefo(p, qty);
  p.stock = Math.round((p.stock - qty) * 1000) / 1000;
  await db.put('products', p);
  await db.put('stockMoves', { pid, ts: Date.now(), qty: -qty, type: 'loss', reason, cost: p.cost, by: myName() });
  audit('writeoff', 'Wrote off ' + qty + ' ' + (p.unit || 'pcs') + ' of ' + p.name + ' (' + reason + ')');
  await loadProducts();
}
export async function receiveStock(pid, qty, cost, note = '', batch = null) {
  const p = state.byId.get(pid); if (!p) throw new Error('No such product');
  qty = num(qty); if (qty <= 0) throw new Error('Quantity must be above 0');
  const was = p.stock;
  p.stock = was + qty;
  if (batch && (batch.batch || batch.expiry)) { p.batches = p.batches || []; p.batches.push({ id: uid(), batch: String(batch.batch || '').trim(), expiry: batch.expiry || 0, qty }); }
  if (num(cost) > 0) p.cost = num(cost);
  await db.put('products', p);
  await db.put('stockMoves', { pid, ts: Date.now(), qty, type: 'receive', cost: p.cost, note, ...(batch && batch.batch ? { batch: batch.batch } : {}) });
  await loadProducts();
  const notified = was <= 0 ? await autoNotifyWaiters(state.byId.get(pid)) : 0;
  return { restocked: was <= 0, waiting: waitingFor(pid), notified };
}
export async function adjustStock(pid, newQty, note = 'stock take') {
  const p = state.byId.get(pid); const d = num(newQty) - p.stock;
  p.stock = num(newQty); await db.put('products', p);
  await db.put('stockMoves', { pid, ts: Date.now(), qty: d, type: 'adjust', cost: p.cost, note });
  await loadProducts();
  if (d > 0 && p.stock - d <= 0) await autoNotifyWaiters(state.byId.get(pid));
}

// ---------- customers ----------
export async function customerByPhone(phone) {
  const n = normPhone(phone); if (!n) return null;
  return (await db.byIndex('customers', 'phone', n))[0] || null;
}
export async function upsertCustomer({ phone, name, receipts, offers }) {
  const n = normPhone(phone); if (!n) throw new Error('Phone number looks wrong');
  let c = await customerByPhone(n);
  if (!c) c = { phone: n, name: '', created: Date.now(), offers: false, optOut: false };
  if (name) c.name = name.trim();
  if (offers && !c.optOut) c.offers = true;
  if (receipts) c.receipts = true;
  await db.put('customers', c);
  return c;
}
export async function allCustomers() { return db.all('customers'); }
// Fix a customer's name or phone. A phone already saved on another customer is refused so nobody is split in two.
export async function editCustomer(cid, { name, phone }) {
  const c = await db.get('customers', cid); if (!c) throw new Error('Customer not found');
  if (phone !== undefined) {
    const n = normPhone(phone); if (!n) throw new Error('Phone number looks wrong');
    if (n !== c.phone) { const other = await customerByPhone(n); if (other && other.id !== c.id) throw new Error('Already saved as ' + (other.name || other.phone)); c.phone = n; }
  }
  if (name !== undefined) c.name = String(name).trim();
  await db.put('customers', c); return c;
}
// Special prices: what this regular customer pays for a product, kept on the customer (prices[productId]).
export function specialPrice(c, pid) { const v = c && c.prices ? c.prices[pid] : 0; return v > 0 ? v : null; }
export async function setSpecialPrice(cid, pid, price) {
  const c = await db.get('customers', cid); c.prices = { ...(c.prices || {}) };
  if (num(price) > 0) c.prices[pid] = num(price); else delete c.prices[pid];
  await db.put('customers', c); return c;
}
// Money someone already owed before the till was used, or a debt written down by hand. Lives on the customer as opening[].
export async function addOpeningDebt(cid, amount, note = '', ts = 0) {
  amount = num(amount); if (amount <= 0) throw new Error('Type how much they owe');
  const owedBefore = await customerBalance(cid);
  const c = await db.get('customers', cid); let at = num(ts) > 0 ? num(ts) : Date.now(); while ((c.opening || []).some((x) => x.ts === at)) at++;
  c.opening = [...(c.opening || []), { ts: at, amount, note: String(note || '').trim() }];
  if (owedBefore <= 0.5 || !c.creditAt) { c.creditAt = Date.now(); c.lastNag = 0; c.nagCount = 0; c.promise = null; if (c.stoppedBy !== 'customer') { c.remindersOff = false; c.stoppedBy = ''; } }
  await db.put('customers', c); return c;
}
export async function editOpeningDebt(cid, ts, amount, note = '') {
  amount = num(amount); if (amount <= 0) throw new Error('Type how much they owe');
  const c = await db.get('customers', cid); const o = (c.opening || []).find((x) => x.ts === ts); if (!o) throw new Error('Entry not found');
  o.amount = amount; o.note = String(note || '').trim(); await db.put('customers', c); return c;
}
export async function removeOpeningDebt(cid, ts) {
  const c = await db.get('customers', cid); c.opening = (c.opening || []).filter((x) => x.ts !== ts); await db.put('customers', c); return c;
}
export async function customerBalance(cid) {
  const cu = await db.get('customers', cid); const opening = ((cu && cu.opening) || []).reduce((a, o) => a + o.amount, 0);
  const sales = (await db.byIndex('sales', 'customerId', cid)).filter((s) => !s.voided);
  const pays = (await db.byIndex('payments', 'customerId', cid)).filter((p) => !p.voided);
  const owed = sales.reduce((a, s) => a + (s.pay.credit || 0), 0);
  const taken = sales.reduce((a, s) => a + (s.returns || []).filter((r) => r.mode === 'credit').reduce((b, r) => b + r.amount, 0), 0);
  return opening + owed - taken - pays.reduce((a, p) => a + p.amount, 0);
}
// Who gave this customer credit last, and the full credit story (sales on credit and payments) for the owner.
async function lastCreditBy(cid) {
  const cr = (await db.byIndex('sales', 'customerId', cid)).filter((s) => !s.voided && (s.pay.credit || 0) > 0).sort((a, b) => b.ts - a.ts);
  return cr.length ? cr[0].cashier || '' : '';
}
export async function creditStory(cid) {
  const sales = (await db.byIndex('sales', 'customerId', cid)).filter((s) => !s.voided && (s.pay.credit || 0) > 0);
  const pays = (await db.byIndex('payments', 'customerId', cid)).filter((p) => !p.voided); const cu = await db.get('customers', cid);
  return [...((cu && cu.opening) || []).map((o) => ({ ts: o.ts, kind: 'credit', amount: o.amount, by: 'owner', text: o.note || 'Earlier balance', no: '', opening: true })), ...sales.map((s) => ({ ts: s.ts, kind: 'credit', amount: s.pay.credit, by: s.cashier, text: s.items.map((i) => i.name).join(', '), no: s.no, id: s.id })), ...pays.map((p) => ({ ts: p.ts, kind: 'paid', amount: p.amount, by: p.mode, text: p.ref || '', no: '' }))].sort((a, b) => b.ts - a.ts);
}
export async function debtors() {
  const cs = await db.all('customers'); const out = [];
  for (const c of cs) { const b = await customerBalance(c.id); if (b > 0.5) out.push({ ...c, balance: b, by: await lastCreditBy(c.id) }); }
  return out.sort((a, b) => (a.promise || 9e15) - (b.promise || 9e15));
}
// exact = the first text goes out at that moment ("in 30 minutes"), not at 9:00 on that day.
export async function setPromise(cid, ts, exact = false) {
  const c = await db.get('customers', cid); c.promise = ts || null; c.promiseExact = !!(ts && exact); c.nagCount = 0; c.lastNag = 0; await db.put('customers', c);
}
// forKey (optional) = the debt line this money was meant for (see creditLines key); the rest of the debts are paid oldest first.
export async function creditPayment(cid, amount, mode, ref = '', forKey = '') {
  amount = num(amount); if (amount <= 0) throw new Error('Amount must be above 0');
  const bal = await customerBalance(cid);
  const before = forKey ? await creditLines(cid) : [];
  await db.put('payments', { customerId: cid, ts: Date.now(), amount, mode, ref, ...(forKey ? { forKey } : {}) });
  const c = await db.get('customers', cid);
  const left = bal - amount;
  if (left <= 0.5) { c.promise = null; await db.put('customers', c); }
  // Tell them what was received and what is still owed (not if they asked us to stop texting).
  if (c.phone && !c.optOutCredit) {
    try { await queueSms(c.phone, creditPaidText(c, amount, before.find((l) => l.key === forKey), left, await creditLines(cid)), 'credit', { customerId: cid }); flushOutbox(); } catch (e) { console.warn(e); }
  }
  return left;
}

// A customer leaves money with us: it is a payment with nothing owed, so their balance goes below zero (we hold it for them). A later sale paid "from deposit" is put on their account and cancels it out.
export async function depositHeld(cid) { return Math.max(0, -(await customerBalance(cid))); }
export async function addDeposit(cid, amount, mode = 'cash', ref = '') { return creditPayment(cid, amount, mode, ref || 'Deposit'); }
export async function depositors() {
  const out = []; for (const c of await db.all('customers')) { const b = await customerBalance(c.id); if (b < -0.5) out.push({ ...c, held: -b }); }
  return out.sort((a, b) => b.held - a.held);
}
// A payment recorded by mistake: keep the record but stop counting it (the debt comes back).
export async function voidCreditPayment(id) {
  const p = await db.get('payments', id); if (!p) throw new Error('Payment not found');
  p.voided = true; p.updatedAt = Date.now(); await db.put('payments', p); await audit('payment', 'Removed credit payment ' + ksh(p.amount)); return p;
}

// ---------- sales ----------
export function cartTotals(items, discount = 0) {
  const sub = items.reduce((a, i) => a + i.qty * i.price, 0);
  const disc = Math.min(num(discount), sub);
  return { sub, disc, total: sub - disc };
}
export async function makeSale({ items, discount = 0, pay, customer, mpesaRef = '', cashier = 'owner', refs = {}, payTo = {}, level = 'retail', orderRef = '', delivery = null, depositUsed = 0 }) {
  if (!licensed()) throw new Error('This shop is not licensed yet. You can add stock, but selling starts after you pay for a licence (More, Settings, Cloud sync).');
  if (!items.length) throw new Error('Cart is empty');
  const t = cartTotals(items, discount);
  const paid = PAY.reduce((a, [k]) => a + (pay[k] || 0), 0) + (pay.credit || 0);
  if (Math.abs(paid - t.total) > 0.5) throw new Error('Payments do not add up to ' + ksh(t.total));
  if (pay.credit > 0 && !customer) throw new Error('Credit needs the customer phone number');
  let cust = null;
  if (customer && customer.phone) cust = await upsertCustomer(customer);
  const seq = (await db.getSetting('seq', 0)) + 1;
  const d = new Date();
  const no = state.shop.device + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + String(seq).padStart(4, '0');
  const sale = {
    no, rid: newRid(), ts: Date.now(), cashier: cashier === 'owner' || cashier === 'cashier' ? myName() : cashier, cashierId: myId(),
    items: items.map((i) => ({ pid: i.pid, name: i.name, qty: i.qty, price: i.price, cost: i.cost || 0, vat: i.vat || 'B', ...(i.mult && i.mult !== 1 ? { mult: i.mult } : {}), ...(i.serial ? { serial: String(i.serial).trim() } : {}), ...(i.warranty > 0 ? { warrantyUntil: Date.now() + Math.round(i.warranty * 30.4375 * 864e5) } : {}) })),
    ...(level === 'trade' ? { level } : {}), ...(orderRef ? { orderRef } : {}),
    ...(depositUsed > 0 ? { depositUsed } : {}),
    sub: t.sub, discount: t.disc, total: t.total, pay: { cash: pay.cash || 0, mpesa: pay.mpesa || 0, card: pay.card || 0, cheque: pay.cheque || 0, bank: pay.bank || 0, credit: pay.credit || 0 },
    ...(Object.keys(payTo).length ? { payTo } : {}),
    ...(refs.cheque || refs.bank ? { refs: { cheque: String(refs.cheque || '').trim(), bank: String(refs.bank || '').trim() } } : {}),
    mpesaRef, customerId: cust ? cust.id : null, customerPhone: cust ? cust.phone : '',
    ...(delivery ? { delivery: { status: 'new', address: String(delivery.address || '').trim(), fee: Math.max(0, num(delivery.fee)), feePaidBy: delivery.feePaidBy === 'shop' ? 'shop' : 'customer', toName: cust ? cust.name || '' : '', toPhone: cust ? cust.phone : '', createdAt: Date.now() } } : {}),
  };
  const owedBefore = cust ? await customerBalance(cust.id) : 0;
  await db.atomic(['sales', 'products', 'stockMoves', 'settings'], (h, stamp) => {
    h.sales.put(stamp(sale));
    h.settings.put({ key: 'seq', value: seq });
    for (const i of items) {
      const p = state.byId.get(i.pid); if (!p) continue;
      const out = i.qty * (i.mult || 1); p.stock = Math.round((p.stock - out) * 1000) / 1000; fefo(p, out);
      h.products.put(stamp(p));
      h.stockMoves.put(stamp({ pid: p.id, ts: sale.ts, qty: -out, type: 'sale', cost: p.cost, ref: no }));
    }
  });
  if (pay.credit > 0 && cust) {
    const rec = await db.get('customers', cust.id);
    if (owedBefore <= 0.5 || !rec.creditAt) { rec.creditAt = sale.ts; rec.lastNag = 0; rec.nagCount = 0; rec.promise = null; if (rec.stoppedBy !== 'customer') { rec.remindersOff = false; rec.stoppedBy = ''; } await db.put('customers', rec); }
  }
  await loadProducts();
  const low = items.map((i) => state.byId.get(i.pid)).filter((p) => p && p.stock <= p.minStock);
  return { sale, low, customer: cust };
}
export async function voidSale(id, by = 'owner') {
  const s = await db.get('sales', id); if (!s || s.voided) throw new Error('Already voided');
  s.voided = true; s.voidedBy = by; s.voidedAt = Date.now();
  await db.atomic(['sales', 'products', 'stockMoves'], (h, stamp) => {
    h.sales.put(stamp(s));
    for (const i of s.items) {
      const p = state.byId.get(i.pid); if (!p) continue;
      const back = i.qty * (i.mult || 1); p.stock += back; h.products.put(stamp(p));
      h.stockMoves.put(stamp({ pid: p.id, ts: Date.now(), qty: back, type: 'return', cost: p.cost, ref: s.no }));
    }
  });
  await loadProducts();
}
// The agreed price was not typed at the till: fix the prices on a finished sale. The difference is booked to one payment kind.
export async function editSalePrices(id, prices, mode, by = 'owner') {
  const s = await db.get('sales', id); if (!s || s.voided) throw new Error('This sale is returned, it cannot be edited');
  const was = s.items.map((i) => i.price);
  const items = s.items.map((i, k) => { const np = prices[k] != null && prices[k] !== '' ? num(prices[k]) : i.price; if (np !== i.price && returnedQty(s, k) > 0) throw new Error(i.name + ' was partly returned, its price cannot change'); return { ...i, price: np }; });
  const sub = items.reduce((a, i) => a + i.qty * i.price, 0); const disc = Math.min(s.discount || 0, sub); const total = sub - disc;
  const delta = Math.round((total - s.total) * 100) / 100;
  if (Math.abs(delta) < 0.5) throw new Error('No price changed');
  const pay = { ...s.pay };
  if (delta < 0) { if ((pay[mode] || 0) < -delta - 0.01) throw new Error('That payment is smaller than the difference'); pay[mode] = Math.round(((pay[mode] || 0) + delta) * 100) / 100; }
  else { if (mode === 'credit' && !s.customerId) throw new Error('Credit needs a customer on the sale'); pay[mode] = (pay[mode] || 0) + delta; }
  s.items = items; s.sub = sub; s.discount = disc; s.total = total; s.pay = pay; (s.edits = s.edits || []).push({ ts: Date.now(), by, was, delta, mode });
  await db.atomic(['sales'], (h, stamp) => { h.sales.put(stamp(s)); });
  await audit('sale-edit', s.no + ' prices changed, total ' + (delta < 0 ? '-' : '+') + ksh(Math.abs(delta)) + ' (' + mode + ')');
  return s;
}
// A sale line keyed in as a custom item ("Other") is tied to a real product afterwards: an existing one, or a new one made from the line.
// The money stays as it was. Existing product: stock goes down by the quantity sold (unless takeStock is false). New product: stock = what is on the shelf now.
export async function linkSaleItem(saleId, idx, { pid, newName, cost, stockNow, takeStock = true, by = 'owner' }) {
  const s = await db.get('sales', saleId); if (!s || s.voided) throw new Error('This sale is returned, it cannot be edited');
  const line = s.items[idx]; if (!line) throw new Error('Item not found'); if (line.pid) throw new Error('This item is already a product');
  if (returnedQty(s, idx) > 0) throw new Error('Part of this item was returned, it cannot be changed');
  let p; let made = false;
  if (pid) { p = state.byId.get(pid); if (!p) throw new Error('Product not found'); }
  else {
    const name = String(newName || line.name).trim(); if (!name) throw new Error('Name needed');
    p = await saveProduct({ name, price: line.price, cost: num(cost), stock: num(stockNow), unit: 'pcs' }); made = true;
  }
  s.items[idx] = { ...line, pid: p.id, name: p.name, cost: num(cost) > 0 ? num(cost) : (p.cost || 0), vat: p.vat || line.vat || 'B' };
  (s.edits = s.edits || []).push({ ts: Date.now(), by, linked: p.name, was: [line.name] });
  await db.atomic(['sales', 'products', 'stockMoves'], (h, stamp) => {
    h.sales.put(stamp(s));
    if (!made && takeStock) {
      const out = line.qty; p.stock = Math.round((p.stock - out) * 1000) / 1000; fefo(p, out); h.products.put(stamp(p));
      h.stockMoves.put(stamp({ pid: p.id, ts: Date.now(), qty: -out, type: 'sale', cost: p.cost, ref: s.no }));
    }
  });
  await loadProducts(); await audit('sale-edit', s.no + ': ' + line.name + ' linked to ' + p.name + (made ? ' (new product)' : ''));
  return s;
}
// Customer changed their mind about some items after paying: put them back in stock and record how the money was handled.
export const returnedQty = (s, idx) => (s.returns || []).reduce((a, r) => a + r.items.filter((x) => x.i === idx).reduce((b, x) => b + x.qty, 0), 0);
export async function returnItems(saleId, picks, mode = 'cash', by = 'owner') {
  const s = await db.get('sales', saleId); if (!s || s.voided) throw new Error('This sale is already returned');
  s.returns = s.returns || []; const f = s.sub ? s.total / s.sub : 1; const items = []; let amount = 0;
  for (const { i, qty } of picks) {
    const line = s.items[i]; if (!line) continue;
    const left = line.qty - returnedQty(s, i); const q = num(qty);
    if (q > left + 1e-9) throw new Error('Only ' + left + ' left to return on ' + line.name);
    if (q <= 0) continue;
    items.push({ i, pid: line.pid, mult: line.mult || 1, name: line.name, qty: q, price: line.price, cost: line.cost || 0 }); amount += q * line.price * f;
  }
  if (!items.length) throw new Error('Nothing left to return on those items');
  amount = Math.round(amount * 100) / 100;
  s.returns.push({ ts: Date.now(), by, mode, amount, items });
  await db.atomic(['sales', 'products', 'stockMoves'], (h, stamp) => {
    h.sales.put(stamp(s));
    for (const it of items) {
      const p = it.pid && state.byId.get(it.pid); if (!p) continue;
      const back = it.qty * (it.mult || 1); p.stock += back; h.products.put(stamp(p));
      h.stockMoves.put(stamp({ pid: p.id, ts: Date.now(), qty: back, type: 'return', cost: p.cost, ref: s.no }));
    }
  });
  await loadProducts();
  return { amount, mode };
}
export async function recentSales(n = 40) {
  const a = (await db.all('sales')).sort((x, y) => y.ts - x.ts);
  return a.slice(0, n);
}

// ---------- money / dashboard ----------
export async function stats(from, to) {
  const sales = (await db.range('sales', 'ts', from, to - 1)).filter((s) => !s.voided);
  const pays = (await db.range('payments', 'ts', from, to - 1)).filter((p) => !p.voided);
  const exps = (await db.range('expenses', 'ts', from, to - 1)).filter((e) => !e.deleted);
  const moves = await db.range('stockMoves', 'ts', from, to - 1);
  const r = { sales: 0, count: sales.length, cash: 0, mpesa: 0, card: 0, cheque: 0, bank: 0, credit: 0, collected: { cash: 0, mpesa: 0, card: 0, cheque: 0, bank: 0 }, expenses: 0, expByCat: {}, stockBought: 0, cogs: 0, items: 0, top: {}, cashier: {} };
  for (const s of sales) {
    r.sales += s.total; for (const [k] of PAY) r[k] += s.pay[k] || 0; r.credit += s.pay.credit;
    for (const i of s.items) { r.cogs += i.cost * i.qty; r.items += i.qty; const t = (r.top[i.name] ||= { qty: 0, amt: 0 }); t.qty += i.qty; t.amt += i.qty * i.price; }
    const c = (r.cashier[s.cashierId || s.cashier] ||= { name: s.cashier, count: 0, amt: 0, credit: 0 }); c.count++; c.amt += s.total; c.credit += s.pay.credit || 0;
    for (const rt of s.returns || []) {
      r.sales -= rt.amount;
      for (const it of rt.items) { r.cogs -= it.cost * it.qty; r.items -= it.qty; const t = r.top[it.name]; if (t) { t.qty -= it.qty; t.amt -= it.qty * it.price; } }
      if (rt.mode === 'credit') r.credit -= rt.amount; else if (r[rt.mode] !== undefined) r[rt.mode] -= rt.amount;
    }
  }
  for (const p of pays) r.collected[p.mode] = (r.collected[p.mode] || 0) + p.amount;
  for (const e of exps) { r.expenses += e.amount; const k = e.category || 'Other'; r.expByCat[k] = (r.expByCat[k] || 0) + e.amount; }
  for (const m of moves) if (m.type === 'receive') r.stockBought += m.qty * m.cost;
  r.moneyIn = PAY.reduce((a, [k]) => a + r[k] + (r.collected[k] || 0), 0);
  r.moneyOut = r.expenses + r.stockBought;
  r.profit = r.sales - r.cogs - r.expenses;
  r.net = r.moneyIn - r.moneyOut;
  return r;
}
// Sales and gross profit per hour (one day), per day (up to 40 days) or per month (a year), for the dashboard charts.
export async function series(from, to) {
  const span = to - from; const day = 86400000;
  const sales = (await db.range('sales', 'ts', from, to - 1)).filter((s) => !s.voided);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let n, idx, labels;
  if (span <= day * 1.01) { n = (Date.now() >= from && Date.now() < to) ? new Date().getHours() + 1 : 24; idx = (ts) => new Date(ts).getHours(); labels = Array.from({ length: n }, (_, i) => String(i).padStart(2, '0')); }
  else if (span <= day * 40) {
    n = Math.max(1, Math.round(span / day)); idx = (ts) => Math.min(n - 1, Math.floor((ts - from) / day));
    labels = Array.from({ length: n }, (_, i) => { const d = new Date(from + i * day); return n <= 8 ? WD[d.getDay()] + ' ' + d.getDate() : String(d.getDate()); });
  } else {
    const a = new Date(from), z = new Date(to - 1); n = (z.getFullYear() - a.getFullYear()) * 12 + z.getMonth() - a.getMonth() + 1;
    idx = (ts) => { const d = new Date(ts); return (d.getFullYear() - a.getFullYear()) * 12 + d.getMonth() - a.getMonth(); };
    labels = Array.from({ length: n }, (_, i) => MON[(a.getMonth() + i) % 12]);
  }
  const out = { labels, sales: new Array(n).fill(0), profit: new Array(n).fill(0) };
  for (const s of sales) {
    const i = idx(s.ts); if (i < 0 || i >= n) continue; const f = s.sub ? s.total / s.sub : 1;
    out.sales[i] += s.total; out.profit[i] += s.items.reduce((a, it) => a + (it.price - (it.cost || 0)) * it.qty * f, 0);
    for (const rt of s.returns || []) { out.sales[i] -= rt.amount; out.profit[i] -= rt.amount - rt.items.reduce((a, it) => a + (it.cost || 0) * it.qty, 0); }
  }
  return out;
}
export function periods() {
  const t = startOfDay(); const d = new Date();
  const mStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const lmStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const yStart = new Date(d.getFullYear(), 0, 1).getTime();
  const wStart = addDays(t, -((d.getDay() + 6) % 7));
  return [
    ['Today', t, addDays(t, 1)], ['Yesterday', addDays(t, -1), t], ['This week', wStart, addDays(t, 1)],
    ['This month', mStart, addDays(t, 1)], ['Last month', lmStart, mStart], ['This year', yStart, addDays(t, 1)],
  ];
}
export async function addExpense(e) {
  e.amount = num(e.amount); if (e.amount <= 0) throw new Error('Amount needed');
  e.ts = e.ts || Date.now(); return db.put('expenses', e);
}

// ---------- VAT (KRA eTIMS tax classes; prices are VAT inclusive) ----------
export const VAT_RATES = { A: 0, B: 16, C: 0, D: 0, E: 8 };
export const VAT_NAMES = { B: 'B 16%', E: 'E 8%', A: 'A exempt', C: 'C zero-rated' };
export function vatBreakdown(sale) {
  const f = sale.sub ? sale.total / sale.sub : 1; const out = {};
  for (const i of sale.items) {
    const k = i.vat || 'B'; const gross = i.qty * i.price * f; const rate = VAT_RATES[k] || 0;
    const o = (out[k] ||= { rate, gross: 0, net: 0, vat: 0 });
    const net = gross / (1 + rate / 100); o.gross += gross; o.net += net; o.vat += gross - net;
  }
  return out;
}
export const vatTotal = (sale) => Object.values(vatBreakdown(sale)).reduce((a, x) => a + x.vat, 0);
const newRid = () => (Math.random().toString(36).slice(2, 10) + '00000000').slice(0, 8);
// The shop's website address (own domain, or the DukaPOS shop page) once it is published. Receipts link to it.
export const receiptUrl = (sale) => (state.shop.siteUrl && sale && sale.rid ? state.shop.siteUrl + '/r/' + sale.rid : '');
export const visitLine = () => (state.shop.siteUrl ? 'Visit us at ' + state.shop.siteUrl.replace(/^https?:\/\//, '') + ' to buy your products online' : '');
export function receiptData(sale, balance = 0) {
  const sh = state.shop; const m = (n) => ksh(n).replace('KSh ', '');
  const pays = [];
  if (sale.pay.cash) pays.push(['Cash', m(sale.pay.cash)]);
  if (sale.pay.mpesa) pays.push(['M-Pesa' + (sale.mpesaRef ? ' ' + sale.mpesaRef : ''), m(sale.pay.mpesa)]);
  if (sale.pay.card) pays.push(['Card', m(sale.pay.card)]);
  if (sale.pay.cheque) pays.push(['Cheque' + (sale.refs && sale.refs.cheque ? ' ' + sale.refs.cheque : ''), m(sale.pay.cheque)]);
  if (sale.pay.bank) pays.push(['Bank transfer' + (sale.refs && sale.refs.bank ? ' ' + sale.refs.bank : ''), m(sale.pay.bank)]);
  if (sale.pay.credit) pays.push(['Credit', m(sale.pay.credit)]);
  const vat = sh.vatOn ? Object.entries(vatBreakdown(sale)).filter(([, x]) => x.rate > 0).map(([k, x]) => ['VAT ' + VAT_NAMES[k] + ' incl', m(x.vat)]) : [];
  return { shop: sh.name, phone: sh.phone, pin: sh.vatOn ? sh.kraPin : '', no: sale.no, when: dateStr(sale.ts) + ' ' + timeStr(sale.ts),
    items: sale.items.map((i) => ({ name: i.name, qty: i.qty, price: m(i.price), total: m(i.qty * i.price), extra: [i.serial && 'Serial ' + i.serial, i.warrantyUntil && 'Warranty to ' + dateStr(i.warrantyUntil)].filter(Boolean).join(', ') })),
    discount: sale.discount ? m(sale.discount) : '', total: m(sale.total), pays, vat, balance: balance > 0 ? m(balance) : '', footer: sh.footer, rid: sale.rid || '', link: receiptUrl(sale), visit: visitLine() };
}

// ---------- SMS outbox ----------
export async function queueSms(phone, text, type, meta = {}) {
  const n = normPhone(phone); if (!n) return null;
  return db.put('outbox', { phone: n, text, type, ts: Date.now(), status: 'queued', ...meta });
}
export function receiptText(sale, balance) {
  const lines = [state.shop.name + ' receipt ' + sale.no];
  lines.push(sale.items.map((i) => (i.qty !== 1 ? i.qty + ' x ' : '') + i.name + ' ' + (i.qty * i.price) + (i.warrantyUntil ? ' (warranty to ' + dateStr(i.warrantyUntil) + (i.serial ? ', serial ' + i.serial : '') + ')' : '')).join(', '));
  if (sale.discount) lines.push('Discount ' + sale.discount);
  lines.push('Total ' + ksh(sale.total));
  const modes = [];
  if (sale.pay.cash) modes.push('Cash ' + sale.pay.cash);
  if (sale.pay.mpesa) modes.push('M-Pesa ' + sale.pay.mpesa + (sale.mpesaRef ? ' (' + sale.mpesaRef + ')' : ''));
  if (sale.pay.card) modes.push('Card ' + sale.pay.card);
  if (sale.pay.cheque) modes.push('Cheque ' + sale.pay.cheque);
  if (sale.pay.bank) modes.push('Bank transfer ' + sale.pay.bank);
  if (sale.pay.credit) modes.push('On credit ' + sale.pay.credit);
  lines.push('Paid: ' + modes.join(', '));
  if (state.shop.vatOn) lines.push('Incl VAT ' + ksh(vatTotal(sale)) + (state.shop.kraPin ? ', PIN ' + state.shop.kraPin : ''));
  if (balance > 0) lines.push('Your balance: ' + ksh(balance));
  lines.push(state.shop.footer);
  const link = receiptUrl(sale); if (link) lines.push('Your receipt: ' + link);
  const vis = visitLine(); if (vis) lines.push(vis);
  return lines.join('. ').replace(/\.\./g, '.');
}
export async function queueReceipt(sale, balance) {
  if (!state.shop.siteUrl || !sale.rid) return;
  const q = (await db.getSetting('receiptQ', [])) || []; const d = receiptData(sale, balance);
  q.push({ rid: d.rid, no: d.no, when: d.when, items: d.items, discount: d.discount, total: d.total, pays: d.pays, vat: d.vat, balance: d.balance, footer: d.footer });
  await db.setSetting('receiptQ', q.slice(-300));
}
export const STOP_NOTE = ' Reply STOP to opt out.';
export async function outboxList() { return (await db.all('outbox')).sort((a, b) => b.ts - a.ts); }

// Hand queued texts to the Android app (one at a time, paced there). No bridge = texts wait for manual send.
export async function flushOutbox() {
  const B = window.AndroidBridge;
  if (!B || !B.sendSms) return relayOut();
  const q = (await db.byIndex('outbox', 'status', 'queued')).sort((a, b) => a.ts - b.ts).slice(0, 25);
  for (const m of q) { m.status = 'sending'; await db.put('outbox', m); B.sendSms(m.id, m.phone, m.text); }
  return q.length;
}
// A computer has no SIM: its texts go to the phone chosen as the shop's SMS phone (shop.smsGateway), which sends them and reports back.
async function relayOut() {
  if (!state.shop.smsGateway) return 0;
  if (!(await db.getSetting('hub', null)) && !(await db.getSetting('cloud', null))) return 0;
  const q = (await db.byIndex('outbox', 'status', 'queued')).sort((a, b) => a.ts - b.ts).slice(0, 25);
  for (const m of q) {
    await db.put('smsq', { id: m.id, phone: m.phone, text: m.text, type: m.type, ts: m.ts, status: 'queued', from: state.shop.device, gateway: state.shop.smsGateway });
    m.status = 'relayed'; await db.put('outbox', m);
  }
  return q.length;
}
// On the SMS phone: send what other devices asked for.
export async function processRelay() {
  const B = window.AndroidBridge; if (!B || !B.sendSms || !state.shop.smsGateway || state.shop.smsGateway !== state.shop.device) return 0;
  const q = (await db.all('smsq')).filter((m) => m.status === 'queued' && m.from !== state.shop.device).sort((a, b) => a.ts - b.ts).slice(0, 25);
  for (const m of q) { m.status = 'sending'; await db.put('smsq', m); B.sendSms('q:' + m.id, m.phone, m.text); }
  return q.length;
}
// On the computer: copy the SMS phone's answer (sent / failed) back to the local outbox.
export async function relayStatus() {
  for (const m of await db.all('smsq')) {
    if (m.from !== state.shop.device || (m.status !== 'sent' && m.status !== 'failed')) continue;
    const o = await db.get('outbox', m.id);
    if (o && o.status === 'relayed') { o.status = m.status; o.err = m.err || ''; o.sentAt = m.sentAt || Date.now(); await db.put('outbox', o); }
  }
}
export async function smsResult(id, ok, err) {
  if (String(id).startsWith('q:')) { const m = await db.get('smsq', String(id).slice(2)); if (!m) return; m.status = ok ? 'sent' : 'failed'; m.err = err || ''; m.sentAt = Date.now(); await db.put('smsq', m); return; }
  const m = await db.get('outbox', id); if (!m) return;
  m.status = ok ? 'sent' : 'failed'; m.err = err || ''; m.sentAt = Date.now(); await db.put('outbox', m);
}
export async function markOutbox(id, status) { const m = await db.get('outbox', id); m.status = status; await db.put('outbox', m); }
export async function retryOutbox(id) { return markOutbox(id, 'queued'); }

// ---------- credit reminders (checked when the app opens and every 30 min) ----------
// With a date: first text on that day. Without one: first text a gap (default 2 days) after the sale. Then one text every gap until paid or stopped.
const gapMs = () => (num(state.shop.credGap) || 2) * 86400000;
export function creditSchedule(c) {
  const gapD = num(state.shop.credGap) || 2; const gap = gapMs(); const now = Date.now();
  const overdue = !!(c.promise && c.promise < now);
  if (c.remindersOff) return { text: c.stoppedBy === 'customer' ? 'texts stopped (customer replied STOP)' : 'texts stopped', overdue, next: 0 };
  const first = c.promise ? (c.promiseExact ? c.promise : startOfDay(c.promise)) : (c.creditAt || c.created || now) + gap;
  const next = Math.max(first, c.lastNag ? c.lastNag + gap : 0);
  const base = c.promise ? (c.promiseExact ? 'text at ' + timeStr(c.promise) + (startOfDay(c.promise) === startOfDay(now) ? '' : ' ' + dateStr(c.promise)) : 'will pay ' + dateStr(c.promise)) : 'no date, texting every ' + gapD + ' day' + (gapD > 1 ? 's' : '');
  return { text: base + ' · next text ' + (next <= now ? 'today' : dateStr(next)), overdue, next };
}
// Unpaid credit sales and written-down debts, oldest first. A payment aimed at one debt (forKey) goes there first; the rest is applied to the oldest.
export async function creditLines(cid) {
  const cu = await db.get('customers', cid);
  const sales = [...((cu && cu.opening) || []).map((o) => ({ key: 'o:' + o.ts, ts: o.ts, pay: { credit: o.amount }, total: o.amount, items: [{ name: o.note || 'Earlier balance', qty: 1 }] })), ...(await db.byIndex('sales', 'customerId', cid)).filter((s) => !s.voided && s.pay.credit > 0).map((s) => ({ ...s, key: 's:' + s.id }))].sort((a, b) => a.ts - b.ts);
  const pays = (await db.byIndex('payments', 'customerId', cid)).filter((p) => !p.voided);
  const owedOf = (s) => s.pay.credit - (s.returns || []).filter((r) => r.mode === 'credit').reduce((a, r) => a + r.amount, 0);
  const got = new Map(); let loose = 0;
  for (const p of pays) {
    const t = p.forKey && sales.find((s) => s.key === p.forKey);
    if (!t) { loose += p.amount; continue; }
    const room = owedOf(t) - (got.get(t.key) || 0); const take = Math.max(0, Math.min(p.amount, room));
    got.set(t.key, (got.get(t.key) || 0) + take); loose += p.amount - take;
  }
  const out = [];
  for (const s of sales) {
    let owed = owedOf(s); if (owed <= 0) continue;
    let take = got.get(s.key) || 0; const more = Math.min(loose, owed - take); loose -= more; take += more; owed -= take;
    if (owed > 0.5) out.push({ key: s.key, ts: s.ts, items: s.items.map((i) => (i.qty !== 1 ? i.qty + ' x ' : '') + i.name).join(', '), total: s.total, paid: s.total - s.pay.credit + take, owed });
  }
  return out;
}
// "item (date) KSh owed" for each open debt, so the customer sees exactly what the total is made of.
const debtList = (lines, max = 8) => {
  const sh = (ts) => new Date(ts).toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
  return lines.slice(0, max).map((l) => l.items + ' (' + sh(l.ts) + ') ' + ksh(l.owed)).join('; ') + (lines.length > max ? '; and ' + (lines.length - max) + ' more' : '');
};
export function creditText(c, balance, lines = []) {
  const nm = c.name ? ' ' + c.name.split(' ')[0] : '';
  const detail = lines.length ? ' You owe: ' + debtList(lines) + '.' : '';
  const due = c.promise && !c.promiseExact ? ' You promised to pay on ' + dateStr(c.promise) + '.' : '';
  const how = payInfoText() ? ' Please pay ' + payInfoText() + '.' : ' Please pay by M-Pesa or visit us.';
  return 'Hello' + nm + ', this is ' + state.shop.name + '.' + detail + ' Total owed ' + ksh(balance) + '.' + due + how + ' Reply STOP to stop these reminders.';
}
// Sent when a payment is recorded: what we got, which debt it cleared, and what is still owed.
export function creditPaidText(c, amount, target, left, lines) {
  const nm = c.name ? ' ' + c.name.split(' ')[0] : '';
  if (left < -0.5) return 'Hello' + nm + ', this is ' + state.shop.name + '. We received your ' + ksh(amount) + ' as a deposit. You now have ' + ksh(-left) + ' with us to spend. Thank you!';
  const got = 'We received your ' + ksh(amount) + (target ? ' for ' + target.items + '' : '');
  if (left <= 0.5) return 'Hello' + nm + ', this is ' + state.shop.name + '. ' + got + '. Your account is now fully paid. Thank you!';
  return 'Hello' + nm + ', this is ' + state.shop.name + '. ' + got + '. Remaining ' + ksh(left) + (lines.length ? ': ' + debtList(lines) : '') + '. Thank you.';
}
export async function sendCreditReminder(c) {
  const bal = c.balance !== undefined ? c.balance : await customerBalance(c.id);
  await queueSms(c.phone, creditText(c, bal, await creditLines(c.id)), 'credit', { customerId: c.id });
  const rec = await db.get('customers', c.id); rec.lastNag = Date.now(); rec.nagCount = (rec.nagCount || 0) + 1; await db.put('customers', rec);
}
export async function setRemindersOff(cid, off, by = 'owner') {
  const c = await db.get('customers', cid); c.remindersOff = !!off; c.stoppedBy = off ? by : ''; await db.put('customers', c);
}
// Reminder texts go out at one fixed hour (default 10:00), not whenever the till happens to be open.
export const credHour = () => { const h = Number(state.shop.credHour); return h >= 0 && h <= 23 && state.shop.credHour !== '' && state.shop.credHour != null ? h : 10; };
const isDue = (c, at, gap) => {
  if (c.remindersOff || c.optOutCredit || (c.nagCount || 0) >= 20) return false;
  const first = c.promise ? (c.promiseExact ? c.promise : startOfDay(c.promise)) : (c.creditAt || c.created || at) + gap;
  if (at < first) return false;
  return !(c.lastNag && at - c.lastNag < gap - 3600000);
};
// Who will be texted at the next send time (today's hour if it is still ahead, otherwise tomorrow's).
export async function nextReminders() {
  const now = new Date(); const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), credHour()).getTime();
  const when = at > now.getTime() ? at : at + 864e5; const gap = gapMs();
  const list = (await debtors()).filter((c) => isDue(c, when, gap));
  return { when, list, total: list.reduce((a, d) => a + d.balance, 0) };
}
export async function creditReminders() {
  if (new Date().getHours() < credHour()) return 0;
  const ds = await debtors(); let n = 0; const now = Date.now(); const gap = gapMs();
  for (const c of ds) {
    if (!isDue(c, now, gap)) continue;
    await sendCreditReminder(c); n++;
  }
  return n;
}

// ---------- waitlist ----------
export const waitingFor = (pid) => state.waiters ? state.waiters.filter((w) => w.pid === pid && !w.notified) : [];
export async function loadWaiters() { state.waiters = (await db.all('waitlist')).filter((w) => !w.deleted); }
export async function addWaiter({ pid, phone, name, want, photo = '' }) {
  want = String(want || '').trim(); pid = pid || null; if (!pid && !want) throw new Error('Say what they want');
  // A phone number is optional when it is just a note of what people ask for; without one they cannot be texted later.
  const n = String(phone || '').trim() ? normPhone(phone) : ''; if (String(phone || '').trim() && !n) throw new Error('Phone number looks wrong');
  await loadWaiters();
  const dup = n && state.waiters.find((w) => !w.notified && w.phone === n && (pid ? w.pid === pid : !w.pid && (w.want || '').toLowerCase() === want.toLowerCase()));
  if (dup) { if (photo && !dup.photo) { dup.photo = photo; await db.put('waitlist', dup); await loadWaiters(); } return dup; }
  const known = n && state.waiters.find((w) => w.phone === n && w.name); const cu = n ? await customerByPhone(n) : null;
  const w = { pid, want: pid ? '' : want, phone: n, name: name || (known && known.name) || (cu && cu.name) || '', ts: Date.now(), notified: false, ...(photo ? { photo } : {}) };
  await db.put('waitlist', w); await loadWaiters(); return w;
}
// Change what one person asked for (a catalogue product or free words like "brake fluid DOT4"), or the name on all their lines.
export async function editWaiter(id, { pid, want, name, photo }) {
  const w = (await db.all('waitlist')).find((x) => x.id === id); if (!w) throw new Error('Entry not found');
  if (pid !== undefined || want !== undefined) { w.pid = pid || null; w.want = pid ? '' : String(want || '').trim(); if (!w.pid && !w.want) throw new Error('Say what they want'); }
  if (photo !== undefined) { if (photo) w.photo = photo; else delete w.photo; }
  await db.put('waitlist', w);
  if (name !== undefined) for (const o of (await db.all('waitlist')).filter((x) => x.phone === w.phone && !x.deleted)) { o.name = String(name).trim(); await db.put('waitlist', o); }
  await loadWaiters(); return w;
}
export async function removeWaiter(id) {
  const w = (await db.all('waitlist')).find((x) => x.id === id); if (!w) return; w.deleted = true; await db.put('waitlist', w); await loadWaiters();
}
// What people keep asking for: every request grouped by product (or by the words typed), most asked first. One photo per item is shared by all its requests.
export function demandList() {
  const g = new Map();
  for (const w of state.waiters || []) {
    const k = w.pid ? 'p' + w.pid : 'w' + String(w.want || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const o = g.get(k) || { key: k, label: waiterLabel(w), pid: w.pid || null, phones: new Set(), photo: '', last: 0 };
    o.phones.add(w.phone || 'n' + w.id); if (w.photo && !o.photo) o.photo = w.photo; o.last = Math.max(o.last, w.ts || 0); g.set(k, o);
  }
  return [...g.values()].map((o) => ({ ...o, n: o.phones.size })).sort((a, b) => b.n - a.n || b.last - a.last);
}
export const waiterLabel = (w) => { const p = w.pid && state.byId.get(w.pid); return p ? p.name : (w.want || 'Item removed'); };
async function smsWaiter(w, p, text) {
  const msg = text || (state.shop.name + ': ' + p.name + ' is back in stock at ' + ksh(p.price) + '. Come and get yours.');
  await queueSms(w.phone, msg, 'waitlist'); w.notified = true; w.notifiedAt = Date.now(); w.pid = w.pid || p.id; await db.put('waitlist', w);
}
export async function notifyWaiters(pid, text) {
  const p = state.byId.get(pid); let n = 0;
  for (const w of waitingFor(pid).filter((x) => x.phone)) {
    if (p) await smsWaiter(w, p, text); else { await queueSms(w.phone, text || (state.shop.name + ': the item you asked for is back in stock. Come and get yours.'), 'waitlist'); w.notified = true; w.notifiedAt = Date.now(); await db.put('waitlist', w); }
    n++;
  }
  await loadWaiters(); return n;
}
// Runs by itself when a product comes into stock: texts everyone who asked for it, by product or by the words they gave (every word must be in the product's name, brand, part no or fits).
export async function autoNotifyWaiters(p) {
  if (!p || num(p.stock) <= 0) return 0;
  await loadWaiters();
  const words = (t) => String(t || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((x) => x.replace(/s$/, ''));
  const have = new Set(words([p.name, p.brand, p.partNo, p.category, p.fits, p.xref].join(' ')));
  let n = 0;
  for (const w of state.waiters.filter((x) => !x.notified && !x.pid && x.want && x.phone)) { const ww = words(w.want); if (ww.length && ww.every((x) => have.has(x))) { await smsWaiter(w, p); n++; } }
  n += await notifyWaiters(p.id);
  if (n) flushOutbox();
  return n;
}

// ---------- campaigns (offers, restock, new arrivals) ----------
export async function audience({ kind, pid, days = 30 }) {
  const cs = (await db.all('customers')).filter((c) => c.offers && !c.optOut);
  if (kind === 'all') return cs;
  const sales = (await db.all('sales')).filter((s) => !s.voided);
  const last = new Map(); const bought = new Set();
  for (const s of sales) {
    if (!s.customerId) continue;
    last.set(s.customerId, Math.max(last.get(s.customerId) || 0, s.ts));
    if (pid && s.items.some((i) => i.pid === pid)) bought.add(s.customerId);
  }
  if (kind === 'bought') return cs.filter((c) => bought.has(c.id));
  if (kind === 'inactive') return cs.filter((c) => (last.get(c.id) || c.created) < Date.now() - days * 86400000);
  if (kind === 'top') return cs.map((c) => ({ c, t: sales.filter((s) => s.customerId === c.id).reduce((a, s) => a + s.total, 0) })).sort((a, b) => b.t - a.t).slice(0, 20).map((x) => x.c);
  return [];
}
export async function sendCampaign(list, text) {
  let n = 0;
  for (const c of list) { await queueSms(c.phone, text + STOP_NOTE, 'offer', { customerId: c.id }); n++; }
  return n;
}
// An incoming reply of STOP opts the customer out of offers for good.
export async function handleInboundSms(phone, text) {
  if (/^\s*(yes|take|claim)\b/i.test(text)) return claimDelivery(phone, text);
  if (!/^\s*stop\b/i.test(text)) return false;
  const c = await customerByPhone(phone); if (!c) return false;
  c.optOut = true; c.offers = false; c.remindersOff = true; c.stoppedBy = 'customer'; await db.put('customers', c); return true;
}

// ---------- M-Pesa SMS feed ----------
export async function ingestMpesa(text, ts = Date.now(), from = '') {
  const m = parseIncoming(text, from); if (!m) return null;
  if (await db.get('mpesa', m.code)) return null;
  const rec = { id: m.code, ...m, ts, status: m.dir === 'loan' ? 'other' : 'unmatched', updatedAt: ts, _dirty: 1 };
  if (m.channel !== 'mpesa' || m.dir !== 'in') delete rec.raw;
  await db.put('mpesa', rec);
  try { await autoMatchSale(rec); } catch (e) { console.warn(e); }
  if (typeof window !== 'undefined' && window.dukaPayBar) window.dukaPayBar();
  return rec;
}
// A sale taken as M-Pesa/bank in the last 6 hours with no code typed, for exactly this amount: attach the payment to it without asking.
async function autoMatchSale(rec) {
  if ((rec.dir || 'in') !== 'in') return;
  const k = rec.channel === 'bank' ? 'bank' : 'mpesa';
  const hits = (await db.all('sales')).filter((s) => !s.voided && !s.mpesaRef && !s.payMatched && s.ts > rec.ts - 6 * 3600000 && s.ts < rec.ts + 3600000 && Math.abs((s.pay && s.pay[k] || 0) - rec.amount) < 0.5);
  if (hits.length !== 1) return;
  const sale = hits[0]; sale.mpesaRef = rec.code; sale.payMatched = 1; sale.updatedAt = Date.now(); sale._dirty = 1;
  await db.put('sales', sale);
  rec.status = 'used'; rec.saleNo = sale.no; rec.auto = 1; rec.updatedAt = Date.now(); rec._dirty = 1; await db.put('mpesa', rec);
}
export async function addStkReceipt({ code, amount, phone }) {
  if (!code || await db.get('mpesa', code)) return;
  await db.put('mpesa', { id: code, code, amount, name: '', phone: phone || '', ts: Date.now(), status: 'unmatched', source: 'stk' });
}
export async function unmatchedMpesa(maxAgeH = 12) {
  return (await db.all('mpesa')).filter((x) => x.status === 'unmatched' && (x.dir || 'in') === 'in' && x.ts > Date.now() - maxAgeH * 3600000).sort((a, b) => b.ts - a.ts);
}
// Money sent OUT from this phone (M-Pesa or bank) that nobody has said what it was for yet.
export async function unmatchedOut(maxAgeH = 24 * 7) {
  return (await db.all('mpesa')).filter((x) => x.status === 'unmatched' && x.dir === 'out' && x.ts > Date.now() - maxAgeH * 3600000).sort((a, b) => b.ts - a.ts);
}
export async function allMpesa() {
  const all = await db.all('mpesa');
  for (const m of all) { // older records saved before the sender-name reading was fixed: read the name again from the saved text
    if (m.name || !m.raw || m.nameTried) continue;
    const r = parseMpesa(m.raw); m.nameTried = 1; if (r && (r.name || r.phone)) { m.name = r.name; m.phone = m.phone || r.phone; } m.updatedAt = Date.now(); m._dirty = 1; await db.put('mpesa', m);
  }
  return all.sort((a, b) => b.ts - a.ts);
}
export async function markMpesa(code, status, extra = {}) { const m = await db.get('mpesa', code); Object.assign(m, { status }, extra); await db.put('mpesa', m); }
// Record the answer to "what was this payment for?": items sold (stock down), the rest paid cash or left on credit, and/or a part that paid a debt.
export async function recordPaymentMatch(m, { lines = [], restMode = 'cash', cust = null, promise = null, debt = null }) {
  const key = m.channel === 'bank' ? 'bank' : 'mpesa'; const debtAmt = debt ? num(debt.amt) : 0;
  if (debtAmt > 0) { if (!debt.cid) throw new Error('Choose who paid the debt'); const b = await customerBalance(debt.cid); if (debtAmt > b + 0.5) throw new Error('They owe only ' + ksh(Math.max(0, b))); }
  if (!lines.length) { if (!(debtAmt > 0)) throw new Error('Nothing to record'); await creditPayment(debt.cid, debtAmt, key, m.code); await markMpesa(m.code, 'used', { debtor: debt.cid }); return null; }
  const applied = Math.max(0, Math.round((m.amount - debtAmt) * 100) / 100);
  const t = lines.reduce((a, l) => a + num(l.price) * num(l.qty), 0); const rest = Math.round((t - applied) * 100) / 100;
  if (rest < -0.5) throw new Error(ksh(-rest) + ' of the payment is not placed yet');
  const pay = { [key]: applied }; const onCredit = rest > 0.5 && restMode === 'credit'; if (rest > 0.5) pay[onCredit ? 'credit' : 'cash'] = rest;
  if (onCredit && !(cust && cust.phone)) throw new Error('Add the phone number of the person who will pay the rest');
  const r = await makeSale({ items: lines.map((l) => ({ ...l, price: num(l.price), qty: num(l.qty) })), pay, mpesaRef: m.code, refs: m.channel === 'bank' ? { bank: m.code } : {}, customer: cust });
  if (onCredit && r.customer && promise) await setPromise(r.customer.id, promise, false);
  if (debtAmt > 0) await creditPayment(debt.cid, debtAmt, key, m.code);
  await markMpesa(m.code, 'used', { saleNo: r.sale.no, ...(debtAmt > 0 ? { debtor: debt.cid } : {}) }); return r;
}
// What was recorded for a matched payment (items, how the rest was paid, debt part), so it can be shown and changed.
export async function getPaymentMatch(code) {
  const m = await db.get('mpesa', code); if (!m || m.status !== 'used') return null;
  const spec = { lines: [], restMode: 'cash', cust: null, promise: null, debt: null };
  if (m.saleNo) {
    const sale = (await db.all('sales')).find((x) => x.no === m.saleNo && !x.voided);
    if (sale) {
      spec.lines = sale.items.map((i) => ({ ...i }));
      if ((sale.pay.credit || 0) > 0 && sale.customerId) { const c = await db.get('customers', sale.customerId); spec.restMode = 'credit'; spec.cust = c ? { phone: c.phone, name: c.name } : null; spec.promise = c ? c.promise : null; }
      else if (sale.customerId) { const c = await db.get('customers', sale.customerId); spec.cust = c ? { phone: c.phone, name: c.name } : null; }
    }
  }
  const pays = (await db.all('payments')).filter((x) => x.ref === code && !x.voided);
  if (pays.length) { spec.debt = { cid: pays[0].customerId, amt: pays.reduce((a, p) => a + p.amount, 0) }; }
  return spec;
}
// Change an already recorded answer: take the old one back and record the new. If the new one fails, the old one is put back exactly as it was.
export async function editPaymentMatch(code, spec) {
  const m = await db.get('mpesa', code); const old = await getPaymentMatch(code); if (!m || !old) throw new Error('This payment is not matched');
  await undoPaymentMatch(code); const m2 = await db.get('mpesa', code);
  try { return await recordPaymentMatch(m2, spec); }
  catch (e) { await recordPaymentMatch(await db.get('mpesa', code), old); throw e; }
}
// A payment was explained wrongly: take the answer back so it can be explained again. The sale it made is voided (stock returns), debt payments are cancelled, a debt added with it is removed.
export async function undoPaymentMatch(code) {
  const m = await db.get('mpesa', code); if (!m) throw new Error('Payment not found'); if (m.status !== 'used') throw new Error('This payment is not matched');
  if (m.saleNo) { const sale = (await db.all('sales')).find((x) => x.no === m.saleNo && !x.voided); if (sale) await voidSale(sale.id); }
  for (const p of (await db.all('payments')).filter((x) => x.ref === code && !x.voided)) { p.voided = true; await db.put('payments', p); }
  if (m.debtor && m.openTs) await removeOpeningDebt(m.debtor, m.openTs);
  for (const k of ['saleNo', 'debtor', 'openTs']) delete m[k];
  m.status = 'unmatched'; m.updatedAt = Date.now(); m._dirty = 1; await db.put('mpesa', m); await audit('payment', 'Undid match of ' + m.code + ' ' + ksh(m.amount)); return m;
}
// Fix a received payment that was read or keyed wrongly (name, phone, amount). A matched one must be taken back first.
export async function editMpesa(code, { name, phone, amount }) {
  const m = await db.get('mpesa', code); if (!m) throw new Error('Payment not found'); if (m.status === 'used') throw new Error('Take it back with Change first');
  if (name !== undefined) m.name = String(name).trim();
  if (phone !== undefined) { const n = String(phone).trim() ? normPhone(phone) : ''; if (String(phone).trim() && !n) throw new Error('Phone number looks wrong'); m.phone = n; }
  if (amount !== undefined) { if (!(num(amount) > 0)) throw new Error('Amount must be above 0'); m.amount = num(amount); }
  m.updatedAt = Date.now(); m._dirty = 1; await db.put('mpesa', m); return m;
}
// Who is this money from? Saved customer by phone first, else by the sender's name (all words of the shorter name found in the longer one).
export async function suggestCustomerForPayment(m) {
  let c = m.phone ? await customerByPhone(m.phone) : null;
  if (!c && m.name) {
    const w = (t) => String(t || '').toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 1); const a = w(m.name);
    if (a.length) { const hits = (await db.all('customers')).filter((x) => { const b = w(x.name); if (!b.length) return false; const [s, l] = a.length <= b.length ? [a, b] : [b, a]; return (s.length >= 2 || l.length === 1) && s.every((t) => l.includes(t)); }); if (hits.length === 1) c = hits[0]; }
  }
  return c ? { ...c, balance: await customerBalance(c.id) } : null;
}
// Money in that pays a debt, even one that was never written down: add what they took (total) first, then the payment. Left over = still owed.
export async function matchPaymentToDebt(code, cid, { total = 0, note = '' } = {}) {
  const m = await db.get('mpesa', code); if (!m) throw new Error('Payment not found'); if (m.status === 'used') throw new Error('This payment is already matched');
  let openTs = null; if (num(total) > 0) { const c = await addOpeningDebt(cid, total, note); openTs = c.opening[c.opening.length - 1].ts; }
  else if ((await customerBalance(cid)) <= 0.5) throw new Error('They owe nothing yet. Type what they took and its price.');
  const left = await creditPayment(cid, m.amount, m.channel === 'bank' ? 'bank' : 'mpesa', m.code);
  await markMpesa(code, 'used', { debtor: cid, ...(openTs ? { openTs } : {}) }); return left;
}
// Is this M-Pesa money probably a debtor paying? Match by phone first.
export async function debtorForMpesa(m) {
  if (!m.phone) return null;
  const c = await customerByPhone(m.phone); if (!c) return null;
  const b = await customerBalance(c.id); return b > 0.5 ? { ...c, balance: b } : null;
}

// ---------- roles ----------
// owner = everything; cashier sells; loader (helper who fills the catalogue) adds products, photos and stock but sees no costs, sales, money or settings.
export const can = (what) => state.role === 'owner' || (state.role === 'loader' ? ['scan', 'receive', 'edit'].includes(what) : ['sell', 'scan', 'customers', 'receive'].includes(what));
export function login(pin) {
  const { ownerPin, cashierPin } = state.shop; state.user = null;
  if (!ownerPin && !cashierPin && !state.staff.length) { state.role = 'owner'; return 'owner'; }
  if (ownerPin && pin === ownerPin) { state.role = 'owner'; return 'owner'; }
  const m = state.staff.find((x) => x.pin === pin);
  if (m) { state.role = m.role === 'manager' ? 'owner' : m.role === 'loader' ? 'loader' : 'cashier'; state.user = { id: m.id, name: m.name }; return state.role; }
  if (cashierPin && pin === cashierPin) { state.role = 'cashier'; return 'cashier'; }
  return null;
}
export { showPhone };

// "Till 5551234 or Paybill 247247 account DUKA1": what customers are told to pay to (receipts, credit reminders, the pay dialog, the online shop).
export function payInfoText() {
  const parts = state.methods.filter((m) => m.show !== false).map(methodText).filter(Boolean);
  return parts.join(' or ') || state.shop.payInfo || '';
}

// ---------- deliveries: goods that leave the shop with a rider. The job lives on the sale (sale.delivery) and the riders on one config record, so both sync with no new store. ----------
// status: new (no rider yet) -> offered (texted to several riders, first YES wins) or assigned (one rider) -> delivered | cancelled
state.riders = [];
export async function loadRiders() { const r = await db.get('config', 'riders'); state.riders = ((r && r.list) || []).filter((x) => !x.deleted); }
export const riders = () => state.riders;
export const riderById = (id) => state.riders.find((r) => r.id === id);
async function putRiders(list) { const r = (await db.get('config', 'riders')) || { id: 'riders', list: [] }; r.list = list; await db.put('config', r); await loadRiders(); }
export async function saveRider(x) {
  const name = String(x.name || '').trim(); if (!name) throw new Error('Rider name needed');
  const phone = normPhone(x.phone); if (!phone) throw new Error('Rider phone number looks wrong');
  const r = (await db.get('config', 'riders')) || { id: 'riders', list: [] }; const list = r.list.slice();
  const rec = { id: x.id || 'r' + Date.now().toString(36), name, phone, active: x.active !== false };
  const i = list.findIndex((y) => y.id === rec.id); if (i >= 0) list[i] = rec; else list.push(rec);
  await putRiders(list); return rec;
}
export async function deleteRider(id) { const r = await db.get('config', 'riders'); if (!r) return; await putRiders(r.list.map((y) => (y.id === id ? { ...y, deleted: true } : y))); }

const jobCode = (sale) => String(sale.no).slice(-4);
const itemsLine = (sale) => sale.items.map((i) => (i.qty !== 1 ? i.qty + ' x ' : '') + i.name).join(', ').slice(0, 90);
const feeLine = (d) => (d.fee > 0 ? 'Your pay Ksh ' + d.fee + (d.feePaidBy === 'customer' ? ' (customer pays you)' : ' (' + state.shop.name + ' pays you)') + '. ' : '');
const collectOf = (sale) => Math.max(0, num(sale.pay && sale.pay.credit));
function jobText(sale, offer) {
  const d = sale.delivery;
  return state.shop.name + ' DELIVERY ' + jobCode(sale) + ': pick ' + itemsLine(sale) + ' at the shop. Take to ' + (d.toName ? d.toName + ' ' : '') + showPhone(d.toPhone) + ', ' + (d.address || 'ask customer') + '. '
    + (collectOf(sale) > 0 ? 'Collect Ksh ' + collectOf(sale) + ' from customer. ' : '') + feeLine(d)
    + (offer ? 'Reply YES to take it.' : 'Shop ' + showPhone(state.shop.phone || '') + '.');
}
async function loadSale(sale) { return (sale.id && await db.get('sales', sale.id)) || sale; }
// One rider = assigned. Several riders = offered, and the first reply YES gets the job.
export async function dispatchDelivery(sale0, riderIds) {
  const sale = await loadSale(sale0); const d = sale.delivery; if (!d) throw new Error('This sale has no delivery');
  const rs = riderIds.map(riderById).filter(Boolean); if (!rs.length) throw new Error('Pick a rider');
  if (d.status === 'assigned' && d.riderId && !rs.some((r) => r.id === d.riderId)) await queueSms(d.riderPhone, state.shop.name + ' DELIVERY ' + jobCode(sale) + ' is cancelled for you. Do not pick it up.', 'delivery');
  if (rs.length === 1) {
    Object.assign(d, { status: 'assigned', riderId: rs[0].id, riderName: rs[0].name, riderPhone: rs[0].phone, assignedAt: Date.now(), offered: [] });
    await queueSms(rs[0].phone, jobText(sale, false), 'delivery', { saleNo: sale.no });
  } else {
    Object.assign(d, { status: 'offered', riderId: '', riderName: '', riderPhone: '', offered: rs.map((r) => r.id), offeredAt: Date.now() });
    for (const r of rs) await queueSms(r.phone, jobText(sale, true), 'delivery', { saleNo: sale.no });
  }
  await db.put('sales', sale); flushOutbox(); return sale;
}
export async function claimDelivery(phone, text) {
  const n = normPhone(phone); const rider = state.riders.find((r) => r.phone === n); if (!rider) return false;
  const code = (String(text).match(/\b(\d{4})\b/) || [])[1];
  const open = (await db.range('sales', 'ts', Date.now() - 3 * 864e5, Date.now() + 1)).filter((s) => !s.voided && s.delivery && s.delivery.status === 'offered' && s.delivery.offered.includes(rider.id) && (!code || jobCode(s) === code)).sort((a, b) => b.ts - a.ts);
  if (!open.length) { await queueSms(rider.phone, 'Sorry, that delivery is already taken or cancelled.', 'delivery'); flushOutbox(); return true; }
  if (open.length > 1 && !code) { await queueSms(rider.phone, 'More than one job is open. Reply YES and the 4 digit code, for example YES ' + jobCode(open[0]) + '.', 'delivery'); flushOutbox(); return true; }
  const sale = open[0]; const d = sale.delivery;
  for (const id of d.offered) { const o = riderById(id); if (o && o.id !== rider.id) await queueSms(o.phone, 'DELIVERY ' + jobCode(sale) + ' was taken by another rider. Thank you.', 'delivery'); }
  Object.assign(d, { status: 'assigned', riderId: rider.id, riderName: rider.name, riderPhone: rider.phone, assignedAt: Date.now(), offered: [] });
  await db.put('sales', sale); await queueSms(rider.phone, 'You have DELIVERY ' + jobCode(sale) + '. ' + jobText(sale, false), 'delivery', { saleNo: sale.no }); flushOutbox();
  dispatchEvent(new CustomEvent('delivery-claimed', { detail: { no: sale.no, rider: rider.name } })); return true;
}
// Nobody answered in time (or the rider backed out): free the job again, then offer it to other riders.
export async function reopenDelivery(sale0) {
  const sale = await loadSale(sale0); const d = sale.delivery; if (!d) return sale;
  if (d.status === 'assigned' && d.riderPhone) await queueSms(d.riderPhone, state.shop.name + ' DELIVERY ' + jobCode(sale) + ' is cancelled for you. Do not pick it up.', 'delivery');
  Object.assign(d, { status: 'new', riderId: '', riderName: '', riderPhone: '', offered: [] });
  await db.put('sales', sale); flushOutbox(); return sale;
}
export async function finishDelivery(sale0, status) {
  const sale = await loadSale(sale0); if (!sale.delivery) return sale;
  if (status === 'cancelled' && sale.delivery.status === 'assigned' && sale.delivery.riderPhone) await queueSms(sale.delivery.riderPhone, state.shop.name + ' DELIVERY ' + jobCode(sale) + ' is cancelled. Do not pick it up.', 'delivery');
  sale.delivery.status = status; sale.delivery.doneAt = Date.now(); await db.put('sales', sale); flushOutbox(); return sale;
}
export async function deliveries(days = 14) { return (await db.range('sales', 'ts', Date.now() - days * 864e5, Date.now() + 1)).filter((s) => !s.voided && s.delivery).sort((a, b) => b.ts - a.ts); }
export const jobCodeOf = jobCode;
