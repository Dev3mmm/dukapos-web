// Deliveries: goods that leave the shop with a rider. Riders get the job by SMS; with several riders ticked the first YES reply takes it.
import * as C from '../core.js';
import { h, money, toast, showPhone, canPickContact, pickPhoneContact, dateStr, timeStr } from '../util.js';
import { modal, field, inp, confirmBox } from '../ui.js';

const WAIT_MIN = 15;
const LABEL = { new: 'No rider yet', offered: 'Waiting for a rider to say YES', assigned: 'Rider on the way', delivered: 'Delivered', cancelled: 'Cancelled' };

function riderForm(r0, done) {
  const r = r0 || {};
  const name = inp({ value: r.name || '', placeholder: 'e.g. Otieno (boda)' }); const phone = inp({ type: 'tel', inputmode: 'tel', value: r.phone ? showPhone(r.phone) : '', placeholder: '07xx xxx xxx' });
  const close = modal(r.id ? 'Edit rider' : 'New rider', h('div', {}, field('Name', name), field('Phone (jobs are texted here)', phone), canPickContact() ? h('button', { type: 'button', class: 'link', onclick: () => pickPhoneContact((n, no) => { phone.value = no; if (!name.value) name.value = n; }) }, 'Choose from phone contacts') : null,
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: async () => { try { await C.saveRider({ id: r.id, name: name.value, phone: phone.value }); close(); toast('Rider saved'); done(); } catch (e) { toast(e.message); } } }, 'Save'))));
}

// Pick one rider to assign, or several to offer the job to all of them.
function pickRiders(title, onPick) {
  const rs = C.riders(); if (!rs.length) return toast('Add a rider first (More, Deliveries)');
  const ticks = rs.map((r) => ({ r, c: inp({ type: 'checkbox' }) }));
  const close = modal(title, h('div', {}, h('small', {}, 'Tick one rider to give the job to them. Tick several to text all of them: the first to reply YES gets it.'),
    ...ticks.map((x) => h('label', { class: 'chk' }, x.c, h('span', {}, x.r.name + ' · ' + showPhone(x.r.phone)))),
    h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => { const ids = ticks.filter((x) => x.c.checked).map((x) => x.r.id); if (!ids.length) return toast('Tick at least one rider'); close(); onPick(ids); } }, 'Send the job'))));
}

export async function deliveriesPanel() {
  await C.loadRiders();
  const box = h('div', {});
  async function draw() {
    const jobs = await C.deliveries(); const rs = C.riders();
    const act = (fn, msg) => async () => { try { await fn(); if (msg) toast(msg); draw(); } catch (e) { toast(e.message, 4000); } };
    box.replaceChildren(
      h('div', { class: 'toolbar' }, h('b', {}, 'Riders'), h('button', { class: 'btn sm', onclick: () => riderForm(null, draw) }, '+ Add rider')),
      ...(rs.length ? rs.map((r) => h('div', { class: 'prow' }, h('div', { class: 'pmain' }, h('b', {}, r.name), h('small', {}, showPhone(r.phone))),
        h('div', {}), h('div', { class: 'pact' }, h('button', { class: 'btn sm ghost', onclick: () => riderForm(r, draw) }, 'Edit'),
          h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Remove ' + r.name + ' from the riders?', 'Remove')) { await C.deleteRider(r.id); draw(); } } }, '✕')))) : [h('div', { class: 'empty' }, 'No riders yet. Add the people who deliver for you, with their phone numbers.')]),
      h('div', { class: 'toolbar' }, h('b', {}, 'Delivery jobs (last 14 days)')),
      ...(jobs.length ? jobs.map((s) => {
        const d = s.delivery; const live = d.status === 'new' || d.status === 'offered' || d.status === 'assigned';
        const late = d.status === 'offered' && Date.now() - (d.offeredAt || 0) > WAIT_MIN * 60000;
        const who = d.status === 'assigned' ? ' · ' + d.riderName + ' ' + showPhone(d.riderPhone) : d.status === 'offered' ? ' · asked ' + d.offered.map((id) => (C.riderById(id) || {}).name).filter(Boolean).join(', ') : '';
        return h('div', { class: 'card' },
          h('div', { class: 'row wrap' }, h('b', {}, '#' + C.jobCodeOf(s) + ' · ' + (d.toName || showPhone(d.toPhone))), h('span', { class: 'tag ' + (d.status === 'delivered' ? 'sent' : d.status === 'cancelled' ? 'failed' : 'queued') }, LABEL[d.status])),
          h('small', {}, [s.items.map((i) => i.name).join(', ').slice(0, 80), d.address, showPhone(d.toPhone), d.fee > 0 ? 'fee ' + money(d.fee) + (d.feePaidBy === 'shop' ? ' (shop pays)' : ' (customer pays)') : ''].filter(Boolean).join(' · ')),
          h('small', {}, dateStr(s.ts) + ' ' + timeStr(s.ts) + who + (late ? ' · nobody said YES in ' + WAIT_MIN + ' minutes' : '')),
          live ? h('div', { class: 'row wrap' },
            h('button', { class: 'btn sm' + (late ? '' : ' ghost'), onclick: () => pickRiders(d.status === 'new' ? 'Send this job to...' : 'Send it to other riders', (ids) => act(() => C.dispatchDelivery(s, ids), 'Job texted')()) }, d.status === 'new' ? 'Send to rider' : late ? 'Ask other riders' : 'Change rider'),
            d.status !== 'new' ? h('button', { class: 'btn sm ghost', onclick: act(() => C.reopenDelivery(s), 'Job is free again') }, 'Take back') : null,
            d.status === 'assigned' ? h('button', { class: 'btn sm', onclick: act(() => C.finishDelivery(s, 'delivered'), 'Marked delivered') }, 'Delivered') : null,
            h('button', { class: 'btn sm ghost danger', onclick: async () => { if (await confirmBox('Cancel this delivery?' + (d.status === 'assigned' ? ' ' + d.riderName + ' is told not to pick it up.' : ''), 'Cancel delivery', 'Keep')) act(() => C.finishDelivery(s, 'cancelled'), 'Cancelled')(); } }, 'Cancel')) : null);
      }) : [h('div', { class: 'empty' }, 'No deliveries yet. When you sell, tick "Deliver this order" on the pay screen.')]));
  }
  addEventListener('delivery-claimed', (ev) => { if (document.body.contains(box)) { toast((ev.detail.rider || 'A rider') + ' took the delivery', 4000); draw(); } });
  await draw(); return box;
}
