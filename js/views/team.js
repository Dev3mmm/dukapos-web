// Sellers, messages between the owner and each seller, and the shop hub (sellers' phones talking over wifi / hotspot with no internet).
import * as C from '../core.js';
import * as db from '../db.js';
import * as Sync from '../sync.js';
import { h, add, money, toast, dateStr, timeStr, startOfDay, showPhone, openLink, normPhone } from '../util.js';
import { modal, field, inp, sel, confirmBox } from '../ui.js';

export function mailBadge() { import('../alerts.js').then((m) => m.refresh()).catch(() => {}); }

// Every sale one seller made in a period, newest first.
export async function sellerSales(sellerKey, from, to) {
  const sales = (await db.range('sales', 'ts', from, to - 1)).filter((s) => !s.voided && (s.cashierId === sellerKey || s.cashier === sellerKey));
  sales.sort((a, b) => b.ts - a.ts);
  const total = sales.reduce((a, s) => a + s.total, 0), credit = sales.reduce((a, s) => a + (s.pay.credit || 0), 0);
  return h('div', {}, h('div', { class: 'statline' }, h('span', {}, sales.length + ' sales'), h('b', {}, money(total))), credit ? h('p', {}, 'Of that, given on credit: ' + money(credit)) : null,
    sales.length ? sales.slice(0, 120).map((s) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, s.no), h('small', {}, dateStr(s.ts) + ' ' + timeStr(s.ts) + ' · ' + s.items.map((i) => i.name).join(', ').slice(0, 90))),
      h('div', { class: 'pnum' }, h('b', {}, money(s.total)), (s.pay.credit || 0) > 0 ? h('small', { class: 'bad' }, 'credit ' + money(s.pay.credit)) : null))) : h('div', { class: 'empty' }, 'No sales in this period'));
}
export async function showSellerSales(name, key, from, to, label = '') {
  modal(name + (label ? ' · ' + label : ''), await sellerSales(key, from, to));
}

export async function teamPanel() {
  const box = h('div', {}); const today = startOfDay(); const now = today + 864e5;
  const rows = [{ id: 'owner', name: 'Owner (you)', owner: true }, ...C.S.staff];
  const cells = [];
  const refresh = () => box.parentNode.parentNode.refresh();
  for (const m of rows) {
    const ss = (await db.range('sales', 'ts', today, now - 1)).filter((s) => !s.voided && (s.cashierId === m.id || (m.owner && s.cashier === 'Owner')));
    const tot = ss.reduce((a, s) => a + s.total, 0);
    cells.push(h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, m.name), h('small', {}, m.owner ? 'Sees everything' : (m.role === 'manager' ? 'Manager' : m.role === 'loader' ? 'Loader' : 'Seller') + (m.phone ? ' · ' + showPhone(m.phone) : '') + ' · PIN ' + m.pin)),
      h('div', { class: 'pnum' }, h('b', {}, money(tot)), h('small', {}, ss.length + ' sales today')),
      h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => showSellerSales(m.name, m.id, today, now, 'today') }, 'Sales'),
        m.owner ? null : h('button', { class: 'btn sm ghost', onclick: () => edit(m) }, 'Edit'),
        m.owner ? null : h('button', { class: 'btn sm ghost', onclick: () => { C.S.mailTo = m.id; box.parentNode.parentNode.querySelector('[data-k="messages"]').click(); } }, 'Message'))));
  }
  function edit(m) {
    const f = { name: inp({ value: m ? m.name : '', placeholder: 'e.g. Wanjiku' }), pin: inp({ value: m ? m.pin : '', inputmode: 'numeric', maxlength: 8, placeholder: '4 to 8 digits' }), phone: inp({ type: 'tel', inputmode: 'tel', value: m && m.phone ? showPhone(m.phone) : '', placeholder: '07xx xxx xxx' }), role: sel([['cashier', 'Seller: sells, scans, receives stock, takes credit payments'], ['loader', 'Loader: adds products, photos and stock only (sees no costs, sales or settings)'], ['manager', 'Manager: also sees money, costs and settings']], m && m.role ? m.role : 'cashier') };
    const close = modal(m ? 'Edit seller' : 'Add a seller', h('div', {}, field('Name', f.name), field('Phone number', f.phone), field('Role', f.role), field('Password / PIN (they sign in with it)', f.pin, 'Every sale they make carries their name. Give each seller their own PIN.'),
      h('div', { class: 'row end' }, m ? h('button', { class: 'btn danger ghost', onclick: async () => { if (await confirmBox('Remove ' + m.name + '? Their past sales stay in the reports.')) { await C.deleteStaff(m.id); close(); refresh(); } } }, 'Remove') : null,
        h('button', { class: 'btn', onclick: async () => { try { await C.saveStaff({ ...(m || {}), name: f.name.value, pin: f.pin.value, phone: f.phone.value, role: f.role.value }); close(); refresh(); } catch (e) { toast(e.message, 3500); } } }, 'Save'))));
  }
  add(box, h('div', { class: 'toolbar' }, h('b', {}, 'Sellers'), h('button', { class: 'btn sm', onclick: () => edit(null) }, '+ Add a seller')), cells,
    h('small', {}, 'Sellers sign in with their own PIN. The owner PIN still sees money and settings. Sellers appear on the other phones once those phones sync.'));
  return box;
}

