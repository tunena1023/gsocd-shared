/* ============================================================
   gsocd-shared / order-chat -- el chat de cada orden en pantalla (CFO 02/12/2026, "idea 2"; mock aprobado
   notes-mock/proto-chat.js, mismas clases ch-* y mismo look). Admin (columna junto a History, Developer › Order
   chats) y Tech (dentro de la orden, en lugar de "Office notes"). El cliente NUNCA lo ve.

   API (window.GSOrderChat):
     mount(el, { orderId, api, me, where: 'order'|'dev'|'tech', onClose, onChange, pollMs? }) -> { refresh, destroy }
        api(action, body) -> Promise del JSON (lanza Error con .status): el portal lo manda a /api/order-chat
        me = { name, role }          onChange({ total, unread }) despues de cargar, mandar y ver
        Se puede MOVER en la pagina (Tech repinta su lista cada 30 s y cambia el panel de lugar): lo escrito, el
        scroll y lo abierto se quedan. Pide lo nuevo cada ~15 s solo si esta montado y a la vista, la pagina se ve y no esta
        la capa negra de live-refresh (GSLiveRefresh.isIdle); al volver, enseguida.
     unmount(el)                      = destroy
     pillHtml(orderId, { total, unread, on, onclick })     el boton "Chat" del encabezado de History (Admin)
     barHtml(orderId, { total, unread, open, onclick, look })  la barra "Order chat" (Tech y Admin en telefono;
                                      look 'admin' = "N new" en verde como Admin)
     unreadBadge(n)                   el numerito verde (Developer › Order chats)
     ICON                             el globito
   total null/undefined = sin numero (una carga que fallo nunca enseña "0").
   Fotos: Photo abre camara o galeria (accept image/*) y se achica antes de subir (GSCameraCapture.fileToJpeg si esta);
   Document: cualquier archivo. Se suben en pedazos directo a SharePoint (GSDocViewer.upload: hay que cargar doc-viewer).
   Textos en ingles; Tech/Admin los traducen con i18n (frases en i18n/i18n.js).
============================================================ */
(function () {
  'use strict';
  if (window.GSOrderChat) return;

  var POLL_MS = 15000, DAY = 86400000, MAX_BYTES = 25 * 1024 * 1024;
  var BLOCKED = /\.(exe|bat|cmd|com|msi|scr|ps1|vbs|js|jar|sh|apk|app|dll|html?|svg)$/i;
  var ICON = '<svg class="ch-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/></svg>';
  var CLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>';
  var DOC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tz(d, o) { return d.toLocaleString('en-US', Object.assign({ timeZone: 'America/Chicago' }, o)); }
  function time(iso) { var d = new Date(iso); return isNaN(d) ? '' : tz(d, { hour: 'numeric', minute: '2-digit' }); }
  function dayKey(iso) { var d = new Date(iso); return isNaN(d) ? '' : tz(d, { year: 'numeric', month: '2-digit', day: '2-digit' }); }
  function dayLabel(iso) {
    var k = dayKey(iso), now = Date.now();
    if (k === dayKey(new Date(now).toISOString())) return 'Today';
    if (k === dayKey(new Date(now - DAY).toISOString())) return 'Yesterday';
    var d = new Date(iso);
    return isNaN(d) ? '' : tz(d, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function when(iso) { return dayLabel(iso) + ', ' + time(iso); }
  function fmtSize(n) { n = Number(n) || 0; if (!n) return ''; return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  function roleTag(r) { return '<span class="pn-role pn-role-' + esc(String(r || '').toLowerCase()) + '">' + esc(r) + '</span>'; }
  function key() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function attrJs(s) { return esc(s); }

  /* ---------------- boton, barra y numerito (HTML para los portales) ---------------- */
  function countsHtml(o, newCls, nCls) {
    var u = Number(o.unread) || 0, n = o.total == null ? null : Number(o.total);
    return u ? '<span class="' + newCls + '">' + u + ' new</span>' : (n ? '<span class="' + nCls + '">' + n + '</span>' : '');
  }
  function pillHtml(orderId, o) {
    o = o || {};
    var n = o.total == null ? 0 : Number(o.total);
    return '<button type="button" class="pn-tg' + (n ? ' has' : '') + (o.on ? ' on' : '') + '" data-oid="' + esc(orderId) + '"' + (o.onclick ? ' onclick="' + attrJs(o.onclick) + '"' : '') + '>' +
      ICON + '<span>Chat</span>' + countsHtml(o, 'pn-tg-u', 'pn-tg-n') + '</button>';
  }
  function barHtml(orderId, o) {
    o = o || {};
    var admin = o.look === 'admin', u = Number(o.unread) || 0, n = o.total == null ? null : Number(o.total);
    var nums = admin ? countsHtml(o, 'pn-tg-u', 'cht-n') : ((n ? '<span class="cht-n">' + n + '</span>' : '') + (u ? '<span class="cht-new">' + u + ' new</span>' : ''));
    return '<button type="button" class="cht-bar' + (o.open ? ' is-open' : '') + '" data-oid="' + esc(orderId) + '"' + (o.onclick ? ' onclick="' + attrJs(o.onclick) + '"' : '') + '>' +
      ICON + '<span class="cht-t">Order chat</span>' + nums + '<span class="cht-chev">&#9662;</span></button>';
  }
  function unreadBadge(n) { n = Number(n) || 0; return n ? '<b class="pnd-u">' + n + '</b>' : ''; }

  /* ---------------- el chat ---------------- */
  var CACHE = {};            /* orderId -> lo ultimo que llego (lo que se ve al volver a abrir) */
  var FILT = {};             /* orderId -> filtro escogido */

  function visible(el) { return !!(el && el.isConnected && (el.offsetParent !== null || el.getClientRects().length)); }
  /* Admin: con la capa negra de 10 min sin moverse (live-refresh) NADA pregunta (CFO 12/11/2026). */
  function idle() { try { return !!(window.GSLiveRefresh && typeof GSLiveRefresh.isIdle === 'function' && GSLiveRefresh.isIdle()); } catch (e) { return false; } }
  /* Se pregunta solo con el chat a la vista, la pagina a la vista y sin la capa negra. */
  function canPoll(inst) { return !inst.dead && !document.hidden && !idle() && visible(inst.root); }

  /* Borrador por orden (y por pantalla): en memoria y en sessionStorage (sobrevive a una recarga de la pestaña). */
  var DRAFTS = {};
  function draftKey(inst) { return 'gs_chat_draft|' + (inst.where || 'order') + '|' + inst.oid; }
  function getDraft(inst) {
    var k = draftKey(inst);
    if (DRAFTS[k]) return DRAFTS[k];
    try { var v = JSON.parse(sessionStorage.getItem(k) || 'null'); if (v && typeof v.text === 'string') return (DRAFTS[k] = v); } catch (e) { /* sin copia */ }
    return { text: '', focus: false };
  }
  function setDraft(inst, text, focus) {
    var k = draftKey(inst);
    text = String(text || '');
    if (!text) { delete DRAFTS[k]; try { sessionStorage.removeItem(k); } catch (e) { /* sigue */ } return; }
    DRAFTS[k] = { text: text, focus: !!focus };
    try { sessionStorage.setItem(k, JSON.stringify(DRAFTS[k])); } catch (e) { /* solo memoria */ }
  }
  function mount(el, opts) {
    opts = opts || {};
    if (!el) throw new Error('GSOrderChat.mount: no element');
    /* El chat que ya estaba en este lugar se apaga primero (__gsoc es su inst; antes se llamaba .destroy() que el inst no tiene). */
    if (el.__gsoc) destroy(el.__gsoc);
    var oid = String(opts.orderId || '');
    var inst = {
      el: el, oid: oid, api: opts.api, me: opts.me || {}, where: opts.where || 'order', onClose: opts.onClose, onChange: opts.onChange,
      data: CACHE[oid] || null, openSeen: {}, confirm: {}, sendErr: {}, pending: [], loading: false, failed: false, gone: 0, dead: false, timer: null, io: null, lastSeenSent: {}
    };
    el.__gsoc = inst;
    el.innerHTML = shellHtml(inst);
    var root = el.querySelector('.ch');
    inst.root = root;
    root.addEventListener('click', function (e) { onClick(inst, e); });
    var ta = root.querySelector('textarea');
    if (ta) {
      /* Lo que se esta escribiendo no se pierde si la pantalla se vuelve a pintar o se recarga (CFO 23/12/2026: a
         Fernanda se le borro lo que escribia en el chat de una orden "porque se actualizo"). */
      var d = getDraft(inst);
      if (d.text) {
        ta.value = d.text; grow(ta);
        if (d.focus) { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* sin cursor */ } }
      }
      ta.addEventListener('input', function () { grow(ta); setDraft(inst, ta.value, true); });
      ta.addEventListener('focus', function () { if (ta.value) setDraft(inst, ta.value, true); });
      ta.addEventListener('blur', function () { if (ta.isConnected) setDraft(inst, ta.value, false); });
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendText(inst); } });
    }
    root.querySelectorAll('input[type=file]').forEach(function (inp) {
      inp.addEventListener('change', function () { var f = inp.files && inp.files[0]; inp.value = ''; if (f) sendFile(inst, f, inp.getAttribute('data-kind')); });
    });
    var body = root.querySelector('.ch-body');
    /* Donde se quedo el scroll: al mover el panel de lugar el navegador lo regresa arriba. */
    body.addEventListener('scroll', function () { if (body.clientHeight) { inst.savedTop = body.scrollTop; inst.stick = nearBottom(body); } }, { passive: true });
    paint(inst, true);
    load(inst);
    inst.timer = setInterval(function () { tick(inst); }, Number(opts.pollMs) > 0 ? Number(opts.pollMs) : POLL_MS);
    /* Al volver (pagina, capa negra, panel que se abre): lo nuevo enseguida. */
    inst.onVis = function () { if (canPoll(inst)) { load(inst); seen(inst); } };
    document.addEventListener('visibilitychange', inst.onVis);
    if (window.GSLiveRefresh && typeof GSLiveRefresh.onWake === 'function') { try { inst.offWake = GSLiveRefresh.onWake(inst.onVis); } catch (e) { inst.offWake = null; } }
    if (window.IntersectionObserver) {
      inst.io = new IntersectionObserver(function (es) { es.forEach(function (x) { if (x.isIntersecting) { restoreScroll(inst); if (canPoll(inst)) { load(inst); seen(inst); } } }); });
      inst.io.observe(root);
    }
    var handle = {
      refresh: function () { restoreScroll(inst); load(inst); seen(inst); },
      destroy: function () { destroy(inst); },
      el: el
    };
    inst.handle = handle;
    return handle;
  }
  function destroy(inst) {
    if (inst.dead) return;
    inst.dead = true;
    clearInterval(inst.timer);
    document.removeEventListener('visibilitychange', inst.onVis);
    if (typeof inst.offWake === 'function') { try { inst.offWake(); } catch (e) { /* nada */ } }
    if (inst.io) inst.io.disconnect();
    if (inst.el && inst.el.__gsoc === inst) delete inst.el.__gsoc;
  }
  function unmount(el) { if (el && el.__gsoc) destroy(el.__gsoc); }
  function tick(inst) {
    if (inst.dead) return;
    if (!inst.el.isConnected) { if (++inst.gone > 8) destroy(inst); return; }
    inst.gone = 0;
    if (!canPoll(inst)) return;
    restoreScroll(inst);
    load(inst);
  }
  function restoreScroll(inst) {
    var b = inst.root && inst.root.querySelector('.ch-body');
    if (!b || !b.clientHeight) return;
    if (inst.stick !== false) scrollDown(inst, true);
    else if (inst.savedTop != null && Math.abs(b.scrollTop - inst.savedTop) > 2) b.scrollTop = inst.savedTop;
  }

  function shellHtml(inst) {
    var where = inst.where;
    return '<div class="ch" data-oid="' + esc(inst.oid) + '" data-where="' + esc(where) + '">' +
      '<div class="ch-h"><p class="ch-title">' + ICON + 'Order chat <span class="ch-n" hidden></span></p>' +
      (where === 'order' ? '<button type="button" class="ch-x" title="Close" aria-label="Close" data-act="close">&times;</button>' : '') + '</div>' +
      '<p class="ch-sub">Our team only. The client never sees this chat.</p>' +
      '<div class="ch-tools"><div class="sb-filt ch-filt"></div><span class="ch-shown"></span></div>' +
      '<div class="ch-body"></div>' +
      '<div class="ch-comp"><div class="ch-clipwrap"><button type="button" class="ch-clip" title="Photo or document" aria-label="Attach" data-act="clip">' + CLIP + '</button>' +
        '<div class="ch-menu"><button type="button" data-act="pick" data-kind="photo">Photo</button><button type="button" data-act="pick" data-kind="doc">Document</button></div>' +
        '<input type="file" accept="image/*" data-kind="photo" hidden><input type="file" data-kind="doc" hidden></div>' +
        '<textarea rows="1" maxlength="2000" placeholder="Message…" aria-label="Message"></textarea>' +
        '<button type="button" class="ch-sendbtn" data-act="send">Send</button></div>' +
      '<p class="ch-foot">Messages stay forever: they can\'t be edited or deleted.</p></div>';
  }

  function all(inst) { return ((inst.data && inst.data.messages) || []).concat(inst.pending); }
  function shown(inst) {
    var f = FILT[inst.oid] || 0, list = all(inst), now = Date.now();
    return f ? list.filter(function (m) { return m.pending || now - new Date(m.at) <= f * DAY; }) : list;
  }
  function canSend(inst) { return !!(inst.data && inst.data.canSendClient); }

  function bubble(inst, m) {
    var mine = m.mine || m.pending, client = m.role === 'Client', k = m.id;
    var h = '<div class="ch-row ' + (mine ? 'mine' : client ? 'client' : 'theirs') + (m.pending ? ' pending' : '') + '" data-m="' + esc(k) + '"><div class="ch-b">';
    if (!mine) h += '<div class="ch-who"><b>' + esc(m.by) + '</b>' + roleTag(m.role) + '</div>';
    if (m.from) h += '<div class="ch-from">' + esc(m.from) + '</div>';
    var f = m.file;
    if (f && f.kind === 'photo') {
      var src = f.localUrl || f.thumb || f.url;
      if (src) h += '<img class="ch-img" alt="' + esc(f.name || 'Photo') + '" src="' + esc(src) + '" data-act="zoom" data-full="' + esc(f.localUrl || f.url || src) + '">';
      else h += '<div class="ch-doc">' + DOC + '<div><b>' + esc(f.name || 'Photo') + '</b><span>' + esc(fmtSize(f.size)) + '</span></div></div>';
    } else if (f) {
      h += '<button type="button" class="ch-doc" data-act="doc" data-mid="' + esc(k) + '"' + (m.pending ? ' disabled' : '') + '>' + DOC + '<div><b>' + esc(f.name) + '</b><span>' + esc(fmtSize(f.size)) + '</span></div></button>';
    }
    if (m.text) h += '<div class="ch-text">' + esc(m.text).replace(/\n/g, '<br>') + '</div>';
    if (m.toClient) h += '<div class="ch-tc">&#10003; In the client\'s history · sent by ' + esc(m.toClient.by) + ', ' + esc(when(m.toClient.at)) + '</div>';
    var can = !m.pending && !m.synthetic && !client && !m.toClient && canSend(inst);
    var conf = inst.confirm[k];
    var meta = '';
    if (m.pending) {
      meta = m.state === 'failed' ? '<button type="button" class="ch-retry" data-act="retry" data-mid="' + esc(k) + '">Not sent · Retry</button>'
        : '<span>' + (m.progress != null && m.progress < 1 ? 'Uploading… ' + Math.round(m.progress * 100) + '%' : 'Sending…') + '</span>';
    } else {
      meta = (can && !conf ? '<button type="button" class="ch-tclink" title="The client will see it in their order history" data-act="toclient" data-mid="' + esc(k) + '">Send to client</button>' : '') +
        '<span>' + esc(time(m.at)) + '</span>' +
        '<button type="button" class="ch-ticks ' + esc(m.ticks || 'one') + '" title="Who has seen it" data-act="ticks" data-mid="' + esc(k) + '">' + ((m.ticks || 'one') === 'one' ? '&#10003;' : '&#10003;&#10003;') + '</button>';
    }
    h += '<div class="ch-meta">' + meta + '</div>';
    if (m.pending && m.state === 'failed' && m.error) h += '<div class="ch-err">' + esc(m.error) + '</div>';
    if (can && conf) {
      h += '<div class="ch-conf">' + (conf === 'busy' ? '<span>Sending…</span>' : 'The client will see this in their order history. <button type="button" class="ch-yes" data-act="toclient-yes" data-mid="' + esc(k) + '">Send</button>' +
        '<button type="button" data-act="toclient-no" data-mid="' + esc(k) + '">Cancel</button>') + '</div>';
    }
    if (inst.sendErr[k]) h += '<div class="ch-err">' + esc(inst.sendErr[k]) + '</div>';
    if (inst.openSeen[k] && !m.pending) h += seenHtml(m);
    return h + '</div></div>';
  }
  function seenHtml(m) {
    var s = m.seen || [], not = m.notYet || [];
    return '<div class="ch-seen"><div><b>Seen by</b> ' + (s.length ? s.map(function (x) { return esc(x.who) + ' <span>' + esc(when(x.at)) + '</span>'; }).join(' · ') : 'nobody yet') + '</div>' +
      (not.length ? '<div><b>Not yet</b> ' + not.map(esc).join(' · ') + '</div>' : '') + '</div>';
  }
  function bodyHtml(inst) {
    if (!inst.data && !inst.pending.length) {
      return inst.failed ? '<p class="ch-empty">Could not load the chat. <button type="button" data-act="reload">Retry</button></p>' : '<p class="ch-empty ch-loading">Loading…</p>';
    }
    var s = shown(inst), a = all(inst), f = FILT[inst.oid] || 0, h = '', last = '';
    if (!s.length) return a.length ? '<p class="ch-empty">No messages in the last ' + f + ' days. <button type="button" data-act="filter" data-d="0">Show all ' + a.length + '</button></p>' : '<p class="ch-empty">No messages yet.</p>';
    s.forEach(function (m) {
      var k = dayKey(m.at);
      if (k !== last) { h += '<div class="ch-day"><span>' + esc(dayLabel(m.at)) + '</span></div>'; last = k; }
      h += bubble(inst, m);
    });
    return h;
  }
  function filtHtml(inst) {
    var cur = FILT[inst.oid] || 0;
    return [[7, '7 days'], [14, '14 days'], [21, '21 days'], [0, 'All']].map(function (x) {
      return '<button type="button"' + (cur === x[0] ? ' class="on"' : '') + ' data-act="filter" data-d="' + x[0] + '">' + x[1] + '</button>';
    }).join('');
  }
  function nearBottom(b) { return b.scrollHeight - b.scrollTop - b.clientHeight < 60; }
  function scrollDown(inst, force) {
    var b = inst.root && inst.root.querySelector('.ch-body');
    if (!b) return;
    var go = function () { b.scrollTop = b.scrollHeight; };
    if (force || inst.stick !== false) { go(); requestAnimationFrame(go); setTimeout(go, 150); }
  }
  /* Solo se repinta lo de adentro: lo que se esta escribiendo y el foco nunca se pierden. */
  function paint(inst, toBottom) {
    if (inst.dead || !inst.root) return;
    var root = inst.root, b = root.querySelector('.ch-body');
    var wasBottom = toBottom || nearBottom(b), top = b.scrollTop;
    var a = all(inst), s = shown(inst);
    var n = root.querySelector('.ch-n');
    var total = inst.data ? inst.data.messages.length : null;
    if (total) { n.textContent = String(total); n.hidden = false; } else n.hidden = true;
    root.querySelector('.ch-filt').innerHTML = filtHtml(inst);
    root.querySelector('.ch-shown').textContent = inst.data ? s.length + ' of ' + a.length : '';
    b.innerHTML = bodyHtml(inst);
    if (wasBottom) { inst.stick = true; scrollDown(inst, true); } else b.scrollTop = top;
  }
  function counts(inst) {
    if (!inst.data) return { total: null, unread: null };
    var ms = inst.data.messages;
    return { total: ms.length, unread: ms.filter(function (m) { return m.unread; }).length };
  }
  function changed(inst) { if (typeof inst.onChange === 'function') { try { inst.onChange(counts(inst)); } catch (e) { /* lo del portal no tumba el chat */ } } }

  function sameData(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } }
  function apply(inst, data) {
    if (inst.dead || !data || !Array.isArray(data.messages)) return;
    /* Lo que ya marque como visto aqui no vuelve a salir como nuevo mientras el servidor se pone al dia. */
    data.messages.forEach(function (m) { if (inst.lastSeenSent[m.id]) m.unread = false; });
    var same = inst.data && sameData(inst.data, data);
    inst.data = data;
    CACHE[inst.oid] = data;
    inst.failed = false;
    if (!same) paint(inst);
    changed(inst);
    seen(inst);
  }
  function load(inst) {
    if (inst.dead || inst.loading || typeof inst.api !== 'function') return;
    inst.loading = true;
    Promise.resolve().then(function () { return inst.api('list', { orderId: inst.oid }); }).then(function (data) {
      inst.loading = false;
      apply(inst, data);
    }, function () {
      inst.loading = false;
      /* Se queda lo ultimo que se vio; sin nada, el aviso con Retry (nunca "0"). */
      if (!inst.data) { inst.failed = true; paint(inst); changed(inst); }
    });
  }
  /* Lo que se ve, con la pantalla a la vista, queda como visto. */
  function seen(inst) {
    if (!inst.data || !canPoll(inst)) return;
    var ids = shown(inst).filter(function (m) { return !m.pending && !m.mine && m.unread && !inst.lastSeenSent[m.id]; }).map(function (m) { return m.id; });
    if (!ids.length) return;
    ids.forEach(function (id) { inst.lastSeenSent[id] = 1; });
    inst.data.messages.forEach(function (m) { if (inst.lastSeenSent[m.id]) m.unread = false; });
    changed(inst);
    Promise.resolve().then(function () { return inst.api('seen', { orderId: inst.oid, ids: ids }); })
      .catch(function () { ids.forEach(function (id) { delete inst.lastSeenSent[id]; }); });
  }

  function grow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px'; }
  function findMsg(inst, id) { return all(inst).filter(function (m) { return m.id === id; })[0] || null; }

  function onClick(inst, e) {
    var t = e.target.closest('[data-act]');
    var wrap = inst.root.querySelector('.ch-clipwrap');
    if (!t || t.getAttribute('data-act') !== 'clip') wrap.classList.remove('open');
    if (!t) return;
    var act = t.getAttribute('data-act'), id = t.getAttribute('data-mid');
    if (act === 'close') { if (typeof inst.onClose === 'function') inst.onClose(inst.oid); return; }
    if (act === 'filter') { FILT[inst.oid] = Number(t.getAttribute('data-d')) || 0; paint(inst, true); seen(inst); return; }
    if (act === 'reload') { inst.failed = false; paint(inst); load(inst); return; }
    if (act === 'ticks') { inst.openSeen[id] = !inst.openSeen[id]; paint(inst); return; }
    if (act === 'toclient') { inst.confirm[id] = 'ask'; delete inst.sendErr[id]; paint(inst); return; }
    if (act === 'toclient-no') { delete inst.confirm[id]; paint(inst); return; }
    if (act === 'toclient-yes') { toClient(inst, id); return; }
    if (act === 'clip') { wrap.classList.toggle('open'); return; }
    if (act === 'pick') { var inp = inst.root.querySelector('input[type=file][data-kind="' + t.getAttribute('data-kind') + '"]'); if (inp) inp.click(); return; }
    if (act === 'send') { sendText(inst); return; }
    if (act === 'retry') { retry(inst, id); return; }
    if (act === 'zoom') { zoom(t.getAttribute('data-full') || t.src); return; }
    if (act === 'doc') { openDoc(inst, id); return; }
  }

  function toClient(inst, id) {
    if (inst.confirm[id] === 'busy') return;
    inst.confirm[id] = 'busy';
    paint(inst);
    Promise.resolve().then(function () { return inst.api('send-to-client', { orderId: inst.oid, messageId: id }); }).then(function (r) {
      delete inst.confirm[id];
      var m = findMsg(inst, id);
      if (m && r && r.toClient) m.toClient = r.toClient;
      paint(inst);
      load(inst);
    }, function (err) {
      delete inst.confirm[id];
      if (err && err.status === 409 && err.code === 'ALREADY_SENT') { load(inst); return; }
      inst.sendErr[id] = 'Not sent: ' + ((err && err.message) || 'try again.');
      paint(inst);
      if (err && err.status === 403) load(inst);
    });
  }

  /* ---- mandar ---- */
  function addPending(inst, p) { inst.pending.push(p); FILT[inst.oid] = 0; paint(inst, true); }
  function settle(inst, p, r) {
    inst.pending = inst.pending.filter(function (x) { return x !== p; });
    var m = r && r.message;
    if (m && inst.data) {
      if (!inst.data.messages.some(function (x) { return x.id === m.id; })) inst.data.messages.push(m);
      inst.data = Object.assign({}, inst.data);
    }
    paint(inst, true);
    changed(inst);
    load(inst);
  }
  function failPending(inst, p, err) {
    p.state = 'failed';
    p.error = err && err.status && err.status < 500 && err.message ? err.message : '';
    paint(inst);
  }
  function sendText(inst) {
    var ta = inst.root.querySelector('textarea');
    var text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    ta.value = ''; grow(ta); setDraft(inst, '', false);
    var p = { id: 'p_' + key(), pending: true, mine: true, by: inst.me.name, role: inst.me.role, at: new Date().toISOString(), text: text, clientKey: key(), state: 'sending' };
    addPending(inst, p);
    postText(inst, p);
  }
  function postText(inst, p) {
    p.state = 'sending'; p.error = '';
    Promise.resolve().then(function () { return inst.api('post', { orderId: inst.oid, text: p.text, clientKey: p.clientKey }); })
      .then(function (r) { settle(inst, p, r); }, function (err) { failPending(inst, p, err); });
  }
  function checkFile(file, kind) {
    if (!file || !file.size) return 'That file is empty.';
    if (file.size > MAX_BYTES) return 'The limit is 25 MB.';
    if (BLOCKED.test(file.name || '')) return 'That kind of file cannot be sent.';
    if (kind === 'photo' && !/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name || '')) return 'That is not a photo.';
    return '';
  }
  function dataUrlToFile(url, name) {
    var parts = String(url).split(','), bin = atob(parts[1] || ''), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    var type = (/data:([^;]+)/.exec(parts[0]) || [])[1] || 'image/jpeg';
    try { return new File([arr], name, { type: type }); } catch (e) { var b = new Blob([arr], { type: type }); b.name = name; return b; }
  }
  /* Foto: se achica antes de subir (1920 px, como la camara de la app); si no se puede, va como esta. */
  function shrink(file) {
    var C = window.GSCameraCapture;
    if (!C || typeof C.fileToJpeg !== 'function') return Promise.resolve(file);
    return C.fileToJpeg(file).then(function (url) {
      if (!/^data:image\/jpeg/.test(String(url))) return file;
      var out = dataUrlToFile(url, String(file.name || 'Photo').replace(/\.[^.]+$/, '') + '.jpg');
      return out.size && out.size < file.size ? out : file;
    }, function () { return file; });
  }
  function sendFile(inst, file, kind) {
    kind = kind === 'photo' ? 'photo' : 'doc';
    var ta = inst.root.querySelector('textarea');
    var text = ta.value.trim();
    var bad = checkFile(file, kind);
    var p = { id: 'p_' + key(), pending: true, mine: true, by: inst.me.name, role: inst.me.role, at: new Date().toISOString(), text: text, clientKey: key(), state: 'sending',
      file: { kind: kind, name: file.name || (kind === 'photo' ? 'Photo' : 'Document'), size: file.size }, progress: 0, raw: file };
    if (kind === 'photo') { try { p.file.localUrl = URL.createObjectURL(file); } catch (e) { /* sin vista previa */ } }
    ta.value = ''; grow(ta); setDraft(inst, '', false);
    addPending(inst, p);
    if (bad) { failPending(inst, p, { status: 400, message: bad }); p.noRetry = true; return; }
    uploadPending(inst, p);
  }
  function uploadPending(inst, p) {
    var DV = window.GSDocViewer;
    p.state = 'sending'; p.error = '';
    paint(inst);
    if (!DV || typeof DV.upload !== 'function') { failPending(inst, p, { status: 400, message: 'Files cannot be sent from this page.' }); return; }
    var kind = p.file.kind;
    (p.ready ? Promise.resolve(p.ready) : (kind === 'photo' ? shrink(p.raw) : Promise.resolve(p.raw))).then(function (file) {
      p.ready = file;
      /* Ya subido (fallo el mensaje): solo se vuelve a mandar el mensaje, mismo clientKey. */
      if (p.uploaded) return p.uploaded;
      return DV.upload(file, {
        check: function (f) { return checkFile(f, kind); },
        start: function (f) { return inst.api('start-upload', { orderId: inst.oid, kind: kind, fileName: f.name || p.file.name, size: f.size }); },
        finish: function (f, item) { p.uploaded = item; return item; },
        onProgress: function (x) { p.progress = x; paint(inst); }
      });
    }).then(function (item) {
      p.progress = 1;
      return inst.api('finish-upload', { orderId: inst.oid, itemId: item.id, kind: kind, clientKey: p.clientKey, text: p.text });
    }).then(function (r) {
      if (p.file.localUrl && r && r.message && r.message.file) r.message.file.localUrl = p.file.localUrl;
      settle(inst, p, r);
    }, function (err) {
      if (err && err.status === 400 && p.uploaded && /not in this order/i.test(err.message || '')) p.uploaded = null;
      failPending(inst, p, err);
    });
  }
  function retry(inst, id) {
    var p = inst.pending.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    if (p.noRetry) { inst.pending = inst.pending.filter(function (x) { return x !== p; }); paint(inst); return; }
    if (p.file) uploadPending(inst, p); else postText(inst, p);
  }

  /* ---- ver ---- */
  function zoom(src) {
    if (!src) return;
    var z = document.getElementById('ch-zoom');
    if (!z) { z = document.createElement('div'); z.id = 'ch-zoom'; z.onclick = function () { z.style.display = 'none'; }; document.body.appendChild(z); }
    z.innerHTML = '<img src="' + esc(src) + '" alt="">';
    z.style.display = 'flex';
  }
  function openDoc(inst, id) {
    var DV = window.GSDocViewer, m = findMsg(inst, id);
    if (!m || !m.file) return;
    if (DV && DV.open) DV.open({ name: m.file.name, loading: true });
    Promise.resolve().then(function () { return inst.api('file', { orderId: inst.oid, messageId: id }); }).then(function (r) {
      if (DV && DV.open) DV.open({ name: r.name || m.file.name, viewUrl: r.viewUrl, downloadUrl: r.downloadUrl });
      else if (r.downloadUrl) window.open(r.downloadUrl, '_blank', 'noopener');
    }, function (err) {
      if (DV && DV.open) DV.open({ name: m.file.name, error: (err && err.message) || 'Could not open the file. Try again.' });
    });
  }

  /* ---------------- estilos (los del mock aprobado) ---------------- */
  var css = '' +
    '.ch{background:var(--bg,#F8F7F4);border:1px solid var(--border,#E0DDD6);border-radius:4px;padding:16px 16px 12px;color:var(--black,#111);box-sizing:border-box;text-align:left;text-transform:none;letter-spacing:normal;font-size:14px;line-height:1.4}' +
    '.ch *{box-sizing:border-box}' +
    '.ch-ic{width:15px;height:15px;flex:0 0 auto}' +
    '.ch-h{display:flex;align-items:center;gap:8px}' +
    '.ch-title{flex:1;display:flex;align-items:center;gap:7px;margin:0;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase}' +
    '.ch-title .ch-ic{color:var(--gold-dk,#8C6F2A)}' +
    '.ch-n{display:inline-block;min-width:18px;padding:1px 6px;border-radius:9px;background:#F3ECD8;color:var(--gold-dk,#8C6F2A);font-size:10.5px;font-weight:700;letter-spacing:0;text-align:center}.ch-n[hidden]{display:none}' +
    '.ch-x{border:0;background:none;font-size:22px;line-height:1;color:var(--gray,#6B6B6B);cursor:pointer;padding:0 2px}' +
    '.ch-sub{margin:4px 0 10px;font-size:12px;color:var(--gray,#6B6B6B)}' +
    '.ch-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:0 0 8px}.ch-shown{margin-left:auto;font-size:11px;color:var(--gray,#6B6B6B);white-space:nowrap}' +
    '.ch-filt{display:inline-flex;gap:1px;background:var(--bg,#F8F7F4);border:1px solid var(--border,#E0DDD6);border-radius:16px;padding:2px}' +
    '.ch-filt button{border:0;background:none;border-radius:14px;padding:4px 8px;font:inherit;font-size:11px;font-weight:600;color:var(--gray,#6B6B6B);cursor:pointer;white-space:nowrap}' +
    '.ch-filt button.on{background:#fff;color:var(--black,#111);box-shadow:0 1px 2px rgba(0,0,0,.1)}' +
    '.ch-body{display:flex;flex-direction:column;gap:6px;max-height:540px;overflow:auto;background:#F3F1EC;border-radius:4px;padding:10px}' +
    '.ch-day{text-align:center;margin:6px 0 2px}.ch-day span{display:inline-block;font-size:10.5px;font-weight:600;letter-spacing:.04em;color:var(--gray,#6B6B6B);background:#fff;border:1px solid var(--border,#E0DDD6);border-radius:10px;padding:2px 9px}' +
    '.ch-row{display:flex}.ch-row.mine{justify-content:flex-end}' +
    '.ch-b{max-width:84%;min-width:0;background:#fff;border:1px solid var(--border,#E0DDD6);border-radius:10px 10px 10px 3px;padding:7px 10px 5px;box-shadow:0 1px 1px rgba(0,0,0,.04)}' +
    '.ch-row.mine .ch-b{background:#FBF5E6;border-color:#E6D8B0;border-radius:10px 10px 3px 10px}' +
    '.ch-row.client .ch-b{background:#F1F8F3;border-color:#CFE6D6}' +
    '.ch-row.pending .ch-b{opacity:.85}' +
    '.ch-who{display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:2px}.ch-who b{font-weight:600}' +
    '.pn-role{font-size:9.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:1px 6px;border-radius:99px;background:#F3ECD8;color:#8C6F2A}' +
    '.pn-role-supervisor{background:#E6EEF9;color:#1A56C4}.pn-role-technician{background:#EFE7F7;color:#6B3FA0}.pn-role-client{background:#DDEFE3;color:#23683A}' +
    '.ch-from{font-size:11px;color:#23683A;margin-bottom:3px}' +
    '.ch-text{font-size:13.5px;line-height:1.45;white-space:normal;word-wrap:break-word;overflow-wrap:anywhere}' +
    '.ch-img{display:block;width:220px;max-width:100%;border-radius:6px;margin:3px 0 4px;cursor:zoom-in;object-fit:cover;aspect-ratio:4/3;background:#eee}' +
    '.ch-doc{display:flex;align-items:center;gap:8px;background:rgba(0,0,0,.035);border:0;border-radius:6px;padding:8px 10px;margin:3px 0 4px;min-width:200px;max-width:100%;font:inherit;text-align:left;color:inherit;cursor:pointer}' +
    '.ch-doc:disabled{cursor:default}.ch-doc div{min-width:0}' +
    '.ch-doc svg{width:26px;height:26px;color:#B3412E;flex:0 0 auto}.ch-doc b{display:block;font-size:12.5px;font-weight:600;word-break:break-word}.ch-doc span{font-size:11px;color:var(--gray,#6B6B6B)}' +
    '.ch-tc{margin-top:4px;font-size:11px;color:#23683A}' +
    '.ch-meta{display:flex;justify-content:flex-end;align-items:center;gap:4px;font-size:10.5px;color:var(--gray,#6B6B6B);margin-top:2px}' +
    '.ch-ticks{border:0;background:none;padding:0 0 0 2px;font:inherit;font-size:11px;font-weight:700;letter-spacing:-3px;cursor:pointer;color:#9A968E}' +
    '.ch-ticks.all{color:var(--gold,#C9A84C)}' +
    '.ch-seen{margin-top:5px;padding:6px 8px;border-radius:6px;background:rgba(0,0,0,.04);font-size:11.5px;line-height:1.5}.ch-seen b{font-weight:600;margin-right:2px}.ch-seen span{color:var(--gray,#6B6B6B)}' +
    '.ch-tclink{margin-right:auto;padding-right:12px !important;font-size:11px !important;text-decoration:none !important;opacity:.85}.ch-tclink,.ch-empty button,.ch-retry{background:none;border:0;padding:0;font:inherit;font-size:11.5px;font-weight:600;color:var(--gold-dk,#8C6F2A);text-decoration:underline;text-underline-offset:2px;cursor:pointer}' +
    '.ch-retry{color:#A33A2E;font-size:11px}' +
    '.ch-err{margin-top:4px;font-size:11.5px;color:#A33A2E}' +
    '.ch-conf{margin-top:5px;font-size:11.5px;color:var(--black,#111);display:flex;flex-wrap:wrap;align-items:center;gap:6px}' +
    '.ch-conf button{border:1px solid var(--border,#E0DDD6);background:#fff;border-radius:3px;padding:3px 9px;font:inherit;font-size:11.5px;font-weight:600;cursor:pointer}.ch-conf .ch-yes{background:var(--gold,#C9A84C);border-color:var(--gold,#C9A84C);color:#fff}' +
    '.ch-empty{font-size:13px;color:var(--gray,#6B6B6B);margin:6px 0;text-align:center}' +
    '.ch-comp{display:flex;align-items:flex-end;gap:8px;margin-top:10px}' +
    '.ch-comp textarea{flex:1;min-width:0;border:1px solid var(--border,#E0DDD6);border-radius:18px;background:#fff;padding:9px 14px;font:inherit;font-size:13.5px;line-height:1.4;resize:none;min-height:38px;max-height:120px;color:var(--black,#111)}' +
    '.ch-comp textarea:focus{outline:none;border-color:var(--gold,#C9A84C)}' +
    '.ch-clipwrap{position:relative}' +
    '.ch-clip{width:38px;height:38px;border-radius:50%;border:1px solid var(--border,#E0DDD6);background:#fff;color:var(--gray,#6B6B6B);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}.ch-clip svg{width:18px;height:18px}' +
    '.ch-menu{display:none;position:absolute;bottom:44px;left:0;background:#fff;border:1px solid var(--border,#E0DDD6);border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.12);padding:4px;z-index:5;min-width:130px}' +
    '.ch-clipwrap.open .ch-menu{display:block}' +
    '.ch-menu button{display:block;width:100%;text-align:left;border:0;background:none;padding:8px 10px;font:inherit;font-size:13px;cursor:pointer;border-radius:5px;color:var(--black,#111)}.ch-menu button:hover{background:var(--bg,#F8F7F4)}' +
    '.ch-sendbtn{height:38px;border:0;border-radius:19px;background:var(--gold,#C9A84C);color:#fff;font:inherit;font-size:12.5px;font-weight:600;letter-spacing:.04em;padding:0 16px;cursor:pointer}' +
    '.ch-foot{margin:8px 0 0;font-size:11px;color:var(--gray,#6B6B6B)}' +
    '#ch-zoom{position:fixed;inset:0;background:rgba(0,0,0,.8);display:none;align-items:center;justify-content:center;z-index:99999;cursor:zoom-out}#ch-zoom img{max-width:92vw;max-height:88vh;border-radius:6px}' +
    /* Tech: el chat dentro de la orden, abajo de su barra (sin el encabezado: ya lo dice la barra) */
    '.ch[data-where="tech"] .ch-h{display:none}' +
    '.cht{margin:14px 0;max-width:760px}' +
    '.cht-bar{display:flex;align-items:center;gap:8px;width:100%;border:1px solid #E6D8B0;background:#FBF5E6;color:#8C6F2A;border-radius:6px;padding:11px 14px;font:inherit;font-size:14px;font-weight:600;cursor:pointer;text-align:left;box-sizing:border-box}' +
    '.cht-bar .ch-ic{width:16px;height:16px}.cht-t{flex:0 1 auto}' +
    '.cht-n{display:inline-block;min-width:18px;padding:1px 6px;border-radius:9px;background:#F3ECD8;color:#8C6F2A;font-size:11px;font-weight:700;text-align:center}' +
    '.cht-new{display:inline-block;padding:1px 8px;border-radius:9px;background:#C9A84C;color:#fff;font-size:11px;font-weight:700}' +
    '.cht-chev{margin-left:auto;font-size:12px;transition:transform .15s}' +
    '.cht-panel{display:none}.cht.open .cht-panel{display:block}' +
    '.cht.open .cht-bar,.cht-bar.is-open{border-radius:6px 6px 0 0}.cht.open .cht-chev,.cht-bar.is-open .cht-chev{transform:rotate(180deg)}' +
    '.cht .ch{border-top:0;border-radius:0 0 6px 6px}' +
    '.cht .ch-body{max-height:360px}' +
    /* Admin: el boton "Chat" del encabezado de History y el numerito de Developer › Order chats */
    '.pn-tg{display:inline-flex;align-items:center;gap:6px;margin-left:auto;border:1px solid var(--border,#E0DDD6);background:var(--white,#fff);color:var(--gray,#6B6B6B);border-radius:16px;padding:5px 11px;font:inherit;font-size:12px;font-weight:600;letter-spacing:0;text-transform:none;cursor:pointer;white-space:nowrap;line-height:1.2;align-self:center}' +
    '.pn-tg .ch-ic{width:14px;height:14px}.pn-tg:hover{border-color:var(--gold,#C9A84C)}.pn-tg.has{color:var(--gold-dk,#8C6F2A);border-color:#E6D8B0;background:#FBF5E6}' +
    '.pn-tg.on{background:var(--gold,#C9A84C);border-color:var(--gold,#C9A84C);color:var(--white,#fff)}' +
    '.pn-tg-n{display:inline-block;min-width:18px;padding:1px 6px;border-radius:9px;background:var(--gold,#C9A84C);color:var(--white,#fff);font-size:10.5px;font-weight:700;text-align:center;line-height:1.4}' +
    '.pn-tg-u{display:inline-block;padding:1px 7px;border-radius:9px;background:#2E7D4F;color:#fff;font-size:10.5px;font-weight:700;line-height:1.4}' +
    '.pn-tg.on .pn-tg-n{background:var(--white,#fff);color:var(--gold-dk,#8C6F2A)}' +
    '.pnd-u{flex:0 0 auto;min-width:20px;height:20px;border-radius:10px;background:#2E7D4F;color:#fff;font-size:11px;display:inline-flex;align-items:center;justify-content:center;padding:0 6px;font-weight:700}' +
    '@media (max-width:768px){.ch{padding:12px}.ch-b{max-width:90%}.ch-body{max-height:62vh}.ch-sendbtn{padding:0 13px}.cht{max-width:none}.cht .ch-body{max-height:52vh}.ch-comp textarea{font-size:16px}}';
  function styleTag() {
    if (document.getElementById('gs-order-chat-style')) return;
    var st = document.createElement('style'); st.id = 'gs-order-chat-style'; st.textContent = css; (document.head || document.documentElement).appendChild(st);
  }
  styleTag();

  window.GSOrderChat = { mount: mount, unmount: unmount, pillHtml: pillHtml, barHtml: barHtml, unreadBadge: unreadBadge, ICON: ICON, esc: esc, when: when, styleTag: styleTag };
})();
