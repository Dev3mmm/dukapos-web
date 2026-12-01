// "Needs attention": the red badges on the tabs, the bell with a count, and phone notifications (new message, something wrong, "open me" reminder).
import * as C from './core.js';
import * as db from './db.js';
import * as Sync from './sync.js';
import { h, money, startOfDay } from './util.js';
import { modal } from './ui.js';
import { productReport, expiring } from './report.js';
import { buzzTotals } from './views/online.js';

const B = () => window.AndroidBridge;
const TAB = { more: 'more', stock: 'stock', people: 'people', money: 'money' };

// Every thing the owner should look at, most urgent first. level: red = act now, amber = keep an eye on it.
export async function concerns() {
  const out = []; const now = Date.now(); const me = C.myId(); const owner = C.S.role === 'owner';
  const add = (o) => { if (o.count > 0) out.push(o); };
  const outbox = await db.all('outbox');
  const failed = outbox.filter((m) => m.status === 'failed').length;
  const stale = outbox.filter((m) => (m.status === 'queued' || m.status === 'sending' || m.status === 'relayed') && now - m.ts > 15 * 60000).length;
  add({ key: 'smsfail', tab: 'more', sub: 'outbox', level: 'red', count: failed, title: failed + ' text' + (failed === 1 ? '' : 's') + ' failed to send', detail: 'Customers did not get the message. Open the SMS outbox and tap Retry. Check the phone has SMS permission and airtime or a bundle.' });
  add({ key: 'smsstale', tab: 'more', sub: 'outbox', level: 'red', count: stale, title: stale + ' text' + (stale === 1 ? ' is' : 's are') + ' still waiting to go out', detail: B() ? 'Check the SIM has airtime or a bundle and the app has SMS permission.' : 'No phone is sending the texts. Set a phone to send texts for this computer (Settings, Send texts for other devices).' });
  const sk = Sync.skippedList; add({ key: 'syncskip', tab: 'more', sub: 'settings', level: 'red', count: sk.length, title: sk.length + ' item' + (sk.length === 1 ? '' : 's') + ' could not be sent to the other phones', detail: sk.slice(0, 3).map((x) => x.name).join(', ') + ' (too big to sync). Open the item and save it again, or ask for help.' });
  if (owner) { const lb = await db.getSetting('lastBackup', 0); const days = lb ? Math.floor((now - lb) / 864e5) : 99; const cloud = Sync.status().linked;
    add({ key: 'backup', tab: 'more', sub: 'settings', level: 'amber', count: !cloud && days >= 7 ? 1 : 0, title: lb ? 'Last backup was ' + days + ' days ago' : 'No backup of the shop has been made', detail: 'Open Settings and tap Download backup, so the shop is safe if the phone is lost.' }); }
  const un = await C.unreadCount(); let lastMsg = ''; if (un) { const seen = await db.getSetting('msgSeen:' + me, 0); const m = (await C.inbox()).filter((x) => x.from !== me && x.ts > seen).pop(); if (m) lastMsg = (m.fromName || 'Someone') + ': ' + m.text.slice(0, 90); }
  add({ key: 'msgs', tab: 'more', sub: 'messages', level: 'red', count: un, note: lastMsg, title: un + ' new message' + (un === 1 ? '' : 's'), detail: 'Open Messages to read and answer.' });
  const orders = Object.values((await db.getSetting('orders', {})) || {}).filter((o) => o.status === 'new').length;
  add({ key: 'orders', tab: 'more', sub: 'online', level: 'red', count: orders, title: orders + ' new online order' + (orders === 1 ? '' : 's'), detail: 'Customers are waiting for you to confirm.' });
  const st = Sync.status(); const err = (st.linked && st.error && !/Offline/.test(st.error) ? st.error : '') || (st.hubLinked ? st.hubError : '');
  add({ key: 'sync', tab: 'more', sub: 'settings', level: 'red', count: err ? 1 : 0, title: 'Sync problem', detail: err });
  if (owner) {
    const t0 = startOfDay(); const rep = await productReport(t0, t0 + 864e5); const L = rep.L;
    const wo = L.expired + L.damaged + L.lost + L.own + L.other + L.shortage;
    add({ key: 'loss', tab: 'money', sub: 'losses', level: 'red', count: wo + L.belowCost > 0.5 ? 1 : 0, title: 'Money lost today: ' + money(Math.round(wo + L.belowCost)), detail: 'Stock written off, shortages or items sold below cost. Open Money > Losses.' });
    const stats = await C.stats(t0, t0 + 864e5);
    add({ key: 'lossday', tab: 'money', sub: 'losses', level: 'red', count: stats.count > 0 && stats.profit < 0 ? 1 : 0, title: 'Losing money today', detail: 'Profit so far is ' + money(Math.round(stats.profit)) + '. Check prices and costs in Money > Products.' });
    const ds = await C.debtors(); const over = ds.filter((d) => C.creditSchedule(d).overdue || (d.creditAt && now - d.creditAt > 30 * 864e5));
    const nx = await C.nextReminders(); const hrs = (nx.when - now) / 36e5; const hh = String(C.credHour()).padStart(2, '0') + ':00';
    add({ key: 'nextnag', tab: 'people', sub: 'credit', level: 'red', count: hrs <= 17 ? nx.list.length : 0, title: 'At ' + hh + (new Date(nx.when).getDate() === new Date().getDate() ? ' today' : ' tomorrow') + ' DukaPOS will text ' + nx.list.length + ' customer' + (nx.list.length === 1 ? '' : 's') + ' who owe ' + money(Math.round(nx.total)), detail: nx.list.slice(0, 5).map((d) => (d.name || d.phone) + ' ' + money(Math.round(d.balance))).join(', ') + (nx.list.length > 5 ? ' and ' + (nx.list.length - 5) + ' more' : '') + '. Open the credit book to change a date or stop a text.' });
    const bd = C.billsDue(3); const late = bd.filter((x) => x.e.due < now).length;
    add({ key: 'billsdue', tab: 'people', sub: 'owe', level: late ? 'red' : 'amber', count: bd.length, title: bd.length + ' supplier bill' + (bd.length === 1 ? ' is' : 's are') + (late ? ' late or due soon' : ' due soon') + ' (' + money(Math.round(bd.reduce((a, x) => a + x.left, 0))) + ')', detail: bd.slice(0, 4).map((x) => x.s.name + ' ' + money(Math.round(x.left))).join(', ') + '. Open You owe.' });
    add({ key: 'overdue', tab: 'people', sub: 'credit', level: 'amber', count: over.length, title: over.length + ' customer' + (over.length === 1 ? '' : 's') + ' late paying credit (' + money(Math.round(over.reduce((a, d) => a + d.balance, 0))) + ')', detail: 'Open the credit book to remind them.' });
  }
  const dom = (await db.getSetting('domainInfo', null)) || {};
  if (dom.domain && dom.renews) { const d = Math.ceil((dom.renews - now) / 864e5); add({ key: 'domain', tab: 'more', sub: 'online', level: d <= 14 ? 'red' : 'amber', count: d <= 45 ? 1 : 0, title: 'Your web address ' + dom.domain + (d > 0 ? ' renews in ' + d + ' days' : ' needs renewing now'), detail: 'The renewal is about KSh 2,350. Pay it so your online shop stays up.' }); }
  const stt = (await db.getSetting('shopStats', {})) || {}; const seenB = (await db.getSetting('buzzSeen', null)); const tt = buzzTotals(stt);
  if (seenB) { const nw = tt.wa - seenB.wa, nc = tt.cart - seenB.cart; const top = (stt.products || []).slice().sort((a, b) => b.wa * 5 + b.cart * 3 + b.view - (a.wa * 5 + a.cart * 3 + a.view))[0];
    add({ key: 'shopbuzz', tab: 'more', sub: 'online', level: nw > 0 ? 'red' : 'amber', count: nw > 0 ? nw : nc > 0 ? nc : 0, title: nw > 0 ? nw + ' customer' + (nw === 1 ? '' : 's') + ' tapped WhatsApp to order from your online shop' : nc + ' item' + (nc === 1 ? '' : 's') + ' added to carts on your online shop', detail: top ? (top.name || 'A product') + ': ' + top.view + ' views, ' + top.cart + ' in cart, ' + top.wa + ' WhatsApp taps this week. Check your WhatsApp.' : 'Check your WhatsApp and the Online shop page.' }); }
  const gone = expiring(0).length; add({ key: 'expired', tab: 'stock', sub: 'exp', level: 'red', count: gone, title: gone + ' expired batch' + (gone === 1 ? '' : 'es') + ' still in stock', detail: 'Write them off so they are not sold.' });
  const soon = expiring(60).length - gone; add({ key: 'expsoon', tab: 'stock', sub: 'exp', level: 'amber', count: soon, title: soon + ' batch' + (soon === 1 ? '' : 'es') + ' expiring within 60 days', detail: '' });
  const low = C.lowStock(); const outs = low.filter((p) => p.stock <= 0).length;
  add({ key: 'out', tab: 'stock', sub: 'out', level: 'amber', count: outs, title: outs + ' product' + (outs === 1 ? ' is' : 's are') + ' out of stock', detail: '' });
  add({ key: 'low', tab: 'stock', sub: 'low', level: 'amber', count: low.length - outs, title: (low.length - outs) + ' running low', detail: '' });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));
}

