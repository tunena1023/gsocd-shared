/* ============================================================
   gsocd-shared/lib/order-chat.js -- el chat de cada orden (CFO 02/12/2026, "idea 2").

   Cada orden tiene su chat: oficina (Admin), supervisores y tecnicos (Tech). El cliente NUNCA lo ve.
   Lo que el cliente escribio en su orden cae en el chat como mensaje del cliente (se arma al leer, no se guarda):
     nota al pedir (Orders.Notes), nota de acceso (Orders.OfficeNeedNotes), notas del lapicito que escribio el
     cliente ('Service Note' de OrderHistory) y su razon del retraso ('Materials Ready Cancelled' del cliente).
   Tambien la nota interna vieja (Orders.InternalNotes) y la que se mando al tecnico ('Internal Note' / 'Sent'),
   con quien y cuando de su renglon de historial: asi no se pierde nada y no hay migracion.

   Donde vive (Neon primero, SharePoint de respaldo por el camino normal: ctx.createListItem -> sql-mirror/sql-first):
     OrderChat      un renglon por mensaje: Title = OrderID, OrderID, MessageId (unico; con clientKey sale del
                    clientKey, asi un doble clic o un reintento no hace dos), ByName/Email/Role, Text, At,
                    FileKind (photo/doc), FileItemId/FileName/FileSize, SentToClientBy/At, ClientHistoryId.
     OrderChatSeen  UN renglon por persona y orden: Who, WhoEmail (la llave de la persona), WhoRole y Seen =
                    JSON { "<id de mensaje>": "<cuando lo vio>" } (mensajes reales y armados). Se agrega, nunca se
                    quita; con If-Match y reintento. (El spec decia un renglon por persona y mensaje: asi son
                    cientos de renglones por chat abierto; esto es lo mismo en un renglon.)
     Archivos       <TechPhotos>/<ClientID - Negocio>/<OrderID>/Chat/ (la carpeta de la orden, pero el portal del
                    cliente solo lista Photos/ y los renglones de OrderDocuments: Chat/ nunca le sale).
     Settings       OrderChatSendToClient = {"office":true,"supervisor":false,"technician":false} (quien puede
                    mandarle al cliente). Clients.ChatNotesToClient (Si/No, default No): el interruptor por cliente.
   "Send to client": renglon de OrderHistory ChangeType 'GS Note' (el cliente lo ve en su historial como "Note from
   GS Solutions"), y una COPIA del archivo donde el cliente lo puede abrir: documento -> <orden>/Documents + renglon
   de OrderDocuments (UploadedBy Office); foto -> <orden>/Photos. El archivo del chat se queda donde estaba.

   Palomitas: una = mandado; dos grises = alguien (que no es quien lo escribio) lo vio; dos doradas: si lo escribio la
   oficina, lo vio toda la gente de la orden (supervisor + tecnicos); si lo escribio alguien de la orden (o es del
   cliente), lo vio el resto de la gente de la orden Y al menos una persona de la oficina (ticksFor).

   Uso (los 3 portales le pasan su lib/graph):
     const chat = require('gsocd-shared/lib/order-chat');
     await chat.list(graph, orderId, { viewer })          viewer = { name, email, role: 'Office'|'Supervisor'|'Technician' }
     await chat.post(graph, orderId, { viewer, text, file, clientKey })
     await chat.markSeen(graph, orderId, { viewer, ids })
     await chat.sendToClient(graph, orderId, messageId, { viewer })
     startUpload / finishUpload / fileUrl, unreadCounts, recent, getSettings / setSettings
     forClient(historyRows, { photoUrl })   los renglones 'GS Note' para el portal del cliente (foto con liga firmada)
   Las acciones de las pantallas (permisos incluidos) estan en lib/order-chat-api.js.
   Prueba: node lib/order-chat.test.js (PGlite + SharePoint falso).
============================================================ */
'use strict';
const crypto = require('crypto');

const CHAT_LIST = 'OrderChat';
const SEEN_LIST = 'OrderChatSeen';
const HISTORY_LIST = 'OrderHistory';
const ORDERS_LIST = 'Orders';
const CLIENTS_LIST = 'Clients';
const SETTINGS_LIST = 'Settings';
const TECHS_LIST = 'Techs';
const SA_LIST = 'ServiceAssignments';
const SCHED_LIST = 'Scheduling';
const DOCS_LIST = 'OrderDocuments';
const SETTINGS_KEY = 'OrderChatSendToClient';
const CLIENT_SWITCH = 'ChatNotesToClient';
const GS_NOTE = 'GS Note';
const DEFAULT_PERM = Object.freeze({ office: true, supervisor: false, technician: false });
const ROLES = ['Office', 'Supervisor', 'Technician'];
const MAX_TEXT = 2000;
const MAX_BYTES = 25 * 1024 * 1024;
const SIMPLE_PUT = 4 * 1024 * 1024;
const CHUNK = 320 * 1024 * 10;
/* Un "Send to client" a medias (la persona lo pico y algo fallo) se puede volver a intentar despues de esto. */
const CLAIM_MS = 2 * 60 * 1000;
/* Lo que se escribio antes de que existiera el chat no sale como "nuevo" (si no, al estrenarlo todas las ordenes
   con nota del cliente saldrian con "2 new"). ORDER_CHAT_UNREAD_FROM para moverlo. */
const UNREAD_FROM = process.env.ORDER_CHAT_UNREAD_FROM || '2026-12-03T06:00:00Z';
const PHOTOS_FOLDER = () => process.env.GRAPH_PHOTOS_FOLDER || 'TechPhotos';
/* Archivos que no se aceptan en el chat (programas). Todo lo demas si (fotos, PDF, Word, Excel...). */
const BLOCKED = ['exe', 'bat', 'cmd', 'com', 'msi', 'scr', 'ps1', 'vbs', 'js', 'jar', 'sh', 'apk', 'app', 'dll', 'html', 'htm', 'svg'];
const IMAGE = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif'];

let deps = {};
/* Pruebas: { sql, push, now, fetch, pushTimeoutMs } */
function _setDeps(x) { deps = x || {}; ensured = new WeakMap(); settingsCache = null; inflight.clear(); lqs = new WeakMap(); links = new WeakMap(); }
const now = () => (deps.now ? new Date(deps.now()) : new Date());
const nowIso = () => now().toISOString();

const str = v => String(v == null ? '' : v).trim();
const low = v => str(v).toLowerCase();
const names = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
const hash = s => crypto.createHash('sha1').update(String(s)).digest('hex');
const fieldsOf = it => (it && it.fields) ? it.fields : (it || {});
const etagOf = it => (it && (it['@odata.etag'] || it.eTag)) || (it && it.fields && it.fields['@odata.etag']) || null;
const extOf = n => { const m = String(n || '').toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; };
const truthy = v => v === true || v === 1 || /^(true|yes|1)$/i.test(String(v == null ? '' : v));
function httpError(status, msg, code) { const e = new Error(msg); e.status = status; if (code) e.code = code; return e; }

/* ctx = { graph, push, portal } (Admin y Tech igual); tambien sirve el graph solo. */
const G = ctx => (ctx && ctx.graph && typeof ctx.graph.graphFetch === 'function') ? ctx.graph : ctx;
function pushOf(ctx) {
  if (deps.push) return deps.push;
  if (ctx && ctx.graph && ctx.push) return ctx.push;
  try { return require('./push')(G(ctx)); } catch (e) { return null; }
}
/* list-query por portal (una por graph, para que su cache de 60 s sirva). */
let lqs = new WeakMap();
function lqOf(ctx) {
  let l = lqs.get(ctx);
  if (!l) { l = require('./list-query')(ctx); lqs.set(ctx, l); }
  return l;
}
const isMissing = e => !!e && (Number(e.status) === 404 || /does not exist|itemNotFound|list .* not found/i.test(String(e.message || '')));
/* Lectura de las listas del chat: si la lista todavia no existe, vacio (la crea sp-heal / ensureStore). */
async function readChatList(fn) {
  try { return await fn(); } catch (e) { if (isMissing(e)) return []; throw e; }
}

