import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {writeInputs} from '../reports/inputs.mjs';
import {calculate,sha} from './report.mjs';
import {tables} from './tables.mjs';
import {validate} from './check.mjs';
import {summarize,windows} from '../../src/endeks/summary.mjs';
import {assertPublishable} from '../lib/collection-health.mjs';

const read = file=>readFileSync(file,'utf8');
const json = file=>JSON.parse(read(file));
const checkpoint=json('data/collection_checkpoint.json');
const report=json('data/run_report_latest.json');
const source='src/endeks/';
const checkCatalog=folder=>assertPublishable({checkpoint,report,metadata:json(folder+'/data/metadata.json')});

function generate() {
  checkCatalog('public');
  const state=calculate(checkpoint,{cacheDir:process.env.INDEX_CACHE});
  const {D,events}=state;
  writeInputs(state);
  const files=tables(state);
  for (const [name,data] of Object.entries(files)) {
    const path='public/endeks/'+name;
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,data);
  }
  writeFileSync(source+'endeks.json',JSON.stringify(D));
  writeFileSync(source+'ayrinti.json',JSON.stringify({events}));
  console.log('Doğrulanan kapanış',D.son,D.kosu,D.tarihler.length*7,'endeks değeri');
}

function checkBuild() {
  checkCatalog('dist');
  const D=json(source+'endeks.json'), added=json(source+'ayrinti.json');
  const audit=json('dist/endeks/denetim/sonuc.json');
  assert.equal(D.son,checkpoint.date);
  assert.equal(D.kosu,checkpoint.runId);
  assert.equal(audit.tarih,D.son);
  assert.equal(audit.koşu,D.kosu);
  assert.equal(audit.sürüm,D.surum);
  assert.equal(audit.sonuç,'Geçti');
  assert.equal(audit.endeks_değeri,7*D.tarihler.length);
  assert.equal(Object.keys(audit.dosyalar).length,9);
  validate(D,added.events);
  const hashes={};
  for (const path of ['endeks/index.html','endeks/yontem/index.html','endeks/denetim/sonuc.json','data/metadata.json']) {
    hashes[path]=sha(readFileSync('dist/'+path));
  }
  const page=read('dist/endeks/index.html'), method=read('dist/endeks/yontem/index.html');
  for (const html of [page,method]) {
    assert(html.includes('name="index-date" content="'+D.son+'"') && html.includes('name="index-run" content="'+D.kosu+'"'),
      'Sayfa tarihi veya koşu kimliği uyuşmuyor.');
    assert(html.includes('id="coffee-index-app"') && html.includes('is-locked'),'Ortak giriş ekranı eksik.');
  }
  function embedded(id) {
    const start=page.indexOf('id="'+id+'"');
    assert(start>=0,'Endeks verisi eksik: '+id);
    return JSON.parse(page.slice(page.indexOf('>',start)+1,page.indexOf('</script>',start)));
  }
  assert.deepEqual(embedded('raw'),D);
  assert.deepEqual(embedded('added'),added);
  assert.deepEqual(embedded('summaries'),Object.fromEntries(windows(D).map(n=>[n,summarize(D,added.events,n)])));
  for (const [file,digest] of Object.entries(audit.dosyalar)) {
    assert(method.includes('../'+file),file+' indirme bağlantısı eksik.');
    assert.equal(sha(readFileSync('dist/endeks/'+file)),digest,file+' derlemede değişmiş.');
    hashes['endeks/'+file]=digest;
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,'hashes='+JSON.stringify(hashes)+'\n');
  console.log('Katalog, endeks, yöntem, doğrulama kaydı ve 9 tablo tutarlı.');
}
if (process.argv[2]==='generate') generate();
else if (process.argv[2]==='check') checkBuild();
else throw new Error('generate veya check bekleniyor.');
