import { normalize, packageWeight } from './identity.mjs';
import { GRAMS_MIN, GRAMS_MAX } from './price-rules.mjs';

// Yalnız eşit birimli, doğrulanmış set biçimleri. Genel gramaj ayrıştırıcısı
// seçenekleri, farklı ağırlıkları ve zaten hesaplanmış çarpımları yönetir.
const text = value => normalize(value).replace(/['’]/g, ' ').replace(/\s+/g, ' ');
const conflict = { bundleConflict: true };
const excluded = /\b(?:toplam\w*|hediye\w*|fincan\w*|kupa\w*|kagit\w*|aksesuar\w*|veya|kargo\w*)\b/;

function harputCount(title, grams) {
  if (excluded.test(title)) return null;
  if (title.startsWith('ikili set ')) {
    const parts = title.slice('ikili set '.length).split(/\s*\+\s*/);
    if (parts.length !== 2 || !parts.every(part =>
      /^\d+\s*(?:kg|gr?) [a-z ]+$/.test(part) && /\b(?:kahvesi|espresso)\b/.test(part)
      && packageWeight(part).grams === grams)) return null;
    return 2;
  }
  if (packageWeight(title).grams !== grams) return null;
  if (/^harput dibek kahvesi teneke kutu 250 gr 2 ?li$/.test(title)) return 2;
  if (/^5 adet [x×] tadim paket 125gr \(yeni urun\) kahvehersey$/.test(title)) return 5;
  const doypack = title.match(/^(3|5|10) ?l[iu] doypack ambalaj 200 gr dibek kahvesi \(avantajli secim\)$/);
  return doypack && Number(doypack[1]);
}

function kaaveCount(title, grams) {
  if (excluded.test(title)) return null;
  const set = title.match(/^(.+) (\d+) ?l[iu] tanisma paketi$/);
  if (!set) return null;
  const parts = set[1].split(/\s*\+\s*/);
  if (parts.length !== 2) return null;
  let count = 0;
  for (const part of parts) {
    const item = part.match(/^([a-z ]+ \d+\s*gr?)(?: \(([1-9]\d?) adet\))?$/);
    if (!item || !/\b(?:cekirdek|kahvesi)\b/.test(part) || packageWeight(item[1]).grams !== grams) return null;
    count += Number(item[2] ?? 1);
  }
  // Sondaki "4'lü" bir sağlama, ikinci bir çarpan değil.
  return count === Number(set[2]) ? count : conflict;
}

function tahmisCount(title, grams) {
  if (excluded.test(title)) return null;
  const set = title.match(/^(?:(\d+) ?l[iu] )?[a-z ]*kahve(?:si)?[a-z ]* 100 gr(?:am)?(?: (\d+) ?l[iu])?(?: paket(?: seti)?)?$/);
  if (!set || grams !== 100 || !(set[1] || set[2])) return null;
  if (set[1] && set[2] && set[1] !== set[2]) return conflict;
  return (set[1] || set[2]) === '10' ? 10 : null;
}

// Eski kayıtlarda açıklama yok. 13.12.2026'da doğrulanan içerik yalnız
// aynı ürün yolu, kaynak kimliği, ad, seçenek ve birimle geçerli. Yeni tekliflerde ayrıca
// satıcının içerik listesini doğrula, değişen listeyi incelemeye ayır.
const contents = new Map([
  ['caftcoffee.com/product-page/tani%c5%9fma-seti-single-origin', ['tanisma seti single origin', 200, 4, 'CAFTTS002']],
  ['caftcoffee.com/product-page/tani%c5%9fma-seti-special-blend', ['tanisma seti special blend', 200, 3, null]],
  ['noitecoffee.com/products/y%c4%b1lba%c5%9f%c4%b1-hediye-paketi-1', ['yilbasi filtre seti', 250, 3, null]],
  ['noitecoffee.com/products/y%c4%b1lba%c5%9f%c4%b1-hediye-paketi-2', ['yilbasi espresso seti', 250, 3, null]]
]);

function descriptionCount(record, legacy) {
  const expected = contents.get(record.host + record.urlPath);
  if (!expected) return null;
  const [title, grams, count, productId] = expected;
  if (text(record.productName) !== title) return null;
  // CAFT Special Blend'in aynı yoldaki eski SKU kaydına URL tabanlı eşleşmeyi uygulama.
  if (legacy && (record.platformProductId ?? null) !== productId) return null;
  if (record.grams !== grams) return legacy ? null : conflict;
  if (legacy) return count;
  const description = text(record.descriptionText);
  if (record.host === 'caftcoffee.com') {
    const list = description.match(/^paket icerigi:\s*(.+?)(?:\s+[a-z]+:|$)/)?.[1];
    const items = list?.split(/\s*,\s*/);
    if (items?.length !== count || !items.every(item =>
      /^1 adet 200 gr [a-z ]+(?: no 2)? \((?:cekirdek|turk kahvesine gore ogutulmus)\)$/.test(item))) return conflict;
  } else {
    const list = description.match(/\bicinde:\s*([^.]+)\. uc kahve\b/)?.[1];
    const items = list?.replace(/ ve cafec filtre kagidi$/, '').split(/,\s*| ve /);
    if (items?.length !== count || !items.every(item => !excluded.test(item) && /^[a-z ]+ 250 g$/.test(item))) return conflict;
  }
  return count;
}

function bundleCount(record, legacy) {
  const { host, platform, productName, variantTitle, grams } = record;
  if (platform === 'woocommerce') {
    if (host === 'harputdibek.com' && !variantTitle) return harputCount(text(productName), grams);
    if (host === 'buegros.com' && record.urlPath === '/urun/tanisma-paketi'
      && text(productName) === 'tadim paketi 4 lu' && /\bmiktar: 150g$/.test(text(variantTitle))) {
      if (grams !== 150) return legacy ? null : conflict;
      if (legacy) return record.platformProductId === '958' ? 4 : null;
      return /\bkahvelerinden 150 ser gr icermektedir\b/.test(text(record.descriptionText)) ? 4 : conflict;
    }
  }
  if (platform === 'shopify' && host === 'coffeenutz.net' && record.urlPath === '/products/tadim-setleri'
    && text(productName).startsWith('tadim seti ') && grams === 90
    && text(variantTitle) === '90g hambela (espresso) + 90g pink bourbon (espresso)') return 2;
  if (platform === 'jsonld' && !variantTitle && !(legacy && record.platformVariantId)) {
    if (host === 'kaave.com.tr') return kaaveCount(text(productName), grams);
    if (host === 'tahmis.com.tr') return tahmisCount(text(productName), grams);
    if (host === 'caftcoffee.com' || host === 'noitecoffee.com') return descriptionCount(record, legacy);
  }
  return null;
}

export function bundleWeight(record, { legacy = false } = {}) {
  const count = bundleCount(record, legacy);
  if (!count || count === conflict) return count;
  if (!(record.grams >= GRAMS_MIN) || (!legacy && !record.gramsVerified)) return null;
  const grams = record.grams * count;
  if (grams > GRAMS_MAX || count < 2) return conflict;
  return { grams, unitGrams: record.grams, packCount: count, gramsVerified: true };
}
