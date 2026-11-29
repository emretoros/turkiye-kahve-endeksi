import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { assertPublishable, assessCollection, assessPublication, istanbulDate, publicationPlan } from './lib/collection-health.mjs';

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

async function verifySnapshot(metadata = null) {
  assertPublishable({ checkpoint, report: readJson(reportPath), metadata });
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
} else if (command === 'validate') {
  const [date, diagnosticPath] = args;
  const audit = assessCollection({ date, checkpoint, report: readJson(reportPath),
    scrapeRuns: readJson('data/scrape_runs.json'), historicalReports: checkpoint ? [] : historicalReports() });
  const { checkpoint: nextCheckpoint, reference, ...diagnostic } = audit;
  if (diagnostic.metrics) {
    const { sources, ...counts } = diagnostic.metrics;
    diagnostic.metrics = counts;
  }
  diagnostic.referenceDates = reference?.map((sample) => sample.date) || [];
  writeFileSync(diagnosticPath, JSON.stringify(diagnostic, null, 2));
  console.log(JSON.stringify(diagnostic, null, 2));
  if (audit.accepted) {
    nextCheckpoint.digests = await fileDigests();
    writeFileSync(checkpointPath, `${JSON.stringify(nextCheckpoint, null, 2)}\n`);
  }
  else process.exitCode = 1;
} else if (command === 'preflight' || command === 'verify') {
  const [outputDir, diagnosticFile] = args;
  const metadata = outputDir ? readJson(`${outputDir}/metadata.json`) : null;
  await verifySnapshot(metadata);
  if (metadata) {
    const audit = assessPublication(checkpoint, readJson(`${outputDir}/products.json`), metadata);
    const { visiblePriceRows, visiblePriceBusinesses } = audit;
    const latest = checkpoint.history.at(-1);
    if (diagnosticFile) writeFileSync(diagnosticFile, JSON.stringify(audit, null, 2));
    if (!audit.accepted) throw new Error(audit.problems.join(' '));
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
  assertPublishable({ checkpoint, report: readJson(reportPath), metadata: await response.json() });
} else {
  throw new Error(`Bilinmeyen yayın işlemi: ${command || '(boş)'}`);
}
