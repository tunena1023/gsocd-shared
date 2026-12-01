/* ============================================================
   common-area/common-area.js -- servicios SOLO de areas comunes fuera de las ordenes de unidad o casa (CFO 30/11/2026
   21:52: "Los servicios de área común no se deberían de dejar pedir en servicios de casa o dentro de unidades, no hace
   sentido"; lista aprobada por la CFO el 30/11 22:30). Caso real: GS-1028-1342 (casa 1633 26th Ave SW) llevo 9 de areas
   comunes (Fitness Center, Mail Room, Clubhouse...): la cuadrilla solo trabajo adentro de la casa y se fueron a QuickBooks.

   UNA sola definicion para los 3 portales: navegador (jsDelivr, window.GSCommonArea; el picker y la barra por unidad la
   leen) y servidor (npm, require('gsocd-shared/common-area/common-area')).

   QUE ES "SOLO DE AREAS COMUNES": la lista LIST de abajo (los 23 que aprobo la CFO, por SKU del catalogo: el Commercial
   y su gemelo Residential solo cuando es el mismo servicio de area comun). NO es la categoria "Common Areas" del
   catalogo: esa sigue saliendo en Units (CFO 21/10, gsocd-shared ef3b407: "todos los servicios los puede ver todo
   mundo"), y estos 13 se siguen pidiendo en unidades y casas como hoy: Ozone Machine, Odor Treatment, Trash Pick-Up,
   Trash collection & liner replacement, Dusting (surfaces, ledges & handrails), High dusting, Ceiling vent dusting,
   High-touch surface disinfection, Ceiling Repair, Ceiling fan & light fixture installation, Remove Cable & Wires,
   Laundry room cleaning y Boiler/Hot water Room Cleaning (CFO 30/11 23:46: River View, move-out de departamentos). Lo
   demas (tambien lo Residential de "Common Areas", p. ej. Regular Cleaning) igual que hoy.

   CUANDO UNA ORDEN ES "DE UNIDAD O CASA": por el Unit # (lo que la gente de verdad escribe, Neon 30/11):
     - vacio, N/A, o un lugar del edificio ("Common Areas", "areas comunes", "Leasing Office", "Trash Room",
       "Hallway", "Staircase", "Elevator", "Building hallway and stairs"...) -> edificio: se pueden pedir.
     - numero o codigo de unidad ("101", "1E", "A-114", "Apt 3B", "#205", "TBD") -> unidad.
     - "Suite 200", "Ste 4" (oficina de un edificio comercial, CFO 30/11 23:46) -> edificio: Office cleaning y los demas si.
     - la misma direccion de la orden ("771 NE 57th Ave") o el numero de la casa ("1633" en 1633 26th Ave SW) -> casa.
     - otra direccion ("4025 Lower Beaver Rd...", como pone Cintas cada sitio) u otro texto -> edificio (en duda no se
       bloquea: el aviso de Approvals usa la misma regla).
     - house: true (quien llama sabe que es una casa) -> casa.
   Recurrentes y ordenes de edificio (sin unidad) los siguen viendo todos.

     LIST / SKUS                  la lista ([{ sku, name }] / [sku])
     isCommonAreaService(svc)     svc = SKU (texto) o renglon ({SubOption}, {sku}, {SKU})
     placeOf(o)                   'house' | 'unit' | '' (edificio); o = { UnitNumber|unitNumber, Address|address, house }
     isUnitOrHouse(o)             placeOf(o) !== ''
     blocked(o, services)         [{ sku, name }] (sin repetir) que no van en esa orden; [] si es de edificio
     message(names)               el texto en ingles que ve la persona
     refusal(o, services, label)  null o { error, code: 'common-area', services: [nombres] } (para un 400)
     refusalOnEdit(o, services, before, label)  igual, al editar: solo lo que se agrega (o todo si el Unit # pasa a unidad)
     warning(o, services)         '' o el aviso corto de Approvals
============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GSCommonArea = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Los de la CFO (30/11/2026 22:30; 23:46 quito Laundry room y Boiler/Hot water Room: River View los usa adentro de los
     departamentos en sus move-out), por nombre del catalogo; Residential solo el gemelo del mismo servicio. 23 nombres. */
  var LIST = [
    { sku: '111-12', name: 'Breakroom cleaning' },
    { sku: '111-41', name: 'Clubhouse Cleaning' },
    { sku: '111-37', name: 'Common Area Cleaning' },
    { sku: '111-66', name: 'Conference room cleaning' },
    { sku: '111-16', name: 'Elevator cleaning' },
    { sku: '111-18', name: 'Entryway & door glass cleaning' },
    { sku: '110-52', name: 'Entryway & door glass cleaning' }, /* Residential, Common Areas */
    { sku: '111-39', name: 'Fitness Center Cleaning' },
    { sku: '111-21', name: 'Glass & interior partition cleaning' },
    { sku: '111-30', name: 'High-traffic area maintenance' },
    { sku: '111-63', name: 'Litter pick-up (grounds & parking)' },
    { sku: '111-14', name: 'Lobby & reception' },
    { sku: '111-28', name: 'Locker room cleaning' },
    { sku: '111-40', name: 'Mail Room Cleaning' },
    { sku: '111-31', name: 'Medical exam room cleaning' },
    { sku: '111-60', name: 'Office cleaning' },
    { sku: '111-68', name: 'Pet wash station cleaning' },
    { sku: '111-67', name: 'Pool area cleaning' },
    { sku: '111-69', name: 'Sanctuary cleaning' },
    { sku: '111-17', name: 'Stairwell cleaning' },
    { sku: '111-62', name: 'Trash room & chute cleaning' },
    { sku: '111-26', name: 'Waiting area cleaning' },
    { sku: '111-64', name: 'Walkway & entrance sweeping' },
    { sku: '111-19', name: 'Restroom supply restocking' }
  ];
  var SKUS = LIST.map(function (x) { return x.sku; });
  var SET = {};
  SKUS.forEach(function (s) { SET[s] = true; });

  function str(v) { return v == null ? '' : String(v); }
  function skuOf(s) {
    if (s == null) return '';
    if (typeof s !== 'object') return str(s).trim();
    return str(s.SubOption || s.sku || s.SKU || '').trim();
  }
  function nameOf(s) {
    if (s == null || typeof s !== 'object') return skuOf(s);
    return str(s.ServiceName || s.serviceName || s.name || '').trim() || skuOf(s);
  }
  function isCommonAreaService(s) { return !!SET[skuOf(s)]; }

  /* Unit # que nombra un lugar del edificio (ingles y español, como lo escriben la oficina y los clientes). */
  var PLACE_WORDS = /\b(common|comun|comunes|com[uú]n|[aá]reas?|amenit\w*|lobby|lobbies|hall|halls|hallways?|corridors?|pasillos?|stair\w*|escaleras?|elevators?|elevador\w*|leasing|office|oficina|club\s*house|clubhouse|fitness|gym|pool|alberca|mail\s*room|mailroom|mailbox\w*|laundry|boiler|mechanical|trash|garbage|basura|dumpster|chute|exterior|grounds?|parking|estacionamiento|sidewalks?|walkways?|entry|entrance\w*|entryway|vestibule|foyer|breezeway|courtyard|roof|basement|building|buildings|bldg|edificio|whole|entire|all)\b/i;
  /* "Unit 12", "Apt 3B", "Suite 200", "#205": unidad aunque traiga mas texto. */
  var UNIT_MARK = /(^|\s)(unit|apt|apartment|depto|departamento)\.?\s*#?\s*[a-z]?-?\d|#\s*[a-z]?-?\d/i;
  /* Una suite (oficina de un edificio comercial) es como un lugar del edificio (CFO 30/11/2026 23:46). */
  var SUITE = /(^|\s)(suite|ste)\b\.?/i;
  /* Codigo de unidad: 101, 1E, 2A, A-114, B 227, F01, 1-19, "101, 102". */
  var UNIT_CODE = /^[a-z]{0,3}[-\s.]?\d{1,5}[a-z]{0,2}(\s*[-\/&,]\s*[a-z]{0,3}[-\s.]?\d{1,5}[a-z]{0,2})*$/i;
  var EMPTY = /^(n\/?a|none|no|-+|—|\.|0)$/i;
  /* Direccion: numero y una palabra ("771 NE 57th Ave", "4025 Lower Beaver Rd Des Moines, IA 50310"). */
  var STREET = /^(\d{1,6})\s+([a-z0-9][a-z0-9.'-]*)(\s|$)/i;

  function norm(v) { return str(v).replace(/[ \s]+/g, ' ').trim(); }
  function streetKey(v) {
    var m = STREET.exec(norm(v).toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' '));
    return m ? m[1] + ' ' + m[2] : '';
  }

  function placeOf(o) {
    o = o || {};
    if (o.house === true) return 'house';
    var u = norm(o.UnitNumber != null ? o.UnitNumber : o.unitNumber);
    var addr = norm(o.Address != null ? o.Address : o.address);
    if (!u || EMPTY.test(u)) return '';
    if (SUITE.test(u)) return '';
    if (UNIT_MARK.test(u)) return 'unit';
    if (PLACE_WORDS.test(u)) return '';
    var addrNum = (/^(\d{1,6})\b/.exec(addr) || [])[1] || '';
    if (/^\d{1,6}$/.test(u) && addrNum && u === addrNum) return 'house';
    if (UNIT_CODE.test(u) || /^tbd$/i.test(u)) return 'unit';
    var uk = streetKey(u);
    if (uk) return uk === streetKey(addr) ? 'house' : '';
    return '';
  }
  function isUnitOrHouse(o) { return placeOf(o) !== ''; }

  function blocked(o, services) {
    if (!isUnitOrHouse(o)) return [];
    var seen = {}, out = [];
    (services || []).forEach(function (s) {
      var k = skuOf(s);
      if (!SET[k] || seen[k]) return;
      seen[k] = true;
      out.push({ sku: k, name: nameOf(s) });
    });
    return out;
  }
  function namesOf(list) { return (list || []).map(function (x) { return typeof x === 'string' ? x : x.name; }).filter(Boolean); }
  function message(list) {
    var n = namesOf(list);
    return (n.length === 1 ? 'This is a common-area service and can\'t' : 'These are common-area services and can\'t') +
      ' be ordered for a unit or a house: ' + n.join(', ') + '. Remove ' + (n.length === 1 ? 'it' : 'them') + ' to continue.';
  }
  /* label: "Unit 101" en un pedido de varias unidades (va antes del texto). */
  function refusal(o, services, label) {
    var b = blocked(o, services);
    if (!b.length) return null;
    return { error: (label ? label + ': ' : '') + message(b), code: 'common-area', services: namesOf(b) };
  }
  /* Al EDITAR una orden que ya existe (o pedir un cambio): solo se rechaza lo que se AGREGA. Lo que una orden vieja ya
     traia no bloquea otros cambios (fechas, niveles, notas; Approvals lo avisa en la tarjeta). Si el Unit # pasa de
     edificio a unidad o casa, cuenta todo lo que lleva. before = { UnitNumber, Address, services }. */
  function refusalOnEdit(o, services, before, label) {
    before = before || {};
    var placeChanged = isUnitOrHouse(o) && !isUnitOrHouse(before);
    var had = {};
    (before.services || []).forEach(function (s) { had[skuOf(s)] = true; });
    var b = blocked(o, services).filter(function (x) { return placeChanged || !had[x.sku]; });
    if (!b.length) return null;
    return { error: (label ? label + ': ' : '') + message(b), code: 'common-area', services: namesOf(b) };
  }
  function warning(o, services) {
    var b = blocked(o, services);
    return b.length ? 'Common-area services on a ' + (placeOf(o) === 'house' ? 'house' : 'unit') + ': ' + namesOf(b).join(', ') : '';
  }

  return { SKUS: SKUS.slice(), LIST: LIST.map(function (x) { return { sku: x.sku, name: x.name }; }), skuOf: skuOf, isCommonAreaService: isCommonAreaService, placeOf: placeOf, isUnitOrHouse: isUnitOrHouse,
    blocked: blocked, message: message, refusal: refusal, refusalOnEdit: refusalOnEdit, warning: warning };
});
