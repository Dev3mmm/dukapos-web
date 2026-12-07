// DOM helper, formatting, phone + M-Pesa SMS parsing.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const $ = (s, r = document) => r.querySelector(s);
export function add(el, ...kids) { kids.flat(2).forEach((k) => { if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k))); }); return el; }

function fmt(n) {
  n = Math.round((Number(n) || 0) * 100) / 100;
  return 'KSh ' + n.toLocaleString('en-KE', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
export const money = fmt;
export const ksh = fmt;
export const num = (v) => { const n = parseFloat(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };

export const startOfDay = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
export const addDays = (ts, n) => { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); };
export const dateStr = (ts) => new Date(ts).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
export const timeStr = (ts) => new Date(ts).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });
export const isoDate = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// Kenyan numbers: 07xx / 01xx / 7xx / +2547xx / 2547xx -> 2547xxxxxxxx. Returns '' when not valid.
export function normPhone(p) {
  let s = String(p || '').replace(/[^\d+]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('0') && s.length === 10) s = '254' + s.slice(1);
  else if (/^[71]\d{8}$/.test(s)) s = '254' + s;
  return /^254[71]\d{8}$/.test(s) ? s : '';
}
export const showPhone = (p) => (p && p.startsWith('254') ? '0' + p.slice(3) : p || '');

// "UAB12CD34E Confirmed. Ksh500.00 received from JOHN DOE 0712345678 on 27/11/26 at 2:15 PM."
// Also handles "You have received Ksh500.00 from ..." and Till/Paybill forms.
export function parseMpesa(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const code = (t.match(/\b([A-Z0-9]{10})\b(?= Confirmed)/) || [])[1];
  if (!code) return null;
  if (!/received|Received/.test(t)) return null;
  const amt = (t.match(/Ksh\s?([\d,]+(?:\.\d{1,2})?)/i) || [])[1];
  if (!amt) return null;
  // "from JOHN DOE 0712345678 on ...", "from 254712345678 JOHN DOE on ...", masked numbers like 0712***678, or a bank name
  const seg = (t.match(/received(?: Ksh\s?[\d,]+(?:\.\d{1,2})?)? from (.+?)(?= on \d| at \d|\. New| New M-?PESA|\. Transaction|$)/i) || [])[1] || '';
  const phoneTok = (seg.match(/(?:\+?254|0)[\d*]{8,11}/) || [])[0] || '';
  const nm = seg.replace(phoneTok, '').replace(/[.,]+$/, '').replace(/\s+/g, ' ').trim();
  return {
    code,
    amount: num(amt),
    name: nm,
    phone: /^[+\d]+$/.test(phoneTok) ? normPhone(phoneTok) : '',
    phoneHint: /\*/.test(phoneTok) ? phoneTok : '',
    raw: t,
  };
}