let last = [];
// Draws the badges and the bell. Called after every sync, sale and now and then.
export async function refresh() {
  let list = []; try { list = await concerns(); } catch (e) { console.warn(e); return; }
  last = list;
  const per = {}; for (const c of list) { const p = (per[c.tab] ||= { red: 0, amber: 0 }); p[c.level]++; }
  for (const k of Object.keys(TAB)) {
    const b = document.querySelector('.nav button[data-k="' + k + '"]'); if (!b) continue; let d = b.querySelector('.badge');
    const p = per[k]; const n = p ? p.red + p.amber : 0;
    if (n) { if (!d) { d = h('em', { class: 'badge' }); b.append(d); } d.textContent = String(n); d.className = 'badge' + (p.red ? '' : ' amber'); } else if (d) d.remove();
  }
  const bell = document.getElementById('bell');
  if (bell) { const red = list.filter((c) => c.level === 'red').length; bell.textContent = list.length ? String(list.length) : '0'; bell.className = 'bell' + (red ? ' red' : list.length ? ' amber' : ''); bell.hidden = false; }
  await notifyNew(list);
}

export function showAlerts() {
  const go = (c) => { document.querySelectorAll('.modal-wrap').forEach((m) => m.remove()); if (c.sub === 'exp' || c.sub === 'low' || c.sub === 'out') window.__stockFilter = c.sub; if (c.tab === 'money') window.__moneyView = 'losses'; if (window.dukaGo) window.dukaGo(c.tab, ['exp', 'low', 'out', 'losses'].includes(c.sub) ? undefined : c.sub); };
  modal('Needs your attention', h('div', {}, last.length ? last.map((c) => h('div', { class: 'alrt ' + c.level }, h('div', {}, h('b', {}, c.title), c.detail ? h('small', {}, c.detail) : null), h('button', { class: 'btn sm', onclick: () => go(c) }, 'Open'))) : h('div', { class: 'empty' }, 'Nothing needs your attention. All good.')));
}

