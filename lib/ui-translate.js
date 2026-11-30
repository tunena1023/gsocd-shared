/* ============================================================
   gsocd-shared lib/ui-translate.js -- textos libres en ingles -> español
   para quien escogio ESP (Admin, CFO 30/11/2026), con cache en Neon.

   - translate(texts): { map: { ingles: español } }. Lo que ya esta en
     español se regresa igual (no se traduce al ingles ni se toca). Cada
     texto se traduce UNA vez: se guarda en la tabla "_ui_translations"
     (la crea el codigo; no es lista de SharePoint) y la siguiente vez sale
     de ahi. A Google (lib/translate.js, gratis) solo va lo nuevo.
     Si Google cambio un correo, telefono, numero de orden, SKU, precio o
     numero, esa traduccion no se usa: se queda en ingles.
     Si Neon o Google fallan: lo que se pudo, nunca un error.
   - getLang(email) / setLang(email, 'es'|'en'): idioma de cada persona,
     tabla "_ui_lang" (por correo, en minusculas).
   Prueba: node lib/ui-translate.test.js
============================================================ */
'use strict';
const crypto = require('crypto');

const MAX_TEXTS = 120;      /* por llamada */
const MAX_LEN = 2000;       /* una nota mas larga se queda en ingles */
const T_TABLE = '"_ui_translations"';
const L_TABLE = '"_ui_lang"';

let deps = null;
function d() {
  if (deps) return deps;
  return {
    sql: require('./sql-mirror').client(),
    translateMany: require('./translate').translateMany
  };
}
function _setDeps(x) { deps = x; ensured = null; }

let ensured = null;
function ensure(sql) {
  if (!ensured) {
    ensured = (async () => {
      await sql('create table if not exists ' + T_TABLE + ' (h text primary key, en text not null, es text not null, at timestamptz not null default now())');
      await sql('create table if not exists ' + L_TABLE + ' (email text primary key, lang text not null, at timestamptz not null default now())');
    })().catch(e => { ensured = null; throw e; });
  }
  return ensured;
}
const hashOf = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 40);
const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/* Igual que el navegador (i18n.js): ¿ya esta en español? */
const ES_W = /^(de|la|el|que|y|en|los|las|por|para|con|una|un|se|del|al|es|está|esta|no|lo|le|su|sus|pero|como|más|ya|muy|hay|son|fue|favor|gracias|cuando|donde|también)$/;
const EN_W = /^(the|and|to|of|for|is|with|on|at|it|this|be|please|was|will|are|from|by|has|have|not|you|we|they|after|before|can|should|if|when|all|an|a|or)$/;
function looksSpanish(s) {
  const str = String(s || '');
  if (/[áéíóúñ¿¡]/i.test(str)) return true;
  let es = 0, en = 0;
  str.toLowerCase().split(/[^a-záéíóúñü]+/).forEach(w => { if (ES_W.test(w)) es++; else if (EN_W.test(w)) en++; });
  return es > en;
}

async function translate(texts) {
  const { sql, translateMany } = d();
  const keepsTokens = require('./translate').keepsTokens;
  const list = [...new Set((Array.isArray(texts) ? texts : []).map(clean).filter(Boolean))].slice(0, MAX_TEXTS);
  const map = {};
  const todo = [];
  list.forEach(s => {
    if (s.length > MAX_LEN || !/[A-Za-z]{2}/.test(s)) return;
    if (looksSpanish(s)) { map[s] = s; return; }
    todo.push(s);
  });
  if (!todo.length) return { map };

  let cacheOk = false;
  if (sql) {
    try {
      await ensure(sql);
      const rows = await sql('select h, es from ' + T_TABLE + ' where h = any($1)', [todo.map(hashOf)]);
      const byH = {};
      (rows || []).forEach(r => { byH[r.h] = r.es; });
      todo.forEach(s => { const es = byH[hashOf(s)]; if (es) map[s] = es; });
      cacheOk = true;
    } catch (e) { console.error('ui-translate cache:', e.message); }
  }
  const missing = todo.filter(s => !map[s]);
  if (!missing.length) return { map };

  let fresh = {};
  try { fresh = await translateMany(missing) || {}; } catch (e) { fresh = {}; }
  const toSave = [];
  missing.forEach(s => {
    const es = clean(fresh[s] || fresh[s.replace(/\n/g, ' ')] || '');
    if (!es || !keepsTokens(s, es)) return;
    map[s] = es;
    toSave.push([hashOf(s), s, es]);
  });
  if (sql && cacheOk && toSave.length) {
    try {
      for (const r of toSave) await sql('insert into ' + T_TABLE + ' (h, en, es) values ($1, $2, $3) on conflict (h) do nothing', r);
    } catch (e) { console.error('ui-translate save:', e.message); }
  }
  return { map };
}

async function getLang(email) {
  const { sql } = d();
  const em = clean(email).toLowerCase();
  if (!sql || !em) return '';
  try {
    await ensure(sql);
    const rows = await sql('select lang from ' + L_TABLE + ' where email = $1', [em]);
    return rows && rows[0] ? rows[0].lang : '';
  } catch (e) { console.error('ui-lang get:', e.message); return ''; }
}
async function setLang(email, lang) {
  const { sql } = d();
  const em = clean(email).toLowerCase();
  const l = lang === 'es' ? 'es' : 'en';
  if (!sql || !em) return { saved: false, language: l };
  try {
    await ensure(sql);
    await sql('insert into ' + L_TABLE + ' (email, lang, at) values ($1, $2, now()) on conflict (email) do update set lang = excluded.lang, at = now()', [em, l]);
    return { saved: true, language: l };
  } catch (e) { console.error('ui-lang set:', e.message); return { saved: false, language: l }; }
}

module.exports = { translate, getLang, setLang, looksSpanish, hashOf, _setDeps };
