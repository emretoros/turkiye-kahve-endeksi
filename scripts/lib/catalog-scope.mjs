import { hostOf, normalize, pathOf, productKey, variantKey } from './identity.mjs';
import { scopeReview } from './catalog-scope-rules.mjs';

const review = new Map();
for (const [decision, key, name, options, category, path] of scopeReview) {
  const choices = new Map();
  for (const [suffix, grams, label, count] of options) {
    choices.set(key + suffix, { grams, label: normalize(label), count });
  }
  review.set(key, { decision, name: normalize(name), choices, category, path });
}

// Ürün yolu tek başına kimlik değildir. Adresin sorgu bölümünde ayrıca bir
// seçenek varsa saklanan satıcı kimliğiyle çelişmesine izin verme.
function matchesSeller(product, variant, roaster) {
  const host = hostOf(roaster.website);
  if (!host || !/^https?:\/\//i.test(variant.url) || hostOf(variant.url) !== host) return false;
  const { platform, platformProductId } = product;
  const { platformVariantId, url, grams, optionSignature } = variant;
  const record = { host, platform, platformProductId, platformVariantId, url, grams, optionSignature };
  if (productKey(record).key !== product.identityKey || variantKey(record).key !== variant.identityKey) return false;
  const selector = platform === 'shopify' ? 'variant' : platform === 'ikas' ? 'vid' : null;
  return !selector || new URL(url).searchParams.getAll(selector).every(id => id === platformVariantId);
}

// Kategori engelini kaldırmak, kapsam dışına almaktan daha dar bir karardır.
// "Kayısı reçeli" tadım notu, "Otomatik Makine" ise kullanım kategorisi.
// Bunlarla birlikte yeni bir engel oluşursa olağan filtreleme geçerlidir.
function reviewedCoffee(rule, product, variant, roaster) {
  if (roaster.catalogBrand || product.catalogBrand || product.urlPath !== rule.path
    || pathOf(variant.url) !== rule.path || normalize(product.category) !== normalize(rule.category)) return false;
  if (product.url && (hostOf(product.url) !== hostOf(variant.url) || pathOf(product.url) !== rule.path)) return false;
  const params = new URL(variant.url).searchParams;
  if (product.platform === 'ikas') return params.get('vid') === variant.platformVariantId;
  const weights = [...params.getAll('attribute_pa_gramaj'), ...params.getAll('attribute_gramaj')];
  return weights.length === 1 && weights[0] === variant.grams + 'gr';
}

// null olağan katalog kurallarını sürdürür. Seçenekler gruplanmadan çağrılır.
// Karma setler ve karşılaştırmaya alınmayan kalemler geçmişte kalır.
export function scopeDecision(product, variant, roaster) {
  const rule = review.get(product.identityKey);
  const choice = rule?.choices.get(variant.identityKey);
  if (!choice || product.roasterId !== roaster.id || variant.productId !== product.id
    || normalize(product.name) !== rule.name || normalize(variant.label) !== choice.label
    || variant.grams !== choice.grams || (variant.packCount ?? 1) !== (choice.count ?? 1)
    || !matchesSeller(product, variant, roaster)) return null;
  if (rule.decision === 'coffee' && !reviewedCoffee(rule, product, variant, roaster)) return null;
  return rule.decision;
}
