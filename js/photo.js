import { h } from './util.js';
import { modal } from './ui.js';
// Shrinks a camera photo to about 400 px and 60% JPEG (roughly 15-30 KB) so it is light for cheap phones, mobile data and the shop page.
export function photoFromFile(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 400 / Math.max(im.width, im.height)); const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.6));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a picture')); };
    im.src = url;
  });
}

// A shop logo: max 360 px wide on a white background, JPEG, about 10-25 KB. Printed in black and white on receipts.
export function logoFromFile(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 360 / im.width, 200 / im.height); const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.75));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That file is not a picture')); };
    im.src = url;
  });
}

// Opens the camera in a box, shows what it sees, and returns a small JPEG data URL when "Take photo" is pressed (null if cancelled or no camera).
export function cameraPhoto() {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    // Opened over the shop wifi (plain http): the browser blocks the live camera, but a file box with "capture" opens the phone's own camera app.
    return new Promise((resolve) => {
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.setAttribute('capture', 'environment');
      f.addEventListener('change', async () => { try { resolve(f.files[0] ? await photoFromFile(f.files[0]) : null); } catch { resolve(null); } });
      f.addEventListener('cancel', () => resolve(null));
      f.click();
    });
  }
  return new Promise((resolve) => {
    let stream = null; let done = false;
    const video = h('video', { playsinline: true, muted: true, autoplay: true, style: 'width:100%;max-height:60vh;background:#000;border-radius:.5rem' });
    const stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
    const finish = (v) => { if (done) return; done = true; stop(); resolve(v); };
    const msg = h('small', {}, 'Starting the camera...');
    const close = modal('Take a photo', h('div', { class: 'c' }, video, msg, h('div', { class: 'row end' },
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { finish(null); close(); } }, 'Cancel'),
      h('button', { class: 'btn', type: 'button', onclick: () => {
        if (!video.videoWidth) return;
        const k = Math.min(1, 400 / Math.max(video.videoWidth, video.videoHeight)); const c = document.createElement('canvas');
        c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k); c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/jpeg', 0.6)); close();
      } }, 'Take photo'))), { onClose: () => finish(null) });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'No camera here. Use Choose file instead.'; return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then((s) => {
      if (done) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s; video.srcObject = s; video.play().catch(() => {}); msg.textContent = 'Point at the product, then tap Take photo.';
    }).catch(() => { msg.textContent = 'Could not open the camera. Allow camera access, or use Choose file instead.'; });
  });
}
