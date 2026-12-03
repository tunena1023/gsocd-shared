/* ============================================================
   gsocd-shared/lib/order-chat-api.js -- TODAS las acciones del chat de la orden (CFO 02/12/2026: "hay cosas que
   deben estar en el shared y no pegadas de forma descuidada e individual"). El endpoint de cada portal solo dice
   quien es la persona y a que ordenes llega:

     const ctx = { graph: require('./lib/graph'), push: require('./lib/push'), portal: 'Admin' };   // o 'Tech'
     try {
       const out = await require('gsocd-shared/lib/order-chat-api').handle(ctx, body, {
         viewer,                     // { name, email, role, id? } SIEMPRE del login (token de Admin / sesion de Tech), nunca del body
         canReachOrder(orderId),     // true/false (o Promise): Tech, las suyas (como get-my-orders)
         canSeeAll,                  // Admin (oficina ve todo): true -> cualquier orden, 'recent' y 'unread'
         canManageSettings           // quien edita Developer › Order chats (la CFO al menos): 'settings-set'
       });
       return jsonResponse(200, out);
     } catch (e) { return jsonResponse(e.status || 500, { error: e.message, code: e.code }); }

   body.action: list | post | seen | send-to-client | start-upload | finish-upload | file | unread | recent |
                settings-get | settings-set   (lo que hace cada una: lib/order-chat.js)
   Lanza Error con .status (400/401/403/404/409/5xx), .message para la persona (ingles) y a veces .code.
   El portal del cliente (Orders) NO tiene chat: no usa esto.
============================================================ */
'use strict';
const chat = require('./order-chat');

const str = v => String(v == null ? '' : v).trim();
function refuse(status, msg, code) { const e = new Error(msg); e.status = status; if (code) e.code = code; return e; }

async function reach(opts, orderId) {
  if (!orderId) return false;
  if (opts.canSeeAll) return true;
  if (typeof opts.canReachOrder !== 'function') return false;
  try { return !!(await opts.canReachOrder(orderId)); } catch (e) { console.error('order-chat-api: canReachOrder failed', e.message); return false; }
}

async function handle(ctx, body, opts) {
  body = body || {};
  opts = opts || {};
  const action = str(body.action);
  const viewer = chat.cleanViewer(opts.viewer);
  const orderId = str(body.orderId);
  try {
    /* ---- sin orden ---- */
    if (action === 'settings-get') {
      if (!opts.canSeeAll && !opts.canManageSettings) throw refuse(403, 'Not allowed.');
      return { settings: await chat.getSettings(ctx, { fresh: true }), canEdit: !!opts.canManageSettings };
    }
    if (action === 'settings-set') {
      if (!opts.canManageSettings) throw refuse(403, 'Only Developer can change who sends messages to clients.');
      return { settings: await chat.setSettings(ctx, body.settings, { viewer }) };
    }
    if (action === 'recent') {
      if (!opts.canSeeAll) throw refuse(403, 'Not allowed.');
      return await chat.recent(ctx, { viewer, days: body.days, q: body.q });
    }
    if (action === 'unread') {
      let ids = [...new Set((Array.isArray(body.orderIds) ? body.orderIds : []).map(str).filter(Boolean))].slice(0, 2000);
      if (!opts.canSeeAll) {
        const okIds = [];
        for (const id of ids.slice(0, 500)) if (await reach(opts, id)) okIds.push(id);
        ids = okIds;
      }
      return { counts: ids.length ? await chat.unreadCounts(ctx, { viewer, orderIds: ids }) : {} };
    }

    /* ---- de una orden ---- */
    if (!orderId) throw refuse(400, 'orderId is required.');
    if (!(await reach(opts, orderId))) throw refuse(403, 'This order is not yours.');
    switch (action) {
      case 'list': return await chat.list(ctx, orderId, { viewer });
      case 'post': return await chat.post(ctx, orderId, { viewer, text: body.text, file: body.file || null, clientKey: body.clientKey });
      case 'seen': return await chat.markSeen(ctx, orderId, { viewer, ids: body.ids });
      case 'send-to-client': return await chat.sendToClient(ctx, orderId, str(body.messageId), { viewer });
      case 'start-upload': return await chat.startUpload(ctx, orderId, { viewer, fileName: body.fileName, size: body.size, kind: body.kind });
      case 'finish-upload': {
        const r = await chat.finishUpload(ctx, orderId, { viewer, itemId: body.itemId, kind: body.kind });
        /* Con clientKey tambien manda el mensaje (un viaje menos desde el telefono); si no, la pantalla llama 'post'. */
        if (!str(body.clientKey)) return r;
        const p = await chat.post(ctx, orderId, { viewer, text: body.text, file: r.file, clientKey: body.clientKey });
        return Object.assign({}, r, p);
      }
      case 'file': return await chat.fileUrl(ctx, orderId, { viewer, messageId: body.messageId });
      default: throw refuse(400, 'Unknown action.');
    }
  } catch (e) {
    if (!(e && e.status && e.status < 500)) console.error('order-chat-api: ' + action + ' ' + orderId + ' failed: ' + (e && e.stack || e));
    throw e;
  }
}

module.exports = { handle };
