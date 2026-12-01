// Camera barcode scanner. Native BarcodeDetector when the phone has it, ZXing (lazy-loaded, cached offline) otherwise.
import { h, beep, toast, money, validGtin } from './util.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
export { validGtin };
let zxLoad;
function loadZxing() {
  if (window.ZXing) return Promise.resolve();
  zxLoad ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'vendor/zxing.min.js'; s.onload = res; s.onerror = () => rej(new Error('Scanner library missing'));
    document.head.append(s);
  });
  return zxLoad;
}

// openScanner({ continuous, onCode(code) -> optional string shown as status }) -> { close }
export function openScanner({ continuous = false, onCode, search, pick, create, lookup, undo, cartApi }) {
  let stream, stopped = false, last = '', lastAt = 0, raf, track, torchOn = false, unknown = '', clear = true, streak = { code: '', n: 0, t: 0 };
  const status = h('div', { class: 'scan-status' }, 'Point at a barcode');
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  let native = !!(window.AndroidBridge && typeof AndroidBridge.scanStart === 'function');
  const holder = h('div', { class: 'scan-native' });
  let syncTimer, lastRect = '';
  const torchBtn = h('button', { class: 'btn ghost', hidden: true, onclick: async () => { torchOn = !torchOn; if (native) { AndroidBridge.scanTorch(torchOn); return; } try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { /* no torch */ } } }, 'Light');
  const typed = h('input', { class: 'scan-type', inputmode: 'numeric', placeholder: 'or type the barcode / last digits', onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { handle(e.target.value.trim()); e.target.value = ''; } } });
  const res = h('div', { class: 'scan-res' });
  const find = search ? h('input', { class: 'scan-type', placeholder: 'Not found? Type the product name and tap it', oninput: (e) => {
    const q = e.target.value.trim(); res.replaceChildren();
    if (q.length < 2) return;
    search(q).slice(0, 6).forEach((p) => res.append(h('button', { class: 'scan-hit', onclick: () => { const m = pick(p, unknown); unknown = ''; status.textContent = m || 'Added ' + p.name; find.value = ''; res.replaceChildren(); beep(); renderCart(); } }, h('b', {}, p.name), h('small', {}, p.barcode ? p.barcode : 'no barcode saved'))));
  } }) : null;
  // Barcode not in the system: name, price, optional stock, then Add item.
  const nName = h('input', { class: 'scan-type', placeholder: 'Product name' });
  const nPrice = h('input', { class: 'scan-type', type: 'number', inputmode: 'decimal', placeholder: 'Selling price (KSh)' });
  const nStock = h('input', { class: 'scan-type', type: 'number', inputmode: 'decimal', placeholder: 'How many in stock? (optional)' });
  const nHead = h('b', {}, 'New barcode');
  const nBtn = h('button', { class: 'btn', onclick: async () => {
    const price = parseFloat(nPrice.value);
    if (!nName.value.trim()) return toast('Type the product name');
    if (!(price > 0)) return toast('Type the selling price');
    nBtn.disabled = true;
    try { const m = await create({ code: unknown, name: nName.value.trim(), price, stock: parseFloat(nStock.value) || 0 }); status.textContent = m || 'Added'; renderCart(); newBox.hidden = true; nName.value = nPrice.value = nStock.value = ''; unknown = ''; beep(); }
    catch (e) { toast(e.message); }
    nBtn.disabled = false;
  } }, 'Add item');
  // A name found for the barcode is only a suggestion: the owner answers Yes (keep it, now the price) or No (type it).
  const nAsk = h('div', { class: 'scan-ask', hidden: true });
  const askName = (f) => {
    nName.value = f.name; nAsk.replaceChildren(h('div', {}, 'Is this ', h('b', {}, f.name), '?', h('small', {}, ' ' + (f.source || ''))),
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { nAsk.hidden = true; nPrice.focus(); } }, 'Yes, this is it'), h('button', { class: 'btn sm ghost', onclick: () => { nName.value = ''; nAsk.hidden = true; nName.focus(); } }, 'No, I will type it')));
    nAsk.hidden = false;
  };
  const newBox = create ? h('div', { class: 'scan-new', hidden: true }, nHead, nAsk, nName, nPrice, nStock, nBtn) : null;
  // What has been scanned so far in this sale, visible while the camera stays open.
  const cartBox = cartApi ? h('div', { class: 'scan-cart' }) : null;
  function renderCart() {
    if (!cartApi) return;
    const lines = cartApi.lines(); const count = lines.reduce((a, l) => a + l.qty, 0); const total = lines.reduce((a, l) => a + l.total, 0);
    cartBox.replaceChildren(
      h('div', { class: 'sc-head' }, h('b', {}, lines.length ? 'In this sale: ' + count + ' item' + (count === 1 ? '' : 's') : 'Nothing scanned yet'), h('b', {}, money(total))),
      ...lines.map((l, i) => h('div', { class: 'sc-row' + (l.hot ? ' new' : '') }, h('span', { class: 'nm' }, l.name),
        h('div', { class: 'sc-q' }, h('button', { onclick: () => { cartApi.adjust(i, -1); renderCart(); } }, '−'), h('span', {}, String(l.qty)), h('button', { onclick: () => { cartApi.adjust(i, 1); renderCart(); } }, '+')),
        h('span', { class: 'amt' }, money(l.total)), h('button', { class: 'rm', 'aria-label': 'Remove ' + l.name, onclick: () => { cartApi.remove(i); renderCart(); } }, '×'))));
    const hot = cartBox.querySelector('.new'); if (hot) hot.scrollIntoView({ block: 'nearest' });
  }
  const box = h('div', { class: 'scan-overlay' },
    h('div', { class: 'scan-card' }, h('div', { class: 'scan-top' }, h('b', {}, 'Scanner'), h('button', { class: 'scan-x', 'aria-label': 'Close scanner', onclick: close }, 'Close ×')), native ? holder : video, native ? null : h('div', { class: 'scan-line' }), status,
      cartBox, newBox, h('div', { class: 'scan-row' }, typed), find ? h('div', { class: 'scan-row col' }, find, res) : null,
      h('div', { class: 'scan-row' }, torchBtn, undo ? h('button', { class: 'btn ghost', onclick: () => { status.textContent = undo(); unknown = ''; if (newBox) newBox.hidden = true; renderCart(); } }, 'Undo last') : null, h('button', { class: 'btn', onclick: close }, continuous ? 'Done' : 'Cancel'))));
  document.body.append(box);
  renderCart();

  function handle(code, camera = false) {
    const now = Date.now();
    const ae = document.activeElement; if (ae && ae.tagName === 'INPUT' && ae !== typed && box.contains(ae)) return; // typing a name or price: ignore the camera
    // camera reads must repeat: 2 identical reads for a valid EAN/UPC number, 4 if the check digit is wrong (own labels still work, one-off misreads do not)
    if (camera) {
      streak = streak.code === code && now - streak.t < 1200 ? { code, n: streak.n + 1, t: now } : { code, n: 1, t: now };
      if (streak.n < (validGtin(code) ? 2 : 4)) return;
      streak = { code: '', n: 0, t: 0 };
    }
    // the same code is counted again only after the camera has looked away from it (use the + button for more of the same)
    if (code === last && (!clear || now - lastAt < 1200)) return;
    last = code; lastAt = now; clear = false; beep();
    const r = onCode(code); const msg = r && r.msg !== undefined ? r.msg : r;
    unknown = r && r.unknown ? code : '';
    if (msg) status.textContent = msg;
    if (newBox) { newBox.hidden = !(r && r.unknown); if (r && r.unknown) { nAsk.hidden = true; nHead.textContent = 'New barcode ' + code + ': add it now'; setTimeout(() => nName.focus(), 50);
      if (lookup) lookup(code).then((f) => { if (f && unknown === code && !nName.value) { askName(f); nHead.textContent = 'New barcode ' + code; } }); } }
    renderCart();
    if (!continuous) close();
  }
  function close() {
    stopped = true; cancelAnimationFrame(raf); clearInterval(syncTimer);
    if (native) { try { AndroidBridge.scanStop(); } catch { /* ignore */ } window.onNativeScan = null; window.onNativeScanError = null; }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    box.remove();
  }

  // The app's own camera (ML Kit): fast, with real autofocus. The page only says where the picture goes.
  function startNative() {
    const rect = () => { const r = holder.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
    window.onNativeScan = (code) => { if (stopped) return; if (code) handle(String(code), true); else clear = true; };
    window.onNativeScanError = () => { if (!stopped) fallbackWeb(); };
    torchBtn.hidden = false;
    setTimeout(() => {
      if (stopped) return;
      const r = rect(); let ok = false;
      try { ok = AndroidBridge.scanStart(r[0], r[1], r[2], r[3]); } catch { ok = false; }
      if (!ok) return fallbackWeb();
      lastRect = r.join(',');
      syncTimer = setInterval(() => { const n = rect(); const key = n.join(','); if (key !== lastRect) { lastRect = key; try { AndroidBridge.scanMove(n[0], n[1], n[2], n[3]); } catch { /* ignore */ } } }, 150);
    }, 60);
  }
  function fallbackWeb() {
    if (!native) return;
    native = false; clearInterval(syncTimer); try { AndroidBridge.scanStop(); } catch { /* ignore */ }
    window.onNativeScan = null; torchBtn.hidden = true;
    holder.replaceWith(video, h('div', { class: 'scan-line' }));
    startWeb();
  }
  if (native) startNative(); else startWeb();
  // A page opened from the shop hub (http://192.168...) is not a secure page, so the browser refuses the live camera.
  // Fallback: the phone's own camera app takes one picture of the barcode, and the page reads the number from it.
  function startPhotoScan() {
    const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    const btn = h('button', { class: 'btn big-btn', type: 'button', onclick: () => file.click() }, 'Take a photo of the barcode');
    status.textContent = 'Over the shop wifi the browser blocks the live camera. Take a photo of the barcode instead, or use the DukaPOS app for live scanning.';
    video.replaceWith(h('div', { class: 'c', style: 'padding:1em' }, btn, file));
    file.addEventListener('change', async () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      status.textContent = 'Reading the photo...';
      const code = await decodeStill(f);
      if (code) handle(code); else status.textContent = 'Could not read a barcode. Come closer, keep it flat and sharp, and try again.';
    });
  }
  async function startWeb() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return startPhotoScan();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      video.srcObject = stream; await video.play();
      track = stream.getVideoTracks()[0];
      try { if (track.getCapabilities().torch) torchBtn.hidden = false; } catch { /* ignore */ }
      try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* fixed focus camera */ }
    } catch (e) {
      status.textContent = 'Camera blocked or missing. Type the barcode below, or use a scanner.';
      return;
    }
    if ('BarcodeDetector' in window) {
      let det;
      try { det = new window.BarcodeDetector({ formats: FORMATS }); } catch { det = new window.BarcodeDetector(); }
      const tick = async () => {
        if (stopped) return;
        try { const r = await det.detect(video); if (r.length) handle(r[0].rawValue, true); else clear = true; } catch { /* frame not ready */ }
        raf = setTimeout(tick, 120);
      };
      tick();
    } else {
      try {
        await loadZxing();
        const Z = window.ZXing; const hints = new Map();
        hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.QR_CODE]);
        hints.set(Z.DecodeHintType.TRY_HARDER, true);
        const reader = new Z.MultiFormatReader(); reader.setHints(hints);
        const cv = document.createElement('canvas'); const cx = cv.getContext('2d', { willReadFrequently: true });
        const tick = () => {
          if (stopped) return;
          if (video.videoWidth) {
            const w = Math.min(video.videoWidth, 640), hgt = Math.round(w * video.videoHeight / video.videoWidth);
            cv.width = w; cv.height = hgt; cx.drawImage(video, 0, 0, w, hgt);
            try {
              const lum = new Z.RGBLuminanceSource(toGray(cx.getImageData(0, 0, w, hgt)), w, hgt);
              const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(lum));
              handle(reader.decode(bmp).getText(), true);
            } catch { clear = true; /* nothing readable this frame */ }
          }
          raf = setTimeout(tick, 160);
        };
        tick();
      } catch (e) { status.textContent = String(e.message || e); toast('Camera scanning not available, type the code'); }
    }
  }
  return { close };
}

// Reads one barcode from a picture file: the browser's detector when it has one, otherwise ZXing at two sizes.
async function decodeStill(file) {
  let bmp; try { bmp = await createImageBitmap(file); } catch { return ''; }
  if ('BarcodeDetector' in window) {
    try { const det = new window.BarcodeDetector({ formats: FORMATS }); const r = await det.detect(bmp); if (r.length) return r[0].rawValue; } catch { /* try ZXing */ }
  }
  try {
    await loadZxing(); const Z = window.ZXing; const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.QR_CODE]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader(); reader.setHints(hints);
    for (const maxW of [1280, 800, 1800]) {
      const w = Math.min(bmp.width, maxW), hgt = Math.round(w * bmp.height / bmp.width); const cv = document.createElement('canvas'); cv.width = w; cv.height = hgt;
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, w, hgt);
      try { const lum = new Z.RGBLuminanceSource(toGray(cx.getImageData(0, 0, w, hgt)), w, hgt); return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(lum))).getText(); } catch { /* next size */ }
    }
  } catch { /* library missing */ }
  return '';
}

function toGray(img) {
  const d = img.data, out = new Uint8ClampedArray(d.length / 4);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) out[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  return out;
}
