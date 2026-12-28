import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {missingBetween,discontinuity} from './calendar.mjs';
import {codes,sellers,pending,sum,close,select,compare,pct,startSegment} from './daily.mjs';
import {checkDay,validate} from './check.mjs';
import {buildSnapshot} from '../lib/index-snapshot.mjs';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const archive = name => readFileSync(new URL('archive/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
export const windows = D => {
  const n=D.tarihler.length-1;
  return [...new Set([1,7,15,30,n,n-D.tarihler.indexOf(D.baz)])];
};

function period(D,links,k,n) {
  const series=D.seriler[k];
  if(discontinuity(D.tarihler,n)) return {ilk:null,son:series.gunluk.at(-1).endeks,yuzde:null,
    satici:0,artan:0,dusen:0,sabit:0,kesintisiz:0,cift:0,grup:0,puan:null,inceleme:0,haric:null,onceki:null,saticiVerisi:[],eksik:true};
  const span=links.slice(-n);
  const values=span.map(day=>day[k]);
  const log = s => sum(values.map(v=>v.logs[s]));
  const changes=new Map();
  for (const {shops} of values) {
    for (const [m,value] of Object.entries(shops)) {
      const row=changes.get(+m) || [+m,0,0];
      row[1]++;
      row[2]+=value;
      changes.set(+m,row);
    }
  }
  const shops=[...changes.values()].sort((a,b)=>a[0]-b[0]).map(([m,days,r])=>{
    const net=pct(r);
    return [m,days,Math.abs(net)<1e-9?0:net];
  });
  const total=sum(span.map(day=>day.genel.logs.ana));
  // Günlük fiyat hareketini, o günkü ürün-gramaj grubu sayısıyla ağırlıklandır.
  const effect=sum(span.map(day=>day[k].logs.ana*day[k].counts.grup/day.genel.counts.grup));
  const number = field => sum(values.map(x=>x.counts[field]));
  return {
    ilk:series.gunluk.at(-n-1).endeks, son:series.gunluk.at(-1).endeks, yuzde:pct(log('ana')),
    satici:shops.length, artan:shops.filter(r=>r[2]>0).length, dusen:shops.filter(r=>r[2]<0).length,
    sabit:shops.filter(r=>!r[2]).length, kesintisiz:shops.filter(r=>r[1]===n).length,
    cift:number('cift'), grup:number('grup'), puan:effect*(total?pct(total)/total:100),
    inceleme:number('inceleme'), haric:pct(log('risk')), onceki:pct(log('onceki')), saticiVerisi:shops
  };
}

export function rollup({D,links,events}) {
  assert.equal(links.length,D.tarihler.length-1);
  for (const k of codes) {
    D.seriler[k].donemler=Object.fromEntries(windows(D).map(n=>[n,period(D,links,k,n)]));
  }
  validate(D,events);
}

// 4.5 kapanışının yayımlanmış fiyatları kilitli. Değişken başlangıçlı dönemler için
// tarihsel satıcı eşleşmelerini ve günlük oranları kullanan 840 ek satır var.
export function baseline() {
  const inputs=['endeks.json','ayrinti.json','links.ndjson','public/veri/ayrilan-kayitlar.csv',
    'public/veri/gunluk-kapsam.csv','public/inceleme/olagandisi.csv','../sellers.json','../excluded.json','../language-pairs.json'];
  assert.equal(sha(inputs.map(archive).join('')),'b103ccd96f0cd27db636b3b4d2bbb25ddc5faaca442de21304aedd0f08b1e66e',
    'Onaylanan 4.5 geçmişi veya kapsamı değişti.');
  const D=JSON.parse(archive('endeks.json'));
  const {events}=JSON.parse(archive('ayrinti.json'));
  const links=D.tarihler.slice(1).map(()=>({}));
  const coverage=archive('public/veri/gunluk-kapsam.csv').trim().split('\n').slice(1).map(line=>line.split(';'));
  assert.deepEqual(coverage.map(r=>r[0]),D.tarihler);
  Object.assign(D,{teyitsiz:pending,incelenen:sum(coverage.map(r=>+r[1])),ayrilan:sum(coverage.map(r=>+r[6]))});
  assert.deepEqual(D.saticilar,sellers);
  for (const line of archive('links.ndjson').trim().split('\n')) {
    const {d,k,logs,matched,changed}=JSON.parse(line);
    const i=D.tarihler.indexOf(d);
    const counts=D.seriler[k].gunluk[i];
    assert(i>0 && !links[i-1][k]);
    close(pct(logs.ana),counts.degisim,d+' '+k);
    const shops=Object.fromEntries(matched.map(id=>[id,changed[id]??0]));
    assert.equal(Object.keys(shops).length,counts.satici);
    links[i-1][k]={counts,logs,shops};
  }
  const state={D,links,events,updates:[]};
  const original=structuredClone(D.seriler);
  rollup(state);
  for (const k of codes) for (const n of windows(D)) {
    const old=original[k].donemler[n], next=D.seriler[k].donemler[n];
    for (const key of Object.keys(old)) {
      if (key!=='saticiVerisi') close(old[key],next[key],k+' '+n+' '+key);
    }
    old.saticiVerisi.forEach(([m,days,rate],i)=>{
      const [id,count,actual]=next.saticiVerisi[i];
      assert.equal(m,id);
      assert.equal(days,count);
      close(rate,actual,'Satıcı '+m);
    });
  }
  return state;
}

const git = (...args)=>execFileSync('git',args,{maxBuffer:256*1024*1024});
export function snapshot(rev) {
  const checkpoint=JSON.parse(git('show',rev+':data/collection_checkpoint.json'));
  const read = file => {
    const bytes=git('show',rev+':'+file);
    assert.equal(sha(bytes),checkpoint.digests[file],'Onaylanmış veri değişti: '+file);
    return JSON.parse(bytes);
  };
  return buildSnapshot({checkpoint, report:read('data/run_report_latest.json'),roasters:read('data/roasters.json'),
    products:read('data/products.json'),variants:read('data/variants.json')});
}
export function appendDay(state,result) {
  const {D,links,events,updates}=state;
  const missing=missingBetween(D.son,result.d);
  assert.equal(Boolean(result.segmentStart),missing.length>0);
  if(missing.length){
    (D.eksikGunler??=[]).push(...missing);
    (D.yeniSeriler??=[]).push(result.d);
  }
  links.push(result.series);
  events.push(...result.events);
  updates.push(result);
  D.incelenen+=result.catalog[1];
  D.ayrilan+=result.omitted.length;
  D.tarihler.push(result.d);
  D.son=result.d;
  for (const k of codes) {
    const {logs,counts}=result.series[k], daily=D.seriler[k].gunluk;
    const level=result.segmentStart?100:daily.at(-1).endeks*Math.exp(logs.ana);
    daily.push({tarih:result.d,endeks:level,degisim:result.segmentStart?null:pct(logs.ana),...counts});
  }
}
// Sadece başarılı bir Pages derlemesinden kalan ara sonuçlar kullanılabilir.
// Önbellek olmadan da tüm günler Git'ten yeniden üretilir. Son çift her zaman ham veriden gelir.
export function calculate(checkpoint,{ref='HEAD',cacheDir}={}) {
  const state=baseline(), {D}=state;
  // Yalnız veri kabul dosyasını değiştiren ana dal commit'leri. Kod ve tekrar yayınlar yeni gün yaratmaz.
  const revs=git('log','--first-parent','--reverse','--format=%H',D.surum+'..'+ref,
    '--','data/collection_checkpoint.json').toString().trim().split(/\r?\n/).filter(Boolean);
  let previous, source;
  const engine=cacheDir && git('rev-parse','HEAD:scripts').toString().trim();
  let saved=0;
  for (const rev of revs) {
    const key=sha([engine,D.surum,D.kosu,rev,D.tarihler.length].join('/'));
    const path=cacheDir && cacheDir+'/'+key+'.json';
    if (path && rev!==revs.at(-1)) {
      let cached;
      try {
        const input=JSON.parse(readFileSync(path));
        if (input.digest===sha(key+JSON.stringify(input.value))) cached=input.value;
      } catch { /* Eksik veya okunamayan ara sonucun yerine iki kaynak günü yeniden oku. */ }
      if (cached) {
        assert.equal(Boolean(cached.result.segmentStart),missingBetween(D.son,cached.result.d).length>0);
        appendDay(state,cached.result);
        D.surum=rev;
        D.kosu=cached.run;
        previous=null;
        saved++;
        continue;
      }
    }
    if (!previous) {
      const anchor=snapshot(D.surum);
      assert.equal(anchor.d,D.son);
      assert.equal(anchor.run,D.kosu);
      previous=select(anchor);
      assert.equal(previous.rows.size,D.seriler.genel.gunluk.at(-1).stok);
    }
    source=snapshot(rev);
    const current=select(source);
    const missing=missingBetween(previous.d,current.d);
    const result=missing.length?startSegment(current):compare(previous,current,D.tarihler.length);
    if(!missing.length) checkDay(previous,current,result);
    appendDay(state,result);
    D.surum=rev;
    D.kosu=source.run;
    if (path) {
      mkdirSync(cacheDir,{recursive:true});
      const value={run:source.run,result};
      writeFileSync(path,JSON.stringify({value,digest:sha(key+JSON.stringify(value))}));
    }
    previous=current;
  }
  if (cacheDir) console.log('Onaylı ara sonuçlarla hesaplanan geçmiş gün sayısı:',saved);
  source??=snapshot(D.surum);
  assert.equal(D.son,checkpoint.date,'Endeks son verilere ulaşamadı.');
  assert.equal(D.kosu,checkpoint.runId,'Endeks koşu kimliği değişti.');
  Object.assign(D,{kayitli:source.kayitli,kismi:source.kismi});
  rollup(state);
  return state;
}
