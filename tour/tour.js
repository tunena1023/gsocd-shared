/* ============================================================
   gsocd-shared tour/tour.js -- recorridos guiados de los portales (Admin y Tech), el mismo estilo que el tutorial de
   Marketing (CFO 15/11/2026): Driver.js 1.14.0 (MIT, tour/driver.js.iife.js + tour/driver.css, se cargan solos la
   primera vez que hace falta) y el mismo look (blanco, raya dorada, "Next ›" dorado). El primero: el chat de la orden
   (CFO 02/12/2026; sus pasos en tour/order-chat-steps.js).

   Cuando sale solo (la regla del arreglo de Marketing del 02/12/2026, "sigue apareciendo despues de haberse completado"):
   - una sola vez: la primera vez que la persona ve lo que dice `trigger` (p. ej. el boton Chat de una orden), y solo
     si el servidor contesto "no lo ha terminado" y este navegador no dice lo contrario. Servidor sin contestar = esta
     vez no (puede que ya lo termino en otro aparato);
   - Done, ✕ / Esc (en cualquier globo; en el ultimo es Done) o "Don't show this again" = listo para siempre, en todos
     sus aparatos (lib/tour-state.js, por el endpoint tour-state de cada portal). La primera vez un globo chico apunta
     al boton "?" (de ahi se repite);
   - dejado a medias sin cerrarlo (cerro la pagina, se fue a otra pantalla): la siguiente vez sigue en ese paso;
   - pasos nuevos despues no lo vuelven a sacar (lo "listo" no depende de la lista de pasos).
   El boton "?" va solo al final de cada `replayIn` (p. ej. la fila de filtros del chat), aunque la pieza se repinte.

   window.GSTour
     setup(def)   def = {
       id         'order-chat'                      nombre del recorrido (lo que se guarda por persona)
       api        body => Promise<json>             POST /api/tour-state del portal { action: 'get'|'save', tour, ... }
       me         correo o tech:<id>                solo para la copia de este navegador
       steps      () => [paso, ...]                 se arma al empezar (lo que la persona puede ver)
       trigger    'css'                             sale solo la primera vez que algo de esto se ve
       replayIn   'css'                             donde va el "?" (al final de cada uno)
       label      'Order chat'                      texto chico arriba del globo (si el paso no trae crumb)
       t          s => s                            traduccion (por defecto GSI18n.t si la pagina lo tiene: ESP)
     }
     replay(id) · stop() · active() · es(map) (frases en español para GSI18n) · _st (pruebas)
   paso = { key, sel, title, text, act?, click?, if?, before?, unless?, wait?, ready?, frame?, last?, end?, crumb?, side? }
     sel    CSS (varios con comas: gana el primero que tenga algo que SE VE). Si no esta, el paso se salta. Dentro de una
            lista con scroll propio gana lo que se ve completo; frame: 'css' = lo que tiene que verse completo con la cosa
            (p. ej. el mensaje entero de unas palomitas): se acomoda al centro de la lista. last: el ultimo (el mas nuevo).
     ready(el) false = todavia no (cargando): espera hasta `wait` y luego sale como este.
     El recuadro y el globo siguen a la cosa si se mueve (fotos que cargan, scroll) mientras el paso esta abierto.
     act    la ultima linea en negritas ("Click Chat."). click: true = sigue cuando la persona pica la cosa;
            puede ser function(el) -> bool (p. ej. no si el chat ya esta abierto; entonces act no sale).
     if()   false = se salta. before(): abre lo que el paso necesita. unless: si esto se ve, se salta.
     wait   ms que espera a que aparezca (cargando). end: el ultimo globo (Done); sin su cosa, sale al centro.
   Prueba: node tour/tour.test.js
============================================================ */
(function (root) {
  'use strict';
  if (root.GSTour && root.GSTour.__shared) return;
  var doc = root.document;
  var BASE = (function () {
    try { var s = doc.currentScript && doc.currentScript.src; return s ? s.replace(/[^/]*$/, '') : ''; } catch (e) { return ''; }
  })();
  var tours = {};
  var st = { T: null, list: [], i: -1, token: 0, active: false, busy: false, drv: null, off: null, loading: null, q: Promise.resolve(), replaying: false };

  /* ---------- palabras (ESP por GSI18n, como el resto de la pantalla) ---------- */
  var ES = {
    'Next ›': 'Siguiente ›', '‹ Back': '‹ Atrás', 'Done': 'Listo', 'Got it': 'Entendido', "Don't show this again": 'No mostrar otra vez',
    'Close the tour': 'Cerrar el recorrido', 'Tour': 'Recorrido', 'Replay the tour': 'Repetir el recorrido',
    'You can replay this tour any time from here.': 'Puedes repetir este recorrido cuando quieras desde aquí.'
  };
  function es(map) {
    var I = root.GSI18n;
    if (!I || !I.ES || !map) return;
    Object.keys(map).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(I.ES, k)) I.ES[k] = map[k]; });
  }
  function tr(s) {
    if (s == null || s === '') return s;
    try {
      var f = (st.T && st.T.def.t) || (root.GSI18n && root.GSI18n.t);
      return f ? f(s) : s;
    } catch (e) { return s; }
  }
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  /* ---------- la copia de este navegador ---------- */
  var LKEY = function (T) { return 'gs-tour|' + T.def.id + '|' + String(T.def.me || 'x').toLowerCase(); };
  function readLocal(T) { try { return JSON.parse(root.localStorage.getItem(LKEY(T)) || 'null'); } catch (e) { return null; } }
  function writeLocal(T, v) { try { root.localStorage.setItem(LKEY(T), JSON.stringify(v)); } catch (e) { /* no se guarda */ } }

  /* fields: { pos?, done?, how? }. Al servidor uno tras otro (un paso que sale antes de "listo" nunca llega despues). */
  function save(T, fields, toServer) {
    var loc = Object.assign({}, readLocal(T) || {}, { at: new Date().toISOString() });
    if (fields.pos !== undefined) loc.pos = fields.pos;
    if (fields.done || T.done) loc.done = true;
    writeLocal(T, loc);
    if (!toServer) return;
    var body = Object.assign({ action: 'save', tour: T.def.id }, fields);
    st.q = st.q.then(function () { return T.def.api(body); }).catch(function (e) { try { console.warn('tour not saved on the server:', e && e.message); } catch (x) { /* nada */ } });
  }

  /* ---------- buscar la cosa de un paso ---------- */
  function visible(el) {
    if (!el || !el.isConnected || !el.getClientRects().length) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    var cs = root.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  /* 'a, b:not(c, d)' -> ['a', 'b:not(c, d)'] (las comas de adentro de () y [] no parten) */
  function groups(sel) {
    var out = [], depth = 0, cur = '';
    for (var i = 0; i < sel.length; i++) {
      var c = sel.charAt(i);
      if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--;
      if (c === ',' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  /* lo que tiene scroll propio (la lista de mensajes del chat) y no es la pagina */
  function scrollers(el) {
    var out = [];
    for (var p = el && el.parentElement; p && p !== doc.body && p !== doc.documentElement; p = p.parentElement) {
      var oy = root.getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'hidden') && p.scrollHeight > p.clientHeight + 1) out.push(p);
    }
    return out;
  }
  /* cortado por una caja con scroll (un mensaje de arriba que ya se fue de la lista) */
  function clipped(el) {
    var r = el.getBoundingClientRect(), l = scrollers(el);
    for (var i = 0; i < l.length; i++) {
      var b = l[i].getBoundingClientRect();
      if (r.top < b.top - 1 || r.bottom > b.bottom + 1) return true;
    }
    return false;
  }
  function frameOf(el, s) { return (s && s.frame && el && el.closest && el.closest(s.frame)) || el; }
  /* sel con comas: gana el primer grupo que tenga algo que se vea; dentro del grupo, lo que se ve completo (con su
     `frame`, p. ej. el mensaje entero) antes que lo cortado; `last` = el ultimo (el mensaje mas nuevo) */
  function pick(sel, s) {
    if (!sel) return null;
    var g = groups(sel);
    for (var k = 0; k < g.length; k++) {
      var l; try { l = doc.querySelectorAll(g[k]); } catch (e) { continue; /* selector malo: se salta */ }
      var vis = [];
      for (var i = 0; i < l.length; i++) if (visible(l[i])) vis.push(l[i]);
      if (!vis.length) continue;
      var whole = vis.filter(function (x) { return !clipped(frameOf(x, s)); });
      var from = whole.length ? whole : vis;
      return s && s.last ? from[from.length - 1] : from[0];
    }
    return null;
  }
  function find(s, my) {
    return new Promise(function (res) {
      var t0 = Date.now();
      (function tick() {
        if (my !== st.token) return res(null);
        if (s.unless && pick(s.unless)) return res(null);
        var el = pick(s.sel, s);
        var limit = s.wait != null ? s.wait : 1200, late = Date.now() - t0 > limit;
        var ready = true;
        if (el && s.ready) { try { ready = !!s.ready(el); } catch (e) { ready = true; } }
        if (el && (ready || late)) return res(el);
        if (late) return res(null);
        setTimeout(tick, 100);
      })();
    });
  }
  /* lo que esta pegado arriba (barras fijas) tapa: la cosa queda abajo de eso; lo alto deja lugar arriba para el globo */
  function topCover() {
    var b = 0;
    try {
      var l = doc.querySelectorAll('nav, #gsNav, header, .gs-navcard, .topbar');
      for (var i = 0; i < l.length; i++) {
        var x = l[i]; if (!visible(x)) continue;
        var cs = root.getComputedStyle(x); if (cs.position !== 'sticky' && cs.position !== 'fixed') continue;
        var r = x.getBoundingClientRect(); if (r.top <= b + 2 && r.bottom < root.innerHeight / 2) b = Math.max(b, r.bottom);
      }
    } catch (e) { /* nada */ }
    return b;
  }
  /* Primero adentro de lo que tiene scroll propio (la lista de mensajes): la cosa CON su `frame` (el mensaje entero)
     queda completa y al centro, nunca pegada a la orilla ni cortada (CFO 03/12/2026: "quedo mal apuntado"). */
  function scrollInside(f) {
    var l = scrollers(f);
    for (var i = 0; i < l.length; i++) {
      var p = l[i], pr = p.getBoundingClientRect(), fr = f.getBoundingClientRect(), pad = 12;
      if (fr.top >= pr.top + pad && fr.bottom <= pr.bottom - pad) continue;
      var d = fr.height > pr.height - 2 * pad ? fr.top - (pr.top + pad) : (fr.top - pr.top) - (pr.height - fr.height) / 2;
      p.scrollTop += d;
    }
  }
  function bringIntoView(el, s) {
    var f = frameOf(el, s);
    scrollInside(f);
    var r = f.getBoundingClientRect(), top = topCover() + 12, room = root.innerHeight - top - 8;
    var tall = r.height > room - 210;
    if (r.top < top || r.bottom > root.innerHeight - 8 || tall) {
      var want = tall ? top + 200 : top + Math.max(0, (room - r.height) / 3);
      if (Math.abs(r.top - want) > 4) root.scrollBy(0, r.top - want);
    }
    return tall;
  }

  /* ---------- el globo ---------- */
  function drv() {
    if (st.drv) return st.drv;
    st.drv = root.driver.js.driver({
      animate: true, overlayColor: '#111', overlayOpacity: 0.55, stagePadding: 6, stageRadius: 8, popoverOffset: 12,
      allowClose: true, allowKeyboardControl: false, overlayClickBehavior: 'none', scrollIntoView: false,
      popoverClass: 'gs-tour', nextBtnText: tr('Next ›'), prevBtnText: tr('‹ Back'), doneBtnText: tr('Done'), closeBtnLabel: tr('Close the tour'),
      onDestroyed: function () { if (st.active) close(); }
    });
    return st.drv;
  }
  function addNever(pop) {
    var T = st.T;
    var s = st.list[st.i];
    if (!T || T.done || (s && s.end) || !pop || !pop.wrapper || !pop.footer) return;
    var b = doc.createElement('button');
    b.type = 'button'; b.className = 'gs-tour-never'; b.textContent = tr("Don't show this again");
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); never(); });
    pop.wrapper.insertBefore(b, pop.footer);
  }
  function clickable(s, el) { return typeof s.click === 'function' ? !!s.click(el) : !!s.click; }
  function show(i, s, el) {
    var T = st.T;
    st.i = i;
    /* este navegador en cada paso; el servidor solo al empezar (y al terminar o cerrar) */
    if (!s.end) save(T, { pos: { key: s.key } }, i === firstShown() && !T.done);
    var end = !!s.end, click = !end && el && clickable(s, el);
    var buttons = end ? ['next', 'close'] : click ? ['previous', 'close'] : ['next', 'previous', 'close'];
    if (i === firstShown()) buttons = buttons.filter(function (b) { return b !== 'previous'; });
    var text = tr(typeof s.text === 'function' ? s.text(el) : s.text);
    var desc = esc(text) + (click && s.act ? ' <b>' + esc(tr(s.act)) + '</b>' : '');
    disarm();
    var tall = el ? bringIntoView(el, s) : false;
    var crumb = s.crumb || T.def.label || '';
    var cfg = {
      popover: {
        title: esc(tr(s.title)), description: desc, showButtons: buttons, showProgress: !!crumb, progressText: esc(tr(crumb)),
        nextBtnText: tr(end ? 'Done' : 'Next ›'), prevBtnText: tr('‹ Back'), side: tall ? 'top' : (s.side || undefined), align: end ? 'end' : 'start',
        onNextClick: function () { if (end) finish(); else next(); }, onPrevClick: function () { prev(); }, onCloseClick: function () { close(); },
        onPopoverRender: function (pop) { addNever(pop); }
      }
    };
    if (el) { cfg.element = el; cfg.disableActiveInteraction = !click; }
    drv().highlight(cfg);
    if (click) arm(el, i);
    if (el) follow(el, i);
  }
  /* El recuadro y el globo se quedan pegados a la cosa mientras el paso esta abierto: si se mueve (cargan fotos, el
     chat se acomoda solo, scroll de la pagina o de la lista, otro tamaño de pantalla) se vuelven a poner encima; si la
     pantalla se repinta (el chat pregunta cada ~15 s) y la cosa ya no esta, se vuelve a buscar. */
  function rectKey(el) { var r = el.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + ',' + Math.round(r.height); }
  function unfollow() { if (st.unfollow) { st.unfollow(); st.unfollow = null; } }
  function follow(el, i) {
    unfollow();
    var my = st.token, last = rectKey(el), raf = 0;
    var check = function () {
      raf = 0;
      if (!st.active || st.token !== my || st.i !== i) return unfollow();
      if (!el.isConnected) { unfollow(); go(i, 1); return; }
      var k = rectKey(el);
      if (k !== last) { last = k; try { if (st.drv && st.drv.isActive()) st.drv.refresh(); } catch (e) { /* nada */ } }
    };
    var soonCheck = function () { if (!raf) raf = root.requestAnimationFrame ? root.requestAnimationFrame(check) : setTimeout(check, 16); };
    var on = function (o, k) { try { o.addEventListener(k, soonCheck, true); } catch (e) { /* nada */ } };
    var off = function (o, k) { try { o.removeEventListener(k, soonCheck, true); } catch (e) { /* nada */ } };
    on(doc, 'scroll'); on(root, 'resize');
    var iv = setInterval(check, 250);
    st.unfollow = function () { off(doc, 'scroll'); off(root, 'resize'); clearInterval(iv); };
  }
  function firstShown() { return st.first == null ? 0 : st.first; }
  /* pasos "click": el clic de la persona en la cosa (la app hace lo de siempre) lo pasa al siguiente */
  function arm(el, i) {
    var h = function () { disarm(); setTimeout(function () { if (st.active && st.i === i) go(i + 1, 1); }, 350); };
    el.addEventListener('click', h, true);
    st.off = function () { el.removeEventListener('click', h, true); };
  }
  function disarm() { if (st.off) { st.off(); st.off = null; } }
  function waiting(on) {
    st.busy = on;
    var w = doc.querySelector('.driver-popover.gs-tour'); if (w) w.classList.toggle('driver-popover-waiting', on);
  }
  function go(i, dir) {
    var my = ++st.token;
    st.active = true;
    waiting(true);
    (function loop() {
      if (my !== st.token) return;
      if (i < 0 || i >= st.list.length) { waiting(false); if (i < 0) return go(firstShown(), 1); return finish(); }
      var s = st.list[i];
      var okIf = true;
      try { okIf = !s['if'] || !!s['if'](); } catch (e) { okIf = false; }
      if (!okIf) { i += dir; return loop(); }
      Promise.resolve().then(function () { if (s.before) return s.before(); }).catch(function () { /* nada */ }).then(function () {
        return find(s, my);
      }).then(function (el) {
        if (my !== st.token) return;
        if (el || s.end) {
          waiting(false);
          if (st.first == null) st.first = i;
          try { show(i, s, el); } catch (e) { try { console.error(e); } catch (x) { /* nada */ } stop(); }
          return;
        }
        i += dir; loop();
      });
    })();
  }
  function next() { if (!st.busy) go(st.i + 1, 1); }
  function prev() { if (!st.busy) go(st.i - 1, -1); }
  function stop() {
    st.active = false; st.token++; disarm(); unfollow(); st.busy = false;
    try { if (st.drv && st.drv.isActive()) st.drv.destroy(); } catch (e) { /* ya no esta */ }
  }
  function markDone(how) {
    var T = st.T; if (!T) return false;
    var first = !T.done;
    T.done = true;
    save(T, { done: true, how: how, pos: null }, true);
    return first;
  }
  /* ✕ / Esc = listo (CFO 02/12/2026); en el ultimo globo = Done. Repetido con el "?" (ya listo): solo cierra. */
  function close() {
    var s = st.list[st.i];
    if (s && s.end) return finish();
    if (st.T && st.T.done) { stop(); return; }
    never();
  }
  function finish() { markDone('finished'); stop(); }
  function never() {
    var first = markDone('closed');
    stop();
    if (!first) return;
    var b = pick('.gs-tour-btn[data-tour="' + st.T.def.id + '"]');
    if (!b) return;
    st.active = true;
    drv().highlight({ element: b, popover: { title: esc(tr('Tour')), description: esc(tr('You can replay this tour any time from here.')), side: 'bottom', align: 'end',
      showButtons: ['next'], nextBtnText: tr('Got it'), onNextClick: function () { stop(); }, onCloseClick: function () { stop(); } } });
  }
  function keys(e) { if (st.active && e.key === 'Escape') { e.preventDefault(); close(); } }

  /* ---------- Driver.js: se carga la primera vez (junto a este archivo) ---------- */
  function loadDriver() {
    if (root.driver && root.driver.js && root.driver.js.driver) return Promise.resolve(true);
    if (st.loading) return st.loading;
    st.loading = new Promise(function (res) {
      if (!BASE) return res(false);
      if (!doc.querySelector('link[data-gs-tour]')) {
        var l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = BASE + 'driver.css'; l.setAttribute('data-gs-tour', ''); doc.head.appendChild(l);
      }
      var s = doc.createElement('script'); s.src = BASE + 'driver.js.iife.js';
      s.onload = function () { res(!!(root.driver && root.driver.js)); };
      s.onerror = function () { st.loading = null; res(false); };
      doc.head.appendChild(s);
    });
    return st.loading;
  }

  /* ---------- empezar ---------- */
  function start(T, fromKey) {
    if (st.active) return Promise.resolve(false);
    return loadDriver().then(function (ok) {
      if (!ok || st.active) return false;
      stop();
      st.T = T; st.first = null; st.drv = null;
      try { st.list = (T.def.steps() || []).filter(Boolean); } catch (e) { st.list = []; }
      if (!st.list.length) return false;
      var i = 0;
      if (fromKey) { for (var k = 0; k < st.list.length; k++) if (st.list[k].key === fromKey && !st.list[k].end) { i = k; break; } }
      go(i, 1);
      return true;
    });
  }
  function replay(id) {
    var T = tours[id || Object.keys(tours)[0]];
    if (!T) return;
    stop();
    start(T, null);
  }

  /* ---------- solo una vez + el "?" ---------- */
  function buttons() {
    Object.keys(tours).forEach(function (id) {
      var T = tours[id]; if (!T.def.replayIn) return;
      var l; try { l = doc.querySelectorAll(T.def.replayIn); } catch (e) { return; }
      for (var i = 0; i < l.length; i++) {
        if (l[i].querySelector(':scope > .gs-tour-btn[data-tour="' + id + '"]')) continue;
        var b = doc.createElement('button');
        b.type = 'button'; b.className = 'gs-tour-btn'; b.setAttribute('data-tour', id);
        b.title = tr('Replay the tour'); b.setAttribute('aria-label', tr('Replay the tour')); b.textContent = '?';
        l[i].appendChild(b);
      }
    });
  }
  function autoStart() {
    if (st.active) return;
    Object.keys(tours).forEach(function (id) {
      var T = tours[id];
      if (!T.known || T.done || T.autoStarted || st.active || !T.def.trigger) return;
      if (!pick(T.def.trigger)) return;
      T.autoStarted = true;
      /* un momento: que termine de pintarse lo que se acaba de abrir */
      setTimeout(function () { if (!st.active && !T.done) start(T, T.pos && T.pos.key); }, 700);
    });
  }
  var queued = 0;
  function check() {
    queued = 0;
    buttons();
    autoStart();
  }
  function soon() { if (!queued) queued = setTimeout(check, 250); }
  /* lo que se abre con una clase o una animacion (la tarjeta de la orden en Tech) no siempre agrega nodos: mientras un
     recorrido espera su `trigger`, tambien se revisa cada 1.5 s (y se deja de revisar al empezar o si ya esta listo) */
  var poll = 0;
  function waitingTour() { return Object.keys(tours).some(function (id) { var T = tours[id]; return T.known && !T.done && !T.autoStarted && T.def.trigger; }); }
  function pollWhileWaiting() {
    if (poll) return;
    poll = setInterval(function () { if (!waitingTour()) { clearInterval(poll); poll = 0; return; } check(); }, 1500);
  }
  var watching = false;
  function watch() {
    if (watching || !root.MutationObserver) return;
    watching = true;
    new root.MutationObserver(soon).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
    doc.addEventListener('keydown', keys, true);
    doc.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('.gs-tour-btn');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      replay(b.getAttribute('data-tour'));
    }, true);
  }
  function setup(def) {
    if (!def || !def.id || tours[def.id] || typeof def.api !== 'function' || typeof def.steps !== 'function') return;
    var T = tours[def.id] = { def: def, known: false, done: false, pos: null, autoStarted: false };
    styles(); es(ES); watch();
    var loc = readLocal(T);
    if (loc && loc.done) T.done = true;
    Promise.resolve().then(function () { return def.api({ action: 'get', tour: def.id }); }).then(function (j) {
      var s = j && j.state;
      if (!s) return;
      T.known = true;
      if (s.done) { if (!T.done || !(loc && loc.done)) writeLocal(T, Object.assign({}, loc || {}, { done: true, at: s.at || new Date().toISOString() })); T.done = true; }
      else if (T.done) save(T, { done: true, how: 'closed' }, true);
      /* donde iba: el mas nuevo de los dos (servidor o este navegador) */
      var l = loc && loc.pos && loc.at ? loc : null;
      T.pos = l && (!s.at || Date.parse(l.at) > Date.parse(s.at)) ? l.pos : (s.pos || (l && l.pos) || null);
      soon();
      if (!T.done) pollWhileWaiting();
    }).catch(function (e) { try { console.warn('tour state not read:', e && e.message); } catch (x) { /* nada */ } });
    soon();
  }

  /* ---------- el look (el de Marketing: blanco, raya dorada arriba, Next dorado) ---------- */
  function styles() {
    if (doc.getElementById('gs-tour-style')) return;
    var c = '' +
      '.driver-popover.gs-tour{font-family:inherit;background:#fff;color:#111;border-radius:10px;border-top:3px solid #C9A84C;box-shadow:0 10px 30px rgba(0,0,0,.28);padding:16px 18px 14px;min-width:240px;max-width:320px}' +
      '.driver-popover.gs-tour .driver-popover-title{font-family:inherit;font-size:15px;font-weight:600;line-height:1.3;padding-right:22px}' +
      '.driver-popover.gs-tour .driver-popover-description{font-size:13.5px;line-height:1.45;color:#333;margin-top:6px}' +
      '.driver-popover.gs-tour .driver-popover-description b{font-weight:600;color:#111}' +
      '.driver-popover.gs-tour .driver-popover-close-btn{color:#999;width:30px;height:30px;font-size:20px}.driver-popover.gs-tour .driver-popover-close-btn:hover{color:#111}' +
      '.driver-popover.gs-tour .driver-popover-footer{margin-top:12px;gap:8px;align-items:center}' +
      '.driver-popover.gs-tour .driver-popover-progress-text{font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#8C6F2A}' +
      '.driver-popover.gs-tour .driver-popover-footer button{font-family:inherit;text-shadow:none;font-size:12.5px;border-radius:6px;padding:6px 12px;border:1px solid #E0DDD6;background:#fff;color:#111;white-space:nowrap}' +
      '.driver-popover.gs-tour .driver-popover-footer .driver-popover-next-btn{background:#C9A84C;border-color:#C9A84C;font-weight:600}' +
      '.driver-popover.gs-tour .driver-popover-footer button:hover{border-color:#8C6F2A}' +
      '.driver-popover.gs-tour .gs-tour-never{display:block;margin-top:10px;padding:0;border:none;background:none;font-family:inherit;font-size:12px;color:#6B6B6B;text-decoration:underline;cursor:pointer}' +
      '.driver-popover.gs-tour .gs-tour-never:hover{color:#111}' +
      '.driver-popover.gs-tour .driver-popover-arrow-side-top.driver-popover-arrow{border-top-color:#fff}' +
      '.driver-popover.gs-tour .driver-popover-arrow-side-bottom.driver-popover-arrow{border-bottom-color:#C9A84C}' +
      '.driver-popover.gs-tour .driver-popover-arrow-side-left.driver-popover-arrow{border-left-color:#fff}' +
      '.driver-popover.gs-tour .driver-popover-arrow-side-right.driver-popover-arrow{border-right-color:#fff}' +
      '.gs-tour-btn{flex:0 0 auto;width:22px;height:22px;margin-left:6px;padding:0;border-radius:50%;border:1px solid #E3D4A6;background:#fff;color:#8C6F2A;' +
        'font-family:inherit;font-size:12px;font-weight:600;line-height:20px;text-align:center;cursor:pointer}' +
      '.gs-tour-btn:hover{border-color:#C9A84C;color:#111}' +
      '@media (max-width:768px){.driver-popover.gs-tour{max-width:calc(100vw - 24px)}}';
    var s = doc.createElement('style'); s.id = 'gs-tour-style'; s.textContent = c; doc.head.appendChild(s);
  }

  root.GSTour = {
    __shared: true, setup: setup, replay: replay, stop: stop, es: es,
    active: function () { return st.active; }, _st: st, _tours: tours, _check: check, _pick: pick, _groups: groups
  };
})(typeof window !== 'undefined' ? window : this);
