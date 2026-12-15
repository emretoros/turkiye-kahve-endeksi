/**
 * Kalıcı kimlik deposu — JSON/NDJSON tabanlı.
 *
 * SQLite yerine düz dosya seçildi: Node'un yerleşik `node:sqlite` modülü
 * hâlâ sürüme göre deneysel/bayraklı olabiliyor ve bu Windows makinesinde
 * derleme aracı gerektiren native modül (better-sqlite3 vb.) riske girmeye
 * değmez. Bu depo aynı şemayı JSON dosyalarında tutar; ölçek (192 işletme,
 * yılda ~1M gözlem) düz dosya için sorun değil. İleride tek satırlık bir
 * betikle SQLite'a taşınabilir — şema (id alanları, foreign key mantığı)
 * bilerek SQL'e birebir eşlenecek şekilde tasarlandı.
 *
 * Dosyalar:
 *   data/roasters.json           — işletmeler
 *   data/products.json           — ürünler (roasterId'ye bağlı)
 *   data/variants.json           — varyantlar ve doğrulanmış günlük fiyat/stok aralıkları
 *   data/price_observations.ndjson — yalnızca DEĞİŞİMDE satır eklenir
 *   data/scrape_runs.json        — her koşunun özeti
 *   data/roaster_health.json     — koşu başına işletme sağlık durumu
 */
import fs from 'node:fs';
import path from 'node:path';
import { variantKey, productKey } from './identity.mjs';
import { storedWeights } from './package-count.mjs';
import { legacyNetGrams } from './net-weight.mjs';
import { recordDailyObservation } from './daily-observations.mjs';

