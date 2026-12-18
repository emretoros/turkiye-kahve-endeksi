// Tek seferlik aktarım. 4.5 arşivindeki girdiler.zip açılır, adresler.json dosyası yanına konur.
// Eski panelin yayımlanmış günlük sonuçları değişmez. Değişken dönemlere gerekli ek istatistikleri al.
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {select,compare,close,pct,codes,sellers} from './daily.mjs';
const load = name => JSON.parse(readFileSync(join(process.argv[2], name+'.json')));
const {dates,idx,reset,run,base}=load('sabit');
const urls=Object.fromEntries(Object.entries(load('adresler')).map(([id,r])=>[id,r[1]]));
const reference=JSON.parse(readFileSync('scripts/index/archive/endeks.json'));
assert.deepEqual(dates,reference.tarihler);
assert.deepEqual(idx,sellers);
assert.equal(run,reference.kosu);
assert.equal(base,reference.surum);
const links=[];
let prev;
for (const [i,d] of dates.entries()) {
  const day=select({...load(d),reset,urls});
  if (i>0) {
    const {series}=compare(prev,day,i);
    for (const k of codes) {
      const {logs,shops,counts}=series[k];
      const ref=reference.seriler[k].gunluk[i];
      close(pct(logs.ana),ref.degisim,d+' '+k);
      for (const field of Object.keys(counts)) assert.equal(counts[field],ref[field],d+' '+k+' '+field);
      // Sabit fiyatlı satıcılarda sadece kimlik yeterli.
      links.push(JSON.stringify({d,k,logs,matched:Object.keys(shops).map(Number),
        changed:Object.fromEntries(Object.entries(shops).filter(([,r])=>r!==0))}));
    }
  }
  prev=day;
}
writeFileSync('scripts/index/archive/links.ndjson',links.join('\n')+'\n');
console.log(links.length,'günlük karşılaştırma, tüm sayımlar eşleşti.');
