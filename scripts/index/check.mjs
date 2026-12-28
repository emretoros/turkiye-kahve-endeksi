import assert from 'node:assert/strict';
import {missingBetween,discontinuity} from './calendar.mjs';
import {close,codes,segment,sum,sizes,pct} from './daily.mjs';

// İkinci hesap, ana döngünün gruplarını ve loglarını kullanmaz.
// Önce paket fiyat oranlarını çarp, sonra her ürünün geometrik ortalamasını al.
export function checkDay(previous, current, result) {
  const groups = new Map();
  for (const [v, a] of previous.rows) {
    const b = current.rows.get(v);
    if (!b || current.reset[v] === current.d || b[1]!==a[1] || b[2]!==a[2] || b[3]!==a[3] || b[4]!==a[4]) continue;
    const [,p,m,g,,price] = b;
    const key = [m,p,g].join('/');
    if (!groups.has(key)) groups.set(key,{m,segment:segment(g),ratios:[]});
    groups.get(key).ratios.push(price/a[5]);
  }
  const geometric = ratios => {
    // Büyük gruplarda çarpımın taşmasını önlemek için her oranı önce köklendir.
    const factor = ratios.reduce((acc,r)=>r===1?acc:acc*Math.pow(r,1/ratios.length),1);
    assert(factor>0 && Number.isFinite(factor));
    return factor;
  };
  for (const k of codes) {
    const items = [...groups.values()].filter(g=>k==='genel' || g.segment===k);
    const {counts,logs,shops}=result.series[k];
    const merchants=new Map(), rates=[], normal=[];
    for (const {m,ratios} of items) {
      if (!merchants.has(m)) merchants.set(m,[]);
      const rate=geometric(ratios);
      merchants.get(m).push(rate);
      rates.push(rate);
      const safe=ratios.filter(r=>r>=0.5 && r<=2);
      if (safe.length) normal.push(geometric(safe));
    }
    assert.equal(items.length,counts.grup);
    assert.equal(sum(items.map(g=>g.ratios.length)),counts.cift);
    assert.equal(merchants.size,counts.satici);
    assert.equal(items.flatMap(g=>g.ratios).filter(r=>r!==1).length,counts.hareket);
    assert.equal(items.flatMap(g=>g.ratios).filter(r=>r<0.5 || r>2).length,counts.inceleme);
    close(geometric(rates),Math.exp(logs.ana),k+' fiyat çarpanı',1e-11);
    close(geometric(normal),Math.exp(logs.risk),k+' inceleme',1e-11);
    for (const [m,values] of merchants) close(geometric(values),Math.exp(shops[m]),'Satıcı '+m,1e-11);
  }
}

