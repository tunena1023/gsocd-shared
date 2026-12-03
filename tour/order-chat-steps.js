/* ============================================================
   gsocd-shared tour/order-chat-steps.js -- los pasos del recorrido del chat de la orden que apuntan a la PIEZA del
   chat (order-chat/order-chat.js: burbujas, mensaje del cliente, palomitas y "Seen by", "Send to client", el clip),
   una sola vez para Admin y Tech (CFO 02/12/2026). Cada portal agrega solo lo suyo: Admin el boton Chat de la orden
   y Developer › Order chats; Tech la barra "Order chat". El motor: tour/tour.js.

   GSTourSteps.orderChat({ chat })   -> [paso, ...]   chat = CSS del contenedor del chat ABIERTO en ese portal
   GSTourSteps.orderChatEnd({ chat }) -> paso final (el "?" que lo repite)
   Cada texto: que es y, en corto, por que (como Marketing, CFO 17/11/2026): 1 a 3 frases, max 220 letras, sin "!".
   Pantalla en ingles; ESP (GSI18n) con las frases de abajo.
   Un paso cuya cosa no esta (sin mensajes del cliente, sin permiso de mandar al cliente, Tech sin "Send to client")
   se salta solo.
============================================================ */
(function (root, make) {
  var X = make();
  if (typeof module === 'object' && module.exports) module.exports = X; else root.GSTourSteps = X;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /* 'a, b' dentro de 'x, y' -> 'a x, a y, b x, b y' */
  function inside(scope, sel) {
    var a = String(scope || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var b = String(sel).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!a.length) return b.join(', ');
    var out = [];
    a.forEach(function (x) { b.forEach(function (y) { out.push(x + ' ' + y); }); });
    return out.join(', ');
  }
  var TEXT = {
    chat: ['The order chat', 'Our team only: the office, the supervisor and the technicians of this order. The client never sees it, and messages stay forever.'],
    client: ['A client message', 'Green is the client. What they write on their orders (when ordering, on a service, about access) lands here, so nobody has to look for it.'],
    write: ['Write', 'Type and tap Send. The crew of this order gets a notice on their phone, and the office sees it as new.'],
    ticks: ['Ticks', 'One tick: sent. Two gray: someone saw it. Two gold: the crew and the office saw it.', 'Tap the ticks.'],
    seen: ['Seen by', 'Who saw it and when, and who has not yet, so you know when to call instead.'],
    send: ['Send to client', 'Only when someone who is allowed taps it, and confirms, the client sees that message in their order history as a note from GS Solutions.'],
    clip: ['Photo or document', 'Add a photo or a document to a message. On a phone, Photo opens the camera. The client never sees it unless it is sent to them.'],
    end: ['That is the order chat', 'You can replay this tour any time from the ? here.']
  };
  var ES = {
    'Order chat': 'Chat de la orden',
    'The order chat': 'El chat de la orden',
    'Our team only: the office, the supervisor and the technicians of this order. The client never sees it, and messages stay forever.':
      'Solo nuestro equipo: la oficina, el supervisor y los técnicos de esta orden. El cliente nunca lo ve, y los mensajes se quedan para siempre.',
    'A client message': 'Un mensaje del cliente',
    'Green is the client. What they write on their orders (when ordering, on a service, about access) lands here, so nobody has to look for it.':
      'Verde es el cliente. Lo que escribe en sus órdenes (al pedir, en un servicio, sobre el acceso) cae aquí, para que nadie lo tenga que buscar.',
    'Write': 'Escribir',
    'Type and tap Send. The crew of this order gets a notice on their phone, and the office sees it as new.':
      'Escribe y toca Enviar. El equipo de esta orden recibe un aviso en su teléfono, y la oficina lo ve como nuevo.',
    'Ticks': 'Palomitas',
    'One tick: sent. Two gray: someone saw it. Two gold: the crew and the office saw it.':
      'Una palomita: enviado. Dos grises: alguien lo vio. Dos doradas: el equipo y la oficina lo vieron.',
    'Tap the ticks.': 'Toca las palomitas.',
    'Seen by': 'Visto por',
    'Who saw it and when, and who has not yet, so you know when to call instead.':
      'Quién lo vio y cuándo, y quién todavía no, para que sepas cuándo mejor llamar.',
    'Send to client': 'Mandar al cliente',
    'Only when someone who is allowed taps it, and confirms, the client sees that message in their order history as a note from GS Solutions.':
      'Solo cuando alguien con permiso lo toca, y confirma, el cliente ve ese mensaje en el historial de su orden como una nota de GS Solutions.',
    'Photo or document': 'Foto o documento',
    'Add a photo or a document to a message. On a phone, Photo opens the camera. The client never sees it unless it is sent to them.':
      'Agrega una foto o un documento a un mensaje. En el teléfono, Foto abre la cámara. El cliente nunca lo ve, a menos que se le mande.',
    'That is the order chat': 'Ese es el chat de la orden',
    'You can replay this tour any time from the ? here.': 'Puedes repetir este recorrido cuando quieras desde el ? de aquí.'
  };
  function register() { try { if (typeof window !== 'undefined' && window.GSTour && window.GSTour.es) window.GSTour.es(ES); } catch (e) { /* nada */ } }
  register();
  function step(key, sel, extra) {
    var t = TEXT[key];
    var s = { key: 'chat:' + key, sel: sel, title: t[0], text: t[1] };
    if (t[2]) s.act = t[2];
    for (var k in extra || {}) s[k] = extra[k];
    return s;
  }
  /* El chat ya cargo (sin "Loading…"): antes de cada paso de adentro, por si el recorrido sigue a medias o la red va
     lenta; maximo 6 s y luego sigue con lo que haya. */
  function loaded(c) {
    var sel = inside(c, '.ch-body');
    return function () {
      return new Promise(function (res) {
        var t0 = Date.now();
        (function tick() {
          var l = []; try { l = document.querySelectorAll(sel); } catch (e) { /* nada */ }
          var ok = l.length && [].every.call(l, function (b) { return !b.querySelector('.ch-loading'); });
          if (ok || Date.now() - t0 > 6000) return res();
          setTimeout(tick, 100);
        })();
      });
    };
  }
  /* Cada paso apunta a un mensaje que se ve COMPLETO (frame: el mensaje entero; last: el mas nuevo de los que se ven) y
     lo deja al centro de la lista; nunca uno cortado arriba (CFO 03/12/2026: "quedo mal apuntado"). */
  function orderChat(o) {
    register();
    var c = (o && o.chat) || '', ready = loaded(c), msg = { frame: '.ch-row', last: true, before: ready };
    return [
      step('chat', inside(c, '.ch-body'), { wait: 6000, ready: function (el) { return !el.querySelector('.ch-loading'); } }),
      step('client', inside(c, '.ch-row.client .ch-b'), msg),
      step('write', inside(c, '.ch-comp textarea'), { before: ready }),
      step('ticks', inside(c, '.ch-row.mine .ch-ticks, .ch-ticks'), Object.assign({ click: true }, msg)),
      step('seen', inside(c, '.ch-seen'), Object.assign({}, msg, { wait: 1500 })),
      /* el "Send to client" del mismo mensaje de las palomitas (el que tiene abierto "Seen by") */
      step('send', inside(c, '.ch-row:has(.ch-seen) .ch-tclink, .ch-tclink'), msg),
      step('clip', inside(c, '.ch-clip'), { before: ready })
    ];
  }
  function orderChatEnd(o) {
    register();
    var s = step('end', inside((o && o.chat) || '', '.gs-tour-btn[data-tour="order-chat"]'), { end: true });
    return s;
  }
  return { orderChat: orderChat, orderChatEnd: orderChatEnd, inside: inside, TEXT: TEXT, ES: ES };
});
