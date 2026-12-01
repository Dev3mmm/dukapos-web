// App update check. The Android app bundles the till, so a new till arrives as a new APK. The app reads a tiny version.json
// from GitHub Pages (no login, no rate limit) and offers the APK download. Nothing is sent, and it fails quietly when offline.
import { h, toast } from './util.js';
const versionUrl = () => { let k = ''; try { k = window.AndroidBridge && window.AndroidBridge.updateKey ? window.AndroidBridge.updateKey() : ''; } catch { /* main app */ } return 'https://dev3mmm.github.io/dukapos-web/version' + (k ? '.' + k : '') + '.json'; };
const num = (v) => parseInt(String(v || '').split('.').pop(), 10) || 0;
const B = () => window.AndroidBridge;

export const installedVersion = () => { try { return B() && B().version ? B().version() : ''; } catch { return ''; } };

// Resolves { current, latest, newer, url, notes } or null when it could not be checked.
export async function checkUpdate() {
  if (!B() || !navigator.onLine) return null;
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch(versionUrl() + '?t=' + Date.now(), { signal: ac.signal, cache: 'no-store' });
    const j = await r.json();
    const current = installedVersion();
    return { current, latest: j.version, newer: num(j.version) > num(current) && num(current) > 0, url: j.apk, notes: j.notes || '' };
  } catch { return null; } finally { clearTimeout(timer); }
}

export function downloadUpdate(url) {
  try { if (B() && B().openUrl) { B().openUrl(url); return true; } } catch { /* fall through */ }
  return false;
}

// Slim bar at the top of the till when a newer app exists. "Later" hides it for a day; it is checked again when the app comes back to the front and every 3 hours.
import * as db from './db.js';
export async function offerUpdate() {
  const u = await checkUpdate();
  if (!u || !u.newer || document.getElementById('upd-bar')) return;
  if (Date.now() - (await db.getSetting('updLater', 0)) < 864e5) return;
  const bar = h('div', { id: 'upd-bar', class: 'upd-bar' },
    h('span', {}, 'New version ' + u.latest + ' is ready' + (u.notes ? ': ' + u.notes : '') + '. Update to get the newest features and fixes.'),
    h('button', { class: 'btn', onclick: () => { downloadUpdate(u.url); toast('Downloading. Open the file when it finishes to install. Your shop data stays.', 6000); } }, 'Update now'),
    h('button', { class: 'btn ghost', onclick: async () => { await db.setSetting('updLater', Date.now()); bar.remove(); } }, 'Later'));
  document.body.prepend(bar);
}
export function watchUpdates() {
  offerUpdate();
  setInterval(offerUpdate, 3 * 3600e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) offerUpdate(); });
  // Browser / installed web version: a new copy of the till is downloaded in the background; offer to reload into it.
  if ('serviceWorker' in navigator && !B()) navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg) return;
    const ask = () => { if (document.getElementById('upd-bar')) return; const bar = h('div', { id: 'upd-bar', class: 'upd-bar' }, h('span', {}, 'A new version of the till is ready.'), h('button', { class: 'btn', onclick: () => location.reload() }, 'Reload now'), h('button', { class: 'btn ghost', onclick: () => bar.remove() }, 'Later')); document.body.prepend(bar); };
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(); }); });
    reg.update().catch(() => {}); setInterval(() => reg.update().catch(() => {}), 3 * 3600e3);
  });
}