export async function messagesPanel() {
  const me = C.myId(); const owner = me === 'owner';
  const box = h('div', {}); const list = h('div', { class: 'msgs' });
  const to = owner ? sel([['all', 'Everyone'], ...C.S.staff.map((m) => [m.id, m.name])], C.S.mailTo || 'all') : null; C.S.mailTo = null;
  const text = inp({ placeholder: owner ? 'Message to the seller(s)' : 'Message to the owner', maxlength: 500 });
  const names = new Map(C.S.staff.map((m) => [m.id, m.name])); names.set('owner', 'Owner'); names.set('all', 'Everyone');
  const draw = async () => {
    const ms = await C.inbox();
    list.replaceChildren(...(ms.length ? ms.slice(-60).map((m) => h('div', { class: 'msg' + (m.from === me ? ' mine' : '') },
      h('small', {}, (m.from === me ? 'You' : m.fromName || 'Someone') + ' to ' + (m.to === me ? 'you' : names.get(m.to) || 'a seller') + ' · ' + dateStr(m.ts) + ' ' + timeStr(m.ts)), h('div', {}, m.text))) : [h('div', { class: 'empty' }, 'No messages yet')]));
    list.scrollTop = list.scrollHeight; await C.markSeen(); mailBadge();
  };
  const send = async () => { try { await C.sendMessage(owner ? to.value : 'owner', text.value); text.value = ''; await draw(); Sync.nudge(); } catch (e) { toast(e.message); } };
  text.addEventListener('keydown', (e) => e.key === 'Enter' && send());
  add(box, list, h('div', { class: 'msgbar' }, owner ? to : null, text, h('button', { class: 'btn', onclick: send }, 'Send')),
    h('small', {}, 'Messages travel when the phones sync: over the shop hub (wifi or hotspot) or the cloud. They are not SMS and cost nothing.'));
  await draw(); return box;
}

