import { coffeeVariantChoiceKey } from './catalog.mjs';
import { hostOf, normalize, packageWeight } from './identity.mjs';

// Satıcıların doğrulanan Shopify seçenek sıraları. Bir başlıktaki "Espresso"
// sözcüğü tek başına kavrum kanıtı değildir. Ayrı bir öğütüm alanı ve aynı
// gramajda her iki profil için çekirdek seçeneği bulunmalı.
const layouts = new Map([
  ['bencoffee.co', ['profile', 'weight', 'grind']],
  ['boxxcoffee.com', ['profile', 'grind']],
  ['perkupcoffee.co', ['profile', 'grind', 'weight']],
  ['unlimitedcoffea.com', ['weight', 'profile', 'grind']]
]);

function profileFields(product, host, variant, total) {
  const layout = layouts.get(host);
  if (!layout || product.platform !== 'shopify' || !product.platformProductId
      || product.identityKey !== 'p1:shopify:' + host + ':' + product.platformProductId
      || !variant.platformVariantId || variant.identityKey !== product.identityKey + ':' + variant.platformVariantId
      || hostOf(variant.url) !== host || !(total > 0)) return null;

  const parts = (variant.label || '').split(/\s+\/\s+/);
  // Perkup tek gramajlı ürünlerde ağırlık alanını göndermiyor.
  if (parts.length !== layout.length && !(host === 'perkupcoffee.co' && parts.length === 2)) return null;
  const profile = normalize(parts[layout.indexOf('profile')]);
  const grind = parts[layout.indexOf('grind')]?.trim();
  const weight = parts[layout.indexOf('weight')];
  if (!/^(filtre|espresso)$/.test(profile) || !grind || grind.includes('/')) return null;
  if (weight != null && (!/^\d+\s*(?:kg|gr?|gram)$/.test(normalize(weight))
      || packageWeight(weight).grams !== total)) return null;
  return { profile, grind };
}

// Fiyat ve stok yalnız o gün doğrulandığında seçenekler arasında kıyaslanır.
// Kalıcı ürün/varyant anahtarları veya geçmiş serileri burada değişmez.
function hasConflict(variants, runDate) {
  const prices = new Set();
  const stocks = new Set();
  for (const v of variants) {
    if (runDate && v.lastPriceVerifiedAt === runDate && Number.isFinite(v.lastPrice) && v.lastPrice > 0) prices.add(v.lastPrice);
    if (runDate && v.lastStockVerifiedAt === runDate && typeof v.lastInStock === 'boolean') stocks.add(v.lastInStock);
  }
  return prices.size > 1 || stocks.size > 1;
}

function offerGroups(options, runDate) {
  const { fields, choice } = options[0];
  const profile = fields ? (fields.profile === 'filtre' ? 'Filtre profili' : 'Espresso profili') : '';
  const variants = options.map(o => o.variant);
  if (variants.length > 1 && hasConflict(variants, runDate)) {
    // Doğrulanmış farkta alt seçenekleri kendi satış bağlantılarıyla sun.
    // Aynı etiketli iki ayrı teklif de olabilir (örneğin Oze Kahve).
    const names = options.map(o => fields ? profile + ' · ' + o.fields.grind : (o.variant.label || '').trim());
    const counts = new Map();
    for (const name of names.map(normalize)) counts.set(name, (counts.get(name) || 0) + 1);
    return variants.map((v, i) => {
      const duplicate = !names[i] || counts.get(normalize(names[i])) > 1;
      const suffix = duplicate ? 'Seçenek ' + (v.platformVariantId || v.id) : '';
      return { variants: [v], label: [names[i], suffix].filter(Boolean).join(' · ') };
    });
  }
  if (fields) return [{ variants, label: choice ? profile + ' · ' + fields.grind : profile }];
  return [{ variants }];
}

export function optionGroups(product, roaster, variants, storedSaleGrams, runDate) {
  const host = hostOf(roaster.website);
  const beans = new Map();
  const options = variants.map(variant => {
    const grams = storedSaleGrams(variant);
    const fields = profileFields(product, host, variant, grams);
    const pack = grams > 0 ? [grams, variant.grams, variant.packCount || 1].join('/') : 'unknown';
    if (fields && /^(?:cekirdek|ogutulmemis butun cekirdek)$/.test(normalize(fields.grind))) {
      if (!beans.has(pack)) beans.set(pack, new Set());
      beans.get(pack).add(fields.profile);
    }
    return { variant, fields, pack };
  });

  const groups = new Map();
  for (const { variant, fields, pack } of options) {
    const profile = beans.get(pack)?.size === 2 ? fields : null;
    let choice = coffeeVariantChoiceKey(variant.label);
    // El Paraiso'da Cezve satıcının dokuz öğütümünden biri.
    if (product.identityKey === 'p1:ikas:houndcoffee.com:2b4fc083-cd60-498a-8b60-edcfb2afec92'
        && choice === 'cezve' && /^cezve (?:250gr|1kg)$/.test(normalize(variant.label))) choice = '';
    const key = JSON.stringify([pack, choice, profile?.profile]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ variant, fields: profile, choice, pack });
  }
  // Karşılaştırmaya giremeyen gramajsız seçenekler fiyat farkıyla çoğalmasın.
  return Array.from(groups.values()).flatMap(group => group[0].pack === 'unknown'
    ? [{ variants: group.map(o => o.variant) }] : offerGroups(group, runDate));
}