/* ---------------- tablas en Neon ----------------
   Las listas nuevas no tenian tabla en Neon (las 52 de antes se hicieron a mano con tools/sql/schema.sql). Con
   "guardar en SQL primero" sin tabla el guardado truena, asi que el chat crea las suyas la primera vez (como
   _login_attempts), con las mismas columnas de sistema que las demas. Sin SQL_MIRROR_URL no hace nada. */
const SYS_COLS = '"id" bigint primary key, "created_at" timestamptz not null default now(), "modified_at" timestamptz not null default now(), ' +
  '"created_by" text, "modified_by" text, "etag" text, "sp_id" bigint';
const TABLES = {
  [CHAT_LIST]: { cols: ['Title', 'OrderID', 'MessageId', 'ClientKey', 'ByName', 'ByEmail', 'ByRole', 'Text', 'At', 'FileKind', 'FileItemId', 'FileName',
    'SentToClientBy', 'SentToClientAt', 'ClientHistoryId'], numeric: ['FileSize'], index: ['OrderID', 'MessageId'] },
  [SEEN_LIST]: { cols: ['Title', 'OrderID', 'Who', 'WhoEmail', 'WhoRole', 'Seen', 'At'], numeric: [], index: ['OrderID', 'WhoEmail'] }
};
let ensured = new WeakMap();
function sqlClient() {
  if (deps.sql !== undefined) return deps.sql;
  try { return require('./sql-mirror').client(); } catch (e) { return null; }
}
async function ensureStore() {
  const sql = sqlClient();
  if (!sql) return false;
  if (!ensured.has(sql)) {
    const p = (async () => {
      for (const [t, d] of Object.entries(TABLES)) {
        const q = '"' + t + '"';
        await sql('create table if not exists ' + q + ' (' + SYS_COLS + ', ' + d.cols.map(c => '"' + c + '" text').concat(d.numeric.map(c => '"' + c + '" numeric')).join(', ') + ')');
        for (const c of d.index) await sql('create index if not exists "ix_' + t + '_' + c + '" on ' + q + ' ("' + c + '")');
      }
      try { require('./sql-mirror')._clearCache(); } catch (e) { /* nada */ }
      return true;
    })();
    ensured.set(sql, p);
    p.catch(e => { ensured.delete(sql); console.error('order-chat: tables not ready in SQL (' + e.message + ')'); });
  }
  /* Si SQL no contesta no se detiene nada: el guardado va por el hibrido de sql-first. */
  let t;
  return Promise.race([ensured.get(sql), new Promise(r => { t = setTimeout(() => r(false), deps.ensureMs || 3000); })])
    .catch(() => false).finally(() => clearTimeout(t));
}

/* ---------------- quien ---------------- */
function cleanViewer(v) {
  v = v || {};
  const name = str(v.name).slice(0, 120), email = low(v.email).slice(0, 160), id = low(v.id).slice(0, 80);
  const role = ROLES.indexOf(v.role) !== -1 ? v.role : '';
  if (!name || !role) throw httpError(401, 'Sign in again.');
  /* La llave de la persona: Tech manda id 'tech:<id de Techs>'; Admin su correo. */
  return { name, email, id, role, key: id || email || 'name:' + low(name) };
}
const permKey = role => role === 'Office' ? 'office' : role === 'Supervisor' ? 'supervisor' : role === 'Technician' ? 'technician' : '';
/* Rol de un nombre que sale del historial: Techs (Employee = Technician; Supervisor/Developer = Supervisor), si no, oficina. */
function roleOfName(name, techs) {
  const n = low(name);
  if (!n) return 'Office';
  const t = (techs || []).find(r => { const f = fieldsOf(r); return low((f.FirstName || '') + ' ' + (f.LastName || '')) === n; });
  if (!t) return 'Office';
  return String(fieldsOf(t).Role || 'Employee') === 'Employee' ? 'Technician' : 'Supervisor';
}

/* ---------------- lecturas ---------------- */
async function readOrder(ctx, orderId) {
  const rows = await lqOf(ctx).fetchByField(ORDERS_LIST, 'OrderID', orderId);
  const it = rows.find(r => r.fields && str(r.fields.OrderID || r.fields.Title) === orderId);
  return it || null;
}
async function readClient(ctx, clientId) {
  if (!clientId) return null;
  const rows = await lqOf(ctx).fetchByField(CLIENTS_LIST, 'ClientID', clientId, { fallback: true });
  return rows.find(r => r.fields && low(r.fields.ClientID) === low(clientId)) || null;
}
async function readTechs(ctx) {
  try { return await lqOf(ctx).fetchAllCached(TECHS_LIST); } catch (e) { console.warn('order-chat: Techs not read (' + e.message + ')'); return []; }
}
async function readHistory(ctx, orderIds) {
  return (await lqOf(ctx).fetchByValues(HISTORY_LIST, 'OrderID', orderIds)).filter(r => r.fields);
}
async function readChat(ctx, orderIds) {
  return readChatList(async () => (await lqOf(ctx).fetchByValues(CHAT_LIST, 'OrderID', orderIds, { noFallback: true })).filter(r => r.fields));
}
async function readSeen(ctx, orderIds) {
  return readChatList(async () => (await lqOf(ctx).fetchByValues(SEEN_LIST, 'OrderID', orderIds, { noFallback: true })).filter(r => r.fields));
}
async function readAssignments(ctx, orderId) {
  try { return (await lqOf(ctx).fetchByField(SA_LIST, 'OrderID', orderId)).filter(r => r.fields); } catch (e) { return []; }
}
async function readScheduling(ctx, orderId) {
  try { return (await lqOf(ctx).fetchByField(SCHED_LIST, 'OrderID', orderId)).filter(r => r.fields); } catch (e) { return []; }
}

/* ---------------- quien puede mandarle al cliente ---------------- */
let settingsCache = null;
function parsePerm(v) {
  let o = null;
  try { o = typeof v === 'string' ? JSON.parse(v || 'null') : v; } catch (e) { o = null; }
  const out = Object.assign({}, DEFAULT_PERM);
  if (o && typeof o === 'object') ['office', 'supervisor', 'technician'].forEach(k => { if (typeof o[k] === 'boolean') out[k] = o[k]; });
  return out;
}
async function settingsRow(ctx) {
  const rows = await lqOf(ctx).fetchByField(SETTINGS_LIST, 'Key', SETTINGS_KEY, { fallback: true });
  return rows.filter(r => r.fields && r.fields.Key === SETTINGS_KEY).sort((a, b) => Number(a.id) - Number(b.id))[0] || null;
}
async function getSettings(ctx0, opts) {
  const ctx = G(ctx0);
  if (!(opts && opts.fresh) && settingsCache && Date.now() - settingsCache.at < 30000) return Object.assign({}, settingsCache.value);
  try {
    const row = await settingsRow(ctx);
    const value = parsePerm(row && row.fields.Value);
    settingsCache = { at: Date.now(), value };
    return Object.assign({}, value);
  } catch (e) {
    /* Sin poder leerlo: lo ultimo que se leyo; si nunca, nadie manda (no se adivina un permiso). */
    if (settingsCache) return Object.assign({}, settingsCache.value);
    console.error('order-chat: settings not read (' + e.message + ')');
    return { office: false, supervisor: false, technician: false, unknown: true };
  }
}
async function setSettings(ctx0, value, opts) {
  const ctx = G(ctx0);
  const v = cleanViewer(opts && opts.viewer);
  const perm = parsePerm(value);
  const row = await settingsRow(ctx);
  const text = JSON.stringify(perm);
  if (row) await ctx.updateListItemByItemId(SETTINGS_LIST, row.id, { Value: text });
  else await ctx.createListItem(SETTINGS_LIST, { Title: SETTINGS_KEY, Key: SETTINGS_KEY, Value: text });
  settingsCache = { at: Date.now(), value: perm };
  console.log('order-chat: sending-to-clients set by ' + v.name + ': ' + text);
  return perm;
}

