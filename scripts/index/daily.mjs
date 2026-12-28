import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url)));
export const sellers = config('sellers');
export const pending = [2, 121];
const exclusions = new Map(config('excluded').map(([m,p,name,v,why]) => [JSON.stringify([m,p,name,v]), why]));
const languagePairs = config('language-pairs');
export const labels = { genel: 'Genel', 100: '100 g', 200: '200 g', 250: '250 g',
  500: '500 g', 1000: '1 kg', diger: 'Diğer gramajlar' };
export const sizes = ['100','200','250','500','1000','diger'];
export const codes = ['genel', ...sizes];
export const scenarios = {
  ana: 'Ana sonuç', dil: 'İkinci dil kaydı hariç',
  ayni: 'İkinci dil ile aynı adres ve etiket tekrarları hariç',
  risk: 'İki kat sınırını aşan hareketler hariç',
  esit: 'Diğer gramajla fiyatı eşitlenen aşırı hareketler hariç',
  kg: '250 g ile 1 kg aynı fiyattayken görülen aşırı hareketler hariç'
};
export const sum = values => values.reduce((a,b) => a + b, 0);
const mean = values => sum(values) / values.length;
const norm = str => (str || '').toLowerCase().replaceAll('ı','i').normalize('NFKD').replace(/[^a-z0-9]/g,'');
export const segment = g => sizes.includes(String(g)) ? String(g) : 'diger';
export const pct = log => Math.expm1(log)*100;
export function close(a,b,message,tol=1e-9) {
  assert(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<tol, message + ' (' + a + ' / ' + b + ')');
}
function add(map,key,item) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(item);
}

// Satır düzeni index-snapshot.mjs ile ortaktır. Ayrım kuralları yalnız tam kimlikte uygulanır.
export function select(snapshot) {
  const {d, data, total, counts, urls, reset} = snapshot;
  assert.equal(data.length, counts.ok);
  assert.equal(total, sum(Object.values(counts)));
  const full = new Map(), rows = new Map(), prices = new Map(), omitted = [];
  const ids = new Set();
  let outside=0, out=0, unknown=0;
  for (const row of data) {
    const [v,p,m,g,c,x,,st,name,label] = row;
    assert(!ids.has(v) && [v,p,m,g,c,x].every(n=>Number.isFinite(n) && n>0), d+' geçersiz seçenek '+v);
    ids.add(v);
    if (!sellers[m] || pending.includes(m)) { outside++; continue; }
    if (st !== 1) { if (st === 0) out++; else unknown++; continue; }
    full.set(v,row);
    const reason = exclusions.get(JSON.stringify([m,p,name,null])) || exclusions.get(JSON.stringify([m,p,name,v]));
    if (reason) {
      omitted.push([d,m,sellers[m],p,v,name,label,g,c,x,reason]);
      continue;
    }
    rows.set(v,row);
    add(prices, [m,p,x].join(),g);
  }
  const catalog = [d,total,data.length,outside,out,unknown,omitted.length,rows.size,
    new Set([...rows.values()].map(r=>r[2])).size];
  assert.equal(sum(catalog.slice(3,8)),data.length);
  return {d,rows,full,catalog,prices,omitted,reset,urls};
}

