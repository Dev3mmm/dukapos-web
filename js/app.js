import { offerUpdate, watchUpdates } from './update.js';
import { applyTheme } from './theme.js';
import { syncCatalog } from './catalog.js';
import { mailBadge } from './views/team.js';
import { startAlerts, showAlerts } from './alerts.js';
import * as C from './core.js';
import * as Sync from './sync.js';
import * as db from './db.js';
import { t } from './i18n.js';
import { h, $, toast, openLink, money } from './util.js';
import { inp } from './ui.js';

const TABS = [
  ['sell', 'Sell', () => import('./views/sell.js')],
  ['stock', 'Stock', () => import('./views/stock.js')],
  ['people', 'People', () => import('./views/people.js')],
  ['money', 'Money', () => import('./views/money.js'), 'owner'],
  ['more', 'More', () => import('./views/more.js')],
];
const app = $('#app');
window.dukaGo = (k, sub) => go(k, sub);
// The green strip under the top bar: money that reached this phone and has no answer yet ("what was this for?").
window.dukaPayBar = async () => {
  const bar = document.getElementById('paybar'); if (!bar) return;
  if (!C.can('sell') || C.S.role === 'loader') { bar.hidden = true; return; }
  const un = await C.unmatchedMpesa(24 * 7); const out = await C.unmatchedOut(); const tot = un.reduce((a, x) => a + x.amount, 0); const totOut = out.reduce((a, x) => a + x.amount, 0);
  bar.hidden = !un.length && !out.length;
  if (!bar.hidden) bar.replaceChildren(h('b', {}, [un.length ? (un.length === 1 ? money(un[0].amount) + ' came in' : un.length + ' payments came in (' + money(tot) + ')') : '', out.length ? (out.length === 1 ? money(out[0].amount) + ' went out' : out.length + ' payments went out (' + money(totOut) + ')') : ''].filter(Boolean).join(' · ')), h('span', {}, ' · What ' + (un.length + out.length === 1 ? 'was it' : 'were they') + ' for? Tap to answer'));
};
// Where a phone notification takes you when tapped.
window.dukaRoute = (r) => {
  if (r === 'messages') go('more', 'messages'); else if (r === 'sms') go('more', 'outbox'); else if (r === 'orders') go('more', 'online');
  else if (r === 'received') { import('./views/explain.js').then((m) => m.explainList()); } else if (r === 'losses') { window.__moneyView = 'losses'; go('money'); } else if (r === 'stock') { window.__stockFilter = 'exp'; go('stock'); } else showAlerts();
};
let restoreY = null; let curSub = ''; let current = 'sell';
let deferredInstall;

// Remember the page, sub-page and scroll position so a reload puts the user back where they were.
function saveView(key, sub, y) { try { const v = { key, sub: sub || '', y }; localStorage.setItem('duka.view', JSON.stringify(v)); history.replaceState(null, '', '#' + key + (sub ? '/' + sub : '')); } catch { /* private mode */ } }
function savedView() { try { return JSON.parse(localStorage.getItem('duka.view') || 'null'); } catch { return null; } }

async function go(key, sub) {
  const tab = TABS.find((x) => x[0] === key); if (!tab) return;
  if (C.S.role === 'loader' && key !== 'stock') { key = 'stock'; }
  if (tab[3] === 'owner' && !C.can('money')) { toast('Owner only'); return; }
  current = key; curSub = sub || ''; saveView(key, sub, 0); const pt = document.getElementById('ptitle'); if (pt) pt.textContent = t(tab[1]);
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.k === key && (!b.dataset.sub || b.dataset.sub === (sub || 'sales')))); const act = document.querySelector('.nav button.subnav.on'); if (pt && act) pt.textContent = act.textContent;
  const main = $('#main'); main.replaceChildren(h('div', { class: 'empty' }, 'Loading...'));
  try { const mod = await tab[2](); main.replaceChildren(await mod.render(sub)); } catch (e) { main.replaceChildren(h('div', { class: 'empty bad' }, 'Something went wrong: ' + e.message)); console.error(e); }
  main.scrollTop = restoreY || 0; restoreY = null; if (window.dukaPayBar) window.dukaPayBar();
}

addEventListener('keydown', (e) => { if (innerWidth < 1024 || !/^F[1-6]$/.test(e.key)) return; const b = document.querySelectorAll('.nav button[data-k]')[+e.key.slice(1) - 1]; if (b) { e.preventDefault(); b.click(); } });