/* ---------------- la gente de la orden ---------------- */
/* Supervisor (toda la orden), los de Assign by service que no han terminado, los de Scheduling (por su numero de
   nomina en Techs) y el de la inspeccion si esta en eso. Lo mismo para las palomitas y para el aviso al celular. */
function techName(t) { const f = fieldsOf(t); return str((f.FirstName || '') + ' ' + (f.LastName || '')); }
function crewOf(order, saRows, techs, schedRows) {
  const people = names(order.Supervisor);
  (saRows || []).forEach(r => { const f = fieldsOf(r); if (str(f.OrderID) === str(order.OrderID) && str(f.WorkStatus) !== 'Completed') people.push(...names(f.AssignedTo)); });
  (schedRows || []).forEach(r => {
    const f = fieldsOf(r), pn = low(f.PayrollNumber);
    if (!pn || str(f.OrderID) !== str(order.OrderID)) return;
    const t = (techs || []).find(x => { const tf = fieldsOf(x); return low(tf.PayrollID) === pn || low(tf.PayrollNumber) === pn; });
    if (t && techName(t)) people.push(techName(t));
  });
  if (order.Status === 'Inspection' && order.InspectionBy) people.push(...names(order.InspectionBy));
  const seen = new Set(), out = [];
  /* Alguien de la orden que no esta en Techs (o sin Techs) cuenta como Supervisor: nunca como oficina. */
  people.forEach(n => { const k = low(n); if (!k || seen.has(k)) return; seen.add(k); const r = roleOfName(n, techs); out.push({ name: n, role: r === 'Office' ? 'Supervisor' : r }); });
  return out;
}

/* ---------------- mensajes ---------------- */
const synId = (kind, orderId, text) => 'syn:' + kind + ':' + orderId + ':' + hash(text).slice(0, 12);
function clientLabel(order) { return str(order.BusinessName) || str(order.Title) || str(order.ClientID) || 'Client'; }
function fieldsTime(it) { const f = fieldsOf(it); return str(f.Created) || str(it && it.createdDateTime) || ''; }

/* Lo que se arma al leer (nunca se guarda). history: renglones (fields) de la orden. */
/* viewer: un Technician NO ve la nota interna vieja (hoy tampoco la ve: solo la que le mandaron, SentNote). */
function syntheticFor(orderItem, history, techs, viewer) {
  const tech = !!viewer && viewer.role === 'Technician';
  const order = fieldsOf(orderItem), oid = str(order.OrderID || order.Title), cid = str(order.ClientID);
  const out = [];
  const hist = (history || []).map(fieldsOf).filter(h => str(h.OrderID) === oid)
    .sort((a, b) => String(a.ChangeDate || '').localeCompare(String(b.ChangeDate || '')));
  const isClient = by => !!cid && low(by) === low(cid);
  const created = hist.find(h => h.ChangeType === 'Created');
  const byOffice = !!created && (str(created.FieldChanged) === 'Office Order' || (!!str(created.ChangedBy) && !isClient(created.ChangedBy)));
  const orderAt = str(created && created.ChangeDate) || fieldsTime(orderItem) || str(order.EntryDate) || '';
  const who = byOffice ? { by: str(created.ChangedBy) || 'Office', role: roleOfName(created.ChangedBy, techs) } : { by: clientLabel(order), role: 'Client' };
  const note = str(order.Notes);
  if (note) out.push(Object.assign({ id: synId('order', oid, note), at: orderAt, text: note, from: byOffice ? 'Note on the order' : 'Their note when ordering', kind: 'order' }, who));
  const access = str(order.OfficeNeedNotes);
  if (access) out.push(Object.assign({ id: synId('access', oid, access), at: orderAt, text: access, from: byOffice ? 'Note about access' : 'Their note about access', kind: 'access' }, who));
  /* Notas del lapicito que escribio el cliente (las de la oficina y Tech se quedan en su servicio). */
  require('./service-notes').notesOf(hist, cid).filter(n => n.by === 'Client').forEach(n => {
    out.push({ id: synId('svc', oid, n.key + '|' + n.text), at: n.at || orderAt, text: n.text, by: clientLabel(order), role: 'Client', from: 'Their note on ' + (n.name || 'a service'), kind: 'service' });
  });
  /* Su razon del retraso: apago "listo" con nota. */
  hist.filter(h => h.ChangeType === 'Materials Ready Cancelled' && isClient(h.ChangedBy) && str(h.Notes)).forEach(h => {
    out.push({ id: synId('delay', oid, str(h.ChangeDate) + '|' + str(h.Notes)), at: str(h.ChangeDate) || orderAt, text: str(h.Notes), by: clientLabel(order), role: 'Client', from: 'Their reason for the delay', kind: 'delay' });
  });
  /* La nota interna de antes y la que se le mando al tecnico. */
  const internal = hist.filter(h => h.ChangeType === 'Internal Note');
  const edits = internal.filter(h => str(h.FieldChanged) !== 'Sent');
  const sent = internal.filter(h => str(h.FieldChanged) === 'Sent' && str(h.NewValue));
  const text = str(order.InternalNotes);
  const usedSent = new Set();
  if (text) {
    const mine = edits.filter(h => str(h.NewValue) === text);
    const row = mine[mine.length - 1] || edits[edits.length - 1] || null;
    const same = sent.filter(h => str(h.NewValue) === text);
    same.forEach(h => usedSent.add(h));
    const to = [...new Set(same.flatMap(h => names(h.OldValue)))];
    const by = str(row && row.ChangedBy) || 'Office';
    out.push({ id: synId('internal', oid, text), at: str(row && row.ChangeDate) || orderAt, text, by, role: roleOfName(by, techs),
      from: 'Internal note' + (to.length ? ' · sent to ' + to.join(', ') : ''), kind: 'internal', to });
  }
  const byText = new Map();
  sent.filter(h => !usedSent.has(h)).forEach(h => { const t = str(h.NewValue); if (!byText.has(t)) byText.set(t, []); byText.get(t).push(h); });
  byText.forEach((rows, t) => {
    const h = rows[0];
    const to = [...new Set(rows.flatMap(r => names(r.OldValue)))];
    out.push({ id: synId('sent', oid, t), at: str(h.ChangeDate) || orderAt, text: t, by: str(h.ChangedBy) || 'Office', role: roleOfName(h.ChangedBy, techs),
      from: 'Note sent to ' + (to.join(', ') || 'the crew'), kind: 'sent', to });
  });
  /* El tecnico: de la nota interna solo lo que le mandaron a el (mismo id que ven los demas). */
  const keep = m => !tech || (m.kind !== 'internal' && m.kind !== 'sent') || (m.to || []).some(n => low(n) === low(viewer.name));
  return out.filter(keep).map(m => { delete m.to; return Object.assign(m, { synthetic: true }); });
}

