// Cloud sync (paid add-on). The till always works offline; this only copies changes to the shop's cloud copy and back,
// so the owner's phone and other tills see the same shop. Last write wins per record. Stock is never copied as a number:
// it is rebuilt from the append-only stock movements, so two tills selling the same item offline cannot overwrite each other.
import * as db from './db.js';
import * as C from './core.js';

export const SYNC_STORES = ['products', 'sales', 'customers', 'payments', 'expenses', 'stockMoves', 'waitlist', 'mpesa', 'suppliers'];
export const DEFAULT_URL = 'https://dukapos-sync.mtandaokonnect.workers.dev';
const state = { cfg: null, running: false, last: 0, error: '', timer: null, listeners: [] };
export const status = () => ({ linked: !!(state.cfg && state.cfg.key), last: state.last, error: state.error, running: state.running, expires: state.cfg && state.cfg.expires, name: state.cfg && state.cfg.name });
export const onStatus = (fn) => state.listeners.push(fn);
const emit = () => state.listeners.forEach((f) => { try { f(status()); } catch { /* ignore */ } });

export async function load() {
  state.cfg = await db.getSetting('cloud', null);
  if (state.cfg && state.cfg.last) state.last = state.cfg.last;
  return state.cfg;
}
async function save() { await db.setSetting('cloud', { ...state.cfg, last: state.last }); }
export const url = () => (state.cfg && state.cfg.url) || DEFAULT_URL;

async function call(path, body, key) {
  const r = await fetch(url().replace(/\/$/, '') + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; e.body = j; throw e; }
  return j;
}

export async function activate(serverUrl, code, name) {
  state.cfg = { url: serverUrl || DEFAULT_URL };
  const j = await call('/activate', { code, name });
  state.cfg = { url: serverUrl || DEFAULT_URL, key: j.key, expires: j.expires, name, cursor: 0 };
  await save(); emit(); await syncNow(true); return j;
}
// Another till or the owner's phone joins the same shop with the key shown on the first device.
export async function link(serverUrl, key) {
  state.cfg = { url: serverUrl || DEFAULT_URL, key: key.trim(), cursor: 0 };
  const r = await fetch(url().replace(/\/$/, '') + '/status', { method: 'POST', headers: { authorization: 'Bearer ' + key.trim(), 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { state.cfg = null; throw new Error(j.error === 'bad key' ? 'That key is not right' : j.error || 'Could not connect'); }
  state.cfg.expires = j.expires; state.cfg.name = j.name;
  await save(); emit(); await syncNow(true);
}
export async function renew(code) { const j = await call('/renew', { code }, state.cfg.key); state.cfg.expires = j.expires; await save(); emit(); return j; }
export async function unlink() { state.cfg = null; await db.setSetting('cloud', null); state.last = 0; emit(); }
export const shopKey = () => (state.cfg && state.cfg.key) || '';
export const api = (path, body) => call(path, body, state.cfg.key);
export const isLinked = () => !!(state.cfg && state.cfg.key);
// Product names + barcodes (never prices, stock or customers) go to the shared catalogue so other shops can find them.
async function seedCatalog() {
  if (await db.getSetting('catalogSeeded', false) || C.S.shop.shareNames === false) return;
  const q = await db.getSetting('catalogQueue', []);
  for (const p of C.S.products) if (p.barcode && /^\d{8,14}$/.test(p.barcode) && !q.some((x) => x.code === p.barcode && x.name === p.name)) q.push({ code: p.barcode, name: p.name, category: p.category || '' });
  await db.setSetting('catalogQueue', q.slice(-400)); await db.setSetting('catalogSeeded', true);
}
async function flushCatalog() {
  try {
    if (C.S.shop.shareNames === false) return;
    await seedCatalog();
    const q = await db.getSetting('catalogQueue', []); if (!q.length) return;
    const batch = q.slice(0, 50); await call('/catalog/contribute', { items: batch }, state.cfg.key);
    await db.setSetting('catalogQueue', q.slice(batch.length));
  } catch { /* next time */ }
}

async function dirtyChanges(limit = 300) {
  const out = [];
  for (const s of SYNC_STORES) {
    for (const r of await db.all(s)) {
      if (r._dirty) { out.push({ store: s, id: r.id, updatedAt: r.updatedAt, data: r }); if (out.length >= limit) return out; }
    }
  }
  return out;
}

export async function syncNow(force = false) {
  if (!state.cfg || !state.cfg.key || state.running) return false;
  if (!navigator.onLine && !force) return false;
  state.running = true; state.error = ''; emit();
  let touched = false;
  try {
    for (let round = 0; round < 40; round++) {
      const changes = await dirtyChanges();
      const since = Math.max(0, (state.cfg.cursor || 0) - 3000);
      const j = await call('/sync', { since, changes: changes.map((c) => ({ store: c.store, id: c.id, updatedAt: c.updatedAt, data: { ...c.data, _dirty: 0 } })) }, state.cfg.key);
      for (const c of changes) {
        const cur = await db.get(c.store, c.id);
        if (cur && cur.updatedAt === c.updatedAt) { cur._dirty = 0; await db.putRaw(c.store, cur); }
      }
      for (const r of j.changes) {
        if (!SYNC_STORES.includes(r.store)) continue;
        const cur = await db.get(r.store, r.id);
        if (!cur || r.updatedAt > cur.updatedAt) { await db.putRaw(r.store, { ...r.data, id: r.id, updatedAt: r.updatedAt, _dirty: 0 }); touched = true; }
      }
      state.cfg.cursor = j.cursor; state.cfg.expires = j.expires;
      if (!j.more && changes.length < 300) break;
    }
    if (touched) { await C.recomputeStock(); await C.loadWaiters(); }
    await flushCatalog();
    state.last = Date.now(); await save();
  } catch (e) {
    state.error = e.status === 402 ? 'Cloud plan expired. The till still works offline.' : e.status === 401 ? 'Shop key no longer valid' : navigator.onLine ? 'Sync problem: ' + e.message : 'Offline';
  }
  state.running = false; emit();
  return touched;
}

let debounce;
export function nudge() { clearTimeout(debounce); debounce = setTimeout(() => syncNow(), 2500); }
export function start(onChange) {
  if (state.timer) return;
  const run = async () => { if (await syncNow() && onChange) onChange(); };
  state.timer = setInterval(run, 60000);
  addEventListener('online', run);
  run();
}

// ---------- M-Pesa STK push (the server holds the shop's Safaricom keys; the till only asks) ----------
let stkReadyCache;
export const stkInfo = () => call('/stk/info', {}, state.cfg.key);
export async function stkConfigure(c) { stkReadyCache = undefined; return call('/stk/config', c, state.cfg.key); }
export const stkPush = (phone, amount, ref) => call('/stk/push', { phone, amount, ref }, state.cfg.key);
export const stkStatus = (id) => call('/stk/status', { id }, state.cfg.key);
// True only when the shop is linked, online and has saved its Safaricom details.
export async function stkReady() {
  if (!state.cfg || !state.cfg.key || !navigator.onLine) return false;
  if (stkReadyCache !== undefined) return stkReadyCache;
  try { stkReadyCache = !!(await stkInfo()).configured; } catch { return false; }
  return stkReadyCache;
}
