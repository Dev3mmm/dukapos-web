// App colour: one main colour (--g) drives the top bar, buttons and highlights. The owner picks it in Settings; it syncs to every till.
export const PRESETS = [['Green', '#0a7a4b'], ['Blue', '#2457a6'], ['Teal', '#0e7c86'], ['Red', '#c2352b'], ['Orange', '#c2610c'], ['Purple', '#6d3fd1'], ['Pink', '#b5195f'], ['Black', '#26302b']];
export const DEFAULT = '#0a7a4b';

const rgb = (hex) => { const h = String(hex).replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const hex = (c) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
export const valid = (c) => /^#[0-9a-fA-F]{6}$/.test(String(c || ''));

// White text has to stay readable on the colour, so a too-light pick is darkened until it is.
export function safeColor(c) {
  let r = rgb(valid(c) ? c : DEFAULT);
  while (lum(r) > 0.28) r = r.map((v) => v * 0.92);
  return hex(r);
}
export function applyTheme(color) {
  const g = safeColor(color); const r = rgb(g); const root = document.documentElement.style;
  root.setProperty('--g', g);
  root.setProperty('--g2', hex(r.map((v) => v + (255 - v) * 0.9)));
  root.setProperty('--gd', hex(r.map((v) => v * 0.85)));
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', g);
}
