import assert from 'node:assert/strict';
import test from 'node:test';
import { firstPackageWeight } from './identity.mjs';
import { collectShopify } from './collectors.mjs';
import { oldJavaWeight, shopifyNetWeight, whirlPageRecords, whirlProductUrls, zumrutPageWeight } from './merchant-weight.mjs';

function shop(host, product, variant = { title: 'Çekirdek', grams: 450 }) {
  return shopifyNetWeight(host, product, variant, firstPackageWeight(variant.title, product.title));
}

test('Zümrüt needs the explicit gramaj field, never a day count, shipping weight or brewing dose', () => {
  const p = { title: 'Ruanda - Baho Anaerobic', options: [{ name: 'Öğütüm' }] };
  const run = body_html => shop('zumrutkaraca.com', { ...p, body_html }).grams;
  assert.equal(run('<p><strong>Gramaj:</strong> 250&nbsp;g</p><p>34 gün kurutulur.</p>'), 250);
  assert.equal(run('Gramaj: 0,5 kg'), 500);
  for (const body of ['', '34 gün', 'Kargo gramaj: 450 g', 'Filtre demlemek için 25 g',
    'Gramaj: 250 g / 1 kg', 'Gramaj: 250 g<br>Gramaj: 500 g', 'Gramaj: 250 g<br>Ağırlık 1 kg']) {
    assert.equal(run(body), null);
  }
  assert.equal(shop('zumrutkaraca.com', { ...p, options: ['Adet'], body_html: 'Gramaj: 250 g' }).grams, null);
  assert.equal(shop('another.example', p), null);
});

function zumrutFixture() {
  const path = '/products/kenya-kibugu';
  const url = 'https://www.zumrutkaraca.com' + path;
  const values = ['Çekirdek', 'Filtre / V60'];
  const variants = values.map((title, i) => ({ id: 81 + i, product_id: 54, title, option1: title,
    available: i === 0, price: '725.00', grams: 450 }));
  const product = { id: 54, handle: 'kenya-kibugu', title: 'Kenya - Kibugu',
    options: [{ name: 'Öğütüm', values }], body_html: '<p>34 gün kurutulur.</p>', variants };
  const group = { '@type': 'ProductGroup', productGroupID: '54', url, name: product.title,
    hasVariant: variants.map(v => {
      const item = path + '?variant=' + v.id;
      return { '@type': 'Product', '@id': item + '#variant', name: product.title + ' - ' + v.title,
        offers: { '@type': 'Offer', '@id': item + '#offer', url: url + '?variant=' + v.id, price: v.price,
          priceCurrency: 'TRY', availability: 'http://schema.org/' + (v.available ? 'InStock' : 'OutOfStock') } };
    }) };
  const label = '<p class="product__text inline-richtext">Gramaj: 250 g</p>';
  const page = '<link rel="canonical" href="' + url + '"><product-info data-product-id="54" data-url="' + path + '">' +
    '<select name="options[Öğütüm]"><option value="Çekirdek"></option><option value="Filtre / V60"></option></select>' +
    label + '<script type="application/ld+json">' + JSON.stringify(group) + '</script></product-info>';
  return { product, variants, label, page };
}

test('Zümrüt reads the label once and never substitutes the shipping weight when unavailable', async t => {
  const { product, page, label } = zumrutFixture();
  let calls = 0, html = page;
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).includes('/products.json?')) return Response.json({ products: [product] });
    assert.equal(String(url), 'https://www.zumrutkaraca.com/products/kenya-kibugu');
    calls++;
    return new Response(html);
  });
  const run = () => collectShopify('https://zumrutkaraca.com');
  assert.deepEqual((await run()).map(r => [r.grams,r.price,r.inStock]), [[250,725,true],[250,725,false]]);
  assert.equal(calls, 1);
  html = page.replace(label, '');
  assert.deepEqual(await run(), []);
  assert.equal(calls, 2);
});

test('Zümrüt page label applies to matching in-stock and sold-out grinds, ignoring shipping weight', () => {
  const { product, variants, page } = zumrutFixture();
  for (const v of variants) {
    for (const html of [page, page.replace('250 g', '250g')]) {
      assert.deepEqual(zumrutPageWeight(html, product, v), { grams: 250, gramsVerified: true });
    }
  }
  assert.equal(shop('zumrutkaraca.com', product, variants[0]).grams, null);
});