function shell() {
  const nav = h('nav', { class: 'nav' }, TABS.filter((t) => (!t[3] || C.can('money')) && (C.S.role !== 'loader' || t[0] === 'stock')).map(([k, label]) => h('button', { 'data-k': k, onclick: () => go(k) }, h('i', { class: 'ico ico-' + k }), h('span', {}, t(label)))));
  const net = h('span', { id: 'net', class: 'net' });
  const sfTotal = h('b', { class: 'sf-total' }, 'KSh 0'), sfNote = h('small', {}, 'No sales yet today');
  const sideFoot = h('div', { class: 'sidefoot' }, h('small', {}, 'Today'), sfTotal, sfNote,
    h('button', { class: 'sf-sell', onclick: () => go('sell') }, h('i', { class: 'ico ico-sell' }), t('New sale')));
  const sideHead = h('div', { class: 'sidehead' }, h('img', { src: C.S.shop.logo || 'icons/icon-192.png', alt: '' }), h('div', {}, h('b', { id: 'sidename' }, C.S.shop.name), h('small', {}, C.S.user ? C.S.user.name : C.S.role)));
  // On a wide screen the More sub-pages live in the sidebar (the phone keeps its More tab).
  if (C.S.role !== 'loader') {
    const MORE = [['sales', 'Sales'], ['expenses', 'Expenses'], ['team', 'Sellers', 1], ['online', 'Online shop', 1], ['messages', 'Messages'], ['deliveries', 'Deliveries'], ['outbox', 'SMS outbox'], ['log', 'Activity log', 1], ['settings', 'Settings', 1]].filter((m) => !m[2] || C.can('settings'));
    nav.append(h('div', { class: 'navlabel' }, t('Manage')), ...MORE.map(([k, label]) => h('button', { class: 'subnav', 'data-k': 'more', 'data-sub': k, onclick: () => go('more', k) }, h('span', {}, t(label)))));
  }
  nav.prepend(sideHead); nav.append(sideFoot);
  const sfRefresh = async () => { try { const t0 = new Date().setHours(0, 0, 0, 0); const ss = (await C.recentSales(300)).filter((x) => x.ts >= t0 && !x.voided); const tot = ss.reduce((a, x) => a + (x.total || 0), 0); sfTotal.textContent = 'KSh ' + Math.round(tot).toLocaleString('en-KE'); sfNote.textContent = ss.length ? ss.length + (ss.length === 1 ? ' sale' : ' sales') : 'No sales yet today'; } catch (e) { /* sidebar only */ } };
  sfRefresh(); setInterval(sfRefresh, 15000);
  const upd = () => {
    const s = Sync.status();
    if (s.hubLinked && !s.linked) { net.textContent = s.hubError ? 'hub: not reachable' : s.running ? 'syncing...' : s.hubLast ? 'hub synced ' + new Date(s.hubLast).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'hub'; net.className = 'net ' + (s.hubError ? 'off' : 'on'); net.title = s.hubError || ''; }
    else if (s.linked) { net.textContent = s.error ? 'cloud: ' + (navigator.onLine ? 'problem' : 'offline') : s.running ? 'syncing...' : s.last ? 'synced ' + new Date(s.last).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'cloud'; net.className = 'net ' + (s.error ? 'off' : 'on'); net.title = s.error || ''; }
    else { net.textContent = navigator.onLine ? 'online' : 'offline'; net.className = 'net ' + (navigator.onLine ? 'on' : 'off'); }
  };
  Sync.onStatus(upd);
  addEventListener('online', upd); addEventListener('offline', upd); upd();
  const inst = h('button', { class: 'btn sm', id: 'install', hidden: true, onclick: async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; inst.hidden = true; } }, t('Install app'));
  if (deferredInstall) inst.hidden = false;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; inst.hidden = false; });
  app.replaceChildren(
    h('div', { class: 'topwrap' },
    h('header', { class: 'top' }, h('b', { class: 'brand', id: 'brand' }, ...brandBits()), h('h1', { class: 'ptitle', id: 'ptitle' }, ''), h('span', { class: 'role' }, C.S.user ? C.S.user.name : C.S.role), net, inst,
      h('button', { id: 'bell', class: 'bell', hidden: true, title: 'Needs your attention', onclick: () => showAlerts() }, '0'),
      h('button', { class: 'btn sm ghost', onclick: () => location.reload() }, t('Lock'))),
    h('div', { id: 'paybar', class: 'paybar', hidden: true, role: 'button', onclick: async () => { (await import('./views/explain.js')).explainList(); } })),
    h('main', { id: 'main' }), nav,
    h('footer', { class: 'credit' }, 'Built and maintained by Dev3mmm · ', h('a', { href: 'https://mtandaokonnect.agency', onclick: (e) => { e.preventDefault(); openLink('https://mtandaokonnect.agency'); } }, 'Mtandao Konnect'), ' · ', h('a', { href: 'https://wa.me/254748440645', onclick: (e) => { e.preventDefault(); openLink('https://wa.me/254748440645?text=' + encodeURIComponent('Hello Mtandao Konnect, I use DukaPOS and need help.')); } }, 'DM or WhatsApp us')));
}

