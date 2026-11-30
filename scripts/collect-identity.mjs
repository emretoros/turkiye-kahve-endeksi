/**
 * 192 kavurucunun tamamı için kalıcı kimlik toplama koşusu.
 *
 * Kullanım:
 *   node scripts/collect-identity.mjs                 # tüm işletmeleri gez
 *   node scripts/collect-identity.mjs --only=10        # ilk 10 ile hızlı deneme
 *   node scripts/collect-identity.mjs --concurrency=4  # varsayılan 6
 *
 * Ne yapar:
 *   1. source/broad_products.json'dan + data/manual_roasters.json'dan (insan
 *      onaylı yeni eklemeler) birleşik işletme listesi çıkarır
 *      (business_audit.json eski/eksik olduğu için ARTIK kaynak bu değil).
 *   2. Her işletmeyi collectSite ile tarar (Shopify/Woo/ikas otomatik seçim).
 *   3. Sonuçları data/ altındaki kalıcı depoya (store.mjs) yazar — kimlikler
 *      koşular arasında sabit kalır, fiyat/stok değişmeyen varyant için yeni
 *      gözlem satırı açılmaz.
 *   4. Fiyat karantina kurallarını gözlem üzerinde de uygular.
 *   5. Koşu sonunda sağlık raporu üretir: hangi işletmede satır sayısı önceki
 *      koşuya göre ciddi düştü (silent failure sinyali).
 *
 * ÖNEMLİ: Bu betik gerçek sitelere bağlanır, yalnızca ağa çıkabilen bir
 * makineden (senin bilgisayarın) çalıştırılmalı.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { collectSite, lastSuccessfulCollectorHints } from './lib/collectors.mjs';
import { ingestOffers } from './lib/ingest.mjs';
import { collectBrandCatalog } from './lib/scoped-catalog.mjs';
import { istanbulDate } from './lib/collection-health.mjs';
import { openStore } from './lib/store.mjs';
import { buildBusinessList } from './lib/roster.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
const args = Object.fromEntries(process.argv.slice(2)
  .map((arg) => arg.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));

const concurrency = Number(args.concurrency || 6);
const onlyN = args.only ? Number(args.only) : Infinity;
const startedAt = new Date();
const runDate = process.env.RUN_DATE_ISO || istanbulDate(startedAt);
const runId = `run-${startedAt.toISOString().replace(/[:.]/g, '-')}`;

/**
 * Sıfır satır dönen bir işletmenin NEDEN veri vermediğini kabaca sınıflar.
 * Amaç kesin tanı değil — siteye "fiyat takip edilemiyor" diye dürüst bir
 * etiket koyabilmek. Yanlış sınıflansa bile sonuç aynı: fiyat yayınlanmaz.
 */
function classifyOutcome(rowCount, errorText, diagnostics) {
  if (rowCount > 0) return 'active';
  const text = errorText || '';
  if (diagnostics?.accessDenied || (!diagnostics?.probes && /\b40[13]\b|bot koruması/i.test(text))) return 'blocked';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(text)) return 'unreachable'; // domain ölü/yanlış
  return 'no_structured_data'; // 404/503 vb. — bu platformları kullanmıyor ya da yapısal veri yok
}

/* --------------------------------------------------------- işletme listesi */

const rows = JSON.parse(await fs.readFile(path.join(root, 'source', 'broad_products.json'), 'utf8'));
let manualEntries = [];
try {
  manualEntries = JSON.parse(await fs.readFile(path.join(dataDir, 'manual_roasters.json'), 'utf8'));
} catch {
  // dosya yoksa (ör. eski bir checkout) boş liste ile devam — yeni bir gereksinim değil.
}

const businesses = buildBusinessList(rows, manualEntries).slice(0, onlyN);

const withWebsite = businesses.filter((b) => b.website && !b.trackingOnly);
const withoutWebsite = businesses.filter((b) => !b.website || b.trackingOnly);

