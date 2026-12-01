// Tiny IndexedDB layer. Every write stamps updatedAt + _dirty so a later cloud sync can push only changes.
const DB_NAME = 'dukapos';
const DB_VER = 7;
const STORES = {
  products: { keyPath: 'id', indexes: ['barcode', 'name'] },
  sales: { keyPath: 'id', indexes: ['ts', 'customerId'] },
  customers: { keyPath: 'id', indexes: ['phone'] },
  payments: { keyPath: 'id', indexes: ['ts', 'customerId'] },
  expenses: { keyPath: 'id', indexes: ['ts'] },
  stockMoves: { keyPath: 'id', indexes: ['ts', 'pid'] },
  waitlist: { keyPath: 'id', indexes: ['pid'] },
  outbox: { keyPath: 'id', indexes: ['ts', 'status'] },
  mpesa: { keyPath: 'id', indexes: ['ts', 'status'] },
  suppliers: { keyPath: 'id', indexes: ['name'] },
  staff: { keyPath: 'id', indexes: ['name'] },
  messages: { keyPath: 'id', indexes: ['ts'] },
  config: { keyPath: 'id' },
  photos: { keyPath: 'id' },
  paymethods: { keyPath: 'id' },
  smsq: { keyPath: 'id', indexes: ['status'] },
  quotes: { keyPath: 'id', indexes: ['ts'] },
  audit: { keyPath: 'id', indexes: ['ts'] },
  settings: { keyPath: 'key' },
};

let dbp;
export function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(DB_NAME, DB_VER);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      for (const [name, def] of Object.entries(STORES)) {
        if (db.objectStoreNames.contains(name)) continue;
        const st = db.createObjectStore(name, { keyPath: def.keyPath });
        (def.indexes || []).forEach((ix) => st.createIndex(ix, ix));
      }
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}

const wrap = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
async function tx(store, mode = 'readonly') { return (await open()).transaction(store, mode).objectStore(store); }

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export async function put(store, rec) {
  if (store !== 'settings') {
    if (!rec.id) rec.id = uid();
    rec.updatedAt = Date.now();
    rec._dirty = 1;
  }
  await wrap((await tx(store, 'readwrite')).put(rec));
  if (store !== 'settings' && store !== 'outbox') dispatchEvent(new Event('dukadirty'));
  return rec;
}
export async function putRaw(store, rec) { await wrap((await tx(store, 'readwrite')).put(rec)); return rec; }
export async function get(store, key) { return wrap((await tx(store)).get(key)); }
export async function all(store) { return wrap((await tx(store)).getAll()); }
export async function del(store, key) { return wrap((await tx(store, 'readwrite')).delete(key)); }
export async function range(store, index, lo, hi) {
  const st = await tx(store);
  return wrap(st.index(index).getAll(IDBKeyRange.bound(lo, hi)));
}
export async function byIndex(store, index, val) { return wrap((await tx(store)).index(index).getAll(val)); }

// Several stores in one transaction so a sale and its stock cut are saved together (power cut safe).
export async function atomic(storeNames, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(storeNames, 'readwrite');
    const h = {};
    storeNames.forEach((s) => (h[s] = t.objectStore(s)));
    const stamp = (r) => { if (!r.id) r.id = uid(); r.updatedAt = Date.now(); r._dirty = 1; return r; };
    let out;
    try { out = fn(h, stamp); } catch (e) { t.abort(); rej(e); return; }
    t.oncomplete = () => { dispatchEvent(new Event('dukadirty')); res(out); };
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('aborted'));
  });
}

export async function getSetting(key, dflt) { const r = await get('settings', key); return r ? r.value : dflt; }
export const setSetting = (key, value) => put('settings', { key, value });

export async function exportAll() {
  const out = { app: 'dukapos', version: DB_VER, at: new Date().toISOString() };
  for (const s of Object.keys(STORES)) out[s] = await all(s);
  return out;
}
export async function importAll(data) {
  if (!data || data.app !== 'dukapos') throw new Error('Not a DukaPOS backup');
  const db = await open();
  for (const s of Object.keys(STORES)) {
    if (!Array.isArray(data[s])) continue;
    await new Promise((res, rej) => {
      const t = db.transaction(s, 'readwrite');
      const st = t.objectStore(s);
      st.clear();
      data[s].forEach((r) => st.put(r));
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
  }
}

// Keep the browser from evicting our data on low-storage phones.
export async function persist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch { return false; }
}
