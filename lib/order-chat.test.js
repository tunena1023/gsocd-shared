/* lib/order-chat.js + lib/order-chat-api.js contra un Postgres de verdad en memoria (PGlite) y un SharePoint falso (listas y
   drive), por el camino real: sql-mirror.wrap con "guardar en SQL primero" (como produccion) y el respaldo a SharePoint por detras.
   Correr: npm i --no-save @electric-sql/pglite && node lib/order-chat.test.js   (o NODE_PATH=<carpeta con pglite>)
   Caminos: tablas nuevas en Neon solas; mensajes armados (nota al pedir, acceso, lapicito del cliente, razon del retraso,
   nota interna vieja + la mandada) con ids fijos; orden; doble post con la misma llave (seguido y a la vez); aviso al
   celular a la gente de la orden menos quien escribio; visto (un renglon por persona y orden, dos guardados a la vez);
   palomitas una / grises / doradas; "Send to client" sin permiso, con el interruptor apagado, dos veces, doble clic,
   y cuando algo truena a la mitad (se reintenta sin repetir nada); renglon 'GS Note'; archivos del chat nunca donde
   el cliente los lista; copia para el cliente; tecnico sin la nota interna vieja; counts; Developer › Order chats;
   permisos del endpoint; el historial (order-history) con "Note from GS Solutions" en modo cliente y oficina. */
'use strict';
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { console.log('SKIP: npm i --no-save @electric-sql/pglite'); process.exit(0); }
const M = require('./sql-mirror');
const R = require('./sql-read');
const SF = require('./sql-first');
const chat = require('./order-chat');
const API = require('./order-chat-api');
const H = require('../order-history/order-history.js');

let ok = 0, fail = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK  ', n); } else { fail++; console.log('FAIL', n, x !== undefined ? JSON.stringify(x).slice(0, 900) : ''); } };
const quiet = console.error, qwarn = console.warn, qlog = console.log;
const hush = () => { console.error = () => {}; console.warn = () => {}; };
const loud = () => { console.error = quiet; console.warn = qwarn; };
let loose = 0;
process.on('unhandledRejection', e => { loose++; quiet('unhandled', e && e.message); });

/* ---- SharePoint falso: listas (para el respaldo) y drive (archivos) ---- */
function fakeSP() {
  const sp = { lists: {}, next: {}, calls: [], files: {}, uploads: {}, n: 0 };
  const err = (status, msg) => Object.assign(new Error(msg), { status });
  sp.itemOut = f => ({ id: f.id, name: f.name, size: f.size, file: {}, createdDateTime: f.at, parentReference: { path: '/drive/root:/' + f.folder },
    '@microsoft.graph.downloadUrl': 'https://dl.example/' + f.id });
  sp.byPath = p => Object.values(sp.files).find(f => f.folder + '/' + f.name === p) || null;
  sp.put = (folder, name, buf, rename) => {
    let n = name, i = 1;
    const have = sp.byPath(folder + '/' + n);
    if (have && !rename) { have.buf = buf; have.size = buf.length; return have; }
    while (sp.byPath(folder + '/' + n)) n = name.replace(/(\.[^.]+)?$/, ' ' + (i++) + '$1');
    const id = 'F' + (++sp.n);
    sp.files[id] = { id, folder, name: n, size: buf.length, buf, at: new Date().toISOString() };
    return sp.files[id];
  };
  sp.fetch = async (path, opts) => {
    const method = String((opts && opts.method) || 'GET').toUpperCase();
    sp.calls.push(method + ' ' + path);
    let m = /^\/drives\/d1\/root:\/(.+):\/createUploadSession$/.exec(path);
    if (m && method === 'POST') { const url = 'https://upload.example/' + (++sp.n); sp.uploads[url] = decodeURIComponent(m[1]); return { uploadUrl: url }; }
    m = /^\/drives\/d1\/items\/([^/?]+)(\/preview)?$/.exec(path);
    if (m) {
      const f = sp.files[decodeURIComponent(m[1])];
      if (!f) throw err(404, 'The resource could not be found.');
      if (method === 'DELETE') { delete sp.files[f.id]; return null; }
      if (m[2]) return { getUrl: 'https://preview.example/' + f.id };
      return sp.itemOut(f);
    }
    m = /\/lists\/([^/?]+)\/items(?:\/(\d+))?(\/fields)?/.exec(path);
    if (!m) return { value: [] };
    const list = decodeURIComponent(m[1]);
    const L = sp.lists[list] = sp.lists[list] || {};
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    if (method === 'GET') { if (m[2]) { if (!L[m[2]]) throw err(404, 'Item not found'); return L[m[2]]; } return { value: Object.values(L) }; }
    if (method === 'POST') {
      const id = sp.next[list] = (sp.next[list] || 100) + 1;
      L[id] = { id: String(id), '@odata.etag': '"sp' + id + ',1"', fields: Object.assign({ id: String(id) }, body.fields) };
      return L[id];
    }
    const it = L[m[2]];
    if (!it) throw err(404, 'Item not found');
    if (method === 'DELETE') { delete L[m[2]]; return null; }
    Object.assign(it.fields, body);
    return Object.assign({}, it.fields);
  };
  /* el navegador termina de subir el archivo a la sesion */
  sp.finishUpload = (url, size) => { const p = sp.uploads[url]; const i = p.lastIndexOf('/'); return sp.itemOut(sp.put(p.slice(0, i), p.slice(i + 1), Buffer.alloc(size, 7), true)); };
  return sp;
}

const at = (d, h, mi) => new Date(Date.UTC(2026, 11, d, h, mi || 0)).toISOString();