// ---------- the shop hub ----------
const B = () => window.AndroidBridge;
// Which phone sends the texts for the computer (and for any device without a SIM).
export function smsPhoneCard() {
  const card = h('div', { class: 'card', id: 'smsphone-card' }, h('h4', {}, 'Texts from a computer'));
  const redraw = () => card.replaceWith(smsPhoneCard());
  const sh = C.S.shop; const native = !!(B() && B().sendSms); const mine = sh.smsGateway && sh.smsGateway === sh.device;
  card.append(h('p', {}, 'A computer cannot send SMS by itself. Pick ONE phone to send them: the computer hands its texts (receipts, credit reminders, supplier orders) to that phone over the shop hub or the cloud, and the phone sends them from its SIM.'));
  if (native) {
    card.append(mine ? h('p', { class: 'ok' }, 'This phone sends the texts for the other devices.') : h('p', {}, sh.smsGateway ? 'Texts are now sent by phone ' + sh.smsGateway + '.' : 'No phone is chosen yet.'),
      h('div', { class: 'row' }, mine ? h('button', { class: 'btn ghost danger', onclick: async () => { await C.saveShop({ smsGateway: '' }); redraw(); } }, 'Stop sending for other devices')
        : h('button', { class: 'btn', onclick: async () => { await C.saveShop({ smsGateway: sh.device }); toast('This phone will send the texts'); redraw(); } }, 'Use this phone to send the texts')),
      h('small', {}, 'Keep this phone with airtime or an SMS bundle, SMS permission on, and the app running (turn off battery saving for DukaPOS).'));
  } else {
    card.append(sh.smsGateway ? h('p', { class: 'ok' }, 'Texts from this computer are sent by phone ' + sh.smsGateway + '. They show as sent in the SMS outbox once the phone has sent them.')
      : h('p', { class: 'bad' }, 'No phone is chosen to send texts yet. On the phone: More > Settings > Texts from a computer > "Use this phone to send the texts". It must be joined to the same hub as this computer.'));
  }
  return card;
}

// Owner fills in the seller's name, phone, role and password; the seller gets one WhatsApp message with a link that joins the hub for them.
function invite(info) {
  const f = { name: inp({ placeholder: 'e.g. Wanjiku' }), phone: inp({ type: 'tel', inputmode: 'tel', placeholder: '07xx xxx xxx' }), pin: inp({ inputmode: 'numeric', maxlength: 8, placeholder: '4 to 8 digits' }),
    role: sel([['cashier', 'Seller: sells, scans, receives stock, takes credit payments'], ['loader', 'Loader: adds products, photos and stock only (sees no costs, sales or settings)'], ['manager', 'Manager: also sees money, costs and settings']], 'cashier') };
  const ip = (info.ips && info.ips[0]) || ''; const key = info.key;
  const close = modal('Invite a seller', h('div', {}, field('Name', f.name), field('Phone number (WhatsApp)', f.phone), field('Role', f.role), field('Password / PIN they will sign in with', f.pin, 'Choose it for them, 4 to 8 digits. It goes in the message, so send it only to them.'),
    !ip ? h('p', { class: 'bad' }, 'Turn on this phone\'s hotspot or wifi first, so the link has an address.') : null,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => {
      try {
        if (!ip) throw new Error('Turn on the hotspot or wifi first');
        const ph = normPhone(f.phone.value); if (!ph) throw new Error('Phone number looks wrong');
        await C.saveStaff({ name: f.name.value, pin: f.pin.value, phone: ph, role: f.role.value });
        const addr = ip + ':' + info.port; const link = 'http://' + addr + '/#join=' + key;
        const msg = 'Hello ' + f.name.value.trim().split(' ')[0] + ', you are invited to sell for ' + C.S.shop.name + ' on DukaPOS (' + (f.role.value === 'manager' ? 'Manager' : f.role.value === 'loader' ? 'Loader' : 'Seller') + ').\n\n1. Connect your phone to the shop wifi or hotspot.\n2. Open this link: ' + link + '\n3. Sign in with your PIN: ' + f.pin.value + '\n\nUsing the DukaPOS app? Go to More > Settings > Shop hub > Join, address ' + addr + ' and key ' + key + '.\nKeep this message private.';
        close(); openLink('https://wa.me/' + ph + '?text=' + encodeURIComponent(msg)); toast('Seller added. WhatsApp opened with the invite.', 4500);
      } catch (e) { toast(e.message, 4000); }
    } }, 'Save and send on WhatsApp'))));
}

