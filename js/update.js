// App update check. The Android app bundles the till, so a new till arrives as a new APK. The app reads a tiny version.json
// from GitHub Pages (no login, no rate limit) and offers the APK download. Nothing is sent, and it fails quietly when offline.
import { h } from './util.js';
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

// Slim bar at the top of the till when a newer app exists. Once per app start; "Later" hides it until the next start.
export async function offerUpdate() {
  const u = await checkUpdate();
  if (!u || !u.newer || document.getElementById('upd-bar')) return;
  const bar = h('div', { id: 'upd-bar', class: 'upd-bar' },
    h('span', {}, 'New version ' + u.latest + ' is ready' + (u.notes ? ': ' + u.notes : '') + '.'),
    h('button', { class: 'btn', onclick: () => { downloadUpdate(u.url); bar.remove(); } }, 'Update'),
    h('button', { class: 'btn ghost', onclick: () => bar.remove() }, 'Later'));
  document.body.prepend(bar);
}
