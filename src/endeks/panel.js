'use strict';
const $=id=>document.getElementById(id), D=JSON.parse($('raw').textContent), info=JSON.parse($('added').textContent);
const summaries=JSON.parse($('summaries').textContent), latest=D.tarihler.length-1, series=D.seriler, keys=['100','200','250','500','1000','diger','genel'];
const tracked=Object.keys(D.saticilar).length;
const F=new Intl.NumberFormat('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2});
const price=x=>x.toLocaleString('tr-TR',{maximumFractionDigits:2})+' TL';
const sign=x=>x>0?'+':x<0?'−':'', percent=x=>x==null?'—':sign(x)+'%'+(x&&Math.abs(x)<.005?Math.abs(x).toLocaleString('tr-TR',{maximumSignificantDigits:2}):F.format(Math.abs(x)));
const tone=x=>x>0?'positive':x<0?'negative':'',set=(id,str)=>$(id).textContent=str;
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const norm=x=>x.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('ı','i').trim();
const fd=(i,abbr=false)=>new Date(D.tarihler[i]+'T12:00:00Z').toLocaleDateString('tr-TR',{day:'numeric',month:abbr?'short':'long',year:abbr?undefined:'numeric',timeZone:'UTC'});
const opts=new URLSearchParams(location.search);
let selected=keys.slice(0,6).includes(opts.get('paket'))?opts.get('paket'):'250', idxMode=false, n, A, page, filter, all, pos, yp, vectors;
const period=k=>series[k].donemler[n],label=k=>series[k].ad;
const num=x=>idxMode||A?.eksik?F.format(x):percent(x);
function place(){
 const i=+$('cursor').value,x=pos(i);
 $('rule').setAttribute('x1',x);$('rule').setAttribute('x2',x);
 $('readout').innerHTML='<b>'+fd(latest-n+i)+'</b>'+vectors.map((v,j)=>{let c=$('dot'+j);c.setAttribute('cx',x);c.setAttribute('cy',yp(v[i]));return '<span>'+(j?label(selected):'Genel')+' '+num(v[i])+'</span>'}).join('');
 $('cursor').setAttribute('aria-valuetext',$('readout').innerText);
}
function draw(){
 const w=$('trend').clientWidth,h=w<510?192:214,L=66,R=w-15,T=12,H=h-35;
 vectors=['genel',selected].map(k=>series[k].gunluk.slice(-n-1).map(r=>idxMode||period(k).eksik?r.endeks:100*(r.endeks/period(k).ilk-1)));
 const v=vectors.flat(),hi0=Math.max(...v),lo0=Math.min(...v),pad=(hi0-lo0)*.10||.1,hi=hi0+pad,lo=lo0-pad;
 const chartDates=D.tarihler.slice(-n-1).map(Date.parse), duration=chartDates.at(-1)-chartDates[0];
 pos=i=>L+(chartDates[i]-chartDates[0])*(R-L)/duration;yp=x=>T+(hi-x)*(H-T)/(hi-lo);
 let str='<svg role="img" aria-label="Genel ve '+label(selected)+' için günlük hareket" viewBox="0 0 '+w+' '+h+'">';
 const shownIndex=idxMode||A.eksik; const pivot=shownIndex?D.bazDeger:0;
 const ticks=hi0===lo0?[hi0]:[hi0,lo0,yp(pivot)<H-32&&yp(pivot)>T+32?pivot:(hi+lo)/2];
 ticks.forEach(t=>{str+='<path d="M'+L+' '+yp(t)+' H'+R+'" stroke="'+(t===pivot?'#94a69f':'#dae3de')+'"/><text text-anchor="end" x="'+(L-6)+'" y="'+(yp(t)+4)+'">'+(shownIndex?F.format(t):sign(t)+'%'+F.format(Math.abs(t)))+'</text>'});
 const ct=w<500?2:5;for(let j=0;j<=ct;j++){let k=Math.round(j*n/ct);str+='<text x="'+pos(k)+'" text-anchor="'+(j===0?'start':j===ct?'end':'middle')+'" y="'+(h-7)+'">'+fd(latest-n+k,true)+'</text>'}
 str+='<line id="rule" stroke="#889e94" stroke-dasharray="2 4" y1="'+T+'" y2="'+H+'"/>';
 vectors.forEach((y,j)=>{let color=j?'#a94424':'#006b56';str+='<path d="'+y.map((z,k)=>((k===0||D.yeniSeriler?.includes(D.tarihler[latest-n+k]))?'M':'L')+pos(k)+','+yp(z)).join(' ')+'" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none" '+(j?'stroke-dasharray="6 5"':'')+'/><circle id="dot'+j+'" r="4.3" stroke="white" fill="'+color+'"/>'});
 $('trend').innerHTML=str+'</svg>';
 $('keys').innerHTML='<span>Genel &nbsp;<b>'+num(vectors[0][n])+'</b></span><span>'+label(selected)+' &nbsp;<b>'+num(vectors[1][n])+'</b></span>';
 set('axis',(A.eksik?'Eksik gün nedeniyle bağımsız endeks serileri gösteriliyor. Yeni seri 100 tabanlı.':idxMode?'Endeks kendi seri tabanına göre gösteriliyor.':'Değişim seçilen dönemin ilk gününe göre hesaplandı.')+' Bir günü görmek için grafiğe dokunun veya kaydırıcıyı kullanın.');
 $('trend').onclick=e=>{const l=$('trend').getBoundingClientRect().left;const target=e.clientX-l; $('cursor').value=chartDates.reduce((j,_,i)=>Math.abs(pos(i)-target)<Math.abs(pos(j)-target)?i:j,0);place()};
 place();
}
function listing(){
 const val=norm($('q').value),sh=all.filter(r=>(!filter||filter===r[5])&&norm(r[1]).includes(val));
 page=Math.min(Math.max(0,page),Math.max(0,Math.ceil(sh.length/10)-1));
 const start=page*10,part=sh.slice(start,start+10);
 $('body').innerHTML=part.map(r=>'<tr><td><button class="merchant" data-shop="'+r[0]+'">'+esc(r[1])+' <span aria-hidden="true">›</span></button></td><td>'+r[2]+'</td>'+[r[3],r[4]].map(x=>'<td class="'+tone(x)+'">'+percent(x)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="4">Bu aramada satıcı bulunamadı.</td></tr>';
 set('range',part.length?(start+1)+'–'+(start+part.length)+' / '+sh.length+' satıcı':'0 satıcı');
 $('back').disabled=page===0;$('next').disabled=page*10+10>=sh.length;
 document.querySelectorAll('#filters button').forEach((b,i)=>b.setAttribute('aria-pressed',i===filter));
}
function rows(){
 const map=new Map(A.saticiVerisi.map(r=>[r[0],r])),sm=new Map(period(selected).saticiVerisi.map(r=>[r[0],r[2]]));
 all=Object.entries(D.saticilar).map(([id,name])=>{let r=map.get(+id),x=r?.[2]??null;return [+id,name,r?.[1]||0,x,sm.get(+id)??null,x===null?4:x>0?1:x<0?2:3]}).sort((a,b)=>(a[3]==null)-(b[3]==null)||Math.abs(b[3])-Math.abs(a[3])||a[1].localeCompare(b[1],'tr'));
 set('choose',label(selected));set('caption',summaries[n].range);
 $('filters').innerHTML=['Tümü','Arttı','Düştü','Net sabit','Eşleşmedi'].map((x,i)=>'<button data-filter="'+i+'">'+x+' <small>'+(i?all.filter(r=>r[5]===i).length:all.length)+'</small></button>').join('');
 listing();
}
function shop(id){
 const r=all.find(x=>x[0]===id),records=A.eksik?[]:info.events.filter(x=>x[0]>latest-n&&x[1]===id).reverse();
 set('shopDate',summaries[n].range);set('shopTitle',r[1]);
 const missing=A.eksik?'Dönem eksik gün içeriyor; fiyat karşılaştırması yapılamadı.':D.teyitsiz.includes(id)?'Satıcıya ait çevrimiçi mağaza henüz doğrulanmadı.':'Bu dönemde art arda iki gün aynı paketi stokta ve fiyatı doğrulanmış olarak göremedik.';
 set('shopText',r[3]===null?missing:r[2]+' gün karşılaştırıldı. Genel değişim '+percent(r[3])+'. '+(r[4]===null?label(selected)+' için eşleşme yok.':label(selected)+' için değişim '+percent(r[4])+'.'));
 const message=records.length?'Aynı kahvenin aynı fiyattan değişen seçeneklerini tek satırda gösterdik.':r[3]===null?'Bu satıcı dönem hesabına girmedi.':'Eşleşen paketlerin fiyatı değişmedi.';
 set('shopExtra',message);
 $('shopPrices').innerHTML=records.map(([i,m,p,g,c,name,y,x,count,flag])=>'<div class="event"><div><span class="note">'+fd(i)+' · '+g+' g'+(c>1?' toplam · '+c+' adet':'')+' · '+count+' seçenek'+(flag?' · Olağandışı fark':'')+'</span><br>'+esc(name)+'</div><div><b>'+price(y)+' → '+price(x)+'</b> <span class="'+tone(x-y)+'">'+percent(100*(x/y-1))+'</span></div></div>').join('');
 $('shop').showModal();$('shop').scrollTop=0;
}
function packageView(k){
 selected=k;
 $('detail').value=$('which').value=selected;
 document.querySelectorAll('[data-gram]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.gram===selected));
 document.querySelectorAll('a.method').forEach(a=>{const hash=a.hash;a.href='yontem/?gun='+(n===latest?'tum':n)+'&paket='+k+hash});
 draw();rows();
}

function render(t){
 n=t;A=period('genel');filter=page=0;$('q').value='';
 document.querySelectorAll('#dates button').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.period===n));
 const txt=summaries[n];
 set('when',txt.range);set('title',txt.headline.replace(/(\d) (kg|g)\b/g,'$1 $2'));set('lead',txt.lead);set('caution',txt.caution);
 $('story').innerHTML=txt.details.map(([a,x])=>'<p><strong>'+esc(a)+'</strong> '+esc(x)+'</p>').join('').replace(/(\d) (kg|g|TL)\b/g,'$1 $2');
 [A,period('250')].forEach((d,i)=>{set('p'+(i+1),percent(d.yuzde));$('p'+(i+1)).className=tone(d.yuzde);set('n'+(i+1),d.satici+' satıcı')});
 set('stamp',txt.range);
 const v=keys.map(k=>period(k).yuzde),max=Math.max(...v,0),min=Math.min(...v,0),scale=x=>100*(x-min)/(max-min||1),zero=scale(0);
 $('matrix').style.setProperty('--baseline',zero+'%');
 $('market').innerHTML=keys.map(k=>{
  const a=period(k),x=a.yuzde,p=scale(x),key=k==='genel'?label(k):'<button data-gram="'+k+'" aria-label="'+label(k)+' için günlük seyri göster">'+label(k)+'</button>';
  return '<tr><td>'+key+'</td><td><span class="rail" aria-hidden="true"><i style="left:'+Math.min(p,zero)+'%;width:'+Math.abs(p-zero)+'%;background:var('+(x>0?'--rust':'--leaf')+')"></i></span></td><td class="amt '+tone(x)+'">'+percent(x)+'</td><td>'+F.format(a.son)+'</td><td>'+a.satici+'</td><td class="wide">'+(k==='genel'||a.puan==null?'—':sign(a.puan)+F.format(Math.abs(a.puan))+' puan')+'</td></tr>'}).join('');

 const missing=tracked-D.teyitsiz.length-A.satici;
 set('periodnote',A.eksik?'Eksik takvim günü nedeniyle bu dönem için fiyat karşılaştırması yok.':'Takipteki '+tracked+' satıcıdan '+A.satici+' satıcının fiyatlarını karşılaştırdık.'
  +(missing?' '+missing+' satıcıda aynı paketi iki gün üst üste doğrulayamadık.':'')
  +(D.teyitsiz.length?' '+D.teyitsiz.length+' satıcının mağaza bilgisi teyit bekliyor.':''));
 set('risknote',txt.risk);
 $('scope').innerHTML=['genel',...keys.slice(0,6)].map(k=>{let d=period(k);return '<tr><td>'+label(k)+'</td><td>'+percent(d.yuzde)+'</td><td>'+percent(d.haric)+'</td></tr>'}).join('');
 set('dist',txt.distribution);
 $('cursor').max=n;$('cursor').value=n;packageView(selected);
}
$('detail').onchange=$('which').onchange=e=>packageView(e.target.value);
$('market').onclick=e=>{const el=e.target.closest('[data-gram]');if(el){packageView(el.dataset.gram);$('seyir').scrollIntoView({block:'start'});$('detail').focus({preventScroll:true})}};
$('level').onchange=e=>{idxMode=e.target.value==='index';draw()};
$('cursor').oninput=place;
$('dates').onclick=e=>{const k=e.target.dataset.period;if(k)render(+k)};
$('filters').onclick=e=>{const b=e.target.closest('[data-filter]');if(b){filter=+b.dataset.filter;page=0;$('q').value='';listing()}};
$('q').oninput=()=>{page=0;listing()};
$('back').onclick=()=>{page--;listing()};$('next').onclick=()=>{page++;listing()};
$('body').onclick=e=>{const el=e.target.closest('[data-shop]');if(el)shop(+el.dataset.shop)};
$('close').onclick=()=>$('shop').close();
$('shop').onclick=e=>{if(e.target!==$('shop'))return;const r=$('shop').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('shop').close()};
const requested=opts.get('gun')==='tum'?latest:Number(opts.get('gun'));
window.addEventListener('resize',draw);render(Object.hasOwn(summaries,requested)?requested:15);document.fonts.ready.then(draw);
