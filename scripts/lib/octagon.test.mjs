import assert from 'node:assert/strict';
import test from 'node:test';
import { collectOctagon } from './octagon.mjs';

const origin = 'https://octagonroastery.com';
const id = 'bb403d3a-e599-11f0-aa5d-000c2971767b';
const axis = '01b22079-e732-11f0-aa5d-000c2971767b';

function fixture() {
  const row = {id, urun_adi: 'Gesha', urun_url: 'opal-gesha'};
  const list = {company_id: 3, page: 1, total_pages: 1, data: [row]};
  const product = {
    ...row, fiyat3doviz: 'TRY', sepetminadet: 1, fiyat3kdvdahil: '1530.0000',
    urun_kalan: '0.0000', urun_acigasatis: 'Y',
    urun_secenekleri_data: [{id: axis, tanim: 'Gram',
      secenekler: ['100gr', '200gr', '250gr'].map(baslik => ({baslik}))}],
    urun_secenek_fiyatlari: JSON.stringify({
      [axis + '_100gr']: {goster: 'T', fiyat: 891.0891, kdv: 1, kdvdahil: '900.0000', doviz: 'TRY'},
      [axis + '_200gr']: {goster: 'Y', fiyat: 1514.85148, kdv: 1, kdvdahil: '1530.0000', doviz: 'TRY'},
      [axis + '_250gr']: {goster: 'T', fiyat: '', kdv: 20, kdvdahil: '', doviz: 'TRY'}
    })
  };
  const diagnostics = {attemptedPages: 0, failedPages: 0, errors: []};
  const detail = {company_id: 3, data: [product]};
  const calls = [];
  const run = () => collectOctagon(origin, {diagnostics, loadHtml: async url => {
    calls.push(url);
    if (url === origin + '/api/stocks.php?per_page=40&page=1') return JSON.stringify(list);
    if (url === origin + '/api/stocks.php?slug=opal-gesha') return JSON.stringify(detail);
    throw Error('Unknown URL');
  }});
  return {run, calls, diagnostics, detail, product, row};
}

test('Octagon uses per-size tax-inclusive offers and never derives stock from ordering alone', async () => {
  const {run, calls} = fixture();
  const rows = await run();
  assert.equal(calls.length, 2);
  assert.deepEqual(rows.map(r => [r.grams, r.price, r.inStock]), [[100, 900, false], [200, 1530, null]]);
  assert.equal(rows[1].platformVariantId, axis + '_200gr');
  assert.equal(rows[1].url, origin + '/opal-gesha');
});

test('Octagon rejects untrusted slugs, cross-store data, wrong products and unpriced options', async () => {
  for (const edit of [f => { f.row.urun_url = '../other'; }, f => { f.detail.company_id = 4; },
    f => { f.product.id = 'wrong'; }, f => { f.product.fiyat3doviz = 'EUR'; },
    f => { f.product.urun_secenek_fiyatlari = '{}'; }, f => { f.product.sepetminadet = 2; }]) {
    const f = fixture();
    edit(f);
    assert.deepEqual(await f.run(), []);
  }
});

test('Octagon omits inconsistent net and tax-inclusive price pairs', async () => {
  const f = fixture();
  f.product.urun_secenek_fiyatlari = f.product.urun_secenek_fiyatlari.replace('1530.0000', '111.0000');
  assert.deepEqual((await f.run()).map(r => r.price), [900]);
});

test('Octagon stops on access denial or rate limiting', async () => {
  for (const status of [403, 429]) {
    let calls = 0;
    const loadHtml = async () => {
      if (++calls === 1) return JSON.stringify({
        company_id: 3, page: 1, total_pages: 2, data: [{id, urun_url: 'opal-gesha'}]
      });
      throw Object.assign(new Error('Unavailable'), {status});
    };
    await assert.rejects(collectOctagon(origin, {loadHtml, diagnostics: fixture().diagnostics}), {status});
    assert.equal(calls, 2);
  }
});