function realOf(it) {
  const f = fieldsOf(it);
  const m = { id: str(f.MessageId) || 'row:' + it.id, rowId: String(it.id), by: str(f.ByName) || 'Someone', byKey: low(f.ByEmail) || 'name:' + low(f.ByName),
    role: ROLES.indexOf(f.ByRole) !== -1 ? f.ByRole : 'Office', at: str(f.At) || fieldsTime(it), text: String(f.Text || '') };
  if (str(f.FileKind) && str(f.FileItemId)) m.file = { kind: f.FileKind === 'photo' ? 'photo' : 'doc', name: str(f.FileName) || (f.FileKind === 'photo' ? 'Photo' : 'Document'), size: Number(f.FileSize) || 0, itemId: str(f.FileItemId) };
  if (str(f.ClientHistoryId)) m.toClient = { by: str(f.SentToClientBy), at: str(f.SentToClientAt) };
  return m;
}
/* Mensajes reales de una orden, sin repetir (dos renglones con el mismo MessageId = el mismo mensaje: se queda el primero). */
function realMessages(rows, orderId) {
  const byId = new Map();
  rows.filter(r => str(fieldsOf(r).OrderID) === orderId).sort((a, b) => Number(a.id) - Number(b.id)).forEach(r => {
    const m = realOf(r);
    if (!byId.has(m.id)) byId.set(m.id, m);
  });
  return [...byId.values()];
}

/* Quien vio que: { id: [{ who, key, role, at }] } (varios renglones de la misma persona se juntan). */
function seenIndex(seenRows, orderId) {
  const idx = {};
  const people = new Map();
  (seenRows || []).map(fieldsOf).filter(f => str(f.OrderID) === orderId).forEach(f => {
    let map = {};
    try { map = JSON.parse(f.Seen || '{}') || {}; } catch (e) { map = {}; }
    const key = low(f.WhoEmail) || 'name:' + low(f.Who);
    const p = people.get(key) || { who: str(f.Who), key, role: f.WhoRole || 'Office', map: {} };
    Object.keys(map).forEach(id => { if (!p.map[id] || String(map[id]) < String(p.map[id])) p.map[id] = String(map[id]); });
    people.set(key, p);
  });
  people.forEach(p => Object.keys(p.map).forEach(id => (idx[id] = idx[id] || []).push({ who: p.who, key: p.key, role: p.role, at: p.map[id] })));
  Object.keys(idx).forEach(id => idx[id].sort((a, b) => String(a.at).localeCompare(String(b.at))));
  return idx;
}

/* La regla de las palomitas (CFO 02/12). crew: [{ name }]. */
/* La regla de las palomitas doradas (CFO 02/12: "cuando escribe la oficina, sabe que el equipo de la orden ya lo vio;
   cuando escribe un tecnico, sabe que la oficina ya lo leyo"). Nunca cuenta quien lo escribio.
   - Lo escribio la oficina: doradas = toda la gente de la orden lo vio (sin gente en la orden: al menos otra persona de la oficina).
   - Lo escribio alguien de la orden, o es del cliente / armado: doradas = el resto de la gente de la orden + al menos una de la oficina. */
function ticksFor(m, seenBy, crew) {
  const isAuthor = s => (m.byKey && s.key === m.byKey) || low(s.who) === low(m.by);
  const others = (seenBy || []).filter(s => !isAuthor(s));
  const team = (crew || []).filter(p => low(p.name) !== low(m.by));
  const crewLeft = team.filter(p => !others.some(s => low(s.who) === low(p.name)));
  const office = others.some(s => s.role === 'Office');
  const officeAuthor = m.role === 'Office' && !m.synthetic;
  const needOffice = !officeAuthor || !team.length;
  const done = !crewLeft.length && (!needOffice || office);
  const ticks = !others.length ? 'one' : (done ? 'all' : 'some');
  const notYet = crewLeft.map(p => p.name).concat(needOffice && !office ? ['Office'] : []);
  return { ticks, seen: others.map(s => ({ who: s.who, at: s.at, role: s.role })), notYet };
}

/* Mio: por la llave; renglones guardados antes con el correo aunque la persona tuviera id de Techs, tambien por su correo. */
function isMine(m, viewer) {
  if (m.byKey && (m.byKey === viewer.key || (viewer.email && m.byKey === viewer.email))) return true;
  return (!m.byKey || /^name:/.test(m.byKey)) ? low(m.by) === low(viewer.name) : false;
}

let links = new WeakMap();
function photoLinkOf(ctx) {
  if (deps.photoLink) return deps.photoLink;
  let l = links.get(ctx);
  if (!l) { l = require('./photo-link')(ctx); links.set(ctx, l); }
  return l;
}

/* El mensaje como lo ve la pantalla. */
function shape(m, ctx, viewer, seenIdx, crew) {
  const t = ticksFor(m, seenIdx[m.id] || [], crew);
  const out = { id: m.id, by: m.by, role: m.role, at: m.at, text: m.text || '', seen: t.seen, ticks: t.ticks, notYet: t.notYet, mine: isMine(m, viewer) };
  if (m.from) out.from = m.from;
  if (m.synthetic) out.synthetic = true;
  if (m.toClient) out.toClient = m.toClient;
  if (m.file) {
    out.file = { kind: m.file.kind, name: m.file.name, size: m.file.size };
    if (m.file.kind === 'photo') {
      try { const pl = photoLinkOf(ctx); out.file.url = pl.url(m.file.itemId); out.file.thumb = pl.url(m.file.itemId, 'thumb'); } catch (e) { /* sin liga: la pantalla pide "file" */ }
    }
  }
  out.unread = !out.mine && !(seenIdx[m.id] || []).some(s => s.key === viewer.key) && String(m.at) >= UNREAD_FROM;
  return out;
}
const byAt = (a, b) => String(a.at).localeCompare(String(b.at)) || (a.synthetic === b.synthetic ? 0 : a.synthetic ? -1 : 1) || String(a.id).localeCompare(String(b.id));

/* "Bldg 6200 · Unit 312": la palabra solo si lo guardado es un numero ("312", "4D") o una letra y numeros ("B12");
   "Suite 200" o "Building A" van tal cual (nunca "Unit Suite 200"). */
const numberish = v => /^\d/.test(v) || /^[A-Za-z]\d+$/.test(v);
function whereOf(o) {
  const b = str(o.BuildingNumber), u = str(o.UnitNumber);
  return [b && !/^main$/i.test(b) ? (numberish(b) ? 'Bldg ' + b : b) : '', u ? (numberish(u) ? 'Unit ' + u : u) : ''].filter(Boolean).join(' · ');
}
function orderMeta(orderItem, clientOn) {
  const o = fieldsOf(orderItem);
  const where = whereOf(o);
  return { id: str(o.OrderID || o.Title), client: clientLabel(o), clientId: str(o.ClientID), where, status: str(o.Status), clientOn: !!clientOn };
}

