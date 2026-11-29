import test from 'node:test';
import assert from 'node:assert/strict';
import { brandGridLinks, brandOffer, collectBrandCatalog } from './scoped-catalog.mjs';

const domain = 'https://shop.example';
const catalogUrl = domain + '/marka/pacamara';
const base = domain + '/urun/colombia';
const variant = base + '-1-kg';
const card = (brand, slug) => `<div class="showcase"><div class="showcase-brand"><a href="/marka/${brand}"></a></div>
  <div class="showcase-title"><a href="/urun/${slug}">Ürün</a></div></div>`;
const grid = card('pacamara', 'sponsor') + '<div id="showcase-container">' + card('eris', 'helva') + card('pacamara', 'colombia') + '</div></section>';
const detail = `<div class="variant-group-title">Gramaj</div><select><option value="1">250 gr</option><option selected="selected">1 Kg</option></select>
  <div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Kolombiya 1 Kg</span>
  <span itemprop="sku">SKU-2</span><div itemprop="brand"><meta itemprop="name" content="Pacamara"></div>
  <meta itemprop="priceCurrency" content="TRY"><meta itemprop="price" content="2000.00">
  <link itemprop="availability" href="https://schema.org/InStock"></div>`;

test('reads only verified brand grid products and selected same-store variants', async () => {
  assert.deepEqual(brandGridLinks(grid, catalogUrl), [base]);
  assert.equal(brandOffer(detail.replace('Pacamara', 'Eriş'), variant, base, 'Pacamara'), null);
  assert.equal(brandOffer(detail.replace('selected="selected"', ''), base, base, 'Pacamara'), null);
  const seen = [];
  const result = await collectBrandCatalog({ catalogUrl, catalogBrand: 'Pacamara', knownProductUrls: [
    domain + '/urun/helva', variant, 'https://other.example/urun/colombia-1-kg'
  ] }, async url => { seen.push(url); return url === catalogUrl ? grid : detail; });
  assert.deepEqual(seen, [catalogUrl, variant]);
  assert.deepEqual([result.records[0].grams, result.records[0].price, result.records[0].inStock], [1000, 2000, true]);
});