function brandBits() { return [h('img', { src: C.S.shop.logo || 'icons/icon-192.png', alt: '' }), C.S.shop.name]; }
// Changing the shop name or logo in Settings updates the top bar at once, no reload.
addEventListener('shopchanged', () => { applyTheme(C.S.shop.theme); document.title = C.S.shop.name; const b = document.getElementById('brand'); if (b) b.replaceChildren(...brandBits().filter(Boolean)); const sn = document.getElementById('sidename'); if (sn) sn.textContent = C.S.shop.name; const l = document.querySelector('.login h1'); if (l) l.textContent = C.S.shop.name; });

// Opening screen, once per launch: shop logo and name, then a short Mtandao Konnect note, then the PIN screen. Soft fades only, tap to skip.
function splash() {
  return new Promise((res) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return res();
    const s = h('div', { class: 'splash' },
      h('div', { class: 'sp-scene sp1' }, h('img', { class: 'sp-logo', src: C.S.shop.logo || 'icons/icon-192.png', alt: '' }), h('div', { class: 'sp-name' }, C.S.shop.name), h('small', { class: 'sp-sub' }, 'Welcome')),
      h('div', { class: 'sp-scene sp2' }, h('small', { class: 'sp-tag' }, 'A note from'), h('b', { class: 'sp-brand' }, 'Mtandao Konnect'),
        h('p', { class: 'sp-ad' }, 'We build any type of custom software and website for your business.'), h('p', { class: 'sp-ad' }, 'DM us to get your business online.'), h('div', { class: 'sp-dm' }, 'WhatsApp 0748 440 645')),
      h('small', { class: 'sp-skip' }, 'Tap to continue'));
    const done = () => { if (!s.isConnected) return; s.classList.add('out'); setTimeout(() => { s.remove(); res(); }, 350); };
    s.addEventListener('click', done); document.body.append(s); setTimeout(done, 5000);
  });
}

function loginScreen() {
  const pin = inp({ type: 'password', inputmode: 'numeric', maxlength: 8, placeholder: 'Enter PIN', class: 'pin' });
  const msg = h('div', { class: 'bad' });
  const ok = () => { const r = C.login(pin.value); if (!r) { msg.textContent = 'Wrong PIN'; pin.value = ''; return; } start(); };
  pin.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
  app.replaceChildren(h('div', { class: 'login' }, h('img', { class: 'login-logo', src: C.S.shop.logo || 'icons/icon-192.png', alt: '' }), h('h1', {}, C.S.shop.name), h('p', {}, t('Enter your PIN to start')), pin, h('button', { class: 'btn big-btn', onclick: ok }, t('Open')), msg));
  pin.focus();
}

async function start() {
  shell(); await C.loadWaiters();
  const [hk, hs] = (location.hash.replace('#', '') || '').split('/'); const sv = savedView();
  const key = TABS.some((x) => x[0] === hk) ? hk : sv && TABS.some((x) => x[0] === sv.key) ? sv.key : 'sell';
  const sub = hk === key ? hs : sv && sv.key === key ? sv.sub : '';
  if (sv && sv.key === key && (sv.sub || '') === (sub || '')) restoreY = sv.y || 0;
  let tick; $('#main').addEventListener('scroll', () => { clearTimeout(tick); tick = setTimeout(() => saveView(current, curSub, $('#main').scrollTop), 250); });
  go(C.S.role === 'loader' ? 'stock' : key, sub || undefined);
  background();
}

function pollBridge() {
  const B = window.AndroidBridge; if (!B || !B.takeEvents) return;
  const pull = async () => {
    if (document.hidden) return;
    let ev = []; try { ev = JSON.parse(B.takeEvents()); } catch { return; }
    for (const e of ev) {
      if (e.type === 'sms') await C.smsResult(e.id, e.ok, e.err);
      else if (e.type === 'mpesa') await window.onMpesaSms(e.text, e.ts, e.from);
      else if (e.type === 'inbound') await C.handleInboundSms(e.phone, e.text);
      else if (e.type === 'print' && !e.ok) toast('Printer problem: ' + (e.err || 'could not print') + '. Check it is on and paired.', 5000);
    }
    if (ev.some((e) => e.type === 'sms') && current === 'more') go('more', 'outbox');
  };
  pull(); setInterval(pull, 2500); document.addEventListener('visibilitychange', pull);
}

