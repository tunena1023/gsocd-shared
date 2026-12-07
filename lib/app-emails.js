/* ============================================================
   gsocd-shared/lib/app-emails.js -- los correos que usa la app (quien recibe los avisos y que buzones usa), escogidos en
   Admin › Developer › Settings › Emails the app uses (CFO 07/12/2026: "todo se basa en el email, nada debe ir escrito
   a mano"). Se guardan en Settings, llave AppEmails: JSON { values: { from: 'x@gsocd.com', officeTo: ['a@..', 'b@..'] },
   meta: { from: { by, at } } } con el formato seguro de Admin lib/settings-json (renglon indicador + copia con huella).

   De cada uno manda: lo guardado -> la variable de Vercel de hoy -> el default de hoy. Sin nada guardado, todo igual
   que antes. Algo guardado vacio o mal escrito no cuenta (sigue la variable). Si Settings no se puede leer, se usa lo
   ultimo que se leyo bien; si nunca se leyo, la variable y el default (como antes).

   Aqui (lo usan los 3 portales):
     readText(rows, key)      texto de una llave de Settings (formato seguro o en trozos); error si esta danado
     parse(text)              { values, meta } limpio (solo correos validos, en minusculas)
     resolve(slots, saved, env) -> { id: { value, source: 'saved' | 'server' | 'default' | 'same' } }
     install(notify, opts)    le da a lib/notify sus direcciones (from, replyTo, officeTo, alertTo), leidas cada 60 s
                              de Settings con el mismo graph con que se manda el correo (en pruebas, el de mentira)
   Prueba: node lib/app-emails.test.js
============================================================ */
'use strict';
const crypto = require('crypto');

const KEY = 'AppEmails';
const TTL_MS = 60 * 1000;
/* Si la lectura falla, se vuelve a intentar a los 10 s (mientras, lo ultimo bueno). */
const RETRY_MS = 10 * 1000;

/* Las de lib/notify (los 3 portales mandan con ellas). Admin agrega las suyas (Admin lib/app-emails.js). */
const NOTIFY_SLOTS = {
  from: { env: 'NOTIFY_FROM', def: 'orders@gsocd.com' },
  replyTo: { env: 'NOTIFY_REPLY_TO', def: 'orders@gsocd.com' },
  officeTo: { env: 'NOTIFY_OFFICE_TO', def: 'orders@gsocd.com', many: true },
  alertTo: { env: 'NOTIFY_ALERT_TO', def: 'CFO@gsocd.com', many: true }
};

const str = v => String(v == null ? '' : v).trim();
const EMAIL_RE = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()"]+$/;
const isEmail = v => EMAIL_RE.test(str(v));
const emailsOf = v => (Array.isArray(v) ? v : str(v).split(/[,;\s]+/)).map(x => str(x).toLowerCase()).filter(isEmail)
  .filter((x, i, a) => a.indexOf(x) === i);

