/**
 * Kalıcı ürün/varyant kimliği.
 *
 * Kimlik şelalesi:
 *   1. platform kimliği  — platform:host:productId:variantId   (en sağlam)
 *   2. URL yolu          — url:host/path#grams                 (platform id yoksa)
 *   3. aday eşleştirme   — insan onayı gerektirir (identity_candidate)
 *
 * Kural: bir varyant bir kez kimlik aldıysa, ürün adı veya URL'i değişse bile
 * aynı kimlikte kalır. Bu yüzden anahtar ada ve fiyata ASLA bakmaz.
 */

export const normalize = (value) => String(value || '')
  .toLocaleLowerCase('tr-TR')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/ı/g, 'i')
  .replace(/\s+/g, ' ')
  .trim();

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

export function pathOf(url) {
  try { return new URL(url).pathname.replace(/\/+$/, '').toLowerCase() || '/'; } catch { return ''; }
}

/**
 * Varyant için kimlik anahtarı üretir.
 * @returns {{key: string, tier: 1|2|3}}
 */
export function variantKey(record) {
  const host = record.host || hostOf(record.url);
  if (record.platform && record.platformProductId) {
    const variant = record.platformVariantId ?? 'default';
    return { key: `p1:${record.platform}:${host}:${record.platformProductId}:${variant}`, tier: 1 };
  }
  const path = record.urlPath || pathOf(record.url);
  if (path) {
    // Setin satış gramajı değişse de geçmişte tek paketle kurulan anahtar sabit kalır.
    const suffix = [record.unitGrams ?? record.grams ?? '', record.optionSignature ?? '',
      ...(record.offerIdentity ? [record.offerIdentity] : [])].join('/');
    return { key: `p2:${host}${path}#${suffix}`, tier: 2 };
  }
  return { key: `p3:${host}:${normalize(record.productName)}#${record.grams ?? ''}`, tier: 3 };
}

/** Ürün düzeyi anahtar (varyantlardan bağımsız). */
export function productKey(record) {
  const host = record.host || hostOf(record.url);
  if (record.platform && record.platformProductId) {
    return { key: `p1:${record.platform}:${host}:${record.platformProductId}`, tier: 1 };
  }
  const path = record.urlPath || pathOf(record.url);
  if (path) return { key: `p2:${host}${path}`, tier: 2 };
  return { key: `p3:${host}:${normalize(record.productName)}`, tier: 3 };
}

const GRAM_UNITS = /(?:^|[^a-zçğıöşü0-9])(\d+(?:[.,]\d+)?)\s*(kg|kilo|g|gr|gram)(?![a-zçğıöşü])/gi;
const MASS = '([0-9]+(?:[.,][0-9]+)?)\\s*(kg|kilo|gram|gr|g)\\b\\.?';
const TIMES = '[x×*]';
const COUNT = '(\\d{1,3})';
const validPackage = (grams) => grams >= 50 && grams <= 6000 ? grams : null;
const toGrams = (amount, unit, count = 1) => {
  const normalized = /^(?:g|gr|gram)$/i.test(unit) && /^\d{1,3}\.\d{3}$/.test(amount)
    ? amount.replace('.', '') : amount.replace(',', '.');
  // 5,5 g × 10 = 55 g. Tam sayı ile çarpıp yalnız toplamı yuvarla.
  // Böylece 4,1 × 15 de kayan nokta hatasıyla 61,5'in altına düşmez.
  const [whole, fraction = ''] = normalized.split('.');
  const scale = /^(?:kg|kilo)$/i.test(unit) ? 1000 : 1;
  return Math.round(Number(whole + fraction) * scale * count / (10 ** fraction.length));
};

/** One explicit net package weight, or a reason to withhold it. */
export function packageWeight(value) {
  const text = normalize(value);
  const bundles = [];
  const bare = [];
  const unparsed = text.replace(new RegExp(
    '\\(\\s*' + MASS + '\\s*' + TIMES + '\\s*' + COUNT + '\\s*(?:adet|paket|kutu)?\\s*\\)\\s*' + TIMES + '\\s*' + COUNT + '\\b', 'g'
  ), (_, amount, unit, count, outer) => {
    bundles.push(toGrams(amount, unit, Number(count) * Number(outer)));
    return ' ';
  }).replace(new RegExp('\\b' + COUNT + '\\s*(?:' + TIMES + '|adet\\b)\\s*' + MASS, 'g'),
    (_, count, amount, unit) => {
      bundles.push(toGrams(amount, unit, Number(count)));
      return ' ';
    }).replace(new RegExp('\\b' + MASS + '\\s*' + TIMES + '\\s*' + COUNT + '\\b', 'g'),
    (_, amount, unit, count) => {
      bundles.push(toGrams(amount, unit, Number(count)));
      return ' ';
    });
  // Parent names can list multiple selectable weights with only one unit.
  const multipleChoices = /\b\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?\s*(?:kg|kilo|gram|gr|g)\b/i.test(unparsed);
  const addOn = unparsed.match(/\b(\d{1,2})\s*\+\s*(\d{1,2})\b.*\b(?:paket|sepeti|seti)\b/);
  let sawMass = false;
  for (const match of unparsed.matchAll(GRAM_UNITS)) {
    sawMass = true;
    const grams = toGrams(match[1], match[2]);
    if (grams >= 50) bare.push(grams);
  }
  const weights = bundles.length
    ? [...bundles, ...bare.filter((grams) => !bundles.includes(grams))]
    : bare.map((grams) => addOn ? grams * (Number(addOn[1]) + Number(addOn[2])) : grams);
  const distinct = [...new Set(weights)];
  if (multipleChoices || distinct.length > 1) return { grams: null, gramsVerified: true };
  if (distinct.length === 1) return { grams: validPackage(distinct[0]), gramsVerified: true };
  // A package count or office set without a net weight does not justify
  // treating a shipping weight as the amount of coffee.
  if (sawMass || /\b(?:ofis seti|\d+\s*(?:adet|kutu|paket))\b/.test(text)) {
    return { grams: null, gramsVerified: true };
  }
  return { grams: null, gramsVerified: false };
}

