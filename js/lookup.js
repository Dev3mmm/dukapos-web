// Optional help: asks the free Open Food / Beauty / Products Facts databases what a barcode number is. A barcode only holds a number,
// so this can only suggest a name for goods that someone has already listed there. It sends nothing but the barcode number or the typed words.
// There is no free Google barcode search, and Google's own search cannot be called from the app.
import { api, isLinked } from './sync.js';
import { localLookup } from './catalog.js';
const SOURCES = [
  ['Open Food Facts', 'https://world.openfoodfacts.org'],
  ['Open Beauty Facts', 'https://world.openbeautyfacts.org'],
  ['Open Products Facts', 'https://world.openproductsfacts.org'],
];

async function getJson(url, ms) {
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); return await r.json(); } catch { return null; } finally { clearTimeout(timer); }
}
function nameOf(p) {
  const brand = (p.brands || '').split(',')[0].trim(); let name = String(p.product_name || '').trim();
  if (!name) return '';
  if (brand && !name.toLowerCase().includes(brand.toLowerCase())) name = brand + ' ' + name;
  if (p.quantity && !name.toLowerCase().includes(String(p.quantity).toLowerCase())) name += ' ' + p.quantity;
  return name;
}
const catOf = (p) => (p.categories || '').split(',')[0].replace(/^[a-z]{2}:/, '').trim();

// Tries the three databases at the same time; the first that knows the code wins (food, then beauty, then other goods).
export async function lookupBarcode(code) {
  if (!/^\d{8,14}$/.test(String(code))) return null;
  const mine = await localLookup(code); if (mine) return mine; // the phone's own catalogue: instant, works offline
  if (!navigator.onLine) return null;
  if (isLinked()) {
    try { const j = await api('/lookup', { code: String(code) }); if (j && j.found) return { name: j.name, category: j.category || '', source: j.source || 'DukaPOS shops' }; if (j && j.found === false) return null; } catch { /* server unreachable: ask the free databases directly */ }
  }
  const res = await Promise.all(SOURCES.map(async ([label, base]) => {
    const j = await getJson(base + '/api/v2/product/' + code + '.json?fields=product_name,brands,quantity,categories', 4500);
    if (!j || j.status !== 1 || !j.product) return null;
    const name = nameOf(j.product); return name ? { name, category: catOf(j.product), source: label } : null;
  }));
  return res.find(Boolean) || null;
}

// Type part of a name (e.g. "blue band", "nivea men") and get barcode + name suggestions. Fails quietly when offline or a service is down.
export async function searchByName(q) {
  q = String(q || '').trim();
  if (!navigator.onLine || q.length < 3) return [];
  let mine = [];
  if (isLinked()) { try { mine = ((await api('/catalog/search', { q })).items || []).map((r) => ({ code: r.code, name: r.name, category: r.category || '', source: r.source })); } catch { /* ignore */ } }
  const lists = await Promise.all(SOURCES.map(async ([label, base]) => {
    const j = await getJson(base + '/cgi/search.pl?search_terms=' + encodeURIComponent(q) + '&search_simple=1&action=process&json=1&page_size=5&fields=code,product_name,brands,quantity,categories', 5000);
    return ((j && j.products) || []).filter((p) => p.code && p.product_name).map((p) => ({ code: p.code, name: nameOf(p), category: catOf(p), source: label }));
  }));
  const seen = new Set(); const out = [];
  for (const r of mine) if (!seen.has(r.code) && out.length < 6) { seen.add(r.code); out.push(r); }
  for (let i = 0; out.length < 6 && i < 5; i++) for (const l of lists) { const r = l[i]; if (r && !seen.has(r.code) && out.length < 6) { seen.add(r.code); out.push(r); } }
  return out;
}
