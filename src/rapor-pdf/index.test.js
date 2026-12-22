import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {buildReport} from './index.js';
import fonts from './fonts.js';

const decode = fonts.map(font => new Map(Object.entries(font.glyphs).map(([c,gid])=>[gid,c])));
function readPage(bytes) {
  // The writer stores uncompressed page commands with CID text in object 4.
  const pdf = Buffer.from(bytes).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.5'));
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(pdf)[1]);
  assert.equal(pdf.slice(start,start+4), 'xref');
  const lines = pdf.slice(start).split('\n');
  const count = Number(lines[1].split(' ')[1]);
  for (let i=1;i<count;i++) {
    const pos = Number(lines[i+2].slice(0,10));
    assert.ok(pdf.startsWith(i+' 0 obj',pos));
  }
  const stream = pdf.slice(pdf.indexOf('4 0 obj'),pdf.indexOf('endstream'));
  return [...stream.matchAll(/BT \/F(\d).*?<([0-9a-f]+)> Tj/g)].map(([,face,glyphs]) =>
    glyphs.match(/.{4}/g).map(id => decode[face].get(parseInt(id,16))).join('')).join('\n');
}

function fixture() {
  const days=Array.from({length:8},(_,i)=>new Date(Date.UTC(2026,11,29+i)).toISOString().slice(0,10));
  const current={n:2,v:2,a:2,r:100,o:0,u:0};
  const m={s:[current,current],peers:[2,3],compare:true,follow:true,n:'Öğütülmüş Kahve İşi'};
  const f={1:m,2:{...m,n:'Ada'},3:{...m,n:'Gün'}};
  const row={up:1,down:1,pct:1.2,comp:3};
  const M={stats:{1:[{7:[7,-2,0,1,null,0,-2]},{7:[7,2,1,0,null,0,2]}]},events:{}};
  const pairs=[[1,2,0],[1,3,0]];
  const P={cells:[650,430.07,430.08].map((v,i)=>[i+1,'Kolombiya',250,'Filtre',v]),days:[127,127,127],
    warning:[],stats:[[1,0,0,51.13,1,1,2],[1,0,1,51.13,1,1,2],[1,1,1,null,0,0,0]],nearpairs:pairs,pairs};
  return {days,ids:[1,2,3],f,sector:{7:[row,{...row,pct:-.34}]},N:7,periods:[7],M,P};
}

test('PDF sütunları panelle aynı kuruş ve yüzde yuvarlamasını kullanır',()=>{
  const s=readPage(buildReport(fixture(),1,0,7,'all'));
  for(const part of ['29 Aralık 2026 – 5 Ocak 2027','Öğütülmüş Kahve İşi','430,08 TL','+%51,13','−%2,00','1 / 3']) {
    assert.ok(s.includes(part),part);
  }
  assert.ok(!s.includes('51,14'));
});

test('Paket seçimi işletme değerini değiştirir, iki ulusal değişimi korur',()=>{
  const s=readPage(buildReport(fixture(),1,1,7,'near'));
  for(const part of ['+%1,20','−%0,34','+%2,00','250 g paketler','Benzer işletmeler']) assert.ok(s.includes(part));
  assert.ok(!s.includes('−%2,00'));
});

test('İzlenmeyen işletmede eksik ölçüm sıfır gösterilmez',()=>{
  const d=fixture();
  d.f[1].follow=false;d.f[1].s[1]={n:null};
  d.M.stats[1][1][7]=[0,null,0,0,null,0,null];
  const page=readPage(buildReport(d,1,1,7,'near'));
  assert.ok(page.includes('günlük izleme dışında'));
  assert.ok(page.includes('Karşılaştırma yok'));
  assert.ok(!page.includes('Fiyatlarınız değişmedi'));
  assert.throws(()=>buildReport(d,99,1,7,'all'));
  assert.throws(()=>buildReport(d,1,1,30,'near'));
});

// Exercise every registered business when running after a report build.
const business = new URL('../../.reports/panel.json',import.meta.url);
if(existsSync(business)) {
  test('Tüm işletmelerin PDF sürümleri iki paket kapsamında okunabiliyor',()=>{
    const data = JSON.parse(readFileSync(business,'utf8'));
    for(const id of data.ids) for(const size of [0,1]) {
      const f=data.f[id];
      const scope=f.peers.length ? 'near' : 'all';
      const s=readPage(buildReport(data,id,size,7,scope));
      assert.ok(s.includes(f.n),f.n);
      assert.ok(s.includes('Kayıt '+id));
      assert.doesNotMatch(s,/NaN|undefined|Infinity|\uFFFD/);
    }
  });
}