/* ================= list ================= */
async function list(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  const viewer = cleanViewer(opts && opts.viewer);
  orderId = str(orderId);
  if (!orderId) throw httpError(400, 'orderId is required.');
  await ensureStore();
  const [orderItem, history, chatRows, seenRows, techs, perm] = await Promise.all([
    readOrder(ctx, orderId), readHistory(ctx, [orderId]), readChat(ctx, [orderId]), readSeen(ctx, [orderId]), readTechs(ctx), getSettings(ctx)
  ]);
  if (!orderItem) throw httpError(404, 'Order not found.');
  const order = fieldsOf(orderItem);
  const [clientItem, sa, sched] = await Promise.all([readClient(ctx, order.ClientID).catch(() => null), readAssignments(ctx, orderId), readScheduling(ctx, orderId)]);
  const clientOn = !!clientItem && truthy(fieldsOf(clientItem)[CLIENT_SWITCH]);
  const crew = crewOf(order, sa, techs, sched);
  const seenIdx = seenIndex(seenRows, orderId);
  const msgs = syntheticFor(orderItem, history, techs, viewer).concat(realMessages(chatRows, orderId)).sort(byAt);
  const messages = msgs.map(m => shape(m, ctx, viewer, seenIdx, crew));
  const office = new Map();
  msgs.forEach(m => { if (m.role === 'Office' && !m.synthetic) office.set(low(m.by), { name: m.by, role: 'Office' }); });
  Object.values(seenIdx).forEach(a => a.forEach(s => { if (s.role === 'Office') office.set(low(s.who), { name: s.who, role: 'Office' }); }));
  return {
    order: orderMeta(orderItem, clientOn),
    messages,
    people: { office: [...office.values()], crew },
    canSendClient: !!perm[permKey(viewer.role)] && clientOn,
    clientOn,
    me: { name: viewer.name, role: viewer.role }
  };
}

/* ================= post ================= */
const inflight = new Map();
function cleanText(t) {
  return String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_TEXT);
}
function messageIdFor(orderId, clientKey) {
  const k = str(clientKey);
  if (k) return 'm_' + hash(orderId + '|' + k).slice(0, 20);
  return 'm_' + now().getTime().toString(36) + '_' + crypto.randomBytes(5).toString('hex');
}
async function post(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  const viewer = cleanViewer(opts.viewer);
  orderId = str(orderId);
  if (!orderId) throw httpError(400, 'orderId is required.');
  const text = cleanText(opts.text);
  if (!text && !opts.file) throw httpError(400, 'Write a message or attach a file.');
  if (str(opts.clientKey).length > 100) throw httpError(400, 'Bad clientKey.');
  const messageId = messageIdFor(orderId, opts.clientKey);
  const k = orderId + '|' + messageId;
  /* El mismo mensaje que ya va (doble clic en este servidor): la misma respuesta. */
  if (inflight.has(k)) return inflight.get(k).then(r => Object.assign({}, r, { repeated: true }));
  const p = (async () => {
    await ensureStore();
    const orderItem = await readOrder(ctx, orderId);
    if (!orderItem) throw httpError(404, 'Order not found.');
    const order = fieldsOf(orderItem);
    /* Reintento (o doble clic que llego a otro servidor): el mismo mensaje, sin repetir el aviso. */
    if (str(opts.clientKey)) {
      const have = realMessages(await readChat(ctx, [orderId]), orderId).find(m => m.id === messageId);
      if (have) return { message: shapeNew(ctx, have, viewer), repeated: true };
    }
    let file = null;
    if (opts.file) file = await checkChatFile(ctx, order, opts.file);
    const at = nowIso();
    const fields = {
      Title: orderId, OrderID: orderId, MessageId: messageId, ClientKey: str(opts.clientKey).slice(0, 100),
      /* ByEmail = la llave de la persona (la misma de OrderChatSeen y de isMine): tech:<id> desde Tech, el correo desde Admin. */
      ByName: viewer.name, ByEmail: viewer.key, ByRole: viewer.role, Text: text, At: at
    };
    if (file) Object.assign(fields, { FileKind: file.kind, FileItemId: file.itemId, FileName: file.name.slice(0, 250), FileSize: file.size });
    const created = await ctx.createListItem(CHAT_LIST, fields);
    const m = realOf({ id: created && created.id, fields: Object.assign({}, fields, (created && created.fields) || {}) });
    await notifyCrew(ctx0, orderItem, m, viewer).catch(e => console.error('order-chat: push failed', e.message));
    return { message: shapeNew(ctx, m, viewer) };
  })();
  inflight.set(k, p);
  p.then(() => { const t = setTimeout(() => inflight.delete(k), 5000); if (t.unref) t.unref(); }, () => inflight.delete(k));
  return p;
}
function shapeNew(ctx, m, viewer) { return shape(m, ctx, viewer, {}, []); }

/* Aviso al celular de la gente de la orden (no a quien escribio): "New message · <cliente> <orden>". */
async function notifyCrew(ctx0, orderItem, m, viewer) {
  const ctx = G(ctx0);
  const order = fieldsOf(orderItem);
  const [sa, techs, sched] = await Promise.all([readAssignments(ctx, str(order.OrderID)), readTechs(ctx), readScheduling(ctx, str(order.OrderID))]);
  /* Sin quien escribio (por nombre y, si es de Tech, por su id de Techs). */
  const meTech = viewer.id ? techs.find(t => 'tech:' + t.id === viewer.id) : null;
  const people = crewOf(order, sa, techs, sched).map(p => p.name).filter(n => low(n) !== low(viewer.name) && !(meTech && low(n) === low(techName(meTech))));
  if (!people.length) return 0;
  const push = pushOf(ctx0);
  if (!push || typeof push.pushChat !== 'function') return 0;
  const preview = m.text ? m.text : (m.file ? (m.file.kind === 'photo' ? 'Photo' : 'Document') : '');
  let t;
  await Promise.race([
    push.pushChat(Object.assign({}, order, { OrderID: str(order.OrderID) }), people, { by: viewer.name, text: preview, fileKind: m.file ? m.file.kind : '', query: 'chat=' + encodeURIComponent(str(order.OrderID)) }),
    new Promise(r => { t = setTimeout(r, deps.pushTimeoutMs || 4500); })
  ]).finally(() => clearTimeout(t));
  return people.length;
}

/* ================= visto ================= */
const ID_RE = /^(?:m_[a-z0-9_]{4,60}|row:\d{1,12}|syn:[a-z]+:[^\s:]{1,60}:[a-f0-9]{6,40})$/i;
async function markSeen(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  const viewer = cleanViewer(opts.viewer);
  orderId = str(orderId);
  if (!orderId) throw httpError(400, 'orderId is required.');
  const ids = [...new Set((Array.isArray(opts.ids) ? opts.ids : []).map(str).filter(x => ID_RE.test(x)))].slice(0, 1000);
  if (!ids.length) return { ok: true, added: 0 };
  await ensureStore();
  const at = nowIso();
  for (let attempt = 0; attempt < 4; attempt++) {
    const rows = (await readSeen(ctx, [orderId])).filter(r => (low(r.fields.WhoEmail) || 'name:' + low(r.fields.Who)) === viewer.key)
      .sort((a, b) => Number(a.id) - Number(b.id));
    const row = rows[0];
    /* Varios renglones de la misma persona (dos guardados a la vez): se juntan; la hora mas vieja gana. */
    const map = {};
    rows.forEach(r => {
      let x = {};
      try { x = JSON.parse(r.fields.Seen || '{}') || {}; } catch (e) { x = {}; }
      Object.keys(x).forEach(id => { if (!map[id] || String(x[id]) < String(map[id])) map[id] = String(x[id]); });
    });
    const add = ids.filter(id => !map[id]);
    if (!add.length) return { ok: true, added: 0 };
    add.forEach(id => { map[id] = at; });
    const fields = { Who: viewer.name, WhoRole: viewer.role, Seen: JSON.stringify(map), At: at };
    try {
      if (row) {
        const tag = etagOf(row);
        await ctx.graphFetch(ctx.siteListPath(SEEN_LIST) + '/' + encodeURIComponent(row.id) + '/fields', {
          method: 'PATCH', headers: Object.assign({ 'Content-Type': 'application/json' }, tag ? { 'If-Match': tag } : {}), body: JSON.stringify(fields)
        });
      } else {
        await ctx.createListItem(SEEN_LIST, Object.assign({ Title: orderId, OrderID: orderId, WhoEmail: viewer.key }, fields));
      }
      return { ok: true, added: add.length };
    } catch (e) {
      /* Otro guardado de la misma persona gano (otra pestaña / otro telefono): se vuelve a leer y se junta. */
      if (Number(e.status) === 412 && attempt < 3) continue;
      throw e;
    }
  }
  throw httpError(409, 'Could not save. Try again.');
}

