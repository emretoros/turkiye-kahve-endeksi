import { test } from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {codes,close,compare,select,sum} from '../index/daily.mjs';
import {validate,checkDay} from '../index/check.mjs';
import {appendDay,baseline,calculate,rollup,sha,windows} from '../index/report.mjs';
import {tables} from '../index/tables.mjs';
import {summarize,range} from '../../src/endeks/summary.mjs';

function day(d,edit=()=>{}) {
  const data=[100,200,250,500,1000,375,250,250,250,250,250].map((g,i)=>
    [i+1,i===6?3:i+1,4,g,1,500,null,1,'Ürün '+(i+1),'Filtre',g,'']);
  const input={d,total:data.length,counts:{ok:data.length},data,urls:{},reset:{}};
  edit(input);
  return select(input);
}
test('kimlik, adet, gramaj ve günlük stok şartı korunur, aynı üründeki iki öğütme tek grup sayılır',()=>{
  const old=day('2026-12-17');
  const fresh=day('2026-12-18',({data,reset})=>{
    data[2][5]=605;
    data[7][3]=500;
    data[8][4]=2;
    data[9][7]=null;
    reset[11]='2026-12-18';
  });
  const result=compare(old,fresh,121);
  checkDay(old,fresh,result);
  const {genel,250:small}=result.series;
  assert.equal(small.counts.cift,2);
  assert.equal(small.counts.grup,1);
  close(Math.exp(small.logs.ana),1.1,'Öğütme ortalaması');
  close(Math.exp(genel.logs.ana),Math.pow(1.1,1/6),'Paket ortalaması');
  assert.equal(genel.counts.grup,6);
  assert.equal(genel.counts.cift,7);
  assert.equal(result.events.length,1);
  small.logs.ana+=0.001;
  assert.throws(()=>checkDay(old,fresh,result),/fiyat çarpanı/);
});

test('stok, aykırı tutarlar, gün atlama, boş seri, sıfır fiyat ve tekrar eden anahtar',()=>{
  const old=day('2026-12-17');
  assert.throws(()=>compare(old,old,121),/yinelenen/);
  assert.throws(()=>compare(old,day('2026-12-19'),121),/Eksik/);
  assert.throws(()=>day('2026-12-18',s=>{s.data[0][5]=0;}),/geçersiz/);
  assert.throws(()=>day('2026-12-18',s=>{s.data[0][0]=2;}),/geçersiz/);
  assert.throws(()=>compare(old,day('2026-12-18',s=>{s.data[1][7]=0;}),121),/grubu yok/);
  const fresh=day('2026-12-18',s=>{s.data[2][5]=1010; s.data[6][5]=250;});
  const result=compare(old,fresh,121);
  checkDay(old,fresh,result);
  assert.equal(result.flags.length,1);
  assert.equal(result.series.genel.counts.inceleme,1);
  assert.notEqual(result.series.genel.logs.ana,result.series.genel.logs.risk);
});

test('17 Aralık arşiviyle dönemler korunur ve iki yeni gün otomatik ilerler',()=>{
  const state=baseline(),{D,events}=state;
  const archived=structuredClone(D.seriler.genel.gunluk);
  assert.equal(archived.length,121);
  let previous=day(D.son);
  for (const d of ['2026-12-18','2026-12-19']) {
    const current=day(d);
    const result=compare(previous,current,D.tarihler.length);
    checkDay(previous,current,result);
    appendDay(state,result);
    previous=current;
  }
  rollup(state);
  assert.deepEqual(D.seriler.genel.gunluk.slice(0,121),archived);
  assert.deepEqual(windows(D),[1,7,15,30,122,19]);
  assert.equal(range(D,15),'4–19 Aralık 2026');
  assert.equal(summarize(D,events,15).details.at(-1)[0],'18–19 Aralık 2026');
  assert.equal(D.seriler.genel.donemler[1].yuzde,0);
  assert.equal(D.seriler.genel.gunluk.at(-1).endeks,archived.at(-1).endeks);
  assert.equal(sum(codes.map(k=>D.seriler[k].gunluk.length)),861);
  for (const damage of [
    d=>{ d.seriler.genel.gunluk[100].endeks+=0.1; },
    d=>{ d.seriler[250].gunluk.at(-1).cift--; },
    d=>{ d.seriler[250].donemler[15].puan+=0.01; },
    d=>{ d.seriler.genel.donemler[7].yuzde=NaN; },
    d=>{ d.seriler.genel.donemler[15].saticiVerisi.pop(); }
  ]) {
    const broken=structuredClone(D);
    damage(broken);
    assert.throws(()=>validate(broken,events));
  }
});

