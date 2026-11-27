import * as C from './core.js';
import { h, $, toast } from './util.js';
import { inp } from './ui.js';

const TABS = [
  ['sell', 'Sell', () => import('./views/sell.js')],
  ['stock', 'Stock', () => import('./views/stock.js')],
  ['people', 'People', () => import('./views/people.js')],
  ['money', 'Money', () => import('./views/money.js'), 'owner'],
  ['more', 'More', () => import('./views/more.js')],
];
const app = $('#app');
let current = 'sell';
let deferredInstall;

async function go(key, sub) {
  const t = TABS.find((x) => x[0] === key); if (!t) return;
  if (t[3] === 'owner' && !C.can('money')) { toast('Owner only'); return; }
  current = key;
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.k === key));
  const main = $('#main'); main.replaceChildren(h('div', { class: 'empty' }, 'Loading...'));
  try { const mod = await t[2](); main.replaceChildren(await mod.render(sub)); } catch (e) { main.replaceChildren(h('div', { class: 'empty bad' }, 'Something went wrong: ' + e.message)); console.error(e); }
  main.scrollTop = 0;
}

function shell() {
  const nav = h('nav', { class: 'nav' }, TABS.filter((t) => !t[3] || C.can('money')).map(([k, label]) => h('button', { 'data-k': k, onclick: () => go(k) }, h('i', { class: 'ico ico-' + k }), h('span', {}, label))));
  const net = h('span', { id: 'net', class: 'net' });
  const upd = () => { net.textContent = navigator.onLine ? 'online' : 'offline'; net.className = 'net ' + (navigator.onLine ? 'on' : 'off'); };
  addEventListener('online', upd); addEventListener('offline', upd); upd();
  const inst = h('button', { class: 'btn sm', id: 'install', hidden: true, onclick: async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; inst.hidden = true; } }, 'Install app');
  if (deferredInstall) inst.hidden = false;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; inst.hidden = false; });
  app.replaceChildren(
    h('header', { class: 'top' }, h('b', { class: 'brand' }, C.S.shop.name), h('span', { class: 'role' }, C.S.role), net, inst,
      h('button', { class: 'btn sm ghost', onclick: () => location.reload() }, 'Lock')),
    h('main', { id: 'main' }), nav,
    h('footer', { class: 'credit' }, 'Built and maintained by Dev3mmm'));
}

function loginScreen() {
  const pin = inp({ type: 'password', inputmode: 'numeric', maxlength: 8, placeholder: 'Enter PIN', class: 'pin' });
  const msg = h('div', { class: 'bad' });
  const ok = () => { const r = C.login(pin.value); if (!r) { msg.textContent = 'Wrong PIN'; pin.value = ''; return; } start(); };
  pin.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
  app.replaceChildren(h('div', { class: 'login' }, h('h1', {}, C.S.shop.name), h('p', {}, 'Enter your PIN to start'), pin, h('button', { class: 'btn big-btn', onclick: ok }, 'Open'), msg));
  pin.focus();
}

async function start() {
  shell(); await C.loadWaiters();
  const hash = location.hash.replace('#', '') || 'sell';
  go(TABS.some((t) => t[0] === hash) ? hash : 'sell');
  background();
}

function pollBridge() {
  const B = window.AndroidBridge; if (!B || !B.takeEvents) return;
  const pull = async () => {
    if (document.hidden) return;
    let ev = []; try { ev = JSON.parse(B.takeEvents()); } catch { return; }
    for (const e of ev) {
      if (e.type === 'sms') await C.smsResult(e.id, e.ok, e.err);
      else if (e.type === 'mpesa') await window.onMpesaSms(e.text, e.ts);
      else if (e.type === 'inbound') await C.handleInboundSms(e.phone, e.text);
    }
    if (ev.some((e) => e.type === 'sms') && current === 'more') go('more', 'outbox');
  };
  pull(); setInterval(pull, 2500); document.addEventListener('visibilitychange', pull);
}

async function background() {
  pollBridge();
  const tick = async () => { try { await C.creditReminders(); await C.flushOutbox(); } catch (e) { console.warn(e); } };
  tick(); setInterval(tick, 30 * 60 * 1000);
}

// Callbacks used by the Android wrapper.
window.onMpesaSms = async (text, ts) => { const r = await C.ingestMpesa(text, ts || Date.now()); if (r) { toast('M-Pesa ' + r.amount + ' from ' + (r.name || r.code), 4000); if (current === 'people') go('people', 'mpesa'); } };
window.onSmsResult = (id, ok, err) => C.smsResult(id, ok, err);
window.onInboundSms = async (phone, text) => { await C.handleInboundSms(phone, text); };

(async function init() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; const b = $('#install'); if (b) b.hidden = false; });
  if ('serviceWorker' in navigator && !window.AndroidBridge) navigator.serviceWorker.register('sw.js').catch(() => {});
  await C.boot();
  if (!C.S.shop.ownerPin && !C.S.shop.cashierPin) { C.login(''); start(); } else loginScreen();
})();