/* ---------- leer la llave (mismo formato que Admin lib/settings-json readSafe) ---------- */
const hashOf = t => crypto.createHash('sha1').update(String(t), 'utf8').digest('hex').slice(0, 12);
function rowsForKey(rows, key) {
  const re = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:#(\\d+))?$');
  return (rows || []).filter(it => it && it.fields && re.test(String(it.fields.Key || '')))
    .map(it => ({ it, n: Number((String(it.fields.Key).match(re) || [])[1] || 1) }))
    .sort((a, b) => a.n - b.n);
}
function parsePtr(v) {
  if (typeof v !== 'string' || !/^\{"\$gsj":/.test(v)) return null;
  try { const p = JSON.parse(v); return p && p.$gsj && typeof p.s === 'string' ? p : null; } catch (e) { return null; }
}
/* null = no existe. Error (code SETTINGS_UNREADABLE) si la copia no esta completa o su huella no cuadra. */
function readText(rows, key) {
  const heads = rowsForKey(rows, key).filter(r => r.n === 1).map(r => r.it)
    .sort((a, b) => (Number(a.id) - Number(b.id)) || String(a.id).localeCompare(String(b.id)));
  const head = heads[0];
  if (!head) return null;
  const ptr = parsePtr(head.fields.Value);
  if (!ptr) return rowsForKey(rows, key).map(r => r.it.fields.Value || '').join('');
  if (!ptr.n) { if (!ptr.len) return ''; throw unreadable(key); }
  const byN = {};
  rowsForKey(rows, key + '~' + ptr.s).forEach(r => { if (r.n <= ptr.n && byN[r.n] === undefined) byN[r.n] = r.it.fields.Value || ''; });
  let text = '';
  for (let n = 1; n <= ptr.n; n++) { if (byN[n] === undefined) throw unreadable(key); text += byN[n]; }
  if (text.length !== ptr.len || hashOf(text) !== ptr.h) throw unreadable(key);
  return text;
}
function unreadable(key) { const e = new Error('Settings "' + key + '" could not be read (damaged)'); e.code = 'SETTINGS_UNREADABLE'; return e; }

/* ---------- limpiar ---------- */
/* { values, meta } con solo correos validos; un valor vacio no se guarda (= no hay nada guardado de ese). */
function parse(text) {
  let o = text;
  if (typeof text === 'string') { if (!text) return { values: {}, meta: {} }; try { o = JSON.parse(text); } catch (e) { throw unreadable(KEY); } }
  if (!o || typeof o !== 'object') return { values: {}, meta: {} };
  const values = {}, meta = {};
  Object.keys(o.values || {}).forEach(id => {
    const raw = o.values[id];
    const list = emailsOf(raw);
    if (!list.length) return;
    values[id] = Array.isArray(raw) ? list : list[0];
  });
  Object.keys(o.meta || {}).forEach(id => { const m = o.meta[id]; if (m && typeof m === 'object') meta[id] = { by: str(m.by).toLowerCase(), at: str(m.at) }; });
  return { values, meta };
}

/* ---------- resolver ---------- */
/* slots: { id: { env, def, many, same } }. same: 'otroId' = sin nada guardado, lo mismo que ese (sin su propia variable). */
function resolve(slots, saved, env) {
  env = env || process.env;
  const vals = (saved && saved.values) || saved || {};
  const out = {};
  const one = id => {
    if (out[id]) return out[id];
    const s = slots[id] || {};
    const shape = list => (s.many ? list : (list[0] || ''));
    const sv = emailsOf(vals[id]);
    if (sv.length) return (out[id] = { value: shape(sv), source: 'saved' });
    const ev = s.env ? str(env[s.env]) : '';
    /* La variable tal cual la usaba el codigo (p. ej. 'CFO@gsocd.com'), como antes: si tiene algo, manda. */
    if (ev) return (out[id] = { value: s.many ? ev.split(/[,;\s]+/).map(str).filter(Boolean) : ev, source: 'server' });
    if (s.same && slots[s.same]) { const r = one(s.same); return (out[id] = { value: s.many ? [].concat(r.value) : [].concat(r.value)[0] || '', source: 'same', same: s.same }); }
    const d = s.def;
    return (out[id] = { value: s.many ? (d ? [].concat(d) : []) : str(d), source: 'default' });
  };
  Object.keys(slots).forEach(one);
  return out;
}

/* Lo guardado de los cuatro de lib/notify (lo que no esta guardado, notify lo toma de su variable y su default). */
function notifyValues(saved) {
  const vals = (saved && saved.values) || {};
  const out = {};
  Object.keys(NOTIFY_SLOTS).forEach(id => { const l = emailsOf(vals[id]); if (l.length) out[id] = NOTIFY_SLOTS[id].many ? l : l[0]; });
  return out;
}

/* ---------- a lib/notify ----------
   Settings con el graph que se le da (el mismo con que notify manda: en produccion el de cada portal, en pruebas el de
   mentira; asi una prueba nunca sale a Microsoft). */
async function settingsRows(g) {
  if (!g || typeof g.graphFetch !== 'function' || typeof g.siteListPath !== 'function') throw new Error('no graph to read Settings');
  let url = g.siteListPath(g.SETTINGS_LIST || 'Settings') + '?$expand=fields&$top=200';
  const out = [];
  for (let i = 0; url && i < 20; i++) {
    const d = await g.graphFetch(url);
    out.push(...((d && d.value) || []));
    url = (d && d['@odata.nextLink']) || null;
  }
  return out;
}
/* Copia de 60 s; si la lectura falla, lo ultimo bueno (nunca truena). readRows(g) -> renglones de Settings. */
function cachedReader(readRows, opts) {
  opts = opts || {};
  const ttl = opts.ttlMs || TTL_MS;
  let last = null, at = 0, inflight = null, err = '';
  async function read(g) {
    if (last && Date.now() - at < ttl) return last;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const saved = parse(readText(await readRows(g), KEY));
        last = saved; at = Date.now(); err = '';
      } catch (e) {
        err = str(e && e.message) || 'read failed';
        console.error('app-emails: Settings not read, using ' + (last && !last.unread ? 'the last good copy' : 'the server settings') + ' (' + err + ')');
        at = Date.now() - ttl + RETRY_MS;
        if (!last) last = { values: {}, meta: {}, unread: true };
      } finally { inflight = null; }
      return last;
    })();
    return inflight;
  }
  /* Despues de guardar en esta instancia: la siguiente lectura va directo a Settings. */
  read.reset = () => { at = 0; inflight = null; };
  read.forget = () => { last = null; at = 0; inflight = null; err = ''; };
  read.error = () => err;
  read.last = () => last;
  return read;
}
/* opts.readRows(g) si el portal lee Settings de otra forma; si no, con el graph que notify recibe. */
function install(notify, opts) {
  opts = opts || {};
  if (!notify || typeof notify.setAddresses !== 'function') return null;
  const read = opts.reader || cachedReader(opts.readRows || settingsRows, opts);
  notify.setAddresses(async g => notifyValues(await read(g)));
  return read;
}

module.exports = { KEY, NOTIFY_SLOTS, TTL_MS, readText, parse, resolve, notifyValues, settingsRows, cachedReader, install, emailsOf, isEmail, hashOf };
