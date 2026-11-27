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

// Type part of a name (e.g. "blue band") and get barcode + name suggestions. Fails quietly when offline or when the service is down.
export async function searchByName(q) {
  q = String(q || '').trim();
  if (!navigator.onLine || q.length < 3) return [];
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const r = await fetch('https://world.openfoodfacts.org/cgi/search.pl?search_terms=' + encodeURIComponent(q) + '&search_simple=1&action=process&json=1&page_size=6&fields=code,product_name,brands,quantity,categories', { signal: ac.signal });
    const j = await r.json();
    return (j.products || []).filter((p) => p.code && p.product_name).map((p) => {
      const brand = (p.brands || '').split(',')[0].trim(); let name = p.product_name.trim();
      if (brand && !name.toLowerCase().includes(brand.toLowerCase())) name = brand + ' ' + name;
      if (p.quantity && !name.toLowerCase().includes(String(p.quantity).toLowerCase())) name += ' ' + p.quantity;
      return { code: p.code, name, category: (p.categories || '').split(',')[0].replace(/^[a-z]{2}:/, '').trim() };
    });
  } catch { return []; } finally { clearTimeout(timer); }
}
