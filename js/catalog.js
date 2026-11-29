// Offline product-name catalogue: barcode -> name, downloaded from GitHub Pages and kept on the phone, so a scan answers in a few milliseconds
// with no internet. It holds only barcode, name and category (never prices, stock or customers). It grows as shops share the names they add.
const PACK_URL = 'https://dev3mmm.github.io/dukapos-web/catalog/pack.json';
const WEEK = 7 * 864e5;
let dbp;
function open() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('dukapos-catalog', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('c');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
const get = (k) => open().then((d) => new Promise((res) => { const q = d.transaction('c').objectStore('c').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); })).catch(() => undefined);

export async function localLookup(code) {
  const v = await get(String(code));
  return v ? { name: v[0], category: v[1] || '', source: 'DukaPOS catalogue (on this phone)' } : null;
}
export const catalogSize = async () => Number((await get('_n')) || 0);

// Downloads the pack at most once a week (or when forced). Fails quietly when offline.
export async function syncCatalog(force = false) {
  try {
    const last = Number((await get('_at')) || 0);
    if (!force && Date.now() - last < WEEK) return false;
    if (!navigator.onLine) return false;
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 30000);
    const r = await fetch(PACK_URL + '?t=' + Math.floor(Date.now() / 36e5), { signal: ac.signal }); clearTimeout(timer);
    if (!r.ok) return false;
    const j = await r.json(); const c = j.c || {}; const d = await open();
    await new Promise((res, rej) => {
      const tx = d.transaction('c', 'readwrite'); const s = tx.objectStore('c'); let n = 0;
      for (const k in c) { s.put(c[k], k); n++; }
      s.put(n, '_n'); s.put(Date.now(), '_at');
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    return true;
  } catch { return false; }
}