/* ================= archivos ================= */
function clientFolderName(f) {
  return (str(f.ClientID) + ' - ' + str(f.BusinessName)).replace(/[\\/:*?"<>|]/g, '').trim().replace(/[.\s]+$/, '');
}
function orderFolder(order) { return PHOTOS_FOLDER() + '/' + clientFolderName(order) + '/' + str(order.OrderID || order.Title); }
function chatFolder(order) { return orderFolder(order) + '/Chat'; }
const encodePath = p => String(p).split('/').map(encodeURIComponent).join('/');
function safeFileName(name) {
  let n = String(name || '').split(/[\\/]/).pop().replace(/[:*?"<>|#%~&{}]/g, '').replace(/\s+/g, ' ').trim();
  if (n.length > 120) { const e = extOf(n); n = n.slice(0, 110).trim() + (e ? '.' + e : ''); }
  return n || 'file';
}
const STAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{6}-[a-z0-9]+ /;
const shownName = n => String(n || '').replace(STAMP_RE, '') || 'File';
function stampOf(d, key) {
  const p = x => String(x).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + '_' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + '-' + key;
}
function checkFile(kind, fileName, size) {
  const e = extOf(fileName), n = Number(size) || 0;
  if (kind !== 'photo' && kind !== 'doc') return 'Pick a photo or a document.';
  if (BLOCKED.indexOf(e) !== -1) return 'That kind of file cannot be sent.';
  if (kind === 'photo' && IMAGE.indexOf(e) === -1) return 'That is not a photo.';
  if (n <= 0) return 'That file is empty.';
  if (n > MAX_BYTES) return 'The limit is 25 MB.';
  return '';
}
async function startUpload(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  cleanViewer(opts.viewer);
  const kind = opts.kind === 'photo' ? 'photo' : 'doc';
  const bad = checkFile(kind, opts.fileName, opts.size);
  if (bad) throw httpError(400, bad);
  const orderItem = await readOrder(ctx, str(orderId));
  if (!orderItem) throw httpError(404, 'Order not found.');
  const folder = chatFolder(fieldsOf(orderItem));
  await ctx.ensureFolder(folder);
  const driveId = await ctx.getDriveId();
  const target = stampOf(now(), crypto.randomBytes(3).toString('hex')) + ' ' + safeFileName(opts.fileName);
  const s = await ctx.graphFetch('/drives/' + driveId + '/root:/' + encodePath(folder + '/' + target) + ':/createUploadSession', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } })
  });
  if (!s || !s.uploadUrl) throw httpError(502, 'Could not start the upload.');
  return { uploadUrl: s.uploadUrl };
}
/* El archivo subido tiene que estar en la carpeta del chat de ESA orden (nadie pega aqui un archivo de otro lado). */
async function checkChatFile(ctx, order, file) {
  const itemId = str(file && file.itemId);
  if (!itemId || !/^[A-Za-z0-9!._-]{1,200}$/.test(itemId)) throw httpError(400, 'Bad file.');
  const driveId = await ctx.getDriveId();
  let item = null;
  try { item = await ctx.graphFetch('/drives/' + driveId + '/items/' + encodeURIComponent(itemId)); } catch (e) { if (!isMissing(e)) throw e; }
  const parent = decodeURIComponent(String((item && item.parentReference && item.parentReference.path) || ''));
  if (!item || !item.file || !parent.endsWith('/' + chatFolder(order))) throw httpError(400, 'That file is not in this order\'s chat.');
  const kind = file.kind === 'photo' || (IMAGE.indexOf(extOf(item.name)) !== -1 && file.kind !== 'doc') ? 'photo' : 'doc';
  const bad = checkFile(kind, item.name, item.size);
  if (bad) throw httpError(400, bad);
  return { itemId: item.id, name: shownName(item.name), size: Number(item.size) || 0, kind };
}
async function finishUpload(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  cleanViewer(opts.viewer);
  const orderItem = await readOrder(ctx, str(orderId));
  if (!orderItem) throw httpError(404, 'Order not found.');
  try {
    return { file: await checkChatFile(ctx, fieldsOf(orderItem), { itemId: opts.itemId, kind: opts.kind }) };
  } catch (e) {
    /* Lo que no sirve no se queda suelto en la carpeta (solo si SI esta en la carpeta del chat de esa orden). */
    if (e.status === 400 && /cannot be sent|not a photo|empty|limit/.test(e.message)) {
      const driveId = await ctx.getDriveId().catch(() => null);
      if (driveId) await ctx.graphFetch('/drives/' + driveId + '/items/' + encodeURIComponent(str(opts.itemId)), { method: 'DELETE' }, true).catch(() => {});
    }
    throw e;
  }
}
/* Ver un archivo del chat: la foto con su liga firmada; el documento con el visor de SharePoint (como order-docs). */
async function fileUrl(ctx0, orderId, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  cleanViewer(opts.viewer);
  orderId = str(orderId);
  const m = realMessages(await readChat(ctx, [orderId]), orderId).find(x => x.id === str(opts.messageId));
  if (!m || !m.file) throw httpError(404, 'File not found.');
  if (m.file.kind === 'photo') {
    const pl = photoLinkOf(ctx);
    return { kind: 'photo', name: m.file.name, url: pl.url(m.file.itemId), thumb: pl.url(m.file.itemId, 'thumb') };
  }
  const driveId = await ctx.getDriveId();
  const base = '/drives/' + driveId + '/items/' + encodeURIComponent(m.file.itemId);
  let viewUrl = null, downloadUrl = null;
  try { const p = await ctx.graphFetch(base + '/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); viewUrl = (p && p.getUrl) || null; }
  catch (e) { console.error('order-chat: preview failed', e.message); }
  try { const it = await ctx.graphFetch(base); downloadUrl = (it && it['@microsoft.graph.downloadUrl']) || null; }
  catch (e) { if (isMissing(e)) throw httpError(404, 'This file is no longer there.'); console.error('order-chat: download url failed', e.message); }
  return { kind: 'doc', name: m.file.name, viewUrl, downloadUrl };
}

/* ================= mandarle al cliente ================= */
const MIME = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', heic: 'image/heic' };
async function putFile(ctx, folder, name, buf) {
  if (buf.length <= SIMPLE_PUT) return ctx.uploadFile(folder, name, buf, MIME[extOf(name)] || 'application/octet-stream');
  /* Mas de 4 MB: por pedazos (el PUT simple de Graph no acepta mas). */
  await ctx.ensureFolder(folder);
  const driveId = await ctx.getDriveId();
  const s = await ctx.graphFetch('/drives/' + driveId + '/root:/' + encodePath(folder + '/' + name) + ':/createUploadSession', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } })
  });
  const f = deps.fetch || fetch;
  let item = null;
  for (let from = 0; from < buf.length; from += CHUNK) {
    const to = Math.min(from + CHUNK, buf.length);
    const r = await f(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + from + '-' + (to - 1) + '/' + buf.length }, body: buf.subarray(from, to) });
    if (!r.ok && r.status !== 202) throw httpError(502, 'Copy for the client failed (' + r.status + ').');
    if (r.status !== 202) item = await r.json();
  }
  if (!item || !item.id) throw httpError(502, 'Copy for the client did not finish.');
  return { id: item.id, name: item.name };
}
/* La copia para el cliente; con nombre fijo por mensaje: un reintento encuentra la que ya se hizo. */
async function copyForClient(ctx, order, m, key) {
  const d = new Date(m.at || nowIso());
  const docs = require('./order-docs');
  if (m.file.kind === 'photo') {
    const folder = orderFolder(order) + '/Photos';
    const name = stampOf(isNaN(d) ? now() : d, key) + '.' + (extOf(m.file.name) === 'png' ? 'png' : 'jpg');
    let item = await ctx.driveItemByPath(folder + '/' + name);
    if (!item || !item.id) item = await putFile(ctx, folder, name, await ctx.downloadById(m.file.itemId));
    return { photo: item.id };
  }
  const folder = docs.docsFolder(Object.assign({}, order, { OrderID: str(order.OrderID) }));
  const name = stampOf(isNaN(d) ? now() : d, key) + ' ' + safeFileName(m.file.name);
  let item = await ctx.driveItemByPath(folder + '/' + name);
  if (!item || !item.id) item = await putFile(ctx, folder, name, await ctx.downloadById(m.file.itemId));
  const rows = (await lqOf(ctx).fetchByField(DOCS_LIST, 'Title', str(order.OrderID))).filter(r => r.fields);
  let row = rows.find(r => str(r.fields.ItemId) === str(item.id));
  if (!row) {
    row = await ctx.createListItem(DOCS_LIST, { Title: str(order.OrderID), ClientID: str(order.ClientID), ItemId: item.id, UploadedBy: 'Office',
      UploaderName: 'GS Solutions', SizeBytes: Number(m.file.size) || 0 });
  }
  return { docId: String(row.id) };
}
async function patchChat(ctx, row, fields, ifMatch) {
  return ctx.graphFetch(ctx.siteListPath(CHAT_LIST) + '/' + encodeURIComponent(row.id) + '/fields', {
    method: 'PATCH', headers: Object.assign({ 'Content-Type': 'application/json' }, ifMatch ? { 'If-Match': ifMatch } : {}), body: JSON.stringify(fields)
  });
}
async function sendToClient(ctx0, orderId, messageId, opts) {
  const ctx = G(ctx0);
  const viewer = cleanViewer(opts && opts.viewer);
  orderId = str(orderId); messageId = str(messageId);
  if (!orderId || !messageId) throw httpError(400, 'orderId and messageId are required.');
  if (/^syn:/.test(messageId)) throw httpError(400, 'Only messages from our team can be sent to the client.');
  const perm = await getSettings(ctx, { fresh: true });
  if (!perm[permKey(viewer.role)]) throw httpError(403, 'You are not allowed to send messages to clients.', 'NOT_ALLOWED');
  await ensureStore();
  const orderItem = await readOrder(ctx, orderId);
  if (!orderItem) throw httpError(404, 'Order not found.');
  const order = fieldsOf(orderItem);
  const clientItem = await readClient(ctx, order.ClientID);
  if (!clientItem || !truthy(fieldsOf(clientItem)[CLIENT_SWITCH])) throw httpError(403, 'This client does not get notes from GS Solutions.', 'CLIENT_OFF');
  const rows = (await readChat(ctx, [orderId])).filter(r => str(r.fields.MessageId) === messageId).sort((a, b) => Number(a.id) - Number(b.id));
  const row = rows[0];
  if (!row) throw httpError(404, 'Message not found.');
  const f = row.fields;
  if (str(f.ClientHistoryId)) throw httpError(409, 'This message is already in the client\'s history.', 'ALREADY_SENT');
  const claimedAt = Date.parse(str(f.SentToClientAt));
  if (str(f.SentToClientAt) && isFinite(claimedAt) && now().getTime() - claimedAt < CLAIM_MS) throw httpError(409, 'It is being sent. Try again in a moment.', 'SENDING');
  const at = nowIso();
  /* Lo aparta (If-Match): de dos clics a la vez solo uno sigue. */
  try { await patchChat(ctx, row, { SentToClientBy: viewer.name, SentToClientAt: at }, etagOf(row)); }
  catch (e) { if (Number(e.status) === 412) throw httpError(409, 'It is being sent. Try again in a moment.', 'SENDING'); throw e; }
  const m = realOf(row);
  const key = hash(messageId).slice(0, 8);
  try {
    const hist = (await readHistory(ctx, [orderId])).filter(h => h.fields.ChangeType === GS_NOTE);
    let h = hist.find(x => { let v = null; try { v = JSON.parse(x.fields.NewValue || 'null'); } catch (e) { v = null; } return str(x.fields.Title) === orderId + '-gsnote-' + messageId || (v && v.messageId === messageId); });
    if (!h) {
      const extra = m.file ? await copyForClient(ctx, order, m, key) : {};
      const value = Object.assign({ messageId }, m.file ? { fileKind: m.file.kind, fileName: m.file.name, fileSize: m.file.size } : {}, extra);
      h = await ctx.createListItem(HISTORY_LIST, {
        Title: orderId + '-gsnote-' + messageId, OrderID: orderId, ChangeType: GS_NOTE, FieldChanged: '',
        ChangedBy: viewer.name, ChangeDate: at, Notes: String(m.text || '').slice(0, 2000), OldValue: '', NewValue: JSON.stringify(value)
      });
    }
    await patchChat(ctx, row, { SentToClientBy: viewer.name, SentToClientAt: at, ClientHistoryId: String(h.id) });
    /* Para que la orden brille en el portal del cliente (ahi solo se revisa el historial si la orden cambio). */
    await ctx.updateListItemByItemId(ORDERS_LIST, orderItem.id, { LastClientNoteAt: at }).catch(e => console.error('order-chat: order not touched for the glow (' + e.message + ')'));
    return { ok: true, toClient: { by: viewer.name, at }, historyId: String(h.id) };
  } catch (e) {
    /* Se suelta para que se pueda volver a intentar (lo que ya se copio se encuentra y no se repite). */
    await patchChat(ctx, row, { SentToClientBy: '', SentToClientAt: '' }).catch(x => console.error('order-chat: claim not released', x.message));
    console.error('order-chat: send to client failed (' + orderId + ' ' + messageId + '): ' + e.message);
    throw e.status ? e : httpError(502, 'Could not send it to the client. Try again.');
  }
}

