import { hostOf, normalize, packageWeight, pathOf } from './identity.mjs';

// Kenya kampanyasında iki seçenek yalnızca ek fındık ezmesidir.
// Ana paketlerin veya fındık tadım notu olan kahvelerin fiyatını etkileme.
const coffeeNutzAddons = new Map([
  ['p1:shopify:coffeenutz.net:8111843901744:44390238912816', '%20 sekerli'],
  ['p1:shopify:coffeenutz.net:8111843901744:44390258606384', 'sekersiz']
]);

function addonLabel(label, kind) {
  const choice = normalize(label).replace(/^\d{2}\.\d{2}\.\d{2,4} gonderimi\s*\/\s*/, '');
  return choice.replace(/^\+\s*300\s*g\s+/, '+300g ') === '+300g min-nut findik ezmesi ' + kind;
}

export function isStoredCoffeeNutzAddon(variant) {
  const kind = coffeeNutzAddons.get(variant.identityKey);
  return !!kind && variant.grams === 300 && !variant.packCount && addonLabel(variant.label, kind);
}

// Kimlik yeniden kullanılmış veya yanıt kendi içinde çelişkili olabilir.
// Eski ölçümün üzerine yazmadan önce tüm seçenekleri birlikte denetle.
export function coffeeNutzAddonStatus(key, old, offers) {
  const kind = coffeeNutzAddons.get(key);
  if (!kind) return null;
  if (old && !isStoredCoffeeNutzAddon(old)) return 'conflict';
  const confirmed = offers.every(({ record: r }) =>
    hostOf(r.url) === 'coffeenutz.net' && new URL(r.url).searchParams.get('variant') === r.platformVariantId
    && r.gramsVerified && r.grams === 300 && (r.unitGrams ?? r.grams) === 300 && !r.packCount
    && addonLabel(r.variantTitle, kind));
  return confirmed ? 'confirmed' : 'conflict';
}

// 13 Aralık 2026 incelemesindeki eski ölçümler. Satıcı kimliği tek başına
// bir engel değildir. Yeniden doğrulanan bir teklif bu ölçümle eşleşmez.
const recolte = new Map([
  ['/product-page/tad%c4%b1m-paketi-3-x-150g', 450],
  ['/product-page/tad%c4%b1m-paketi', 750]
]);

function duplicateTastingSet(product, old, variants) {
  if (old.lastSeen !== '2026-11-29' || old.label || old.optionSignature || old.platformVariantId) return false;
  const path = pathOf(old.url);
  const grams = recolte.get(path);
  if (!grams || old.grams !== 3 * grams || hostOf(old.url) !== 'recoltecoffee.com') return false;
  const key = 'p2:recoltecoffee.com' + path;
  if (product.identityKey !== key || old.identityKey !== key + '#' + old.grams + '/') return false;

  // Ürün adı sonraki taramalarda değişebilir. Aynı yoldaki daha yeni
  // doğrulanmış tekil teklifin kimliğine ve gramajına bak.
  // Eski URL'deki "ı" ile yeni URL'deki "%C4%B1" aynı yola karşılık gelir.
  return variants.some(v => v.productId === old.productId && v.identityKey === key + '#' + grams + '/' && v.grams === grams
    && !v.label && !v.optionSignature && !v.platformVariantId && !v.packCount
    && v.lastSeen > old.lastSeen && v.lastPrice > 0
    && hostOf(v.url) === 'recoltecoffee.com' && pathOf(v.url) === path);
}

const tropicKey = 'p1:woocommerce:coffeetropic.com:16631';
const grinds = new Map([
  ['33925', ['ground-for-filter', 'ogutulmus-filtre kahve']],
  ['48631', ['ogutulmus-moka-pot', 'ogutulmus-moka pot']],
  ['33969', ['beans', 'cekirdek']],
  ['118968', ['ogutulmus-v60', 'ogutulmus-v60']]
]);

function tropicPackage(id, url, label) {
  const grind = grinds.get(id);
  if (!grind || hostOf(url) !== 'coffeetropic.com'
    || pathOf(url) !== '/urun/terra-single-origin-burundi-rwegura-kayanza') return null;
  const params = new URL(url).searchParams;
  const match = normalize(label).match(/^gramaj: ((?:\d+ x )?\d+ (?:gr|kg)), ogutme: (.+)$/);
  if (!match || match[2] !== grind[1] || params.get('attribute_pa_grinding') !== grind[0]
    || params.get('attribute_pa_package') !== match[1].replaceAll(' ', '')) return null;
  return match[1];
}

export function isHistoricalOffer(product, variant, variants) {
  // Önceden kabul edilmiş veri, ancak toplamada teyit geldikten sonra ayrılır.
  if (variant.excludedAsAddon && coffeeNutzAddons.has(variant.identityKey)) return true;
  if (variant.packCount || variant.weightCorrection || variant.lastPriceVerifiedAt > variant.lastSeen) return false;
  if (product.platform === 'jsonld') return duplicateTastingSet(product, variant, variants);
  return product.platform === 'woocommerce' && product.platformProductId === '16631' && product.identityKey === tropicKey
    && variant.lastSeen === '2026-11-27' && variant.grams === 250
    && variant.identityKey === tropicKey + ':' + variant.platformVariantId
    && tropicPackage(variant.platformVariantId, variant.url, variant.label) === '4 x 250 gr';
}

// Récolte'nin doğru teklifi zaten farklı bir anahtarla izleniyor.
// Coffee Tropic'te ise aynı anahtarın neti doğrulanınca seri devam eder.
export function historicalOfferConflict(old, record, historyOnly) {
  const restored = old.weightCorrection?.through === '2026-11-27'
    && old.identityKey === tropicKey + ':' + old.platformVariantId && grinds.has(old.platformVariantId);
  if (!historyOnly && !restored) return false;
  if (record.platform !== 'woocommerce' || record.platformProductId !== '16631'
    || !record.gramsVerified || record.packCount || (record.unitGrams ?? record.grams) !== record.grams) return true;
  const pack = tropicPackage(record.platformVariantId, record.url, record.variantTitle);
  const priced = Number.isFinite(record.price) && record.price > 0;
  if (pack === '4 x 250 gr') return record.grams !== 1000 || (historyOnly && !priced);
  // Düzeltmeden sonraki gerçek boy değişiminde normal yeni seri kuralı geçerli.
  // Aynı net ağırlıktaki tekli 1 kg ile dört paketin geçmişini birleştirme.
  return !restored || !priced || !(record.grams > 0) || record.grams === 1000 || packageWeight(pack).grams !== record.grams;
}
