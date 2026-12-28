(() => {
  'use strict';
  const db = JSON.parse(document.getElementById('sector-data').textContent);
  const root = document.getElementById('sector'),
    $ = (id) => root.querySelector('#' + id),
    put = (id, s) => ($(id).innerHTML = s),
    txt = (id, s) => ($(id).textContent = s);
  const esc = (t) =>
    String(t ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const mf = (x, d = 2) =>
      Number(x).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }),
    num = (x) => mf(x, 0),
    tl = (x) => (x == null ? '—' : mf(x, Number.isInteger(x) ? 0 : 2) + ' TL'),
    magnitude = (x) =>
      Math.abs(x) > 0 && Math.abs(x) < 0.005
        ? Math.abs(x).toLocaleString('tr-TR', { maximumSignificantDigits: 2 })
        : mf(Math.abs(x)),
    pc = (x) => (x == null ? '—' : (x < 0 ? '−' : x > 0 ? '+' : '') + '%' + magnitude(x)),
    rate = (x) => '<span class="' + (x > 0 ? 'up' : x < 0 ? 'down' : '') + '">' + pc(x) + '</span>',
    change = (x) => (x == null ? 'ölçülemedi' : x === 0 ? 'değişmedi' : '%' + magnitude(x) + (x > 0 ? ' arttı' : ' düştü'));
  const datestr = (d, year = false) =>
      new Date(d + 'T12:00:00Z').toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
        year: year ? 'numeric' : undefined,
        timeZone: 'UTC',
      }),
    day = (d) => +d.slice(8),
    month = (k) => datestr(k + '-01').split(' ')[1];
  const short = (p) =>
    p.complete
      ? month(p.key)
      : (day(p.start) === day(p.end) ? day(p.end) : day(p.start) + '–' + day(p.end)) + ' ' + month(p.key);
  const dated = (key) => short(db.months[key]) + ' ' + key.slice(0, 4);
  const span = (a, z) => datestr(a, a.slice(0, 4) !== z.slice(0, 4)) + ' – ' + datestr(z, true);
  const table = (head, body, c = '') =>
    '<table class="' +
    c +
    '"><thead><tr>' +
    head.map((t) => '<th scope="col">' + t + '</th>').join('') +
    '</tr></thead><tbody>' +
    body.map((row) => '<tr>' + row.map((t) => '<td>' + t + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>';
  const norm = (s) =>
    s
      .toLocaleLowerCase('tr')
      .replaceAll('ı', 'i')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  let selected,
    filtered = [],
    page = 0,
    limit = 18;
  const keys = Object.keys(db.months);
  function plot() {
    if(selected.gap){put('graph','<p>Eksik takvim günü nedeniyle aylık fiyat seyri karşılaştırılamıyor.</p>');return;}
    const p = selected,
      w = Math.max(277, $('graph').clientWidth),
      tiny = w < 560,
      h = tiny ? 158 : w < 820 ? 136 : 165,
      px = tiny ? 11 : 12,
      left = tiny ? 43 : 53,
      right = w - 22,
      top = 13,
      low = h - 26,
      arr = p.trend,
      scale = arr.flatMap((t) => t.slice(1));
    const hi = Math.ceil(Math.max(0.1, ...scale) * 10) / 10,
      lo = Math.floor(Math.min(0, ...scale) * 10) / 10;
    const y = (v) => top + ((hi - v) / (hi - lo)) * (low - top),
      x = (i) => left + ((right - left) * i) / Math.max(1, arr.length - 1);
    let svg =
      '<svg aria-label="Dönem başından itibaren fiyat değişimi. Genel ' +
      pc(p.general.pct) +
      ', 250 g ' +
      pc(p.small.pct) +
      '." role="img" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '">';
    const rows = [hi, 0];
    if (lo < 0 && Math.abs(y(0) - y(lo)) > 16) rows.push(lo);
    if (y(0) - y(hi) > 80) rows.push(hi / 2);
    for (let v of rows)
      svg +=
        '<line x1="' +
        left +
        '" y1="' +
        y(v) +
        '" x2="' +
        right +
        '" y2="' +
        y(v) +
        '" stroke="' +
        (v === 0 ? '#94aaa6' : '#d5dddb') +
        '"/><text font-size="' +
        px +
        '" fill="#526665" x="' +
        (left - 8) +
        '" y="' +
        (y(v) + 4) +
        '" text-anchor="end">' +
        (v < 0 ? '−' : '') +
        '%' +
        mf(Math.abs(v), v === 0 ? 0 : 2) +
        '</text>';
    let count = tiny ? 3 : 5;
    for (let i of new Set(
      Array.from({ length: count + 1 }, (_, j) => Math.round(((arr.length - 1) * j) / count)),
    )) {
      let d = arr[i][0];
      svg +=
        '<text x="' +
        x(i) +
        '" y="' +
        (h - 5) +
        '" font-size="' +
        px +
        '" text-anchor="middle" fill="#536765">' +
        day(d) +
        ' ' +
        month(d.slice(0, 7)).slice(0, 3) +
        '</text>';
    }
    for (let j of [1, 2]) {
      const col = j === 1 ? '#006658' : '#984423';
      svg +=
        '<polyline fill="none" points="' +
        arr.map((r, i) => x(i) + ',' + y(r[j])).join(' ') +
        '" stroke="' +
        col +
        '" stroke-width="2.4" stroke-linejoin="round" ' +
        (j === 2 ? 'stroke-dasharray="7 4"' : '') +
        '/>';
      svg += '<circle cx="' + right + '" cy="' + y(arr.at(-1)[j]) + '" fill="' + col + '" r="3.4"/>';
    }
    put('graph', svg + '</svg>');
  }
  function show(key) {
    selected = db.months[key];
    const p = selected,
      g = p.general,
      s = p.small,
      u = p.stock,
      m = p.origin,
      co = u.common;
    root
      .querySelectorAll('[data-key]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === key)));
    txt(
      'period',
      dated(p.key) +
        ' · ' +
        (p.complete ? 'Aylık rapor' : p.base === p.start ? 'İlk gözlem dönemi' : 'Ara rapor'),
    );
    txt('title', 'Kahve fiyatları ' + change(g.pct));
    const spread = s.pct - g.pct;
    const note =
      p.gap?'':Math.abs(spread) < 0.005
        ? '250 g paketlerin seyri genel fiyatlarla aynıydı.'
        : '250 g paketlerde değişim genel oranın ' +
          magnitude(spread) +
          ' puan ' +
          (spread > 0 ? 'üzerinde' : 'altında') +
          ' kaldı.';
    txt(
      'lead',
      p.gap?'Eksik gün nedeniyle bu ayın fiyat değişimi hesaplanmadı. Kapanış stoku ve menşe bilgileri geçerlidir.':'Fiyatlar ' +
        g.up +
        ' satıcıda arttı, ' +
        g.down +
        ' satıcıda düştü, ' +
        g.same +
        ' satıcıda net değişim olmadı. ' +
        note,
    );
    put(
      'stats',
      [
        [g, 'Genel değişim'],
        [s, '250 g paketler'],
      ]
        .map(
          ([z, label]) =>
            '<section><b>' +
            label +
            '</b><strong>' +
            pc(z.pct) +
            '</strong><small>' +
            z.total +
            ' satıcı karşılaştırıldı</small></section>',
        )
        .join(''),
    );
    put(
      'caveat',
      (g.flag
        ? '<b>' +
          p.flagSellers +
          ' satıcıdaki ' +
          g.flag +
          ' olağandışı hareketi ayırınca genel değişim ' +
          pc(g.clean) +
          ' oluyor.</b> '
        : '') +
        '<span>' +
        span(p.base, p.end) +
        ' · Stokta olan, fiyatı doğrulanmış çevrimiçi teklifler.</span>',
    );
    plot();
    const highest = p.trend.reduce((a, t) => (a[1] >= t[1] ? a : t)),
      lowest = p.trend.reduce((a, t) => (a[1] <= t[1] ? a : t));
    txt(
      'reading',
      p.gap ? 'Eksik veri: dönem karşılaştırması yok.' : highest[1] === lowest[1]
        ? 'Dönem boyunca genel endeks değişmedi.'
        : highest[0] === p.end
          ? 'Genel fiyat artışı dönem sonunda en yüksek düzeyine ulaştı.'
          : highest[1] > 0
            ? 'Genel artış ' +
              datestr(highest[0]) +
              ' günü ' +
              pc(highest[1]) +
              ' ile en yüksek düzeyine ulaştı. Dönem sonunda ' +
              pc(g.pct) +
              ' oldu.'
            : 'En düşük seviye ' +
              datestr(lowest[0]) +
              ' günü görüldü. Dönem sonundaki değişim ' +
              pc(g.pct) +
              ' oldu.',
    );
    const rank = (f, a) => p.rows.filter((r) => r[f] * a > 0).sort((r, t) => a * (t[f] - r[f]));
    const ups = rank('v', 1),
      downs = rank('v', -1),
      first = [...ups.slice(0, 2), ...downs.slice(0, 2)];
    put(
      'leaders',
      !first.length
        ? (p.gap?'<p>Eksik gün nedeniyle aylık karşılaştırma yok.</p>':'<p>Karşılaştırılabilen satıcılarda net fiyat değişimi yok.</p>')
        : table(
            ['İşletme / marka', 'Gün', 'Genel', 'Aşırı değişimler hariç'],
            first.map((r) => [esc(r.name), r.d + '/' + p.days, rate(r.v), rate(r.s)]),
          ),
    );
    const diff = first.find((r) => r.flag && r.s != null && Math.abs(r.v - r.s) > 0.005);
    txt(
      'warning',
      diff
        ? diff.name +
            ' için ' +
            diff.flag +
            ' olağandışı hareket var. ' +
            (diff.id === 177 && p.olwen
              ? 'Önce 250 g ile aynı fiyata listelenen 1 kg paketlerin artışı teyit gerektiriyor.'
              : 'Son sütunda bunlar ayrıldı. Sıralama genel değişime göre yapıldı.')
        : 'Son sütunda olağandışı hareketler ayrıldı. ' +
            g.full +
            ' satıcıda dönemin her günü karşılaştırılabildi.',
    );
    txt('originHead', datestr(p.end) + ' · En çok ürün görülen dört ülke');
    put(
      'origin',
      table(
        ['Ülke', 'Ürün', 'Satıcı', 'Ortanca fiyat'],
        m.ulkeler.slice(0, 4).map((r) => [esc(r.ad), r.adet, r.satici, tl(r.fiyat)]),
      ),
    );
    txt(
      'originNote',
      num(m.tek) +
        ' tek paketin ortanca fiyatı ' +
        tl(m.fiyat) +
        '. ' +
        num(m.belirli) +
        ' üründe tek ülke adı görüldü. Harmanlar ülke sıralamasına girmedi.' +
        (m.dilUrun ? ' Fuga Coffee’de stoktaki ' + m.dilUrun + ' ürünün dil eşleri ayrıldı.' : ''),
    );
    txt('stockDate', span(p.base, p.end));
    const a = u.opening,
      b = u.closing;
    put(
      'stock',
      [
        [num(b.products), 'Katalogdaki ürün', num(a.products) + ' üründen'],
        [num(b.stock), 'Stokta görünen', num(a.stock) + ' üründen'],
        [num(u.newName), 'Yeni görülen ürün adı', num(u.newNameSeller) + ' ad yeni izlenen satıcılarda'],
        [num(u.missingName), 'Görünmeyen ürün adı', 'Son yedi gün'],
      ]
        .map(
          ([n, title, sub], i) =>
            '<div class="number">' +
            title +
            '<b>' +
            n +
            '</b><small>' +
            (i < 2 ? 'Önce ' + sub.split(' ')[0] : sub) +
            '</small></div>',
        )
        .join(''),
    );
    const delta = b.stock - a.stock,
      common = co.closing.stock - co.opening.stock;
    const countChange = (x) => (x === 0 ? 'değişmedi' : num(Math.abs(x)) + (x > 0 ? ' arttı' : ' azaldı'));
    txt(
      'inventory',
      'Stokta görünen ürün sayısı toplamda ' +
        countChange(delta) +
        '. Her iki tarihte de izlenen ' +
        co.sellers +
        ' satıcıda ise ' +
        countChange(common) +
        ' (' +
        num(co.opening.stock) +
        ' → ' +
        num(co.closing.stock) +
        ').',
    );
    txt(
      'inventoryNote',
      (m.tumDilUrun ? 'Fuga Coffee’de iki dilde görülen ' + m.tumDilUrun + ' ürün birer kez sayıldı. ' : '') +
        'Bir ürünün yedi gün görünmemesi, satıştan kaldırıldığını doğrulamaz.',
    );
    txt(
      'paper',
      'Kapsam · ' +
        g.full +
        ' satıcıda her gün karşılaştırma yapılabildi. “Aşırı değişimler hariç” sütununda, aynı paketin iki ardışık gündeki yüksek fiyatı düşük fiyatın iki katını aşıyorsa o hareket hesap dışında tutuldu. Ürün ve menşe sayımlarında doğrulanmış dil tekrarları çıkarıldı. Fiyat değişimleri yayımlanan endekse aittir.',
    );
    txt(
      'market',
      datestr(p.end, true) +
        ' tarihinde ' +
        num(m.secenek) +
        ' stoklu seçenek ' +
        num(m.toplam) +
        ' ürüne ait. Ülke adı doğrudan ürün veya seçenek adından alındı. Aynı satıcıdaki öğütme seçenekleri tek ürün sayıldı. Listede her ülke için ortadaki ürün fiyatı gösterilir. Ürünler aylar arasında değişebilir.',
    );
    put(
      'country',
      table(
        ['Ülke / grup', 'Ürün', 'Satıcı', 'Ortanca TL'],
        [...m.ulkeler, ...m.diger].map((t) => [esc(t.ad), t.adet, t.satici, tl(t.fiyat)]),
      ),
    );
    txt(
      'assort',
      u.new +
        ' ürün kaydı ilk kez görüldü. Aynı satıcıdaki ad tekrarları ayrıldığında ' +
        u.newName +
        ' farklı ad kaldı. ' +
        u.missingName +
        ' ad aynı satıcının başka ürünleri görünürken son yedi gün boyunca görülmedi. ' +
        u.lostSeller +
        ' ürünün satıcısı son gün ölçülemedi. ' +
        u.unconfirmed +
        ' üründe görünmeme süresi veya satıcı verisi yeterli değildi.',
    );
    $('productSearch').value = '';
    $('productFilter').value = 'new';
    refreshProducts();
    put(
      'examples',
      '<p class="mini">Kapanışta ' +
        num(b.out) +
        ' ürün tükenmiş göründü, ' +
        num(b.unknown) +
        ' ürünün stok durumu belirlenemedi. Her iki günde izlenen ürünlerin ' +
        u.soldOut +
        ' tanesi tükendi, ' +
        u.restocked +
        ' tanesi yeniden stoka girdi. Tüm ürünleri aşağıdaki listeden inceleyebilirsiniz.</p>',
    );
    put(
      'info',
      '<p>' +
        p.rows.length +
        ' kayıtlı işletme veya marka var. ' +
        db.tracked +
        ' kayıt endekste izleniyor. Bu dönemde ' +
        g.total +
        ' kaydın fiyatı en az bir gün karşılaştırıldı. ' +
        g.full +
        ' kayıtta her gün karşılaştırma yapılabildi. Birden çok marka aynı mağazadan izlenebilir.</p><p>Genel değişim ve 250 g değişimi, ' +
        datestr(p.base, true) +
        ' kapanışından ' +
        datestr(p.end, true) +
        ' kapanışına kadar ölçüldü. Aynı satıcının aynı paketinde fiyat ve stok art arda iki gün doğrulanır. Önce aynı ürün ve gramajdaki seçenekler birleştirilir, ardından günlük fiyat oranları birbirine bağlanır. Eksik günlere tahmini fiyat konmaz.</p><p>Bir günün fiyatı diğerinin iki katını aşarsa bu hareketin sonuç üzerindeki etkisi ayrıca hesaplanır. İlk tabloda gün sayısı yayımlanmış genel seri içindir. Son sütun aynı işlemin olağandışı hareketler ayrılarak tekrarlanmasıdır. Bir satıcının fiyatı dönem içinde değişip ilk değerine dönebilir.</p><p>Etikette tek ülke adı görülenler o ülkede sayılır. Menşe fiyatları için setler ve çoklu paketler ayrılır. Ürünün farklı seçeneklerindeki fiyatların ortancası, ardından o gruptaki ürünlerin ortancası alınır. Farklı ürünlerin satış miktarları bilinmiyor. 30 Kasım 2026 öncesindeki gözlemler günlük arşive dayanıyor. Daha sonraki kayıtlarda fiyat ve stok teyit tarihleri de bulunuyor.</p><p>Ürün sayımında ekipman, set ve kahve dışı ' +
        db.offCount +
        ' kayıt ayrıldı. Fuga Coffee’nin Türkçe ve İngilizce sayfalarında aynı gün aynı paket, fiyat ve stokla görülen kahveleri stok ve menşe tablolarında birer kez saydık. Fiyat değişimleri yayımlanmış endekse aittir. Bir satıcının yeni görülmesi veya ürün adının değişmesi, o ürünün piyasaya yeni çıktığını göstermez. İkinci tarihte ürün sayısı değişen satıcılarda eksik tarama olasılığı vardır. Stok bölümü paketli ürün kimliklerini, fiyat endeksi eşleşen seçenekleri sayar.</p><p><a href="' +
        esc(db.source) +
        '" target="_blank" rel="noopener">İncelenen sürüm</a> · <a href="https://emretoros.github.io/turkiye-kahve-endeksi/endeks/yontem/" target="_blank" rel="noopener">Endeks yöntemi</a></p>',
    );
    txt('source', 'Çekirdek Bul · ' + datestr(p.end, true) + ' kapanışı · Çevrimiçi satış fiyatları');
    clearFilters();
  }

  function clearFilters() {
    $('search').value = '';
    $('pick').value = 'all';
    $('duration').value = 'all';
    filterRows();
  }
  function filterRows() {
    const p = selected,
      query = norm($('search').value.trim()),
      pick = $('pick').value,
      duration = $('duration').value;
    filtered = p.rows.filter(
      (r) =>
        norm(r.name + ' ' + r.id + (r.id === 104 ? ' Punctum Coffee' : '')).includes(query) &&
        {
          all: true,
          plus: r.v > 0,
          minus: r.v < 0,
          same: r.v === 0,
          unmatched: !r.d && r.tracked,
          outside: !r.tracked,
          flags: r.flag > 0,
        }[pick] &&
        { all: true, full: r.d === p.days, partial: r.d > 0 && r.d < p.days }[duration],
    );
    filtered.sort(
      (a, b) => (b.d > 0) - (a.d > 0) || Math.abs(b.v) - Math.abs(a.v) || a.name.localeCompare(b.name, 'tr'),
    );
    page = 0;
    draw();
  }
  function draw() {
    const d = selected.days,
      start = page * limit,
      chunk = filtered.slice(start, start + limit),
      total = filtered.length;
    txt(
      'tally',
      total +
        ' kayıt · ' +
        filtered.filter((x) => x.v > 0).length +
        ' arttı · ' +
        filtered.filter((x) => x.v < 0).length +
        ' düştü · ' +
        filtered.filter((x) => x.v === 0).length +
        ' net değişmedi · ' +
        filtered.filter((x) => x.v === null).length +
        ' karşılaştırılamadı',
    );
    put(
      'sell',
      table(
        ['İşletme / marka', 'Gün', 'Genel', '250 g', 'Aşırı değişimler hariç'],
        chunk.map((r) => [
          esc(r.name) + (r.d === 0 ? '<br><small>' + esc(r.status) + '</small>' : ''),
          r.d ? r.d + '/' + d : '—',
          rate(r.v),
          rate(r.u),
          rate(r.s),
        ]),
        'many',
      ),
    );
    txt('position', total ? start + 1 + '–' + (start + chunk.length) + ' / ' + total : 'Kayıt yok');
    $('back').disabled = page === 0;
    $('next').disabled = start + limit >= total;
    $('download').disabled = total === 0;
  }
  function saveSelection() {
    const data = [
      [
        'Satıcı kimliği',
        'Satıcı',
        'Taban',
        'Kapanış',
        'Durum',
        'Gün',
        'Genel %',
        '250 g gün',
        '250 g %',
        'Aşırı değişimler hariç gün',
        'Aşırı değişimler hariç %',
        'Olağandışı seçenek hareketi',
      ],
      ...filtered.map((r) => [
        r.id,
        r.name,
        selected.base,
        selected.end,
        r.status,
        r.d,
        r.v,
        r.e,
        r.u,
        r.h,
        r.s,
        r.flag,
      ]),
    ];
    const str = data
      .map((line) =>
        line
          .map(
            (x) =>
              '"' +
              (x == null
                ? ''
                : typeof x === 'number'
                  ? String(x).replace('.', ',')
                  : String(x)
                      .replace(/^\s*[=+@-]/, (v) => "'" + v)
                      .replaceAll('"', '""')) +
              '"',
          )
          .join(';'),
      )
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + str], { type: 'text/csv;charset=utf-8' })),
      a = document.createElement('a');
    a.href = url;
    a.download = 'cekirdek-bul-' + selected.end + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  $('search').oninput = filterRows;
  $('pick').onchange = filterRows;
  $('duration').onchange = filterRows;
  $('reset').onclick = clearFilters;
  $('download').onclick = saveSelection;
  for (const k of ['back', 'next'])
    $(k).onclick = () => {
      page += k === 'back' ? -1 : 1;
      draw();
      $('tally').scrollIntoView();
    };
  root.querySelectorAll('[data-to]').forEach(
    (b) =>
      (b.onclick = () => {
        const x = $(b.dataset.to);
        x.open = true;
        x.scrollIntoView();
        x.querySelector('summary').focus({ preventScroll: true });
      }),
  );
  let productPage = 0,
    productRows = [];
  function refreshProducts() {
    const key = $('productFilter').value,
      q = norm($('productSearch').value.trim());
    productRows = selected.items.filter(
      (r) =>
        ({
          all: true,
          new: r[6],
          missing: r[7],
          sold: r[4] === 'Stokta' && r[5] === 'Tükendi',
          again: r[4] === 'Tükendi' && r[5] === 'Stokta',
          unread: r[8],
          open: r[5] === 'Stokta',
        })[key] && norm(r[0] + ' ' + r[1] + ' ' + r[9]).includes(q),
    );
    productPage = 0;
    drawProducts();
  }
  function drawProducts() {
    let start = productPage * 14,
      chunk = productRows.slice(start, start + 14);
    txt('productCount', num(productRows.length) + ' sonuç');
    put(
      'productList',
      table(
        ['Satıcı', 'Ürün', 'İlk kayıt', 'Son durum'],
        chunk.map((r) => [
          esc(r[0]),
          esc($('productFilter').value === 'new' ? r[9] : r[1]),
          datestr(r[2], r[2].slice(0, 4) !== selected.end.slice(0, 4)),
          esc(
            r[5] === 'Görülmedi'
              ? 'Son ' + datestr(r[3], r[3].slice(0, 4) !== selected.end.slice(0, 4))
              : r[5],
          ),
        ]),
        'examples many',
      ),
    );
    txt(
      'productPos',
      productRows.length
        ? start + 1 + '–' + (start + chunk.length) + ' / ' + num(productRows.length)
        : 'Kayıt yok',
    );
    $('pBack').disabled = productPage === 0;
    $('pNext').disabled = start + 14 >= productRows.length;
  }
  $('productSearch').oninput = refreshProducts;
  $('productFilter').onchange = refreshProducts;
  for (const k of ['pBack', 'pNext'])
    $(k).onclick = () => {
      productPage += k === 'pBack' ? -1 : 1;
      drawProducts();
      $('productCount').scrollIntoView();
    };
  const multipleYears = new Set(keys.map((k) => k.slice(0, 4))).size > 1;
  put(
    'months',
    keys
      .map(
        (k) =>
          '<button data-key="' +
          k +
          '" aria-label="' +
          dated(k) +
          '">' +
          (multipleYears ? dated(k) : short(db.months[k])) +
          '</button>',
      )
      .join(''),
  );
  $('months').onclick = (e) => {
    if (e.target.dataset.key) show(e.target.dataset.key);
  };
  $('print').onclick = () => window.print();
  show(keys.at(-1));
  window.addEventListener('resize', plot);
  document.fonts.ready.then(plot);
  if (window.ResizeObserver) new ResizeObserver(plot).observe($('graph'));
})();