console.log(JSON.stringify({
  runId, toplamIsletme: businesses.length, taranacak: withWebsite.length,
  urlYokSadeceTakip: withoutWebsite.length
}, null, 2));

/* -------------------------------------------------------------- toplama */

const store = openStore(dataDir, { date: runDate });
const relativeReportPath = 'data/run_report_latest.json';
const previousReports = [];
try {
  previousReports.push(JSON.parse(await fs.readFile(path.join(root, relativeReportPath), 'utf8')));
} catch { /* A first run may have no report. */ }
try {
  const hashes = execFileSync('git', ['log', '-7', '--format=%H', '--', relativeReportPath], { cwd: root, encoding: 'utf8' });
  for (const hash of hashes.trim().split(/\r?\n/).filter(Boolean).slice(1)) {
    previousReports.push(JSON.parse(execFileSync('git', ['show', `${hash}:${relativeReportPath}`], {
      cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024
    })));
  }
} catch { /* Shallow or unpackaged checkouts can rely on saved hints. */ }
const preferredPlatformFor = lastSuccessfulCollectorHints(previousReports);
const results = [];
let cursor = 0;

// Sonradan eklenip henüz sitesi taranamayanları da depoya kaydet (adres/takip amaçlı).
for (const business of withoutWebsite) {
  const roaster = store.upsertRoaster({
    business: business.business, city: business.city, businessStatus: business.businessStatus,
    website: business.website, instagram: business.instagram, platform: null
  });
  roaster.dataStatus = business.trackingOnly ? 'tracking_only' : 'no_website';
  roaster.dataStatusNote = business.trackingOnly ? 'Mağaza veya profil takip bağlantısı. Doğrulanmış bir ürün akışı bulunmuyor.' : 'Kayıtlı web sitesi yok.';
}

