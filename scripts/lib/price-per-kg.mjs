// Sayının ondalık gösterimini, varsa üssüyle birlikte, tam sayı oranına çevir.
function decimalRatio(value) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  return {
    numerator: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale)),
    denominator: 10n ** BigInt(Math.max(0, scale))
  };
}

// Yalnızca katalogdaki TL/kg alanını yuvarla. Fiyat denetimi ham oranı kullanır.
export function roundedPricePerKg(price, grams) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(grams) || grams <= 0) return null;
  const amount = decimalRatio(price);
  const mass = decimalRatio(grams);
  // TL → kuruş ve gram → kilogram dönüşümünü tek bölmede yap.
  const numerator = amount.numerator * mass.denominator * 100_000n;
  const denominator = amount.denominator * mass.numerator;
  let kurus = numerator / denominator;
  if (2n * (numerator % denominator) >= denominator) kurus++;

  const result = Number(`${kurus}e-2`);
  return Number.isFinite(result) ? result : null;
}