async function background() {
  pollBridge();
  watchUpdates(); startAlerts(); setTimeout(() => C.autoBackup(), 6000); setTimeout(() => { if (C.S.shop.shareNames !== false) syncCatalog(); }, 4000);
  await Sync.load();
  // Earlier versions saved a product's picture inside the product record (too big to sync): move it to the photo store and clean the record.
  if (!(await db.getSetting('productsCleaned', false))) { try { for (const p of await db.all('products')) { if ('__photo' in p || '__photoDel' in p) { if (p.__photo && !(await db.get('photos', p.id))) await db.put('photos', { id: p.id, data: p.__photo }); delete p.__photo; delete p.__photoDel; await db.put('products', p); } } await db.setSetting('productsCleaned', true); } catch { /* next start */ } }
  if (!(await db.getSetting('photosMarked', false))) { try { for (const r of await db.all('photos')) if (r.data && !r.updatedAt) await db.put('photos', r); await db.setSetting('photosMarked', true); } catch { /* next start */ } }
  if (Sync.status().anyLinked) {
    Sync.start(() => { mailBadge(); if (current === 'sell' || current === 'stock' || current === 'people' || current === 'money') go(current); });
    addEventListener('dukadirty', () => Sync.nudge());
  }
  if (Sync.status().linked) import('./views/online.js').then((m) => m.watchOrders((n) => toast(n + ' new online order' + (n > 1 ? 's' : '') + ' (More > Online shop)', 5000)));
  const tick = async () => { try { await C.creditReminders(); await C.flushOutbox(); import('./views/online.js').then((m) => m.flushReceipts()).catch(() => {}); } catch (e) { console.warn(e); } };
  tick(); setInterval(tick, 5 * 60 * 1000);
}

// Callbacks used by the Android wrapper.
window.onMpesaSms = async (text, ts, from) => { const r = await C.ingestMpesa(text, ts || Date.now(), from || ''); if (r) { dispatchEvent(new CustomEvent('mpesa-in', { detail: r })); toast((r.dir === 'out' ? 'Sent out ' : '') + (r.source || 'M-Pesa') + ' ' + r.amount + (r.dir === 'out' ? ' to ' : ' from ') + (r.name || r.code), 4000); if (current === 'people') go('people', 'mpesa'); window.dukaPayBar(); if (C.can('sell') && C.S.role !== 'loader' && current !== 'sell' && !document.querySelector('.modal-wrap')) { const X = await import('./views/explain.js'); r.dir === 'out' ? X.explainOut(r) : X.explainPayment(r); } } };
window.onSmsResult = (id, ok, err) => C.smsResult(id, ok, err);
window.onInboundSms = async (phone, text) => { await C.handleInboundSms(phone, text); };

(async function init() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; const b = $('#install'); if (b) b.hidden = false; });
  if ('serviceWorker' in navigator && !window.AndroidBridge) navigator.serviceWorker.register('sw.js').catch(() => {});
  await C.boot(); document.title = C.S.shop.name; applyTheme(C.S.shop.theme);
  // A seller who opens the invite link on the hub's address joins the hub by itself, then signs in with their PIN.
  // The owner opens the shop on a computer from a link (More, Settings, Cloud sync, Show shop key): the key is in the part after #, which is never sent to any server.
  const cm = /^#cloud=([A-Za-z0-9]+\.[A-Za-z0-9]+)/.exec(location.hash);
  if (cm) { try { await Sync.load(); if (!Sync.isLinked()) await Sync.link(undefined, cm[1]); } catch (e) { console.warn(e); } history.replaceState(null, '', location.pathname); location.reload(); return; }
  const jm = /^#join=([A-Za-z0-9]+)/.exec(location.hash);
  if (jm) { try { await Sync.load(); const o = await Sync.hubOrigin(); if (o) { await Sync.joinHub(o, jm[1].toUpperCase()); history.replaceState(null, '', location.pathname); location.reload(); return; } } catch (e) { console.warn(e); } }
  await splash();
  if (!C.S.shop.ownerPin && !C.S.shop.cashierPin && !C.S.staff.length) { C.login(''); start(); } else loginScreen();
})();
