// Cloud sync (paid add-on). The till always works offline; this only copies changes to the shop's cloud copy and back,
// so the owner's phone and other tills see the same shop. Last write wins per record. Stock is never copied as a number:
// it is rebuilt from the append-only stock movements, so two tills selling the same item offline cannot overwrite each other.
import * as db from './db.js';
import * as C from './core.js';

export const SYNC_STORES = ['products', 'sales', 'customers', 'payments', 'expenses', 'stockMoves', 'waitlist', 'mpesa', 'suppliers', 'staff', 'messages', 'config', 'paymethods', 'smsq', 'photos', 'quotes', 'audit'];
// When the till is opened from the shop's own address (https://their-domain/app/) the cloud is that same address.
const CLOUD = 'https://dukapos-sync.mtandaokonnect.workers.dev';
// The Android app also serves the till under /app/ from its own fake address (appassets.androidplatform.net): that is NOT the cloud.
const onCloud = location.protocol === 'https:' && location.pathname.startsWith('/app/') && !/androidplatform\.net$/.test(location.hostname);
export const DEFAULT_URL = onCloud ? location.origin : CLOUD;
const state = { cfg: null, hub: null, hubError: '', hubLast: 0, running: false, last: 0, error: '', timer: null, listeners: [] };
export const status = () => ({ linked: !!(state.cfg && state.cfg.key), hubLinked: !!(state.hub && state.hub.url), anyLinked: !!((state.cfg && state.cfg.key) || (state.hub && state.hub.url)), hubError: state.hubError, hubLast: state.hubLast, hubUrl: state.hub && state.hub.url, last: state.last, error: state.error, running: state.running, expires: state.cfg && state.cfg.expires, name: state.cfg && state.cfg.name });
export const onStatus = (fn) => state.listeners.push(fn);
const emit = () => state.listeners.forEach((f) => { try { f(status()); } catch { /* ignore */ } });

// The plan end date is the licence: the till can sell while it is in the future.
async function noteLicense() { try { if (state.cfg && state.cfg.expires) await C.setLicense(state.cfg.expires); } catch { /* next time */ } }

export async function load() {
  state.cfg = await db.getSetting('cloud', null);
  state.hub = await db.getSetting('hub', null); state.dom = await db.getSetting('domainInfo', null);
  if (state.cfg && state.cfg.last) state.last = state.cfg.last;
  await noteLicense();
  return state.cfg;
}
async function save() { await db.setSetting('cloud', { ...state.cfg, last: state.last }); }
// Where the owner opens the till from any device: the shop's own domain when it has one, otherwise the DukaPOS cloud address.
export const appUrl = () => { const d = (state.dom && state.dom.domain) || ''; return (d ? 'https://' + d : url().replace(/\/$/, '')) + '/app/'; };
export const setDomain = (d) => { state.dom = d; };
export const url = () => (state.cfg && state.cfg.url) || DEFAULT_URL;

// A page served over https cannot call a plain http address on the shop network, so the Android app makes those calls natively.
const lanWait = new Map(); let lanSeq = 0;
window.onLanResult = (id, status, text) => { const w = lanWait.get(id); if (w) { lanWait.delete(id); w(status, text); } };
// An http address on the shop network cannot be called from the https app page, so the Android app does it. A computer that opened the phone's own page (same origin) can call it directly.
const isLan = (u) => /^http:\/\//i.test(u) && !(location.origin && u.startsWith(location.origin));
export async function hubOrigin() {
  if (location.protocol !== 'http:' || window.AndroidBridge) return '';
  try { const j = await (await fetch('/hub.json', { cache: 'no-store' })).json(); return j && j.hub ? location.host : ''; } catch { return ''; }
}
function lanPost(u, body, key) {
  const B = window.AndroidBridge;
  if (!B || !B.lanPost) return Promise.reject(new Error('The shop hub needs the Android app'));
  return new Promise((res, rej) => {
    const id = 'l' + (++lanSeq); const timer = setTimeout(() => { lanWait.delete(id); rej(new Error('Hub did not answer')); }, 15000);
    lanWait.set(id, (st, text) => { clearTimeout(timer); let j = {}; try { j = JSON.parse(text); } catch { /* not json */ } if (st >= 200 && st < 300) res(j); else { const e = new Error(j.error || 'Hub error ' + st); e.status = st; rej(e); } });
    B.lanPost(id, u, JSON.stringify(body || {}), key || '');
  });
}
async function callAt(base, path, body, key) {
  const full = base.replace(/\/$/, '') + path;
  if (isLan(full)) return lanPost(full, body, key);
  const r = await fetch(full, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || 'Server error ' + r.status); e.status = r.status; e.body = j; throw e; }
  return j;
}
const call = (path, body, key) => callAt(url(), path, body, key);