export function hubCard() {
  const card = h('div', { class: 'card', id: 'hub-card' }, h('h4', {}, 'Shop hub (no internet needed)'));
  const redraw = () => card.replaceWith(hubCard());
  const st = Sync.status(); const native = !!(B() && B().hubStart);
  card.append(h('p', {}, 'Several sellers, one shop: pick ONE phone to be the hub. The other phones join its wifi or hotspot and sync with it, so every seller sees the same stock and sales even with no internet.'));
  let info = null; if (native) { try { info = JSON.parse(B().hubInfo()); } catch { info = null; } }
  if (!native) card.append(h('div', { class: 'hubbox' }, h('b', {}, 'Using this on a computer'), h('div', {}, '1. Make a phone the hub (see the DukaPOS app on it) and turn on its hotspot, or put both on the same wifi.'), h('div', {}, '2. On the computer, open the address shown on the phone, for example http://192.168.43.1:8765, in Chrome or Edge. Nothing to install.'), h('div', {}, '3. Type the hub key below. Then choose the phone that sends the texts (next card).')));
  if (native) {
    if (info && info.running) {
      card.append(h('p', { class: 'ok' }, 'This phone is the hub and is running.'),
        h('div', { class: 'hubbox' }, h('div', {}, 'Address: ', h('b', {}, (info.ips.length ? info.ips : ['(turn on hotspot or wifi)']).map((ip) => ip + ':' + info.port).join('  or  '))), h('div', {}, 'Key: ', h('b', {}, info.key))),
        h('small', {}, 'Turn on this phone\'s mobile hotspot (or use the shop wifi). On each seller phone: More > Settings > Shop hub > Join, then type the address and key.'),
        h('div', { class: 'hubbox' }, h('b', {}, 'On a computer: '), 'open ', h('b', {}, (info.ips[0] ? 'http://' + info.ips[0] + ':' + info.port : 'http://<phone address>:' + info.port)), ' in Chrome or Edge (same wifi or this hotspot), then type the key. Nothing to install.'),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: () => invite(info) }, 'Invite a seller by WhatsApp'), h('button', { class: 'btn ghost danger', onclick: async () => { B().hubStop(); await Sync.leaveHub(); redraw(); } }, 'Stop being the hub')));
    } else {
      card.append(h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => {
        try { const k = JSON.parse(B().hubStart('')); await Sync.joinHub('127.0.0.1:' + k.port, k.key); toast('This phone is now the shop hub'); } catch (e) { toast(e.message, 4000); } redraw(); } }, 'Make this phone the hub')));
    }
  }
  if (!(info && info.running)) {
    if (st.hubLinked) {
      card.append(h('p', { class: st.hubError ? 'bad' : 'ok' }, st.hubError || 'Joined ' + st.hubUrl + (st.hubLast ? ', last synced ' + timeStr(st.hubLast) : '')),
        h('div', { class: 'row wrap' }, h('button', { class: 'btn', onclick: async () => { await Sync.syncNow(true); redraw(); } }, 'Sync now'), h('button', { class: 'btn ghost danger', onclick: async () => { await Sync.leaveHub(); redraw(); } }, 'Leave the hub')));
    } else {
      const a = inp({ placeholder: 'Hub address, e.g. 192.168.43.1:8765' }); Sync.hubOrigin().then((o) => { if (o && !a.value) a.value = o; }); const k = inp({ placeholder: 'Hub key', style: 'text-transform:uppercase' });
      card.append(field('Hub address', a), field('Hub key', k), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async (e) => { e.target.disabled = true; try { await Sync.joinHub(a.value, k.value.toUpperCase()); toast('Joined the shop hub. Loading the shop...'); setTimeout(() => location.reload(), 700); } catch (er) { toast(er.message, 4500); e.target.disabled = false; } } }, 'Join the hub')));
    }
  }
  return card;
}
