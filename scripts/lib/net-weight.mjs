import { hostOf, normalize, packageWeight, pathOf } from './identity.mjs';

// 13.12.2026'da doğrulanan paketler. Eski Shopify kayıtlarında açıklama
// saklanmadığından yalnız bu iki ürünün bilinen seçeneklerini eşleştir.
const petraSets = new Map([
  ['9092128735372', {
    name: "3'lu kenya tadim paketi", handle: '3lu-kenya-tadim-paketi',
    variants: {
      '47119914500236': 'cekirdek kahve', '47119914533004': 'kagit filtre', '47119914565772': 'metal filtre',
      '47119914598540': 'v60', '47119914631308': 'chemex', '47119914664076': 'french press',
      '47119914696844': 'aeropress', '47119914729612': 'moka pot', '47119914762380': 'cold brew'
    }
  }],
  ['10682798768268', {
    name: 'petra ile tanisma paketi', handle: 'petra-ile-tanisma-paketi',
    variants: {
      '62182242418828': 'cekirdek kahve', '62182242451596': 'kagit filtre', '62182242484364': 'metal filtre',
      '62182242517132': 'v60', '62182242549900': 'chemex', '62182242582668': 'french press',
      '62182242615436': 'aeropress', '62182242648204': 'moka pot', '62182242680972': 'cold brew'
    }
  }]
]);
const capsules = new Map([
  ['36000011', 'crema gusto'], ['36000013', 'guatemala'], ['36000012', 'grande gusto']
]);

const conflict = { grams: null, gramsVerified: true, bundleConflict: true };

export function kaaveCapsuleWeight(productId, name, measured) {
  if (!capsules.has(productId)) return measured;
  const title = packageWeight(name);
  return title.grams && title.grams === measured.grams ? measured : conflict;
}

export function petraSetWeight(product, description, measured) {
  const set = petraSets.get(String(product.id));
  if (!set) return null;
  if (product.handle !== set.handle || normalize(product.title) !== set.name) return conflict;
  // Paket miktarı iki üründe de açıklamanın sonunda. Tarifteki dozlar
  // veya kargo bilgisi, doğrulanmış bir set ağırlığının yerini alamaz.
  const net = description.match(/\(\s*3\s*[x×*]\s*(\d+)\s*(?:g|gr|gram)\s*\)\s*\.?$/i);
  if (!net) return measured.grams && !packageWeight(description).gramsVerified ? measured : conflict;
  const context = normalize(description.slice(0, net.index).split(/[.!?]/).at(-1));
  if (Number(net[1]) < 50 || /\b(?:kargo|ambalaj|hediye|demle|doz|tarif|filtre kagidi|aksesuar|fincan|kupa)/.test(context)) return conflict;
  const weight = packageWeight(net[0]);
  if (!weight.grams || packageWeight(description).grams !== weight.grams
    || (measured.gramsVerified && measured.grams !== weight.grams)) return conflict;
  return weight;
}

// Yalnız eski, aynı satış paketine ait yanlış ölçümleri düzelt. Güncel
// ölçüm alındıktan sonra ürün tekrar 60/300 g olsa da bu kural uygulanmaz.
export function legacyNetGrams(product, variant) {
  if (Object.hasOwn(variant, 'weightCorrection') || Object.hasOwn(variant, 'packCount') || !variant.isActive) return null;
  const id = product.platformProductId;
  if (product.platform === 'jsonld' && variant.grams === 60 && capsules.has(id)
    && !variant.platformVariantId && !variant.label && hostOf(variant.url) === 'kaave.com.tr') {
    const title = normalize(product.name);
    if (title === 'kv-kapsul ' + capsules.get(id) + ' 5,5g x 10') return packageWeight(title).grams;
  }
  if (product.platform === 'shopify' && variant.grams === 300 && petraSets.has(id)) {
    const set = petraSets.get(id);
    // Kenya ürününün eski ürün yolu farklı. Seçeneğin güncel bağlantısını kullan.
    if (hostOf(variant.url) === 'petracoffee.com' && pathOf(variant.url) === '/products/' + set.handle
      && normalize(product.name) === set.name && set.variants[variant.platformVariantId] === normalize(variant.label)
      && variant.platformVariantId && new URL(variant.url).searchParams.get('variant') === variant.platformVariantId) return 180;
  }
  return null;
}

// Fiyat gözlemlerini yeniden yazmadan yalnızca düzeltmeden önceki
// doğrulanmış ölçümü mevcut paketle eşleştir.
export function sameNetWeight(variant, sample, date) {
  if (sample.grams === variant.grams) return true;
  const correction = variant.weightCorrection;
  return !!correction && sample.grams === correction.from && variant.grams === correction.to
    && date <= correction.through;
}
