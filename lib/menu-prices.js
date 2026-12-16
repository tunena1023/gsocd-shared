/* ============================================================
   gsocd-shared/lib/menu-prices.js -- the price of each option of the client Services menu (lib/services-menu.js) for ONE
   client (CFO 15/11/2026; en shared desde el 16/12/2026 porque lo usan Orders, get-services, y Admin, Clients › Client
   price list). Puro: recibe el ctx de lib/price-data (o uno armado igual) y usa lib/price-for, el mismo calculo que el
   portal, submit-order y QuickBooks.

   optionPrice(ctx, x, opts?) -> null (sin precio que mostrar) o
     { price, source, special (badge: paga menos que la lista), std (lista a tachar, solo si es mas alta), list, how, r }
     opts.any (Admin, la oficina): un precio general del SKU tambien sale, marcado generic: true (lo que se le cobraria
     hoy en cualquier tamaño, p. ej. un cliente de antes con el catalogo).
     Solo si el precio SI es de esa opcion:
       - el precio (especial, estandar) esta escrito para esa opcion exacta, o
       - el SKU tiene una sola opcion en el menu (su precio del catalogo es el de esa opcion), o
       - es el precio especial de este cliente para todo el servicio (no en el renglon "por 100 sq ft").
     Un precio general del SKU (catalogo, estandar sin opcion) NO se pone en cada tamaño: seria el mismo numero en todos.
     Nunca: lo que se cobra por hora (el cliente nunca ve una tarifa por hora, CFO 15/11), lo "Quoted" y un 0.
   menuPrices(ctx) -> { 'SKU|opcion': { price, special, std? } }  (lo que manda Orders get-services; sin cambios)
   Prueba: node lib/menu-prices.test.js
============================================================ */
'use strict';
const PF = require('./price-for');
const MENU = require('./services-menu');

function lineOf(x, ctx) {
  const cat = (ctx && ctx.catalog && ctx.catalog[x.sku]) || {};
  return { sku: x.sku, option: x.option, division: cat.division || x.division || '' };
}

function optionPrice(ctx, x, opts) {
  if (!x || x.hourly || x.text) return null;
  const A = MENU.all();
  const cat = ctx.catalog[x.sku];
  if (!cat) return null;
  const line = lineOf(x, ctx);
  const r = PF.priceFor(line, ctx);
  if (r.price == null || !(Number(r.price) > 0)) return null;
  const mine = (x.sku + '|' + PF.normOption(x.option)).toLowerCase();
  const special = /^special-/.test(r.source);
  const percent = special && /^division/.test(r.how || '');
  const from = percent ? (r.base || {}) : r;
  const ofThisOption = String(from.key || '').toLowerCase() === mine || A.bySku[x.sku].length === 1 || (special && !percent && !x.per100);
  if (!ofThisOption && !(opts && opts.any)) return null;
  const sp = special && !!r.badge;
  /* CFO 17/11/2026: con precio especial (mas bajo que nuestra lista) va tambien nuestro precio de lista, para tacharlo */
  const std = sp && !percent && r.standard && r.standard.price != null && Number(r.standard.price) > Number(r.price) ? Number(r.standard.price) : undefined;
  const ls = PF.listStandard(line, ctx, PF.candidates(line));
  const list = ls.price != null && (String(ls.key || '').toLowerCase() === mine || A.bySku[x.sku].length === 1) ? ls.price : null;
  const out = { price: r.price, source: r.source, special: sp, std, list, how: r.how || '', r };
  if (!ofThisOption) out.generic = true;
  return out;
}

function menuPrices(ctx) {
  const A = MENU.all(), out = {};
  Object.keys(A.byKey).forEach(key => {
    const p = optionPrice(ctx, A.byKey[key]);
    if (!p) return;
    out[key] = p.std != null ? { price: p.price, special: p.special, std: p.std } : { price: p.price, special: p.special };
  });
  return out;
}

module.exports = { optionPrice, menuPrices, lineOf };
