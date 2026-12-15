import { normalize, packageWeight } from './identity.mjs';

const site = 'https://octagonroastery.com';
const parse = value => { try { return JSON.parse(value); } catch { return null; } };
const slug = value => typeof value === 'string' && /^[a-z0-9-]+$/.test(value);
const validId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);

function packages(row, p) {
  if (p?.id !== row.id || p.urun_url !== row.urun_url || p.urun_adi !== row.urun_adi
      || !p.urun_adi?.trim() || p.fiyat3doviz !== 'TRY' || p.sepetminadet !== 1) return [];
  const options = p.urun_secenekleri_data;
  const amounts = parse(p.urun_secenek_fiyatlari);
  if (!Array.isArray(options) || !amounts || typeof amounts !== 'object') return [];
  const sizes = options.filter(o => normalize(o?.tanim) === 'gram');
  if (sizes.length !== 1 || !validId(sizes[0].id) || !Array.isArray(sizes[0].secenekler)) return [];
  const axis = sizes[0];
  const keys = axis.secenekler.map(choice => axis.id + '_' + choice.baslik);
  // A separate price axis (for example grind) needs its own verified combination.
  if (new Set(keys).size !== keys.length || Object.keys(amounts).some(k => !keys.includes(k))) return [];
  const records = [];
  for (const [i, key] of keys.entries()) {
    const offer = amounts[key], label = axis.secenekler[i].baslik;
    const weight = packageWeight(label);
    if (!weight.grams || !['T', 'Y'].includes(offer?.goster) || offer.doviz !== 'TRY'
        || !/^\d+(?:\.\d+)?$/.test(offer.kdvdahil) || !(Number(offer.kdvdahil) > 0)) continue;
    const price = Number(offer.kdvdahil);
    if (!Number.isFinite(price) || !Number.isFinite(offer.fiyat) || offer.fiyat <= 0
        || !Number.isFinite(offer.kdv) || offer.kdv < 0
        || Math.round(offer.fiyat * (100 + offer.kdv)) !== Math.round(price * 100)) continue;
    // T corresponds to the store's “Tükendi” label. Y enables ordering even
    // when inventory is zero. It must never become positive stock evidence.
    records.push({
      platform: 'octagon', host: 'octagonroastery.com', platformProductId: p.id,
      platformVariantId: key, productName: p.urun_adi.trim(), variantTitle: label,
      urlPath: '/' + p.urun_url, url: site + '/' + p.urun_url, optionSignature: '',
      ...weight, price, currency: 'TRY', inStock: offer.goster === 'T' ? false : null,
      listPrice: null, productType: null, descriptionText: ''
    });
  }
  return records;
}

// These public GETs are used by /products and each individual product page.
export async function collectOctagon(origin, { loadHtml, diagnostics }) {
  if (origin !== site) return [];
  const records = [], seen = new Set();
  let company;
  for (let page = 1; page <= 10; page++) {
    const url = site + '/api/stocks.php?per_page=40&page=' + page;
    diagnostics.attemptedPages++;
    const list = parse(await loadHtml(url));
    if (!list?.company_id || !Array.isArray(list.data) || Number(list.page) !== page
        || !Number.isSafeInteger(Number(list.total_pages)) || (company && list.company_id !== company)) {
      throw new Error('Octagon ürün listesi doğrulanamadı');
    }
    company = list.company_id;
    for (const row of list.data) {
      if (!validId(row?.id) || !slug(row.urun_url) || seen.has(row.id)) continue;
      seen.add(row.id);
      const detail = site + '/api/stocks.php?slug=' + row.urun_url;
      diagnostics.attemptedPages++;
      try {
        const item = parse(await loadHtml(detail));
        if (item?.company_id !== company || !Array.isArray(item.data) || item.data.length !== 1
            || item.data[0]?.id !== row.id || item.data[0]?.urun_url !== row.urun_url) {
          throw new Error('Octagon ürün kimliği doğrulanamadı');
        }
        const offers = packages(row, item.data[0]);
        if (!offers.length) throw new Error('Octagon paket fiyatları doğrulanamadı');
        records.push(...offers);
      } catch (error) {
        if (error.terminal || [401, 403, 429].includes(error.status)) throw error;
        diagnostics.failedPages++;
        if (diagnostics.errors.length < 5) diagnostics.errors.push({url:detail, error:error.message});
      }
    }
    if (page >= Number(list.total_pages)) break;
    if (page === 10) diagnostics.truncated = true;
  }
  return records;
}
