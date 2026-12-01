// Picture cropper: drag the picture to move it, slide to zoom, pick the shape. Resolves a small JPEG data URL, or null if cancelled.
// Used for the shop logo and for product photos. src = a File or an image data URL.
import { h } from './util.js';
import { modal } from './ui.js';

export const LOGO_SHAPES = [['Square', 1], ['Wide', 2], ['Whole picture', 0]];
export const PHOTO_SHAPES = [['Square', 1], ['Wide 4:3', 4 / 3], ['Whole picture', 0]];

export function cropLogo(src, { title = 'Crop your logo', shapes = LOGO_SHAPES, maxW = 360, doneLabel = 'Use this logo', skipLabel = 'Cancel' } = {}) {
  return new Promise((resolve) => {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src); const im = new Image();
    im.onerror = () => { resolve(null); };
    im.onload = () => {
      let idx = shapes === LOGO_SHAPES && im.width / im.height > 1.6 ? 1 : 0; let zoom = 1; let ox = 0, oy = 0; let done = false;
      const FW = 280; const cv = h('canvas', { style: 'touch-action:none;border:1px solid #ccc;border-radius:.5rem;max-width:100%;background:#fff' });
      const frame = () => { const a = shapes[idx][1]; const r = a || im.width / im.height; const w = r >= 1 ? FW : Math.round(FW * r); const hh = Math.round(w / r); return { w, h: Math.min(hh, 360) }; };
      const base = (f) => Math.max(f.w / im.width, f.h / im.height);
      const clamp = (f) => { const s = base(f) * zoom; const mx = Math.max(0, (im.width * s - f.w) / 2), my = Math.max(0, (im.height * s - f.h) / 2); ox = Math.max(-mx, Math.min(mx, ox)); oy = Math.max(-my, Math.min(my, oy)); return s; };
      const draw = () => {
        const f = frame(); cv.width = f.w; cv.height = f.h; const s = clamp(f); const g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, f.w, f.h); g.drawImage(im, (f.w - im.width * s) / 2 + ox, (f.h - im.height * s) / 2 + oy, im.width * s, im.height * s);
      };
      let drag = null;
      cv.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY, ox, oy]; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => { if (!drag) return; const k = cv.width / cv.getBoundingClientRect().width; ox = drag[2] + (e.clientX - drag[0]) * k; oy = drag[3] + (e.clientY - drag[1]) * k; draw(); });
      cv.addEventListener('pointerup', () => { drag = null; });
      const slider = h('input', { type: 'range', min: 1, max: 4, step: 0.05, value: 1, style: 'width:100%', oninput: () => { zoom = Number(slider.value); draw(); } });
      const tabs = h('div', { class: 'row wrap' }, shapes.map(([label], i) => h('button', { class: 'btn sm ' + (i === idx ? '' : 'ghost'), type: 'button', onclick: () => { idx = i; ox = oy = 0; zoom = 1; slider.value = 1; [...tabs.children].forEach((b, j) => b.classList.toggle('ghost', j !== i)); draw(); } }, label)));
      const finish = (v) => { if (done) return; done = true; if (typeof src !== 'string') URL.revokeObjectURL(url); resolve(v); };
      const close = modal(title, h('div', { class: 'c' }, tabs, h('p', {}, cv), h('small', {}, 'Drag the picture to move it. Slide to zoom.'), slider,
        h('div', { class: 'row end' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => { finish(null); close(); } }, skipLabel),
          h('button', { class: 'btn', type: 'button', onclick: () => {
            const f = frame(); const k = Math.min(maxW / f.w, 3); const out = document.createElement('canvas'); out.width = Math.round(f.w * k); out.height = Math.round(f.h * k);
            const s = clamp(f) * k; const g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
            g.drawImage(im, (out.width - im.width * s) / 2 + ox * k, (out.height - im.height * s) / 2 + oy * k, im.width * s, im.height * s);
            finish(out.toDataURL('image/jpeg', 0.7)); close();
          } }, doneLabel))), { onClose: () => finish(null) });
      draw();
    };
    im.src = url;
  });
}

// Product photo: crop step after the camera or file. Skip keeps the picture as it is.
export const cropPhoto = (src) => cropLogo(src, { title: 'Crop the product photo', shapes: PHOTO_SHAPES, maxW: 400, doneLabel: 'Use this photo', skipLabel: 'Skip, keep as is' });
