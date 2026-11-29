// Profit per product and where money was lost: unpaid credit, write-offs (expired, damaged, stolen), stock-take shortages, discounts, sales below cost, returns.
import * as db from './db.js';
import * as C from './core.js';

export const REASONS = [['expired', 'Expired'], ['damaged', 'Damaged / spoiled'], ['lost', 'Lost or stolen'], ['own', 'Used by the shop or owner'], ['other', 'Other']];
const OVERDUE_DAYS = 30;

// How much of each credit sale is still unpaid. Customer payments (and credit refunds) clear the oldest credit sale first.
export async function unpaidBySale() {
  const sales = (await db.all('sales')).filter((s) => !s.voided && s.customerId && (s.pay.credit || 0) > 0).sort((a, b) => a.ts - b.ts);
  const pays = await db.all('payments'); const paid = new Map();
  for (const p of pays) paid.set(p.customerId, (paid.get(p.customerId) || 0) + p.amount);
  const out = new Map();
  for (const s of sales) {
    const refunded = (s.returns || []).filter((r) => r.mode === 'credit').reduce((a, r) => a + r.amount, 0);
    let owe = Math.max(0, s.pay.credit - refunded); let pool = paid.get(s.customerId) || 0;
    const take = Math.min(owe, pool); owe -= take; paid.set(s.customerId, pool - take);
    out.set(s.id, owe);
  }
  return out;
}

// One row per product for the period, plus the loss causes in total and per cause.
export async function productReport(from, to) {
  const sales = (await db.range('sales', 'ts', from, to - 1)).filter((s) => !s.voided);
  const unpaid = await unpaidBySale(); const now = Date.now();
  const rows = new Map(); const L = { expired: 0, damaged: 0, lost: 0, own: 0, other: 0, shortage: 0, discounts: 0, belowCost: 0, unpaid: 0, overdue: 0, returns: 0 };
  const parts = {}; const note = (cause, name, amt) => { if (amt > 0.005) (parts[cause] ||= {})[name] = (parts[cause][name] || 0) + amt; };
  const row = (key, name) => { if (!rows.has(key)) rows.set(key, { key, name, qty: 0, revenue: 0, cost: 0, discount: 0, unpaid: 0, overdue: 0, belowCost: 0, writeOff: 0, shortage: 0, returns: 0 }); return rows.get(key); };
  for (const s of sales) {
    const f = s.sub ? s.total / s.sub : 1; const left = unpaid.get(s.id) || 0; const overdue = now - s.ts > OVERDUE_DAYS * 864e5;
    s.items.forEach((i, idx) => {
      const prod = i.pid && C.S.byId.get(i.pid); const r = row(i.pid || 'n:' + i.name, prod ? prod.name : i.name); const mult = i.mult || 1;
      const retQty = (s.returns || []).reduce((a, rt) => a + rt.items.filter((x) => x.i === idx).reduce((b, x) => b + x.qty, 0), 0);
      const qty = i.qty - retQty; if (qty <= 0) { r.returns += i.qty * i.price * f; L.returns += i.qty * i.price * f; return; }
      const gross = qty * i.price; const disc = gross * (1 - f); const rev = gross * f; const cost = qty * (i.cost || 0);
      r.qty += qty * mult; r.revenue += rev; r.cost += cost; r.discount += disc; L.discounts += disc; note('discounts', i.name, disc);
      if (retQty) { const rv = retQty * i.price * f; r.returns += rv; L.returns += rv; note('returns', i.name, rv); }
      if (i.cost > 0 && rev < cost) { const bc = cost - rev; r.belowCost += bc; L.belowCost += bc; note('belowCost', i.name, bc); }
      if (left > 0.005 && s.total > 0) { const share = left * ((i.qty * i.price * f) / s.total); r.unpaid += share; if (overdue) { r.overdue += share; L.overdue += share; note('overdue', i.name, share); } L.unpaid += share; note('unpaid', i.name, share); }
    });
  }
  const moves = (await db.range('stockMoves', 'ts', from, to - 1)).filter((m) => (m.type === 'loss' || (m.type === 'adjust' && m.qty < 0)) && m.qty < 0);
  for (const m of moves) {
    const p = C.S.byId.get(m.pid); const name = p ? p.name : 'Deleted product'; const r = row(m.pid, name); const val = -m.qty * (m.cost || 0);
    if (m.type === 'loss') { const k = REASONS.some((x) => x[0] === m.reason) ? m.reason : 'other'; L[k] += val; r.writeOff += val; note(k, name, val); } else { L.shortage += val; r.shortage += val; note('shortage', name, val); }
  }
  const list = [...rows.values()].map((r) => ({ ...r, profit: r.revenue - r.cost, margin: r.revenue > 0 ? ((r.revenue - r.cost) / r.revenue) * 100 : 0, lost: r.writeOff + r.shortage + r.belowCost }));
  const top = (cause) => Object.entries(parts[cause] || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return { rows: list, L, top };
}

// Stock lines that expire soon or already have: the batches kept from "+ Stock".
export function expiring(days = 60) {
  const lim = Date.now() + days * 864e5; const out = [];
  for (const p of C.S.products) for (const b of p.batches || []) if (b.qty > 0 && b.expiry && b.expiry <= lim) out.push({ p, b, expired: b.expiry < Date.now() });
  return out.sort((a, b) => a.b.expiry - b.b.expiry);
}
