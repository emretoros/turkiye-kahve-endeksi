import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { assertPublishable, assessCollection, assessPublication, istanbulDate, publicationPlan } from './lib/collection-health.mjs';
import { assertCatalogIntegrity } from './lib/catalog-integrity.mjs';
import { continuity, scheduleStatus } from './lib/continuity.mjs';
import { verifyArchive } from './lib/archive-integrity.mjs';

const reportPath = 'data/run_report_latest.json';
const checkpointPath = 'data/collection_checkpoint.json';
const collectionFiles = [reportPath, 'data/scrape_runs.json', 'data/roaster_health.json',
  'data/roasters.json', 'data/products.json', 'data/variants.json', 'data/price_observations.ndjson'];
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const checkpoint = existsSync(checkpointPath) ? readJson(checkpointPath) : null;

function historicalReports() {
  const commits = execFileSync('git', ['log', '-21', '--format=%H', '--', reportPath], { encoding: 'utf8' });
  return commits.trim().split(/\r?\n/).filter(Boolean).map((commit) => {
    const report = JSON.parse(execFileSync('git', ['show', `${commit}:${reportPath}`], {
      encoding: 'utf8', maxBuffer: 10 * 1024 * 1024
    }));
    return report;
  }).filter((report) => report?.summary?.runId);
}

async function fileDigests() {
  const digests = [];
  for (const file of collectionFiles) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    digests.push([file, hash.digest('hex')]);
  }
  return Object.fromEntries(digests);
}

function verifyCatalogVersion(metadata) {
  if (metadata && metadata.catalogVersion !== checkpoint.catalogVersion) {
    throw new Error('Katalog sürümü kabul edilen veriyle eşleşmiyor.');
  }
}

