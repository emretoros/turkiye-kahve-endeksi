import test from 'node:test';
import assert from 'node:assert/strict';
import { optionGroups } from './catalog-options.mjs';

const day = '2026-12-15';
const saleGrams = v => v.grams * (v.packCount || 1);

function sample(host, rows, identityKey = 'p1:shopify:' + host + ':42') {
  const roaster = { website: 'https://' + host };
  const product = { id: 5, platform: identityKey.split(':')[1], platformProductId: identityKey.split(':')[3], identityKey };
  const variants = rows.map((r, i) => {
    const id = i + 1;
    const platformVariantId = r.platformVariantId || String(900 + id);
    return Object.freeze({
      id, productId: product.id, identityKey: identityKey + ':' + platformVariantId,
      platformVariantId, url: roaster.website + '/products/coffee?variant=' + platformVariantId,
      grams: 250, lastPrice: 450, lastInStock: true, lastPriceVerifiedAt: day, lastStockVerifiedAt: day,
      ...r
    });
  });
  const groups = optionGroups(product, roaster, Object.freeze(variants), saleGrams, day);
  const result = groups.flatMap(g => g.variants).sort((a, b) => a.id - b.id);
  assert.deepEqual(result, variants);
  assert(result.every((v, i) => v === variants[i]));
  return groups;
}

const labels = names => names.map(label => ({ label }));
const members = groups => groups.map(g => g.variants.map(v => v.id));
const titles = groups => groups.map(g => g.label);

test('gramajsız seçeneklerde fiyat farkı ek satış grubu oluşturmaz', () => {
  const groups = sample('example.com', [
    { label: 'Çekirdek', grams: null, lastPrice: 70 },
    { label: 'V60', grams: null, lastPrice: 90 }
  ]);
  assert.deepEqual(members(groups), [[1, 2]]);
});

test('dört mağazada satıcının doğrulanmış profil ve öğütüm alanları ayrı kalır', () => {
  for (const [host, pattern, bean] of [
    ['bencoffee.co', 'P / 250gr / G', 'Çekirdek'],
    ['boxxcoffee.com', 'P / G', 'Öğütülmemiş Bütün Çekirdek'],
    ['perkupcoffee.co', 'P / G / 250 gr', 'Çekirdek'],
    ['perkupcoffee.co', 'P / G', 'Çekirdek'],
    ['unlimitedcoffea.com', '250 g / P / G', 'Çekirdek']
  ]) {
    const rows = ['Filtre', 'Espresso'].map(p => ({ label: pattern.replace('P', p).replace('G', bean) }));
    const groups = sample(host, rows);
    assert.deepEqual(members(groups), [[1], [2]]);
    assert.match(groups[0].label, /^Filtre profili/);
    assert.match(groups[1].label, /^Espresso profili/);
  }
});

test('filtre ve espresso öğütme olduğunda yeni kavrum üretilmez', () => {
  for (const host of ['tonecoffeeroastery.co', 'federal.coffee', 'goodcoffee.com.tr', 'perkupcoffee.co']) {
    const groups = sample(host, labels(['Çekirdek / 250 gr', 'Filtre / 250 gr', 'Espresso / 250 gr']));
    assert.deepEqual(members(groups), [[1, 2, 3]]);
    assert.equal(groups[0].label, undefined);
  }
});

test('alan adı, kimlik, gramaj veya seçenek sırası çelişirse başlığa profil eklenmez', () => {
  const valid = labels(['Filtre / Çekirdek / 250 gr', 'Espresso / Çekirdek / 250 gr']);
  for (const changes of [
    { identityKey: 'p1:shopify:other.example:42:902' },
    { url: 'https://other.example/coffee' },
    { label: 'Espresso / Çekirdek / 100 gr' },
    { label: 'Çekirdek / Espresso / 250 gr' },
    { label: 'Espresso / V60 / 250 gr' },
    { label: 'Espresso/Filtre / Çekirdek / 250 gr' },
    { grams: 500, label: 'Espresso / Çekirdek / 500 gr' }
  ]) {
    const groups = sample('perkupcoffee.co', [valid[0], { ...valid[1], ...changes }]);
    assert(groups.every(g => g.label === undefined));
  }
  assert.equal(sample('other.example', valid).length, 1);
});

test('profil ayrımı öğütme ve aktif satış fiyatı farklarını gizlemez', () => {
  const offers = labels(['Filtre / Çekirdek', 'Filtre / Espresso', 'Espresso / Çekirdek', 'Espresso / Mokapot']);
  offers[3].lastPrice = 600;
  const groups = sample('perkupcoffee.co', offers);
  assert.deepEqual(members(groups), [[1, 2], [3], [4]]);
  assert.deepEqual(titles(groups), ['Filtre profili', 'Espresso profili · Çekirdek', 'Espresso profili · Mokapot']);
});

test('bir profilde stokta olan öğütüm tükenmiş öğütümün üzerine yazılmaz', () => {
  const groups = sample('shop.example', [{ label: 'Çekirdek' }, { label: 'V60', lastInStock: false }]);
  assert.deepEqual(members(groups), [[1], [2]]);
  assert.deepEqual(titles(groups), ['Çekirdek', 'V60']);
});

test('güncel olmayan veya bilinmeyen bir tutar ve stok farkı kanıt sayılmaz', () => {
  for (const choices of [
    { lastPrice: 350, lastPriceVerifiedAt: '2026-12-14', lastInStock: false, lastStockVerifiedAt: '2026-12-14' },
    { lastPrice: null, lastInStock: null }
  ]) {
    assert.deepEqual(members(sample('shop.example', [{ label: 'Çekirdek' }, { label: 'V60', ...choices }])), [[1, 2]]);
  }
});

test('aynı adlı farklı teklifler satıcının kimliğiyle ayrılır', () => {
  const groups = sample('ozekahve.com.tr', [
    { label: 'Çekirdek', lastPrice: 849.60, platformVariantId: '618' },
    { label: 'Çekirdek', lastPrice: 1045.99, platformVariantId: '1020' }
  ], 'p1:ticimax:ozekahve.com.tr:311');
  assert.deepEqual(titles(groups), ['Çekirdek · Seçenek 618', 'Çekirdek · Seçenek 1020']);
});

test('Hound El Paraiso için cezve aynı gramajdaki bir öğütüm, diğer kahvelerde eski seçim korunur', () => {
  const input = [
    ...labels(['ÖĞÜTÜLMEMİŞ 250GR', 'V60 250GR', 'CEZVE 250GR']),
    ...labels(['ÖĞÜTÜLMEMİŞ 1KG', 'CEZVE 1KG']).map(row => ({ ...row, grams: 1000 }))
  ];
  const hound = 'p1:ikas:houndcoffee.com:2b4fc083-cd60-498a-8b60-edcfb2afec92';
  assert.deepEqual(members(sample('houndcoffee.com', input, hound)), [[1, 2, 3], [4, 5]]);
  assert.deepEqual(members(sample('houndcoffee.com', input, hound + 'new')), [[1, 2], [3], [4], [5]]);
});

test('tek paket ile aynı toplam gramajlı çoklu paket ve ayrı kökenler birleştirilmez', () => {
  assert.deepEqual(members(sample('coffeetropic.com', [
    { label: 'Çekirdek', grams: 1000 },
    { label: 'Çekirdek', grams: 250, packCount: 4 },
    { label: 'Kenya / Çekirdek', grams: 1000 },
    { label: 'Etiyopya / Çekirdek', grams: 1000 }
  ])), [[1], [2], [3], [4]]);
});