(async () => {
  const db = new PGlite();
  await db.query('select 1');
  let sqlDown = false;
  const sql = async (t, p) => { if (sqlDown) throw Object.assign(new Error('connection refused'), { code: '08006' }); return (await db.query(t, p || [])).rows; };
  await sql('create table "_sp_base" ("id" bigint primary key, "created_at" timestamptz not null default now(), "modified_at" timestamptz not null default now(), "created_by" text, "modified_by" text, "etag" text)');
  const T = (n, cols) => sql('create table "' + n + '" (like "_sp_base" including all, ' + cols.map(c => '"' + c + '" ' + (/^(Bedrooms|SizeBytes)$/.test(c) ? 'numeric' : /^ChatNotesToClient$/.test(c) ? 'boolean' : 'text')).join(', ') + ')');
  await T('Orders', ['Title', 'OrderID', 'ClientID', 'BusinessName', 'Status', 'Supervisor', 'UnitNumber', 'BuildingNumber', 'Notes', 'OfficeNeedNotes', 'InternalNotes', 'InspectionBy', 'LastClientNoteAt']);
  await T('OrderHistory', ['Title', 'OrderID', 'ChangeType', 'FieldChanged', 'ChangedBy', 'ChangeDate', 'Notes', 'OldValue', 'NewValue']);
  await T('Clients', ['Title', 'ClientID', 'ChatNotesToClient']);
  await T('Settings', ['Title', 'Key', 'Value']);
  await T('Techs', ['Title', 'FirstName', 'LastName', 'Role', 'PayrollID', 'Language']);
  await T('ServiceAssignments', ['Title', 'OrderID', 'AssignedTo', 'WorkStatus']);
  await T('Scheduling', ['Title', 'OrderID', 'PayrollNumber']);
  await T('OrderDocuments', ['Title', 'ClientID', 'ItemId', 'UploadedBy', 'UploaderName', 'SizeBytes']);
  let nid = 10;
  const seed = (list, rows) => M.upsertItems(sql, list, rows.map(f => ({ id: String(++nid), '@odata.etag': '"s' + nid + ',1"', fields: f })), { force: true });
  await seed('Orders', [
    { OrderID: 'GS-1042-1006', Title: 'Maple Court Apartments', ClientID: 'GS-1042', BusinessName: 'Maple Court Apartments', Status: 'Working', Supervisor: 'Carlos Mendez', UnitNumber: '312',
      Notes: 'Resident works from home. Please knock.', OfficeNeedNotes: 'Gate code 4412#', InternalNotes: 'Old note for Carlos' },
    { OrderID: 'GS-1043-1013', ClientID: 'GS-1043', BusinessName: 'Riverside Lofts', Status: 'Received', UnitNumber: '4D', Notes: 'Office typed this note' },
    { OrderID: 'GS-1045-0001', ClientID: 'GS-1042', BusinessName: 'Maple Court Apartments', Status: 'Completed', Notes: 'Old client note' }
  ]);
  await seed('OrderHistory', [
    { OrderID: 'GS-1042-1006', ChangeType: 'Created', ChangedBy: 'GS-1042', ChangeDate: at(4, 10), FieldChanged: '' },
    { OrderID: 'GS-1042-1006', ChangeType: 'Service Note', ChangedBy: 'GS-1042', ChangeDate: at(4, 10, 1), FieldChanged: 'Kitchen Deep Clean', NewValue: JSON.stringify({ sku: 'K1', name: 'Kitchen Deep Clean', text: 'Grease behind the stove.' }) },
    { OrderID: 'GS-1042-1006', ChangeType: 'Service Note', ChangedBy: 'Dana Brooks', ChangeDate: at(4, 12), FieldChanged: 'Kitchen Deep Clean', NewValue: JSON.stringify({ sku: 'K1', name: 'Kitchen Deep Clean', text: 'Office pencil note' }) },
    { OrderID: 'GS-1042-1006', ChangeType: 'Materials Ready Cancelled', ChangedBy: 'GS-1042', ChangeDate: at(5, 9), Notes: 'Tenant still inside' },
    { OrderID: 'GS-1042-1006', ChangeType: 'Internal Note', ChangedBy: 'Rosa Delgado', ChangeDate: at(4, 11), OldValue: '', NewValue: 'Old note for Carlos' },
    { OrderID: 'GS-1042-1006', ChangeType: 'Internal Note', FieldChanged: 'Sent', ChangedBy: 'Rosa Delgado', ChangeDate: at(4, 11, 5), OldValue: 'Leo Park', NewValue: 'Old note for Carlos' },
    { OrderID: 'GS-1042-1006', ChangeType: 'Internal Note', FieldChanged: 'Sent', ChangedBy: 'Carlos Mendez', ChangeDate: at(4, 13), OldValue: 'Ana Ruiz', NewValue: 'Bring the ladder' },
    { OrderID: 'GS-1043-1013', ChangeType: 'Created', ChangedBy: 'Dana Brooks', FieldChanged: 'Office Order', ChangeDate: at(6, 8) },
    { OrderID: 'GS-1045-0001', ChangeType: 'Created', ChangedBy: 'GS-1042', ChangeDate: '2026-11-20T15:00:00Z' }
  ]);
  await seed('Clients', [{ ClientID: 'GS-1042', Title: 'Maple Court Apartments', ChatNotesToClient: true }, { ClientID: 'GS-1043', Title: 'Riverside Lofts', ChatNotesToClient: false }]);
  await M.upsertItems(sql, 'Techs', [
    { id: '1', fields: { FirstName: 'Carlos', LastName: 'Mendez', Role: 'Supervisor', PayrollID: 'P1' } },
    { id: '2', fields: { FirstName: 'Leo', LastName: 'Park', Role: 'Employee', PayrollID: 'P2', Language: 'es' } },
    { id: '3', fields: { FirstName: 'Ana', LastName: 'Ruiz', Role: 'Employee', PayrollID: 'P3' } }], { force: true });
  await seed('ServiceAssignments', [{ OrderID: 'GS-1042-1006', AssignedTo: 'Leo Park', WorkStatus: 'Active' }, { OrderID: 'GS-1042-1006', AssignedTo: 'Old Guy', WorkStatus: 'Completed' }]);
  await seed('Scheduling', [{ OrderID: 'GS-1042-1006', PayrollNumber: 'P3' }]);

  const sp = fakeSP();
  const base = '/sites/h:/s:';
  const listPath = l => base + '/lists/' + encodeURIComponent(l) + '/items';
  const gf = M.wrap(sp.fetch, { sql, writeMode: { '*': 'sql-first' }, mode: 'sql', hybrid: false });
  const faults = { history: 0, chatPatch: 0, copy: 0 };
  const graph = {
    graphFetch: async (p, o, raw) => {
      if (faults.chatPatch && /lists\/OrderChat\/items\/\d+\/fields/.test(p) && String((o || {}).method).toUpperCase() === 'PATCH' && /ClientHistoryId/.test(String((o || {}).body))) { faults.chatPatch--; throw Object.assign(new Error('Service Unavailable'), { status: 503 }); }
      return gf(p, o, raw);
    },
    siteListPath: listPath,
    createListItem: (l, fields) => {
      if (l === 'OrderHistory' && faults.history) { faults.history--; return Promise.reject(Object.assign(new Error('Service Unavailable'), { status: 503 })); }
      return graph.graphFetch(listPath(l), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
    },
    updateListItemByItemId: (l, id, f) => graph.graphFetch(listPath(l) + '/' + id + '/fields', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }),
    getDriveId: async () => 'd1',
    ensureFolder: async p => p,
    uploadFile: async (folder, name, buf) => { if (faults.copy) { faults.copy--; throw Object.assign(new Error('Upload failed'), { status: 503 }); } const f = sp.put(folder, name, buf); return { id: f.id, name: f.name }; },
    downloadById: async id => { const f = sp.files[id]; if (!f) throw new Error('Download failed (404)'); return f.buf; },
    driveItemByPath: async p => { const f = sp.byPath(p); return f ? { id: f.id, name: f.name } : null; },
    ORDERS_LIST: 'Orders'
  };
  const pushed = [];
  let pushFail = false;
  const push = { pushChat: async (order, people, info) => { if (pushFail) throw new Error('push down'); pushed.push({ order: order.OrderID, people, info }); } };
  const ctx = { graph, push, portal: 'Admin' };
  let clock = Date.parse('2026-12-10T15:00:00Z');
  chat._setDeps({ sql, now: () => (clock += 1000), photoLink: { url: (id, k) => '/api/photo?i=' + id + (k ? '&k=t' : '') + '&s=sig' } });
  const settle = async () => { await SF.idle(); await R.idle(); };

  const dana = { name: 'Dana Brooks', email: 'Dana@gsocd.com', role: 'Office' };
  const rosa = { name: 'Rosa Delgado', email: 'rosa@gsocd.com', role: 'Office' };
  const carlos = { name: 'Carlos Mendez', role: 'Supervisor', id: 'tech:1' };
  const leo = { name: 'Leo Park', role: 'Technician', id: 'tech:2' };
  const ana = { name: 'Ana Ruiz', role: 'Technician', id: 'tech:3' };
  const OID = 'GS-1042-1006';

  /* ---- tablas nuevas en Neon ---- */
  const tbl = async n => !!(await sql("select to_regclass('public.\"" + n + "\"') as t"))[0].t;
  check('tables: none before the first use', !(await tbl('OrderChat')) && !(await tbl('OrderChatSeen')));
  const e1 = await Promise.all([chat.ensureStore(), chat.ensureStore(), chat.ensureStore()]);
  check('tables: created by the chat itself (3 calls at once, once), with the catalog columns', e1.every(Boolean) && await tbl('OrderChat') && await tbl('OrderChatSeen'));
  const cols = (await sql("select column_name from information_schema.columns where table_name = 'OrderChat'")).map(r => r.column_name);
  const spec = require('./sp-catalog').SPEC.find(l => l.list === 'OrderChat');
  check('tables: every OrderChat column of the SPEC is in Neon', spec.columns.every(c => cols.includes(c.name)) && cols.includes('sp_id'), cols);

  /* ---- mensajes armados ---- */
  let L = await chat.list(ctx, OID, { viewer: dana });
  const by = (l, kind) => l.messages.filter(m => String(m.id).indexOf('syn:' + kind + ':') === 0);
  check('synthetic: client note when ordering, as Client, at the order creation', by(L, 'order').length === 1 && by(L, 'order')[0].role === 'Client' && by(L, 'order')[0].by === 'Maple Court Apartments' &&
    by(L, 'order')[0].from === 'Their note when ordering' && by(L, 'order')[0].at === at(4, 10), by(L, 'order'));
  check('synthetic: access note', by(L, 'access').length === 1 && by(L, 'access')[0].from === 'Their note about access' && by(L, 'access')[0].text === 'Gate code 4412#');
  check('synthetic: only the CLIENT pencil note (not the office one)', by(L, 'svc').length === 1 && by(L, 'svc')[0].from === 'Their note on Kitchen Deep Clean' && by(L, 'svc')[0].text === 'Grease behind the stove.', by(L, 'svc'));
  check('synthetic: client reason for the delay', by(L, 'delay').length === 1 && by(L, 'delay')[0].from === 'Their reason for the delay' && by(L, 'delay')[0].at === at(5, 9));
  const legacy = by(L, 'internal')[0];
  check('synthetic: old InternalNotes with author/time from its history row, merged with the sent copy', legacy && legacy.by === 'Rosa Delgado' && legacy.role === 'Office' && legacy.at === at(4, 11) &&
    legacy.from === 'Internal note · sent to Leo Park' && by(L, 'internal').length === 1, legacy);
  check('synthetic: a different crew note that was sent is its own message (by the supervisor)', by(L, 'sent').length === 1 && by(L, 'sent')[0].by === 'Carlos Mendez' && by(L, 'sent')[0].role === 'Supervisor' &&
    by(L, 'sent')[0].from === 'Note sent to Ana Ruiz', by(L, 'sent'));
  check('synthetic: sorted oldest first, all marked synthetic', L.messages.every((m, i, a) => !i || String(a[i - 1].at) <= String(m.at)) && L.messages.every(m => m.synthetic));
  const L2 = await chat.list(ctx, OID, { viewer: carlos });
  check('synthetic: ids are stable (same for another read and another person)', JSON.stringify(L.messages.map(m => m.id)) === JSON.stringify(L2.messages.map(m => m.id)));
  check('people: crew = supervisor + Assign by service not completed + Scheduling (Techs), office from the chat', JSON.stringify(L.people.crew.map(p => p.name + '/' + p.role)) ===
    JSON.stringify(['Carlos Mendez/Supervisor', 'Leo Park/Technician', 'Ana Ruiz/Technician']), L.people);
  check('order meta + client switch + permission (Office on by default)', L.order.client === 'Maple Court Apartments' && L.order.where === 'Unit 312' && L.clientOn === true && L.canSendClient === true && L2.canSendClient === false, { o: L.order, c: L2.canSendClient });
  const LL = await chat.list(ctx, OID, { viewer: leo }), LA = await chat.list(ctx, OID, { viewer: ana });
  check('technician: never the old supervisor-only InternalNotes unless it was sent to them (Leo got it, Ana got only hers)',
    by(LL, 'internal').length === 1 && by(LL, 'sent').length === 0 && by(LA, 'internal').length === 0 && by(LA, 'sent').length === 1 && by(LA, 'sent')[0].text === 'Bring the ladder', { leo: LL.messages.map(m => m.id), ana: LA.messages.map(m => m.id) });
  const LO = await chat.list(ctx, 'GS-1043-1013', { viewer: dana });
  check('office-created order: its note is the office person\'s, not "Their note"', LO.messages.length === 1 && LO.messages[0].by === 'Dana Brooks' && LO.messages[0].role === 'Office' && LO.messages[0].from === 'Note on the order' && LO.messages[0].mine === true, LO.messages);
  const W = (b, u) => chat.whereOf({ BuildingNumber: b, UnitNumber: u });
  check('where: "Unit"/"Bldg" only before a number or letter+digits, never "Unit Suite 200"',
    W('', '312') === 'Unit 312' && W('', '4D') === 'Unit 4D' && W('', 'B12') === 'Unit B12' && W('', 'Suite 200') === 'Suite 200' && W('', 'PH') === 'PH' &&
    W('6200', '12') === 'Bldg 6200 · Unit 12' && W('Main', '3') === 'Unit 3' && W('Building A', '') === 'Building A' && W('', '') === '',
    [W('', '312'), W('', '4D'), W('', 'B12'), W('', 'Suite 200'), W('', 'PH'), W('6200', '12'), W('Main', '3'), W('Building A', '')]);
  let nf = null; try { await chat.list(ctx, 'GS-NOPE', { viewer: dana }); } catch (e) { nf = e; }
  check('unknown order: 404', nf && nf.status === 404);

  /* ---- post ---- */
  const p1 = await chat.post(ctx, OID, { viewer: dana, text: '  Leo, start with the kitchen.\r\nThanks  ', clientKey: 'k-1' });
  await settle();
  check('post: message back with id, author, role, text cleaned, mine, one tick', p1.message.id.indexOf('m_') === 0 && p1.message.by === 'Dana Brooks' && p1.message.role === 'Office' &&
    p1.message.text === 'Leo, start with the kitchen.\nThanks' && p1.message.mine === true && p1.message.ticks === 'one', p1);
  const row1 = (await sql('select * from "OrderChat"'))[0];
  check('post: saved in Neon first (id >= 1,000,000) with its outbox row for SharePoint', Number(row1.id) >= SF.ID_MIN && row1.ByEmail === 'dana@gsocd.com' && row1.MessageId === p1.message.id &&
    (await sql('select count(*)::int n from "_sp_outbox" where "list" = \'OrderChat\''))[0].n === 1, row1);
  check('push: to the crew minus the author, "chat=<order>"', pushed.length === 1 && JSON.stringify(pushed[0].people) === JSON.stringify(['Carlos Mendez', 'Leo Park', 'Ana Ruiz']) &&
    pushed[0].info.query === 'chat=' + OID && pushed[0].info.by === 'Dana Brooks', pushed);
  const p1b = await chat.post(ctx, OID, { viewer: dana, text: 'Leo, start with the kitchen. Thanks', clientKey: 'k-1' });
  check('post again with the same clientKey: same message, no second row, no second push', p1b.repeated === true && p1b.message.id === p1.message.id &&
    (await sql('select count(*)::int n from "OrderChat"'))[0].n === 1 && pushed.length === 1);
  const both = await Promise.all([1, 2, 3].map(() => chat.post(ctx, OID, { viewer: carlos, text: 'On my way', clientKey: 'dbl' })));
  check('double click (3 at once, same key): one message', new Set(both.map(x => x.message.id)).size === 1 && (await sql('select count(*)::int n from "OrderChat" where "ClientKey" = \'dbl\''))[0].n === 1);
  check('push from a supervisor: not to himself (by his Techs id), office authors get nothing', pushed.length === 2 && JSON.stringify(pushed[1].people) === JSON.stringify(['Leo Park', 'Ana Ruiz']), pushed[1]);
  pushFail = true; hush();
  const p3 = await chat.post(ctx, OID, { viewer: leo, text: 'Done with the kitchen', clientKey: 'k-3' });
  loud(); pushFail = false;
  check('push fails: the message is saved anyway', p3.message && (await sql('select count(*)::int n from "OrderChat" where "MessageId" = $1', [p3.message.id]))[0].n === 1);
  let e400 = null; try { await chat.post(ctx, OID, { viewer: dana, text: '   ' }); } catch (e) { e400 = e; }
  let e401 = null; try { await chat.post(ctx, OID, { viewer: { name: 'X', role: 'Owner' }, text: 'hi' }); } catch (e) { e401 = e; }
  check('post: empty -> 400; bad viewer -> 401', e400 && e400.status === 400 && e401 && e401.status === 401);
  const long = await chat.post(ctx, OID, { viewer: rosa, text: 'x'.repeat(3000) + '\u0007', clientKey: 'long' });
  check('post: text capped at 2000, control characters out', long.message.text.length === 2000 && !/\u0007/.test(long.message.text));
  await settle();

  /* ---- visto y palomitas ---- */
  L = await chat.list(ctx, OID, { viewer: dana });
  const msg = id => L.messages.find(m => m.id === id);
  check('order: synthetic first, then the real messages', L.messages[L.messages.length - 1].id === long.message.id && L.messages.findIndex(m => m.id === p1.message.id) > L.messages.findIndex(m => m.synthetic));
  check('unread for Dana: the others\' messages after the chat started, not hers', msg(p1.message.id).unread === false && msg(p3.message.id).unread === true && L.messages.filter(m => m.synthetic).every(m => m.unread === true), L.messages.map(m => [m.id, m.unread]));
  await chat.markSeen(ctx, OID, { viewer: carlos, ids: [p1.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks (office wrote it): someone saw it -> two gray, "Not yet" only the rest of the crew', msg(p1.message.id).ticks === 'some' && JSON.stringify(msg(p1.message.id).notYet) === JSON.stringify(['Leo Park', 'Ana Ruiz']), msg(p1.message.id));
  await chat.markSeen(ctx, OID, { viewer: dana, ids: [p1.message.id] });
  await chat.markSeen(ctx, OID, { viewer: leo, ids: [p1.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks (office wrote it): the author\'s own "seen" never counts, Ana still missing -> gray', msg(p1.message.id).ticks === 'some' && JSON.stringify(msg(p1.message.id).notYet) === JSON.stringify(['Ana Ruiz']), msg(p1.message.id));
  await chat.markSeen(ctx, OID, { viewer: ana, ids: [p1.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks (office wrote it): the whole crew saw it -> gold, no second office person needed', msg(p1.message.id).ticks === 'all' && msg(p1.message.id).notYet.length === 0 &&
    msg(p1.message.id).seen.map(s => s.who).sort().join() === 'Ana Ruiz,Carlos Mendez,Leo Park', msg(p1.message.id));
  await chat.markSeen(ctx, OID, { viewer: rosa, ids: [p1.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks: another office person seeing it later keeps it gold and is listed', msg(p1.message.id).ticks === 'all' && msg(p1.message.id).seen.some(s => s.who === 'Rosa Delgado'));
  const cm = msg(p3.message.id); /* Leo lo escribio; nadie mas lo ha visto */
  check('ticks: a message nobody else saw -> one tick', cm.ticks === 'one' && cm.seen.length === 0);
  await chat.markSeen(ctx, OID, { viewer: carlos, ids: [p3.message.id] });
  await chat.markSeen(ctx, OID, { viewer: ana, ids: [p3.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks (technician wrote it): the rest of the crew saw it but no office -> gray, "Not yet: Office"', msg(p3.message.id).ticks === 'some' && JSON.stringify(msg(p3.message.id).notYet) === '["Office"]', msg(p3.message.id));
  await chat.markSeen(ctx, OID, { viewer: rosa, ids: [p3.message.id] });
  L = await chat.list(ctx, OID, { viewer: dana });
  check('ticks (technician wrote it): + one office person -> gold', msg(p3.message.id).ticks === 'all' && msg(p3.message.id).notYet.length === 0, msg(p3.message.id));
  const r2 = await chat.markSeen(ctx, OID, { viewer: carlos, ids: [p1.message.id, 'syn:bad id', '<script>'] });
  check('markSeen again: nothing new, bad ids ignored', r2.added === 0);
  const seenRows = await sql('select * from "OrderChatSeen" where "OrderID" = $1', [OID]);
  check('seen: one row per person and order (upsert), key = Tech id / email', seenRows.length === 5 && seenRows.some(r => r.WhoEmail === 'tech:1' && r.WhoRole === 'Supervisor') && seenRows.some(r => r.WhoEmail === 'dana@gsocd.com'), seenRows.map(r => r.WhoEmail));
  const ids = L.messages.map(m => m.id);
  await Promise.all([chat.markSeen(ctx, OID, { viewer: carlos, ids: ids.slice(0, 3) }), chat.markSeen(ctx, OID, { viewer: carlos, ids: ids.slice(3) })]);
  const LC = await chat.list(ctx, OID, { viewer: carlos });
  check('seen: two saves of the same person at once (two tabs) -> nothing lost (If-Match + retry)', LC.messages.every(m => m.mine || !m.unread), LC.messages.filter(m => m.unread).map(m => m.id));
  const TK = chat.ticksFor;
  const OFF = { by: 'Dana Brooks', byKey: 'dana@gsocd.com', role: 'Office' };
  const ROSA = { who: 'Rosa Delgado', key: 'rosa@gsocd.com', role: 'Office', at: '1' }, CARL = { who: 'Carlos Mendez', key: 'tech:1', role: 'Supervisor', at: '1' };
  const DANA = { who: 'Dana Brooks', key: 'dana@gsocd.com', role: 'Office', at: '1' };
  const crew2 = [{ name: 'Carlos Mendez' }, { name: 'Leo Park' }];
  const r = {
    offNoCrew: TK(OFF, [ROSA], []).ticks, offNoCrewNobody: TK(OFF, [DANA], []).ticks, offNoCrewNot: TK(OFF, [], []).notYet,
    offCrew: TK(OFF, [CARL, { who: 'Leo Park', key: 'tech:2', role: 'Technician', at: '1' }], crew2).ticks,
    techCrewOnly: TK({ by: 'Leo Park', byKey: 'tech:2', role: 'Technician' }, [CARL], crew2), techCrewOffice: TK({ by: 'Leo Park', byKey: 'tech:2', role: 'Technician' }, [CARL, DANA], crew2).ticks,
    client: TK({ by: 'Maple', role: 'Client', synthetic: true }, [CARL, { who: 'Leo Park', key: 'tech:2', role: 'Technician', at: '1' }], crew2).ticks,
    synOffice: TK({ by: 'Rosa Delgado', role: 'Office', synthetic: true }, [CARL, { who: 'Leo Park', key: 'tech:2', role: 'Technician', at: '1' }], crew2).ticks
  };
  check('ticks rule table: office+no crew needs another office person; office+crew = crew only; crew author / client / synthetic = rest of crew + 1 office',
    r.offNoCrew === 'all' && r.offNoCrewNobody === 'one' && JSON.stringify(r.offNoCrewNot) === '["Office"]' && r.offCrew === 'all' &&
    r.techCrewOnly.ticks === 'some' && JSON.stringify(r.techCrewOnly.notYet) === '["Office"]' && r.techCrewOffice === 'all' && r.client === 'some' && r.synOffice === 'some', r);

  /* ---- counts y Developer › Order chats ---- */
  const counts = await chat.unreadCounts(ctx, { viewer: rosa, orderIds: [OID, 'GS-1043-1013', 'GS-1045-0001'] });
  check('unreadCounts: { id: { total, unread } } for each order', counts[OID] && counts[OID].total === L.messages.length && counts['GS-1043-1013'].total === 1 && counts['GS-1045-0001'].total === 1, counts);
  const histItems = (await graph.graphFetch(listPath('OrderHistory') + '?$expand=fields&$top=500', {})).value;
  const counts2 = await chat.unreadCounts(ctx, { viewer: rosa, orderIds: [OID, 'GS-1043-1013', 'GS-1045-0001'], history: histItems });
  check('unreadCounts with the history the portal already read: same answer', JSON.stringify(counts2) === JSON.stringify(counts), { counts2, counts });
  check('unreadCounts: notes written before the chat existed are not "new"', counts['GS-1045-0001'].unread === 0 && counts['GS-1043-1013'].unread === 1, counts);
  const rr = await chat.recent(ctx, { viewer: rosa, days: 7 });
  check('recent: one row per order with messages in the range, unread first', rr.chats.length === 2 && rr.chats[0].orderId === OID && rr.chats[0].unread > 0 && rr.chats[0].last.by === 'Rosa Delgado' &&
    rr.chats[0].clientOn === true && rr.chats.every(c => c.orderId !== 'GS-1045-0001'), rr.chats.map(c => [c.orderId, c.unread, c.last.by]));
  const rAll = await chat.recent(ctx, { viewer: rosa, days: 0 }), rq = await chat.recent(ctx, { viewer: rosa, days: 0, q: 'kitchen' });
  check('recent: All includes old chats; search finds by message text', rAll.chats.length === 3 && rq.chats.length === 1 && rq.chats[0].orderId === OID, { all: rAll.chats.length, q: rq.chats.map(c => c.orderId) });

  /* ---- archivos ---- */
  let bad = null; try { await chat.startUpload(ctx, OID, { viewer: leo, kind: 'doc', fileName: 'run.exe', size: 10 }); } catch (e) { bad = e; }
  let big = null; try { await chat.startUpload(ctx, OID, { viewer: leo, kind: 'doc', fileName: 'a.pdf', size: 26 * 1024 * 1024 }); } catch (e) { big = e; }
  let notPhoto = null; try { await chat.startUpload(ctx, OID, { viewer: leo, kind: 'photo', fileName: 'a.pdf', size: 10 }); } catch (e) { notPhoto = e; }
  check('upload: programs, >25 MB and a "photo" that is not one are refused', bad && bad.status === 400 && big && /25 MB/.test(big.message) && notPhoto && notPhoto.status === 400);
  const up = await chat.startUpload(ctx, OID, { viewer: dana, kind: 'doc', fileName: 'Scope: of work.pdf', size: 5000 });
  const docItem = sp.finishUpload(up.uploadUrl, 5000);
  const fin = await chat.finishUpload(ctx, OID, { viewer: dana, itemId: docItem.id, kind: 'doc' });
  check('upload: the file goes to the order folder Chat/ (stamp + safe name) and comes back with its shown name',
    sp.files[docItem.id].folder === 'TechPhotos/GS-1042 - Maple Court Apartments/GS-1042-1006/Chat' && /^\d{4}-\d{2}-\d{2}_\d{6}-[a-f0-9]+ Scope of work\.pdf$/.test(sp.files[docItem.id].name) && fin.file.name === 'Scope of work.pdf' && fin.file.kind === 'doc', { f: sp.files[docItem.id], fin });
  const pd = await chat.post(ctx, OID, { viewer: dana, text: 'Approval attached', file: fin.file, clientKey: 'doc-1' });
  check('post with a document', pd.message.file && pd.message.file.kind === 'doc' && pd.message.file.name === 'Scope of work.pdf' && pd.message.file.size === 5000);
  const other = sp.put('TechPhotos/GS-1043 - Riverside Lofts/GS-1043-1013/Chat', 'x.pdf', Buffer.alloc(10));
  let wrong = null; try { await chat.post(ctx, OID, { viewer: dana, text: 'x', file: { itemId: other.id, kind: 'doc' }, clientKey: 'w' }); } catch (e) { wrong = e; }
  const gal = sp.put('TechPhotos/GS-1042 - Maple Court Apartments/GS-1042-1006/Photos', 'p.jpg', Buffer.alloc(10));
  let wrong2 = null; try { await chat.finishUpload(ctx, OID, { viewer: dana, itemId: gal.id, kind: 'photo' }); } catch (e) { wrong2 = e; }
  check('a file from another order (or from the gallery) cannot be attached', wrong && wrong.status === 400 && wrong2 && wrong2.status === 400 && sp.files[gal.id], { wrong: wrong && wrong.message });
  const upp = await chat.startUpload(ctx, OID, { viewer: carlos, kind: 'photo', fileName: 'IMG_1.jpg', size: 300000 });
  const phItem = sp.finishUpload(upp.uploadUrl, 300000);
  const pp = await chat.post(ctx, OID, { viewer: carlos, text: '', file: { itemId: phItem.id, kind: 'photo' }, clientKey: 'ph-1' });
  check('post a photo without text: signed link for the screen (never the SharePoint link)', pp.message.file.kind === 'photo' && /^\/api\/photo\?i=/.test(pp.message.file.url) && /k=t/.test(pp.message.file.thumb), pp.message.file);
  const fu = await chat.fileUrl(ctx, OID, { viewer: leo, messageId: pd.message.id });
  check('file: a document opens with the SharePoint viewer + download', fu.kind === 'doc' && /preview\.example/.test(fu.viewUrl) && /dl\.example/.test(fu.downloadUrl));

  /* ---- mandarle al cliente ---- */
  await chat.setSettings(ctx, { office: false, supervisor: false, technician: false }, { viewer: dana });
  let off = null; try { await chat.sendToClient(ctx, OID, p1.message.id, { viewer: dana }); } catch (e) { off = e; }
  check('send to client: refused when Office is not allowed (Developer › Sending to clients)', off && off.status === 403 && off.code === 'NOT_ALLOWED', off && off.message);
  await chat.setSettings(ctx, { office: true, supervisor: false, technician: 'yes' }, { viewer: dana });
  const st = await chat.getSettings(ctx, { fresh: true });
  check('settings: saved in Settings (OrderChatSendToClient), only true/false kept', st.office === true && st.technician === false &&
    (await sql('select "Value" from "Settings" where "Key" = \'OrderChatSendToClient\''))[0].Value === '{"office":true,"supervisor":false,"technician":false}', st);
  let techNo = null; try { await chat.sendToClient(ctx, OID, p3.message.id, { viewer: leo }); } catch (e) { techNo = e; }
  check('send to client: a technician is refused (default off)', techNo && techNo.status === 403);
  const pR = await chat.post(ctx, 'GS-1043-1013', { viewer: dana, text: 'For Riverside', clientKey: 'rv' });
  let swOff = null; try { await chat.sendToClient(ctx, 'GS-1043-1013', pR.message.id, { viewer: dana }); } catch (e) { swOff = e; }
  check('send to client: refused when the client switch is off', swOff && swOff.status === 403 && swOff.code === 'CLIENT_OFF');
  let synNo = null; try { await chat.sendToClient(ctx, OID, by(L, 'order')[0].id, { viewer: dana }); } catch (e) { synNo = e; }
  check('send to client: a client message (synthetic) cannot be sent back', synNo && synNo.status === 400);
  const s1 = await chat.sendToClient(ctx, OID, p1.message.id, { viewer: dana });
  await settle();
  let gs = (await sql('select * from "OrderHistory" where "ChangeType" = \'GS Note\''));
  check('send to client: one GS Note row (client-visible) with the text and the message id', s1.ok && gs.length === 1 && gs[0].OrderID === OID && gs[0].Notes === 'Leo, start with the kitchen.\nThanks' &&
    JSON.parse(gs[0].NewValue).messageId === p1.message.id && gs[0].ChangedBy === 'Dana Brooks', gs);
  check('send to client: the order row is touched (glow in the client portal)', !!(await sql('select "LastClientNoteAt" from "Orders" where "OrderID" = $1', [OID]))[0].LastClientNoteAt);
  L = await chat.list(ctx, OID, { viewer: rosa });
  check('send to client: the chat shows "in the client\'s history · sent by"', msg(p1.message.id).toClient && msg(p1.message.id).toClient.by === 'Dana Brooks');
  let twice = null; try { await chat.sendToClient(ctx, OID, p1.message.id, { viewer: dana }); } catch (e) { twice = e; }
  check('send to client twice: refused (409), still one GS Note', twice && twice.status === 409 && twice.code === 'ALREADY_SENT' && (await sql('select count(*)::int n from "OrderHistory" where "ChangeType" = \'GS Note\''))[0].n === 1);
  const dbl = await Promise.allSettled([1, 2].map(() => chat.sendToClient(ctx, OID, long.message.id, { viewer: dana })));
  check('double click on Send: one goes, the other gets "being sent" (409), one GS Note', dbl.filter(x => x.status === 'fulfilled').length === 1 && dbl.some(x => x.status === 'rejected' && x.reason.status === 409) &&
    (await sql('select count(*)::int n from "OrderHistory" where "ChangeType" = \'GS Note\''))[0].n === 2, dbl.map(x => x.status + ' ' + (x.reason ? x.reason.message : '')));

  /* documento: copia para el cliente, a la mitad truena */
  faults.history = 1; hush();
  let half = null; try { await chat.sendToClient(ctx, OID, pd.message.id, { viewer: dana }); } catch (e) { half = e; }
  loud();
  const claim = (await sql('select "SentToClientAt", "ClientHistoryId" from "OrderChat" where "MessageId" = $1', [pd.message.id]))[0];
  const docRows1 = await sql('select * from "OrderDocuments"');
  check('fails half-way (history save fails after the copy): error, released so it can be retried', half && half.status === 503 && !claim.SentToClientAt && !claim.ClientHistoryId && docRows1.length === 1, { half: half && half.message, claim, docs: docRows1.length });
  const s2 = await chat.sendToClient(ctx, OID, pd.message.id, { viewer: dana });
  const docRows = await sql('select * from "OrderDocuments"');
  const docsIn = Object.values(sp.files).filter(f => /\/Documents$/.test(f.folder));
  check('retry: the copy is found, not made again (one file in Documents, one OrderDocuments row)', s2.ok && docRows.length === 1 && docsIn.length === 1 && docRows[0].ItemId === docsIn[0].id &&
    docRows[0].UploadedBy === 'Office' && docRows[0].UploaderName === 'GS Solutions' && docRows[0].Title === OID && docRows[0].ClientID === 'GS-1042', { docRows, docsIn });
  gs = await sql('select * from "OrderHistory" where "ChangeType" = \'GS Note\' order by id');
  const gv = JSON.parse(gs[gs.length - 1].NewValue);
  check('GS Note of a document: docId = the OrderDocuments row (the client opens it with order-docs)', gv.fileKind === 'doc' && gv.fileName === 'Scope of work.pdf' && String(gv.docId) === String(docRows[0].id) && !gv.itemId, gv);
  check('the chat original stays in Chat/ and never gets an OrderDocuments row', sp.files[docItem.id] && sp.files[docItem.id].folder.endsWith('/Chat') && !docRows.some(r => r.ItemId === docItem.id));

  /* foto: falla el ultimo paso (renglon de historial ya hecho) -> el reintento no lo repite */
  faults.chatPatch = 1; hush();
  let half2 = null; try { await chat.sendToClient(ctx, OID, pp.message.id, { viewer: dana }); } catch (e) { half2 = e; }
  loud();
  const nGs = (await sql('select count(*)::int n from "OrderHistory" where "ChangeType" = \'GS Note\''))[0].n;
  await chat.sendToClient(ctx, OID, pp.message.id, { viewer: dana });
  const nGs2 = (await sql('select count(*)::int n from "OrderHistory" where "ChangeType" = \'GS Note\''))[0].n;
  const photosIn = Object.values(sp.files).filter(f => /\/GS-1042-1006\/Photos$/.test(f.folder) && f.id !== gal.id);
  check('photo: last step fails, retry finds the GS Note already made (no second note, one copy in Photos)', half2 && nGs === 4 && nGs2 === 4 && photosIn.length === 1 && /^\d{4}-\d{2}-\d{2}_\d{6}-[a-f0-9]{8}\.jpg$/.test(photosIn[0].name), { nGs, nGs2, photos: photosIn.map(f => f.name) });
  const gp = JSON.parse((await sql('select "NewValue" from "OrderHistory" where "Title" = $1', [OID + '-gsnote-' + pp.message.id]))[0].NewValue);
  check('GS Note of a photo: the id of the COPY in Photos (never the chat original)', gp.photo === photosIn[0].id && gp.photo !== phItem.id, gp);
  check('chat files never where the client portal lists (only <order>/Photos and OrderDocuments rows)',
    Object.values(sp.files).filter(f => f.folder.endsWith('/Chat')).every(f => !/\/Photos$|\/Documents$/.test(f.folder)) && chat.chatFolder({ ClientID: 'GS-1', BusinessName: 'A', OrderID: 'GS-1-1' }) === 'TechPhotos/GS-1 - A/GS-1-1/Chat');

  /* forClient: lo que se le manda al portal del cliente */
  const hist = (await sql('select * from "OrderHistory" where "OrderID" = $1 order by id', [OID])).map(r => ({ ChangeType: r.ChangeType, ChangedBy: r.ChangedBy, NewValue: r.NewValue, Notes: r.Notes, ChangeDate: r.ChangeDate, Title: r.Title }));
  const fc = chat.forClient(hist, { photoUrl: id => '/api/photo?i=' + id, thumbUrl: id => '/api/photo?i=' + id + '&k=t' });
  const fcNotes = fc.filter(h => h.ChangeType === 'GS Note');
  check('forClient: GS Note without the sender name, photo with a fresh link, other rows untouched', fcNotes.length === 4 && fcNotes.every(h => h.ChangedBy === 'GS Solutions') &&
    fcNotes.some(h => /photoUrl/.test(h.NewValue) && JSON.parse(h.NewValue).photoUrl === '/api/photo?i=' + photosIn[0].id) && fc.filter(h => h.ChangeType !== 'GS Note').every((h, i) => h === hist.filter(x => x.ChangeType !== 'GS Note')[i]), fcNotes);

  /* ---- endpoint (permisos) ---- */
  const callApi = async (b, o) => { try { return { ok: true, out: await API.handle(ctx, b, o) }; } catch (e) { return { ok: false, status: e.status, msg: e.message, code: e.code }; } };
  const r401 = await callApi({ action: 'list', orderId: OID }, { viewer: {} });
  const r403 = await callApi({ action: 'list', orderId: OID }, { viewer: ana, canReachOrder: id => id === 'GS-OTHER' });
  const rOk = await callApi({ action: 'list', orderId: OID }, { viewer: ana, canReachOrder: async id => id === OID });
  check('api: no viewer -> 401; an order that is not yours -> 403; yours -> the chat', r401.status === 401 && r403.status === 403 && rOk.ok && rOk.out.messages.length > 5, { r401, r403 });
  const rRecent = await callApi({ action: 'recent', days: 7 }, { viewer: carlos, canReachOrder: () => true });
  const rSet = await callApi({ action: 'settings-set', settings: { office: false } }, { viewer: dana, canSeeAll: true });
  const rGet = await callApi({ action: 'settings-get' }, { viewer: dana, canSeeAll: true });
  check('api: recent only with canSeeAll; settings-set only with canManageSettings; settings-get for the office', rRecent.status === 403 && rSet.status === 403 && rGet.ok && rGet.out.settings.office === true && rGet.out.canEdit === false);
  const rUn = await callApi({ action: 'unread', orderIds: [OID, 'GS-1043-1013'] }, { viewer: leo, canReachOrder: id => id === OID });
  check('api: unread counts only for the orders the person can reach', rUn.ok && Object.keys(rUn.out.counts).join() === OID, rUn);
  const upA = await callApi({ action: 'start-upload', orderId: OID, kind: 'photo', fileName: 'b.jpg', size: 1000 }, { viewer: leo, canReachOrder: () => true });
  const itA = sp.finishUpload(upA.out.uploadUrl, 1000);
  const finA = await callApi({ action: 'finish-upload', orderId: OID, itemId: itA.id, kind: 'photo', clientKey: 'fa-1', text: 'Bathroom done' }, { viewer: leo, canReachOrder: () => true });
  check('api: finish-upload with a clientKey also posts the message', finA.ok && finA.out.file && finA.out.message && finA.out.message.text === 'Bathroom done' && finA.out.message.file.kind === 'photo', finA);
  const sendT = await callApi({ action: 'send-to-client', orderId: OID, messageId: finA.out.message.id }, { viewer: leo, canReachOrder: () => true });
  check('api: send-to-client from Tech refused unless Developer allows technicians', sendT.status === 403 && sendT.code === 'NOT_ALLOWED');
  const unk = await callApi({ action: 'nope', orderId: OID }, { viewer: dana, canSeeAll: true });
  check('api: unknown action -> 400', unk.status === 400);
  const bare = await API.handle(graph, { action: 'list', orderId: OID }, { viewer: dana, canSeeAll: true });
  check('api: also accepts the bare graph as ctx', bare.messages.length > 5);

  /* ---- Neon caido al mandar un mensaje: error claro, nada a medias ---- */
  sqlDown = true; hush();
  let down = null; try { await chat.post(ctx, OID, { viewer: dana, text: 'while down', clientKey: 'down-1' }); } catch (e) { down = e; }
  loud(); sqlDown = false; R._resetBreaker && R._resetBreaker();
  check('Neon down while posting: error to the screen (so it can retry), nothing saved', down && down.status >= 500 && !(await sql('select count(*)::int n from "OrderChat" where "ClientKey" = \'down-1\''))[0].n, down && down.message);
  const again = await chat.post(ctx, OID, { viewer: dana, text: 'while down', clientKey: 'down-1' });
  check('...and the retry with the same key saves it once', again.message && (await sql('select count(*)::int n from "OrderChat" where "ClientKey" = \'down-1\''))[0].n === 1);

  /* ---- respaldo en SharePoint ---- */
  await settle();
  await sql('update "_sp_outbox" set "next_at" = now() where "done_at" is null');
  await SF.drain({ sql, graphFetch: sp.fetch, budgetMs: 5000 });
  const spChat = Object.values(sp.lists.OrderChat || {});
  const nChat = (await sql('select count(*)::int n from "OrderChat"'))[0].n;
  check('SharePoint backup: every chat row reaches the OrderChat list (by the normal outbox)', spChat.length === nChat && spChat.every(x => x.fields.MessageId), { sp: spChat.length, sql: nChat });

  /* ---- persona de Tech con id Y correo: su mensaje es suyo (la llave guardada es la misma que la del visto) ---- */
  const carlosE = { name: 'Carlos Mendez', role: 'Supervisor', id: 'tech:1', email: 'Carlos@Example.com' };
  const pe = await chat.post(ctx, OID, { viewer: carlosE, text: 'With id and email', clientKey: 'ide-1' });
  const peRow = (await sql('select "ByEmail" from "OrderChat" where "MessageId" = $1', [pe.message.id]))[0];
  /* un renglon de antes (guardado con el correo aunque tenia id) */
  await graph.createListItem('OrderChat', { Title: OID, OrderID: OID, MessageId: 'm_oldkey_1', ByName: 'Carlos Mendez', ByEmail: 'carlos@example.com', ByRole: 'Supervisor', Text: 'Old row by email', At: new Date(clock += 1000).toISOString() });
  const LE = await chat.list(ctx, OID, { viewer: carlosE });
  const me1 = LE.messages.find(m => m.id === pe.message.id), me2 = LE.messages.find(m => m.id === 'm_oldkey_1');
  check('Tech viewer with id AND email: saved key = tech:<id>; own message is "mine", not new, no ticks for himself', peRow.ByEmail === 'tech:1' && pe.message.mine === true &&
    me1.mine === true && me1.unread === false && me1.ticks === 'one', { peRow, me1 });
  check('...and an older row saved with his email is still his', me2.mine === true && me2.unread === false, me2);
  const cntE = await chat.unreadCounts(ctx, { viewer: carlosE, orderIds: [OID] });
  const LN = await chat.list(ctx, OID, { viewer: { name: 'Carlos Mendez', role: 'Supervisor', id: 'tech:1' } });
  check('...unread count agrees with the chat, and without the email (Tech today) the new message is still his', cntE[OID].unread === LE.messages.filter(m => m.unread).length &&
    LN.messages.find(m => m.id === pe.message.id).mine === true && LN.messages.find(m => m.id === pe.message.id).unread === false, { cntE, unread: LE.messages.filter(m => m.unread).map(m => m.id) });
  await chat.markSeen(ctx, OID, { viewer: carlosE, ids: [pe.message.id] });
  const LD = await chat.list(ctx, OID, { viewer: dana });
  check('...his own "seen" does not count for his message (still one tick for others)', LD.messages.find(m => m.id === pe.message.id).ticks === 'one');

  /* ---- un servidor que intento guardar antes de que existiera la tabla (otra base nueva) ---- */
  const db2 = new PGlite(); await db2.query('select 1');
  const sql2 = async (t, p) => (await db2.query(t, p || [])).rows;
  const gf2 = M.wrap(sp.fetch, { sql: sql2, writeMode: { '*': 'sql-first' }, mode: 'sql', hybrid: false });
  const post2 = () => gf2(listPath('OrderChat'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { Title: 'X', OrderID: 'X', MessageId: 'm_early_1', Text: 'early' } }) });
  let early = null; hush(); try { await post2(); } catch (e) { early = e; } loud();
  chat._setDeps({ sql: sql2, now: () => (clock += 1000) });
  await chat.ensureStore();
  let late = null; try { late = await post2(); } catch (e) { late = e; }
  check('a save before the table existed fails, and once the chat creates it the same server saves (no stale "no table")', early && early.status === 404 && late && Number(late.id) >= SF.ID_MIN, { early: early && early.message, late: late && (late.message || late.id) });

  /* ---- el historial: "Note from GS Solutions" ---- */
  const hRows = [
    { ChangeType: 'Created', ChangedBy: 'GS-1042', ChangeDate: at(4, 10), Title: OID },
    { ChangeType: 'Internal Note', ChangedBy: 'Rosa Delgado', ChangeDate: at(4, 11), NewValue: 'SECRET internal' },
    { ChangeType: 'Service Note', ChangedBy: 'Dana Brooks', ChangeDate: at(4, 12), NewValue: JSON.stringify({ name: 'K', text: 'SECRET pencil' }) },
    { ChangeType: 'GS Note', ChangedBy: 'GS Solutions', ChangeDate: at(10, 15), Notes: 'Approval attached <b>', NewValue: JSON.stringify({ messageId: 'm_1', fileKind: 'doc', fileName: 'Scope of work.pdf', fileSize: 5000, docId: '77' }) },
    { ChangeType: 'GS Note', ChangedBy: 'Dana Brooks', ChangeDate: at(10, 16), Notes: 'Final photo', NewValue: JSON.stringify({ messageId: 'm_2', fileKind: 'photo', fileName: 'Photo', photoUrl: '/api/photo?i=F9&s=x', thumbUrl: '/api/photo?i=F9&k=t&s=x' }) },
    { ChangeType: 'Chat Message', ChangedBy: 'Dana Brooks', ChangeDate: at(10, 17), Notes: 'SECRET chat' }
  ];
  const ch = H.html(OID, hRows, { mode: 'client', clientId: 'GS-1042', clientName: 'Maple Court Apartments' });
  check('history client mode: "Note from GS Solutions" with the text (escaped), doc chip and photo, no "by"', (ch.match(/Note from GS Solutions/g) || []).length === 2 && /Approval attached &lt;b&gt;/.test(ch) &&
    /gs-gcn-doc/.test(ch) && /Scope of work\.pdf/.test(ch) && /data-doc="77"/.test(ch) && /<img[^>]+gs-gcn-photo[^>]+F9&amp;k=t/.test(ch) && !/Dana Brooks/.test(ch) && !/goh-by">by GS/.test(ch), ch);
  check('history client mode: nothing internal and nothing of the chat (Internal Note, Service Note, any "Chat ..." row)', !/SECRET/.test(ch), ch);
  const sh = H.html(OID, hRows, { mode: 'staff' });
  check('history staff mode: same note, with who sent it', (sh.match(/Note from GS Solutions/g) || []).length === 2 && /by Dana Brooks/.test(sh) && /gs-gcn-doc/.test(sh));
  const pl = H.entriesPlain(OID, hRows, { mode: 'client', clientId: 'GS-1042', timeZone: 'America/Chicago' }).filter(e => e.type === 'GS Note');
  check('history PDF (client): clean lines, "GS Solutions" as who, never the raw JSON', pl.length === 2 && pl.every(e => e.by === 'GS Solutions' && e.label === 'Note from GS Solutions') && pl[0].note === 'Approval attached <b>' &&
    pl[0].lines.join('|') === 'Attachment: Scope of work.pdf' && !JSON.stringify(pl).includes('messageId'), pl);

  check('no loose rejected promise', loose === 0, loose);
  qlog('\n' + ok + ' OK, ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch(e => { loud(); console.error('FAILED', e); process.exit(1); });