async function verifySnapshot(metadata = null) {
  assertPublishable({ checkpoint, report: readJson(reportPath), metadata });
  verifyCatalogVersion(metadata);
  const actual = await fileDigests();
  for (const file of collectionFiles) {
    if (actual[file] !== checkpoint.digests?.[file]) throw new Error(`Kabul edilen koşudan sonra ${file} değişmiş.`);
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'date') {
  console.log(istanbulDate());
} else if (command === 'plan') {
  const [date, site] = args;
  let live = null;
  if (checkpoint?.date === date) {
    await verifySnapshot();
    try {
      const response = await fetch(`${site}/data/metadata.json?check=${Date.now()}`, { signal: AbortSignal.timeout(8_000) });
      if (response.ok) live = await response.json();
    } catch (error) {
      console.warn(`Pages verisi doğrulanamadı, kabul edilen veriyle yayın yeniden kontrol edilecek (${error.message}).`);
    }
  }
  const plan = publicationPlan({ date, checkpoint, live });
  appendFileSync(process.env.GITHUB_OUTPUT, `plan=${plan}\n`);
  console.log(`${date} yayın planı: ${plan}`);
} else if (command === 'audit') {
  await verifySnapshot();
  const workflow = readFileSync('.github/workflows/update-prices.yml', 'utf8');
  const review = continuity(readJson('data/scrape_runs.json'), readJson('data/roaster_health.json'), checkpoint.date);
  console.log(JSON.stringify({ schedule: scheduleStatus(workflow, checkpoint), ...review }, null, 2));
} else if (command === 'validate') {
  const [date, diagnosticPath] = args;
  const scrapeRuns = readJson('data/scrape_runs.json');
  const audit = assessCollection({ date, checkpoint, report: readJson(reportPath),
    scrapeRuns, historicalReports: checkpoint ? [] : historicalReports() });
  const { checkpoint: nextCheckpoint, reference, ...diagnostic } = audit;
  if (audit.metrics) {
    diagnostic.continuity = continuity(scrapeRuns, readJson('data/roaster_health.json'), date);
  }
  if (audit.accepted) {
    try {
      const { prices, stocks, digest } = verifyArchive({ checkpoint, date, run: scrapeRuns.at(-1),
        variants: readJson('data/variants.json'), observations: readFileSync('data/price_observations.ndjson') });
      diagnostic.daily = { prices, stocks };
      if (prices || stocks || checkpoint?.dailyDigest) nextCheckpoint.dailyDigest = digest;
    } catch (error) {
      diagnostic.accepted = false;
      diagnostic.problems.push(error.message);
    }
  }
  if (diagnostic.metrics) {
    const { sources, ...counts } = diagnostic.metrics;
    diagnostic.metrics = counts;
  }
  diagnostic.referenceDates = reference?.map((sample) => sample.date) || [];
  writeFileSync(diagnosticPath, JSON.stringify(diagnostic, null, 2));
  console.log(JSON.stringify(diagnostic, null, 2));
  if (diagnostic.accepted) {
    // Önceki kabul kaydı eski kurallarla tekrar derlenebilir. Yeni kuralları
    // ilk kez kapsam denetiminden geçen yeni veriyle birlikte etkinleştir.
    nextCheckpoint.catalogVersion = 2;
    nextCheckpoint.digests = await fileDigests();
    writeFileSync(checkpointPath, `${JSON.stringify(nextCheckpoint, null, 2)}\n`);
  }
  else process.exitCode = 1;
} else if (command === 'preflight' || command === 'verify') {
  const [outputDir, diagnosticFile] = args;
  const metadata = outputDir ? readJson(`${outputDir}/metadata.json`) : null;
  await verifySnapshot(metadata);
  if (metadata) {
    const rows = readJson(`${outputDir}/products.json`);
    const audit = assessPublication(checkpoint, rows, metadata);
    const { visiblePriceRows, visiblePriceBusinesses } = audit;
    const latest = checkpoint.history.at(-1);
    if (diagnosticFile) writeFileSync(diagnosticFile, JSON.stringify(audit, null, 2));
    if (!audit.accepted) throw new Error(audit.problems.join(' '));
    if (checkpoint.catalogVersion === 2) {
      assertCatalogIntegrity({
        rows, metadata, history: readJson(`${outputDir}/price_history.json`),
        mixedSets: readJson(`${outputDir}/mixed_sets.json`),
        products: readJson('data/products.json'), variants: readJson('data/variants.json'),
        roasters: readJson('data/roasters.json'), observations: readFileSync('data/price_observations.ndjson', 'utf8')
      });
      // Eşit satır sayıları, farklı kimliklere ait geçmiş kaybını gizleyebilir.
      // Sadece ön denetimi geçen çıktının özetlerini yeni kabul kaydına bağla.
      const digests = {};
      for (const file of ['products.json', 'metadata.json', 'price_history.json', 'mixed_sets.json']) {
        digests[file] = createHash('sha256').update(readFileSync(`${outputDir}/${file}`)).digest('hex');
        if (command === 'verify' && digests[file] !== checkpoint.catalogDigests?.[file]) {
          throw new Error(`Katalog dosyası yayın öncesi doğrulamayla eşleşmiyor: ${file}`);
        }
      }
      if (command === 'preflight') checkpoint.catalogDigests = digests;
    }
    if (command === 'preflight') {
      Object.assign(latest, { visiblePriceRows, visiblePriceBusinesses });
      writeFileSync(checkpointPath, `${JSON.stringify(checkpoint, null, 2)}\n`);
    } else if (latest.visiblePriceRows !== visiblePriceRows || latest.visiblePriceBusinesses !== visiblePriceBusinesses) {
      throw new Error('Derlenen güncel fiyat kapsamı yayın öncesi doğrulamayla eşleşmiyor.');
    }
  }
} else if (command === 'verify-live') {
  const [site] = args;
  const response = await fetch(`${site}/data/metadata.json?check=${Date.now()}`, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Pages verisi okunamadı: HTTP ${response.status}`);
  const metadata = await response.json();
  assertPublishable({ checkpoint, report: readJson(reportPath), metadata });
  verifyCatalogVersion(metadata);
} else {
  throw new Error(`Bilinmeyen yayın işlemi: ${command || '(boş)'}`);
}
