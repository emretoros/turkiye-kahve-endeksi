import { hostOf, normalize, packageWeight } from './identity.mjs';
import { GRAMS_MAX } from './price-rules.mjs';
import { bundleWeight } from './bundle-weight.mjs';
import { legacyNetGrams } from './net-weight.mjs';
import { isHistoricalOffer } from './historical-offers.mjs';

// Bu iki mağaza fiyatı adet seçeneğinin tamamı için, gramajı ürün
// başlığında tek paket için veriyor. Diğer mağazalarda çıplak sayı
// renk, boy veya öğütüm kodu da olabilir.
export function countedPackage({ host, platform, name, label, grams, hasSingle, options, legacy = false }) {
  const shazel = host === 'shazel.com.tr' && platform === 'shopify';
  const mamma = host === 'coffeemamma.com.tr' && platform === 'woocommerce';
  if ((!shazel && !mamma) || !(grams > 0)) return null;

  const title = normalize(name);
  const choice = normalize(label);
  if (!/\b(?:kahve\w*|espresso|cappuccino)\b/.test(title) || /\btoplam\b/.test(title)) return null;
  if (packageWeight(title).grams !== grams) return null;

  // Ayrı bir seçim yoksa yalnızca "| 1000 gr | 6 Adet" biçimini kabul et.
  let count;
  if (shazel && !choice) {
    count = title.match(/\|\s*\d+\s*(?:g|gr|gram|kg)\.?\s*\|\s*([1-9]\d?)\s*adet$/)?.[1];
  } else {
    // Bir kutunun neti zaten hesaplandı (11 g × 12). Diğer çoklu
    // paketleri veya toplamı ikinci kez çarpma.
    const sachets = shazel && /\b(?:[1-9]|[1-4]\d)\s*(?:g|gr)\.?\s*[x×*]\s*12\s*adet(?: kutu)?$/.test(title);
    const single = /\b\d+\s*(?:g|gr|gram|kg)\.?(?:\s*-\s*adet| flat bottom)?$/.test(title)
      && !/\d\s*[x×*+]|\b\d+\s*(?:adet|paket|kutu)\b/.test(title);
    if (!single && !sachets) return null;
    if (!legacy && (options?.length !== 1 || normalize(options[0]?.name) !== 'adet')) return null;
    if (shazel) {
      if (!hasSingle || !/^[1-9]\d?$/.test(choice)) return null;
      const values = options?.[0]?.values;
      if (values && (!Array.isArray(values) || !values.includes(choice))) return null;
      count = choice;
    } else {
      count = choice.match(/^adet\s*:\s*([1-9]\d?)$/)?.[1];
      if (!legacy && normalize(options[0].value) !== count) return null;
    }
  }
  if (!count) return null;
  const total = grams * Number(count);
  if (total > GRAMS_MAX) return { grams: null, gramsVerified: true, packCount: Number(count) };
  return { grams: total, gramsVerified: true, unitGrams: grams, packCount: Number(count) };
}

// Eski varyantlarda seçenek adı tutulmuyordu. Yalnızca aynı üründe aynı
// gramajla satılmış tekli seçenek varsa Shazel'in sayı etiketine güven.
export function legacyPackCounts(products, variants) {
  const byId = new Map(products.map(p => [p.id, p]));
  const singles = new Map();
  const counts = new Map();
  for (const v of variants) {
    if (v.isActive && v.label === '1') singles.set(v.productId, v.grams);
  }
  for (const v of variants) {
    if (Object.hasOwn(v, 'packCount') || !v.isActive || !v.grams) continue;
    const product = byId.get(v.productId);
    if (!['shopify', 'woocommerce', 'jsonld'].includes(product?.platform)) continue;
    const host = hostOf(v.url);
    const pack = countedPackage({
      host, platform: product.platform, name: product.name,
      label: v.label, grams: v.grams, hasSingle: singles.get(v.productId) === v.grams, legacy: true
    }) ?? bundleWeight({
      host, platform: product.platform, platformProductId: product.platformProductId,
      productName: product.name, urlPath: product.urlPath,
      variantTitle: v.label, platformVariantId: v.platformVariantId, grams: v.grams
    }, { legacy: true });
    if (pack?.packCount) counts.set(v.id, pack.packCount);
  }
  return counts;
}

export function saleGrams(variant, legacyCounts) {
  const count = Object.hasOwn(variant, 'packCount') ? variant.packCount : legacyCounts.get(variant.id);
  if (!count || !variant.grams) return variant.grams;
  const total = variant.grams * count;
  return total <= GRAMS_MAX ? total : null;
}

// Depo ve yayın aynı eski kayıtları aynı satış ağırlığıyla değerlendirmeli.
// Kargo ve yuvarlama hataları paket adedine dönüştürülemez.
export function storedWeights(products, variants) {
  const counts = legacyPackCounts(products, variants);
  const byId = new Map(products.map(product => [product.id, product]));
  const corrections = new Map();
  const historyOnly = new Map();
  for (const variant of variants) {
    const product = byId.get(variant.productId);
    if (!product) continue;
    if (isHistoricalOffer(product, variant, variants)) {
      historyOnly.set(variant.id, variant);
      // Yeniden doğrulanan 4 × 250 g teklifini 27 Kasım'daki aynı
      // paketin geçmişiyle karşılaştır. Bu, eski satırı yayımlamaz.
      if (product.platform === 'woocommerce') corrections.set(variant.id, packageWeight(variant.label).grams);
      continue;
    }
    const net = legacyNetGrams(product, variant);
    if (net) corrections.set(variant.id, net);
  }
  return {
    corrections, historyOnly,
    storedSaleGrams: variant => corrections.get(variant.id) ?? saleGrams(variant, counts)
  };
}
