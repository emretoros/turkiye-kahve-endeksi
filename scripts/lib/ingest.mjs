import { variantKey } from './identity.mjs';
import { applyPriceRules } from './price-rules.mjs';
import { coffeeNutzAddonStatus, historicalOfferConflict } from './historical-offers.mjs';

// Audit all offers against the state at the start of this source's collection.
// A second offer in the same response must never become the first one's history.
export function ingestOffers(store, roaster, records, runId, platform, diagnostics) {
  const groups = new Map();
  const audited = applyPriceRules(records.map(record => {
    const previous = store.existingVariant(record);
    return {
      business: roaster.name, product: record.productName, grams: record.grams, price: record.price,
      previousPrice: previous && store.storedSaleGrams(previous) === record.grams ? previous.lastPrice : null,
      sourceMethod: platform
    };
  })).rows;
  for (const [i, record] of records.entries()) {
    const key = variantKey(record).key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ record, flags: [...audited[i].flags] });
  }

  const seen = new Set();
  const issues = [];
  let acceptedRows = 0, quarantined = 0, changed = 0;
  for (const [key, offers] of groups) {
    const old = store.existingVariant(offers[0].record);
    if (old) seen.add(old.id);
    const addon = coffeeNutzAddonStatus(key, old, offers);
    const values = new Set(offers.map(({ record: r }) =>
      JSON.stringify([r.price, r.listPrice, r.grams, r.packCount, r.inStock, r.currency])));
    for (const { record, flags } of offers) {
      if (addon === 'conflict') flags.push({ rule: 'CONFLICTING_ADDON', severity: 'quarantine' });
      if (record.bundleConflict || (!addon && old && historicalOfferConflict(old, record, store.isHistoryOnly(old)))) {
        flags.push({ rule: 'CONFLICTING_BUNDLE', severity: 'quarantine' });
      }
      if (values.size > 1) flags.push({ rule: 'CONFLICTING_OFFERS', severity: 'quarantine' });
      if (record.currency && !/^(TRY|TL)$/i.test(record.currency)) {
        flags.push({ rule: 'NON_TRY_PRICE', severity: 'quarantine' });
      }
      if (flags.length) issues.push({
        key, variantId: old?.id ?? null, product: record.productName, offer: record.variantTitle,
        url: record.url, price: record.price, currency: record.currency, grams: record.grams,
        inStock: record.inStock, flags
      });
    }
    if (offers.some(({ flags }) => flags.some(f => f.severity === 'quarantine'))) {
      quarantined += offers.length;
      continue;
    }
    const { record } = offers[0];
    const priced = Number.isFinite(record.price) && record.price > 0;
    if (!priced && typeof record.inStock !== 'boolean') continue;
    if (addon === 'confirmed') {
      // Yeni kahve gözlemi üretme, önceki doğrulama günlerini kaybetme.
      if (old) store.archiveAddon(old);
      continue;
    }
    const product = store.upsertProduct(roaster, record);
    const variant = store.upsertVariant(product, record);
    seen.add(variant.id);
    if (store.recordObservation(variant, record, runId, platform, { daily: true })) changed++;
    if (priced) acceptedRows++;
  }
  store.retireSupersededOffers(roaster, diagnostics, seen);
  return { changed, acceptedRows, quarantined, issues };
}
