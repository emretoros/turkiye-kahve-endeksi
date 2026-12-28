(()=>{
"use strict";
const $=id=>document.getElementById(id),{f,ids,days,sector,N,periods,P,M}=JSON.parse($('data').textContent);
const enc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const num=(x,d=1)=>x==null?'—':x.toLocaleString('tr-TR',{maximumFractionDigits:d,roundingMode:'halfExpand'});
const pct=x=>x==null?'—':'%'+num(x), delta=x=>(x>0?'+':x<0?'−':'')+'%'+num(Math.abs(x),2);
const norm=x=>x.toLocaleLowerCase('tr').replaceAll('ı','i').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const opt=(v,t)=>`<option value="${v}">${enc(t)}</option>`;
const today=days[N], month=i=>days[i]?.slice(0,7);
const dates=i=>days[i]?new Date(days[i]+'T00:00:00Z').toLocaleDateString('tr-TR',{day:'numeric',month:'long',year:days[i].slice(0,4)===today.slice(0,4)?undefined:'numeric',timeZone:'UTC'}):'—';
const range=i=>i===N?dates(N):(month(i)===month(N)?Number(days[i].slice(-2)):dates(i))+'–'+dates(N);
const span=t=>range(N-t)+' '+today.slice(0,4)+(sector[t][0].gap?' · eksik gün, gözlem aralığı':'');
const nm=m=>enc(f[m].n), period=()=>+document.querySelector('[name=period]:checked').value;
let m=22,k=0,t=7,pool=[],comp=[],a=0,cur=null,stat=null;
const s=i=>f[i].s[k],w=i=>s(i).w[t],begin=()=>t==N?0:N-t+1, total=()=>N-begin()+1;
const known=i=>s(i).n!=null&&f[i].compare;
const text=(x,c='')=>x?`<p class="fine ${c}">${x}</p>`:'';
const foot=(v)=>`<small>${v}</small>`;
const med=v=>{v=v.filter(x=>x!=null).sort((a,b)=>a-b);let n=v.length;return n?(v[n>>1]+v[(n-1)>>1])/2:null};
const flag=(i)=>[f[i].partial?'Kısmi tarama':'',f[i].via?'Mağaza üzerinden':'',s(i).u?s(i).u+' belirsiz':'',i===75?'Kimlik teyitsiz':''].filter(Boolean).join(' · ');
const error=i=>s(i).n?'':k&&f[i].s[0].n?dates(N)+' için uygun 250 g kaydı yok.':f[i].note;
const idx=i=>!known(i)||!comp.length?null:1+[m,...comp].filter(j=>known(j)&&s(j).v>s(i).v).length;

const pricesByFirm={},popbyid={},groupByKey=new Map(),curStats={};
const gram=x=>x>=1000&&x%1000===0?num(x/1000)+' kg':num(x,3)+' g', tl=x=>x===null?'—':x.toLocaleString('tr-TR',{minimumFractionDigits:Number.isInteger(x)?0:2,maximumFractionDigits:2})+' TL';
const percent=x=>x==null?'—':Math.abs(x)<1e-7?'%0':Math.abs(x)<.005?(x>0?'+':'−')+'%0,01’den az':delta(x);
const pretty=(x,d=2)=>x==null?'—':'%'+num(Math.abs(x),d);
const sameprice=x=>Math.abs(x)<1e-7;
const diff=x=>x==null?'Karşılaştırma yok':sameprice(x)?'Aynı düzeyde':pretty(x)+(x>0?' daha yüksek':' daha düşük');
const ch=x=>x==null?'ölçülemedi':sameprice(x)?'değişmedi':pretty(x)+(x>0?' arttı':' düştü');
const nice=date=>date?dates(days.indexOf(date)):'—';
const pack=()=>k?'250 g':'Tüm paketler',nears=()=>Number($('scope').value=='near');
const aggregate=(i,scope=nears())=>curStats[[i,k,scope]];
const history=i=>M.stats[i][k][t];
const moveList=i=>sector[t][0].gap?[]:(M.events[i]||[]).filter(q=>q[0]>days[a]&&(!k||q[2]==250));
const actives=i=>M.daily[i][k];
const cmpName=(i,j)=>f[i].n.localeCompare(f[j].n,'tr');
for(const [i,j,r,...values]of P.stats)curStats[[i,j,r]]=values;
for(const [h,list]of [[0,P.pairs],[1,P.nearpairs]])for(const [i,j,l,d,g,c]of list)(pricesByFirm[[i,l,h]]??=[]).push({j,d,g,c});
const flags=new Set(P.warning);
P.cells.forEach(([i,c,g,b,v,products],ix)=>{
 let key=JSON.stringify([c,g,b]);let item={i,c,g,b,v,products,mask:P.days[ix],risk:flags.has(ix),key};
 (popbyid[i]??=[]).push(item);
 if(!groupByKey.has(key))groupByKey.set(key,[]);
 groupByKey.get(key).push(item);
});
const ownPairs=()=>pricesByFirm[[m,k,nears()]]||[];
function links(target=0){
 const valid=new Set(ownPairs().filter(r=>!target||target==r.j).map(z=>z.j));
 return (popbyid[m]||[]).filter(v=>!k||v.g===250).map(z=>{
  let peers=groupByKey.get(z.key).filter(p=>valid.has(p.i)&&(!nears()||((z.mask&p.mask&63)!==0))).sort((l,r)=>l.v-r.v);
  const cents=peers.map(v=>Math.round(v.v*100)), n=cents.length;
  const ref=n?Math.floor((cents[(n-1)>>1]+cents[n>>1]+1)/2):null;
  const mid=ref===null?null:ref/100;
  const amount=Math.round(z.v*100);
  const gap=ref===null?null:100*(amount-ref)/ref;
  return {...z,peers,mid,gap,warn:z.risk||peers.some(p=>p.risk)};
 });
}
function together(j){
 if(sector[t][0].gap)return [0,null,null];
 const d1=actives(m),d2=actives(j),same=[];
 for(let day=a+1;day<=N;day++)if(d1[day]!=null&&d2[day]!=null)same.push(day);
 const pctOf=d=>same.length?Math.expm1(same.reduce((a,i)=>a+Math.log1p(d[i]/100),0))*100:null;
 return [same.length,pctOf(d1),pctOf(d2)];
}
const dateNote=()=>span(t)+' · '+pack();
const firmLabel=()=>nm(m)+' · '+pack();
const at=(el,title)=>`<button class="inline" data-tab="${el}">${title} →</button>`;
const warnGap=g=>g.length&&g.some(q=>q.warn)?text('Bazı seçeneklerde en yüksek fiyat en düşük fiyatın iki katını aşıyor. İşaretli ürünleri ayrı inceleyin.','warn'):'';
function summary(){
 const [u,v]=sector[t], hist=history(m),[obs,net,up,down,last,risk]=hist;
 const [gap,groups,countries,n]=aggregate(m),r=idx(m),stock=cur.r,other=aggregate(m,1-nears()),sim=nears(),pairs=ownPairs();
 const groupset=links().filter(z=>z.gap!=null),mid=med(comp.map(j=>s(j).v));
 const active=moveList(m).filter(z=>!z[7]),ds=active.find(z=>z[0]===last)||active[0];
 const trend=(r,d)=>[r?r+' gün arttı':'',d?d+' gün düştü':''].filter(Boolean).join(', ');
 const caption=sim?'benzer işletme':'satıcı';
 let top=net!=null&&Math.abs(net)>=.1?nm(m)+' fiyatları '+ch(net):'Genel fiyatlar '+ch(u.pct)+', 250 g fiyatları '+ch(v.pct);
 let ex=obs?(ds&&Math.abs(net)>=.1?nice(ds[0])+' · '+enc(ds[1])+'<br><b>'+tl(ds[4])+' → '+tl(ds[5])+'</b>':nm(m)+' için '+obs+' günlük karşılaştırmada '+(up+down?'fiyatlar '+trend(up,down)+'.':'net fiyat değişimi görülmedi.')):enc(error(m)||'Dönemde karşılaştırılabilir fiyat bulunmuyor.');
 let market=`<div class="rates"><div>${foot('Türkiye · Tüm paketler')}<strong>${percent(u.pct)}</strong></div><div>${foot('Türkiye · 250 g')}<strong>${percent(v.pct)}</strong></div></div><p>${u.gap?'Eksik takvim günü nedeniyle dönem fiyat karşılaştırması yok. Stok bilgileri mevcut gözlemlere aittir.':`Fiyatlar ${u.up} satıcıda arttı, ${u.down} satıcıda düştü. ${u.comp-u.up-u.down} satıcıda değişmedi.`}</p>${text('Çevrimiçi satışta ve stokta görülen kahveler · Genel '+u.comp+' satıcı, 250 g '+v.comp+' satıcı.') }`;
 let key=gap!=null?'Ortak kahvelerde fiyatlar '+diff(gap).toLocaleLowerCase('tr'):cur.n?cur.a+' ürün satışta'+(cur.o?', '+cur.o+' ürün stok dışı':''):dates(N)+' için karşılaştırma yok';
 let eye=gap==null?'Fiyat farkı ölçülemedi.':n+' '+caption+' ile '+countries+' ülkeden '+groups+' ürün grubu karşılaştırıldı.';
 if(net!=null&&Math.abs(net)>=.1&&ds)eye=ex+'<br>'+eye;
 else if(obs)eye=ex+' '+eye;
 if(!cur.n)eye=enc(error(m))+(obs?' Geçmişte '+obs+' günlük karşılaştırma yapılabildi.':'')+(k&&f[m].s[0].n?' <button data-both="1">Tüm paketleri göster</button>':'');
 $('intro').innerHTML=`<div class="hero"><section id="market"><div class="kicker">${firmLabel()}</div><h1>${top}</h1>${market}</section><section id="mine"><div class="kicker">${dates(N)} · ${sim?'Benzer işletmeler':'Tüm işletmeler'}</div><h2>${key}</h2><p>${eye}</p><div class="metrics"><div>${foot('Çeşit')}<b>${num(cur.v)}</b></div><div>${foot('Çeşit sırası')}<b>${r?r+' / '+(comp.length+1):'—'}</b></div><div>${foot('Satışta')}<b>${pct(stock)}</b></div></div></section></div>`;
 if(!cur.n)$('mine').querySelector('.metrics').remove();
 let caution=[];
 if(cur.n&&groupset.length&&groupset.some(q=>q.peers.some(p=>f[p.i].partial)))caution.push('Bazı rakiplerin kataloğu kısmen tarandı.');
 if(f[m].note&&cur.n)caution.push(enc(f[m].note));
 if(cur.u)caution.push(cur.u+' ürünün stoku belirsiz. Oran yalnızca stoku bilinen ürünleri kapsıyor.');
 if(obs&&obs<t)caution.push('Dönemde '+t+' günün '+obs+' gününde fiyatı karşılaştırabildik.');
 if(risk)caution.push(risk+' olağandışı fiyat hareketi işletme hesabından ayrıldı. Ham sonuç '+percent(hist[6])+'.');
 if(u.extreme)caution.push('İki katı aşan fiyat hareketleri çıkarıldığında genel endeks '+percent(u.other)+', 250 g endeksi '+percent(v.other)+'.');
 if(groupset.length&&groupset.every(z=>z.b=='Tür belirtilmemiş'))caution.push('Eşleşen kahvelerde demleme türü belirtilmemiş. Karşılaştırma menşe ve gramaja dayanıyor.');
 if(!f[m].peers.length&&cur.n)caution.push('Benzer işletme grubu kurulamadığı için tüm işletmeler gösteriliyor.');
 let narrative=[];
 if(gap!=null){
  const above=pairs.filter(q=>q.d>1e-7).length,below=pairs.filter(q=>q.d< -1e-7).length;
  const diff1=groupset.filter(z=>z.peers.length>=3&&!z.warn).sort((l,r)=>Math.abs(r.gap)-Math.abs(l.gap))[0]||groupset.find(z=>!z.warn);
  let line='Ortak ürünlerde '+nm(m)+', '+[below?below+' satıcıdan daha ucuz':'',above?above+' satıcıdan daha pahalı':'',above+below<n?(n-above-below)+' satıcıyla aynı düzeyde':''].filter(Boolean).join(', ')+'.';
  if(other[0]!=null)line+=' '+(sim?'Tüm bağımsız satıcılar':'Benzer işletmeler')+' esas alındığında fiyatlar '+diff(other[0]).toLocaleLowerCase('tr')+'.';
  narrative.push(line);
  if(diff1)narrative.push(`${enc(diff1.c)} menşeli ${gram(diff1.g)} ${diff1.b=='Tür belirtilmemiş'?'kahvede':enc(diff1.b).toLocaleLowerCase('tr')+' grubunda'} ${nm(m)} fiyatı ${tl(diff1.v)}. ${diff1.peers.length==1?'Diğer satıcının fiyatı':diff1.peers.length+' satıcının ortanca fiyatı'} ${tl(diff1.mid)}. Aradaki fark ${tl(Math.abs(diff1.v-diff1.mid))}.`);
 }else if(cur.n)narrative.push('Seçilen grupta aynı menşe, gramaj ve türde fiyat karşılaştırması için yeterli kayıt bulunamadı.');
 if(obs&&net!=null){
  const complete=pool.filter(j=>history(j)[0]===t&&f[j].compare);
  let msg='';if(Math.abs(net)>=.1)msg=nm(m)+' fiyatları '+trend(up,down)+'. ';
  if(complete.length){
   const nu=complete.filter(j=>history(j)[1]>1e-7).length,nd=complete.filter(j=>history(j)[1]<-1e-7).length;
   if(nu+nd)msg+='Dönem boyunca kesintisiz izlenen '+complete.length+' diğer işletme arasında fiyatlar '+[nu?nu+' işletmede arttı':'',nd?nd+' işletmede düştü':''].filter(Boolean).join(', ')+'.';
   else msg+='Aynı dönemde kesintisiz izlenen diğer '+complete.length+' işletmede net değişim olmadı.';
  }
  if(msg)narrative.push(msg);
 }
 if(cur.n){
  let choice=cur.a+' ürün satışta, '+cur.o+' ürün stok dışında.';if(!cur.o)choice=cur.a+' ürün satışta.';if(mid!=null&&known(m))choice+=' Karşılaştırma grubunda ortanca çeşit sayısı '+num(mid)+'.';
  if(cur.a>cur.v)choice+=' Farklı gramajları tek çeşit saydık.';if(stat[10])choice+=' Dönem başında satışta olan '+stat[10]+' ürün son gün stok dışındaydı.';
  if(stat[7])choice+=' '+stat[7]+' ürün ilk kez görüldü.';
  narrative.push(choice);
 }
 if(!cur.n)narrative.push('Boş gözlemler stok tükenmesi ya da fiyatların sabit kaldığı anlamına gelmez. Diğer işletmelerin sonuçlarını ilgili bölümde görebilirsiniz.');
 $('focus').innerHTML=(caution.length?text(caution.join(' '),'warn'):'')+warnGap(groupset)+(narrative.length?'<div class="notes">'+narrative.map(a=>'<p>'+a+'</p>').join('')+'</div>':'');
 let rows=groupset.sort((x,y)=>Math.abs(y.gap)-Math.abs(x.gap)),max=Math.max(1,...rows.map(z=>Math.abs(z.gap)));
 const bars=rows.slice(0,5).map(z=>`<div class="spread"><div>${enc(z.c)} · ${gram(z.g)}${foot(enc(z.b)+' · '+z.peers.length+' satıcı')}</div><div class="extent"><i class="${z.gap>=0?'up':'down'}" style="width:${Math.abs(z.gap)*50/max}%"></i></div><b>${percent(z.gap)}</b></div>`).join('');
 $('overview').innerHTML=bars?`<h2>Ürün grubuna göre fiyat farkı</h2>${text(dates(N)+' · Diğer satıcıların ortanca fiyatına göre. Eksi daha ucuz, artı daha pahalı.'+(rows.length>5?' En büyük beş fark gösteriliyor.':''))}${bars}${at('price','Ürünleri ve TL fiyatlarını incele')}`:at('stocktab','Çeşit ve stok bilgilerini incele');
}

function block(head,rows,cl){
 const cell=(d,i)=>`<span>${i?'<span class="lab">'+head[i]+'</span>':''}${d}</span>`;
 return `<div class="head cols ${cl}">${head.map(h=>'<span>'+h+'</span>').join('')}</div>`+rows.map(([arr,inside])=>`<details><summary class="cols ${cl}">${arr.map(cell).join('')}</summary><div class="inside">${inside}</div></details>`).join('');
}
const jump=(i,product=false)=>`<div class="rowhead">${product?'':`<button data-price="${i}">Ortak ürünleri aç</button>`}<button data-pick="${i}">İşletmeyi incele</button></div>`;
function rivals(){
 const q=norm($('rsearch').value),by=$('rsort').value;
 let all=ownPairs(),list=all.filter(z=>norm(f[z.j].n).includes(q));
 list.sort((a,b)=>(by=='match'?b.c-a.c||b.g-a.g:by=='high'?b.d-a.d:by=='low'?a.d-b.d:0)||cmpName(a.j,b.j));
 $('rwhy').innerHTML=firmLabel()+' · '+dates(N)+' · '+all.length+' satıcı. Fark, seçilen işletmenin rakibine göre ne kadar pahalı (+) veya ucuz (−) olduğunu gösterir. Her rakiple ortak kahveler farklı olabilir.';
 let g=links();
 const rows=list.map(({j,d,g:count,c})=>{
  let [n,own,other]=together(j);
  const warn=g.some(z=>z.peers.some(o=>o.i===j&&(z.risk||o.risk)));
  let body=`<p><b>${nm(m)}</b> ile ${nm(j)} arasında ${c} ülkede ${count} ortak ürün grubu var.</p>`+
   (n?`<p>${span(t)} · ${n} ortak günde ${nm(m)} ${percent(own)}, ${nm(j)} ${percent(other)}. Her işletmenin kendi ürünlerindeki değişimdir.</p>`:text('Fiyat hareketi için ortak gün yok.'))+
   text(dates(N)+' · '+s(j).v+' çeşit · '+pct(s(j).r)+' satışta. '+enc(f[j].note))+
   (warn?text('Bu karşılaştırmada seçenek fiyatları arasında iki katı aşan fark var.','warn'):'')+jump(j);
  return [[nm(j)+(warn?foot('Fiyat farkını kontrol edin'):''),percent(d),num(count),num(c),num(s(j).v),pct(s(j).r)],body];
 });
 $('rtable').innerHTML=rows.length?block(['İşletme','Fark','Grup','Ülke','Çeşit','Satışta'],rows,'rcol'):text('Bu seçimle eşleşen satıcı yok. '+(all.length?'Aramayı değiştirebilirsiniz.':'Farklı bir paket veya karşılaştırma grubu seçebilirsiniz.'));
}
function options(id,list,first){
 $(id).innerHTML=opt(0,first)+list.map(([n,v])=>opt(n,v)).join('');
}
let activeCells=[];
function sellerOptions(){
 options('pseller',ownPairs().map(z=>z.j).sort(cmpName).map(j=>[j,f[j].n]),'Grup ortancası');
 chooseSeller();
}
function chooseSeller(){
 let target=+$('pseller').value;
 activeCells=links(target).filter(q=>!target||q.peers.length);
 for(let [id,field,label]of [['origin','c','Tüm ülkeler'],['ptype','b','Tüm türler'],['pack','g','Tüm boylar']]){
  const values=[...new Set(activeCells.map(v=>v[field]))].sort((a,b)=>field=='g'?a-b:a.localeCompare(b,'tr'));
  options(id,values.map(v=>[v,field=='g'?gram(v):v]),label);
 }
 $('pack').disabled=!!k;
 if(k&&activeCells.length)$('pack').value='250';
 priceTable();
}
function priceTable(){
 let j=+$('pseller').value;
 let groups=activeCells.filter(z=>['origin','pack','ptype'].every((id,d)=>$(id).value=='0'||$(id).value==[z.c,z.g,z.b][d]));
 groups.sort((a,b)=>(a.gap??Infinity)-(b.gap??Infinity));
 const ref=j?nm(j):'Diğer satıcıların ortancası';
 const numL=groups.filter(z=>z.gap!=null&&z.gap< -1e-7).length,numH=groups.filter(z=>z.gap>1e-7).length;
 $('psub').innerHTML=`${firmLabel()} · ${dates(N)}. Fiyatlar stoktaki tek paketler içindir. Ürün adlarını ve rakip fiyatlarını görmek için satırı açın.`;
 const selections=groups.map(z=>{
  const detail=i=>`<p><b>${nm(i.i)} · ${tl(i.v)}</b>${foot(i.products.map(enc).join(' · '))}</p>`;
  const body=detail(z)+z.peers.map(detail).join('')+warnGap([z])+(z.b=='Tür belirtilmemiş'?text('Bu gruptaki ürünlerin demleme türü belirtilmemiş.'): '')+(z.peers.length?text('Aynı menşe ve paket boyunda farklı nitelikte kahveler olabilir.'):text('Bu seçimde başka fiyat bulunamadı.'));
  return [[enc(z.c)+' · '+gram(z.g)+foot(enc(z.b)+(z.warn?' · Fiyat uyarısı':'')),tl(z.v),tl(z.mid),percent(z.gap),z.peers.length||'—'],body];
 });
 let matched=groups.filter(z=>z.gap!=null).length;
 $('prices').innerHTML=selections.length?`<p class="descriptor">${ref} ile karşılaştırma · ${[numL?numL+' grupta daha ucuz':'',numH?numH+' grupta daha pahalı':'',matched-numH-numL?(matched-numH-numL)+' grupta eşit':''].filter(Boolean).join(', ')}${matched?'.':''}${groups.length>matched?' '+(groups.length-matched)+' grupta karşı fiyat yok.':''}</p>`+
 block(['Ürün grubu','Seçili fiyat',j?'Rakip':'Ortanca','Fark','Satıcı'],selections,'pcol'):text('Bu seçimde menşesi belirlenen, uygun gramajlı kahve bulunamadı.');
}
function movements(){
 const q=norm($('msearch').value),by=$('msort').value,dir=$('direction').value;
 const fields=i=>{
  let [days,net,up,dn,last,risk,raw]=history(i);
  let list=moveList(i);
  return {i,days,net,up,dn,last,risk,raw,list,back:list.some(r=>r[8])};
 };
 const all=pool.map(fields),obs=all.filter(z=>z.days&&f[z.i].compare);
 const include=z=>norm(f[z.i].n).includes(q)&&({all:true,rise:z.up>0,fall:z.dn>0,both:z.up&&z.dn,ret:z.back,extreme:z.risk,na:z.days<t})[dir];
 const sorted=all.filter(include).sort((l,r)=>{
  if(by=='abc')return cmpName(l.i,r.i);
  if(by=='date')return (r.last||'').localeCompare(l.last||'')||r.days-l.days||cmpName(l.i,r.i);
  return Number(!l.days)-Number(!r.days)||(by=='high'?r.net-l.net:l.net-r.net)||cmpName(l.i,r.i);
 });
 const rise=obs.filter(z=>z.net>1e-7).length,fall=obs.filter(z=>z.net< -1e-7).length,full=obs.filter(z=>z.days===t).length;
 let trendText=obs.length?obs.length+' diğer işletmede fiyatlar karşılaştırılabildi. '+(full===obs.length?'Hepsinde dönem eksiksiz.':full?full+' işletmede dönem eksiksiz.':'Hiçbirinde tüm günler gözlenemedi.')+' '+(rise+fall?'Fiyatlar '+[rise?rise+' işletmede arttı':'',fall?fall+' işletmede düştü':''].filter(Boolean).join(', ')+'.':'Bu grupta gözlenen günlerde net değişim yok.'):'Karşılaştırılabilen başka işletme yok.';
 $('mnote').innerHTML=`${dateNote()} · ${trendText}`;
 let rows=[fields(m),...sorted].map(z=>{
   const {i,days,net,up,dn,last,risk,raw,list}=z;
   let detail=days?text(days<t?'Hesap, gözlem yapılan '+days+' günü kapsıyor.':'Dönemin her gününde karşılaştırılabilir fiyat var.'):text('Bu kapsamda günlük değişim ölçülemedi.');
   if(risk)detail+=text(risk+' hareket ayrı tutuldu. Tümü dahil değişim '+percent(raw)+'.','warn');
   if(i!==m){
    const [d,x,y]=together(i);
    detail+=d?`<p>${d} ortak günde ${nm(m)} ${percent(x)}, ${nm(i)} ${percent(y)}.</p>`:text('Seçili işletmeyle ortak fiyat günü yok.');
   }
   if(list.length){
    detail+='<div class="movelog">'+list.map(([d,product,g,c,b,v,n,warning,back])=>`<p>${nice(d)} · ${enc(product)}${foot(gram(g)+(c>1?' toplam · '+c+' paket':'')+' · '+n+' seçenek')}<b>${tl(b)} → ${tl(v)}</b> · ${percent((v/b-1)*100)}${warning?'<small class="warn">Aşırı fiyat hareketi · hesap dışında</small>':back?foot('Önceki fiyatına döndü'):''}</p>`).join('')+'</div>';
   }else if(days)detail+=text('Gözlenen günlerde seçenek fiyatı değişmedi.');
   if(i!==m)detail+=jump(i,true);
   return [[(i===m?'<b class="green">'+nm(i)+'</b>':nm(i))+foot([i===m?'Seçili işletme':'',risk?'Aşırı hareket':'',z.back?'Önceki fiyata dönüş':'',i===75?'Kimlik teyitsiz':''].filter(Boolean).join(' · ')),percent(net),days?up:'—',days?dn:'—',days+'/'+t,nice(last)],detail];
 });
 $('changes').innerHTML=text('Seçili işletme üstte. Artış ve düşüş sütunları gün sayısını gösterir. Satıcı adına dokunarak ürün hareketlerini açın.')+block(['İşletme','Net','Artış','Düşüş','Gözlem','Son hareket'],rows,'mcol')+text('Filtreye uyan diğer işletmeler · '+sorted.length);
}
let tabId='home';
function show(id,keep=false){
 tabId=id;
 for(let pane of document.querySelectorAll('.viewpane'))pane.hidden=pane.id!==id;
 for(let el of document.querySelectorAll('nav button'))el.setAttribute('aria-pressed',String(id===el.dataset.tab));
 if(id=='rivals')rivals();
 if(id=='price'&&!keep)sellerOptions();
 if(id=='moves')movements();
 if(id=='stocktab'){
  $('stockheadline').innerHTML='<h2>'+firmLabel()+'</h2>'+text(cur.n?cur.a+' ürün satışta · '+cur.o+' stok dışı · '+cur.u+' belirsiz · '+num(cur.v)+' çeşit · '+pct(cur.r)+' satışta. '+enc(f[m].note):enc(error(m)));
  showCompare();showStory();listing();
 }
}

const dim=['menşe','tür','gramaj','ürün'];
function showCompare(){
 let j=+$('against').value,others=j?[j]:comp,h=+document.querySelector('[name=kind]:checked').value;
 let attrs=i=>s(i).cats[h];let own=attrs(m),names=[...new Set([m,...others].flatMap(i=>Object.keys(attrs(i))))];
 let listed=others.filter(i=>Object.keys(attrs(i)).length),counter=q=>others.filter(i=>attrs(i)[q]);
 let vals=names.map(q=>({q,n:own[q]||0,list:counter(q)})).sort((x,y)=>y.list.length-x.list.length||y.n-x.n||x.q.localeCompare(y.q,'tr'));
 let single=!!j;
 $('comparanote').innerHTML=text(dates(N)+' · '+(k?'250 g':'Tüm paketler')+' · Satıştaki çeşitler');
 let content='';
 if(!known(m)||!cur.a)content=text('Karşılaştırma için satışta görülen ve işletmesi doğrulanmış ürün gerekli.');
 else if(!others.length)content=text('Bu kapsamda karşılaştırılabilir işletme yok.');
 else{
  let missing=vals.filter(z=>!z.n),uniq=vals.filter(z=>z.n&&!z.list.length);
  const format=q=>enc(q)+(h==0?' kahvesi':h==2?' paket':'');
  let lead=missing.length&&listed.length?(single?nm(j):missing[0].list.length+' işletme')+' '+format(missing[0].q)+' satıyor. '+nm(m)+' için satışta böyle bir ürün görünmüyor.':'';
  if(uniq.length&&listed.length)lead+=' Yalnız '+nm(m)+' listesinde görülen bir örnek · '+format(uniq[0].q)+'.';
  if(!lead)lead=listed.length?'Görülen grupların tamamı ortak.':'Karşılaştırılan işletmelerde bu bilgi belirlenemedi.';
  content='<p>'+lead+'</p>';
  if(h===3){content='<p>Ürünleri menşe, gramaj ve tür bilgisine göre karşılaştırın. Ürün adlarını görmek için satırı açın.</p>'+text('Bilgisi eksik bir kayıt, farklı bir grupta görünebilir.');}
  else if(h!=2)content+=text((listed.length<others.length?listed.length+' / '+others.length+' işletmede '+dim[h]+' bilgisi var. ':'')+'Yalnız '+(h?'türü':'menşei')+' belirlenebilen ürünler gösteriliyor.');
  if(single)content+=`<p><b>${nm(m)}</b> ${cur.v} çeşit · ${pct(cur.r)} satışta<br><b>${nm(j)}</b> ${s(j).v} çeşit · ${pct(s(j).r)} satışta</p>`;
  const articles=(q,i)=>s(i).urows.filter(r=>r[4][h].includes(q)).map(r=>enc(r[1])).join(' · ');

  function part(title,rows){
   if(!rows.length)return '';
   let section=`<div class="sep">${title}</div>`;let more='';
   for(let r of rows){
    const total=r.list.length,ratio=single?(attrs(j)[r.q]||0)/Math.max(1,...Object.values(attrs(j))):total/others.length;
    const value=single?(attrs(j)[r.q]||0):total+' / '+others.length;
    const desc=`<details><summary class="feat"><span>${enc(r.q)} ${r.n?' · '+r.n:''}</span><span class="strip"><em aria-hidden="true"><i style="width:${ratio*100}%"></i></em><span>${value}</span></span></summary><div class="inside">${r.n?'<p><b>'+nm(m)+'</b> · '+articles(r.q,m)+'</p>':''}<ul>${r.list.map(i=>'<li><b>'+nm(i)+'</b> · '+articles(r.q,i)+'</li>').join('')}</ul>${!total?text('Diğer işletmelerde bu grupta ürün görülmedi.'):''}</div></details>`;
    if(rows.indexOf(r)<4)section+=desc;else more+=desc;
   }
   return section+(more?`<details><summary>Diğer ${rows.length-4} grubu göster</summary>${more}</details>`:'');
  }
  content+=`<div class="barhead"><span>Grup · Çeşit sayısı</span><span>${single?'Rakibin çeşit sayısı':'Ürünü olan işletme'}</span></div>`+
   part('Yalnız diğerlerinde görülenler',missing)+part(listed.length?'Yalnız seçili işletmede':'Seçili işletmede',uniq)+part('Ortak gruplar',vals.filter(r=>r.n&&r.list.length));
 }
 $('features').innerHTML=content;
}
const status={'0':'Stok dışı','1':'Satışta','?':'Belirsiz','-':'Görülmedi'},short={'0':'Yok','1':'Var','?':'?','-':'—'};
function change(i,z){
 const b=z[a],e=z[N];if(w(i)[7]==null)return '';
 if(b=='-'&&e!='-')return /[01?]/.test(z.slice(0,a))?'back':'new';
 if(b!='-'&&e=='-')return 'gone';
 if(b=='1'&&e=='0')return 'out';
 if(b=='0'&&e=='1')return 'in';
 return '';
}
const actions={new:'İlk kez görüldü',back:'Yeniden görüldü',gone:'Son gün görülmedi',out:'Stok dışına geçti',in:'Satışa döndü'};
function records(i,filter='all'){
 const ok=([p,n,z])=>{
  const x=z[N],y=z.slice(begin());
  if(!/[01?]/.test(z.slice(a)))return false;
  switch(filter){case 'all':return true;case 'active':return x=='1';case 'off':return x=='0';case 'unk':return x=='?';case 'anyout':return y.includes('0');default:return change(i,z)===filter}
 };
 const priority=z=>({out:0,in:1,new:2,gone:3,back:4}[change(i,z)]??({'0':5,'?':6,'1':7,'-':8}[z[N]]));
 return s(i).urows.filter(ok).sort((r,l)=>priority(r[2])-priority(l[2])||r[1].localeCompare(l[1],'tr'));
}
const count=(z,c)=>z.split(c).length-1;
function detail(i,r){
 const [p,n,z,group,tags]=r,x=z[N],u=z.slice(begin()),off=count(u,'0'),on=count(u,'1'),unk=count(u,'?'),e=change(i,z);
 const last=z.search(/-*$/)-1,first=z.search(/[01?]/),streak=z.match(/0*$/)[0].length;
 const re=[actions[e],(e==='gone'||e==='in'||(x==='0'&&off))?'':status[x],off?off+' gün stok dışı':''].filter(Boolean).join(' · ');
 let arr=[],pos=begin();for(let q=pos+1;q<=N+1;q++)if(z[q]!=z[pos]){arr.push((pos==q-1?dates(pos):dates(pos)+' – '+dates(q-1))+' · '+status[z[pos]]);pos=q}
 const calendar=t<=15?`<div class="timeline">${Array.from(u,(b,j)=>`<div><small>${days[j+begin()].slice(-2)}.${days[j+begin()].slice(5,7)}</small><b class="${b=='0'?'warn':b=='1'?'green':''}">${short[b]}</b></div>`).join('')}</div>`:'';
 return `<details><summary class="entry"><span>${enc(n)}${foot(re)}</span></summary><div class="inside">${tags[2].length?text(enc(tags.flat().join(' · '))):''}<p>${on} gün satışta, ${off} gün stok dışı.${unk?' '+unk+' gün stok belirsiz.':''}${u.includes('-')?' '+count(u,'-')+' gün gözlem yok.':''}</p>${streak>1?text(dates(N)+' dahil üst üste '+streak+' gündür stok dışı.','warn'):''}${calendar}${calendar?text('Var · Satışta &nbsp; Yok · Stok dışı &nbsp; ? · Belirsiz &nbsp; — · Gözlem yok'):text(arr.join('<br>'))}${text('İlk gözlem '+dates(first)+' · Son gözlem '+dates(last)+' · Ürün '+p)}</div></details>`;
}
function productList(i,how='all',limit=5){
 let matched=records(i,how);
 if(w(i)[7]==null&&['new','back','gone','out','in'].includes(how))return text('Dönemin iki ucunda da işletme verisi olmadığı için bu değişim ölçülemiyor.');
 if(!matched.length)return text('Bu seçimde ürün kaydı yok.');
 let body=matched.map(r=>detail(i,r));
 return text(matched.length+' ürün · Günleri görmek için bir ürün seçin.')+body.slice(0,limit).join('')+(body.length>limit?`<details class="remaining"><summary>Kalan ${body.length-limit} ürünü göster</summary>${body.slice(limit).join('')}</details>`:'');
}
function move(i){
 const r=w(i),x=s(i);
 if(!r[1]||!x.n)return text('Karşılaştırma için gereken başlangıç veya bitiş kaydı eksik.');
 const additions=r[7],gone=r[9],back=r[8];
 const moves=[additions?additions+' ürün ilk kez görüldü.':'',back?back+' ürün yeniden göründü.':'',gone?gone+' ürün son gün görünmedi.':''].filter(Boolean).join(' ');
 const action=[r[10]?r[10]+' ürün stok dışına geçti.':'',r[11]?r[11]+' ürün satışa döndü.':'',r[12]?r[12]+' ürünün stok bilgisi değişti.':'',r[13]?r[13]+' ürün yalnız ara günlerde görüldü.':''].filter(Boolean).join(' ');
 return `<p>${dates(a)} · ${r[0]} ürün satışta<br>${dates(N)} · ${x.a} ürün satışta</p><p>${moves||'İki tarihte de aynı ürünler göründü.'} ${action}</p>`+
 (gone||additions?text('İlk ya da son gözlem, ürünün mağazaya girdiği veya satıştan kalktığı tarihi göstermeyebilir.','warn'):'');
}
function availability(i){
 const r=w(i);return r[2]?text(`${range(begin())} · ${r[2]} / ${total()} gün gözlem. ${r[6]!=null?'Dönem boyunca satışta olma oranı '+pct(r[6])+'.':'Stok durumu belirsiz.'}`):text('Bu dönemde stok gözlemi yok.');
}
function showStory(){
 const rest=med(comp.map(j=>w(j)[6]));
 $('story').innerHTML=move(m)+availability(m)+(rest==null||stat[6]==null?'':text('Diğer işletmelerde dönem ortancası '+pct(rest)+'.'))+
 (stat[7]==null?'':text('Ürün geçmişinde her günün stok durumunu görebilirsiniz.'));
 $('productarea').hidden=!records(m).length;
 $('products').innerHTML=productList(m,$('which').value,6);
}
const col=['İşletme','Çeşit','Satışta','Stok dışı','Satışta %','Dönem %','İlk kez','Görünmedi'];
function row(i){
 const x=s(i),r=w(i),mine=i==m;
 const data=[num(x.v),num(x.a),num(x.o),pct(x.r),pct(r[6]),num(r[7]),num(r[9])];
 let subt=[mine?'Seçili işletme':'',x.n?flag(i):error(i)].filter(Boolean).join(' · ');
 return `<details class="merchant" data-id="${i}"><summary class="tabline ${mine?'own':''}"><span>${nm(i)}${subt?foot(enc(subt)):''}</span>${data.map((v,a)=>`<span><span class="lab">${col[a+1]}</span><b>${v}</b></span>`).join('')}</summary><div class="inside"></div></details>`;
}
function fill(row){
 const i=+row.dataset.id,slot=row.querySelector('.inside');
 if(!row.open||slot.hasChildNodes())return;
 slot.innerHTML=`<div class="rowhead">${i!=m?`<button data-pick="${i}">İşletmeyi incele</button>`:''}${comp.includes(i)&&known(m)?`<button data-side="${i}">${nm(m)} ile karşılaştır</button>`:''}</div>`+
 (s(i).n?text(enc(f[i].note)):text(enc(error(i))))+
 (s(i).n||w(i)[2]?move(i)+availability(i)+productList(i,'all',4):'');
}
function listing(){
 const filter=$('filter').value,order=$('order').value,query=norm($('search').value.trim());
 const use=i=>{
  const x=s(i),r=w(i);
  if(!norm(f[i].n).includes(query))return false;
  return ({all:true,inc:r[7]>0,gone:r[9]>0,out:r[10]>0,back:r[11]>0,unsure:x.u>0,none:!x.n})[filter];
 };
 const metric=i=>({var:s(i).v,av:s(i).r,rate:w(i)[6],out:s(i).o,new:w(i)[7],abc:0}[order]??-1);
 const group=pool.filter(use).sort((i,j)=>metric(j)-metric(i)||f[i].n.localeCompare(f[j].n,'tr'));
 $('guidance').innerHTML=`${group.length} diğer işletme · ${span(t)} · ${k?'250 g':'Tüm paketler'}. Seçili işletme ilk sırada kalır. Dönem yüzdesi stok bilgisi olan günleri kapsar. Çizgi, veri eksikliğini gösterir.`;
 $('rows').innerHTML=`<div class="tabline labels">${col.map(l=>'<span>'+l+'</span>').join('')}</div>`+row(m)+group.map(row).join('')+(group.length?'':text('Bu seçimde başka işletme yok.'));
 $('rows').querySelectorAll('details.merchant').forEach(d=>d.ontoggle=()=>fill(d));
}
function coverage(){
 const y=sector[t][k];
 $('coverage').innerHTML=`<h2>Kapsam · ${k?'250 g':'Tüm paketler'}</h2><p>${span(t)} · İki tarihte de ürün görülen ${y.covered} işletmede satıştaki ürün sayısı ${num(y.old)} → ${num(y.now)}. ${y.more} işletmede arttı, ${y.less} işletmede azaldı, ${y.same} işletmede aynı kaldı.</p><p>${dates(N)} kapanışında ${y.day} işletmede ${num(y.s)} ürün satışta, ${y.o} stok dışı, ${y.u} belirsiz. ${y.selling} işletmede en az bir ürün satışta. ${y.partial} işletmenin taraması kısmi.</p>${text(ids.length+' işletmeden '+ids.filter(i=>f[i].follow).length+' tanesi günlük izleniyor. '+ids.filter(i=>f[i].peers.length).length+' işletmenin benzer satıcısı var. Eksik gözlemler stok dışı sayılmadı.')}`;
}
function paint(reset=true){
 m=+$('firm').value;t=period();k=+$('size').value;a=N-t;
 cur=s(m);stat=w(m);
 $('pilot-link').href=$('pilot-link').dataset.base+'?no='+m;
 $('pdf-button').setAttribute('aria-label', f[m].n+' için seçili dönemin PDF raporunu indir');
 $('scope').options[0].disabled=!f[m].peers.length;
 if(!f[m].peers.length)$('scope').value='all';
 pool=$('scope').value=='near'?[...f[m].peers]:ids.filter(x=>x!=m);
 comp=pool.filter(known);
 let last=+$('against').value;
 $('against').innerHTML=opt(0,($('scope').value=='near'?'Benzer işletmeler':'Tüm işletmeler')+' ('+comp.length+')')+[...comp].sort((i,j)=>f[i].n.localeCompare(f[j].n,'tr')).map(i=>opt(i,f[i].n)).join('');
 if(!reset&&comp.includes(last))$('against').value=last;
 if(reset){$('which').value='all';$('search').value='';$('filter').value='all';$('order').value='var';$('k0').checked=true;}
 $('dates').textContent=span(t);
 if(reset){$('msearch').value=$('rsearch').value='';$('direction').value='all';$('msort').value='date';$('rsort').value='match'}summary();coverage();show(tabId,!reset);
}
function pick(i,home=false){
 $('firm').value=i;$('scope').value=f[i].peers.length?'near':'all';
 $('find').value='';$('results').hidden=true;paint();
 if(home)$('bas').scrollIntoView();
}
$('firm').innerHTML=ids.map(i=>opt(i,f[i].n)).join('');
$('firm').onchange=e=>pick(+e.target.value);
$('find').oninput=()=>{
 let q=norm($('find').value.trim()),ls=ids.filter(i=>norm(f[i].n+(i===104?' Punctum Coffee':'')).includes(q));
 $('results').hidden=!q;$('results').innerHTML=ls.length?ls.map(i=>`<button data-pick="${i}">${nm(i)}</button>`).join(''):text('İşletme bulunamadı.');
};
$('find').onkeydown=e=>{if(e.key=='Enter'&&!$('results').hidden)$('results').querySelector('button')?.click()};
$('app').addEventListener('click',e=>{
 let x=e.target.closest('button');if(!x)return;
 if(x.dataset.pick){tabId='home';pick(+x.dataset.pick,true)}
 if(x.dataset.tab){show(x.dataset.tab);if(!x.closest('nav'))document.querySelector('nav').scrollIntoView()}
 if(x.dataset.price){show('price');$('pseller').value=x.dataset.price;chooseSeller();document.querySelector('nav').scrollIntoView()}
 if(x.dataset.side){$('against').value=x.dataset.side;showCompare();$('compare').scrollIntoView()}
 if(x.dataset.both){$('size').value='0';paint()}
});
$('scope').onchange=$('size').onchange=()=>paint();
$('against').onchange=showCompare;$('which').onchange=showStory;
$('search').oninput=$('filter').onchange=$('order').onchange=listing;
document.querySelectorAll('[name=kind]').forEach(e=>e.onchange=showCompare);
document.querySelectorAll('[name=period]').forEach(e=>e.onchange=()=>paint(false));
for(const x of ['origin','pack','ptype'])$(x).onchange=priceTable;
$('pseller').onchange=chooseSeller;$('rsort').onchange=$('rsearch').oninput=rivals;
$('direction').onchange=$('msort').onchange=$('msearch').oninput=movements;
const params=new URLSearchParams(location.search);
const initial=Number(params.get('no'));
pick(ids.includes(initial)?initial:(ids.includes(123)?123:ids[0]));
$('app').hidden=false;
})();
