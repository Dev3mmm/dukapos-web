// Builds ESC/POS bytes for 58mm (32 chars) or 80mm (48 chars) Bluetooth thermal printers.
const ASCII = (s) => String(s).replace(/[−–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[^\x20-\x7e]/g, '?');
const pad = (l, r, w) => { l = ASCII(l); r = ASCII(r); const sp = Math.max(1, w - l.length - r.length); return (l + ' '.repeat(sp) + r).slice(0, Math.max(w, l.length + 1 + r.length)); };
const wrap = (s, w) => { const out = []; let line = ''; for (const word of ASCII(s).split(' ')) { if ((line + ' ' + word).trim().length > w) { out.push(line); line = word; } else line = (line + ' ' + word).trim(); } if (line) out.push(line); return out; };

// Turns the logo into a 1-bit ESC/POS raster (GS v 0). dots = printer width in dots (384 for 58mm, 576 for 80mm). Returns null if it cannot.
export function logoRaster(dataUrl, dots) {
  return new Promise((res) => {
    if (!dataUrl) return res(null);
    const im = new Image();
    im.onload = () => {
      try {
        const w = Math.min(Math.floor(dots * 0.6 / 8) * 8, Math.floor(im.width / 8) * 8 || 8); const hgt = Math.max(1, Math.round(im.height * (w / im.width)));
        const c = document.createElement('canvas'); c.width = w; c.height = hgt; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hgt); g.drawImage(im, 0, 0, w, hgt);
        const px = g.getImageData(0, 0, w, hgt).data; const bytes = w / 8; const out = [0x1d, 0x76, 0x30, 0, bytes & 255, bytes >> 8, hgt & 255, hgt >> 8];
        for (let y = 0; y < hgt; y++) for (let bx = 0; bx < bytes; bx++) { let v = 0; for (let k = 0; k < 8; k++) { const i = (y * w + bx * 8 + k) * 4; if ((px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) < 150) v |= 0x80 >> k; } out.push(v); }
        res(new Uint8Array(out));
      } catch { res(null); }
    };
    im.onerror = () => res(null); im.src = dataUrl;
  });
}
export function receiptBytes(rc, width = 32) {
  const b = []; const raw = (...x) => b.push(...x); const text = (s) => { for (const ch of ASCII(s)) b.push(ch.charCodeAt(0)); raw(10); };
  const line = (l, r = '') => text(r ? pad(l, r, width) : l);
  raw(0x1b, 0x40);
  if (rc.logoBytes) { raw(0x1b, 0x61, 1); b.push(...rc.logoBytes); raw(10); }
  raw(0x1b, 0x61, 1); raw(0x1b, 0x45, 1); raw(0x1d, 0x21, 0x11); wrap(rc.shop, width / 2).forEach(text); raw(0x1d, 0x21, 0); raw(0x1b, 0x45, 0);
  if (rc.phone) text('Tel ' + rc.phone); if (rc.pin) text('PIN ' + rc.pin);
  text('Receipt ' + rc.no); text(rc.when);
  raw(0x1b, 0x61, 0); text('-'.repeat(width));
  for (const i of rc.items) { wrap(i.name, width).forEach((w, k, a) => (k === a.length - 1 ? line(w, i.qty + ' x ' + i.price + ' = ' + i.total) : text(w))); if (i.extra) wrap(i.extra, width).forEach(text); }
  text('-'.repeat(width));
  if (rc.discount) line('Discount', '-' + rc.discount);
  raw(0x1b, 0x45, 1); line('TOTAL', rc.total); raw(0x1b, 0x45, 0);
  rc.pays.forEach(([k, v]) => line('Paid by ' + k, v));
  (rc.vat || []).forEach(([k, v]) => line(k, v));
  if (rc.balance) line('Your balance', rc.balance);
  text('-'.repeat(width)); raw(0x1b, 0x61, 1); wrap(rc.footer, width).forEach(text);
  if (rc.link) { text('Your receipt online:'); wrap(rc.link, width).forEach(text); }
  if (rc.visit) wrap(rc.visit, width).forEach(text);
  raw(10, 10, 10, 0x1d, 0x56, 0x42, 0x00);
  return new Uint8Array(b);
}
export const toBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
