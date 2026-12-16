/* node lib/menu-prices.test.js -- lib/menu-prices.js: el precio de cada opcion del menu de servicios para un cliente
   (Orders get-services y Admin › Clients › Client price list). Numeros inventados. */
'use strict';
const P = require('./price-for');
const MP = require('./menu-prices');
let ok = 0, bad = 0;
const t = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { bad++; console.log('FAIL - ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 500) : '')); } };

const catalog = { '111-48': { price: 150, levelPrices: null, division: 'Janitorial' }, '111-75': { price: 40, levelPrices: null, division: 'Janitorial' },
  '111-70': { price: 45, levelPrices: null, division: 'Janitorial' }, '111-41': { price: 90, levelPrices: null, division: 'Janitorial' } };
const standards = [
  { SKU: '111-48', OptionKey: '111-48|B · L1', Price: 145, EffectiveFrom: '2026-11-16' },
  { SKU: '111-48', OptionKey: '111-48|C · L1', Price: 175, EffectiveFrom: '2026-11-16' },
  { SKU: '111-75', OptionKey: '111-75|Oven', Price: 35, EffectiveFrom: '2026-11-16' }
].map((f, i) => P.standardOf(f, 's' + i));
const client = P.clientOf({ ClientID: 'GS-2001', MasterClientID: 'GSM-1', Active: true, ClientSince: '2026-12-01' });
const sp = (f, id) => P.specialOf(Object.assign({ TargetType: 'client', TargetID: 'GS-2001', Active: true, Status: 'active' }, f), id);
const specials = [sp({ SKU: '111-48', OptionKey: '111-48|B · L1', Price: 130 }, 'a'), sp({ SKU: '111-75', OptionKey: '111-75|Oven', Price: 50 }, 'b')];
const ctx = { day: '2026-12-16', client, specials, standards, catalog };
const A = require('./services-menu').all();

let p = MP.optionPrice(ctx, A.byKey['111-48|B · L1']);
t('especial mas bajo: su precio, badge y la lista a tachar', p.price === 130 && p.special === true && p.std === 145 && p.list === 145 && p.source === 'special-client', p);
p = MP.optionPrice(ctx, A.byKey['111-48|C · L1']);
t('sin especial: el estandar de esa opcion', p.price === 175 && p.special === false && p.std === undefined && p.list === 175 && /^standard-/.test(p.source), p);
t('precio general del SKU (catalogo) no se pone en cada tamaño', MP.optionPrice(ctx, A.byKey['111-48|D · L1']) === null);
p = MP.optionPrice(ctx, A.byKey['111-48|D · L1'], { any: true });
t('opts.any (la oficina): el precio general sale, marcado generic', p && p.price === 150 && p.generic === true && p.source === 'catalog', p);
p = MP.optionPrice(ctx, A.byKey['111-75|Oven']);
t('especial mas alto que la lista: su precio, sin badge ni tachado', p.price === 50 && p.special === false && p.std === undefined && p.list === 35, p);
t('lo que se cobra por hora nunca sale', MP.optionPrice(ctx, A.byKey['111-70|A']) === null);
t('sin renglon de catalogo: sin precio (nunca 0)', MP.optionPrice(Object.assign({}, ctx, { catalog: {} }), A.byKey['111-48|B · L1']) === null);
const m = MP.menuPrices(ctx);
t('menuPrices: la forma que manda Orders (price, special, std)', JSON.stringify(m['111-48|B · L1']) === '{"price":130,"special":true,"std":145}' && JSON.stringify(m['111-75|Oven']) === '{"price":50,"special":false}' && !m['111-70|A'] && !m['111-48|D · L1'], m);

console.log('\n' + ok + ' OK, ' + bad + ' FAIL');
process.exit(bad ? 1 : 0);