async function worker() {
  while (cursor < withWebsite.length) {
    const index = cursor;
    cursor += 1;
    const business = withWebsite[index];
    const started = Date.now();
    const roaster = store.upsertRoaster({
      business: business.business, city: business.city, businessStatus: business.businessStatus,
      website: business.website, instagram: business.instagram
    });
    if (business.catalogBrand) roaster.catalogBrand = business.catalogBrand;
    const collectionUrl = (business.catalogUrl || business.website).replace(/\/+$/, '');
    let collected;
    try {
      collected = business.catalogBrand
        ? await collectBrandCatalog(business)
        : await collectSite(collectionUrl, {
          knownJsonLdProductIds: roaster.jsonLdDisambiguatedProductIds || [],
          preferredPlatform: preferredPlatformFor(business.business, collectionUrl, roaster.lastSuccessfulCollection)
        });
    } catch (error) {
      collected = { platform: null, records: [], error: error.message };
    }
    const { platform, records, error, partial = false, diagnostics } = collected;
    if (platform && records.length && !error) roaster.platform = platform;
    if (diagnostics?.supersededJsonLdProductIds?.length) {
      roaster.jsonLdDisambiguatedProductIds = [...new Set([
        ...(roaster.jsonLdDisambiguatedProductIds || []), ...diagnostics.supersededJsonLdProductIds
      ])];
    }
    const audit = ingestOffers(store, roaster, records, runId, platform, diagnostics);
    if (platform && audit.acceptedRows > 0 && !error) roaster.lastSuccessfulCollection = { platform, collectionUrl };
    roaster.dataStatus = partial && records.length ? 'partial' : classifyOutcome(audit.acceptedRows, error, diagnostics);
    roaster.dataStatusNote = partial ? 'Taramada bazı ürün veya katalog sayfaları doğrulanamadı.' : error || null;
    results.push({
      business: business.business, website: business.website, collectionUrl, platform,
      rows: records.length, ...audit, partial, diagnostics,
      seconds: Math.round((Date.now() - started) / 1000), error
    });
    if (results.length % 10 === 0) {
      console.log(`… ${results.length}/${withWebsite.length} işletme tarandı`);
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, worker));

/* --------------------------------------------------------------- sağlık */

const previousRun = store.roasterHealth.filter((h) => h.runId !== runId);
const lastByRoaster = new Map();
for (const health of previousRun) lastByRoaster.set(health.roasterSlug, health);

const healthRows = results.map((result) => {
  const slug = result.business; // basit karşılaştırma; store içindeki gerçek slug'a gerek yok
  const previous = lastByRoaster.get(slug);
  const deltaPct = previous && previous.rows > 0 ? Math.round(100 * (result.rows - previous.rows) / previous.rows) : null;
  const flagged = Boolean(result.error || result.partial || (deltaPct !== null && deltaPct <= -50) || (previous?.rows > 0 && !result.acceptedRows));
  return { runId, roasterSlug: slug, rows: result.rows, acceptedRows: result.acceptedRows, partial: result.partial, deltaPct, flagged, error: result.error };
});
store.roasterHealth.push(...healthRows);

store.scrapeRuns.push({
  runId, runDate, startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(), businesses: withWebsite.length,
  totalRows: results.reduce((s, r) => s + r.rows, 0), totalChanged: results.reduce((s, r) => s + r.changed, 0),
  errors: results.filter((r) => r.error).length
});

store.save();

/* ----------------------------------------------------------------- rapor */

const flagged = healthRows.filter((h) => h.flagged);
const summary = {
  runId,
  taranan: withWebsite.length,
  toplamSatir: results.reduce((s, r) => s + r.rows, 0),
  dogrulananFiyat: results.reduce((s, r) => s + r.acceptedRows, 0),
  toplamDegisim: results.reduce((s, r) => s + r.changed, 0),
  toplamKarantina: results.reduce((s, r) => s + r.quarantined, 0),
  hatali: results.filter((r) => r.error).length,
  bayrakli: flagged.length,
  depo: store.stats()
};
console.log(JSON.stringify(summary, null, 2));

// Sabit dosya adı: otomasyonda her koşu ayrı dosya biriktirmesin diye üzerine yazılır.
// Geçmiş koşu özetleri zaten store.scrapeRuns / store.roasterHealth içinde kalıcı olarak duruyor.
const reportPath = path.join(dataDir, 'run_report_latest.json');
await fs.writeFile(reportPath, JSON.stringify({ summary, results, flagged }, null, 2), 'utf8');
console.log(`Ayrıntılı rapor: ${path.relative(root, reportPath)}`);

if (flagged.length) {
  console.log('\n⚠ Bayraklı işletmeler (hata veya satır sayısında ciddi düşüş):');
  for (const item of flagged.slice(0, 20)) {
    console.log(`  - ${item.roasterSlug}: rows=${item.rows} delta=${item.deltaPct ?? '—'}% ${item.error || ''}`);
  }
}

/**
 * Sessiz bozulmaya karşı kaba bir sağlık kapısı.
 *
 * Amaç kesin bir eşik değil — "bilinen ~%35 bayraklı oranı" ile "her şey
 * bozuldu" arasını ayırt etmek. Otomasyonda (GitHub Actions) bu betik hata
 * koduyla çıkarsa, iş "başarısız" görünür ve depo sahibine varsayılan
 * GitHub e-posta bildirimi gider — ayrı bir izleme servisi kurmadan bedava
 * bir erken uyarı.
 */
const flaggedRatio = withWebsite.length ? flagged.length / withWebsite.length : 0;
if (withWebsite.length > 0 && (summary.toplamSatir === 0 || flaggedRatio > 0.6)) {
  console.error(`\n✗ SAĞLIK KONTROLÜ BAŞARISIZ: bayraklı oranı %${Math.round(flaggedRatio * 100)}, toplamSatir=${summary.toplamSatir}.`);
  console.error('Bu, bilinen ~%35 bayraklı oranının çok üzerinde — scraper genel olarak bozulmuş olabilir (site yapısı değişmiş, IP engellenmiş, vb.).');
  process.exitCode = 1;
}
