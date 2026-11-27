// Optional help: asks Open Food Facts (free, community database) what a barcode number is. A barcode only holds a number,
// so this can only suggest a name for goods that someone has already listed there. It sends nothing but the barcode number.
export async function lookupBarcode(code) {
  if (!navigator.onLine || !/^\d{8,14}$/.test(String(code))) return null;
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 4500);
  try {
    const r = await fetch('https://world.openfoodfacts.org/api/v2/product/' + code + '.json?fields=product_name,brands,quantity,categories', { signal: ac.signal });
    const j = await r.json();
    if (j.status !== 1 || !j.product || !j.product.product_name) return null;
    const p = j.product; const brand = (p.brands || '').split(',')[0].trim(); let name = p.product_name.trim();
    if (brand && !name.toLowerCase().includes(brand.toLowerCase())) name = brand + ' ' + name;
    if (p.quantity && !name.toLowerCase().includes(String(p.quantity).toLowerCase())) name += ' ' + p.quantity;
    return { name, category: (p.categories || '').split(',')[0].replace(/^[a-z]{2}:/, '').trim() };
  } catch { return null; } finally { clearTimeout(timer); }
}
