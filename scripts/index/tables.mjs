import assert from 'node:assert/strict';
import {codes,labels,scenarios,pct,sum,close} from './daily.mjs';
import {windows,archive,sha} from './report.mjs';

function field(value) {
  if (value==null) return '';
  if (typeof value==='number') {
    assert(Number.isFinite(value),'Tabloda sonlu olmayan değer.');
    return String(Number(value.toFixed(12))).replace('.',',');
  }
  const text=String(value);
  // Ürün adı veya mağaza etiketi hesap tablosunda formül olarak açılmasın.
  const safe=/^\s*[=+@-]/.test(text)?"'"+text:text;
  return /[";\r\n]/.test(safe)?'"'+safe.replaceAll('"','""')+'"':safe;
}

// İlk raporun sütun adlarını ve onaylanan tarihsel denetim satırlarını koru.
function csv(path,rows,append=false) {
  const template=archive('public/'+path).trimEnd();
  const header=template.split('\n',1)[0];
  const width=header.split(';').length;
  const lines=rows.map(row=>{
    assert.equal(row.length,width,path);
    return row.map(field).join(';');
  });
  return [(append?template:header).replaceAll('\n','\r\n'),...lines,''].join('\r\n');
}

export function tables({D,events,updates,links}) {
  const end=D.tarihler.length-1, periods=[], contributions=[], sellers=[], effects=[];
  for (const n of windows(D)) {
    const span=links.slice(-n);
    const prefix=[D.tarihler[end-n],D.son,n];
    for (const k of codes) {
      const p=D.seriler[k].donemler[n], common=[...prefix,k,labels[k]];
      periods.push([...common,p.ilk,p.son,p.yuzde,p.satici,p.artan,p.dusen,p.sabit,p.kesintisiz,p.cift,
        p.grup,p.puan,p.inceleme,p.haric,p.onceki]);
      if (k!=='genel') contributions.push([...common,p.grup,p.eksik?null:100*p.grup/D.seriler.genel.donemler[n].grup,p.yuzde,p.puan]);
      const prices=new Map(p.saticiVerisi.map(([m,days,rate])=>[m,[days,rate]]));
      for (const [id,name] of Object.entries(D.saticilar)) {
        const [count,rate]=prices.get(+id)||[0,null];
        const status=p.eksik?'Eksik gün - karşılaştırma yok':rate==null?(D.teyitsiz.includes(+id)?'Satıcı teyidi':'Eşleşmedi')
          : rate>0?'Arttı':rate<0?'Düştü':'Net sabit';
        sellers.push([...common,+id,name,count,rate,status]);
      }
      if ([7,15,30,end].includes(n)) for (const [key,name] of Object.entries(scenarios)) {
        if(p.eksik){effects.push([...prefix,k,key,name,null,null,null]);continue;}
        const rate=pct(sum(span.map(day=>day[k].logs[key])));
        if (key==='ana'||key==='risk') close(rate,key==='ana'?p.yuzde:p.haric,'Kontrol senaryosu');
        effects.push([...prefix,k,key,name,p.yuzde,rate,rate-p.yuzde]);
      }
    }
  }
  const movement=events.map(([i,m,p,g,c,name,a,b,count,flag])=>
    [D.tarihler[i],m,D.saticilar[m],p,name,g,c,a,b,100*(b/a-1),count,flag?'Evet':'Hayır']);
  const files={};
  function put(path,rows,append) { files[path]=csv(path,rows,append); }
  const daily=D.tarihler.map((d,i)=>[d,...codes.map(k=>D.seriler[k].gunluk[i].endeks)]);
  for(const d of D.eksikGunler??[]) daily.push([d,...codes.map(()=>null)]);
  daily.sort((a,b)=>a[0].localeCompare(b[0]));
  put('veri/gunluk-seriler.csv',daily);
  put('veri/gunluk-kapsam.csv',updates.map(r=>r.catalog),true);
  put('veri/ayrilan-kayitlar.csv',updates.flatMap(r=>r.omitted),true);
  put('veri/donemler.csv',periods);
  put('veri/katki.csv',contributions);
  put('veri/saticilar.csv',sellers);
  put('veri/hareketler.csv',movement);
  put('inceleme/etki.csv',effects);
  put('inceleme/olagandisi.csv',updates.flatMap(r=>r.flags),true);
  const audit={
    sonuç:'Geçti',tarih:D.son,sürüm:D.surum,koşu:D.kosu,
    yöntem:'Onaylı geçmiş ve ardışık iki günlük stoklu fiyatlar. Yeni günleri fiyat oranlarının geometrik çarpımıyla, tüm serileri zincir ve katkı toplamlarıyla doğruladık.',
    eksik_günler:D.eksikGunler??[],yeni_seriler:D.yeniSeriler??[],gün:D.tarihler.length,günlük_değişim:end-(D.yeniSeriler?.length??0),seri:codes.length,endeks_değeri:codes.length*D.tarihler.length,
    satıcı_sayısı:Object.keys(D.saticilar).length,satıcı_dönem_satırları:sellers.length,dönem_seri:periods.length,
    katkı_satırı:contributions.length,incelenen:D.incelenen,ayrılan:D.ayrilan,fiyat_çifti:sum(D.seriler.genel.gunluk.slice(1).map(r=>r.cift)),
    dosyalar:Object.fromEntries(Object.entries(files).map(([name,content])=>[name,sha(content)]))
  };
  files['denetim/sonuc.json']=JSON.stringify(audit,null,2)+'\n';
  return files;
}
