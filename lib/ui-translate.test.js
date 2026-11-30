/* lib/ui-translate.js contra un Postgres de verdad en memoria (PGlite: npm i --no-save @electric-sql/pglite) y un Google
   falso que se cae y regresa. Correr: node lib/ui-translate.test.js
   Caminos: lo nuevo va a Google una vez y despues sale de la cache; lo que ya esta en español no se toca; Google caido =
   en ingles, sin error; Neon caido = Google directo; Google cambia un numero/correo/precio = se queda en ingles; doble
   llamada a la vez; idioma por persona. */
'use strict';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('SKIP: npm i --no-save @electric-sql/pglite'); process.exit(0); }
const UT = require('./ui-translate');
const TR = require('./translate');

let ok = 0, fail = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK  ', n); } else { fail++; console.log('FAIL', n, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };

const G = { down: false, calls: 0, asked: [], bad: false };
const FAKE = {
  'Please call the manager before going in.': 'Por favor llama al gerente antes de entrar.',
  'From quote GS-Q-2026-0013, accepted Nov 27.': 'De la cotización GS-Q-2026-0013, aceptada el 27 de noviembre.',
  'Keys at the office, call (515) 421-3310.': 'Llaves en la oficina, llama al (515) 421-3310.',
  'Charge $1,250.50 for unit 12.': 'Cobrar $1.250,50 por la unidad 12.'
};
async function fakeGoogle(list) {
  G.calls++; G.asked.push(...list);
  if (G.down) return {};
  const out = {};
  list.forEach(s => { if (FAKE[s]) out[s] = G.bad ? FAKE[s].replace(/\d/g, '9') : FAKE[s]; });
  return out;
}

(async () => {
  const db = new PGlite();
  let neonDown = false;
  const sql = async (q, p) => { if (neonDown) throw new Error('Neon down'); return (await db.query(q, p || [])).rows; };
  UT._setDeps({ sql, translateMany: fakeGoogle });

  let r = await UT.translate(['Please call the manager before going in.', 'Favor de llamar al gerente', 'Ya está limpio', '', '  ']);
  check('ingles nuevo -> Google', r.map['Please call the manager before going in.'] === 'Por favor llama al gerente antes de entrar.', r);
  check('lo que ya esta en español se queda igual', r.map['Favor de llamar al gerente'] === 'Favor de llamar al gerente' && r.map['Ya está limpio'] === 'Ya está limpio', r);
  check('a Google solo fue el ingles', G.asked.length === 1, G.asked);

  G.calls = 0;
  r = await UT.translate(['Please call the manager before going in.']);
  check('la segunda vez sale de la cache (Neon), sin Google', G.calls === 0 && r.map['Please call the manager before going in.'] === 'Por favor llama al gerente antes de entrar.', { calls: G.calls, r });
  const rows = await sql('select count(*)::int n from "_ui_translations"');
  check('una fila por texto', rows[0].n === 1, rows);

  r = await UT.translate(['From quote GS-Q-2026-0013, accepted Nov 27.', 'Keys at the office, call (515) 421-3310.']);
  check('numeros de cotizacion y telefono intactos', r.map['From quote GS-Q-2026-0013, accepted Nov 27.'] && r.map['Keys at the office, call (515) 421-3310.'], r);

  r = await UT.translate(['Charge $1,250.50 for unit 12.']);
  check('Google cambio el precio -> se queda en ingles (no hay traduccion)', !r.map['Charge $1,250.50 for unit 12.'], r);
  const saved = await sql('select count(*)::int n from "_ui_translations" where en like $1', ['Charge%']);
  check('y no se guarda en la cache', saved[0].n === 0, saved);

  G.bad = true;
  r = await UT.translate(['Please call the manager before going in.', 'Keys at the office, call (515) 421-3310.']);
  check('lo ya guardado no depende de Google', !!r.map['Please call the manager before going in.'], r);
  G.bad = false;

  G.down = true;
  r = await UT.translate(['A brand new note from the office.']);
  check('Google caido: sin error y sin traduccion (se ve en ingles)', r && r.map && !r.map['A brand new note from the office.'], r);
  G.down = false;

  neonDown = true;
  r = await UT.translate(['Please call the manager before going in.']);
  check('Neon caido: igual traduce con Google', r.map['Please call the manager before going in.'] === 'Por favor llama al gerente antes de entrar.', r);
  neonDown = false;

  /* Doble clic / dos pantallas a la vez: una sola fila. */
  FAKE['Two at once please.'] = 'Dos a la vez por favor.';
  await Promise.all([UT.translate(['Two at once please.']), UT.translate(['Two at once please.'])]);
  const two = await sql('select count(*)::int n from "_ui_translations" where en = $1', ['Two at once please.']);
  check('dos llamadas a la vez = una fila', two[0].n === 1, two);

  r = await UT.translate(new Array(500).fill(0).map((_, i) => 'Note number ' + i + ' for the crew'));
  check('tope por llamada (120)', G.asked.filter(s => /^Note number/.test(s)).length <= 120);

  /* Idioma por persona */
  check('sin idioma guardado = vacio', (await UT.getLang('Dana@GSOCD.com')) === '');
  const s1 = await UT.setLang('Dana@GSOCD.com', 'es');
  check('guardar ESP', s1.saved && (await UT.getLang('dana@gsocd.com')) === 'es', s1);
  await UT.setLang('dana@gsocd.com', 'en');
  check('cambiar a ENG (misma persona, sin repetir)', (await UT.getLang('DANA@gsocd.com')) === 'en');
  check('otra persona no cambia', (await UT.getLang('cfo@gsocd.com')) === '');
  neonDown = true;
  const s2 = await UT.setLang('dana@gsocd.com', 'es');
  check('Neon caido al guardar idioma: no truena', s2.saved === false && s2.language === 'es', s2);
  neonDown = false;

  check('keepsTokens: correo, telefono, orden, SKU, precio', TR.keepsTokens('Email ana@x.com re GS-1042-1012, SKU 111-76, $40', 'Correo ana@x.com sobre GS-1042-1012, SKU 111-76, $40')
    && !TR.keepsTokens('Unit 12 needs 3 keys', 'La unidad 12 necesita tres llaves'));
  check('looksSpanish', UT.looksSpanish('La unidad está lista') && !UT.looksSpanish('The unit is ready for the crew'));

  console.log(`\n${ok} OK, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ERR', e.stack); process.exit(1); });