/* Los renglones 'GS Note' de un historial ya armado, para cualquier pantalla (lib/order-detail lo llama solo):
   NoteFile = { kind, name, size, docId?, photoUrl?, thumbUrl? } con la liga de la foto hecha AHORA (la guardada caducaria;
   siempre la COPIA que se hizo para el cliente, nunca el archivo del chat). opts.client: sin el nombre de quien lo mando
   (ChangedBy = 'GS Solutions') y NewValue solo con lo que el cliente puede ver. */
function noteRows(historyRows, opts) {
  opts = opts || {};
  return (historyRows || []).map(r => {
    const h = fieldsOf(r);
    if (h.ChangeType !== GS_NOTE) return r;
    let v = {};
    try { v = JSON.parse(h.NewValue || '{}') || {}; } catch (e) { v = {}; }
    const file = v.fileKind ? { kind: v.fileKind === 'photo' ? 'photo' : 'doc', name: str(v.fileName) || (v.fileKind === 'photo' ? 'Photo' : 'Document'), size: Number(v.fileSize) || 0 } : null;
    if (file && v.docId) file.docId = String(v.docId);
    if (file && v.photo && opts.photoUrl) {
      try { file.photoUrl = opts.photoUrl(v.photo); file.thumbUrl = opts.thumbUrl ? opts.thumbUrl(v.photo) : file.photoUrl; } catch (e) { /* sin liga: sin foto */ }
    }
    const nf = Object.assign({}, h, { NoteFile: file });
    if (opts.client) {
      nf.ChangedBy = 'GS Solutions';
      nf.NewValue = JSON.stringify(Object.assign({ messageId: v.messageId }, file || {}));
    }
    return r && r.fields ? Object.assign({}, r, { fields: nf }) : nf;
  });
}
/* Lo mismo con las ligas de la foto del portal (lib/photo-link de ese graph). */
function noteRowsFor(graph, historyRows, opts) {
  const pl = deps.photoLink || require('./photo-link')(graph);
  return noteRows(historyRows, Object.assign({ photoUrl: id => pl.url(id), thumbUrl: id => pl.url(id, 'thumb') }, opts || {}));
}
function forClient(historyRows, opts) { return noteRows(historyRows, Object.assign({ client: true }, opts || {})); }

