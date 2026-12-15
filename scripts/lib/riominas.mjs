import { hostOf, normalize, pathOf } from './identity.mjs';

// HAD alan adını değiştirince Riominas için ikinci bir bağlantı kimliği
// oluştu. Alan adlarını mağaza genelinde birbirinin yerine kullanma.
const route = '/product-page/riominas-hafif-kavrum-t%c3%bcrk-kahvesi-250gr';
const currentHost = 'hadcoffee.net';
const formerHost = 'hadcoffeeroaster.com';
const hosts = [formerHost, currentHost];

function matches(product, variant, host) {
  const productKey = 'p2:' + host + route;
  if (!product || product.identityKey !== productKey || product.urlPath !== route
      || normalize(product.name) !== 'riominas hafif kavrum turk kahvesi 250gr.'
      || variant.identityKey !== productKey + '#250/turk' || variant.grams !== 250
      || variant.label || variant.optionSignature !== 'turk' || variant.packCount
      || variant.platformVariantId || variant.weightCorrection || variant.priceHistorySince) return false;
  if (hostOf(variant.url) !== currentHost || pathOf(variant.url) !== route) return false;
  const url = new URL(variant.url);
  return !url.search && !url.hash;
}

export function riominasPair(products, variants, roasters) {
  const byId = new Map(products.map(product => [product.id, product]));
  const pair = hosts.map(host => variants.filter(v => matches(byId.get(v.productId), v, host)));
  if (pair.some(items => items.length !== 1)) return null;
  const [former, current] = pair.map(([item]) => item);
  const seller = byId.get(current.productId).roasterId;
  const roaster = roasters.find(r => r.id === seller);
  if (byId.get(former.productId).roasterId !== seller || !roaster
      || !hosts.includes(hostOf(roaster.website)) || normalize(roaster.name) !== 'had coffee roaster') return null;
  return { former, current };
}

// İki serinin de özgün kimliği korunur. Eski teklif süresi dolduktan
// sonra da yalnız doğrulanmış güncel satırdan geçmişine erişilebilir.
export function linkRiominas(pair, rows, history) {
  if (!pair) return 0;
  const { former, current } = pair;
  const target = rows.find(r => r.variantId === current.id);
  const old = rows.findIndex(r => r.variantId === former.id);
  if (!target || !(target.price > 0) || !target.priceVerifiedAt || target.grams !== 250
      || !history[former.id]?.length || !history[current.id]?.length
      || target.priceVerifiedAt < former.lastSeen || current.lastSeen < former.lastSeen) return 0;
  if ((former.lastStockVerifiedAt ?? former.lastSeen) === (current.lastStockVerifiedAt ?? current.lastSeen)
      && typeof former.lastInStock === 'boolean' && typeof current.lastInStock === 'boolean'
      && former.lastInStock !== current.lastInStock) return 0;
  const prices = new Map(history[current.id]);
  if (prices.get(target.priceVerifiedAt) !== target.price) return 0;
  if (history[former.id].some(([day, price]) => prices.has(day) && prices.get(day) !== price)) return 0;
  target.historyVariantIds = [former.id, current.id];
  if (old === -1) return 0;
  rows.splice(old, 1);
  return 1;
}