export function firstPackageWeight(...texts) {
  for (const text of texts) {
    const weight = packageWeight(text);
    if (weight.gramsVerified) return weight;
  }
  return { grams: null, gramsVerified: false };
}

/**
 * Ambalaj gramajını çıkarır.
 *
 * Mevcut scraper'daki hatanın kaynağı: açıklama metnindeki demleme dozunu
 * ("12 g kahve kullanın") ambalaj sanması. Burada yalnızca varyant/başlık
 * metnine bakıyoruz ve makul ambalaj bandına düşmeyen değerleri reddediyoruz.
 */
export function parseGrams(text, { min = 50, max = 6000 } = {}) {
  const candidates = [];
  for (const match of String(text || '').matchAll(GRAM_UNITS)) {
    const amount = Number(match[1].replace(',', '.'));
    if (!Number.isFinite(amount)) continue;
    const unit = match[2].toLowerCase();
    const grams = unit === 'kg' || unit === 'kilo' ? Math.round(amount * 1000) : Math.round(amount);
    if (grams >= min && grams <= max) candidates.push(grams);
  }
  if (!candidates.length) return null;
  // Birden fazla aday varsa en büyüğü ambalajdır (ör. "250 g / 12 g doz").
  return Math.max(...candidates);
}

const WEIGHT_ATTRIBUTE_NAME = /gramaj|miktar|weight|a[gğ]irlik/i;

/**
 * Bazı WooCommerce mağazaları gramajı "Gramaj: 1000" gibi BİRİMSİZ bir sayı
 * olarak saklıyor (birim, öznitelik adının kendisinde ima ediliyor — "Gramaj"
 * = ağırlık). parseGrams() birim arayan bir regex kullandığı için bu değeri
 * kaçırıyor ve ürün "gramaj bilgisi yok" diye elenip görünmez oluyordu
 * (gerçek vaka: filcoffee.com, "TÜRK KAHVESİ ÇİFTE KAVRULMUŞ" ürünü).
 *
 * Bu fonksiyon, ürünün ham WooCommerce `attributes` dizisinde ("ör.
 * [{name:'Gramaj', value:'500'}]") ağırlıkla ilgili bir öznitelik adı bulur;
 * değeri zaten birim içeriyorsa parseGrams'a bırakır, birimsiz düz bir sayıysa
 * (ve makul bir ambalaj aralığındaysa) doğrudan gram olarak kabul eder.
 */
export function gramsFromWeightAttribute(attributes, { min = 50, max = 6000 } = {}) {
  if (!Array.isArray(attributes)) return null;
  for (const attr of attributes) {
    if (!attr || !WEIGHT_ATTRIBUTE_NAME.test(attr.name || '')) continue;
    const value = String(attr.value ?? '');
    const { grams, gramsVerified } = packageWeight(value);
    if (gramsVerified) {
      if (grams != null && grams >= min && grams <= max) return grams;
      continue;
    }
    const bare = Number(value.replace(',', '.').trim());
    if (Number.isFinite(bare) && bare >= min && bare <= max) return Math.round(bare);
  }
  return null;
}

const GRIND = [
  ['cekirdek', /(cekirdek|ogutulmemis|whole bean|tane)/],
  ['french-press', /(french press|frenc)/],
  ['filtre', /(filtre|v60|chemex|pour ?over|dripper)/],
  ['espresso', /espresso/],
  ['moka', /(moka|mokapot)/],
  ['turk', /(turk kahvesi|turk)/],
  ['soguk', /(cold brew|soguk)/]
];

/** Gramaj dışındaki varyant eksenini tek bir imzaya indirger. */
export function optionSignature(text) {
  const value = normalize(text);
  if (!value) return '';
  const hits = GRIND.filter(([, pattern]) => pattern.test(value)).map(([name]) => name);
  return hits.length ? hits.sort().join('+') : '';
}
