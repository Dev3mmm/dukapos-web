// Online shop (e-commerce plan): publishes what is for sale, brings in the orders customers place on the shop page, and turns them into sales.
import * as C from '../core.js';
import * as db from '../db.js';
import * as Sync from '../sync.js';
import { h, add, money, toast, dateStr, timeStr, showPhone, openLink } from '../util.js';
import { modal, field, inp, sel, confirmBox, settingsLink } from '../ui.js';

const call = (path, body) => Sync.api(path, body || {});

// The address receipts link to: the shop's own domain when it has one, otherwise the DukaPOS shop page.
async function setSite(pageUrl) {
  const dom = (await db.getSetting('domainInfo', {})) || {}; const site = dom.domain ? 'https://' + dom.domain : pageUrl || (await db.getSetting('onlineUrl', ''));
  if (site && site !== C.S.shop.siteUrl) { C.S.shop.siteUrl = site; await db.setSetting('siteUrl', site); }
}

// Receipts made while offline wait here and go up to the shop website when there is a connection, so the link in the text works.
let flushing = 0;
export async function flushReceipts() {
  if (flushing) return;
  const q = (await db.getSetting('receiptQ', [])) || []; if (!q.length || !navigator.onLine || !Sync.status().linked || (await db.getSetting('plan', '')) !== 'shop') return;
  flushing = 1;
  try { const sent = new Set(); for (let i = 0; i < q.length; i += 25) { await call('/shop/receipts', { receipts: q.slice(i, i + 25) }); q.slice(i, i + 25).forEach((r) => sent.add(r.rid)); }
    const now = (await db.getSetting('receiptQ', [])) || []; await db.setSetting('receiptQ', now.filter((r) => !sent.has(r.rid))); } catch { /* next time */ } finally { flushing = 0; }
}

// Visits, product views, add-to-cart and WhatsApp taps on the online shop in the last 7 days. The bell tells the owner when buyers are active.
export async function pullStats() {
  const r = await call('/shop/stats', { days: 7 }); await db.setSetting('shopStats', { ...r, at: Date.now() }); if ((await db.getSetting('buzzSeen', null)) === null) await db.setSetting('buzzSeen', buzzTotals(r)); return r;
}
export const buzzTotals = (st) => (st && st.products ? st.products.reduce((a, p) => ({ wa: a.wa + p.wa, cart: a.cart + p.cart, view: a.view + p.view }), { wa: 0, cart: 0, view: 0 }) : { wa: 0, cart: 0, view: 0 });

export async function publishShop() {
  const s = C.S.shop; const o = (await db.getSetting('onlineCfg', {})) || {};
  const items = C.S.products.filter((p) => p.online !== false && p.stock > 0 && p.price > 0).map((p) => ({ id: p.id, name: p.name, price: p.price, unit: p.unit || '', qty: p.stock, category: p.category || '', weight: p.sellBy === 'weight', desc: p.desc || '', featured: p.featured === true, family: p.family || '', variant: [p.variant, p.brand].filter(Boolean).join(' ') }));
  const r = await call('/shop/publish', { name: s.name, phone: s.phone, pay: C.payInfoText() ? 'Pay to ' + C.payInfoText() + ' or cash on delivery' : '', logo: s.logo || '', open: o.open !== false, delivery: o.delivery || '', note: o.note || '', whatsapp: o.whatsapp || '', items });
  await db.setSetting('onlineUrl', r.url); await setSite(r.url);
  // photos: only the ones that changed since the last publish, one small request each
  const sent = (await db.getSetting('onlinePhotos', {})) || {};
  for (const it of items) {
    const ph = await db.get('photos', it.id); if (!ph || !ph.data || sent[it.id] === ph.data.length) continue;
    try { await call('/shop/photo', { id: it.id, data: ph.data }); sent[it.id] = ph.data.length; } catch { /* next publish */ }
  }
  await db.setSetting('onlinePhotos', sent); return r;
}