test('18 Aralık gerçek kapanışı bağımsız ondalık hesapla eşleşir, dokuz tablo aynı kapanıştadır',()=>{
  const ref='68e6527d8f22443de46265ef432f2dda3c515524';
  const checkpoint=JSON.parse(execFileSync('git',['show',ref+':data/collection_checkpoint.json']));
  const state=calculate(checkpoint,{ref}),{D}=state;
  const daily=D.seriler.genel.gunluk.find(d=>d.tarih==='2026-12-18');
  assert(daily);
  close(daily.endeks,101.25563513227377,'Genel');
  close(D.seriler[250].gunluk.find(d=>d.tarih===daily.tarih).endeks,100.89849962822356,'250 g');
  assert.deepEqual([daily.stok,daily.cift,daily.grup,daily.satici,daily.hareket],[13210,12896,3479,156,1]);
  const files=tables(state);
  const audit=JSON.parse(files['denetim/sonuc.json']);
  assert.equal(audit.tarih,checkpoint.date);
  assert.equal(audit.koşu,checkpoint.runId);
  assert.equal(Object.keys(audit.dosyalar).length,9);
  for (const [file,digest] of Object.entries(audit.dosyalar)) assert.equal(sha(files[file]),digest);
  for (const n of ['gunluk-seriler','gunluk-kapsam','donemler','katki','saticilar']) {
    assert(files['veri/'+n+'.csv'].trimEnd().split('\n').at(-1).includes(checkpoint.date));
  }
  if (D.son===daily.tarih) {
    const summary=summarize(D,state.events,15);
    const p=D.seriler.genel.donemler[15];
    assert.deepEqual([p.artan,p.dusen,p.sabit,p.inceleme],[14,11,142,94]);
    close(p.yuzde,0.504341522960,'15 gün genel');
    close(p.haric,0.305287880483,'Olağandışı değişimler hariç');
    close(D.seriler[250].donemler[15].yuzde,0.222091766587,'15 gün 250 g');
    assert.match(summary.details.at(-1)[1],/540 TL → 500 TL/);
  }
});

test('onaylı eksik gün boş kalır, geçmiş korunur, yeni segmentten sonra günlük hesap sürer', async ()=>{
  const {snapshot}=await import('../index/report.mjs');
  const {missingBetween}=await import('../index/calendar.mjs');
  const a='7661310b07aa9fd1ee5d8990eaee79f0955602f4', b='e368bf2a8b67168cae98df9a4161b7f663ab4474';
  const old=calculate(JSON.parse(execFileSync('git',['show',a+':data/collection_checkpoint.json'])),{ref:a});
  const state=calculate(JSON.parse(execFileSync('git',['show',b+':data/collection_checkpoint.json'])),{ref:b});
  const {D,events}=state;
  assert.deepEqual(D.eksikGunler,['2026-12-27']);
  assert.deepEqual(D.yeniSeriler,['2026-12-28']);
  assert(!D.tarihler.includes('2026-12-27'));
  assert.deepEqual(events,old.events);
  for(const k of codes){
    const rows=D.seriler[k].gunluk;
    assert.deepEqual(rows.slice(0,-1),old.D.seriler[k].gunluk);
    assert.equal(rows.at(-1).degisim,null);assert.equal(rows.at(-1).endeks,100);
    assert.equal(rows.at(-1).cift,0);
    for(const n of windows(D)) assert.equal(D.seriler[k].donemler[n].yuzde,null);
  }
  const csv=tables(state)['veri/gunluk-seriler.csv'];
  assert.match(csv,/2026-12-27;;;;;;;\r\n2026-12-28;100;100;100;100;100;100;100/);
  assert.throws(()=>missingBetween('2026-12-28','2026-12-30'),/Onaysız eksik/);
  assert.throws(()=>missingBetween('2026-12-28','2026-12-28'),/Yinelenen/);
  const prev=select(snapshot(b)), next=structuredClone(prev);next.d='2026-12-29';
  next.catalog[0]=next.d;
  const result=compare(prev,next,D.tarihler.length);
  checkDay(prev,next,result);appendDay(state,result);rollup(state);
  assert.equal(D.seriler.genel.donemler[1].yuzde,0);
  assert.equal(D.seriler.genel.donemler[7].yuzde,null);
  assert(D.seriler.genel.gunluk.at(-1).cift>0);
});
