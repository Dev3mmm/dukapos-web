// Camera barcode scanner. Native BarcodeDetector when the phone has it, ZXing (lazy-loaded, cached offline) otherwise.
import { h, beep, toast } from './util.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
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
export function openScanner({ continuous = false, onCode, search, pick, create, lookup }) {
  let stream, stopped = false, last = '', lastAt = 0, raf, track, torchOn = false, unknown = '', clear = true;
  const status = h('div', { class: 'scan-status' }, 'Point at a barcode');
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const torchBtn = h('button', { class: 'btn ghost', hidden: true, onclick: async () => { torchOn = !torchOn; try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { /* no torch */ } } }, 'Light');
  const typed = h('input', { class: 'scan-type', inputmode: 'numeric', placeholder: 'or type the barcode / last digits', onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { handle(e.target.value.trim()); e.target.value = ''; } } });
  const res = h('div', { class: 'scan-res' });
  const find = search ? h('input', { class: 'scan-type', placeholder: 'Not found? Type the product name and tap it', oninput: (e) => {
    const q = e.target.value.trim(); res.replaceChildren();
    if (q.length < 2) return;
    search(q).slice(0, 6).forEach((p) => res.append(h('button', { class: 'scan-hit', onclick: () => { const m = pick(p, unknown); unknown = ''; status.textContent = m || 'Added ' + p.name; find.value = ''; res.replaceChildren(); beep(); } }, h('b', {}, p.name), h('small', {}, p.barcode ? p.barcode : 'no barcode saved'))));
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
    try { const m = await create({ code: unknown, name: nName.value.trim(), price, stock: parseFloat(nStock.value) || 0 }); status.textContent = m || 'Added'; newBox.hidden = true; nName.value = nPrice.value = nStock.value = ''; unknown = ''; beep(); }
    catch (e) { toast(e.message); }
    nBtn.disabled = false;
  } }, 'Add item');
  const newBox = create ? h('div', { class: 'scan-new', hidden: true }, nHead, nName, nPrice, nStock, nBtn) : null;
  const box = h('div', { class: 'scan-overlay' },
    h('div', { class: 'scan-card' }, video, h('div', { class: 'scan-line' }), status,
      newBox, h('div', { class: 'scan-row' }, typed), find ? h('div', { class: 'scan-row col' }, find, res) : null,
      h('div', { class: 'scan-row' }, torchBtn, h('button', { class: 'btn', onclick: close }, continuous ? 'Done' : 'Cancel'))));
  document.body.append(box);

  function handle(code) {
    const now = Date.now();
    const ae = document.activeElement; if (ae && ae.tagName === 'INPUT' && ae !== typed && box.contains(ae)) return; // typing a name or price: ignore the camera
    // the same code is counted again only after the camera has looked away from it (use the + button for more of the same)
    if (code === last && (!clear || now - lastAt < 1200)) return;
    last = code; lastAt = now; clear = false; beep();
    const r = onCode(code); const msg = r && r.msg !== undefined ? r.msg : r;
    unknown = r && r.unknown ? code : '';
    if (msg) status.textContent = msg;
    if (newBox) { newBox.hidden = !(r && r.unknown); if (r && r.unknown) { nHead.textContent = 'New barcode ' + code + ': add it now'; setTimeout(() => nName.focus(), 50);
      if (lookup) lookup(code).then((f) => { if (f && unknown === code && !nName.value) { nName.value = f.name; nHead.textContent = 'New barcode ' + code + ': name found online, check it'; } }); } }
    if (!continuous) close();
  }
  function close() {
    stopped = true; cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    box.remove();
  }

  (async () => {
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
        try { const r = await det.detect(video); if (r.length) handle(r[0].rawValue); else clear = true; } catch { /* frame not ready */ }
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
              handle(reader.decode(bmp).getText());
            } catch { clear = true; /* nothing readable this frame */ }
          }
          raf = setTimeout(tick, 160);
        };
        tick();
      } catch (e) { status.textContent = String(e.message || e); toast('Camera scanning not available, type the code'); }
    }
  })();
  return { close };
}

function toGray(img) {
  const d = img.data, out = new Uint8ClampedArray(d.length / 4);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) out[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  return out;
}
