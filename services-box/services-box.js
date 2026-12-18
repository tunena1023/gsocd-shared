/* ============================================================
   gsocd-shared / services-box
   La caja de servicios de una orden o contrato, UNA sola para los
   portales (27/09/2026, dueño: "lo correcto es conectar este de
   recurring al mismo que en Admin en lugar de hacer parches").

   Sale tal cual de Admin (Active > "Services Requested"): caja con
   borde, encabezado con el titulo, botones Update / Cancel y
   "▼ N services" que abre y cierra la lista; adentro, una tarjeta por
   servicio (.sv-card: nombre, nivel en pastilla, datos, y a la derecha
   estatus / boton). El CSS de las tarjetas (.sv-*) se movio de
   admin.html a aqui sin cambiarle nada.

   Cada portal decide QUE hace Update (Admin edita directo; Orders manda
   la solicitud a revision) y que va en cada tarjeta. Esta pieza solo
   arma la caja y las tarjetas, igual en todos lados.

   API:
     GSServicesBox.html({ boxId, bodyId, countId, label, count, noun,
                          countExtraHtml, buttonsHtml, bodyHtml, open })
     GSServicesBox.buttonsHtml({ updateId, cancelId, onUpdate, onCancel })
     GSServicesBox.cardHtml({ eyebrow, nameHtml, lvTxt, metaBits, inclToggleHtml,
                              rightHtml, inclHtml, done })
     GSServicesBox.listHtml(cardsHtmlArray, emptyText)
     GSServicesBox.toggle(bodyId)
     GSServicesBox.editor({...})  -- el Update de Admin (ver abajo)
============================================================ */
(function () {
  'use strict';
  /* Hay un clic a medias (pointerdown sin su click todavia)? Lo usa la nota del ✎ al cerrarse con el blur (20/10/2026). */
  var ptrDown = false;
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('pointerdown', function () { ptrDown = true; }, true);
    document.addEventListener('pointerup', function () { setTimeout(function () { ptrDown = false; }, 0); }, true);
  }
  if (window.GSServicesBox) return;

  var STYLE_ID = 'gs-services-box-style';
  var CSS =
    /* la caja (antes estilos en linea + .hist-head/.hist-toggle/.hist-detail de Admin); en una columna angosta (el chat
       abierto como tercera columna, CFO 03/12/2026) los botones bajan abajo del titulo en vez de encimarse */
    '.gs-svb{border:1px solid var(--border,#E0DDD6);border-radius:8px;overflow:hidden}' +
    '.gs-svb-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 8px;padding:10px 14px;background:var(--bg,var(--off,#F8F7F4));cursor:pointer;margin:0}' +
    '.gs-svb-title{flex:1 1 110px;min-width:0;line-height:1.6}' +
    '.gs-svb-title .gs-svb-label{margin:0}' +
    '.gs-svb-actions{display:flex;align-items:center;gap:10px}' +
    '.gs-svb-actions .gs-svb-btn{width:auto;padding:4px 12px;font-size:12px}' +
    '.gs-svb-count{font-size:10px;color:var(--gold,#C9A84C);white-space:nowrap;flex-shrink:0}' +
    '.gs-svb-body{display:none;margin:0;border-radius:0;border-left:none;padding:0 14px;background:var(--bg,var(--off,#F8F7F4))}' +
    '.gs-svb-body.open{display:block}' +
    /* editor */
    '.gs-svb .gs-sp-lvl-group,.gs-svb-ed .gs-sp-lvl-group{display:flex;border:1px solid var(--border,#E0D9CC);border-radius:20px;overflow:hidden;flex-shrink:0}' +
    '.gs-svb .gs-sp-lvl-btn,.gs-svb-ed .gs-sp-lvl-btn{width:34px;height:26px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;padding:0;font-size:11px;font-weight:700;cursor:pointer;background:var(--white,#fff);color:var(--gray,#6B6B6B);border-right:1px solid var(--border,#E0D9CC)}' +
    '.gs-svb .gs-sp-lvl-btn:last-child,.gs-svb-ed .gs-sp-lvl-btn:last-child{border-right:none}' +
    '.gs-svb .gs-sp-lvl-btn.active,.gs-svb-ed .gs-sp-lvl-btn.active{background:var(--gold,#C9A84C);color:var(--black,#111)}' +
    /* Mismos valores que admin.html (el diseno original de los pills). */
    '.gs-svb .gs-sp-lvl-btn:hover:not(.active),.gs-svb-ed .gs-sp-lvl-btn:hover:not(.active){background:#F7F6F3}' +
    '.gs-svb .gs-sp-lvl-btn:focus-visible,.gs-svb-ed .gs-sp-lvl-btn:focus-visible{outline:2px solid var(--gold,#C9A84C);outline-offset:-2px}' +
    '.svc-remove-btn{background:none;border:none;color:var(--red,#c0392b);font-size:12px;cursor:pointer;padding:3px 6px}' + /* = admin.html */
    '.gs-svb-ed-tag{font-size:10.5px;color:var(--red,#c0392b);font-weight:700;text-transform:uppercase;letter-spacing:.04em}' +
    '.gs-svb-ed-row{border-bottom:1px solid var(--border,#E0DDD6)}' +
    '.gs-svb-ed-name[data-act]{cursor:pointer}' +
    '.svc-remove-btn.gs-svb-ed-pen{color:var(--gold-dk,#8C6F2A)}' +
    '.svc-remove-btn.gs-svb-ed-undo{color:var(--gray,#6B6B6B)}' +
    '.gs-svb-ed-removed{background:#FBEAEA;margin:0 -10px;padding:0 10px}' +
    '.gs-svb-ed-why{padding:0 0 10px}' +
    '.gs-svb-ed-why textarea{display:block;resize:vertical;min-height:40px}' +
    '.gs-svb-note{width:100%;box-sizing:border-box;border:1.5px solid var(--border,#E0DDD6);border-radius:5px;padding:7px 10px;font-size:12.5px;font-family:inherit;color:var(--black,#111);background:var(--bg,var(--off,#F8F7F4));outline:none}' +
    '.gs-svb-note:focus{border-color:var(--gold,#C9A84C);background:var(--white,#fff)}' +
    '.gs-svb-note::placeholder{color:#A9A49A}' +
    '.gs-svb-note.warn{border-color:var(--red,#c0392b)}' +
    /* Notas por servicio (01/10/2026). */
    '.svc-remove-btn.gs-svb-sn-pen{color:var(--gold-dk,#8C6F2A);margin-right:6px}' +
    '.svc-remove-btn.gs-svb-sn-pen.on{background:var(--gold-lt,#F5EDD6);border-radius:50%}' +
    '.gs-svb-sn-list{margin:-4px 0 8px;padding:6px 10px;background:#FBF6E9;border-left:2px solid var(--gold,#C9A84C);border-radius:0 4px 4px 0}' +
    '.gs-svb-sn-item{font-size:11.5px;color:var(--black,#111);line-height:1.5;white-space:pre-wrap}' +
    '.gs-svb-sn-item b{color:var(--gold-dk,#8C6F2A);font-weight:600}' +
    '.gs-svb-ed-hit{all:unset;box-sizing:border-box;width:100%;padding:7px 10px;font-size:12.5px;border-radius:4px;cursor:pointer;display:flex;justify-content:space-between;gap:10px}' +
    '.gs-svb-ed-hit:hover,.gs-svb-ed-hit:focus-visible{background:var(--bg,var(--off,#F8F7F4))}' +
    '.gs-svb-ed-hit b{color:#27ae60;font-weight:700;font-size:11px;white-space:nowrap}' +
    '.gs-svb-ed-pt{display:inline-flex;border:1px solid var(--border,#E0DDD6);border-radius:4px;overflow:hidden;margin:0 0 8px}' +
    '.gs-svb-ed-pt button{all:unset;cursor:pointer;padding:6px 14px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--gray,#6B6B6B)}' +
    '.gs-svb-ed-pt button.on{background:var(--gold,#C9A84C);color:#111}' +
    '.gs-svb-ed-pt button:focus-visible{outline:2px solid var(--gold-dk,#8C6F2A);outline-offset:-2px}' +
    /* compact (CFO 20/10, Admin "Correct this visit" y contrato por piso v4): solo con la opcion; nada mas cambia. */
    '.gs-svb-ed-compact .gs-svb-ed-line{width:fit-content;min-width:min(100%,440px);max-width:100%;box-sizing:border-box}' +
    '.gs-svb-ed-compact .gs-svb-ed-line>span:first-child{line-height:1.25}' +
    '.gs-svb-ed-compact .gs-svb-ed-tag{font-size:9px;line-height:1.2}' +
    '.gs-svb-ed-compact .gs-sp-lvl-btn{width:21px;height:19px;font-size:9px}' +
    '.gs-svb-ed-compact .svc-remove-btn{font-size:10.5px;padding:2px}' +
    /* compact a lo angosto (CFO 20/10: sin zigzag): nombre y controles en UN solo renglon en todos los servicios; los
       controles (mas chicos, tambien la camarita del portal) no se bajan; el nombre largo baja a un 2o renglon en su lugar. */
    '.gs-svb-ed-compact .gs-svb-ed-line{flex-wrap:nowrap!important;gap:5px}' +
    '.gs-svb-ed-compact .gs-svb-ed-line>span:first-child{flex:1 1 auto;min-width:0;white-space:normal!important;overflow-wrap:break-word}' +
    '.gs-svb-ed-compact .gs-svb-ed-line>span:last-child{flex:0 0 auto;flex-wrap:nowrap!important}' +
    '.gs-svb-ed-compact .svc-row-cam{width:22px!important;height:20px!important;margin-right:3px!important}' +
    '.gs-svb-ed-compact .svc-row-cam svg{width:12px;height:12px}' +
    '.gs-svb-ed-compact .svc-remove-btn.gs-svb-sn-pen{margin-right:2px}' +
    '.gs-svb-ed-compact .gs-svb-ed-why{padding:0 0 6px}' +
    '.gs-svb-editing .gs-svb-head{cursor:default}' +
    '.gs-svb-editing .gs-svb-body{padding:12px 14px}' +
    '.sv-list { display: flex; flex-direction: column; gap: 10px; padding: 12px 0; }' +
    '.sv-sec { border: 1px solid var(--border,#E0DDD6); border-radius: 10px; background: var(--white,#FFFFFF); overflow: hidden; }' +
    '.sv-sec + .sv-sec { margin-top: 8px; }' +
    '.sv-sec.open { border-color: #D8CBA4; }' +
    '.sv-sec-head { all: unset; box-sizing: border-box; width: 100%; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 12px 14px; }' +
    '.sv-sec-headrow { display: flex; align-items: center; }' +
    '.last-change { font-size: 11px; line-height: 1.35; color: var(--gray,#6B6B6B); text-align: right; }' +
    '.last-change-at { display: block; color: var(--black,#111111); font-weight: 600; }' +
    '.sv-sec-headrow .sv-sec-head { flex: 1; min-width: 0; }' +
    '.sv-person-done { flex-shrink: 0; margin-right: 12px; }' +
    '.sv-person-reopen { flex-shrink: 0; margin-right: 8px; } .sv-person-reopen:last-child { margin-right: 12px; }' +
    /* Telefono: con Reopen y Done juntos el nombre se partia letra por letra; los botones bajan a su propio renglon. */
    '@media (max-width: 560px) { .sv-sec-headrow:has(.sv-person-reopen) { flex-wrap: wrap; } .sv-sec-headrow:has(.sv-person-reopen) .sv-sec-head { flex-basis: 100%; }' +
    ' .sv-sec-headrow:has(.sv-person-reopen) .sv-person-reopen { margin: 0 8px 12px 31px; } .sv-sec-headrow:has(.sv-person-reopen) .sv-person-done { margin: 0 12px 12px 0; } }' +
    '.sv-sec-head:focus-visible { outline: 2px solid var(--gold,#C9A84C); outline-offset: -2px; border-radius: 10px; }' +
    '.sv-sec-head:hover .sv-sec-name { color: var(--gold-dk,#8C6F2A); }' +
    '.sv-sec-bar { width: 3px; align-self: stretch; border-radius: 2px; background: var(--gold,#C9A84C); flex: none; }' +
    '.sv-sec-txt { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; }' +
    '.sv-sec-name { font-size: 12px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--black,#111111); transition: color .15s; }' +
    '.sv-sec-meta { font-size: 12px; color: var(--gray,#6B6B6B); }' +
    '.sv-sec-chev { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: var(--bg,var(--off,#F8F7F4)); color: var(--gold-dk,#8C6F2A); transition: transform .2s, background .15s; }' +
    '.sv-sec-chev svg { width: 12px; height: 12px; }' +
    '.sv-sec.open .sv-sec-chev { transform: rotate(180deg); background: #F3ECD8; }' +
    '.sv-sec-wrap { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .22s ease; }' +
    '.sv-sec.open .sv-sec-wrap { grid-template-rows: 1fr; }' +
    '.sv-sec-wrap > div { overflow: hidden; }' +
    '.sv-sec-body { border-top: 1px solid var(--border,#E0DDD6); background: var(--bg,var(--off,#F8F7F4)); padding: 2px 12px 12px; }' +
    '.sv-sec-body .sv-list { padding: 10px 0 12px; }' +
    '.sv-sec-foot { display: flex; justify-content: flex-end; }' +
    '.sv-sec-total { font-size: 12px; color: var(--gray,#6B6B6B); margin: 0 2px 8px; }' +
    '.sv-sec-editing { font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--gold-dk,#8C6F2A); background: #F3ECD8; border-radius: 99px; padding: 2px 8px; }' +
    '.sv-sec-body.editing { background: var(--white,#FFFFFF); padding: 4px 14px 12px; }' +
    '@media (prefers-reduced-motion: reduce) { .sv-sec-wrap, .sv-sec-chev { transition: none; } }' +
    '.sv-card { border: 1px solid var(--border,#E0DDD6); border-radius: 10px; background: var(--white,#FFFFFF); padding: 14px 16px; display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 4px 14px; }' +
    '.sv-card.done { background: #FAFCFA; border-color: #D5E6D9; }' +
    '.sv-eyebrow { font-size: 10px; font-weight: 700; letter-spacing: .09em; text-transform: uppercase; color: var(--gold,#C9A84C); }' +
    '.sv-name { font-size: 15px; font-weight: 600; margin-top: 3px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }' +
    '.sv-meta { font-size: 12px; color: var(--gray,#6B6B6B); margin-top: 3px; line-height: 1.5; }' +
    '.sv-sep { margin: 0 6px; color: #C9C3B6; }' +
    '.sv-lv { display: inline-flex; align-items: center; justify-content: center; min-width: 24px; height: 18px; padding: 0 6px; border-radius: 9px; font-size: 10px; font-weight: 700; color: var(--gold-dk,#8C6F2A); background: #F6EFD9; flex-shrink: 0; }' +
    '.sv-right { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }' +
    '.sv-st { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; white-space: nowrap; color: var(--gray,#6B6B6B); }' +
    '.sv-st i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }' +
    '.sv-st.assigned { color: #9A7B24; } .sv-st.waiting { color: #2E5FA3; } .sv-st.done { color: #3E7A4C; } .sv-st.needs { color: var(--red,#c0392b); }' +
    '.sv-act { font-family: inherit; font-size: 11px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; border-radius: 6px; padding: 7px 12px; cursor: pointer; white-space: nowrap; background: var(--white,#FFFFFF); color: var(--gold-dk,#8C6F2A); border: 1.5px solid #D8C68F; }' +
    '.sv-act:hover { background: #FBF6E8; border-color: var(--gold,#C9A84C); }' +
    '.sv-act.blue { color: #2E5FA3; border-color: #AFC6EC; } .sv-act.blue:hover { background: #F2F6FC; }' +
    '.sv-done { font-size: 11px; font-weight: 700; color: #3E7A4C; white-space: nowrap; }' +
    '.sv-incl-toggle { font-family: inherit; font-size: 12px; color: var(--gold-dk,#8C6F2A); background: none; border: none; cursor: pointer; padding: 0; margin-top: 6px; display: inline-flex; align-items: center; gap: 4px; }' +
    '.sv-incl-toggle .car { display: inline-block; transition: transform .15s; }' +
    '.sv-incl-toggle.open .car { transform: rotate(90deg); }' +
    '.sv-incl { display: none; grid-column: 1 / -1; margin-top: 8px; padding-top: 10px; border-top: 1px dashed var(--border,#E0DDD6); grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 6px 18px; }' +
    '.sv-incl.open { display: grid; }' +
    '.sv-incl div { font-size: 12.5px; display: flex; justify-content: space-between; gap: 8px; }' +
    '.sv-list { gap: 6px; padding: 10px 0; }' +
    '.sv-card { padding: 9px 14px; align-items: center; }' +
    '.sv-eyebrow { display: none; }' +
    '.sv-main { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; min-width: 0; }' +
    '.sv-name { margin-top: 0; font-size: 14px; }' +
    '.sv-meta { margin-top: 0; }' +
    '.sv-incl-toggle { margin-top: 0; }' +
    '.sv-right { flex-direction: row; align-items: center; gap: 10px; }' +
    '@media (max-width: 560px) {' +
    '.sv-card { grid-template-columns: minmax(0,1fr); }' +
    '.sv-right { flex-direction: row; align-items: center; justify-content: space-between; margin-top: 8px; }' +
    '}';

  function styleTag() {
    if (document.getElementById(STYLE_ID)) return;
    var t = document.createElement('style');
    t.id = STYLE_ID;
    t.textContent = CSS;
    (document.head || document.documentElement).appendChild(t);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function buttonsHtml(o) {
    o = o || {};
    return '<button type="button" class="gs-ofp-btn-secondary gs-svb-btn"' + (o.updateId ? ' id="' + esc(o.updateId) + '"' : '') +
        ' onclick="event.stopPropagation();' + esc(o.onUpdate || '') + '">Update</button>' +
      '<button type="button" class="gs-ofp-btn-secondary gs-svb-btn"' + (o.cancelId ? ' id="' + esc(o.cancelId) + '"' : '') +
        ' style="display:none" onclick="event.stopPropagation();' + esc(o.onCancel || '') + '">Cancel</button>';
  }

  function html(o) {
    styleTag();
    o = o || {};
    var n = Number(o.count) || 0;
    var noun = o.noun || 'service';
    return '<div class="gs-svb"' + (o.boxId ? ' id="' + esc(o.boxId) + '"' : '') + '>' +
      '<div class="gs-svb-head" onclick="GSServicesBox.toggle(\'' + esc(o.bodyId) + '\')">' +
        '<div class="gs-svb-title"><p class="detail-label gs-svb-label">' + esc(o.label || 'Services Requested') + '</p></div>' +
        '<div class="gs-svb-actions">' + (o.buttonsHtml || '') +
          '<span class="gs-svb-count"' + (o.countId ? ' id="' + esc(o.countId) + '"' : '') + '>&#9660; ' + n + ' ' + noun + (n === 1 ? '' : 's') + (o.countExtraHtml || '') + '</span>' +
        '</div>' +
      '</div>' +
      '<div id="' + esc(o.bodyId) + '" class="gs-svb-body' + (o.open ? ' open' : '') + '">' + (o.bodyHtml || '') + '</div>' +
    '</div>';
  }

  function cardHtml(c) {
    c = c || {};
    var bits = c.metaBits || [];
    return '<div class="sv-card' + (c.done ? ' done' : '') + '">' +
      '<div class="sv-main">' + (c.eyebrow != null ? '<div class="sv-eyebrow">' + esc(c.eyebrow) + '</div>' : '') +
      '<div class="sv-name">' + (c.nameHtml || '') + (c.lvTxt ? '<span class="sv-lv">' + esc(c.lvTxt) + '</span>' : '') + '</div>' +
      (bits.length ? '<div class="sv-meta">' + bits.join('<span class="sv-sep">\u00b7</span>') + '</div>' : '') +
      (c.inclToggleHtml || '') + '</div>' +
      (c.rightHtml ? '<div class="sv-right">' + c.rightHtml + '</div>' : '') +
      (c.inclHtml || '') +
    '</div>';
  }

  function listHtml(cards, emptyText) {
    styleTag();
    if (!cards || !cards.length) return '<p class="empty-note" style="padding:12px 0">' + esc(emptyText || 'No services.') + '</p>';
    return '<div class="sv-list">' + cards.join('') + '</div>';
  }

  function toggle(bodyId) {
    var el = document.getElementById(bodyId);
    if (el) el.classList.toggle('open');
  }


  /* ---------- editor (27/09/2026) ----------
     El editor de servicios de Admin (Approvals / Active): una tarjeta
     por division con "Editing", cada servicio con L1-L3 (Janitorial),
     su tiempo y la X; abajo "Search the catalog to add a service...",
     la caja de cambios ("No changes to services yet.") y "Estimated
     time". Mismo markup y clases que Admin (sv-sec, gs-sp-lvl-*,
     svc-remove-btn, est-time-box). Orders lo usa para pedir cambios de
     un contrato: quitar pide el por que y todo va a revision.
       var ed = GSServicesBox.editor({
         el, division: 'Janitorial',
         services: [{ServiceName, Category, SubOption, Level, Quantity}],
         catalog: [{serviceName, sku, category, division, requiresQuantity}],
         catalogFilter: function (c) { return true; },      // opcional
         propertyTypes: ['Commercial', 'Residential'],     // opcional: selector arriba del buscador
         propertyType: 'Commercial', onPropertyType(pt),   // opcional: el que arranca / aviso al cambiar
         minutesOf: function (sku, level, qty) { return n|null }, // opcional
         estimateHtml: function (rows) { return html },           // opcional
         diffHtml: function (baseNames, nowNames) { return html }, // opcional
         reasonRequired: true, onChange,
         pencil: false,                 // opcional: sin lapiz, la X directa
         reasonInline: false,           // opcional: la nota del quitado va en otro lado
         otherDivisions: true,          // opcional: buscar tambien en otras divisiones
         onRemove(i,row), onLevel(i,level,row), onQty(i,qty,row), onAdd(entry)
                                        // opcional: modo controlado (quien lo usa guarda y re-monta)
         rowExtraHtml: function (row, i) { return html },  // opcional: p.ej. camarita
         reasonPlaceholder: 'Required — ...',  // opcional: texto de la nota del quitado
         removedLabel: function (needNote) { return 'not completed' },  // opcional
         reasonOnPencil: true,          // opcional (CFO 20/10): el quitado sale tachado y su nota CERRADA; un ✎ en su
                                        // renglon la abre (una a la vez si quien lo usa lo controla con noteOpen/onNoteOpen)
         onNoteOpen(i, open, row),      // opcional: con reasonOnPencil, quien lo usa guarda cual esta abierta y re-monta;
                                        // services[i].noteOpen la trae abierta al montar
         noteExtraHtml: function (row, i) { return html },     // opcional: arriba de la nota que abre el ✎ (p.ej. frecuencia)
         countAll: true,                // opcional: "N services" cuenta tambien los quitados (no hechos)
         compact: true })               // opcional (CFO 20/10): renglones mas bajos y juntos, L1-L3 y botones mas chicos y
                                        // pegados al nombre (clase gs-svb-ed-compact; sin ella, igual que siempre)
       ed.collect() -> { ok, added:[{serviceName, sku, level, qty}],
                         removed:[{serviceName, note}], levels:[{serviceName, from, to}],
                         notes:[{serviceName, note}] }  // notas del lapiz
       ed.changed()
       ed.rows() -> [{name, sku, level, qty, existing, removed, reason}]
     serviceNotes (01/10/2026, dueño: "un lapicito que se le de clic y se abre
     la notita y se guarda cuando se cierra, sin boton"): opcional,
       serviceNotes: { list: [{key, sku, name, text, by, at}],  // GSOrderHistory.serviceNotesOf
                       by: 'Juan Perez',                       // quien escribe (para pintarla ya)
                       onSave(row, text) -> Promise }          // guarda el renglon 'Service Note'
     Cada servicio trae su lapiz (aparte de la X) y abajo sus notas, que no
     se borran. La nota nueva se guarda al cerrar la cajita (salir de ella o
     picar el lapiz otra vez); se agrega a list al momento. */
  function fmtMin(m) { if (m == null) return ''; var h = Math.floor(m / 60), r = Math.round(m % 60); return h && r ? h + 'h ' + r + 'min' : h ? h + 'h' : r + 'min'; }
  function editor(o) {
    styleTag();
    o = o || {};
    var el = typeof o.el === 'string' ? document.getElementById(o.el) : o.el;
    if (!el) return null;
    var rows = (o.services || []).map(function (sv) {
      /* removed/note/added/Level0: para reabrir un cambio a medias
         (p.ej. al regresar de la camara en Tech). */
      return { name: sv.ServiceName || '', cat: sv.Category || '', sku: sv.SubOption || '', level: sv.Level || '', level0: sv.Level0 != null ? sv.Level0 : (sv.Level || ''), qty: sv.Quantity || '',
        existing: !sv.added, removed: !!sv.removed, reason: sv.note || '', open: !!sv.removed || !!String(sv.note || '').trim(), noteOpen: !!sv.noteOpen };
    });
    var query = '';
    var catalog = (o.catalog || []).filter(function (c) { return c && c.serviceName && (!o.catalogFilter || o.catalogFilter(c)); });
    /* 30/09/2026 (dueño): el SKU es lo que manda, no el nombre -- hay
       servicios con el MISMO nombre en Commercial y Residential (p. ej.
       "Move-In Cleaning", cada uno con su SKU en QuickBooks). Antes se
       buscaba por nombre: agregar el Commercial metia el Residential, y si
       la orden ya traia uno, el otro ni salia en el buscador. */
    function entry(sku, name) {
      var k = String(sku || '').trim(), i;
      if (k) for (i = 0; i < catalog.length; i++) if (String(catalog[i].sku || '').trim() === k) return catalog[i];
      if (!k && name) for (i = 0; i < catalog.length; i++) if (catalog[i].serviceName === name) return catalog[i];
      return null;
    }
    function rowEntry(r) { return entry(r.sku, r.name) || (r.sku ? entry('', r.name) : null); }
    function skuOf(r) { var c = rowEntry(r); return r.sku || (c && c.sku) || ''; }
    function isJan(r) { var c = rowEntry(r); return String((c && c.division) || o.division || '').toLowerCase() === 'janitorial'; }
    function needsQty(r) { var c = rowEntry(r); return !!(c && c.requiresQuantity); }
    /* Selector Commercial | Residential: el buscador solo ensena los de ese tipo. */
    var pts = Array.isArray(o.propertyTypes) ? o.propertyTypes.filter(Boolean) : [];
    var pt = pts.length ? (pts.indexOf(o.propertyType) !== -1 ? o.propertyType : pts[0]) : '';
    function mins(r) { return o.minutesOf ? o.minutesOf(skuOf(r), r.level, r.qty) : null; }
    function live() { return rows.filter(function (r) { return !r.removed; }); }

    /* Notas por servicio (01/10/2026). */
    var sn = o.serviceNotes && typeof o.serviceNotes === 'object' ? o.serviceNotes : null;
    if (sn && !Array.isArray(sn.list)) sn.list = [];
    var snOpen = {}, snText = {}, snClosedAt = {};
    function snKey(r) { var k = skuOf(r); return k ? 'sku:' + String(k).trim().toUpperCase() : 'name:' + String(r.name || '').trim().toLowerCase(); }
    function snOf(r) { if (!sn) return []; var k = snKey(r), nm = 'name:' + String(r.name || '').trim().toLowerCase(); return sn.list.filter(function (n) { return n && (n.key === k || n.key === nm); }); }
    function snWhen(at) { var d = new Date(at); return isNaN(d.getTime()) ? '' : (d.getMonth() + 1) + '/' + d.getDate(); }
    function snListHtml(r) {
      var l = snOf(r); if (!l.length) return '';
      return '<div class="gs-svb-sn-list">' + l.map(function (n) {
        return '<div class="gs-svb-sn-item"><b>' + esc(n.by || 'Note') + (snWhen(n.at) ? ' · ' + esc(snWhen(n.at)) : '') + ':</b> ' + esc(n.text) + '</div>';
      }).join('') + '</div>';
    }
    /* La nota se cierra con el blur del mousedown (20/10/2026, QA de Admin): lo que se escribio se guarda en ese
       momento, pero el renglon se repinta DESPUES del click. Si se repinta antes, el boton picado (otro ✎, la
       frecuencia de noteExtraHtml, Save de quien lo usa) ya no existe o se movio y el clic se pierde. Si en medio ya
       se repinto (p.ej. ese click abrio otro ✎), no se repinta otra vez (no se le quita el foco a la nota nueva). */
    var paints = 0, mine = {};
    el.__gsSvbEditor = mine; // si quien lo usa monta otro editor en el mismo el, este ya no lo repinta
    function refreshAfterClick() {
      if (!ptrDown) return refresh();
      var at = paints, done = false;
      var run = function () { if (done) return; done = true; window.removeEventListener('click', onClick, true); if (paints === at && el.__gsSvbEditor === mine) refresh(); };
      var onClick = function () { setTimeout(run, 0); };
      window.addEventListener('click', onClick, true);
      setTimeout(run, 1500);
    }
    function snClose(i, fromBlur) {
      var r = rows[i]; if (!r || !snOpen[i]) return;
      var text = String(snText[i] || '').trim();
      snOpen[i] = false; snText[i] = ''; snClosedAt[i] = Date.now();
      if (text && sn) {
        var note = { key: snKey(r), sku: skuOf(r), name: r.name, text: text, by: sn.by || 'You', at: new Date().toISOString() };
        sn.list.push(note);
        if (typeof sn.onSave === 'function') {
          var p = sn.onSave({ name: r.name, sku: skuOf(r) }, text);
          if (p && typeof p.then === 'function') p.then(function (saved) {
            if (saved && saved.by) note.by = saved.by;
          }, function () {
            var k = sn.list.indexOf(note); if (k !== -1) sn.list.splice(k, 1);
            snOpen[i] = true; snText[i] = text; refresh();
          });
        }
      }
      if (fromBlur) refreshAfterClick(); else refresh();
    }

    /* 27/09/2026 (dueno): renglon parejo -- nombre a la izquierda (si
       es largo se parte en dos lineas) y niveles/tiempo/boton siempre a
       la derecha en la misma linea, alineados en todos los renglones.
       Lapiz: abre la nota abajo del servicio (opcional) y en su lugar
       sale la X; la X lo quita (rosa, nota obligatoria, como "Selected
       for this order" de Admin). Tap en el nombre cierra la caja, borra
       la nota y regresa el lapiz. */
    function rowHtml(r, i) {
      /* Mismo renglon que renderApprSvcEditable de Admin: flex, nombre a
         la izquierda, controles a la derecha, sin anchos fijos. */
      var gap = o.compact ? 4 : 14; /* compact: los controles mas juntos */
      var lv = isJan(r) && !r.removed ? '<div class="gs-sp-lvl-group" style="margin-right:' + gap + 'px">' + ['Level 1', 'Level 2', 'Level 3'].map(function (l, k) {
        return '<div class="gs-sp-lvl-btn' + (r.level === l ? ' active' : '') + '" role="button" tabindex="0" data-act="lv" data-i="' + i + '" data-v="' + l + '">L' + (k + 1) + '</div>';
      }).join('') + '</div>' : '';
      var qty = needsQty(r) && !r.removed ? '<span style="margin-right:' + gap + 'px;display:inline-flex;align-items:center;white-space:nowrap"><span style="font-size:10px;color:var(--gray,#6B6B6B);text-transform:uppercase;margin-right:4px">Qty</span>' +
        '<input type="number" min="1" step="1" inputmode="numeric" data-act="qty" data-i="' + i + '" value="' + esc(r.qty) + '" style="display:inline-block;width:48px;padding:5px 6px;border:1px solid var(--border,#E0DDD6);border-radius:4px;font-size:12px;text-align:center;font-family:inherit"></span>' : '';
      var m = r.removed ? null : mins(r);
      var needNote = r.removed && o.reasonRequired !== false && o.reasonInline !== false;
      var time = m != null ? '<span style="color:var(--gold-dk,#8C6F2A);font-weight:600;margin-right:' + gap + 'px">' + esc(fmtMin(m)) + '</span>' : '';
      var btn = r.removed
        ? '<button type="button" class="svc-remove-btn gs-svb-ed-undo" data-act="x" data-i="' + i + '" title="Undo" aria-label="Undo remove ' + esc(r.name) + '">&#8635;</button>'
        : r.open || o.pencil === false
          ? '<button type="button" class="svc-remove-btn" data-act="x" data-i="' + i + '" title="Remove" aria-label="Remove ' + esc(r.name) + '">&#10005;</button>'
          : '<button type="button" class="svc-remove-btn gs-svb-ed-pen" data-act="pen" data-i="' + i + '" title="Add a note" aria-label="Add a note for ' + esc(r.name) + '">&#9998;</button>';
      var nameHtml = '<span' + (r.open && !r.removed && o.pencil !== false ? ' class="gs-svb-ed-name" data-act="name" data-i="' + i + '" role="button" tabindex="0" title="Close the note"' : '') + '>' +
        '<span' + (r.removed ? ' style="text-decoration:line-through"' : '') + '>' + esc(r.name) + '</span>' +
        (r.removed ? '<br><span class="gs-svb-ed-tag">' + esc(o.removedLabel ? o.removedLabel(needNote) : (needNote ? 'removed \u2014 note required' : 'removed')) + '</span>' : '') + '</span>';
      var snBtn = sn && !r.removed ? '<button type="button" class="svc-remove-btn gs-svb-sn-pen' + (snOpen[i] ? ' on' : '') + '" data-act="sn" data-i="' + i + '" title="Note for this service" aria-label="Note for ' + esc(r.name) + '">&#9998;</button>' : '';
      /* reasonOnPencil: el quitado trae su ✎ (abre / cierra su nota) antes del deshacer. */
      if (o.reasonOnPencil && r.removed && o.reasonInline !== false) snBtn = '<button type="button" class="svc-remove-btn gs-svb-sn-pen' + (r.noteOpen ? ' on' : '') + '" data-act="wpen" data-i="' + i + '" title="Note for this service" aria-label="Note for ' + esc(r.name) + '">&#9998;</button>';
      var line = '<div' + (o.compact ? ' class="gs-svb-ed-line"' : '') + ' style="display:flex;justify-content:space-between;align-items:center;padding:' + (o.compact ? '4px' : '9px') + ' 0;font-size:13px">' + nameHtml +
        '<span style="display:flex;align-items:center">' + lv + qty + time + (o.rowExtraHtml ? o.rowExtraHtml(r, i) || '' : '') + snBtn + btn + '</span></div>';
      var extra = function () { return o.noteExtraHtml ? o.noteExtraHtml(r, i) || '' : ''; };
      var snPart = sn ? snListHtml(r) + (snOpen[i] && !r.removed ? '<div class="gs-svb-ed-why">' + extra() + '<textarea rows="2" class="gs-svb-note" data-act="snt" data-i="' + i + '" placeholder="Note about this service. It saves when you close it." aria-label="Note for ' + esc(r.name) + '">' + esc(snText[i] || '') + '</textarea></div>' : '') : '';
      var whyShown = (r.open || r.removed) && o.reasonInline !== false && (!o.reasonOnPencil || !r.removed || r.noteOpen);
      var why = whyShown
        ? '<div class="gs-svb-ed-why">' + (o.reasonOnPencil && r.removed ? extra() : '') + '<textarea rows="2" class="gs-svb-note' + (needNote && !String(r.reason || '').trim() ? ' warn' : '') + '" data-act="why" data-i="' + i + '" placeholder="' +
            esc(needNote ? (o.reasonPlaceholder || 'Required \u2014 explain why you want to remove it') : 'Note for the office \u2014 optional') + '" aria-label="Note for ' + esc(r.name) + '">' + esc(r.reason) + '</textarea></div>' : '';
      return '<div class="gs-svb-ed-row' + (needNote ? ' gs-svb-ed-removed' : '') + '">' + line + snPart + why + '</div>';
    }

    function resultsHtml() {
      var q = query.trim().toLowerCase();
      if (!q) return '';
      var haveSku = {}, haveName = {};
      rows.forEach(function (r) { if (r.sku) haveSku[String(r.sku).trim()] = true; else haveName[r.name] = true; });
      var hits = catalog.filter(function (c) {
        if (pt && c.propertyType && c.propertyType !== pt) return false;
        return c.serviceName.toLowerCase().indexOf(q) !== -1 && !(c.sku ? haveSku[String(c.sku).trim()] : haveName[c.serviceName]);
      });
      /* otherDivisions: tambien salen servicios de otras divisiones,
         despues de los de la division que se edita y con su etiqueta
         (Approvals de Admin, 25/09/2026). */
      var div = String(o.division || '');
      if (o.otherDivisions && div) hits.sort(function (x, y) { return (x.division === div ? 0 : 1) - (y.division === div ? 0 : 1); });
      hits = hits.slice(0, 15);
      if (!hits.length) return '<div style="font-size:12px;color:#C9C5BA;font-style:italic;padding:4px 10px">No matches.</div>';
      return hits.map(function (c) {
        var tag = o.otherDivisions && div && c.division && c.division !== div ? ' <span class="sv-other-div">' + esc(c.division) + '</span>' : '';
        return '<button type="button" class="gs-svb-ed-hit" data-act="add" data-sku="' + esc(c.sku || '') + '" data-name="' + esc(c.serviceName) + '"><span>' + esc(c.serviceName) + tag + '</span><b>+ add</b></button>';
      }).join('');
    }
    function ptHtml() {
      if (!pts.length) return '';
      return '<div class="gs-svb-ed-pt" role="group" aria-label="Type of services">' + pts.map(function (t) {
        return '<button type="button" data-act="pt" data-v="' + esc(t) + '" class="' + (t === pt ? 'on' : '') + '" aria-pressed="' + (t === pt) + '">' + esc(t) + '</button>';
      }).join('') + '</div>';
    }
    function names(list) { return list.map(function (r) { return r.name; }); }
    function diffPart() {
      var base = names(rows.filter(function (r) { return r.existing; }));
      return o.diffHtml ? o.diffHtml(base, names(live())) : '';
    }
    function estPart() { return o.estimateHtml ? o.estimateHtml(live().map(function (r) { return { SubOption: skuOf(r), Level: r.level, Quantity: r.qty, ServiceName: r.name }; })) : ''; }
    function metaText() {
      /* countAll (CFO 20/10, "Correct this visit"): el total de servicios de ese dia, tambien los no hechos. */
      var l = o.countAll ? rows : live(), total = 0, any = false;
      l.forEach(function (r) { var m = mins(r); if (m != null) { total += m; any = true; } });
      return l.length + (l.length === 1 ? ' service' : ' services') + (any ? ' · ' + fmtMin(total) : '');
    }
    var chev = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    function listPart() {
      return (rows.length ? rows.map(rowHtml).join('') : '<p class="empty-note" style="padding:12px 0">No services.</p>') +
        '<div style="padding:12px 0 4px">' + ptHtml() + '<input type="text" data-act="q" placeholder="Search the catalog to add a service…" aria-label="Search the catalog to add a service" value="' + esc(query) + '" ' +
          'style="width:100%;box-sizing:border-box;padding:8px 12px;border:1px solid var(--border,#E0DDD6);border-radius:4px;font-size:13px;font-family:Inter,sans-serif;background:var(--white,#fff)">' +
          '<div class="gs-svb-ed-results" style="margin-top:8px">' + resultsHtml() + '</div></div>';
    }
    function render() {
      el.innerHTML = '<div class="sv-sec open gs-svb-ed' + (o.compact ? ' gs-svb-ed-compact' : '') + '">' +
        '<button type="button" class="sv-sec-head" aria-expanded="true" tabindex="-1"><span class="sv-sec-bar"></span><span class="sv-sec-txt"><span class="sv-sec-name">' + esc(o.division || 'Services') + '</span>' +
          '<span class="sv-sec-meta" data-part="meta">' + esc(metaText()) + '</span><span class="sv-sec-editing">Editing</span></span><span class="sv-sec-chev">' + chev + '</span></button>' +
        '<div class="sv-sec-wrap"><div><div class="sv-sec-body editing">' +
          '<div data-part="list">' + listPart() + '</div>' +
          '<div data-part="diff">' + diffPart() + '</div>' +
          '<div data-part="est">' + estPart() + '</div>' +
        '</div></div></div></div>';
    }
    function refresh(keepSearchFocus) {
      paints++;
      var list = el.querySelector('[data-part="list"]');
      if (!list) return render();
      list.innerHTML = listPart();
      el.querySelector('[data-part="diff"]').innerHTML = diffPart();
      el.querySelector('[data-part="est"]').innerHTML = estPart();
      el.querySelector('[data-part="meta"]').textContent = metaText();
      if (keepSearchFocus) { var qi = el.querySelector('[data-act="q"]'); if (qi) qi.focus(); }
    }
    function changedFn() { return rows.some(function (r) { return !r.existing || r.removed || (r.existing && r.level !== r.level0) || !!String(r.reason || '').trim(); }); }
    function fire() { if (typeof o.onChange === 'function') o.onChange(ctrl); }

    function act(b) {
      var a = b.getAttribute('data-act'), i = Number(b.getAttribute('data-i'));
      /* Modo controlado (Admin): si trae onRemove/onLevel/onAdd, el
         editor solo avisa; quien lo usa guarda en su propio estado y lo
         vuelve a montar (asi Admin conserva sus reglas: Not Completed
         con la nota a la derecha en Active, quitar directo en Approvals,
         cambiar de division al agregar). */
      if (a === 'sn') {
        if (!rows[i]) return;
        if (snOpen[i]) { snClose(i); return; }
        if (Date.now() - (snClosedAt[i] || 0) < 400) return; // el blur ya la cerro con este mismo toque
        snOpen[i] = true; refresh();
        var st = el.querySelector('[data-act="snt"][data-i="' + i + '"]'); if (st) st.focus();
        return;
      }
      if (a === 'wpen') {
        if (!rows[i]) return;
        var op = !rows[i].noteOpen;
        if (o.onNoteOpen) { o.onNoteOpen(i, op, rows[i]); return; }
        rows[i].noteOpen = op; refresh();
        if (op) { var wt = el.querySelector('[data-act="why"][data-i="' + i + '"]'); if (wt) wt.focus(); }
        return;
      }
      if (a === 'x' && o.onRemove) { if (rows[i]) o.onRemove(i, rows[i]); return; }
      if (a === 'lv' && o.onLevel) { if (rows[i]) o.onLevel(i, b.getAttribute('data-v'), rows[i]); return; }
      if (a === 'pt') { pt = b.getAttribute('data-v') || pt; if (o.onPropertyType) o.onPropertyType(pt); refresh(true); return; }
      if (a === 'add' && o.onAdd) { var ce = entry(b.getAttribute('data-sku'), b.getAttribute('data-name')); if (ce) o.onAdd(ce); return; }
      if (a === 'x') {
        var r = rows[i]; if (!r) return;
        if (r.existing) { r.removed = !r.removed; r.err = false; if (!r.removed) { r.open = false; r.reason = ''; r.noteOpen = false; } else { r.open = true; r.noteOpen = true; } } else rows.splice(i, 1);
        refresh(); fire();
        if (r.removed) { var w = el.querySelector('[data-act="why"][data-i="' + i + '"]'); if (w) w.focus(); }
      } else if (a === 'pen') {
        rows[i].open = true; refresh(); fire();
        var t = el.querySelector('[data-act="why"][data-i="' + i + '"]'); if (t) t.focus();
      } else if (a === 'name') {
        rows[i].open = false; rows[i].reason = ''; refresh(); fire();
      } else if (a === 'lv') {
        rows[i].level = b.getAttribute('data-v'); refresh(); fire();
      } else if (a === 'add') {
        var c = entry(b.getAttribute('data-sku'), b.getAttribute('data-name')); if (!c) return;
        rows.push({ name: c.serviceName, cat: c.category || '', sku: c.sku || '', level: String(c.division || '').toLowerCase() === 'janitorial' ? 'Level 1' : '', level0: '', qty: c.requiresQuantity ? 1 : '', existing: false, removed: false, reason: '' });
        query = ''; refresh(true); fire();
      }
    }
    el.addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b && el.contains(b) && ['x', 'lv', 'add', 'pen', 'name', 'pt', 'sn', 'wpen'].indexOf(b.getAttribute('data-act')) !== -1) act(b); });
    /* Cantidad en modo controlado: al terminar de escribir (change), no
       en cada tecla, para no re-montar mientras se escribe. */
    el.addEventListener('change', function (e) {
      var t = e.target;
      if (o.onQty && t.getAttribute && t.getAttribute('data-act') === 'qty') { var i = Number(t.getAttribute('data-i')); if (rows[i]) o.onQty(i, t.value, rows[i]); }
    });
    el.addEventListener('focusout', function (e) {
      var t = e.target;
      if (t.getAttribute && t.getAttribute('data-act') === 'snt') snClose(Number(t.getAttribute('data-i')), true);
    });
    el.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && /^(lv|name)$/.test(e.target.getAttribute('data-act') || '')) { e.preventDefault(); act(e.target); } });
    el.addEventListener('input', function (e) {
      var t = e.target, a = t.getAttribute && t.getAttribute('data-act'), i = Number(t.getAttribute('data-i'));
      if (a === 'q') { query = t.value; var box = el.querySelector('.gs-svb-ed-results'); if (box) box.innerHTML = resultsHtml(); }
      else if (a === 'snt') { snText[i] = t.value; }
      else if (a === 'why' && rows[i]) { rows[i].reason = t.value; if (rows[i].removed && o.reasonRequired !== false) t.classList.toggle('warn', !t.value.trim()); fire(); }
      else if (a === 'qty' && rows[i] && !o.onQty) { var n = parseInt(t.value, 10); rows[i].qty = n > 0 ? n : ''; el.querySelector('[data-part="est"]').innerHTML = estPart(); el.querySelector('[data-part="meta"]').textContent = metaText(); fire(); }
    });

    var ctrl = {
      changed: changedFn,
      /* Estado de cada renglon; los que ya venian quedan primero y en el
         mismo orden que services (los agregados van al final). */
      rows: function () { return rows.map(function (r) { return { name: r.name, sku: skuOf(r), level: r.level, qty: r.qty, existing: r.existing, removed: r.removed, reason: String(r.reason || '').trim() }; }); },
      collect: function () {
        var ok = true;
        rows.forEach(function (r) { r.err = r.removed && o.reasonRequired !== false && !String(r.reason || '').trim(); if (r.err) ok = false; });
        if (!ok) refresh();
        return {
          ok: ok,
          added: rows.filter(function (r) { return !r.existing; }).map(function (r) { return { serviceName: r.name, sku: skuOf(r), level: r.level || '', qty: r.qty || '' }; }),
          removed: rows.filter(function (r) { return r.removed; }).map(function (r) { return { serviceName: r.name, note: String(r.reason || '').trim() }; }),
          levels: rows.filter(function (r) { return r.existing && !r.removed && r.level !== r.level0; }).map(function (r) { return { serviceName: r.name, from: r.level0, to: r.level }; }),
          notes: rows.filter(function (r) { return !r.removed && String(r.reason || '').trim(); }).map(function (r) { return { serviceName: r.name, note: String(r.reason).trim() }; })
        };
      }
    };
    render();
    return ctrl;
  }

  styleTag();
  window.GSServicesBox = { html: html, buttonsHtml: buttonsHtml, cardHtml: cardHtml, listHtml: listHtml, toggle: toggle, editor: editor, styleTag: styleTag };
})();