test('Zümrüt page requires one net label, one grind axis and exact selected offer identity, price and stock', () => {
  const { product, variants: [v], label, page } = zumrutFixture();
  for (const html of [null, '', page + page, page.replace(label, ''), page.replace(label, label + label),
    page.replace(label, '<p>Gramaj: 250 g</p>'), page.replace('Gramaj:', 'Kargo gramaj:'),
    page.replace('Gramaj:', 'Demleme için'), page.replace('250 g', '250 g / 1 kg'),
    page.replace(label, label + '<p>Net miktar: 500 g</p>'), page.replace('250 g', '2 × 250 g'),
    page.replace('options[Öğütüm]', 'options[Adet]'), page.replace('value="Çekirdek"', 'value="250 g"'),
    page.replace('www.zumrutkaraca.com', 'other.example'), page.replace('data-product-id="54"', 'data-product-id="55"'),
    page.replace('"productGroupID":"54"', '"productGroupID":"55"'), page.replace('81#variant', '99#variant'),
    page.replace('81#offer', '99#offer'), page.replace('?variant=81"', '?variant=82"'),
    page.replace('Kibugu - Çekirdek', 'Kibugu - Mokapot'), page.replace('725.00', '720.00'),
    page.replace('TRY', 'USD'), page.replace('InStock', 'OutOfStock'), page.replace('{"@type"', '{!')]) {
    assert.equal(zumrutPageWeight(html, product, v), null);
  }
  for (const patch of [{ id: 1 }, { title: 'Diğer' }, { handle: 'other' }, { body_html: 'Gramaj: 500 g' },
    { variants: [] }, { options: [...product.options, { name: 'Adet' }] }]) {
    assert.equal(zumrutPageWeight(page, { ...product, ...patch }, v), null);
  }
  for (const patch of [{ id: 1 }, { product_id: 3 }, { title: '2 × 250 g' }, { option1: 'Filtre / V60' },
    { option2: '500 g' }, { price: '0.00' }, { available: null }, { available: false }]) {
    assert.equal(zumrutPageWeight(page, product, { ...v, ...patch }), null);
  }
});

test('Arabica requires a weight on the single coffee package and no unrelated multi-buy axes', () => {
  const p = { title: 'Brezilya Mogiana Linda 250 g | %100 Arabica Specialty Çekirdek Kahve', options: ['Öğütülme Türü'] };
  const run = (other, variant) => shop('shop.arabicacoffee.com.tr', { ...p, ...other }, variant).grams;
  assert.equal(run({}), 250);
  assert.equal(run({ title: 'Çekirdek Kahve' }), null);
  assert.equal(run({ title: 'Kahve İkili Paket 250 g' }), null);
  assert.equal(run({ options: ['Adet'] }), null);
  assert.equal(run({}, { title: '1 kg' }), null);
});

test('Old Java requires current unit declaration, exact IDs, title, URL, and matching selection', () => {
  const permalink = 'https://oldjavacoffee.com/urun/kolombiya-espresso-2/';
  const item = { id: 668, name: 'ESPRESSO Barista Collection / Kolombiya', permalink,
    short_description: '<p>1 kg – Yüksek Hacim  ( Ev, Ofis, Dükkan)</p>' };
  const v = { id: 671, name: item.name, permalink: permalink + '?attribute_pa_agirlik=1000', variation: 'Ağırlık: 1000' };
  const run = (p, o) => oldJavaWeight({ ...item, ...p }, { ...v, ...o }, 671).grams;
  assert.equal(run(), 1000);
  for (const patch of [{ id: 9 }, { name: 'ESPRESSO Barista Collection / Meksika' }, { short_description: '' },
    { short_description: '250 g – Yüksek Hacim' }, { description: '500 g' }, { permalink: 'https://other.example' }]) {
    assert.equal(run(patch), null);
  }
  for (const patch of [{ id: 7 }, { name: 'Başka kahve' }, { variation: 'Ağırlık: 250' }, { permalink }, { permalink: v.permalink.replace('oldjava', 'xxx') }]) {
    assert.equal(run({}, patch), null);
  }
});

test('The Whirl requires an exact sales form and consistent price, and never assumes stock from the order button', () => {
  const url = 'https://shop.thewhirl.com.tr/alisveris/urun/balanced-423f';
  const link = '<a href="' + url + '">Filtre</a>';
  assert.deepEqual(whirlProductUrls(link + link + link.replace('shop.', 'other.') + link.replace('urun', 'kategori')), [url]);
  const name = 'FİLTRE BALANCED 423°F ÖĞÜTÜLMÜŞ KAHVE 3*250 g';
  const item = { item_id: '37', item_name: name, item_brand: 'THEWHIRL', item_list_id: 'product_detail',
    price: 1824, quantity: 1 };
  const data = { event: 'view_item', ecommerce: { currency: 'TRY', value: 1824, items: [item] } };
  const page = '<title>' + name + ' | The Whirl Online Shop</title><meta name="description" content="Avantajlı 3x250 g">' +
    '<script>window.dataLayer.push(' + JSON.stringify(data) + ');</script><div class="small price">1.824,00₺</div>' +
    '<form id="single"><input name="id" value="37"><input name="adet" value="1"><button>Sepete Ekle</button></form>';
  const [r] = whirlPageRecords(page, url);
  assert.deepEqual([r.grams, r.price, r.inStock], [750, 1824, null]);
  for (const changed of [page.replace('1.824', '2.000'), page.replace('"37"', '"41"'), page.replace('3x250', '2x250'),
    page.replace('TRY', 'USD'), page.replace('"adet" value="1"', '"adet" value="3"'), page + page]) {
    assert.deepEqual(whirlPageRecords(changed, url), []);
  }
  assert.deepEqual(whirlPageRecords(page, url + '?variant=4'), []);
});