// Money-in texts from banks, SACCOs and other wallets (not only M-Pesa). Only credits are kept; debits, OTPs and loan texts are dropped. The bank text itself is not stored (it carries the balance), only amount, reference, name and where it came from.
const SOURCES = [[/kcb/i, 'KCB'], [/co-?op/i, 'Co-op Bank'], [/equity|eazzy|equitel/i, 'Equity'], [/family ?bank/i, 'Family Bank'], [/absa/i, 'Absa'], [/stanbic/i, 'Stanbic'], [/ncba|nic ?bank/i, 'NCBA'], [/i ?& ?m|im ?bank/i, 'I&M'], [/dtb|diamond/i, 'DTB'], [/airtel/i, 'Airtel Money'], [/t-?kash|telkom/i, 'T-Kash'], [/sacco|stima|mwalimu|police|unaitas|hazina|ukulima|wakulima|kwetu|tower|sheria|kenya ?bankers|harambee/i, 'SACCO'], [/bank/i, 'Bank']];
const hash36 = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return h.toString(36).toUpperCase(); };
// What a money text is: money coming IN, a Fuliza loan, or money sent OUT (same rules the Abicasa agent phones use).
export function textKind(text) {
  if (/\bfuliza\b/i.test(text)) return 'loan';
  if (/\bto your (?:account|a\/c|acc)\b/i.test(text)) return 'in';
  if (/\byou have sent\b/i.test(text)) return 'out';
  if (/\b(?:received|deposit of|credited)\b/i.test(text)) return 'in';
  // a paybill or till that collects money: "KES x to OWNER A/C Ref. No. n Via MPESA Ref CODE by PAYER" is money in
  if (/\bA\/C\s*Ref\.?\s*No\.?[^]*?\bVia\s+M-?PESA\b[^]*?\bby\s+[A-Za-z]/i.test(text)) return 'in';
  if (/\b(?:sent to|paid to|withdraw\w*|airtime|bought|buy goods|pay bill|paybill|transferred to|sent from|debited|debit alert|dr alert)\b/i.test(text)) return 'out';
  if (/\b(?:KES|KSh|Kshs?)\.?\s*[0-9,.]+\s+to\s/i.test(text)) return 'out';
  return 'in';
}
const AMT = /(?:KES|KSh|Kshs?|KShs)\.?\s?([\d,]+(?:\.\d{1,2})?)/i;
export function parseIncoming(text, sender = '') {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 20) return null;
  if (/\b(?:transaction failed|failed|cannot complete|could not complete|insufficient funds|balance enquiry|otp|one.?time|verification|password|pin)\b/i.test(t)) return null;
  const am = t.match(AMT); if (!am) return null; const amount = num(am[1]); if (!(amount >= 10)) return null;
  const kind = textKind(t); const hay = sender + ' ' + t; const src = SOURCES.find(([re]) => re.test(hay));
  const code = (t.match(/^([A-Z0-9]{10})\b/) || t.match(/\b([A-Z0-9]{10})\b(?= Confirmed)/) || [])[1];
  if (kind === 'loan') return { code: code || 'F' + hash36(t), amount, name: 'Fuliza', phone: '', channel: 'mpesa', source: 'M-Pesa', dir: 'loan' };
  if (kind === 'out') {
    if (!code && !src && !/\b(m-?pesa|account|a\/c|acc|sacco|bank|wallet)\b/i.test(hay)) return null;
    const to = (t.match(/\b(?:sent to|paid to|transferred to|buy goods(?: and services)?(?: till)?(?: number)?|bought)\s+(.+?)(?=\s+(?:on|for|at|has been|via)\b|\s+New M-?PESA|\.\s|\.$|$)/i) || [])[1] || '';
    const ph = (to.match(/(?:\+?254|0)[17]\d{8}/) || [])[0] || '';
    return { code: (code || 'O' + hash36(t)).toUpperCase(), amount, name: /airtime/i.test(t) ? 'Airtime' : to.replace(ph, '').replace(/\s+/g, ' ').trim().slice(0, 60), phone: ph ? normPhone(ph) : '', channel: src && src[1] !== 'M-Pesa' ? 'bank' : 'mpesa', source: src ? src[1] : 'M-Pesa', dir: 'out', airtime: /airtime/i.test(t) };
  }
  const m = parseMpesa(text); if (m) return { ...m, channel: 'mpesa', source: 'M-Pesa', dir: 'in' };
  if (!/\b(credited|credit alert|cr alert|deposit(?:ed)?|received|has received|payment of|confirmed|transferred)\b/i.test(t)) return null;
  const known = !!src || /\b(account|a\/c|acc|sacco|bank|wallet)\b/i.test(t);
  const ref = (t.match(/\b(?:ref(?:erence)?(?:\s*(?:no|number))?|txn(?:\s*id)?|trans(?:action)?\b\s*(?:id|ref|no)?|receipt|rrn)\s*[:#.-]?\s*([A-Z0-9]{6,20})\b/i) || [])[1];
  const from = t.match(/\bfrom\s+([A-Za-z][A-Za-z' .-]{2,40}?)(?=\s+(?:on|via|ref|acc|a\/c|for|at|\d)|[.,;]|$)/i);
  const ph = (t.match(/\b(0\d{9}|254\d{9}|\+254\d{9})\b/) || [])[1];
  if (!known && !/[A-Za-z]/.test(sender)) return null; // a private chat from a phone number is never kept
  // looks like money in but the bank is one we have not seen: kept for the owner, never dropped silently
  return { code: (ref || ('B' + hash36(t))).toUpperCase(), amount, name: from ? from[1].trim() : '', phone: ph ? normPhone(ph) : '', channel: 'bank', source: known && src ? src[1] : known ? 'Bank' : 'Text not understood', dir: 'in' };
}

export function toast(msg, ms = 2600) {
  let box = $('#toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: 'toast' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function beep() {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    const c = new C();
    const o = c.createOscillator();
    o.frequency.value = 1000; o.connect(c.destination); o.start();
    setTimeout(() => { o.stop(); c.close(); }, 90);
  } catch { /* silent device */ }
  try { navigator.vibrate && navigator.vibrate(40); } catch { /* ignore */ }
}

export function download(name, text, type = 'application/json') {
  if (window.AndroidBridge && AndroidBridge.saveFile) {
    toast(AndroidBridge.saveFile(name, text, type) ? 'Saved in your Downloads folder: ' + name : 'Could not save the file');
    return;
  }
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

// Prints the #print-area receipt: Android print dialog inside the app, browser print on a PC.
// Print or save as PDF any HTML page (quotations, invoices, barcode labels). The Android app uses the phone's print / PDF service.
export function printDocument(html) {
  if (window.AndroidBridge && AndroidBridge.printHtml) { AndroidBridge.printHtml('<html><head><meta name="viewport" content="width=device-width"></head><body style="margin:12px">' + html + '</body></html>'); return; }
  const w = window.open('', '_blank'); if (!w) return;
  w.document.write('<html><head><title>Print</title></head><body style="margin:12px">' + html + '</body></html>'); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}
export function printReceipt() {
  const el = document.getElementById('print-area');
  if (window.AndroidBridge && AndroidBridge.printHtml && el) {
    AndroidBridge.printHtml('<html><head><meta name="viewport" content="width=device-width"><style>body{font:14px monospace;margin:8px}.rl{display:flex;justify-content:space-between}hr{border:0;border-top:1px dashed #000}h3,.c{text-align:center}</style></head><body>' + el.innerHTML + '</body></html>');
  } else window.print();
}

export function csvParse(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
export const csvCell = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

// The DOM prints the word "null"/"false" when an empty slot is passed to append/replaceChildren; drop empty slots instead.
for (const m of ['append', 'prepend', 'replaceChildren']) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...k) { return orig.apply(this, k.flat(2).filter((x) => x != null && x !== false)); };
}

// EAN/UPC numbers end in a check digit. A misread (upside-down, blurry, half a code) almost never passes it.
export function validGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return true; // not a retail number: nothing to check
  const d = code.split('').map(Number); const check = d.pop(); let sum = 0;
  d.reverse().forEach((v, i) => { sum += v * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

// Opens a web page in the phone's browser (the Android app) or a new tab.
export function openLink(url) {
  try { if (window.AndroidBridge && AndroidBridge.openUrl) { AndroidBridge.openUrl(url); return; } } catch { /* fall through */ }
  window.open(url, '_blank', 'noopener');
}

// Opens the phone's contacts (Android app only) and hands back the chosen name and number. The app asks once for permission and shows its own searchable list; some phones open a file manager for Android's system picker, so that is only the fallback when the permission is refused.
export const canPickContact = () => !!(window.AndroidBridge && AndroidBridge.contactPick);
export function pickPhoneContact(done, { multi = false } = {}) {
  const give = (name, number) => { try { multi ? done([[name || '', number || '']]) : done(name || '', number || ''); } catch (e) { console.warn(e); } };
  window.onContactPicked = give;
  window.onContactsList = async (json) => {
    let list = null; try { list = JSON.parse(json); } catch { /* denied or failed */ }
    if (!Array.isArray(list)) { try { AndroidBridge.contactPick(); } catch { /* not the Android app */ } return; }
    const { modal } = await import('./ui.js');
    const q = h('input', { class: 'search', placeholder: 'Search name or number' }); const box = h('div', { class: 'plist' });
    let close;
    let draw = () => {
      const t = q.value.trim().toLowerCase(), d = t.replace(/\D/g, '');
      const f = list.filter(([n, no]) => !t || n.toLowerCase().includes(t) || (d.length >= 2 && no.replace(/\D/g, '').includes(d))).slice(0, 80);
      box.replaceChildren(...(f.length ? f.map(([n, no]) => h('button', { type: 'button', class: 'prd', onclick: () => { close(); give(n, no); } },
        h('div', { class: 'pd-main' }, h('b', {}, n || no), h('small', {}, no)))) : [h('div', { class: 'empty' }, 'No contact found')]));
    };
    q.addEventListener('input', () => draw());
    const picked = new Map(); const go = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => { close(); try { done([...picked.values()]); } catch (e) { console.warn(e); } } }, 'Add');
    if (multi) { // tick several people, then add them all at once
      const rowOf = ([n, no]) => { const tick = h('span', { style: 'font-size:1.4em;flex:none;width:1.4em;color:var(--g)' }, picked.has(no) ? '☑' : '☐');
        return h('button', { type: 'button', class: 'prd', onclick: () => { picked.has(no) ? picked.delete(no) : picked.set(no, [n, no]); tick.textContent = picked.has(no) ? '☑' : '☐'; go.hidden = !picked.size; go.textContent = 'Add ' + picked.size + ' ' + (picked.size === 1 ? 'person' : 'people'); } },
          tick, h('div', { class: 'pd-main' }, h('b', {}, n || no), h('small', {}, no))); };
      draw = () => { const t = q.value.trim().toLowerCase(), d = t.replace(/\D/g, ''); const f = list.filter(([n, no]) => !t || n.toLowerCase().includes(t) || (d.length >= 2 && no.replace(/\D/g, '').includes(d))).slice(0, 120); box.replaceChildren(...(f.length ? f.map(rowOf) : [h('div', { class: 'empty' }, 'No contact found')])); };
    }
    close = modal('Phone contacts', h('div', {}, q, go, box)); draw(); setTimeout(() => q.focus(), 50);
  };
  try { if (AndroidBridge.contactList) AndroidBridge.contactList(); else AndroidBridge.contactPick(); } catch { /* not the Android app */ }
}
