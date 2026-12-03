/* lib/tour-state.js contra un Postgres de verdad en memoria (PGlite: npm i --no-save @electric-sql/pglite).
   Correr: node lib/tour-state.test.js
   Caminos: nuevo = no listo; posicion; terminado / cerrado = listo para siempre (otro aparato, un guardado tarde que
   llega despues, done:false); cada persona y cada recorrido aparte; Neon caido = 503 (nunca "no listo"); entradas malas;
   sin base = en memoria con la misma regla; tabla nueva una sola vez con varias llamadas a la vez. */
'use strict';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('SKIP: npm i --no-save @electric-sql/pglite'); process.exit(0); }
const TS = require('./tour-state');

let ok = 0, fail = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK  ', n); } else { fail++; console.log('FAIL', n, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const call = async (who, body) => { const r = await TS.handler({ httpMethod: 'POST', body: JSON.stringify(body) }, { who }); return { status: r.statusCode, json: JSON.parse(r.body) }; };

(async () => {
  const db = new PGlite();
  await db.query('select 1');
  let mode = 'up', gate = null, creates = 0;
  const sql = async (q, p) => {
    if (mode === 'down') throw new Error('Neon down');
    if (/^create table/.test(q)) creates++;
    if (gate && /^insert/.test(q) && p && p[2] === 'slow-step') await gate;
    return (await db.query(q, p || [])).rows;
  };
  TS._setDeps({ sql });

  /* 1) nuevo: no listo; tabla una sola vez aunque lleguen varias a la vez */
  const g = await Promise.all([call('cfo@gsocd.com', { action: 'get', tour: 'order-chat' }), call('dana@gsocd.com', { action: 'get', tour: 'order-chat' }), call('tech:12', { action: 'get', tour: 'order-chat' })]);
  check('nuevo: no listo, sin paso', g.every(r => r.status === 200 && r.json.state.done === false && r.json.state.pos === null), g.map(r => r.json));
  check('la tabla se crea una vez', creates === 1, creates);

  /* 2) posicion */
  let r = await call('CFO@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: 'chat:ticks' } });
  check('guarda el paso (correo en mayusculas = la misma persona)', r.status === 200 && r.json.state.pos.key === 'chat:ticks' && r.json.state.done === false, r.json);
  r = await call('cfo@gsocd.com', { action: 'get', tour: 'order-chat' });
  check('el paso regresa en otro aparato', r.json.state.pos.key === 'chat:ticks' && !!r.json.state.at, r.json);

  /* 3) cerrado (✕) = listo para siempre */
  r = await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', done: true, how: 'closed' });
  check('cerrado: listo', r.json.state.done === true, r.json);
  r = await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: 'chat:clip' } });
  check('un "?" despues guarda su paso y sigue listo', r.json.state.done === true && r.json.state.pos.key === 'chat:clip', r.json);
  r = await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', done: false });
  check('nada lo vuelve a prender (done:false no cuenta)', r.json.state.done === true, r.json);
  const row = (await db.query('select * from "_tour_state" where who = $1', ['cfo@gsocd.com'])).rows[0];
  check('se queda como cerrado (how)', row.how === 'closed' && !!row.done_at, row);
  await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', done: true, how: 'finished' });
  check('la primera forma de terminar se queda', (await db.query('select how from "_tour_state" where who = $1', ['cfo@gsocd.com'])).rows[0].how === 'closed');

  /* 4) carrera: el paso sale antes que "terminado" pero llega despues: sigue listo */
  let open; gate = new Promise(x => { open = x; });
  const slow = call('dana@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: 'slow-step' } });
  await new Promise(x => setTimeout(x, 30));
  await call('dana@gsocd.com', { action: 'save', tour: 'order-chat', done: true, how: 'finished' });
  open(); r = await slow; gate = null;
  check('carrera: el paso que llego tarde no lo regresa', r.json.state.done === true, r.json);
  r = await call('dana@gsocd.com', { action: 'get', tour: 'order-chat' });
  check('carrera: al leer, listo', r.json.state.done === true && r.json.state.pos.key === 'slow-step', r.json);

  /* 5) cada persona y cada recorrido aparte */
  r = await call('tech:12', { action: 'get', tour: 'order-chat' });
  check('otra persona no se toca', r.json.state.done === false);
  r = await call('cfo@gsocd.com', { action: 'get', tour: 'other-tour' });
  check('otro recorrido no se toca', r.json.state.done === false);

  /* 6) Neon caido: 503, nunca "no listo" */
  mode = 'down';
  r = await call('cfo@gsocd.com', { action: 'get', tour: 'order-chat' });
  check('Neon caido al leer: 503', r.status === 503 && !r.json.state, r);
  r = await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', done: true });
  check('Neon caido al guardar: 503', r.status === 503, r);
  mode = 'up';

  /* 7) entradas malas */
  r = await call('', { action: 'get', tour: 'order-chat' });
  check('sin persona: 401', r.status === 401, r);
  r = await call('cfo@gsocd.com', { action: 'get', tour: 'DROP TABLE' });
  check('recorrido raro: 400', r.status === 400, r);
  r = await call('cfo@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: '<script>' } });
  check('paso raro: 400', r.status === 400, r);
  r = await call('cfo@gsocd.com', { action: 'wipe', tour: 'order-chat' });
  check('accion desconocida: 400', r.status === 400, r);
  const m = await TS.handler({ httpMethod: 'GET' }, { who: 'cfo@gsocd.com' });
  check('GET: 405', m.statusCode === 405);

  /* 8) sin base: en memoria, misma regla */
  TS._setDeps({ sql: null });
  await call('ana@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: 'chat:pill' } });
  await call('ana@gsocd.com', { action: 'save', tour: 'order-chat', done: true });
  r = await call('ana@gsocd.com', { action: 'save', tour: 'order-chat', pos: { key: 'chat:ticks' }, done: false });
  check('en memoria: listo para siempre', r.json.state.done === true && r.json.state.pos.key === 'chat:ticks', r.json);

  console.log('\n' + ok + ' ok, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
