/**
 * broad_products.json satırlarından + manuel onaylı eklerden birleşik
 * işletme listesi çıkarır. collect-identity.mjs'in eski inline döngüsünden
 * ayrıştırıldı — test edilebilir olsun diye.
 *
 * Her işletme için en çok geçen host, web sitesi olarak seçilir.
 * manualEntries (data/manual_roasters.json'dan gelir) yeni keşfedilip
 * insan onayından geçmiş işletmeleri temsil eder; oradaki website alanına
 * büyük bir başlangıç ağırlığı (+1000) verilir ki satır verisiyle çelişse
 * bile bizim belirttiğimiz site öncelikli sayılsın.
 */
import { hostOf } from './identity.mjs';

const MANUAL_HOST_WEIGHT = 1000;
const DEFAULT_MANUAL_STATUS = 'Kapsam doğrulaması bekliyor';
const verifiedShopier = new Map([
  ['Coffeeizim Coffee Roastery', 'https://www.shopier.com/Coffeeizim'],
  ['FUA Coffee', 'https://www.shopier.com/fuacoffee']
]);

export function buildBusinessList(rows, manualEntries = []) {
  const byBusiness = new Map();

  for (const row of rows) {
    if (!row || !row.business) continue;
    // The two historical spellings point to the same store and roaster ID.
    const business = row.business === 'RoasterLab' && hostOf(row.url) === 'roasterlab.com.tr'
      ? 'Roasterlab' : row.business;
    if (!byBusiness.has(business)) {
      byBusiness.set(business, {
        business,
        city: row.city ?? null,
        businessStatus: row.businessStatus ?? null,
        instagram: row.instagram ?? null,
        hostCounts: new Map()
      });
    }
    if (row.url) {
      const host = hostOf(row.url);
      if (host) {
        const entry = byBusiness.get(business);
        entry.hostCounts.set(host, (entry.hostCounts.get(host) || 0) + 1);
        (entry.sourceUrls ??= new Set()).add(row.url);
      }
    }
  }

  for (const manual of manualEntries) {
    if (!manual || !manual.business) continue;
    if (!byBusiness.has(manual.business)) {
      byBusiness.set(manual.business, {
        business: manual.business,
        city: manual.city ?? null,
        businessStatus: manual.businessStatus ?? DEFAULT_MANUAL_STATUS,
        instagram: manual.instagram ?? null,
        hostCounts: new Map()
      });
    }
    const entry = byBusiness.get(manual.business);
    if (manual.website) {
      const host = hostOf(manual.website);
      if (host) entry.hostCounts.set(host, (entry.hostCounts.get(host) || 0) + MANUAL_HOST_WEIGHT);
      if (host) entry.website = manual.website;
    }
    if (manual.instagram && !entry.instagram) entry.instagram = manual.instagram;
    if (manual.city && !entry.city) entry.city = manual.city;
    if (manual.businessStatus && !entry.businessStatus) entry.businessStatus = manual.businessStatus;
    if (manual.catalogUrl) entry.catalogUrl = manual.catalogUrl;
    if (manual.catalogBrand) entry.catalogBrand = manual.catalogBrand;
    if (manual.catalogPlatform) entry.catalogPlatform = manual.catalogPlatform;
  }

  return [...byBusiness.values()].map((entry) => {
    const topHost = [...entry.hostCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    let website = entry.website || (topHost ? `https://${topHost}` : null);
    const host = hostOf(website);
    const verifiedStore = verifiedShopier.has(entry.business)
      && verifiedShopier.get(entry.business) === website && entry.catalogUrl === website;
    const catalogHost = hostOf(entry.catalogUrl);
    const trackingOnly = host === 'instagram.com' || catalogHost === 'instagram.com'
      || ((host === 'shopier.com' || catalogHost === 'shopier.com') && !verifiedStore);
    if (trackingOnly && !entry.website) {
      const source = [...(entry.sourceUrls || [])].find(url => hostOf(url) === host);
      if (source) {
        const u = new URL(source);
        // Shopier's /seller/item URLs identify a store. A numeric-only URL
        // identifies one item and is retained solely as a tracking link.
        const seller = u.pathname.split('/')[1];
        if (host === 'shopier.com' && seller && !/^\d+$/.test(seller)) u.pathname = '/' + seller;
        website = u.href;
      }
    }
    return {
      business: entry.business,
      city: entry.city,
      businessStatus: entry.businessStatus,
      instagram: entry.instagram,
      ...(entry.catalogUrl ? {catalogUrl: entry.catalogUrl} : {}),
      ...(entry.catalogBrand ? {catalogBrand: entry.catalogBrand, knownProductUrls: [...(entry.sourceUrls || [])]} : {}),
      ...(entry.catalogUrl && entry.catalogPlatform ? {catalogPlatform: entry.catalogPlatform} : {}),
      ...(trackingOnly ? {trackingOnly: true} : {}),
      website
    };
  });
}