function pairs(yesterday, today, reset, date) {
  const matches = new Map();
  for (const [v,row] of today) {
    const old = yesterday.get(v);
    if (old && row.slice(1,5).every((x,i)=>x===old[i+1]) && reset[v] !== date) {
      matches.set(v, Math.log(row[5]/old[5]));
    }
  }
  return matches;
}
const identical = (a,b) => a && b && a.slice(2,6).every((x,i)=>x===b[i+2]) && norm(a[9])===norm(b[9]);
function duplicates(old, day, matched) {
  const dil = new Set(), ayni = new Set(), grouped = new Map();
  for (const [v,t] of languagePairs) {
    if (matched.has(v) && matched.has(t) && identical(day.rows.get(v),day.rows.get(t))
      && identical(old.rows.get(v),old.rows.get(t))) { dil.add(v); ayni.add(v); }
  }
  for (const [v,,m,g,c,,,,name,label] of day.rows.values()) {
    if (norm(label)) add(grouped, JSON.stringify([m,norm(name),g,c,norm(label)]),v);
  }
  for (const ids of grouped.values()) {
    if (ids.length<2 || !day.urls[ids[0]]) continue;
    const first=day.rows.get(ids[0]);
    if (!ids.every(v=>day.urls[v]===day.urls[ids[0]] && day.rows.get(v)[1]===first[1] && day.rows.get(v)[5]===first[5])) continue;
    const common=ids.filter(v=>matched.has(v)).sort((a,b)=>a-b);
    if (common.length>1 && common.every(v=>identical(old.rows.get(v),old.rows.get(common[0])) &&
      norm(old.rows.get(v)[9])===norm(first[9]))) common.slice(1).forEach(v=>ayni.add(v));
  }
  return {dil,ayni};
}
function otherSizes(day,m,p,x,g) {
  return [...new Set(day.prices.get([m,p,x].join()))].filter(n=>n!==g).sort((a,b)=>a-b);
}
function changes(old, day, matched, i) {
  const risk=new Set(), esit=new Set(), kg=new Set(), flags=[], counts=new Map();
  for (const v of matched.keys()) {
    const [,p,m,g,c,b,list,,name,label]=day.rows.get(v);
    const a=old.rows.get(v)[5];
    if (a===b) continue;
    const rare = Math.max(a,b)>2*Math.min(a,b);
    const key=JSON.stringify([i,m,p,g,c,name,a,b]);
    counts.set(key,(counts.get(key) || 0)+1);
    if (!rare) continue;
    risk.add(v);
    const before=otherSizes(old,m,p,a,g), after=otherSizes(day,m,p,b,g);
    const others=before.concat(after);
    if (others.length) esit.add(v);
    if (g===1000 && others.includes(250) || g===250 && others.includes(1000)) kg.add(v);
    flags.push([day.d,m,sellers[m],p,v,name,label,g,c,a,b,100*(b/a-1),old.rows.get(v)[6],list,
      before.join(' / '), after.join(' / '),others.length?'K1':'K0',
      others.length?'Farklı gramajdaki paketlerin fiyatı eşitlendi':'Fiyat farkı inceleme gerektiriyor']);
  }
  const events=Array.from(counts, ([key,n])=>{
    const row=JSON.parse(key);
    return [...row,n,Math.max(row[6],row[7])>2*Math.min(row[6],row[7])];
  });
  return {events,flags,skip:{ana:new Set(),...duplicates(old,day,matched),risk,esit,kg}};
}

function groups(rows,matched) {
  const byProduct = new Map();
  for (const [id,log] of matched) {
    const [,p,m,g]=rows.get(id);
    add(byProduct,[m,p,g].join(),{id,log,m,key:segment(g)});
  }
  const all = [...byProduct.values()];
  return Object.fromEntries(codes.map(k=>[k,k==='genel'?all:all.filter(g=>g[0].key===k)]));
}
function average(grouped, skip) {
  const rates=[];
  for (const group of grouped) {
    const included=group.filter(row=>!skip.has(row.id));
    if (included.length) rates.push(mean(included.map(row=>row.log)));
  }
  assert(rates.length>0,'Karşılaştırılabilir fiyat grubu yok.');
  return mean(rates);
}

// A new segment has stock data but no prior-day price comparison.
export function startSegment(day) {
  const series={};
  for(const k of codes) {
    const stock=[...day.rows.values()].filter(r=>k==='genel'||segment(r[3])===k);
    series[k]={logs:null,shops:{},counts:{stok:stock.length,magaza:new Set(stock.map(r=>r[2])).size,
      cift:0,grup:0,satici:0,hareket:0,inceleme:0}};
  }
  return {d:day.d,series,events:[],flags:[],catalog:day.catalog,omitted:day.omitted,segmentStart:true};
}
export function compare(old, day, index) {
  assert.equal(Date.parse(day.d)-Date.parse(old.d),86400000, 'Eksik veya yinelenen gün: '+day.d);
  const match=pairs(old.rows,day.rows,day.reset,day.d);
  const {events,flags,skip}=changes(old,day,match,index);
  const sets=groups(day.rows,match);
  const prior=groups(day.full,pairs(old.full,day.full,day.reset,day.d));
  const series={};
  for (const k of codes) {
    const stock=[...day.rows.values()].filter(r=>k==='genel'||segment(r[3])===k);
    const logs=Object.fromEntries(Object.keys(scenarios).map(s=>[s,average(sets[k],skip[s])]));
    logs.onceki=average(prior[k],skip.ana);
    const byShop=new Map();
    let cift=0, hareket=0, inceleme=0;
    for (const g of sets[k]) {
      add(byShop,g[0].m,mean(g.map(p=>p.log)));
      for (const {id,log} of g) {
        cift++;
        if (log) hareket++;
        if (skip.risk.has(id)) inceleme++;
      }
    }
    const shops=Object.fromEntries([...byShop].map(([m,arr])=>[m,mean(arr)]));
    const counts={stok:stock.length,magaza:new Set(stock.map(r=>r[2])).size,cift,
      grup:sets[k].length,satici:byShop.size,hareket,inceleme};
    series[k]={logs,shops,counts};
  }
  return {d:day.d,series,events,flags,catalog:day.catalog,omitted:day.omitted};
}