// Brings in new and changed orders. Returns how many are new since the last check.
export async function pullOrders() {
  const since = await db.getSetting('ordersSince', 0); const cache = await db.getSetting('orders', {});
  const r = await call('/orders/pull', { since }); let fresh = 0;
  for (const o of r.orders) { if (!cache[o.id]) fresh++; cache[o.id] = o; }
  await db.setSetting('orders', cache); await db.setSetting('ordersSince', r.orders.length ? Math.max(...r.orders.map((o) => o.updated)) : since);
  return fresh;
}
let polling = 0;
export function watchOrders(onNew) {
  if (polling) return; polling = 1;
  const tick = async () => {
    try {
      if (!navigator.onLine || !Sync.status().linked || (await db.getSetting('plan', '')) !== 'shop') return;
      const n = await pullOrders(); if (n) onNew(n);
      await setSite(); flushReceipts(); const sa = ((await db.getSetting('shopStats', {})) || {}).at || 0; if (Date.now() - sa > 10 * 60000) pullStats().catch(() => {});
      const fp = C.S.shop.name + C.S.shop.logo.length + C.S.products.filter((p) => p.online !== false).map((p) => p.id + ':' + p.stock + ':' + p.price).join('|');
      if (fp !== await db.getSetting('onlineFp', '') && await db.getSetting('onlineUrl', '')) { await publishShop(); await db.setSetting('onlineFp', fp); } // keeps the page's stock and prices current
    } catch { /* try later */ }
  };
  setInterval(tick, 90000); setTimeout(tick, 8000);
}
export async function refreshPlan() {
  try { const j = await Sync.api('/status', {}); await db.setSetting('plan', j.plan || 'cloud'); await db.setSetting('domainInfo', { domain: j.domain || '', renews: j.domainRenews || 0 }); Sync.setDomain({ domain: j.domain || '' }); await setSite(); return j.plan || 'cloud'; } catch { return await db.getSetting('plan', ''); }
}

