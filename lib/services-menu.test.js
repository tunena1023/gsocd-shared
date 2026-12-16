/* node lib/services-menu.test.js -- lib/services-menu.js (CFO 15/11/2026; en shared desde el 16/12/2026 porque lo usan
   Orders, el menu de servicios del cliente, y Admin, Clients › Client price list). Lo que dice el menu: nunca un precio,
   cada opcion con su llave SKU|opcion sin repetir, lo que se cobra por hora marcado, y los cargos nunca son opcion. */
'use strict';
const fs = require('fs');
const path = require('path');
let ok = 0, bad = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { bad++; console.log('FAIL - ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } };

const FILE = path.join(__dirname, 'services-menu.js');
const M = require('./services-menu');
const src = fs.readFileSync(FILE, 'utf8');
const A = M.all();

check('ni un precio escrito ($ con numero, "price":, por ciento)', !/\$\s?\d/.test(src) && !/"price"/.test(src) && !/\d\s?%/.test(src));
check('UMD: el navegador lo ve como window.GSServicesMenu', /root\.GSServicesMenu = api/.test(src));
check('las tres divisiones, en ese orden', M.MENU.map(d => d.id).join() === 'cleaning,renovations,exteriors');
check('cada opcion tiene su llave SKU|opcion, sin repetir', Object.keys(A.byKey).length === Object.values(A.services).reduce((n, v) => n + M.optionsOf(v).length, 0) && Object.keys(A.byKey).every(k => /^\d{3}-\d+\|.+/.test(k)));
const refs = [];
Object.values(A.services).forEach(v => (v.excl || []).concat(v.often || []).forEach(e => { if (e[1] && !A.services[e[1]]) refs.push(v.id + '>' + e[1]); }));
check('cada "agregar" apunta a un servicio que existe', refs.length === 0, refs);
check('lo que se cobra por hora esta marcado (nunca lleva precio)', ['111-70|A', '222-54|A', '111-86|A'].every(k => A.byKey[k] && A.byKey[k].hourly));
check('ningun cargo (viaje, emergencia, pintura material) es opcion', M.FEE_SKUS.join() === '222-108,222-99,222-57' && !Object.values(A.byKey).some(x => M.FEE_SKUS.includes(x.sku)));
check('splitKey / describe', M.splitKey('111-48|B · L2').join('/') === '111-48/B · L2' && /^Move-In Cleaning – 601–800 sq ft/.test(M.describe('111-48|B · L2')) && M.describe('nope') === '');
check('orderOption sigue el nivel de la orden', M.orderOption('111-48', '111-48|B · L1', 'Level 3') === '111-48|B · L3' && M.orderOption('111-50', '111-48|B · L1', 'Level 1') === '');
{
  const p = require.resolve('./services-menu');
  delete require.cache[p];
  const M2 = require('./services-menu');
  M2.MENU[1].sections[0].services[0].opt = { kind: 'list', rows: [{ label: 'Zone 2', key: '222-108|B' }] };
  let threw = false;
  try { M2.all(); } catch (e) { threw = /fee/.test(e.message); }
  delete require.cache[p];
  check('si alguien pone un cargo en el menu, el menu truena (no sale a nadie)', threw);
}

console.log('\n' + ok + ' OK, ' + bad + ' FAIL');
process.exit(bad ? 1 : 0);
