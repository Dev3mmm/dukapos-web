// Builds ESC/POS bytes for 58mm (32 chars) or 80mm (48 chars) Bluetooth thermal printers.
const ASCII = (s) => String(s).replace(/[−–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e]/g, '?');
const pad = (l, r, w) => { l = ASCII(l); r = ASCII(r); const sp = Math.max(1, w - l.length - r.length); return (l + ' '.repeat(sp) + r).slice(0, Math.max(w, l.length + 1 + r.length)); };
const wrap = (s, w) => { const out = []; let line = ''; for (const word of ASCII(s).split(' ')) { if ((line + ' ' + word).trim().length > w) { out.push(line); line = word; } else line = (line + ' ' + word).trim(); } if (line) out.push(line); return out; };

export function receiptBytes(rc, width = 32) {
  const b = []; const raw = (...x) => b.push(...x); const text = (s) => { for (const ch of ASCII(s)) b.push(ch.charCodeAt(0)); raw(10); };
  const line = (l, r = '') => text(r ? pad(l, r, width) : l);
  raw(0x1b, 0x40);
  raw(0x1b, 0x61, 1); raw(0x1b, 0x45, 1); raw(0x1d, 0x21, 0x11); wrap(rc.shop, width / 2).forEach(text); raw(0x1d, 0x21, 0); raw(0x1b, 0x45, 0);
  if (rc.phone) text('Tel ' + rc.phone); if (rc.pin) text('PIN ' + rc.pin);
  text('Receipt ' + rc.no); text(rc.when);
  raw(0x1b, 0x61, 0); text('-'.repeat(width));
  for (const i of rc.items) { wrap(i.name, width).forEach((w, k, a) => (k === a.length - 1 ? line(w, i.qty + ' x ' + i.price + ' = ' + i.total) : text(w))); }
  text('-'.repeat(width));
  if (rc.discount) line('Discount', '-' + rc.discount);
  raw(0x1b, 0x45, 1); line('TOTAL', rc.total); raw(0x1b, 0x45, 0);
  rc.pays.forEach(([k, v]) => line('Paid by ' + k, v));
  (rc.vat || []).forEach(([k, v]) => line(k, v));
  if (rc.balance) line('Your balance', rc.balance);
  text('-'.repeat(width)); raw(0x1b, 0x61, 1); wrap(rc.footer, width).forEach(text);
  raw(10, 10, 10, 0x1d, 0x56, 0x42, 0x00);
  return new Uint8Array(b);
}
export const toBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