// ---------- phone notifications (only when the app is not on screen) ----------
async function notifyNew(list) {
  const nb = B(); if (!nb || !nb.notify || !document.hidden) return;
  const seen = (await db.getSetting('notified', {})) || {}; let changed = false; const now = Date.now();
  for (const c of list) {
    if (c.level !== 'red') continue;
    const prev = seen[c.key] || { n: 0, t: 0 };
    if (c.count > prev.n || (c.count > 0 && now - prev.t > 6 * 3600e3 && !['msgs', 'shopbuzz', 'nextnag'].includes(c.key))) {
      nb.notify(c.key, c.key === 'msgs' ? 'New message' : 'DukaPOS needs you', (c.note || c.title) + (c.detail && c.key !== 'msgs' ? '. ' + c.detail.slice(0, 80) : ''), c.key === 'msgs' ? 'messages' : c.key.startsWith('sms') ? 'sms' : c.key === 'orders' ? 'orders' : c.key.startsWith('loss') ? 'losses' : c.key === 'expired' ? 'stock' : 'alerts');
      seen[c.key] = { n: c.count, t: now }; changed = true;
    }
  }
  for (const c of list) if (c.level === 'red' && seen[c.key] && c.count < seen[c.key].n) { seen[c.key].n = c.count; changed = true; }
  for (const k of Object.keys(seen)) if (!list.some((c) => c.key === k && c.level === 'red')) { delete seen[k]; changed = true; }
  if (changed) await db.setSetting('notified', seen);
}

// What the "come back" notification says: yesterday's numbers, then the invitation. Stored on the phone, shown if the app is not opened for a day.
export async function armReminder() {
  const nb = B(); if (!nb || !nb.setReminder) return;
  try {
    const t0 = startOfDay(); const s = await C.stats(t0, t0 + 864e5); const reds = (last.length ? last : await concerns()).filter((c) => c.level === 'red').length;
    const text = (s.count ? 'Today you sold ' + money(Math.round(s.sales)) + (C.S.role === 'owner' ? ' with profit ' + money(Math.round(s.profit)) : '') + '. ' : 'No sales recorded today. ') + (reds ? reds + ' thing' + (reds > 1 ? 's' : '') + ' need attention. ' : '') + 'Open me to track your shop progress.';
    nb.setReminder(text);
  } catch { /* try later */ }
}

export function startAlerts() {
  if (window.__alertsOn) return; window.__alertsOn = true;
  refresh(); setInterval(refresh, 60000); addEventListener('dukadirty', () => setTimeout(refresh, 1500));
  const nb = B();
  if (nb && nb.notifAllowed && !nb.notifAllowed()) db.getSetting('askedNotif', 0).then((t) => { if (Date.now() - t > 3 * 864e5) { db.setSetting('askedNotif', Date.now()); try { nb.askNotif(); } catch { /* ignore */ } } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { refresh(); armReminder(); } });
  setInterval(() => { if (document.hidden) armReminder(); }, 30 * 60000); armReminder();
}
