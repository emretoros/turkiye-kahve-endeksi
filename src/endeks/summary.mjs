// Aynı kapanıştan hem panel metinlerini hem yöntem sayfasını üret.
const formatter = new Intl.DateTimeFormat('tr-TR', {
  year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
});
export const dateText = iso => formatter.format(new Date(iso + 'T00:00:00Z'));
export const count = n => n.toLocaleString('tr-TR');
export const decimal = n => n==null?'—':n.toLocaleString('tr-TR', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const magnitude = n => Math.abs(n) > 0 && Math.abs(n) < 0.005
  ? Math.abs(n).toLocaleString('tr-TR', { maximumSignificantDigits: 2 })
  : decimal(Math.abs(n));
export const signed = n => n==null?'—':(n > 0 ? '+' : n < 0 ? '−' : '') + '%' + magnitude(n);
const change = n => n === 0 ? 'değişmedi' : `%${magnitude(n)} ${n > 0 ? 'arttı' : 'düştü'}`;

export function range(report, days) {
  const start = report.tarihler.at(-days - 1);
  const end = report.son;
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${Number(start.slice(8))}–${dateText(end)}`;
  }
  const from = start.slice(0, 4) === end.slice(0, 4)
    ? dateText(start).replace(/ \d{4}$/, '') : dateText(start);
  return `${from} – ${dateText(end)}`;
}

export const windows = report => [7, 15, 30, report.tarihler.length - 1];

// Bir fiyat hareketi, aynı fiyattan aynı fiyata geçen birden fazla seçenek içerebilir.
function anomalies(report, days, events) {
  const stores = new Map();
  const products = new Set();
  let total = 0;
  const first = report.tarihler.length - days;
  for (const [day, seller, product, , , , , , options, flagged] of events) {
    if (day < first || !flagged) continue;
    products.add(`${seller}/${product}`);
    stores.set(seller, (stores.get(seller) || 0) + options);
    total += options;
  }
  const general = report.seriler.genel.donemler[days];
  if (total !== general.inceleme) {
    throw new Error(`${days} günlük olağandışı hareket sayısı doğrulanamadı.`);
  }
  if (!total) return { caution: '', distribution: '', risk: 'Bu dönemde olağandışı bir fiyat değişimi görmedik.' };

  const owners = [...stores].sort((a, b) => b[1] - a[1]);
  const source = owners.length === 1
    ? `${report.saticilar[owners[0][0]]} mağazasının` : `${owners.length} satıcının`;
  const risk = `${source} ${products.size} kahvesinde ${count(total)} olağandışı fiyat değişimi gördük.`;
  const effect = general.yuzde * general.haric < 0
    ? `Bu kayıtları ayırınca genel ${general.yuzde > 0 ? 'artış' : 'düşüş'} %${magnitude(general.haric)} ${general.haric > 0 ? 'artışa' : 'düşüşe'} dönüyor.`
    : `Bu kayıtları ayırınca genel değişim ${signed(general.haric)} oluyor.`;
  return {
    caution: `${risk} ${effect}`,
    risk: `${risk} Genel değişim bu kayıtlarla ${signed(general.yuzde)}, bu kayıtlar olmadan ${signed(general.haric)}.`,
    distribution: owners.map(([id, n]) => `${report.saticilar[id]} · ${count(n)} değişim`).join('  /  '),
  };
}

// Satıcı ayrıntısında ürünün özgün adı kalır. Dar özet alanında paket boyunu
// yalnızca bir kez, eşleşen seçeneğin doğrulanmış toplam ağırlığıyla göster.
function shortLabel(seller, name, grams) {
  const product = name
    .replace(/\s+\d+(?:[.,]\d+)?\s*(?:g|gr|gram|kg)\.?$/iu, '')
    .replace(/\s+(?:yöresel\s+)?kahve$/iu, '')
    .replace(/\s+\(çekirdek\)$/iu, '')
    .trim() || name;
  const brand = seller.split(' / ').at(-1);
  const shop = brand !== seller && product.startsWith(brand + ' ')
    ? seller.slice(0, -brand.length - 3) : seller;
  const brief = product.length > 54 ? product.slice(0, 54).replace(/\s+\S*$/, '') + '…' : product;
  return `${shop} · ${brief} (${count(grams)} g)`;
}

function latestChanges(report, events) {
  const last = report.tarihler.length - 1;
  const today = events.filter(e => e[0] === last);
  const daily = report.seriler.genel.gunluk[last];
  if(daily.degisim===null) return [dateText(report.son),'Yeni seri başlangıcı; önceki takvim günü eksik olduğundan günlük fiyat değişimi hesaplanmadı.'];
  const coverage = `${daily.satici} satıcıda ${count(daily.cift)} seçeneği karşılaştırdık.`;
  if (!today.length) return [range(report, 1), `${coverage} Hiçbirinde fiyat değişmedi.`];
  if (today.length === 1) {
    const [, seller, , grams, , name, from, to, options] = today[0];
    const label = shortLabel(report.saticilar[seller], name, grams);
    const other = daily.cift - options;
    const prices = `${count(from)} TL → ${count(to)} TL`;
    return [range(report, 1), `${label}, ${prices}.`
      + (options > 1 ? ` Aynı değişimi ${count(options)} seçenekte gördük.` : '')
      + (other ? ` Diğer ${count(other)} seçeneğin fiyatı değişmedi.` : '')];
  }
  const stores = new Set(today.map(e => e[1]));
  return [range(report, 1), `${coverage} ${stores.size} satıcıda ${count(daily.hareket)} seçeneğin fiyatı değişti.`];
}

function spread({ artan, dusen }) {
  if (!artan && !dusen) return 'Satıcıların hiçbirinde net değişim olmadı.';
  if (!artan) return `${dusen} satıcıda fiyatlar düştü. Hiçbir satıcıda net artış olmadı.`;
  if (!dusen) return `${artan} satıcıda fiyatlar arttı. Hiçbir satıcıda net düşüş olmadı.`;
  return `${artan} satıcıda fiyatlar arttı, ${dusen} satıcıda düştü.`;
}

export function summarize(report, events, days) {
  const series = report.seriler;
  const general = series.genel.donemler[days];
  const small = series['250'].donemler[days];
  if(general.eksik) return {range:range(report,days),headline:'Bu dönemde fiyat değişimi hesaplanamıyor',
    lead:'Eksik veri: '+report.eksikGunler.filter(d=>d>=report.tarihler.at(-days-1)).map(dateText).join(', ')+
      '. Yeni seri '+dateText(report.yeniSeriler.at(-1))+' tarihinde 100 ile başladı. Katalog güncel.',
    details:[latestChanges(report,events)],caution:'Eksik günler doldurulmadı; iki seri arasında fiyat değişimi hesaplanmadı.',
    risk:'Bu süre için karşılaştırma yok.',distribution:''};
  const packages = Object.keys(series).filter(key => key !== 'genel')
    .map(key => ({ key, name: series[key].ad, ...series[key].donemler[days] }));
  const driver = packages.toSorted((a, b) => Math.abs(b.puan) - Math.abs(a.puan))[0];
  const other = packages.filter(p => p.key !== driver.key && p.key !== '250')
    .sort((a, b) => Math.abs(b.yuzde) - Math.abs(a.yuzde))[0];
  const subject = item => item.key === 'diger' ? 'Diğer gramajlarda fiyatlar' : `${item.name} paketlerde fiyatlar`;
  const points = `${magnitude(driver.puan)} puan`;
  const share = driver.puan / general.yuzde;
  const impact = share > 0 && share <= 1
    ? `Genel ${driver.puan > 0 ? 'artışın' : 'düşüşün'} ${points}ı bu paketlerden geldi.`
    : `Bu paketler genel değişimi ${points} ${driver.puan > 0 ? 'yukarı' : 'aşağı'} çekti.`;

  const flat = general.yuzde === 0 && packages.every(p => p.yuzde === 0);
  const headline = flat ? 'Kahve fiyatları dönem sonunda aynı düzeyde'
    : `${subject(driver)} ${change(driver.yuzde)}`;
  const lead = flat ? spread(general) : `${impact} ${spread(general)}`;
  const details = [
    ['250 g paketler', spread(small) + (small.sabit && small.sabit !== small.satici ? ` ${small.sabit} satıcıda net değişim olmadı.` : '')],
    [`${other.name} · ${signed(other.yuzde)}`, `Bu grupta ${other.satici} satıcıyı karşılaştırdık. ${spread(other)}`],
    latestChanges(report, events),
  ];
  return { range: range(report, days), headline, lead, details, ...anomalies(report, days, events) };
}
