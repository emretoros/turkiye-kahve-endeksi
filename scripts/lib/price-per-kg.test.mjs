import test from 'node:test';
import assert from 'node:assert/strict';
import { roundedPricePerKg } from './price-per-kg.mjs';

test('yarım kuruşta Shazel, Kaave ve Oze kilogram fiyatları yukarı yuvarlanır', () => {
  assert.equal(roundedPricePerKg(1804.05, 6000), 300.68);
  assert.equal(roundedPricePerKg(2249.95, 2000), 1124.98);
  assert.equal(roundedPricePerKg(2449.95, 2000), 1224.98);
  assert.equal(roundedPricePerKg(7515.99, 6000), 1252.67);
  assert.equal(roundedPricePerKg(2399.95, 2000), 1199.98);
});

test('yarım kuruşun iki yanı ayrılır, fiyat ve gramaj ara adımda yuvarlanmaz', () => {
  assert.equal(roundedPricePerKg(1804.04, 6000), 300.67);
  assert.equal(roundedPricePerKg(1804.06, 6000), 300.68);
  assert.equal(roundedPricePerKg(249.99, 226.8), 1102.25);
  assert.equal(roundedPricePerKg(100.001, 200), 500.01);
  assert.equal(roundedPricePerKg(100, 250), 400);
});

test('geçersiz veya eksik fiyat ve gramajda kilogram fiyatı boş bırakılır', () => {
  for (const invalid of [null, undefined, 0, -1, NaN, Infinity, '250']) {
    assert.equal(roundedPricePerKg(invalid, 250), null);
    assert.equal(roundedPricePerKg(100, invalid), null);
  }
});

test('üslü gösterimler desteklenir ve sayı aralığını aşan sonuç yayımlanmaz', () => {
  assert.equal(roundedPricePerKg(1e-7, 0.02), 0.01);
  assert.equal(roundedPricePerKg(1e-7, 1e-7), 1000);
  assert.equal(roundedPricePerKg(1e307, 1000), 1e307);
  assert.equal(roundedPricePerKg(Number.MAX_VALUE, Number.MIN_VALUE), null);
});
