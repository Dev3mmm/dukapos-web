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
