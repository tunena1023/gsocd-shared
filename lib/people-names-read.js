/* ============================================================
   gsocd-shared/lib/people-names-read.js -- quien hizo un cambio, con su NOMBRE (CFO 24/12/2026: "quiero que salga el
   nombre de la persona que hizo el cambio, y si se manda un tecnico tienen que ver el nombre del tecnico").

   Lo que la app guardo con un correo (cfo@gsocd.com, info@gsocd.com: QuickBooks, cambios de la oficina) sale con el
   nombre que Admin guarda en Settings PeopleEmailNames (Admin lib/people-names, del directorio de Microsoft):
   { "<correo>": { name, how, at } }. Lo que ya es un nombre (tecnicos, "Fernanda Sordo"), un ClientID, "Office" o
   "QuickBooks" se queda igual. Un correo sin nombre guardado se queda igual: nunca se inventa un nombre. Si Settings no
   se puede leer, lo ultimo que se leyo bien; si nunca se leyo, todo queda como esta (nunca truena).

   Aqui (lo usan los portales, via lib/order-detail):
     parse(text)                 { correo: nombre } limpio (sin nombres con "@")
     label(by, names)            el nombre de by, o by tal cual
     apply(rows, names)          los renglones con ChangedBy cambiado (copias; el original no se toca)
     cachedReader(readRows, opts) -> async read(g) -> { correo: nombre }   (copia de 5 min); forgetAll() para pruebas
   Prueba: node lib/people-names-read.test.js
============================================================ */
'use strict';
const AE = require('./app-emails');

const KEY = 'PeopleEmailNames';
const TTL_MS = 5 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const str = v => String(v == null ? '' : v).trim();
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(v));

function parse(text) {
  const out = {};
  let o = null;
  try { o = JSON.parse(String(text || '') || '{}'); } catch (e) { return out; }
  if (!o || typeof o !== 'object') return out;
  Object.keys(o).forEach(k => {
    const e = str(k).toLowerCase(), v = o[k], n = str(v && typeof v === 'object' ? v.name : v);
    if (isEmail(e) && n && !/@/.test(n)) out[e] = n;
  });
  return out;
}

function label(by, names) {
  const b = str(by);
  if (!b || !isEmail(b)) return by;
  const n = names && names[b.toLowerCase()];
  return n || by;
}

function apply(rows, names) {
  if (!Array.isArray(rows) || !names || !Object.keys(names).length) return rows;
  return rows.map(r => {
    if (!r || !isEmail(r.ChangedBy)) return r;
    const n = label(r.ChangedBy, names);
    return n === r.ChangedBy ? r : Object.assign({}, r, { ChangedBy: n });
  });
}

const READERS = new Set();
/* Pruebas: que la siguiente lectura vaya directo a Settings en todos los lectores. */
function forgetAll() { READERS.forEach(r => r.forget()); }
function cachedReader(readRows, opts) {
  opts = opts || {};
  const ttl = opts.ttlMs || TTL_MS;
  let last = null, at = 0, inflight = null;
  async function read(g) {
    if (last && Date.now() - at < ttl) return last;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const rows = await (readRows || AE.settingsRows)(g);
        let text = '';
        try { text = AE.readText(rows, KEY) || ''; } catch (e) { throw e; }
        last = parse(text); at = Date.now();
      } catch (e) {
        console.error('people-names: Settings not read, ' + (last ? 'using the last good copy' : 'history keeps what it has') + ' (' + str(e && e.message) + ')');
        at = Date.now() - ttl + RETRY_MS;
        if (!last) last = {};
      } finally { inflight = null; }
      return last;
    })();
    return inflight;
  }
  read.forget = () => { last = null; at = 0; inflight = null; };
  READERS.add(read);
  return read;
}

module.exports = { KEY, parse, label, apply, cachedReader, forgetAll, isEmail };