export function openStore(dataDir, { date = process.env.RUN_DATE_ISO || new Date() } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const runDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(date));

  const jsonPath = (name) => path.join(dataDir, `${name}.json`);
  const load = (name, fallback) => {
    const file = jsonPath(name);
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };

  const snapshot = load('roasters', []);
  const products = load('products', []);
  // Only explicitly retired placeholders can leave the active roster. The
  // accepted snapshot stays byte-for-byte intact until a normal store save.
  const retired = load('retired_roasters', []);
  const reserved = new Map(retired.map(r => [r.slug, r]));
  const owners = new Set(products.map(p => p.roasterId));
  const roasters = snapshot.filter(r => {
    const old = reserved.get(r.slug);
    return !old || old.id !== r.id || old.name !== r.name || r.dataStatus !== 'no_website'
      || r.website || r.instagram || r.platform || owners.has(r.id);
  });
  const variants = load('variants', []);
  const scrapeRuns = load('scrape_runs', []);
  const roasterHealth = load('roaster_health', []);

  // Hızlı erişim için indeksler.
  const roasterBySlug = new Map(roasters.map((r) => [r.slug, r]));
  const productByKey = new Map(products.map((p) => [p.identityKey, p]));
  const variantByKey = new Map(variants.map((v) => [v.identityKey, v]));
  const { corrections, historyOnly, storedSaleGrams } = storedWeights(products, variants);
  const reweighed = new WeakSet();

  let nextRoasterId = 1 + Math.max(0, ...snapshot.map(r => r.id), ...retired.map(r => r.id));
  let nextProductId = 1 + Math.max(0, ...products.map((p) => p.id));
  let nextVariantId = 1 + Math.max(0, ...variants.map((v) => v.id));

  const slugify = (value) => String(value || '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `isletme-${nextRoasterId}`;

  function upsertRoaster({ business, city, businessStatus, website, instagram, platform }) {
    let slug = slugify(business);
    let roaster = roasterBySlug.get(slug);
    if (!roaster) {
      const former = reserved.get(slug);
      const reuse = former && former.name === business && website
        && !roasters.some(r => r.id === former.id);
      roaster = {
        id: reuse ? former.id : nextRoasterId++, slug, name: business, city: city || null,
        status: businessStatus || null, website: website || null, instagram: instagram || null,
        platform: platform || null, firstSeen: today(), lastSeen: today()
      };
      roasters.push(roaster);
      roasterBySlug.set(slug, roaster);
    } else {
      roaster.lastSeen = today();
      if (website) roaster.website = website;
      if (instagram) roaster.instagram = instagram;
      if (platform) roaster.platform = platform;
    }
    return roaster;
  }

  function upsertProduct(roaster, record) {
    const { key } = productKey({ ...record, host: record.host || roaster.website });
    let product = productByKey.get(key);
    if (!product) {
      product = {
        id: nextProductId++, roasterId: roaster.id, identityKey: key,
        platform: record.platform || null, platformProductId: record.platformProductId || null,
        urlPath: record.urlPath || null, name: record.productName, firstSeen: today(), lastSeen: today(),
        status: 'active'
      };
      products.push(product);
      productByKey.set(key, product);
    } else {
      product.lastSeen = today();
      product.status = 'active';
      if (record.productName) product.name = record.productName; // ad değişse de kimlik sabit kalır
    }
    if (record.productType) product.category = record.productType;
    if (record.catalogBrand) product.catalogBrand = record.catalogBrand;
    return product;
  }

  function upsertVariant(product, record) {
    const { key } = variantKey({ ...record, host: record.host });
    // Fiyat geçmişinde gramaj tek pakete aittir. Adedi ayrı saklayarak
    // aynı varyantın eski gözlemlerini yeniden yazmadan karşılaştır.
    const unitGrams = record.unitGrams ?? record.grams ?? null;
    let variant = variantByKey.get(key);
    if (!variant) {
      variant = {
        id: nextVariantId++, productId: product.id, identityKey: key,
        platformVariantId: record.platformVariantId || null, url: record.url || null,
        grams: unitGrams,
        optionSignature: record.optionSignature || '', label: record.variantTitle || '',
        firstSeen: today(), lastSeen: today(), isActive: true,
        lastPrice: null, lastListPrice: null, lastInStock: null,
        lastPriceVerifiedAt: null, lastStockVerifiedAt: null, previousDailyPrice: null
      };
      variants.push(variant);
      variantByKey.set(key, variant);
    } else {
      // Old snapshots advanced lastSeen whenever they replaced price and stock.
      if (!Object.hasOwn(variant, 'lastPriceVerifiedAt')) {
        variant.lastPriceVerifiedAt = variant.lastPrice > 0 ? variant.lastSeen : null;
      }
      if (!Object.hasOwn(variant, 'lastStockVerifiedAt')) {
        variant.lastStockVerifiedAt = typeof variant.lastInStock === 'boolean' ? variant.lastSeen : null;
      }
      if (variant.lastPriceVerifiedAt && variant.lastPriceVerifiedAt < runDate && record.price > 0) {
        variant.previousDailyPrice = {
          date: variant.lastPriceVerifiedAt, price: variant.lastPrice, grams: variant.grams,
          ...(variant.packCount ? { packCount: variant.packCount } : {})
        };
      }
      const previousSeen = variant.lastSeen;
      variant.lastSeen = today();
      variant.isActive = true;
      // A fresh, explicit package measurement can correct a legacy weight.
      if (record.gramsVerified || (variant.grams == null && record.grams > 0)) {
        // Never attach a retained price for an old package to a newly observed size.
        const net = corrections.get(variant.id);
        const changedSize = (net ?? variant.grams) !== unitGrams || storedSaleGrams(variant) !== record.grams;
        // İlk doğrulamada geçmişle bağı koru. Sonraki gerçek boy değişiminde
        // bu bağı kapat ve eski düzeltmenin yeniden uygulanmasını engelle.
        if (net) {
          variant.weightCorrection = { from: variant.grams, to: net, through: previousSeen };
          corrections.delete(variant.id);
        }
        if (changedSize) {
          if (variant.weightCorrection) variant.weightCorrection = null;
          variant.priceHistorySince = runDate;
          reweighed.add(variant);
        }
        if (changedSize && !(record.price > 0)) {
          variant.lastPrice = null;
          variant.lastPriceVerifiedAt = null;
          variant.lastListPrice = null;
        }
        variant.grams = unitGrams;
        if (variant.packCount && !Object.hasOwn(record, 'packCount')) variant.packCount = null;
      }
      // Platformlar varyantı seçili açan bağlantılar döndürebilir (ör. ikas
      // `?vid=...`, Shopify `?variant=...`). Ürün ana sayfasına düşüp yanlış
      // fiyatı göstermemek için en son doğrulanan varyant URL'sini koru.
      if (record.url) variant.url = record.url;
      if (record.optionSignature) variant.optionSignature = record.optionSignature;
      if (record.variantTitle) variant.label = record.variantTitle;
    }
    // null: seçenek incelendi, adet olduğu doğrulanmadı. Alan yoksa eski kayıt.
    if (Object.hasOwn(record, 'packCount')) variant.packCount = record.packCount;
    // Yeni doğrulanmış bir 3 × 100 g seti de eski kargo ölçümüyle aynı
    // sayıyı taşıyabilir. Sonraki açılışta eski kayıttan ayırt edilsin.
    if (record.gramsVerified && legacyNetGrams(product, variant)) variant.weightCorrection = null;
    historyOnly.delete(variant.id);
    return variant;
  }

  /** Fiyat/stok bir öncekinden farklıysa true döner ve observation yazılmalıdır. */
  const observationLines = [];
  function recordObservation(variant, record, runId, sourceMethod, { daily = false } = {}) {
    const priced = Number.isFinite(record.price) && record.price > 0;
    const stocked = typeof record.inStock === 'boolean';
    if (daily) recordDailyObservation(variant, runDate, record);
    const newPackage = priced && reweighed.delete(variant);
    const changed = newPackage || (priced && (variant.lastPrice !== record.price || variant.lastListPrice !== (record.listPrice ?? null)))
      || (stocked && variant.lastInStock !== record.inStock);
    if (changed) {
      observationLines.push(JSON.stringify({
        variantId: variant.id, runId, observedAt: today(),
        price: priced ? record.price : null, listPrice: priced ? record.listPrice ?? null : null,
        inStock: stocked ? record.inStock : null, sourceMethod, grams: variant.grams,
        ...(variant.packCount ? { packCount: variant.packCount } : {}), quarantined: false
      }));
    }
    if (priced) {
      variant.lastPrice = record.price;
      variant.lastListPrice = record.listPrice ?? null;
      variant.lastPriceVerifiedAt = runDate;
    }
    if (stocked) {
      variant.lastInStock = record.inStock;
      variant.lastStockVerifiedAt = runDate;
    }
    return changed;
  }

  function today() { return runDate; }

  function existingVariant(record) {
    return variantByKey.get(variantKey(record).key);
  }

  function archiveAddon(variant) {
    variant.excludedAsAddon = true;
    historyOnly.set(variant.id, variant);
  }

  function retireSupersededOffers(roaster, diagnostics, seenIds) {
    const paths = new Set(diagnostics?.supersededJsonLdPaths);
    const keys = new Set(diagnostics?.supersededJsonLdProductIds);
    if (!paths.size && !keys.size) return;
    const superseded = new Set(products.filter(p => p.roasterId === roaster.id && p.platform === 'jsonld'
      && (paths.has(p.urlPath) || keys.has(p.platformProductId))).map(p => p.id));
    for (const v of variants) {
      if (superseded.has(v.productId) && !seenIds.has(v.id)) v.isActive = false;
    }
  }

  function save() {
    fs.writeFileSync(jsonPath('roasters'), JSON.stringify(roasters, null, 2));
    fs.writeFileSync(jsonPath('products'), JSON.stringify(products, null, 2));
    fs.writeFileSync(jsonPath('variants'), JSON.stringify(variants, null, 2));
    fs.writeFileSync(jsonPath('scrape_runs'), JSON.stringify(scrapeRuns, null, 2));
    fs.writeFileSync(jsonPath('roaster_health'), JSON.stringify(roasterHealth, null, 2));
    if (observationLines.length) {
      fs.appendFileSync(path.join(dataDir, 'price_observations.ndjson'), observationLines.join('\n') + '\n');
      observationLines.length = 0;
    }
  }

  return {
    roasters, products, variants, scrapeRuns, roasterHealth,
    archiveAddon, isHistoryOnly: variant => historyOnly.has(variant.id),
    upsertRoaster, upsertProduct, upsertVariant, existingVariant, storedSaleGrams, retireSupersededOffers, recordObservation, save,
    stats: () => ({ roasters: roasters.length, products: products.length, variants: variants.length })
  };
}
