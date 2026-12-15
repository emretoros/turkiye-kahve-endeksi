import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeDecision } from './catalog-scope.mjs';
import { scopeReview } from './catalog-scope-rules.mjs';
import { catalogExclusion } from './catalog.mjs';

function offer(host, platform, productId, name, variantId, label, grams, path, category) {
  const roaster = { id: 1, website: 'https://' + host };
  const product = {
    id: 2, roasterId: 1, name, category, platform, platformProductId: productId,
    urlPath: path, identityKey: ['p1', platform, host, productId].join(':')
  };
  const variant = {
    id: 3, productId: 2, platformVariantId: variantId, identityKey: product.identityKey + ':' + variantId,
    label, grams, url: roaster.website + path
  };
  return { product, variant, roaster };
}

function decide({ product, variant, roaster }, option = {}, item = {}, seller = {}) {
  return scopeDecision({ ...product, ...item }, { ...variant, ...option }, { ...roaster, ...seller });
}

test('reviewed options have unique keys, valid package units and scoped decisions', () => {
  const keys = new Set();
  const totals = { mixed: 0, exclude: 0, coffee: 0 };
  assert.equal(new Set(scopeReview.map(r => r[1])).size, scopeReview.length);
  for (const [decision, key, name, options, category, path] of scopeReview) {
    assert.ok(name && options.length);
    if (decision === 'coffee') assert.ok(category && path);
    for (const [suffix, grams, , count = 1] of options) {
      assert.ok(!keys.has(key + suffix), key + suffix);
      keys.add(key + suffix);
      assert.ok(grams > 0 && Number.isSafeInteger(count) && count > 0);
      totals[decision]++;
    }
  }
  assert.deepEqual(totals, { exclude: 105, mixed: 90, coffee: 28 });
});

test('Shazel hot chocolate and salep do not hide coffee or undecided options in the same product', () => {
  const choice = (id, label) => offer('shazel.com.tr', 'shopify', '7910219874365',
    'My Shazel Special Kahve', id, label, 200, '/products/my-shazel-special-kahve');
  assert.equal(decide(choice('43482140278845', 'Sıcak Çikolata / Çikolatalı / 200gram')), 'exclude');
  assert.equal(decide(choice('43505276911677', 'Salep / Klasik / 200gram')), 'exclude');
  assert.equal(decide(choice('43482139820093', 'Türk Kahvesi / Klasik / 200gram')), null);
  assert.equal(decide(choice('43482140147773', 'Menengiç Kahvesi / Sütlü / 200gram')), null);
  assert.equal(decide(choice('43482140278845', 'Çikolatalı Türk Kahvesi / 200gram')), null);
  assert.equal(decide(choice('999', 'Salep / Klasik / 200gram')), null);
});

test('a creamer is excluded by its reviewed contents, even with an old coffee URL', () => {
  const cream = offer('shazel.com.tr', 'shopify', '7900774400061', 'Shazel Kahve Kreması - 1000 g Flat Bottom',
    '43279665266749', '6', 1000, '/products/cekirdek-filtre-kahve');
  const url = cream.variant.url + '?variant=43279665266749';
  cream.variant.packCount = 6;
  assert.equal(decide(cream, { url, lastPrice: 1804.05 }), 'exclude');
  assert.equal(decide(cream, { url, id: 211, lastPrice: 2500, lastInStock: false }), 'exclude');
  assert.equal(decide(cream, { url: url + '&variant=7' }), null);
  assert.equal(decide(cream, { url: 'https://other.example/products/creamer' }), null);
  assert.equal(decide(cream, { grams: 500 }), null);
  assert.equal(decide(cream, { packCount: 3 }), null);
  assert.equal(decide(cream, { platformVariantId: '7' }), null);
  assert.equal(decide(cream, { productId: 4 }), null);
  assert.equal(decide(cream, {}, { name: 'Shazel Flat Bottom Öğütülmüş Kahve' }), null);
  assert.equal(decide(cream, {}, { platformProductId: '777' }), null);
  assert.equal(decide(cream, {}, {}, { website: 'https://other.example' }), null);
  assert.equal(decide(cream, {}, {}, { id: 4 }), null);
});