// ---------- shop hub: one phone in the shop answers the other tills over wifi or its hotspot, with no internet ----------
export const hubInfo = () => state.hub;
export async function joinHub(address, key) {
  let u = String(address || '').trim(); if (!u) throw new Error('Type the hub address');
  if (!/^https?:\/\//i.test(u)) u = 'http://' + u; if (!/:\d+$/.test(u)) u += ':8765';
  const k = String(key || '').trim(); if (!k) throw new Error('Type the hub key');
  state.hub = { url: u, key: k, cursor: 0 };
  try { await callAt(u, '/status', {}, k); } catch (e) { state.hub = null; throw new Error(e.status === 401 ? 'That hub key is not right' : 'Could not reach the hub. Is this phone on its wifi or hotspot?'); }
  await db.setSetting('hub', state.hub); emit(); await syncNow(true); start();
}
export async function leaveHub() { state.hub = null; await db.setSetting('hub', null); state.hubError = ''; emit(); }

export async function activate(serverUrl, code, name) {
  state.cfg = { url: serverUrl || DEFAULT_URL };
  const j = await call('/activate', { code, name });
  state.cfg = { url: serverUrl || DEFAULT_URL, key: j.key, expires: j.expires, name, cursor: 0 }; await noteLicense();
  await save(); emit(); await syncNow(true); start(); return j;
}
// Another till or the owner's phone joins the same shop with the key shown on the first device.
export async function link(serverUrl, key) {
  state.cfg = { url: serverUrl || DEFAULT_URL, key: key.trim(), cursor: 0 };
  const r = await fetch(url().replace(/\/$/, '') + '/status', { method: 'POST', headers: { authorization: 'Bearer ' + key.trim(), 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { state.cfg = null; throw new Error(j.error === 'bad key' ? 'That key is not right' : j.error || 'Could not connect'); }
  state.cfg.expires = j.expires; state.cfg.name = j.name; await noteLicense();
  await save(); emit(); await syncNow(true); start();
}
export async function renew(code) { const j = await call('/renew', { code }, state.cfg.key); state.cfg.expires = j.expires; await save(); await noteLicense(); emit(); return j; }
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

// Records the server or hub would refuse (too big) are listed here so the owner is told, instead of the item silently never arriving.
export const skippedList = [];
async function dirtyChanges(kind, limit = 300) {
  const out = []; let bytes = 0; skippedList.length = 0;
  for (const s of SYNC_STORES) {
    for (const r of await db.all(s)) {
      if (r._dirty && !(r._sent && r._sent[kind] === r.updatedAt)) {
        if (JSON.stringify(r).length > (s === 'photos' ? 150000 : 20000)) { skippedList.push({ store: s, id: r.id, name: r.name || r.no || r.id }); continue; }
        out.push({ store: s, id: r.id, updatedAt: r.updatedAt, data: r }); bytes += s === 'photos' ? (r.data || '').length + 200 : 600;
        if (out.length >= limit || bytes > 450000) { out.more = true; return out; } // a photo is about 20-40 KB, so one round carries only a few
      }
    }
  }
  return out;
}

// One round trip loop against one target (the cloud or the shop hub). Returns true when records from elsewhere arrived.
async function syncTarget(base, key, holder) {
  let touched = false;
  for (let round = 0; round < 120; round++) {
    const changes = await dirtyChanges(holder.kind);
    const since = Math.max(0, holder.cursor || 0); // v:2 = exact cursor, no overlap (the hub and cloud stamp srv strictly increasing)
    const j = await callAt(base, '/sync', { v: 2, since, changes: changes.map((c) => ({ store: c.store, id: c.id, updatedAt: c.updatedAt, data: { ...c.data, _dirty: 0, _sent: undefined } })) }, key);
    for (const c of changes) {
      const cur = await db.get(c.store, c.id);
      if (cur && cur.updatedAt === c.updatedAt) { cur._sent = { ...(cur._sent || {}), [holder.kind]: c.updatedAt }; await db.putRaw(c.store, markSent(cur)); }
    }
    for (const r of j.changes) {
      if (!SYNC_STORES.includes(r.store)) continue;
      const cur = await db.get(r.store, r.id);
      if (!cur || r.updatedAt > cur.updatedAt) { await db.putRaw(r.store, markSent({ ...r.data, id: r.id, updatedAt: r.updatedAt, _sent: { [holder.kind]: r.updatedAt } })); touched = true; if (r.store === 'config') await C.applyConfig(r.data); if (r.store === 'photos') await db.setSetting('onlineFp', ''); }
    }
    holder.cursor = j.cursor; if (j.expires) { holder.expires = j.expires; if (holder.kind === 'cloud') await noteLicense(); }
    if (holder.kind === 'cloud') await save(); // keep the cursor now: a restart must not re-pull the whole shop
    if (!j.more && !changes.more) break;
  }
  return touched;
}
// A record stays "dirty" until every linked target has received that version.
function markSent(rec) {
  const need = [state.cfg && state.cfg.key ? 'cloud' : null, state.hub && state.hub.url ? 'hub' : null].filter(Boolean);
  rec._dirty = need.every((k) => rec._sent && rec._sent[k] === rec.updatedAt) ? 0 : 1; return rec;
}

// Tells the cloud what this phone holds (counts only, no shop data) so a shop that looks short online can be diagnosed from the server.
async function reportDiag() {
  if (!(state.cfg && state.cfg.key) || !navigator.onLine) return;
  const last = await db.getSetting('diagAt', 0); if (Date.now() - last < 10 * 60e3) return;
  try {
    const prods = await db.all('products'); let dirtyCloud = 0, dirtyHub = 0, active = 0;
    for (const r of prods) { if (!r.deleted && !r.purged) active++; if (r._dirty) { if (!(r._sent && r._sent.cloud === r.updatedAt)) dirtyCloud++; if (!(r._sent && r._sent.hub === r.updatedAt)) dirtyHub++; } }
    await call('/diag', { dev: await db.getSetting('devId', '') || await (async () => { const d = Math.random().toString(36).slice(2, 8); await db.setSetting('devId', d); return d; })(), at: Date.now(), version: installedVer(), products: prods.length, active, dirtyCloud, dirtyHub,
      skipped: skippedList.slice(0, 5), hub: !!(state.hub && state.hub.url), hubCursor: state.hub && state.hub.cursor || 0, cloudCursor: state.cfg.cursor || 0, error: state.error, hubError: state.hubError }, state.cfg.key);
    await db.setSetting('diagAt', Date.now());
  } catch { /* next time */ }
}
const installedVer = () => { try { return window.AndroidBridge && window.AndroidBridge.version ? window.AndroidBridge.version() : 'web'; } catch { return 'web'; } };

export async function syncNow(force = false) {
  const cloud = !!(state.cfg && state.cfg.key), hub = !!(state.hub && state.hub.url);
  if ((!cloud && !hub) || state.running) return false;
  // One-time repair: before 1.0.122 a record pulled from the hub was marked "already on the cloud", so some never got there. Send everything once; the cloud ignores what it already has.
  for (const [on, kind, flag] of [[cloud, 'cloud', 'cloudResend1'], [hub, 'hub', 'hubResend1']]) {
    if (!on || await db.getSetting(flag, false)) continue;
    for (const st of SYNC_STORES) for (const r of await db.all(st)) { if (r._sent && r._sent[kind] === r.updatedAt) { const rest = { ...r._sent }; delete rest[kind]; await db.putRaw(st, { ...r, _sent: rest, _dirty: 1 }); } }
    await db.setSetting(flag, true);
  }

  state.running = true; state.error = ''; state.hubError = ''; emit();
  let touched = false;
  if (hub) {
    try { if (await syncTarget(state.hub.url, state.hub.key, Object.assign(state.hub, { kind: 'hub' }))) touched = true; state.hubLast = Date.now(); await db.setSetting('hub', { url: state.hub.url, key: state.hub.key, cursor: state.hub.cursor }); }
    catch (e) { state.hubError = e.status === 401 ? 'Hub key no longer valid' : 'Hub not reachable. Join its wifi or hotspot.'; }
  }
  if (cloud && (navigator.onLine || force)) {
    try {
      if (await syncTarget(url(), state.cfg.key, Object.assign(state.cfg, { kind: 'cloud' }))) touched = true;
      await flushCatalog(); state.last = Date.now(); await save();
    } catch (e) {
      if (e.status === 402 && e.body && e.body.expires) { state.cfg.expires = e.body.expires; await noteLicense(); }
      state.error = e.status === 402 ? 'Cloud plan expired. The till still works offline.' : e.status === 401 ? 'Shop key no longer valid' : navigator.onLine ? 'Sync problem: ' + e.message : 'Offline';
    }
  } else if (cloud) state.error = 'Offline';
  if (touched) { await C.recomputeStock(); await C.loadWaiters(); await C.loadStaff(); await C.loadMethods(); }
  await reportDiag();
  try { await C.relayStatus(); await C.processRelay(); } catch { /* next round */ }
  state.running = false; emit();
  return touched;
}

let debounce;
export function nudge() { clearTimeout(debounce); debounce = setTimeout(() => syncNow(), 2500); }
let onChange;
// Starts the background sync loop (every 15 s with a shop hub, 60 s with only the cloud). Safe to call again after linking a hub or the cloud.
export function start(cb) {
  if (cb) onChange = cb;
  if (state.timer) return;
  const run = async () => { if (await syncNow() && onChange) onChange(); };
  const loop = () => { state.timer = setTimeout(async () => { await run(); loop(); }, state.hub && state.hub.url ? 15000 : 60000); };
  addEventListener('online', run);
  run(); loop();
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
