import {page} from './pdf.js';

const ink = [25, 47, 49];
const subtle = [66, 91, 92];
const green = [0, 101, 85];
const clay = [158, 57, 20];
const grey = [159, 178, 174];
const months = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
const number = new Intl.NumberFormat('tr-TR', {maximumFractionDigits: 2});
const fraction = new Intl.NumberFormat('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const fixed = n => fraction.format(Math.abs(n));
const money = n => (Number.isInteger(n) ? number : fraction).format(n) + ' TL';
const sign = n => n == null || Math.abs(n) < 1e-7 ? 0 : Math.sign(n);
const tone = n => sign(n) < 0 ? clay : sign(n) > 0 ? green : ink;
const amount = n => Math.abs(n) < .005 ? '%0,01’den az' : '%' + fixed(n);
const compact = n => !sign(n) || Math.abs(n) >= .005 ? rate(n) :
  (n > 0 ? '+' : '−') + '%0,01 altı';
const rate = n => n == null ? '—' : !sign(n) ? '%0' : (n < 0 ? '−' : '+') + amount(n);
const direction = n => n==null?'ölçülemedi':!sign(n) ? 'değişmedi' : amount(n) + (n < 0 ? ' düştü' : ' arttı');
const day = iso => Number(iso.slice(-2)) + ' ' + months[Number(iso.slice(5,7))-1];
const date = iso => day(iso) + ' ' + iso.slice(0, 4);
function interval(a, b) {
  if (a.slice(0,7) === b.slice(0,7)) return Number(a.slice(-2)) + '–' + date(b);
  return (a.slice(0,4) === b.slice(0,4) ? day(a) : date(a)) + ' – ' + date(b);
}

const cache = new WeakMap();
function groupIndex(P) {
  if (cache.has(P)) return cache.get(P);
  const bySeller = new Map(), byGroup = new Map();
  const warnings = new Set(P.warning);
  for (const [i, [seller, origin, grams, type, tl]] of P.cells.entries()) {
    const key = JSON.stringify([origin, grams, type]);
    const cell = {seller, origin, grams, type, key, cents: Math.round(100 * tl),
      mask: P.days[i], warning: warnings.has(i)};
    if (!byGroup.has(key)) byGroup.set(key, []);
    if (!bySeller.has(seller)) bySeller.set(seller, []);
    byGroup.get(key).push(cell);
    bySeller.get(seller).push(cell);
  }
  const index = {bySeller, byGroup};
  cache.set(P, index);
  return index;
}

// Same pack, country and type as the panel. A near match must also share
// a second observation in the six days before the closing date.
function products(P, id, size, near) {
  const ids = new Set((near ? P.nearpairs : P.pairs)
    .filter(row => row[0] === id && row[2] === size).map(row => row[1]));
  const {bySeller, byGroup} = groupIndex(P);
  const rows = [];
  for (const item of bySeller.get(id) ?? []) {
    if (size && item.grams !== 250) continue;
    const peers = byGroup.get(item.key).filter(p =>
      ids.has(p.seller) && (!near || (p.mask & item.mask & 63)));
    if (!peers.length) continue;
    // Round the reference to kuruş BEFORE calculating the percentage.
    const values = peers.map(p => p.cents).sort((a,b) => a-b);
    const n = values.length;
    const mid = Math.floor((values[n >> 1] + values[(n-1) >> 1] + 1) / 2);
    rows.push({...item, count: n, reference: mid / 100, gap: 100 * (item.cents - mid) / mid,
      warning: item.warning || peers.some(p => p.warning)});
  }
  return rows.sort((a,b) => Number(a.warning)-Number(b.warning) ||
    b.count-a.count || Math.abs(b.gap)-Math.abs(a.gap));
}

function stockSummary(data, firm, id, size, near) {
  const current = firm.s[size];
  const peers = (near ? firm.peers : data.ids).filter(i => i !== id &&
    data.f[i].compare && data.f[i].s[size].n != null);
  if (current.n == null || !firm.compare || !peers.length) return {rank: '—', median: null};
  const variety = peers.map(i => data.f[i].s[size].v).sort((a,b) => a-b);
  const rank = 1 + variety.filter(v => v > current.v).length;
  const n = peers.length;
  return {rank: rank + ' / ' + (n + 1), median: (variety[n >> 1] + variety[(n-1) >> 1]) / 2};
}

export function buildReport(data, id, size, period, scope) {
  const {f, days, N, sector, P, M} = data;
  if (!data.ids.includes(id) || ![0,1].includes(size) || !data.periods.includes(period) ||
      !['near', 'all'].includes(scope) || days.length !== N + 1) {
    throw new Error('İşletme, dönem veya karşılaştırma seçimi geçersiz.');
  }
  const near = scope === 'near';
  const label = near ? 'Benzer işletmeler' : 'Tüm işletmeler';
  const pack = size ? '250 g paketler' : 'Tüm paketler';
  const firm = f[id], stats = M.stats[id][size], current = firm.s[size];
  const [observed, change, , , last, risk, raw] = stats[period];
  const [market, small] = sector[period];
  const end = days[N], start = days[N-period];
  const example = (M.events[id] ?? []).find(e =>
    !e[7] && e[0] === last && e[0] > start && e[0] <= end && (!size || e[2] === 250));
  const [, , , gap, groups, , others] = P.stats.find(
    row => row[0] === id && row[1] === size && row[2] === Number(near));
  const rows = products(P, id, size, near);
  const {rank, median} = stockSummary(data,firm,id,size,near);

  const pdf = page();
  const text = (x,y,value,pt=11,bold=false,colour=ink,width=559-x) =>
    pdf.line(x,y,value,pt,bold,colour,width);
  const right = (x,y,value,width,pt=11,bold=false,colour=ink) =>
    pdf.line(x,y,value,pt,bold,colour,width,true);
  const title = (y,v) => text(36,y,v,15,true);
  const note = (y,v,c=subtle) => text(36,y,v,10.5,false,c);
  const heading = (x,y,v,w) => right(x,y,v,w,10,true,subtle);
  const rule = y => pdf.rule(y,ink,.8);
  text(36,41,'Çekirdek Bul',15,true);
  text(142,41,'Türkiye Kahve Endeksi',10,false,subtle,180);
  right(559,41,'İşletme raporu   ·   ' + date(end),226,10,false,subtle);
  rule(52);
  text(36,77,firm.n,19,true);
  text(36,96,interval(start,end) + '   /   ' + pack + '   /   ' + label,11,true,green);
  const prefix = observed && observed < period ? 'İzlenen ' + observed + ' günde ' : '';
  let leading = 'Türkiye genelinde fiyatlar ' + direction(market.pct);
  if (change != null) {
    leading = !sign(change) ? (prefix || 'Fiyatlarınızda ') + 'net değişim olmadı' :
      (prefix ? prefix + 'fiyatlarınız ' : 'Fiyatlarınız ') + direction(change);
  }
  text(36,127,leading,23,true);
  let context;
  if (gap != null) {
    const level = sign(gap) ? amount(gap) + (gap > 0 ? ' daha yüksek' : ' daha düşük') : 'aynı düzeyde';
    context = 'Ortak kahvelerde fiyatlarınız ' + others + (near ? ' benzer işletmeye' : ' satıcıya') +
      ' göre ' + level + '.';
  } else if (!firm.follow) context = 'İşletmeniz günlük izleme dışında. Aşağıdaki ulusal oranlar sektörün seyrini gösterir.';
  else if (!current.n) context = size && firm.s[0].n ? 'Son gün 250 g kaydı yok. Başka gramajlardaki ürünleriniz için tüm paketleri seçin.' :
    'Son gün doğrulanmış ürün kaydınız yok. Bu durum satış yapmadığınız anlamına gelmez.';
  else context = 'Seçilen grupta fiyatınızı karşılaştırabileceğimiz eşdeğer ürün bulunamadı.';
  text(36,148,context,12);
  const warning = market.gap ? 'Eksik takvim günü nedeniyle dönem fiyat değişimi hesaplanmadı.' : firm.note && firm.follow ? firm.note :
    risk ? 'Fiyatı iki kattan fazla değişen ' + risk + ' hareket işletme hesabının dışında kaldı.' :
    observed && observed < period ? 'Kalan ' + (period - observed) + ' gün için yeterli fiyat bilgisi yok.' :
    change == null && firm.follow ? 'Aynı ürünün art arda iki stoklu fiyatı olmadığından dönemin değişimi ölçülemedi.' :
    'Ulusal değişim, izlenen sitelerde iki gün üst üste stokta görülen aynı paketlere dayanır.';
  note(166,warning,firm.note || risk ? clay : subtle);
  rule(180);
  for (const [i,[caption,value,info]] of [
    ['Türkiye · Tüm paketler',market.pct, market.comp + ' satıcı'],
    ['Türkiye · 250 g paketler',small.pct,small.comp + ' satıcı'],
    ['İşletmeniz · ' + pack,change,observed ? observed + ' / ' + period + ' gün karşılaştırıldı' : 'Karşılaştırma yok']
  ].entries()) {
    const x = 36 + 179*i;
    text(x,201,caption,11,true,ink,165);
    text(x,224,rate(value),20,true,tone(value),165);
    text(x,241,info,10,false,subtle,165);
  }
  text(36,262,'Tüm paketlerde fiyatlar ' + market.up + ' satıcıda arttı, ' + market.down + ' satıcıda düştü. ' +
    (market.comp - market.up - market.down) + ' satıcıda net değişim olmadı.',11);
  rule(277);
  title(300,'Ortak kahvelerde fiyatlar');
  right(559,300, date(end),200,10,true,subtle);
  if (rows.length) {
    note(318,groups + ' grupta eşleşme var. Örneklerde fiyatınız diğer satıcıların ortanca fiyatıyla karşılaştırıldı.');
    text(36,338,'Menşe, gramaj ve tür',10,true,subtle,199);
    heading(318,338,'İşletmeniz',79);
    heading(405,338,'Ortanca',80);
    heading(493,338,'Fark',80);
    heading(559,338,'Satıcı',58);
    pdf.rule(345,grey);
    const second = rows.slice(1).filter(r => !r.warning && r.count >= 3)
      .sort((a,b) => Math.abs(b.gap) - Math.abs(a.gap))[0] ?? rows[1];
    [rows[0],second].filter(Boolean).forEach((row,i) => {
      const y = 360 + 19*i;
      const name = row.origin + ' · ' + number.format(row.grams) + ' g · ' + row.type;
      text(36,y,name,10.5,false,ink,198);
      right(318,y,money(row.cents/100),79);
      right(405,y,money(row.reference),80);
      right(493,y,rate(row.gap),80,11,true,tone(row.gap));
      right(559,y,row.count,56);
    });
  } else {
    text(36,325,'Fiyat kıyası için aynı menşe, paket boyu ve türde bir başka satıcının fiyatı gerekir.');
    if (near) text(36,345,'Daha geniş bir karşılaştırma için panelde tüm işletmeleri seçebilirsiniz.');
    else note(345,'Eşleşmeyen ürünler için fiyat farkı hesaplamadık.');
  }
  rule(394);
  title(417,'Fiyat değişim geçmişiniz');
  right(559,417,pack,180,10,true,subtle);
  text(36,438,'Dönem',10,true,subtle);
  heading(283,438,'Gözlem',58);
  heading(357,438,'Artış günü',67);
  heading(431,438,'Düşüş günü',67);
  heading(493,438,'Siz',57);
  heading(559,438,'Türkiye',59);
  pdf.rule(445,grey);
  for (const [i,t] of data.periods.entries()) {
    const [n,net,up,down] = stats[t];
    const y = 460 + i*18, active = t === period;
    const colour = active ? green : ink;
    text(36,y, interval(days[N-t],end),10.5,active,colour,182);
    right(283,y,n ? n + ' / ' + t : '—',58,10.5,active,colour);
    right(357,y,n ? up : '—',67,10.5,active,colour);
    right(431,y,n ? down : '—',67,10.5,active,colour);
    right(493,y,compact(net),57,10.5,active,colour);
    right(559,y,compact(sector[t][size].pct),59,10.5,active,colour);
  }
  if (example) {
    const description = day(example[0]) + ' · ' + example[1];
    if (description.length > 64) {
      const half = Math.floor(description.length / 2);
      const before = description.lastIndexOf(' ',half);
      const after = description.indexOf(' ',half);
      const cut = before < 0 ? half : after === -1 || half-before < after-half ? before : after;
      text(36,529,description.slice(0,cut),9.5,false,subtle,365);
      text(36,542,description.slice(cut).trim(),9.5,false,subtle,365);
    } else text(36,538,description,10.5,false,subtle,365);
    right(559,538,money(example[4]) + ' → ' + money(example[5]),153,10.5,true);
  } else note(538,'Gözlem sütunu, fiyatı önceki günle karşılaştırabildiğimiz gün sayısını gösterir.');
  rule(552);
  title(575,'Çeşit ve stok');
  right(559,575,date(end),155,10,true,subtle);
  const available = current.n != null;
  const values = [
    ['Satışta ürün',current.a],['Çeşit',current.v],['Çeşit sırası',rank],
    ['Satışta olanların oranı',current.r == null ? null : '%' + number.format(current.r)]
  ];
  values.forEach(([caption,value],i) => {
    const x = 36 + 128*i;
    text(x,596,caption,10.5,true,subtle,126);
    text(x,619,available && value != null ? value : '—',17,true,ink,126);
  });
  if (available) {
    const detail = [current.o ? current.o + ' ürün stok dışında.' : '',
      current.u ? current.u + ' ürünün stoku belirsiz.' : ''].filter(Boolean).join(' ');
    text(36,641,(detail || 'Görülen tüm ürünler stokta.') +
      (median == null ? '' : ' Diğer işletmelerin ortanca çeşit sayısı ' + number.format(median) + '.'),11);
    note(658,'Oran yalnızca stoku bilinen ürünleri kapsar. Sıralamada en çok çeşidi satışta olan işletme ilk sıradadır.');
  } else text(36,644,'Kapanış günü bu seçimde doğrulanmış bir stok kaydı yok.');
  rule(675);
  title(698,'Kapsam');
  note(717,'Çevrimiçi satış fiyatlarını izliyoruz. Benzer kahvelerin niteliği farklı olabilir. Satış miktarı ve ciro ölçülmüyor.');
  note(734,'Fiyat konumunuz için ortak ürünlerdeki fiyat farklarının ortancasını aldık. Çeşit sırasındaki işletmeler değişebilir.');
  note(751,'Stok oranı son güne aittir. Aynı kahvenin farklı gramajları tek çeşit sayılır. Çizgi, veri olmadığını gösterir.');
  const warningLine = risk ? risk + ' olağandışı hareket de katıldığında işletmenizin fiyat değişimi ' + rate(raw) + ' oluyor.' :
    rows.some(r => r.warning) ? 'Bazı ürünlerde en pahalı seçeneğin fiyatı en düşük fiyatın iki katını aşıyor.' :
    market.extreme ? 'İki katı aşan hareketler hariç ulusal değişim tüm paketlerde ' + rate(market.other) + ', 250 g paketlerde ' + rate(small.other) + '.' :
    'Bazı satıcıların ürün listesinin yalnızca bir bölümüne erişilebildi. Eksik kayıtlar stok dışı sayılmadı.';
  note(768,warningLine,risk || rows.some(r => r.warning) ? clay : subtle);
  rule(787);
  text(36,806, 'Çekirdek Bul   /   ' + firm.n,9.5,true,subtle,350);
  right(559,806, 'Kayıt ' + id + '   ·   ' + date(end),166,9.5,false,subtle);
  return pdf.bytes();
}

export async function downloadReport(data, id, size, period, scope) {
  const body = buildReport(data, id, size, period, scope);
  const blob = new Blob([body], {type:'application/pdf'});
  const name = data.f[id].n.toLocaleLowerCase('tr-TR').replaceAll('ı','i').normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const filename = [name || 'isletme', id, data.days[data.N], period+'-gun',
    size ? '250g' : 'tum-paketler', scope === 'near' ? 'benzer' : 'piyasa'].join('-') + '.pdf';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return {filename, size: blob.size};
}
