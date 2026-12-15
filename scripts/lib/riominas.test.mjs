import test from 'node:test';
import assert from 'node:assert/strict';
import { riominasPair, linkRiominas } from './riominas.mjs';

function fixture() {
  const urlPath = '/product-page/riominas-hafif-kavrum-t%c3%bcrk-kahvesi-250gr';
  const roasters = [{ id: 5, name: 'HAD Coffee Roaster', website: 'https://www.hadcoffeeroaster.com' }];
  const products = ['hadcoffeeroaster.com', 'hadcoffee.net'].map((host, i) => ({
    id: i + 1, roasterId: 5, name: 'Riominas Hafif Kavrum Türk Kahvesi 250gr.', urlPath,
    identityKey: 'p2:' + host + urlPath
  }));
  const variants = products.map(({ id, identityKey }, i) => ({
    id: 10 + id, productId: id, identityKey: identityKey + '#250/turk', grams: 250,
    optionSignature: 'turk', lastSeen: i ? '2026-12-15' : '2026-11-29', lastInStock: true,
    url: 'https://www.hadcoffee.net' + (i ? urlPath : decodeURIComponent(urlPath))
  }));
  const rows = variants.map(v => ({ variantId: v.id, price: 275, grams: 250, priceVerifiedAt: v.lastSeen }));
  const history = {
    11: [['2026-09-28', 275], ['2026-11-29', 275]],
    12: [['2026-11-24', 275], ['2026-12-01', 275], ['2026-12-14', 275], ['2026-12-15', 275]]
  };
  return { products, variants, roasters, rows, history };
}

test('HAD ortak görünümünde kalıcı anahtarlar yerinde kalır, ikinci uygulama etkisizdir', () => {
  const { products, variants, roasters, rows, history } = fixture();
  const sources = structuredClone({ products, variants, history });
  const pair = riominasPair(products, variants, roasters);
  assert.equal(linkRiominas(pair, rows, history), 1);
  assert.deepEqual(rows.map(r => r.variantId), [12]);
  assert.deepEqual(rows[0].historyVariantIds, [11,12]);
  assert.equal(linkRiominas(pair, rows, history), 0);
  assert.deepEqual({ products, variants, history }, sources);
});

test('eski teklif 21 günlük pencerenin dışına çıksa da geçmişi erişilebilir', () => {
  const { products, variants, roasters, rows, history } = fixture();
  rows.shift();
  const pair = riominasPair(products, variants, roasters);
  assert.equal(linkRiominas(pair, rows, history), 0);
  assert.deepEqual(rows[0].historyVariantIds, [11,12]);
});

test('farklı gramaj, paket, adres, marka, imza, etiket veya belirsiz kimlik birleştirilmez', () => {
  for (const change of [
    x => x.variants[0].grams = 500,
    x => x.variants[0].packCount = 2,
    x => x.variants[0].url += '?option=filtre',
    x => x.variants[0].url = 'https://example.org/riominas',
    x => x.variants[0].optionSignature = 'espresso',
    x => x.variants[0].label = 'Taze',
    x => x.variants[0].priceHistorySince = '2026-11-29',
    x => x.products[0].name = 'Riominas Orta Kavrum',
    x => x.products[0].roasterId = 7,
    x => x.roasters[0].website = 'https://example.org',
    x => x.variants.push({ ...x.variants[1], id: 14 }),
  ]) {
    const data = fixture();
    change(data);
    assert.equal(riominasPair(data.products, data.variants, data.roasters), null);
  }
});

test('çelişen fiyat, stok veya güncel kayıt bulunmadığında iki teklif ayrı kalır', () => {
  for (const change of [
    x => x.history[11].push(['2026-12-14', 299]),
    x => x.variants[0].lastSeen = '2026-12-16',
    x => Object.assign(x.variants[0], { lastSeen: '2026-12-15', lastInStock: false }),
    x => x.rows[1].price = null,
    x => x.rows.pop(),
    x => delete x.history[11]
  ]) {
    const data = fixture();
    change(data);
    const pair = riominasPair(data.products, data.variants, data.roasters);
    const expected = structuredClone(data.rows);
    assert.equal(linkRiominas(pair, data.rows, data.history), 0);
    assert.deepEqual(data.rows, expected);
  }
});
