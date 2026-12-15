(function (root) {
  // Türkçe ve ASCII satıcı etiketleri aynı görünsün. Başlıkları ve adresleri değiştirme.
  const normalize = value => String(value ?? '').normalize('NFKD').toLowerCase()
    .replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
  const positive = n => Number.isFinite(n) && n > 0;
  const selected = value => value != null && value !== '' && value !== 'any';
  const istanbulDay = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const byPrice = (a, b) => a.price - b.price || a.business.localeCompare(b.business, 'tr');
  const byUnit = (a, b) => a.price / a.grams - b.price / b.grams || byPrice(a, b);

  // TL/kg zaten yuvarlanmış olabilir. Paket fiyatını gramaja doğrudan böl.
  function pricePer100g(row) {
    if (!positive(row.price) || !positive(row.grams)) return null;
    const decimal = value => {
      const [digits, exponent = '0'] = String(value).split('e');
      return [BigInt(digits.replace('.', '')), Number(exponent) - (digits.split('.')[1]?.length || 0)];
    };
    const [price, p] = decimal(row.price);
    const [grams, g] = decimal(row.grams);
    const scale = p - g + 4;
    const numerator = price * 10n ** BigInt(Math.max(scale, 0));
    const denominator = grams * 10n ** BigInt(Math.max(-scale, 0));
    const cents = (2n * numerator + denominator) / (2n * denominator);
    const result = Number(String(cents) + 'e-2');
    return Number.isFinite(result) ? result : null;
  }

  // Katalogdaki sınıfa ek olarak satış seçeneğini de kontrol et. Örneğin
  // kahve başlığında satılan krema veya bir tadım seti çekirdek önerisi olamaz.
  function eligibleCoffee(row) {
    if (typeof row.product !== 'string' || row.mixedSet || row.isMixedSet) return false;
    const type = normalize(row.productType);
    if (!/^(tek koken|single origin|harman|blend|kahve urunu|kahve|aromali kahve|turk kahvesi|filtre kahve|espresso|cekirdek kahve)$/.test(type)) return false;
    const name = normalize(row.product);
    return name && !/\b(kapsul\w*|capsules?|nespresso|dolce gusto|pods?|drip bag|hazir|instant|granul|cozunebilir|soguk kahve|menengic|salep|matcha|cay|kakao|sicak cikolata|cappuccino|bitkisel kahve)\b/.test(name)
      && !/\b(set|seti|setleri|karma|bundle|gift|hediye\w*|abonelik\w*|deneme paketi|tadim paket\w*|tanisma paketi|kesif paketi|koli|kahve kutusu|box|dunya turu paketi|firsat paketi|blend paketi|ofis paketi)\b/.test(name)
      && !/\b(cerez|kirma|cikolatasi|pralin|cascara|powder|tozu|delikasi|kavrulmamis|yesil kahve)\b/.test(name)
      && !/\b(comandante|bialetti|cup|timemore|origami|acaia|barda\w*|sisesi|karistirici|coffee mill|decander|hario switch)\b/.test(name)
      && !/\b(krema|kahve kremasi|surup\w*|sirup\w*|ekipman\w*|ogutucu\w*|degirmen\w*|fincan\w*|termos\w*|kupa\w*|filtre kagidi|kahve makinesi yedek)\b/.test(name);
  }

  // Belirtilen öğütüm ve kavrum, genel menşe veya harman ipucundan öncelikli.
  // Birbirine ters etiketler varsa az sayıda sonuç kalsa da tercihi gevşetme.
  function fit(row, brew) {
    if (!selected(brew)) return [0, 'Fiyat ve stok aynı gün doğrulandı.'];
    const text = normalize(row.product + ' ' + row.productType);
    const turkish = /\b(turk kahvesi|turk kahve|turkish coffee|dibek|cezve)\b/.test(text);
    const espresso = /\bespresso\b/.test(text);
    const filter = /\b(filtre|filter|filte)\b/.test(text);
    const v60 = /\b(v ?60|pour over|dripper)\b/.test(text);
    const aero = /\baero ?press\b/.test(text);
    const french = /\bfrench ?press\b/.test(text);
    const moka = /\b(moka|mocha pot)\b/.test(text);
    const other = /\b(chemex|kalita|cupping|cold brew|sifon|syphon)\b/.test(text);
    const incompatible = [-1, ''];
    if ((turkish && brew !== 'turkish') || (v60 && brew !== 'v60') || (aero && brew !== 'aeropress')
      || (french && brew !== 'french') || (moka && brew !== 'moka') || (other && !v60 && !french)) return incompatible;
    if ((espresso && brew !== 'espresso') || (filter && !['v60', 'aeropress', 'french'].includes(brew))) return incompatible;
    if (brew === 'turkish' && turkish) return [5, 'Etiket cezvede demleme tercihinizle eşleşiyor.'];
    if (brew === 'v60' && v60) return [5, 'Etikette V60 veya elle demleme belirtilmiş.'];
    if (brew === 'aeropress' && aero) return [5, 'Etikette AeroPress belirtilmiş.'];
    if (brew === 'french' && french) return [5, 'Etikette French Press belirtilmiş.'];
    if (brew === 'moka' && moka) return [5, 'Etikette Moka Pot belirtilmiş.'];
    if (brew === 'espresso' && espresso) return [5, 'Etikette espresso belirtilmiş.'];
    if (filter) return brew === 'v60' ? [4, 'Filtre kahve olarak listelenmiş.'] : incompatible;
    if (/\b(ogutulmus|ogutum\w*|ogutme|makinesi|makinasi|ground)\b/.test(text)) return incompatible;
    if (/\b(tek koken|single origin)\b/.test(text) && ['v60', 'aeropress', 'french'].includes(brew)) {
      return [2, 'Tek kökenli kahve. Öğütümü satıcıdan kontrol edin.'];
    }
    if (/\b(blend|harman)\b/.test(text) && ['espresso', 'moka', 'french'].includes(brew)) {
      return [2, 'Harman kahve. Öğütümü satıcıdan kontrol edin.'];
    }
    return incompatible;
  }

  function brewScore(row, brew) {
    return fit(row, brew)[0];
  }

  function explain(row, prefs = {}) {
    return fit(row, prefs.brew)[1];
  }

  // Önce bütçeyi ve istenen gramajı uygula. Aynı kahvenin farklı paketleri
  // arasında en uygun etiket, eşitlikte daha iyi birim fiyat tercih edilir.
  function distinctOffers(matches, brew) {
    const candidates = matches.map(row => ({ row, score: brewScore(row, brew) }));
    candidates.sort((a, b) => b.score - a.score || byUnit(a.row, b.row));
    const names = new Set(), urls = new Set(), offers = [];
    for (const { row } of candidates) {
      let url;
      try { url = new URL(row.url); } catch { continue; }
      if (!['https:', 'http:'].includes(url.protocol)) continue;
      url.hash = '';
      for (const key of ['variant', 'vid', 'variation_id']) url.searchParams.delete(key);
      const title = row.product.split(' — ')[0].replace(/\b(?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:kg|kilo|gram|gr?|grm)\b(?:\s*[x×]\s*\d+)?/gi, ' ');
      const key = normalize(row.business) + '|' + normalize(title);
      if (names.has(key) || urls.has(url.href)) continue;
      names.add(key);
      urls.add(url.href);
      offers.push(row);
    }
    return offers.sort(byPrice);
  }

  function matchingProducts(rows, prefs = {}) {
    // Dünün verisini yeni tarama geciktiğinde bile güncel kabul etme.
    const day = prefs.verifiedOn === undefined ? istanbulDay.format(new Date()) : prefs.verifiedOn;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))
      || new Date(day).toISOString().slice(0, 10) !== day) return [];
    const origin = selected(prefs.origin) && normalize(prefs.origin);
    const matches = rows.filter(row =>
      row.stock === 'Stokta' && row.stockVerifiedAt === day && row.priceVerifiedAt === day
      && !row.stockStale && !row.priceStale && positive(row.price) && positive(row.grams)
      && typeof row.business === 'string' && row.business.trim() && row.url && eligibleCoffee(row)
      && (!origin || normalize(row.origin) === origin)
      && (!selected(prefs.grams) || row.grams === Number(prefs.grams))
      && (!selected(prefs.budget) || row.price <= Number(prefs.budget))
      && brewScore(row, prefs.brew) >= 0);
    return distinctOffers(matches, prefs.brew);
  }

  function chooseFive(sorted, prefs = {}) {
    if (sorted.length <= 5) return sorted.slice();
    // Paket fiyatı aralığını koru. Ara kartlarda önce yeni işletme,
    // sonra demleme eşleşmesi ve 100 g başına daha düşük tutar.
    const picked = [sorted[0], sorted[sorted.length - 1]];
    const businesses = new Set(picked.map(row => normalize(row.business)));
    const middle = sorted.slice(1, -1).map(row => ({ row, score: brewScore(row, prefs.brew) }));
    middle.sort((a, b) => b.score - a.score || byUnit(a.row, b.row));
    for (const unique of [true, false]) {
      for (const { row } of middle) {
        if (picked.length === 5) break;
        const key = normalize(row.business);
        if (picked.includes(row) || unique && businesses.has(key)) continue;
        picked.push(row);
        businesses.add(key);
      }
    }
    return picked.sort(byPrice);
  }

  function recommend(rows, prefs = {}) {
    const matches = matchingProducts(rows, prefs);
    return { matches, recommendations: chooseFive(matches, prefs) };
  }

  root.CoffeeRecommender = { brewScore, matchingProducts, chooseFive, recommend, explain, pricePer100g, eligibleCoffee };
})(globalThis);
