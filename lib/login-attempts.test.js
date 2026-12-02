/* lib/login-attempts.js contra un Postgres de verdad en memoria (PGlite: npm i --no-save @electric-sql/pglite).
   Correr: node lib/login-attempts.test.js
   Caminos: el renglon de cada paso; el dato bueno nunca se guarda (solo el equivocado); navegador, telefono/computadora,
   lugar y llave del dispositivo sin la IP; Neon caido o lento = el login sigue (false, sin error, sin promesa suelta);
   tabla nueva una sola vez con varias llamadas a la vez; sin base = no hace nada. */
'use strict';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('SKIP: npm i --no-save @electric-sql/pglite'); process.exit(0); }
const LA = require('./login-attempts');

let ok = 0, fail = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK  ', n); } else { fail++; console.log('FAIL', n, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
let loose = 0;
process.on('unhandledRejection', () => { loose++; });

const EDGE = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'x-forwarded-for': '73.1.2.3, 10.0.0.1', 'x-vercel-ip-city': 'Des%20Moines', 'x-vercel-ip-country-region': 'IA' };
const IPHONE = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'X-Forwarded-For': '174.9.9.9' };

(async () => {
  const db = new PGlite();
  await db.query('select 1'); /* PGlite tarda ~2 s en arrancar: si no, el primer guardado pasa el tiempo maximo */
  let mode = 'up';
  const sql = async (q, p) => {
    if (mode === 'down') throw new Error('Neon down');
    if (mode === 'slow') await new Promise(r => setTimeout(r, 2500));
    return (await db.query(q, p || [])).rows;
  };
  LA._setDeps({ sql });
  const rows = async () => (await db.query('select * from "_login_attempts" order by n')).rows;

  /* 1) Client Number: lo que escribio, tal cual */
  check('numero sin GS- -> guardado', await LA.record({ step: 'client-number', typed: ' 1068 ', client: '', result: 'number not found', env: 'production' }, EDGE) === true);
  let r = await rows();
  check('renglon del paso 1', r.length === 1 && r[0].step === 'client-number' && r[0].typed === '1068' && r[0].client === '' && r[0].result === 'number not found' && r[0].method === '' && r[0].env === 'production', r[0]);
  check('Edge en computadora, en Des Moines, IA', r[0].browser === 'Edge' && r[0].device === 'computer' && r[0].place === 'Des Moines, IA', r[0]);
  check('sin IP guardada (solo una llave corta)', r[0].device_key.length === 10 && !JSON.stringify(r[0]).includes('73.1.2.3'), r[0]);

  /* 2) Confirm: el dato equivocado si, el bueno nunca */
  await LA.record({ step: 'confirm', typed: '1068', client: '', method: 'phone', value: '8763', result: 'no match' }, EDGE);
  await LA.record({ step: 'confirm', typed: 'GS-1068', client: 'GS-1068', method: 'zip', value: '50314', result: 'ok' }, IPHONE);
  r = await rows();
  check('no coincidio -> guarda lo que escribio', r[1].result === 'no match' && r[1].value === '8763' && r[1].method === 'phone', r[1]);
  check('entro -> el ZIP bueno NO se guarda', r[2].result === 'ok' && r[2].value === '' && r[2].method === 'zip' && r[2].client === 'GS-1068', r[2]);
  check('iPhone = telefono (encabezados en mayusculas)', r[2].browser === 'iOS' && r[2].device === 'phone', r[2]);
  check('misma persona = misma llave; otra persona = otra', r[0].device_key === r[1].device_key && r[0].device_key !== r[2].device_key, r.map(x => x.device_key));

  await LA.record({ step: 'confirm', typed: '1068', client: '', method: 'phone', value: '8763', result: 'number not found' }, EDGE);
  await LA.record({ step: 'confirm', typed: 'GS-1068', client: 'GS-1068', method: 'phone', value: '1234', result: 'no match, locked 1 hour' }, EDGE);
  await LA.record({ step: 'client-number', typed: 'GS-1068', client: 'GS-1068', value: '8763', result: 'asked to confirm' }, EDGE);
  r = await rows();
  check('Client ID que no existe -> guarda los 4 numeros que puso', r[3].result === 'number not found' && r[3].value === '8763', r[3]);
  check('el error que bloquea tambien guarda lo que puso', r[4].value === '1234' && r[4].result === 'no match, locked 1 hour', r[4]);
  check('en el paso 1 nunca hay telefono/ZIP', r[5].value === '' && r[5].method === '', r[5]);

  /* 3) Neon caido o lento: el login sigue */
  mode = 'down';
  let t = Date.now();
  check('Neon caido -> false, sin error', await LA.record({ step: 'confirm', typed: 'GS-1068', result: 'ok' }, EDGE) === false);
  check('...y no tarda', Date.now() - t < 1000, Date.now() - t);
  mode = 'slow';
  t = Date.now();
  check('Neon lento -> false a los ~1.2 s', await LA.record({ step: 'confirm', typed: 'GS-1068', result: 'ok' }, EDGE) === false);
  check('...no espera los 2.5 s', Date.now() - t < 2000, Date.now() - t);
  await new Promise(r2 => setTimeout(r2, 1600));
  mode = 'up';

  /* 4) Muchas a la vez con la tabla nueva */
  LA._setDeps({ sql });
  await db.query('drop table "_login_attempts"');
  const res = await Promise.all([1, 2, 3, 4, 5].map(i => LA.record({ step: 'client-number', typed: 'GS-10' + i, result: 'asked to confirm' }, EDGE)));
  r = await rows();
  check('5 a la vez con la tabla nueva -> 5 renglones', res.every(Boolean) && r.length === 5, { res, n: r.length });

  /* 5) Datos raros */
  await LA.record({ step: 'client-number', typed: 'x'.repeat(500) + '\n\t', result: 'number not found' }, {});
  r = await rows();
  const last = r[r.length - 1];
  check('texto largo recortado, sin navegador', last.typed.length === 40 && last.browser === '' && last.device === '' && last.device_key === '', last);
  check('sin base -> no hace nada', (LA._setDeps({ sql: null }), await LA.record({ step: 'client-number', typed: 'GS-1' })) === false);

  check('ninguna promesa rechazada suelta', loose === 0, loose);
  console.log('\n' + ok + ' OK, ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAILED', e); process.exit(1); });