/* ================= muchas ordenes: "Chat" con su numero y "N new" ================= */
const CHAT_TYPES = ['Created', 'Service Note', 'Materials Ready Cancelled', 'Internal Note'];
function summarize(orderItem, history, chatRows, seenIdx, viewer) {
  const o = fieldsOf(orderItem), oid = str(o.OrderID || o.Title);
  const msgs = syntheticFor(orderItem, history, [], viewer).concat(realMessages(chatRows, oid)).sort(byAt);
  let unread = 0;
  msgs.forEach(m => {
    if (isMine(m, viewer)) return;
    if ((seenIdx[m.id] || []).some(s => s.key === viewer.key)) return;
    if (String(m.at) < UNREAD_FROM) return;
    unread++;
  });
  return { total: msgs.length, unread, last: msgs[msgs.length - 1] || null, msgs };
}
function groupBy(rows, field) {
  const m = new Map();
  rows.forEach(r => { const k = str(fieldsOf(r)[field]); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
  return m;
}
/* opts.orders: los renglones de Orders que el portal ya leyo (si no, se leen). -> { id: { total, unread } } */
async function unreadCounts(ctx0, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  const viewer = cleanViewer(opts.viewer);
  const ids = [...new Set((opts.orderIds || []).map(str).filter(Boolean))].slice(0, 2000);
  if (!ids.length) return {};
  await ensureStore();
  const orders = opts.orders ? opts.orders.filter(r => ids.indexOf(str(fieldsOf(r).OrderID || fieldsOf(r).Title)) !== -1)
    : (await lqOf(ctx).fetchByValues(ORDERS_LIST, 'OrderID', ids)).filter(r => r.fields);
  /* opts.history: los renglones de OrderHistory que el portal ya leyo para esas ordenes (si no, se leen). */
  const [history, chat, seen] = await Promise.all([opts.history ? Promise.resolve(opts.history.filter(r => r && r.fields)) : readHistory(ctx, ids), readChat(ctx, ids), readSeen(ctx, ids)]);
  const H = groupBy(history.filter(h => CHAT_TYPES.indexOf(h.fields.ChangeType) !== -1), 'OrderID'), C = groupBy(chat, 'OrderID'), S = groupBy(seen, 'OrderID');
  const counts = {};
  orders.forEach(it => {
    const oid = str(fieldsOf(it).OrderID || fieldsOf(it).Title);
    const s = summarize(it, H.get(oid) || [], C.get(oid) || [], seenIndex(S.get(oid) || [], oid), viewer);
    counts[oid] = { total: s.total, unread: s.unread };
  });
  return counts;
}

/* ================= Developer › Order chats ================= */
/* Una fila por orden con mensajes en el rango (dias; 0 = todos), las que tienen nuevos primero. */
async function recent(ctx0, opts) {
  const ctx = G(ctx0);
  opts = opts || {};
  const viewer = cleanViewer(opts.viewer);
  const days = Math.max(0, Number(opts.days) || 0);
  const since = days ? new Date(now().getTime() - days * 86400000).toISOString() : '';
  const q = low(opts.q);
  await ensureStore();
  const lq = lqOf(ctx);
  const [orders, chat, history, mySeen, clients] = await Promise.all([
    lq.fetchAll(ORDERS_LIST),
    readChatList(() => lq.fetchAll(CHAT_LIST)),
    lq.fetchWhere(HISTORY_LIST, CHAT_TYPES.map(t => "fields/ChangeType eq '" + t + "'").join(' or '), f => CHAT_TYPES.indexOf(f.ChangeType) !== -1),
    readChatList(() => lq.fetchByField(SEEN_LIST, 'WhoEmail', viewer.key)),
    lq.fetchAllCached(CLIENTS_LIST).catch(() => [])
  ]);
  const on = new Set(clients.filter(r => r.fields && truthy(r.fields[CLIENT_SWITCH])).map(r => low(r.fields.ClientID)));
  const H = groupBy(history.filter(r => r.fields && CHAT_TYPES.indexOf(r.fields.ChangeType) !== -1), 'OrderID');
  const C = groupBy(chat.filter(r => r.fields), 'OrderID');
  const S = groupBy(mySeen.filter(r => r.fields), 'OrderID');
  const out = [];
  orders.filter(r => r.fields).forEach(it => {
    const o = it.fields, oid = str(o.OrderID || o.Title);
    if (!oid) return;
    const s = summarize(it, H.get(oid) || [], C.get(oid) || [], seenIndex(S.get(oid) || [], oid), viewer);
    if (!s.last) return;
    if (since && String(s.last.at) < since) return;
    const meta = orderMeta(it, false);
    if (q) {
      const hay = low([meta.client, oid, meta.where, meta.clientId].concat(s.msgs.map(m => m.by + ' ' + (m.text || '') + ' ' + (m.file ? m.file.name : ''))).join(' '));
      if (hay.indexOf(q) === -1) return;
    }
    const l = s.last;
    out.push({ orderId: oid, client: meta.client, clientId: meta.clientId, where: meta.where, status: meta.status, total: s.total, unread: s.unread, clientOn: on.has(low(meta.clientId)),
      last: { by: l.by, mine: isMine(l, viewer), role: l.role, at: l.at, text: String(l.text || '').slice(0, 160), file: l.file ? { kind: l.file.kind, name: l.file.name } : null } });
  });
  out.sort((a, b) => (b.unread ? 1 : 0) - (a.unread ? 1 : 0) || String(b.last.at).localeCompare(String(a.last.at)));
  return { chats: out };
}

module.exports = {
  list, post, markSeen, sendToClient, startUpload, finishUpload, fileUrl, unreadCounts, recent, getSettings, setSettings, forClient, noteRows, noteRowsFor,
  /* para pruebas y para quien arme algo encima */
  syntheticFor, ticksFor, seenIndex, crewOf, whereOf, chatFolder, orderFolder, cleanViewer, ensureStore, shownName,
  CHAT_LIST, SEEN_LIST, SETTINGS_KEY, CLIENT_SWITCH, GS_NOTE, DEFAULT_PERM, UNREAD_FROM, MAX_BYTES, TABLES, _setDeps
};
