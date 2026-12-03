/* ============================================================
   gsocd-shared lib/tour-state.js -- los recorridos guiados (tour/tour.js): si la persona ya lo termino o lo
   cerro, y en que paso iba, para que salga solo UNA vez y nunca regrese solo, en ningun aparato (CFO 02/12/2026:
   el de Marketing "sigue apareciendo despues de haberse completado y es molesto"; el del chat de la orden sale
   asi desde el principio). Lo usan Admin y Tech con su propio endpoint de unas lineas (tour-state.js): el
   portal dice QUIEN es (Admin: el correo del token; Tech: "tech:<id>" de la sesion), nunca el navegador.

   Tabla "_tour_state" de Neon (la crea el codigo, como "_login_attempts"; no es lista de SharePoint: es una
   preferencia de pantalla, no un dato de la operacion):
     who (correo o tech:<id>), tour ('order-chat'), pos (llave del paso donde iba), done_at, how
     ('finished' | 'closed'), updated_at. Una fila por persona y recorrido.
   "Listo" es para siempre: done_at = coalesce(lo que habia, lo nuevo) en el MISMO upsert, asi un guardado de
   posicion que llega tarde (dos peticiones a la vez) nunca lo regresa. Nada lo vuelve a prender (el boton "?"
   lo repite cuando la persona quiera).
   Si Neon no contesta: 503 (nunca "no lo ha visto"); la pantalla entonces no lo arranca sola esa vez.
   Sin SQL_MIRROR_URL (pruebas en esta computadora, mocks): en memoria.

   handler(event, { who }) -> { statusCode, headers, body } (endpoint de Vercel por el adaptador de cada portal)
     POST { action: 'get', tour }                      -> { state: { done, pos, at } }
     POST { action: 'save', tour, pos?, done?, how? }  -> { state }
   state(who, tour) / save(who, tour, { pos?, done?, how? }) para usarlo sin endpoint. Prueba: node lib/tour-state.test.js
============================================================ */
'use strict';

const TABLE = '"_tour_state"';
const TOUR_RE = /^[a-z0-9-]{1,40}$/;
const KEY_RE = /^[A-Za-z0-9/:_.-]{1,80}$/;

let deps = null;
function d() {
  if (deps) return deps;
  let sql = null;
  try { sql = require('./sql-mirror').client(); } catch (e) { sql = null; }
  return { sql };
}
function _setDeps(x) { deps = x; ensured = null; mem.clear(); }

let ensured = null;
function ensure(sql) {
  if (!ensured) {
    ensured = (async () => {
      await sql('create table if not exists ' + TABLE + ' (who text not null, tour text not null, pos text, done_at timestamptz, how text, ' +
        'updated_at timestamptz not null default now(), primary key (who, tour))');
    })().catch(e => { ensured = null; throw e; });
  }
  return ensured;
}

/* sin base (pruebas locales): en memoria, con la misma regla de "listo para siempre" */
const mem = new Map();
function memSave(who, tour, pos, hasPos, doneAt, how) {
  const k = who + '|' + tour, cur = mem.get(k) || { pos: null, done_at: null, how: null };
  const row = { pos: hasPos ? pos : cur.pos, done_at: cur.done_at || doneAt, how: cur.how || how, updated_at: new Date() };
  mem.set(k, row);
  return row;
}

const bad = (m, status) => Object.assign(new Error(m), { status: status || 400 });
const cleanWho = w => String(w == null ? '' : w).trim().toLowerCase().slice(0, 200);
function check(who, tour) {
  if (!who) throw bad('Please sign in again.', 401);
  if (!TOUR_RE.test(String(tour || ''))) throw bad('Unknown tour.');
}
const stateOf = r => ({
  done: !!(r && r.done_at),
  pos: r && r.pos ? { key: String(r.pos) } : null,
  at: r && (r.updated_at || r.done_at) ? new Date(r.updated_at || r.done_at).toISOString() : null
});

async function state(who0, tour) {
  const who = cleanWho(who0);
  check(who, tour);
  const { sql } = d();
  if (!sql) return stateOf(mem.get(who + '|' + tour));
  try {
    await ensure(sql);
    const rows = await sql('select pos, done_at, how, updated_at from ' + TABLE + ' where who = $1 and tour = $2', [who, tour]);
    return stateOf(rows[0]);
  } catch (e) {
    throw Object.assign(new Error('Try again in a moment.'), { status: 503, cause: e });
  }
}

/* o = { pos?: { key } | null, done?: true, how?: 'finished' | 'closed' } */
async function save(who0, tour, o) {
  const who = cleanWho(who0);
  check(who, tour);
  o = o || {};
  const hasPos = o.pos !== undefined;
  let pos = null;
  if (hasPos && o.pos !== null) {
    const k = o.pos && typeof o.pos === 'object' ? String(o.pos.key || '') : '';
    if (!KEY_RE.test(k)) throw bad('Step is not valid.');
    pos = k;
  }
  const doneAt = o.done ? new Date() : null;
  const how = o.done ? (o.how === 'finished' ? 'finished' : 'closed') : null;
  const { sql } = d();
  if (!sql) return stateOf(memSave(who, tour, pos, hasPos, doneAt, how));
  try {
    await ensure(sql);
    const rows = await sql('insert into ' + TABLE + ' (who, tour, pos, done_at, how, updated_at) values ($1, $2, $3, $4, $5, now()) ' +
      'on conflict (who, tour) do update set pos = case when $6 then excluded.pos else ' + TABLE + '.pos end, ' +
      'done_at = coalesce(' + TABLE + '.done_at, excluded.done_at), how = coalesce(' + TABLE + '.how, excluded.how), updated_at = now() ' +
      'returning pos, done_at, how, updated_at', [who, tour, pos, doneAt, how, hasPos]);
    return stateOf(rows[0]);
  } catch (e) {
    throw Object.assign(new Error('Not saved. Try again in a moment.'), { status: 503, cause: e });
  }
}

const json = (status, obj) => ({ statusCode: status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) });

async function handler(event, opts) {
  event = event || {};
  if (event.httpMethod && event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  let b = event.body;
  if (typeof b === 'string') { try { b = JSON.parse(b || '{}'); } catch (e) { b = {}; } }
  b = b && typeof b === 'object' ? b : {};
  const who = opts && opts.who;
  try {
    const action = String(b.action || 'get');
    if (action === 'get') return json(200, { state: await state(who, b.tour) });
    if (action === 'save') return json(200, { state: await save(who, b.tour, { pos: b.pos, done: b.done === true, how: b.how }) });
    return json(400, { error: 'Unknown action.' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.warn('tour-state: ' + String((e.cause && e.cause.message) || e.message).slice(0, 200));
    return json(status, { error: status >= 500 ? 'Try again in a moment.' : e.message });
  }
}

module.exports = { handler, state, save, TABLE, _setDeps };