const normWa = (v) => { const d = String(v || '').replace(/[^\d]/g, ''); return d.startsWith('0') ? '254' + d.slice(1) : d; };
export async function onlinePanel() {
  const box = h('div', {});
  const redraw = () => box.parentNode.parentNode.refresh();
  if (!Sync.status().linked) { add(box, h('div', { class: 'card' }, h('h4', {}, 'Online shop'), h('p', {}, 'The online shop is part of the e-commerce plan. First turn on cloud sync in Settings ', settingsLink('(click here to open it)', 'cloud-card'), ', then come back and add an e-commerce activation code here.'))); return box; }
  const plan = await refreshPlan();
  if (plan !== 'shop') {
    const code = inp({ placeholder: 'E-commerce code DUKA-XXXX-XXXX' });
    add(box, h('div', { class: 'card' }, h('h4', {}, 'Online shop (paid plan)'),
      h('p', {}, 'Give customers a page where they see what you have in stock, choose items and send you an order. You get the order here, confirm it by SMS and turn it into a sale in one tap. Stock on the page follows your real stock.'),
      h('p', {}, h('button', { class: 'link', type: 'button', onclick: () => openLink(Sync.url().replace(/\/$/, '') + '/') }, 'See what the plan includes and how to subscribe')),
      field('E-commerce activation code', code), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { try { await Sync.renew(code.value); toast('Online shop plan is on'); redraw(); } catch (e) { toast(e.message, 4000); } } }, 'Activate'))));
    return box;
  }
  const cfg = (await db.getSetting('onlineCfg', {})) || {}; const url = await db.getSetting('onlineUrl', ''); const dom = (await db.getSetting('domainInfo', {})) || {};
  const f = { wa: inp({ value: cfg.whatsapp || '', inputmode: 'tel', placeholder: 'WhatsApp number, e.g. 0712 345 678' }), open: inp({ type: 'checkbox', checked: cfg.open !== false }), note: inp({ value: cfg.note || '', placeholder: 'e.g. Order before 4pm for same day delivery' }), delivery: inp({ value: cfg.delivery || '', placeholder: 'e.g. Delivery KSh 150 within town' }) };
  const link = h('div', { class: 'hubbox' }, url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, url) : 'Not published yet');
  add(box, h('div', { class: 'card warnbox' }, h('b', {}, 'Good to know about your web address'), h('p', {}, 'A web address of your own (like yourshop.co.ke) is paid to the domain registrar every year. After the first year it renews at about KSh 2,350 a year, so keep that money aside.' + (dom.domain ? ' Yours: ' + dom.domain + (dom.renews ? ', renews on ' + new Date(dom.renews).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) + '.' : '.') : ''))),
    h('div', { class: 'card' }, h('h4', {}, 'Your online shop'), link,
    h('label', { class: 'chk' }, f.open, h('span', {}, 'Taking orders now')), field('Your WhatsApp number (shows an "Order on WhatsApp" button)', f.wa), field('Note shown on the page', f.note), field('Delivery information', f.delivery),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { await db.setSetting('onlineCfg', { open: f.open.checked, note: f.note.value, delivery: f.delivery.value, whatsapp: normWa(f.wa.value) }); const r = await publishShop(); toast('Published ' + r.count + ' products'); redraw(); } catch (er) { toast(er.message, 4500); e.target.disabled = false; } } }, 'Publish now'),
      url ? h('a', { class: 'btn ghost', href: 'https://wa.me/?text=' + encodeURIComponent('Order from ' + C.S.shop.name + ' online: ' + url), target: '_blank', rel: 'noopener' }, 'Share on WhatsApp') : null,
      h('button', { class: 'btn ghost', onclick: () => chooser() }, 'Choose products')),
    url ? h('div', { class: 'hubbox' }, h('b', {}, 'Product feeds (Google Shopping, Facebook and Instagram)'), h('div', {}, 'Google: ' + url + '/feed.xml'), h('div', {}, 'Facebook / Instagram: ' + url + '/feed.csv'), h('small', {}, 'In Google Merchant Center or Meta Commerce Manager add this link as a scheduled feed. They then pick up your products, prices and stock by themselves. Only products with a photo are included.')) : null,
    h('small', {}, 'Only items with a price and stock above 0 show on the page. Tap Publish after you change stock or prices; it also updates when the till syncs.')));

  function chooser() {
    const rowOf = new Map();
    const list = h('div', {}, C.S.products.slice(0, 400).map((p) => {
      const cb = inp({ type: 'checkbox', checked: p.online !== false }); cb.onchange = async () => { p.online = cb.checked; await db.put('products', p); };
      const star = inp({ type: 'checkbox', checked: p.featured === true }); star.onchange = async () => { p.featured = star.checked; await db.put('products', p); };
      const r = h('div', { class: 'chooserow' }, h('label', { class: 'chk' }, cb, h('span', {}, p.name + ' · ' + money(p.price))), h('label', { class: 'chk star' }, star, h('span', {}, 'Featured'))); rowOf.set(p.id, r); return r;
    }));
    const find = inp({ class: 'search', placeholder: 'Search a product', oninput: () => {
      const w = find.value.trim(); const ok = w ? new Set(C.findProducts(w, 100000).map((x) => x.id)) : null;
      for (const [id, r] of rowOf) r.style.display = !ok || ok.has(id) ? '' : 'none';
    } });
    modal('Products on the online shop', h('div', {}, h('small', {}, 'Tick what customers can see. Tick Featured for the products you want at the top of your shop, like the deals shown first on Jumia.'), find, list));
  }

  let ws = null; try { ws = await call('/site/status'); } catch { /* old server */ }
  if (ws && ws.linked) {
    const ago = ws.lastRun ? Math.max(0, Math.round((Date.now() - ws.lastRun) / 60000)) + ' min ago' : 'not yet';
    add(box, h('div', { class: 'card' }, h('h4', {}, 'Your website is linked'), h('p', {}, 'Everything you add or change in this POS (products, prices, stock, photos) appears on ' + ws.base.replace('https://', '') + ' by itself, and website orders arrive in the Orders list below. Every sale is also sent to the website admin dashboard.'),
      h('div', { class: 'statline' }, h('span', {}, ws.live + ' parts live on the website'), h('span', {}, 'last sync ' + ago), ws.stats && ws.stats.pending ? h('span', {}, ws.stats.pending + ' waiting') : null),
      ws.lastError ? h('p', { class: 'bad' }, 'Last problem: ' + ws.lastError) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { const r = await call('/site/sync'); toast('Website updated: ' + (r.pushed || 0) + ' parts sent, ' + (r.orders || 0) + ' new orders'); } catch (er) { toast(er.message, 4500); } redraw(); } }, 'Sync the website now'))));
  }
  // A shop that has its own website does not need the separate DukaPOS shop page: its numbers below come from the website.
  if (ws && ws.linked) { const own = [...box.querySelectorAll('.card')].find((c) => c.querySelector('h4') && c.querySelector('h4').textContent === 'Your online shop'); if (own) own.remove(); }
  const st = (await db.getSetting('shopStats', {})) || {}; const tot = buzzTotals(st);
  add(box, h('div', { class: 'card' }, h('h4', {}, 'How your shop is doing (last 7 days)'),
    st.at ? h('div', {}, h('div', { class: 'statline' }, h('span', {}, st.visits + ' visit' + (st.visits === 1 ? '' : 's')), h('span', {}, tot.view + ' product views'), h('span', {}, tot.cart + ' added to cart'), h('span', {}, tot.wa + ' WhatsApp taps')),
      (st.products || []).length ? st.products.slice(0, 6).map((p) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, p.name || 'Product')), h('div', { class: 'pnum' }, h('small', {}, p.view + ' views · ' + p.cart + ' in cart · ' + p.wa + ' WhatsApp')))) : h('div', { class: 'empty' }, 'No activity yet. Share your shop link.'))
      : h('div', { class: 'empty' }, 'Numbers appear here after people visit your shop.'),
    h('small', {}, 'The bell tells you when customers tap WhatsApp or add things to their cart.')),
    h('div', { class: 'card' }, h('h4', {}, 'Sell on Jiji, Pigiame and Jumia'), h('p', {}, 'Coming soon: one tap to post your products as ads on these marketplaces, with the same prices and photos. We are working with them on this.'),
      ['Jiji', 'Pigiame', 'Jumia'].map((n) => h('label', { class: 'chk' }, inp({ type: 'checkbox', disabled: true }), h('span', {}, 'Auto-post to ' + n + ' (coming soon)')))));
  await db.setSetting('buzzSeen', buzzTotals(st));
  const orders = h('div', {}); add(box, h('div', { class: 'toolbar' }, h('b', {}, 'Orders'), h('button', { class: 'btn sm ghost', onclick: async () => { try { const n = await pullOrders(); toast(n ? n + ' new order(s)' : 'No new orders'); } catch (e) { toast(e.message, 4000); } redraw(); } }, 'Check now')), orders);
  const cache = await db.getSetting('orders', {}); const list = Object.values(cache).sort((a, b) => b.created - a.created);
  const label = { new: 'New', accepted: 'Confirmed', ready: 'Ready', done: 'Done', cancelled: 'Cancelled' };
  const setStatus = async (o, status, sms) => {
    await call('/orders/update', { id: o.id, status }); o.status = status; o.updated = Date.now(); cache[o.id] = o; await db.setSetting('orders', cache);
    if (sms) { await C.queueSms(o.phone, sms, 'order', { order: o.id }); C.flushOutbox(); }
    redraw();
  };
  orders.append(...(list.length ? list.map((o) => h('div', { class: 'ord ' + o.status },
    h('div', { class: 'ordh' }, h('b', {}, o.id + ' · ' + o.name), h('span', { class: 'tag' }, label[o.status] || o.status), h('b', {}, money(o.total))),
    h('small', {}, showPhone(o.phone) + ' · ' + dateStr(o.created) + ' ' + timeStr(o.created)), h('div', {}, o.items.map((i) => i.name + ' x' + i.qty).join(', ')), h('div', {}, h('small', {}, 'Deliver to: ' + (o.address || '') + (o.note ? ' · ' + o.note : ''))),
    h('div', { class: 'row wrap' },
      o.status === 'new' ? h('button', { class: 'btn sm', onclick: () => setStatus(o, 'accepted', 'Hello ' + o.name.split(' ')[0] + ', your order ' + o.id + ' from ' + C.S.shop.name + ' is confirmed. Total ' + money(o.total) + '. ' + (C.payInfoText() ? 'Pay to ' + C.payInfoText() + ' or cash on delivery. ' : '') + 'Thank you.') }, 'Confirm + SMS') : null,
      o.status === 'accepted' ? h('button', { class: 'btn sm', onclick: () => setStatus(o, 'ready', 'Your order ' + o.id + ' from ' + C.S.shop.name + ' is ready.') }, 'Ready + SMS') : null,
      o.status === 'new' || o.status === 'accepted' || o.status === 'ready' ? h('button', { class: 'btn sm', onclick: async () => { const m = await import('./sell.js'); m.loadOrder(o); await setStatus(o, 'done'); document.querySelector('.nav button[data-k="sell"]').click(); toast('Order loaded. Charge it when the customer pays.', 4000); } }, 'Make the sale') : null,
      o.status !== 'done' && o.status !== 'cancelled' ? h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Cancel order ' + o.id + '?')) setStatus(o, 'cancelled', 'Sorry, your order ' + o.id + ' from ' + C.S.shop.name + ' could not be filled.'); } }, 'Cancel') : null))) : [h('div', { class: 'empty' }, 'No orders yet. Share your shop link with customers.')]));
  return box;
}
