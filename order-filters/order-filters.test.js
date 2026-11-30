/* Prueba de order-filters.js: node order-filters/order-filters.test.js
   "Sort: Work day" (Tech, CFO 30/11/2026): solo sale con workDayOf, es la primera opcion y el default; los otros
   portales (sin workDayOf) quedan como siempre. */
'use strict';
let ok = 0, fail = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { fail++; console.log('FAIL - ' + n + (x !== undefined ? ' ' + JSON.stringify(x) : '')); } };

/* DOM minimo: los <select> se guardan por id con su value. */
const els = {};
const store = {};
global.sessionStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
global.document = {
  getElementById: id => els[id] || null,
  head: { appendChild() {} },
  createElement: () => ({})
};
global.window = global;
require('./order-filters.js');
const F = window.GSOrderFilters;

/* "Pinta" el html: crea los selects con su opcion seleccionada (o la primera). */
function mount(prefix, html) {
  Object.keys(els).forEach(k => { if (k.indexOf(prefix + '-') === 0) delete els[k]; });
  const re = /<select id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g; let m;
  while ((m = re.exec(html))) {
    const opts = [...m[2].matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)];
    const sel = opts.find(o => o[2]) || opts[0];
    els[m[1]] = { value: sel ? sel[1] : '', options: opts.map(o => ({ value: o[1], text: o[3] })) };
  }
}

const KEY = { a: '0|2026-11-30|0540', b: '1|2026-12-01|0480', c: '2|2026-12-02|0480', d: '3|99999999-20261125|9999' };
const list = [
  { OrderID: 'GS-4', Division: 'Janitorial', Status: 'Active', lastModifiedDateTime: '2026-11-29T10:00:00Z', k: KEY.d },
  { OrderID: 'GS-2', Division: 'Renovations', Status: 'Active', lastModifiedDateTime: '2026-11-30T10:00:00Z', k: KEY.b },
  { OrderID: 'GS-3', Division: 'Janitorial', Status: 'Active', lastModifiedDateTime: '2026-11-28T10:00:00Z', k: KEY.c },
  { OrderID: 'GS-1', Division: 'Janitorial', Status: 'Active', lastModifiedDateTime: '2026-11-27T10:00:00Z', k: KEY.a },
  { OrderID: 'GS-5', Division: 'Janitorial', Status: 'Active', lastModifiedDateTime: '2026-11-26T10:00:00Z', k: '' }
];
const wd = { workDayOf: o => o.k };

/* Tech: con workDayOf */
let html = F.toolbarHtml('active', list, wd);
mount('active', html);
const sortOpts = els['active-sort'].options.map(o => o.value);
check('Work day es la primera opcion', sortOpts[0] === 'workDay', sortOpts);
check('Work day es el default', els['active-sort'].value === 'workDay');
check('etiqueta en ingles', /Sort: Work day/.test(html));
let out = F.apply('active', list, wd).map(o => o.OrderID);
check('hoy, mañana, despues, pasado; sin dia al final', out.join() === 'GS-1,GS-2,GS-3,GS-4,GS-5', out);
check('defaultSort', F.defaultSort(wd) === 'workDay' && F.defaultSort({}) === 'recent');

/* Lo que escoge la persona manda y se guarda. */
els['active-sort'].value = 'orderNum';
F._changed('active');
html = F.toolbarHtml('active', list, wd);
mount('active', html);
check('lo escogido se queda al repintar', els['active-sort'].value === 'orderNum');
out = F.apply('active', list, wd).map(o => o.OrderID);
check('y ordena por numero', out.join() === 'GS-1,GS-2,GS-3,GS-4,GS-5', out);

/* Otros portales (sin workDayOf): igual que siempre. */
html = F.toolbarHtml('approvals', list, {});
mount('approvals', html);
check('sin workDayOf no sale Work day', !/workDay/.test(html));
check('sin workDayOf el default sigue Most recent change', els['approvals-sort'].value === 'recent');
out = F.apply('approvals', list, {}).map(o => o.OrderID);
check('y ordena por el ultimo cambio', out.join() === 'GS-2,GS-4,GS-3,GS-1,GS-5', out);

/* Un 'workDay' guardado no rompe una lista sin workDayOf. */
store['gs_order_filters_history'] = JSON.stringify({ sort: 'workDay' });
html = F.toolbarHtml('history', list, {});
mount('history', html);
check('workDay guardado sin workDayOf -> recent', els['history-sort'].value === 'recent');

/* Lo guardado antes del cambio (otro orden) no tapa el default nuevo en Tech. */
store['gs_order_filters_tab2'] = JSON.stringify({ sort: 'recent' });
html = F.toolbarHtml('tab2', list, wd);
mount('tab2', html);
check('Tech abre en Work day aunque antes se hubiera guardado otro', els['tab2-sort'].value === 'workDay');

console.log(`\n${ok} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
