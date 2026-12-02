/* ============================================================
   gsocd-shared lib/login-attempts.js -- cada intento de entrar al portal
   de clientes (Orders), para saber que paso cuando un cliente dice que no
   puede entrar (CFO 02/12/2026, caso Walden Point GS-1068: el cliente juraba
   que el ZIP y el telefono estaban bien y no quedo rastro de lo que escribio).

   Solo DIAGNOSTICO: no cambia como se entra. Antes solo quedaba el contador
   de errores en Clients, y solo si el Client ID estaba bien escrito.

   record(o) guarda un renglon en la tabla "_login_attempts" de Neon (la crea
   el codigo, como "_ui_translations"; no es lista de SharePoint):
     step    'client-number' (validate-client) | 'confirm' (verify-client)
     typed   lo que escribio en Client Number, tal cual (max 40)
     client  la cuenta que se encontro con eso ('' = ninguna)
     method  'phone' | 'zip' (solo en confirm)
     value   lo que escribio en el telefono / ZIP, SOLO si no coincidio o si
             el Client ID no existe (nunca se guarda el dato bueno)
     result  'asked to confirm' | 'remembered device' | 'ok' | 'no match' |
             'no match, locked 1 hour' | 'number not found' | 'locked' |
             'not set up' | 'error'
   y del navegador: browser, device (phone / computer), place (ciudad de la
   IP segun Vercel) y device_key (hash corto de IP + navegador: junta los
   intentos de la misma persona sin guardar la IP).
   Nunca tumba ni atrasa el login mas de TIMEOUT_MS: si Neon falla, no pasa nada.
   Prueba: node lib/login-attempts.test.js
============================================================ */
'use strict';
const crypto = require('crypto');

const TABLE = '"_login_attempts"';
const TIMEOUT_MS = 1200;
/* Solo con estos resultados se guarda lo que escribio en el telefono / ZIP (con 'ok' nunca). */
const KEEP_VALUE = ['no match', 'no match, locked 1 hour', 'number not found'];

let deps = null;
function d() { return deps || { sql: require('./sql-mirror').client() }; }
function _setDeps(x) { deps = x; ensured = null; }

let ensured = null;
function ensure(sql) {
  if (!ensured) {
    ensured = (async () => {
      await sql('create table if not exists ' + TABLE + ' (n bigserial primary key, at timestamptz not null default now(), env text, portal text, ' +
        'step text, typed text, client text, method text, value text, result text, browser text, device text, place text, device_key text)');
      await sql('create index if not exists "_login_attempts_at" on ' + TABLE + ' (at)');
    })().catch(e => { ensured = null; throw e; });
  }
  return ensured;
}

const cut = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
function header(h, name) {
  if (!h) return '';
  if (h[name] != null) return String(h[name]);
  const k = Object.keys(h).find(x => x.toLowerCase() === name);
  return k ? String(h[k]) : '';
}
function browserOf(ua) {
  return /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' :
    /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ua ? 'other' : '';
}
function decode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

/* El renglon (se exporta para la prueba). */
function rowOf(o, headers) {
  o = o || {};
  const h = headers || {};
  const ua = header(h, 'user-agent');
  const ip = header(h, 'x-forwarded-for').split(',')[0].trim() || header(h, 'x-real-ip');
  const city = decode(header(h, 'x-vercel-ip-city'));
  const region = header(h, 'x-vercel-ip-country-region');
  const browser = browserOf(ua);
  return {
    env: cut(o.env || process.env.VERCEL_ENV || 'local', 20),
    portal: cut(o.portal || 'Orders', 20),
    step: cut(o.step, 20),
    typed: cut(String(o.typed == null ? '' : o.typed).trim(), 40),
    client: cut(o.client, 40),
    method: o.step === 'confirm' ? (o.method === 'zip' ? 'zip' : 'phone') : '',
    value: o.step === 'confirm' && KEEP_VALUE.includes(o.result) ? cut(String(o.value == null ? '' : o.value).trim(), 12) : '',
    result: cut(o.result, 30),
    browser,
    device: browser === 'iOS' || browser === 'Android' || /Mobile/.test(ua) ? 'phone' : ua ? 'computer' : '',
    place: cut([city, region].filter(Boolean).join(', '), 60),
    device_key: ip || ua ? crypto.createHash('sha256').update(ip + '|' + ua).digest('hex').slice(0, 10) : ''
  };
}

const COLS = ['env', 'portal', 'step', 'typed', 'client', 'method', 'value', 'result', 'browser', 'device', 'place', 'device_key'];

async function write(sql, row) {
  await ensure(sql);
  await sql('insert into ' + TABLE + ' (' + COLS.join(', ') + ') values (' + COLS.map((c, i) => '$' + (i + 1)).join(', ') + ')', COLS.map(c => row[c]));
}

/* Nunca lanza; espera a lo mucho TIMEOUT_MS (en Vercel la funcion se congela al contestar, por eso se espera). */
async function record(o, headers) {
  try {
    const { sql } = d();
    if (!sql) return false;
    const row = rowOf(o, headers);
    let timer;
    /* El error de write se atrapa aqui mismo: si llega despues del tiempo, no queda una promesa rechazada suelta. */
    const w = write(sql, row).then(() => true, e => { warn(e); return false; });
    const done = await Promise.race([w, new Promise(r => { timer = setTimeout(() => r(false), TIMEOUT_MS); })]);
    clearTimeout(timer);
    return done;
  } catch (e) {
    warn(e);
    return false;
  }
}
function warn(e) {
  try { console.warn('login-attempts: not saved (' + String(e && e.message || e).slice(0, 160) + ')'); } catch (x) { /* nada */ }
}

module.exports = { record, rowOf, browserOf, TABLE, _setDeps };