test('Taft mixed sets cover both the displayed and alternate grind representatives', () => {
  const set = (id, label) => offer('taftcoffee.com', 'shopify', '1794963439658',
    'Ağırsağlam Kupa Seti', id, label, 250, '/products/agirsaglam-kupa-seti');
  assert.equal(decide(set('31681304854581', '250gr / Çekirdek')), 'mixed');
  assert.equal(decide(set('31681304592437', '250gr / French Press')), 'mixed');
  assert.equal(decide(set('31681304592437', '250gr / Yalnız kahve')), null);
});

test('the path-based Noite gift remains distinct from another tasting set', () => {
  const host = 'noitecoffee.com';
  const path = '/products/y%c4%b1lba%c5%9f%c4%b1-hediye-paketi-1';
  const product = {
    id: 2, roasterId: 1, name: 'Yılbaşı Filtre Seti', platform: 'jsonld',
    identityKey: 'p2:' + host + path, urlPath: path
  };
  const variant = {
    productId: 2, grams: 250, packCount: 3, identityKey: product.identityKey + '#250/filtre',
    optionSignature: 'filtre', url: 'https://www.' + host + path
  };
  const set = { product, variant, roaster: { id: 1, website: 'https://' + host } };
  assert.equal(decide(set), 'mixed');
  assert.equal(decide(set, { url: variant.url.slice(0, -1) + '2' }), null);
  assert.equal(decide(set, { optionSignature: 'espresso' }), null);
});

test('Hound tasting notes are not jam, subject to positive identity and category evidence', () => {
  const id = 'aab530c7-fbcc-449b-a9c5-cc8ebbc38452';
  const item = offer('houndcoffee.com', 'ikas', '2b4fc083-cd60-498a-8b60-edcfb2afec92',
    'Kolombiya - El Paraiso (Mango, Sarı Erik, Kayısı Reçeli )', id, 'CEZVE 250GR', 250,
    '/kolombiya-el-paraiso-mango-sari-erik-kayisi-receli-', 'Filtre Kahve');
  item.variant.url += '?vid=' + id;
  assert.equal(catalogExclusion(item.product, item.roaster, item.variant.url), 'Diğer gıda');
  assert.equal(decide(item), 'coffee');
  assert.equal(decide(item, {}, { category: 'Kahvaltılık' }), null);
  assert.equal(decide(item, {}, { name: 'Kayısı Reçeli' }), null);
  assert.equal(decide(item, {}, { url: 'https://houndcoffee.com/recel' }), null);
  assert.equal(decide(item, { url: item.variant.url.replace('https:', 'ftp:') }), null);
  assert.equal(decide(item, { label: 'Kayısı Reçeli 250GR' }), null);
  assert.equal(decide(item, { url: item.variant.url.replace(id, 'other') }), null);
  assert.equal(decide(item, {}, {}, { catalogBrand: 'Başka marka' }), null);
});

test('an automatic machine category does not turn reviewed Con Tu coffee into equipment', () => {
  const coffee = offer('contucoffee.com', 'woocommerce', '1038', 'CON TU ESPRESSO BLEND', '1049',
    'Gramaj: 500gr', 500, '/magaza/con-tu-espresso-blend', 'Filtre Kahve / Otomatik Makine');
  coffee.variant.url += '/?attribute_pa_gramaj=500gr';
  assert.equal(catalogExclusion(coffee.product, coffee.roaster, coffee.variant.url), 'Ekipman/aksesuar');
  assert.equal(decide(coffee), 'coffee');
  assert.equal(decide(coffee, { url: coffee.variant.url.replace('500gr', '250gr') }), null);
  assert.equal(decide(coffee, { url: coffee.variant.url.replace('espresso', 'machine') }), null);
  assert.equal(decide(coffee, {}, { category: 'Otomatik Makine' }), null);
});