// Başlangıçtan itibaren tarih, fiyat çifti, gramajlar, dönemler ve satıcılar aynı kapanışı vermeli.
export function validate(D,events) {
  const dates=D.tarihler, last=dates.length-1;
  const windows=[1,7,15,30,last,last-dates.indexOf(D.baz)];
  assert.equal(dates[last],D.son);
  assert.equal(dates[0],D.baslangic);
  assert.equal(D.baz,'2026-11-30');
  assert.equal(D.bazDeger,100);
  assert.equal(Object.keys(D.seriler).length,7);
  const missing=[], starts=[];
  for(let i=1;i<dates.length;i++){
    const gap=missingBetween(dates[i-1],dates[i]);
    if(gap.length){missing.push(...gap);starts.push(dates[i]);}
  }
  assert.deepEqual(D.eksikGunler??[],missing);
  assert.deepEqual(D.yeniSeriler??[],starts);
  const movements=new Map();
  for (const [i,m,,g,,,from,to,n,flag] of events) {
    assert(Number.isInteger(i) && i>0 && i<=last && D.saticilar[m] && g>0 && from>0 && to>0 && from!==to);
    assert(!starts.includes(dates[i]),'Seri başlangıcında hareket olamaz.');
    assert(Number.isInteger(n) && n>0 && flag===(Math.max(from,to)>2*Math.min(from,to)));
    for (const k of ['genel',segment(g)]) {
      const key=[i,k].join();
      const a=movements.get(key) || [0,0];
      movements.set(key,[a[0]+n,a[1]+(flag?n:0)]);
    }
  }
  for (const k of codes) {
    const {gunluk,donemler}=D.seriler[k];
    assert.equal(gunluk.length,dates.length);
    assert.equal(gunluk[dates.indexOf(D.baz)].endeks,100);
    for (const [i,row] of gunluk.entries()) {
      assert.equal(row.tarih,dates[i]);
      assert(row.endeks>0 && Number.isFinite(row.endeks));
      if (i===0) continue;
      if(starts.includes(dates[i])){
        assert.equal(row.endeks,100);assert.equal(row.degisim,null);
        for(const field of ['cift','grup','satici','hareket','inceleme']) assert.equal(row[field],0);
        assert(row.stok>=row.magaza&&row.magaza>=0);
        if(k==='genel') assert.equal(row.stok,sum(sizes.map(size=>D.seriler[size].gunluk[i].stok)));
        continue;
      }
      const marks=movements.get([i,k].join())||[0,0];
      assert(row.stok>=row.cift && row.cift>=row.grup && row.grup>=row.satici && row.magaza>=row.satici && row.satici>0);
      assert(row.hareket<=row.cift && row.inceleme<=row.hareket);
      assert.deepEqual([row.hareket,row.inceleme],marks);
      close(row.degisim,100*(row.endeks/gunluk[i-1].endeks-1),'Günlük zincir '+k+' '+row.tarih);
      if (k==='genel') {
        const subs=sizes.map(size=>D.seriler[size].gunluk[i]);
        for (const field of ['stok','cift','grup','hareket','inceleme']) assert.equal(row[field],sum(subs.map(sub=>sub[field])));
        close(row.degisim,pct(sum(subs.map(sub=>Math.log1p(sub.degisim/100)*sub.grup))/row.grup),'Gramaj bileşimi');
      }
    }
    for (const n of windows) {
      const p=donemler[n], sellers=p.saticiVerisi;
      if(discontinuity(dates,n)){
        assert(p.eksik && p.ilk===null && p.son===gunluk[last].endeks);
        for(const field of ['yuzde','puan','haric','onceki']) assert.equal(p[field],null);
        for(const field of ['satici','artan','dusen','sabit','kesintisiz','cift','grup','inceleme']) assert.equal(p[field],0);
        assert.deepEqual(sellers,[]);continue;
      }
      assert.equal(p.ilk,gunluk[last-n].endeks);
      assert.equal(p.son,gunluk[last].endeks);
      close(p.yuzde,100*(p.son/p.ilk-1),'Dönem '+k+' '+n);
      assert.equal(p.satici,new Set(sellers.map(s=>s[0])).size);
      assert.equal(sellers.length,p.satici);
      assert.equal(p.artan,sellers.filter(s=>s[2]>0).length);
      assert.equal(p.dusen,sellers.filter(s=>s[2]<0).length);
      assert.equal(p.sabit,sellers.filter(s=>s[2]===0).length);
      assert.equal(p.kesintisiz,sellers.filter(s=>s[1]===n).length);
      assert(sellers.every(([m,count,x])=>D.saticilar[m] && !D.teyitsiz.includes(m) && count>0 && count<=n && Number.isFinite(x)));
      for (const f of ['cift','grup','inceleme']) assert.equal(p[f],sum(gunluk.slice(-n).map(r=>r[f])));
      assert.equal(sum(sellers.map(s=>s[1])),sum(gunluk.slice(-n).map(r=>r.satici)));
      assert([p.puan,p.haric,p.onceki].every(Number.isFinite));
      if (k==='genel') close(p.yuzde,sum(sizes.map(size=>D.seriler[size].donemler[n].puan)),'Paket katkıları');
    }
  }
}
