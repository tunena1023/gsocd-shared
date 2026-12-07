/* ============================================================
   gsocd-shared/lib/order-pdf.js -- EL generador de PDF de ordenes
   (documento de la orden, de Solicitud y de Completacion), UNA sola
   pieza para Admin y Orders (27/09/2026, dueño: "eso del PDF tambien
   deberia ser un shared, para que impriman lo mismo").

   Antes cada portal tenia su propia copia de ~1,400 lineas
   (Admingsocd.com/lib/orderpdf.js y ordersgsocd.com/lib/orderpdf.js)
   y ya imprimian distinto: Admin si mostraba los eventos internos de
   "por servicio" en el historial, y el PDF del cliente nunca traia el
   telefono del tecnico (a Orders le faltaba FIELD_EMPLOYEES_LIST). Una
   version anterior de este archivo (21/09) solo tenia las partes
   puras y nadie la llego a usar; esta la reemplaza completa.

   Uso (el lib/orderpdf.js de cada portal queda en una linea):
     module.exports = require('gsocd-shared/lib/order-pdf')(require('./graph'));
   `graph` es el lib/graph.js del portal (sus credenciales y nombres de
   listas). Las funciones que regresa son las mismas de siempre.
============================================================ */

/* ============================================================
   Reglas de siempre (antes en el lib/orderpdf.js de cada portal) -- arma y guarda el PDF oficial de una orden.

   REGLAS (decididas con el cliente):
   - Ruta:      Orders / <ClientID> - <Business Name> / <OrderID>-rN.pdf
   - La carpeta se busca por PREFIJO "<ClientID> - " para que un cambio
     de nombre del negocio no genere una carpeta duplicada.
   - La revision N se deduce de los PDF que ya existen en la carpeta:
     el primero es r1, el siguiente r2, y asi. Nunca se sobreescribe.
   - Se genera al APROBAR y cuando el admin cambia datos de control
     (fechas, ventana de servicio, servicios, direccion...).
   - Un cambio de SOLO estatus NO genera PDF.
   - Imprimir sirve el PDF guardado -- PERO si la orden se modifico
     DESPUES de que ese archivo se creo, o si de plano no existe
     ninguno, get-order-document.js genera una revision nueva sobre
     la marcha antes de servirla (a peticion del dueño, 19/09/2026:
     "el boton de Print debe imprimir la version mas reciente de la
     orden"). Nunca genera de mas si el guardado ya esta al dia.
============================================================ */

const { PdfDoc } = require('./pdf');
const photoStages = require('./photo-stage');
const photoLog = require('./photo-log');
const listQuery = require('./list-query');
const orderHistory = require('../order-history/order-history.js');
let heicConvert = null;
try { heicConvert = require('heic-convert'); } catch (e) { heicConvert = null; }

/* opts.contact (CFO 07/12/2026, Company contact de Admin › Developer › Website phones): fn() -> { street, city, phone, email }
   o null (sincrono). Cambia la columna de GS Solutions de los 3 documentos; sin opts, null, o si truena: la de siempre. */
module.exports = function createOrderPdf(graph, opts) {
  const {
    ORDERS_FOLDER, ensureFolder, uploadFile, listChildren,
    findFolderByPrefix, driveItemByPath, downloadById,
    CLIENTS_LIST, SERVICE_ASSIGNMENTS_LIST, graphFetch, siteListPath
  } = graph;
  const FIELD_EMPLOYEES_LIST = graph.FIELD_EMPLOYEES_LIST || 'FieldEmployees';
  const SERVICES_CATALOG_LIST = graph.SERVICES_CATALOG_LIST || 'ServicesCatalog';
  const lq = listQuery(graph);

  /* Precios en el PDF (29/09/2026, dueño: el switch "Show prices" del
     cliente "debería de ocultar esa pieza de información de todas partes...
     para eso es ese switch"). Prendido: el PDF trae el precio de cada
     servicio y el total, con los MISMOS precios que ve en el portal
     (ServicesCatalog: Price = Level 1, Level2/3Price+Mode). Apagado: nada. */
  function levelPrices(f) {
    const base = f.Price;
    if (base == null || base === '' || isNaN(Number(base))) return null;
    const b = Number(base), out = { 'Level 1': b };
    [['Level2Price', 'Level2Mode', 'Level 2'], ['Level3Price', 'Level3Mode', 'Level 3']].forEach(([pk, mk, L]) => {
      const v = f[pk];
      if (v == null || v === '' || isNaN(Number(v))) { out[L] = b; return; }
      out[L] = Math.round((f[mk] === 'Dollar' ? b + Number(v) : b * (1 + Number(v) / 100)) * 100) / 100;
    });
    return out;
  }
  let _pricesCache = null, _pricesAt = 0;
  async function fetchCatalogPrices() {
    if (_pricesCache && Date.now() - _pricesAt < 5 * 60 * 1000) return _pricesCache;
    const map = {};
    let url = siteListPath(SERVICES_CATALOG_LIST) + '?$expand=fields&$top=200';
    while (url) {
      const data = await graphFetch(url);
      (data.value || []).forEach(it => { const f = it.fields || {}; const lp = f.SKU ? levelPrices(f) : null; if (lp) map[clean(f.SKU)] = lp; });
      url = data['@odata.nextLink'] || null;
    }
    _pricesCache = map; _pricesAt = Date.now();
    return map;
  }
  async function pricesFor(clientInfo) {
    if (!clientInfo || !clientInfo.showPrices) return null;
    try { return await fetchCatalogPrices(); } catch (e) { return null; }
  }
  function priceOf(s, prices) {
    const lp = prices && prices[clean(s.SubOption || s.subOption)];
    if (!lp) return null;
    const unit = lp[clean(s.Level || s.level)] != null ? lp[clean(s.Level || s.level)] : lp['Level 1'];
    const q = Number(s.Quantity != null ? s.Quantity : s.quantity);
    return Math.round(unit * (q > 0 ? q : 1) * 100) / 100;
  }
  function money(n) { return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }


  /* Misma carpeta que get-order-photos.js / get-my-gallery.js --
     TechPhotos/<ClientID> - <BusinessName>/<OrderID>/Photos/*.jpg */
  const PHOTOS_FOLDER = process.env.GRAPH_PHOTOS_FOLDER || 'TechPhotos';
  const MAX_COMPLETION_PHOTOS = 60;

  /* "Assign by service" (21/09/2026) -- estatus real por servicio para
     la tabla de Services y el resumen del Change History. Mismo
     arreglo puente de siempre para el OrderID sin indexar en
     SharePoint. Aislado (try/catch), no fatal -- si falla, el PDF se
     sigue generando normal, solo sin este detalle extra. */
  async function fetchServiceAssignments(orderId) {
    try {
      const filter = encodeURIComponent(`fields/OrderID eq '${orderId}'`);
      const url = siteListPath(SERVICE_ASSIGNMENTS_LIST) + `?$expand=fields&$top=200&$filter=${filter}`;
      const data = await graphFetch(url, { headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } });
      return (data.value || []).filter(it => it.fields).map(it => ({
        Category: it.fields.Category || '', ServiceName: it.fields.ServiceName || '',
        WorkStatus: it.fields.WorkStatus || 'Not Started'
      }));
    } catch (e) { return []; }
  }

  /* BUG REAL encontrado por el dueno probando Completacion (19/09/2026):
     las fotos no salian en el PDF, aunque el texto si. Causa: el input
     de camara de Tech (employee.html/supervisor.html) sube el archivo
     TAL CUAL sale del telefono, sin volver a codificarlo -- en iPhone,
     sin el ajuste "Most Compatible", eso es HEIC, no JPEG. El servidor
     (upload-photo.js) le pone extension .jpg y content-type image/jpeg
     de todos modos, asi que se ve bien en pantalla (Safari sabe abrir
     HEIC en un <img>) pero mi lector de JPEG a mano (jpegInfo) lo
     rechaza de inmediato -- no empieza con FFD8, cae en el placeholder
     gris silencioso. Se detecta por firma real (contenedor ISOBMFF
     "ftyp" + marca conocida de HEIC/HEIF) y se convierte a JPEG de
     verdad antes de intentar incrustarla. Si la conversion falla, esa
     foto se omite (nunca debe tumbar el documento completo). */
  function looksLikeHeic(buffer) {
    if (!buffer || buffer.length < 12) return false;
    if (buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
    const brand = buffer.toString('ascii', 8, 12).toLowerCase();
    return ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'].includes(brand);
  }

  /* Logo de marca de agua: mismo archivo que usa el nav (raiz del drive
     de SharePoint), cacheado por proceso para no pedirlo en cada PDF --
     si falla (no existe, sin permiso, lo que sea), el PDF se genera
     igual pero sin marca de agua; nunca debe tumbar la operacion. */
  let _logoCache = null;
  let _logoCacheAt = 0;
  const LOGO_CACHE_MS = 30 * 60 * 1000;

  async function fetchLogoBuffer() {
    if (_logoCache && (Date.now() - _logoCacheAt) < LOGO_CACHE_MS) return _logoCache;
    try {
      const item = await driveItemByPath('Logo.jpg');
      if (!item) return null;
      _logoCache = await downloadById(item.id);
      _logoCacheAt = Date.now();
      return _logoCache;
    } catch (e) {
      return null;
    }
  }

  /* ===== Utilidades de formato (todo en INGLES: es texto de la app) =====
     A peticion del dueño (19/09/2026): todas las fechas/horas del PDF
     (incluyendo "Issued" en el pie de pagina) deben verse en hora de
     Iowa, no UTC crudo.

     BUG REAL encontrado por el dueño (con la hora real -- "son las
     12:19 AM" contra "5:18 AM" en el PDF, 5 horas exactas de
     diferencia): la primera version de esto usaba Intl.DateTimeFormat
     con timeZone:'America/Chicago' -- en mi sandbox de pruebas SI
     convertia bien, pero el runtime de Node en Vercel no trae la base
     de datos de zonas horarias completa (ICU reducido, comun en
     runtimes serverless) -- ahi Intl con una zona por NOMBRE no
     convierte nada, sin error, se queda en UTC crudo. Nunca fallo en
     pruebas locales, solo en produccion.

     Arreglado calculando el horario de verano A MANO, sin depender de
     que el runtime tenga esos datos -- son 2 reglas fijas desde 2007 en
     EEUU: CDT (UTC-5) del segundo domingo de marzo al primer domingo de
     noviembre; CST (UTC-6) el resto del año. */

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* El dia (1-31) del N-esimo domingo de un mes dado (monthIndex 0-11). */
  function nthSundayUTC(year, monthIndex, n) {
    const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0=domingo
    const firstSunday = firstDay === 0 ? 1 : (8 - firstDay);
    return firstSunday + (n - 1) * 7;
  }

  /* Offset de Iowa contra UTC, en horas (negativo) -- -5 en horario de
     verano (CDT), -6 el resto del año (CST). El cambio siempre es a las
     2:00 AM hora local, que en UTC es 8:00 AM (saliendo de CST) o
     7:00 AM (saliendo de CDT). */
  function chicagoOffsetHours(utcDate) {
    const year = utcDate.getUTCFullYear();
    const dstStart = new Date(Date.UTC(year, 2, nthSundayUTC(year, 2, 2), 8, 0, 0));
    const dstEnd = new Date(Date.UTC(year, 10, nthSundayUTC(year, 10, 1), 7, 0, 0));
    return (utcDate >= dstStart && utcDate < dstEnd) ? -5 : -6;
  }

  function chicagoParts(d) {
    const shifted = new Date(d.getTime() + chicagoOffsetHours(d) * 3600000);
    let h = shifted.getUTCHours();
    const dayPeriod = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return {
      month: String(shifted.getUTCMonth() + 1),
      day: String(shifted.getUTCDate()),
      year: String(shifted.getUTCFullYear()),
      hour: String(h),
      minute: String(shifted.getUTCMinutes()).padStart(2, '0'),
      dayPeriod: dayPeriod
    };
  }

  function fmtDate(value) {
    if (!value) return '';
    /* Fechas SOLO-fecha (ej. "2026-09-19", sin hora -- EntryDate,
       DueDate, DispatchDate, etc.) se interpretan como medianoche UTC;
       convertir eso a hora de Iowa las correria un dia para atras (CDT/
       CST siempre estan detras de UTC). Se ancla al mediodia UTC para
       ese caso -- nunca cruza medianoche en Iowa, sea CDT o CST. Fechas
       que SI traen hora real (ChangeDate, createdDateTime, "Issued")
       se convierten tal cual, sin este ajuste. */
    const raw = String(value);
    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
    const d = new Date(isDateOnly ? raw + 'T12:00:00Z' : raw);
    if (isNaN(d.getTime())) return String(value);
    const p = chicagoParts(d);
    return MONTHS[parseInt(p.month, 10) - 1] + ' ' + p.day + ', ' + p.year;
  }

  function fmtDateTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    const p = chicagoParts(d);
    return fmtDate(value) + ' ' + p.hour + ':' + p.minute + ' ' + p.dayPeriod;
  }

  /* '06:00' (24h, como lo guarda EntryTime) -> '6:00 AM'. Mismo
     formateador que ya se agrego en gsocd-shared/order-history.js
     (fmtTime24), repetido aqui porque este archivo es Node, no
     navegador -- no puede requerir ese componente. */
  function fmtTime24(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return String(t || '');
    const h = parseInt(m[1], 10), min = m[2];
    const period = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + min + ' ' + period;
  }

  function clean(v) {
    return (v == null || v === '') ? '' : String(v).trim();
  }

  /* Catalogo nuevo: SubOption es el SKU interno (ej. "222-68"), nunca
     texto legible -- no se imprime tal cual. Si aplica un nivel (solo
     Janitorial), se muestra ese; si no, se deja en blanco. Ordenes
     viejas (antes de la migracion al catalogo nuevo) siguen con
     SubOption como texto legible -- esas se imprimen igual que siempre. */
  function isSkuFormat(sub) { return /^\d{3}-\d+$/.test(clean(sub)); }
  /* BUG REAL encontrado y arreglado (20/09/2026, reportado por el
     dueño): un servicio de cantidad (puertas, ventanas, persianas,
     etc.) siempre salia con un guion en el PDF -- solo revisaba Level,
     nunca Quantity. Mismo criterio que svcSubLabel() ya usa en
     customer.html/tracking.html/order-history.js. */
  function svcOptionLabel(s) {
    const sub = clean(s.SubOption);
    if (isSkuFormat(sub)) {
      const lvl = clean(s.Level);
      if (lvl) return lvl;
      const qty = clean(s.Quantity != null ? s.Quantity : s.quantity);
      return qty ? 'Qty: ' + qty : '-';
    }
    return sub || '-';
  }

  /* ===== Carpeta y nombre del archivo ===== */

  function folderName(clientId, businessName) {
    const base = clean(clientId) || 'UNKNOWN';
    const name = clean(businessName);
    /* SharePoint prohibe estos caracteres en nombres de carpeta, y que el
       nombre termine en punto (01/10/2026: "GS-1021 - INDIGO-Hunters Run
       Apts." -> "Invalid request" y la orden se quedo sin PDF). */
    const safe = name.replace(/[\\/:*?"<>|#%]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
    return safe ? base + ' - ' + safe : base;
  }

  /* Devuelve la ruta relativa de la carpeta de la orden, creandola si falta.
     Busca primero por prefijo "<ClientID> - " para reutilizar la existente. */
  async function ensureOrderFolder(clientId, businessName) {
    await ensureFolder(ORDERS_FOLDER);
    const prefix = clean(clientId) + ' - ';
    let existing = null;
    try {
      existing = await findFolderByPrefix(ORDERS_FOLDER, prefix);
    } catch (e) { existing = null; }
    if (!existing) {
      /* Puede que la carpeta se llame solo "<ClientID>" (sin nombre) */
      try {
        const bare = await driveItemByPath(ORDERS_FOLDER + '/' + clean(clientId));
        if (bare && bare.folder) return ORDERS_FOLDER + '/' + clean(clientId);
      } catch (e) { /* sigue */ }
    }
    const target = existing
      ? ORDERS_FOLDER + '/' + existing.name
      : ORDERS_FOLDER + '/' + folderName(clientId, businessName);
    await ensureFolder(target);
    return target;
  }

  /* Lista los PDF de esa orden que ya existen, ordenados por revision.
     kind es opcional: sin el, el patron es "<orderId>-rN.pdf" (el
     documento oficial de siempre); con kind (p.ej. 'completion' o
     'request'), el patron es "<orderId>-<kind>-rN.pdf" -- un tipo de
     documento nuevo, con su propia numeracion, en la MISMA carpeta. */
  async function existingRevisions(folderRelPath, orderId, kind) {
    let kids = [];
    try { kids = await listChildren(folderRelPath); } catch (e) { kids = []; }
    const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const suffix = kind ? '-' + esc(kind) : '';
    const re = new RegExp('^' + esc(orderId) + suffix + '-r(\\d+)\\.pdf$', 'i');
    return kids
      .filter(k => !k.isFolder && re.test(k.name))
      .map(k => ({ name: k.name, revision: parseInt(k.name.match(re)[1], 10), item: k }))
      .sort((a, b) => a.revision - b.revision);
  }

  /* El PDF mas reciente de una orden, o null. Lo usa el boton Print. */
  /* kind opcional (ver existingRevisions): sin el, el PDF oficial de
     siempre (<orderId>-rN.pdf); con 'completion' o 'request', el
     documento de ese tipo mas reciente en la misma carpeta. */
  async function latestOrderPdf(order, kind) {
    const clientId = clean(order.ClientID);
    const orderId = clean(order.OrderID);
    if (!clientId || !orderId) return null;
    const prefix = clientId + ' - ';
    let folder = null;
    try { folder = await findFolderByPrefix(ORDERS_FOLDER, prefix); } catch (e) { folder = null; }
    const folderPath = folder
      ? ORDERS_FOLDER + '/' + folder.name
      : ORDERS_FOLDER + '/' + clientId;
    const revs = await existingRevisions(folderPath, orderId, kind);
    if (!revs.length) return null;
    const last = revs[revs.length - 1];
    return {
      name: last.name,
      revision: last.revision,
      folderPath: folderPath,
      id: last.item.id,
      webUrl: last.item.webUrl || '',
      createdDateTime: last.item.createdDateTime || ''
    };
  }

  /* ===== Contenido del documento ===== */

  const DELAY_LABELS = {
    'Site not ready': 'The site was not ready for service at the scheduled time.',
    'Rescheduled by us': 'This order was rescheduled by GS Solutions.',
    'Rescheduled by client': 'This order was rescheduled at the client\'s request.',
    'Weather': 'Service was delayed by weather conditions.',
    'Other': 'This order was delayed.'
  };

  /* Avisos que llevan cargo extra: solo AVISO, el monto lo maneja la oficina */
  const FEE_REASONS = ['Site not ready', 'Rescheduled by client'];

  /* Info real de GS Solutions (gsocd.com/contact-us), para la columna a
     la derecha de "Client" en los 3 documentos -- a peticion del dueño.
     El correo es orders@gsocd.com (corregido por el dueño -- la pagina
     trae info@gsocd.com, pero ese no es el que se quiere aqui). */
  const GS_SOLUTIONS_LINES = [
    'GS Solutions',
    '1985 NW 94th St, Suite F',
    'Clive, IA 50325',
    '(515) 209-2204',
    'orders@gsocd.com'
  ];
  /* Lo que el portal pase en opts.contact; cada pedazo vacio o raro se queda con el de siempre. */
  function gsLines() {
    let c = null;
    try { c = opts && typeof opts.contact === 'function' ? opts.contact() : null; } catch (e) { c = null; }
    if (!c || typeof c !== 'object') return GS_SOLUTIONS_LINES;
    const v = (x, i) => { const t = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''; return t && t.length <= 120 ? t : GS_SOLUTIONS_LINES[i]; };
    return ['GS Solutions', v(c.street, 1), v(c.city, 2), v(c.phone, 3), v(c.email, 4)];
  }

  /* "Client" + la columna de GS Solutions a la derecha -- misma pieza
     para los 3 documentos (orden, completion, solicitud). includeContact
     es opcional porque solo el documento de la orden trae ese campo. */
  /* Busca el registro COMPLETO del cliente en la lista Clients, por
     ClientID -- a peticion del dueño (19/09/2026, con captura marcada
     y varios mensajes seguidos: "el nombre, direccion, telefono y
     contacto del cliente... esta vacio").

     BUG REAL encontrado revisando register-client.js linea por linea
     (el esquema real de Clients, con nombres de campo confusos):
       - Title        = nombre del NEGOCIO
       - ClientName   = nombre de la PERSONA de contacto (a pesar del
                         nombre del campo -- asi se decidio, no es que
                         yo lo haya inventado)
       - Contact      = EMAIL (no el nombre -- otro campo con nombre
                         enganoso)
       - Phone, Address, Suite, City, Zip = lo que dicen ser

     order.Contact (que es lo que yo leia antes para el nombre de la
     persona) NUNCA se escribe en NINGUN lado del sistema -- se
     confirmo buscando "Contact:" en submit-order.js, admin-update-
     order.js y admin-approve-order.js, cero resultados. Por eso
     siempre salia vacio, para CUALQUIER orden, sin excepcion -- no
     era un dato faltante de esa orden en particular, era un campo que
     nunca se llena.

     order.Address/City/Zip SI se copian a la orden en algunos flujos
     de submit-order.js, pero no en todos (depende del tipo de orden) --
     Clients es la fuente real y siempre disponible, asi que ahora se
     usa esa en vez de confiar en que la orden traiga su propia copia.

     Si el cliente no existe, o algun campo no esta guardado, esos
     campos regresan '' -- no truena, simplemente no se muestra eso de
     mas. NUNCA lanza hacia arriba (mismo patron que fetchLogoBuffer). */
  async function findClientInfo(clientId) {
    /* 'email' se lee del campo 'Contact' en Clients -- ahi es donde
       vive el correo de verdad (register-client.js: el parametro que
       llega como "contact" desde el formulario es el email, guardado
       tal cual en el campo Contact de SharePoint -- mismo nombre
       confuso que ya causo el bug del nombre de la persona, que ese
       SI vive en ClientName). */
    const empty = { name: '', phone: '', email: '', address: '', suite: '', city: '', zip: '' };
    if (!clientId) return empty;
    try {
      const filter = encodeURIComponent(`fields/ClientID eq '${clientId}'`);
      const data = await graphFetch(siteListPath(CLIENTS_LIST) + `?$expand=fields&$top=5&$filter=${filter}`);
      const item = (data.value || []).find(it => it.fields);
      if (!item) return empty;
      const f = item.fields;
      return {
        name: clean(f.ClientName),
        phone: clean(f.Phone),
        email: clean(f.Contact),
        address: clean(f.Address),
        suite: clean(f.Suite),
        city: clean(f.City),
        zip: clean(f.Zip),
        showPrices: f.ShowPrices === true || f.ShowPrices === 'true' || f.ShowPrices === 1 || f.ShowPrices === '1' || f.ShowPrices === 'Yes'
      };
    } catch (e) {
      return empty;
    }
  }

  /* Busca el telefono del tecnico asignado en FieldEmployees, cruzando
     por nombre completo -- mismo patron que ya usa findTechPhoneByName
     en admin.html (ahi cruza contra un cache en el navegador; aqui no
     hay cache, se pide fresco cada vez). El campo de la orden se llama
     'Supervisor' mismo que en el resto del sistema (asi vive en
     SharePoint) -- a peticion del dueño (19/09/2026: "no debe tener el
     nombre del supervisor, debe tener el nombre del tecnico asignado...
     y su telefono tambien") esto es conceptualmente el tecnico de campo
     asignado a hacer la limpieza, asi que en el documento se etiqueta
     'Technician', no 'Supervisor' -- el VALOR (order.Supervisor) es el
     mismo dato, solo cambia como se le llama en el papel. Si no se
     encuentra, o no tiene telefono guardado, regresa '' -- no truena. */
  async function findTechPhoneByName(fullName) {
    const name = clean(fullName).toLowerCase();
    if (!name) return '';
    try {
      const data = await graphFetch(siteListPath(FIELD_EMPLOYEES_LIST) + '?$expand=fields&$top=999');
      const item = (data.value || []).find(it => {
        const f = it.fields || {};
        return (clean(f.FirstName) + ' ' + clean(f.LastName)).trim().toLowerCase() === name;
      });
      return item ? clean(item.fields.Phone) : '';
    } catch (e) {
      return '';
    }
  }

  function renderClientSection(doc, order, includeContact) {
    const GRAY = [0.42, 0.42, 0.42];
    /* A peticion del dueño (19/09/2026, con captura marcada -- la
       flecha apuntaba de "Client ID: GS-1001" HACIA ARRIBA, al
       encabezado "CLIENT" mismo, no solo "mas arriba dentro del
       bloque" como lo entendi la primera vez): el ID va PEGADO al
       encabezado de la seccion ("CLIENT — GS-1001"), no como su propio
       renglon dentro del cuerpo. */
    doc.h2('Client' + (clean(order.ClientID) ? ' — ' + clean(order.ClientID) : ''));
    const startY = doc.y;
    /* A peticion del dueño (19/09/2026): mismo estilo que el bloque de
       GS Solutions al lado -- nombre del negocio en negritas como
       encabezado, y debajo lineas simples (sin "Business:"/"Address:"),
       en vez del formato anterior de una etiqueta por renglon.

       BUG REAL encontrado (19/09/2026, revisando register-client.js
       linea por linea): el nombre de la persona de contacto NUNCA vino
       de order.Contact -- ese campo nunca se escribe en ningun lado del
       sistema, siempre esta vacio. El nombre real vive en Clients,
       campo ClientName (nombre confuso, pero asi se decidio) --
       buscado por ClientID en generateAndSaveOrderPdf/Completion/
       RequestPdf, adjunto como order.ClientContactName antes de llegar
       aqui. Direccion: se prefiere la de la ORDEN (order.Address/City/
       Zip) si la tiene -- puede ser una propiedad especifica distinta
       a la direccion por defecto del cliente -- y solo si la orden no
       trae nada, cae de vuelta a la direccion del cliente en Clients
       (order.ClientAddress/City/Zip, mismo lookup). El telefono del
       cliente (campo 'Phone' en Clients) se pega junto al nombre del
       contacto, mismo patron "Nombre · Telefono" que ya se usa en
       otros lados de la app para el tecnico asignado. */
    /* Una sola fuente COMPLETA para la direccion (orden o cliente), no
       mezclar campos sueltos de las 2 -- si la orden trae algo de
       direccion propia, se usa esa completa; si no trae nada, se cae
       completa a la del cliente. */
    const orderHasAddr = clean(order.Address) || clean(order.City) || clean(order.Zip);
    const addrSrc = orderHasAddr
      ? { address: order.Address, suite: order.Suite, city: order.City, zip: order.Zip }
      : { address: order.ClientAddress, suite: order.ClientSuite, city: order.ClientCity, zip: order.ClientZip };
    const suite = clean(addrSrc.suite);
    const addrLine1 = [clean(addrSrc.address), suite ? 'Suite ' + suite : ''].filter(Boolean).join(', ');
    const addrLine2 = [clean(addrSrc.city), clean(addrSrc.zip)].filter(Boolean).join(', ');
    const contact = clean(order.Contact) || clean(order.ClientContactName);
    const phone = clean(order.ClientPhone);

    /* Client ID ya va en el encabezado de la seccion (arriba). El
       correo (order.ClientEmail, campo 'Contact' en Clients -- mismo
       nombre confuso que ya causo el bug del nombre de la persona) se
       agrega al final, como ya tiene GS Solutions. */
    const email = clean(order.ClientEmail);
    const lines = [clean(order.BusinessName) || clean(order.Title) || 'Client'];
    if (includeContact && contact) lines.push(contact + (phone ? ' · ' + phone : ''));
    if (addrLine1) lines.push(addrLine1);
    if (addrLine2) lines.push(addrLine2);
    if (includeContact && email) lines.push(email);
    lines.forEach((ln, i) => doc.text(ln, { size: 10, bold: i === 0 }));

    const leftEndY = doc.y;
    const rightEndY = doc.rightBlock(gsLines(), { startY, boldFirst: true, align: 'left' });
    doc.y = Math.min(leftEndY, rightEndY);
  }

  /* "Change History" (27/09/2026, dueño: "los mismos eventos para todos,
     cada quien ve lo de su rol"). Ya no tiene reglas propias: usa la
     MISMA pieza que el historial de la app (gsocd-shared/order-history,
     entriesPlain), asi el PDF dice exactamente lo que ve cada quien.
       - Documento de la orden y de completado: le llegan al cliente
         (y el mismo archivo lo abren Admin y Tech) -> reglas del cliente.
       - Documento de solicitud (Review): solo oficina -> todo. */
  function renderChangeHistory(doc, history, order, mode) {
    const GRAY = [0.42, 0.42, 0.42];
    order = order || {};
    doc.h2('Change History');
    const entries = orderHistory.entriesPlain(order.OrderID || '', history || [], {
      mode: mode || 'client', clientId: clean(order.ClientID), clientName: clean(order.BusinessName) || clean(order.ClientID),
      timeZone: 'America/Chicago'
    });
    if (!entries.length) {
      doc.text('No history recorded.', { size: 9.5, color: GRAY });
      return;
    }
    const rows = entries.map(e => [
      fmtDateTime(e.date),
      e.label,
      e.by,
      [e.note].concat(e.lines).filter(Boolean).join('\n')
    ]);
    doc.table(['Date', 'Event', 'By', 'Detail'], rows, [0.23, 0.17, 0.14, 0.46], { padY: 14 });
  }


  /* Tabla de "Services" completa -- misma pieza para el documento de la
     orden Y el de solicitud (Review). A peticion del dueño (19/09/2026,
     "pero sí está en el shared ¿verdad?" -- despues de que Review
     terminara con su propia estructura vieja, sin tabla de Services en
     absoluto, por no reusar esta logica). Muestra la lista ORIGINAL de
     la orden (el primer 'Services' del historial) MAS lo que se agrego
     despues, todo en UNA tabla -- un servicio quitado se queda con
     Result='Removed', uno agregado con Result='Added'. */
  function renderServicesTable(doc, order, services, history, serviceAssignments, prices) {
    const GRAY = [0.42, 0.42, 0.42];
    doc.h2('Services');
    /* Orden vieja (antes del 24/09/2026) con un paquete guardado como
       servicio: en la lista "original" el paquete se cambia por lo que
       incluia (Orders.PackageContents), para que no salga como un
       servicio quitado junto a sus propios servicios. */
    const originalServices = splitPackagesWithSnapshot(findOriginalServices(history) || services, order);
    if (!originalServices.length && !services.length) {
      doc.text('No services recorded on this order.', { size: 9.5, color: GRAY });
      return;
    }
    const orderStatus = clean(order.Status);
    const currentByKey = {};
    services.forEach(s => { currentByKey[serviceKey(s)] = s; });
    const originalByKey = {};
    originalServices.forEach(s => { originalByKey[serviceKey(s)] = s; });
    /* "Assign by service" -- estatus real por servicio (Not started/
       Scheduled/Pending office confirmation/Completed), en vez del
       estatus de TODA la orden (que en este modelo siempre dice lo
       mismo para todos, sin importar en que va cada uno de verdad). */
    const isAssignByService = order.AssignByService === true || order.AssignByService === 'true';
    const svcAssignByKey = {};
    (serviceAssignments || []).forEach(a => { svcAssignByKey[a.Category + '|' + a.ServiceName] = a; });

    /* BUG REAL encontrado con una orden real (GS-1032-1001, 20/09/2026,
       confirmado con el dueño): un servicio agregado durante la orden
       (via Services Updated, Change Requested, etc.) se quedaba con
       Result='Added' PARA SIEMPRE, incluso despues de que la orden se
       completara -- 'Added' se checaba ANTES que Completed/Cancelled,
       asi que esos 2 nunca se alcanzaban para un servicio que no estaba
       en la lista original. Primer arreglo (20/09/2026): el estatus
       FINAL de la orden (o NotCompleted) siempre gana sin importar si
       el servicio es original o se agrego despues.

       SEGUNDO ARREGLO, mismo dia, reportado por el dueno con una orden
       real (GS-1001-1002): 'Added' TAMBIEN se quedaba de mas mientras
       la orden seguia activa (Assigned/Scheduled) -- un carpet shampoo
       agregado y YA aplicado (la orden ya paso por Mark as Seen/
       Reassign) seguia diciendo "Added" en vez de "Scheduled" como los
       demas servicios, aunque ya no hubiera nada pendiente. Confirmado
       con el dueno: 'Added' no debe verse en esta tabla en NINGUN caso
       -- ya queda registrado en Change History ("Services Updated:
       Added ..."), no hace falta repetirlo aqui. Un servicio agregado
       que ya esta en la lista real de la orden se trata IGUAL que uno
       original: sigue el mismo estatus (Scheduled/Completed/Cancelled/
       NOT COMPLETED) que todos los demas. */
    const rowFor = s => {
      const key = serviceKey(s);
      const live = currentByKey[key];
      let status;
      if (!live) {
        status = 'Removed';
      } else if (String(live.NotCompleted) === 'true' || live.NotCompleted === true) {
        status = 'NOT COMPLETED';
        const why = clean(live.NotCompletedReason);
        if (why) status += ' - ' + why;
      } else if (orderStatus === 'Cancelled') {
        status = 'Cancelled';
      } else if (isAssignByService) {
        /* BUG REAL reportado por el dueño con una orden real
           (GS-1032-1005): los 2 servicios se veian "Scheduled" por
           igual aunque uno YA estaba Completed de verdad -- este
           bloque nunca revisaba ServiceAssignments para nada. */
        const a = svcAssignByKey[clean(s.Category) + '|' + clean(s.ServiceName)];
        if (a && a.WorkStatus === 'Completed') status = 'Completed';
        else if (a && a.WorkStatus === 'Pending Review') status = 'Pending office confirmation';
        else if (a) status = 'Scheduled';
        else status = 'Not started';
      } else if (orderStatus === 'Completed') {
        status = 'Completed';
      } else {
        status = 'Scheduled';
      }
      const row = [clean(s.Category), clean(s.ServiceName), svcOptionLabel(s), status];
      if (prices) {
        /* El precio es el del servicio como esta HOY en la orden (live). */
        const amt = live ? priceOf(live, prices) : null;
        row.push(amt == null ? '-' : money(amt));
        if (amt != null && status !== 'Removed' && status !== 'Cancelled') total += amt;
      }
      return row;
    };

    let total = 0;
    const addedSince = services.filter(s => !originalByKey[serviceKey(s)]);
    const rows = originalServices.map(rowFor).concat(addedSince.map(rowFor));
    const priced = prices && rows.some(r => r[4] && r[4] !== '-');
    if (priced) {
      doc.table(['Category', 'Service', 'Option', 'Result', 'Price'], rows, [0.17, 0.23, 0.2, 0.26, 0.14]);
      doc.gap(4);
      doc.text('Estimated total: ' + money(total), { size: 10, bold: true });
    } else {
      doc.table(['Category', 'Service', 'Option', 'Result'], rows.map(r => r.slice(0, 4)),
        [0.19, 0.25, 0.22, 0.34]);
    }
  }

  /* Numero del estimado de QuickBooks de la orden (29/09/2026, dueño): el
     mas reciente del historial ("QuickBooks Estimate Created", Notes
     "Estimate 1025 created in QuickBooks."). Vacio si nunca tuvo. */
  function estimateNumberOf(history) {
    let best = null;
    (history || []).forEach(h => {
      if (!h || h.ChangeType !== 'QuickBooks Estimate Created') return;
      const m = String(h.Notes || '').match(/^Estimate (\S+)/);
      if (m && (!best || new Date(h.ChangeDate || 0) >= new Date(best.date || 0))) best = { num: m[1], date: h.ChangeDate };
    });
    return best ? best.num : '';
  }

  function buildOrderPdf(data) {
    const order = data.order || {};
    const services = data.services || [];
    const history = data.history || [];
    const photos = data.photos || [];
    const revision = data.revision || 1;
    const orderId = clean(order.OrderID) || 'ORDER';

    const doc = new PdfDoc();
    if (data.logoBuffer) doc.setWatermark(data.logoBuffer);
    const GRAY = [0.42, 0.42, 0.42];

    /* --- Encabezado ---
       A peticion del dueño (19/09/2026, con captura marcada): la linea
       de "Revision N | Issued [fecha]" ya no va aqui debajo del titulo
       -- se mueve a las esquinas inferiores del pie de pagina (ver
       doc.end() al final de esta funcion). */
    doc.h1('Service Order ' + orderId);
    doc.gap(4);
    doc.rule([0.788, 0.659, 0.298], 1.4);

    /* --- Cliente --- */
    renderClientSection(doc, order, true);

    /* --- Orden ---
       A peticion del dueño (19/09/2026): 2 columnas, pero agrupadas de
       verdad por tema -- no solo alternando parejas en el orden que
       llegan. Izquierda: datos del LUGAR (division, unidad, condicion).
       Derecha: datos del SERVICIO (estatus, tecnico/supervisor, fechas,
       ventana de horario). */
    doc.h2('Order Details');
    const unit = [
      clean(order.BuildingNumber) ? 'Building ' + clean(order.BuildingNumber) : '',
      clean(order.UnitNumber) ? 'Unit ' + clean(order.UnitNumber) : '',
      clean(order.Bedrooms) ? clean(order.Bedrooms) + ' bed' : '',
      clean(order.Bathrooms) ? clean(order.Bathrooms) + ' bath' : ''
    ].filter(Boolean).join('   ');
    doc.kv2colGroups(
      [
        ['Division', clean(order.Division)],
        ['Unit', unit],
        ['Dirt Level', clean(order.DirtLevel)]
      ].filter(p => p[0] !== 'Unit' || unit),
      [
        ['Status', clean(order.Status)],
        ['QuickBooks Estimate', estimateNumberOf(history)],
        /* A peticion del dueño (19/09/2026: "no debe tener el nombre
           del supervisor, debe tener el nombre del tecnico asignado a
           hacer la limpieza y su telefono tambien") -- el campo de
           SharePoint se sigue llamando 'Supervisor' (mismo dato de
           siempre), pero en el papel se etiqueta 'Technician' -- es
           conceptualmente el tecnico de campo asignado. El telefono
           (buscado en FieldEmployees por findTechPhoneByName, en
           generateAndSaveOrderPdf) se pega igual que el del cliente. */
        ['Technician', clean(order.Supervisor) + (clean(order.TechnicianPhone) ? ' · ' + clean(order.TechnicianPhone) : '')],
        /* A peticion del dueño (19/09/2026): SOLO la fecha del servicio
           (DispatchDate) -- ya no Submitted/Entry Date/Due Date. Si la
           orden no tiene DispatchDate, el campo se queda vacio ('-',
           mismo comportamiento que ya tenia kv2col para cualquier valor
           ausente) -- sin caer a ninguna otra fecha en su lugar. */
        ['Service Date', fmtDate(order.DispatchDate)],
        /* Visita recurrente: solo la hora de inicio (dueña 18/10/2026). */
        [/^\s*\d{1,2}:\d{2}\s*(AM|PM)\s*$/i.test(clean(order.ServiceWindow)) ? 'Start Time' : 'Service Window', clean(order.ServiceWindow)]
      ].filter(p => p[0] !== 'QuickBooks Estimate' || p[1])
    );

    renderServicesTable(doc, order, services, history, data.serviceAssignments, data.prices);

    /* --- Fotos --- (a peticion del dueño, 19/09/2026: "si le pusiste
       que las que tengan foto tambien impriman las fotos, eso debe ser
       en cualquier orden en cualquier estatus, no solo en el de
       history") -- antes las fotos SOLO salian en el documento de
       Completion (buildCompletionPdf), que solo se genera cuando el
       estatus ya es Completed. Una orden que apenas va a la mitad
       (Assigned, por ejemplo) pero que ya tiene fotos subidas se
       quedaba sin mostrarlas para nada en el documento normal. Aqui SI
       se salta la seccion por completo cuando no hay ninguna foto --
       a diferencia de Completion (donde "sin fotos" es informacion en
       si misma, porque el trabajo ya se dio por terminado), en una
       orden a medias no tener fotos todavia es el estado normal, no
       vale la pena un renglon de "No photos" para eso. */
    renderPhotoSections(doc, photos);

    /* --- Retraso / cargo extra (solo aviso) --- */
    const delayType = clean(order.DelayReasonType);
    if (delayType) {
      doc.h2('Delay Notice');
      const parts = [DELAY_LABELS[delayType] || ('Delay reason: ' + delayType)];
      const notes = clean(order.DelayReasonNotes);
      if (notes) parts.push(notes);
      if (FEE_REASONS.indexOf(delayType) !== -1) {
        parts.push('An additional fee may apply to this order. Please contact our office '
          + 'to review the details before the next scheduled visit.');
        doc.notice('An additional fee may apply.', parts.join(' '));
      } else {
        doc.notice(delayType, parts.join(' '));
      }
    }

    /* --- Notas --- */
    if (clean(order.Notes)) {
      doc.h2('Notes');
      doc.text(clean(order.Notes), { size: 9.5 });
    }

    /* --- Historial: nada se pierde a proposito, EXCEPTO ruido puramente
       operativo. A peticion del dueño (19/09/2026, con captura marcada):
         - "Document Generated" (y los mismos que ya oculta SIEMPRE el
           componente de historial de la app -- gsocd-shared/order-
           history: "Document Failed", "Archived", "Batch Created") --
           nunca aportan nada a "que paso con la orden" en el documento
           impreso, tengan o no detalle. Antes SI se imprimian aqui
           (unica diferencia real contra la app, que ya los escondia).
         - "Order Assigned"/"Order Approved"/"Change Rejected"/"Change
           Request Cancelled"/"Materials Ready Seen"/"Completed"
           (los ultimos 4, agregados con otra captura marcada) -- estos
           SOLO se saltan cuando no traen ningun detalle real que
           mostrar (puro marcador interno, sin informacion propia -- el
           Status actual ya se ve arriba, en Order Details). Si SI traen
           detalle real (ej. una nota personalizada de rechazo, o un
           cambio de servicios real paso justo en ese mismo evento), se
           quedan igual que siempre -- no se descartan por su tipo, se
           descartan por venir vacios. */
    renderChangeHistory(doc, history, order, 'client');

    return doc.end(
      'GS Solutions   |   ' + orderId + '   |   Revision ' + revision,
      'Issued ' + fmtDateTime(new Date().toISOString())
    );
  }

  function parseServicesPayload(value) {
    const raw = clean(value);
    const body = raw.indexOf('SERVICES:') === 0 ? raw.slice('SERVICES:'.length) : raw;
    try {
      const obj = JSON.parse(body);
      if (Array.isArray(obj)) return { services: obj };
      return obj || {};
    } catch (e) { return null; }
  }

  function serviceKey(s) {
    return clean(s.Category || s.category) + '|' + clean(s.ServiceName || s.service || s.name);
  }

  /* Mismo criterio que svcOptionLabel() -- ver su comentario arriba. */
  function serviceLabel(s) {
    const name = clean(s.ServiceName || s.service || s.name);
    const sub = clean(s.SubOption || s.subOption || s.option);
    let opt = '';
    if (isSkuFormat(sub)) {
      opt = clean(s.Level || s.level);
      if (!opt) {
        const qty = clean(s.Quantity != null ? s.Quantity : s.quantity);
        if (qty) opt = 'Qty: ' + qty;
      }
    } else {
      opt = sub;
    }
    return opt ? name + ' (' + opt + ')' : name;
  }

  /* Reconstruye la lista ORIGINAL de servicios de la orden a partir del
     historial -- el renglon MAS ANTIGUO (por fecha) cuyo NewValue sea
     un snapshot valido de servicios ("SERVICES:{...}" o JSON crudo).

     BUG REAL arreglado (19/09/2026, reportado por el dueño: "una vez
     aprobado el servicio, aparece en el historial y en los servicios
     como un servicio integro, lo que queda de que se agrego es en el
     historial" -- un servicio agregado en el PRIMER cambio de la orden
     se veia como si siempre hubiera sido parte de la orden original).
     La version anterior filtraba por FieldChanged==='Services', pero el
     renglon de CREACION de la orden (submit-order.js) nunca usa esa
     etiqueta -- usa FieldChanged='Office Order' (o vacio), aunque su
     NewValue SI trae el snapshot real de servicios con los que se creo
     la orden. Con el filtro viejo, esa primera fila se saltaba por
     completo y "original" terminaba siendo el primer CAMBIO real
     (FieldChanged='Services', escrito por admin-update-order.js al
     aprobar/editar) -- que ya incluye lo agregado en ese primer cambio,
     asi que se veia integrado como si siempre hubiera estado ahi. Ya no
     se filtra por FieldChanged en absoluto -- cualquier renglon, sea
     cual sea su etiqueta, cuenta si su NewValue parsea como una lista
     de servicios valida (todo snapshot "SERVICES:" en el sistema
     siempre es la lista COMPLETA en ese momento, nunca un delta parcial,
     asi que el mas antiguo de todos es de verdad el original). Si no
     hay ningun snapshot parseable en el historial (ordenes muy viejas,
     o algun caso raro), regresa null -- el llamador entonces usa la
     lista actual tal cual, sin marcar nada como agregado/quitado. */
  function splitPackagesWithSnapshot(list, order) {
    let snap = {};
    try { snap = JSON.parse((order && order.PackageContents) || '{}') || {}; } catch (e) { snap = {}; }
    if (!Object.keys(snap).length) return list;
    const out = [], seen = {};
    (list || []).forEach(s => {
      const items = snap[String(s.SubOption || '').trim()];
      if (!Array.isArray(items) || !items.length) { out.push(s); return; }
      items.forEach(x => {
        if (!x || !x.sku || seen[x.sku]) return;
        seen[x.sku] = 1;
        out.push({ Category: s.Category || '', ServiceName: x.serviceName || x.sku, SubOption: x.sku, Division: s.Division || '', Level: x.level || '' });
      });
    });
    return out;
  }

  function findOriginalServices(history) {
    const svcEntries = (history || [])
      .map(h => ({
        date: h.ChangeDate || h.createdDateTime || '',
        payload: parseServicesPayload(h.NewValue)
      }))
      .filter(e => e.payload && Array.isArray(e.payload.services) && e.payload.services.length);
    if (!svcEntries.length) return null;
    svcEntries.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return svcEntries[0].payload.services;
  }

  /* Arreglo de lineas, una por cambio (Added/Removed/nivel/Dirt Level) --
     version "de lista" para donde el detalle se ve mejor como varios
     renglones (Change History) en vez de un parrafo largo. */
  function serviceDiffLines(oldValue, newValue) {
    const before = parseServicesPayload(oldValue);
    const after = parseServicesPayload(newValue);
    if (!before || !after) return [];
    const a = (before.services || []), b = (after.services || []);
    const mapA = {}, mapB = {};
    a.forEach(s => { mapA[serviceKey(s)] = s; });
    b.forEach(s => { mapB[serviceKey(s)] = s; });
    const lines = [];
    Object.keys(mapB).forEach(k => {
      if (!mapA[k]) lines.push('Added: ' + serviceLabel(mapB[k]));
      else {
        /* BUG REAL arreglado (20/09/2026, ver el comentario completo en
           svcOptionLabel arriba): esta comparacion solo revisaba Level
           -- un cambio de SOLO cantidad (ej. puertas de 4 a 6) nunca
           aparecia en el 'Change History' del PDF. */
        const subA = clean(mapA[k].SubOption || mapA[k].subOption || mapA[k].option);
        const subB = clean(mapB[k].SubOption || mapB[k].subOption || mapB[k].option);
        const optOf = (sub, s) => {
          if (!isSkuFormat(sub)) return sub;
          const lvl = clean(s.Level || s.level);
          if (lvl) return lvl;
          const qty = clean(s.Quantity != null ? s.Quantity : s.quantity);
          return qty ? 'Qty: ' + qty : '';
        };
        const o = optOf(subA, mapA[k]);
        const n = optOf(subB, mapB[k]);
        if (o !== n) lines.push(serviceLabel(mapB[k]).replace(/\s*\(.*\)$/, '') + ': '
          + (o || '(none)') + ' -> ' + (n || '(none)'));
      }
    });
    Object.keys(mapA).forEach(k => {
      if (!mapB[k]) lines.push('Removed: ' + serviceLabel(mapA[k]));
    });
    const dOld = clean(before.dirtLevel), dNew = clean(after.dirtLevel);
    if (dOld !== dNew && (dOld || dNew)) {
      lines.push('Dirt Level: ' + (dOld || '(empty)') + ' -> ' + (dNew || '(empty)'));
    }
    return lines;
  }

  /* Mismo resultado que serviceDiffLines, unido en un solo parrafo --
     para donde ya se usaba asi (ej. "Requested change" del documento
     de Solicitud, que solo describe UN cambio a la vez). */
  function serviceDiffText(oldValue, newValue) {
    return serviceDiffLines(oldValue, newValue).join('; ');
  }

  /* ===== Fotos de la orden (para el documento de Completacion) ===== */

  /* Descarga todas las fotos de una orden como buffers listos para
     incrustar en el PDF. Misma ruta que get-order-photos.js. Una foto
     individual que no se puede bajar se omite -- nunca debe tumbar el
     documento completo por una sola foto corrupta o borrada a medias. */
  /* 27/09/2026 (duenno: "las fotos de la inspeccion son del antes y las
     fotos del tecnico son despues"): de quien es cada foto sale del nombre
     del archivo -- insp- (Tech durante Inspection), client-/svc- (el
     cliente desde Orders), lo demas es del tecnico trabajando. Antes las
     del cliente caian en "Work photos -- after". */
  /* 13/10/2026 (dueño: "debe ir por fecha"): antes del dia del servicio =
     antes; el dia del servicio o despues = despues (lib/photo-stage). Sin
     orden (llamadas viejas) se queda el criterio del nombre. */
  function photoStage(name, order, createdAt, firstScheduled) {
    if (order) return photoStages.stageOf(name, order, { createdAt, firstScheduled });
    const n = String(name || '');
    if (/^insp-/i.test(n)) return 'inspection';
    if (/^(client|svc)-/i.test(n)) return 'client';
    return 'work';
  }

  /* Las secciones de fotos, iguales en todos los documentos: antes
     (inspeccion), despues (tecnico) y las del cliente aparte. En
     Completion (opts.completion) "sin fotos del trabajo" se dice; en los
     demas, una seccion sin fotos no sale. */
  function renderPhotoSections(doc, photos, opts) {
    opts = opts || {};
    const GRAY = [0.42, 0.42, 0.42];
    const before = photos.filter(p => p.stage === 'inspection');
    const after = photos.filter(p => p.stage === 'work');
    const client = photos.filter(p => p.stage === 'client');
    /* El titulo nunca se queda solo al pie de la pagina: si no cabe el
       titulo + la primera fila de fotos, los dos pasan a la siguiente. */
    const keepWithRow = () => doc._need(230);
    if (before.length) {
      keepWithRow();
      doc.h2('Photos — before (' + before.length + ')');
      doc.photoGrid(before, { cols: 3, cellH: 165 });
    }
    if (after.length || opts.completion) {
      if (after.length) keepWithRow();
      doc.h2((before.length ? 'Photos — after' : 'Work photos') + (after.length ? ' (' + after.length + ')' : ''));
      if (after.length) doc.photoGrid(after, { cols: 3, cellH: 165 });
      else doc.text('No work photos were taken on this order.', { size: 9.5, color: GRAY });
    }
    if (client.length) {
      keepWithRow();
      doc.h2('Photos from the client (' + client.length + ')');
      doc.photoGrid(client, { cols: 3, cellH: 165 });
    }
  }

  /* Primer dia programado (Scheduling.AssignedDate / ServiceAssignments.
     ScheduledDate) de una orden sin DispatchDate (por servicio), para
     separar antes/despues por fecha. No fatal: '' si falla. */
  async function firstScheduledDay(orderId) {
    const filter = encodeURIComponent(`fields/OrderID eq '${orderId}'`);
    const opts = { headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } };
    const rows = async (list) => {
      try { return (await graphFetch(siteListPath(list) + `?$expand=fields&$top=200&$filter=${filter}`, opts)).value || []; }
      catch (e) { return []; }
    };
    const [sched, sa] = await Promise.all([rows('Scheduling'), rows(SERVICE_ASSIGNMENTS_LIST)]);
    return photoStages.firstDay(sched.map(r => (r.fields || {}).AssignedDate)
      .concat(sa.map(r => (r.fields || {}).ScheduledDate)));
  }

  async function fetchOrderPhotoBuffers(order) {
    const clientId = clean(order.ClientID);
    const orderId = clean(order.OrderID);
    if (!clientId || !orderId) return [];
    const firstScheduled = order.DispatchDate ? '' : await firstScheduledDay(orderId);
    const clientLabel = (clientId + ' - ' + clean(order.BusinessName || order.Title))
      .replace(/[\\/:*?"<>|]/g, '').trim().replace(/[.\s]+$/, '') || orderId;
    const folderPath = PHOTOS_FOLDER + '/' + clientLabel + '/' + orderId + '/Photos';
    let kids = [];
    try { kids = await listChildren(folderPath); } catch (e) { kids = []; }
    /* 25/09/2026: solo imagenes. Antes bajaba TODO lo de la carpeta,
       videos incluidos (MB y MB) -- con un video la funcion se pasaba de
       tiempo y el Print de Completed daba error. Los videos se ven en la
       galeria, no caben en un PDF. */
    const isImage = n => /\.(jpe?g|png|heic|heif)$/i.test(n || '');
    const files = kids.filter(k => k.isFile && isImage(k.name) && !(k.size > 15 * 1024 * 1024))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_COMPLETION_PHOTOS);
    /* Quien tomo cada foto (dueño 13/10/2026: "ponlo en el PDF también"),
       abajo de la foto: el tecnico por su nombre (el PDF ya trae el del
       tecnico), "Client" o "Office" (los nombres de la oficina no salen al
       cliente). Sin registro (fotos viejas), no se pone nada. */
    let byFile = {}, techNames = {};
    try {
      [byFile, techNames] = await Promise.all([
        photoLog.takenByMap(lq, files.map(f => f.name)),
        lq.fetchAllCached(graph.TECHS_LIST || 'Techs').then(rows => {
          const m = {};
          rows.forEach(t => { if (t.fields) m[t.id] = (String(t.fields.FirstName || '') + ' ' + String(t.fields.LastName || '')).trim(); });
          return m;
        })
      ]);
    } catch (e) { byFile = {}; techNames = {}; }
    const out = [];
    for (const f of files) {
      try {
        let buffer = await downloadById(f.id);
        if (looksLikeHeic(buffer)) {
          try {
            if (!heicConvert) continue; /* sin el convertidor instalado, la foto HEIC se omite */
            buffer = await heicConvert({ buffer, format: 'JPEG', quality: 0.85 });
          } catch (convErr) { continue; /* no se pudo convertir: se omite esta foto */ }
        }
        const who = photoLog.labelOf(byFile[f.name], f.name, techNames);
        out.push({ buffer, caption: f.name, by: who ? 'Taken by ' + who : '', stage: photoStage(f.name, order, f.createdDateTime, firstScheduled) });
      } catch (e) { /* una foto que no baja se omite */ }
    }
    return out;
  }

  /* ===== Documento de Completacion (con fotos) ===== */

  function buildCompletionPdf(data) {
    const order = data.order || {};
    const services = data.services || [];
    const history = data.history || [];
    const photos = data.photos || [];
    const revision = data.revision || 1;
    const orderId = clean(order.OrderID) || 'ORDER';

    const doc = new PdfDoc();
    if (data.logoBuffer) doc.setWatermark(data.logoBuffer);
    const GRAY = [0.42, 0.42, 0.42];

    /* A peticion del dueño (19/09/2026, con captura marcada): la linea
       de "Completion record N | Issued [fecha]" ya no va aqui debajo
       del titulo -- se mueve a las esquinas inferiores del pie de
       pagina (ver doc.end() al final de esta funcion). */
    doc.h1('Order Completed — ' + orderId);
    doc.gap(4);
    doc.rule([0.788, 0.659, 0.298], 1.4);

    /* A peticion del dueño (19/09/2026, con captura marcada: "toda esa
       informacion se debe popular en cualquier PDF que vayas a imprimir
       al dar clic en Print, desde cualquier lado -- lo que va a cambiar
       es el estatus, dependiendo desde donde se haga clic"):
       includeContact=true -- antes era false, por eso el Contact (y su
       telefono) nunca salian aqui, sin importar que si estuvieran
       guardados. */
    renderClientSection(doc, order, true);

    doc.h2('Completion');
    doc.kv2col([
      ['Completed by', clean(data.completedBy)],
      ['Completed on', fmtDateTime(data.completedAt || new Date().toISOString())],
      ['Technician', clean(order.Supervisor) + (clean(order.TechnicianPhone) ? ' · ' + clean(order.TechnicianPhone) : '')],
      ['Service Date', fmtDate(order.DispatchDate)],
      ['QuickBooks Estimate', estimateNumberOf(data.history)]
    ].filter(p => p[0] !== 'QuickBooks Estimate' || p[1]));

    /* Services y Change History unificados con el resto de los
       documentos (renderServicesTable/renderChangeHistory, compartidas)
       -- antes esta funcion tenia su propia logica de Services aparte
       (sin original/Added/Removed) y ni siquiera tenia Change History. */
    renderServicesTable(doc, order, services, history, data.serviceAssignments, data.prices);

    /* Antes / despues (25/09/2026): si hubo inspeccion, sus fotos van en
       su propia seccion antes de las del trabajo. */
    renderPhotoSections(doc, photos, { completion: true });

    renderChangeHistory(doc, history, order, 'client');

    return doc.end(
      'GS Solutions   |   ' + orderId + '   |   Completion ' + revision,
      'Issued ' + fmtDateTime(new Date().toISOString())
    );
  }

  /* Punto de entrada: genera el documento de Completacion (con fotos),
     lo guarda en la MISMA carpeta que el resto de los PDF de la orden
     (patron "<orderId>-completion-rN.pdf", nunca se sobreescribe), y
     regresa el resultado. NUNCA lanza hacia arriba -- si falla, la
     orden ya se guardo como Completed y esa operacion no se debe
     perder por un problema al generar el documento. */
  async function generateAndSaveCompletionPdf(data) {
    const order = (data && data.order) || {};
    const orderId = clean(order.OrderID);
    const clientId = clean(order.ClientID);
    if (!orderId || !clientId) {
      return { ok: false, error: 'Missing OrderID or ClientID' };
    }
    try {
      const folderPath = await ensureOrderFolder(clientId, order.BusinessName || order.Title);
      const revs = await existingRevisions(folderPath, orderId, 'completion');
      const revision = (revs.length ? revs[revs.length - 1].revision : 0) + 1;
      const fileName = orderId + '-completion-r' + revision + '.pdf';
      const isAssignByService = order.AssignByService === true || order.AssignByService === 'true';
      const [logoBuffer, photos, clientInfo, techPhone, serviceAssignments] = await Promise.all([
        fetchLogoBuffer(),
        fetchOrderPhotoBuffers(order),
        findClientInfo(clientId),
        findTechPhoneByName(order.Supervisor),
        isAssignByService ? fetchServiceAssignments(orderId) : Promise.resolve([])
      ]);
      const prices = await pricesFor(clientInfo);
      const buffer = buildCompletionPdf(Object.assign({}, data, {
        order: Object.assign({}, order, {
          ClientPhone: clientInfo.phone, ClientContactName: clientInfo.name, ClientEmail: clientInfo.email,
          ClientAddress: clientInfo.address, ClientSuite: clientInfo.suite,
          ClientCity: clientInfo.city, ClientZip: clientInfo.zip,
          TechnicianPhone: techPhone
        }),
        revision: revision, logoBuffer: logoBuffer, photos: photos, serviceAssignments: serviceAssignments, prices: prices
      }));
      const uploaded = await uploadFile(folderPath, fileName, buffer, 'application/pdf');
      return {
        ok: true, fileName, revision, folderPath, buffer,
        webUrl: uploaded.webUrl || '', id: uploaded.id, photoCount: photos.length
      };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  /* ===== Documento de Solicitud (constancia de lo pedido en Review) ===== */

  function buildRequestPdf(data) {
    const order = data.order || {};
    const req = data.request || {};
    const history = data.history || [];
    const services = data.services || [];
    const photos = data.photos || [];
    const revision = data.revision || 1;
    const orderId = clean(order.OrderID) || 'ORDER';
    const isCancel = clean(req.ChangeType) === 'Cancellation Requested';
    const kindLabel = isCancel ? 'Cancellation Request' : 'Change Request';

    const doc = new PdfDoc();
    if (data.logoBuffer) doc.setWatermark(data.logoBuffer);

    /* A peticion del dueño (19/09/2026, con captura marcada): la linea
       de "Request record N | Issued [fecha]" ya no va aqui debajo del
       titulo -- se mueve a las esquinas inferiores del pie de pagina
       (ver doc.end() al final de esta funcion). */
    doc.h1(kindLabel + ' — ' + orderId);
    doc.gap(4);
    doc.rule([0.788, 0.659, 0.298], 1.4);

    /* A peticion del dueño (19/09/2026, con captura marcada): toda la
       informacion debe salir en CUALQUIER documento que se imprima --
       includeContact=true, igual que en buildOrderPdf/buildCompletionPdf. */
    renderClientSection(doc, order, true);

    /* A peticion del dueño (19/09/2026: "¿pero sí está en el shared,
       verdad?" -- tras encontrar que este documento tenia su propia
       estructura vieja, sin tabla de Services en absoluto): misma
       forma que el documento de la orden -- Order Details en 2
       columnas (lugar / quien y cuando pidio el cambio), tabla de
       Services compartida (renderServicesTable), Change History
       compartido (renderChangeHistory). Ya no hay secciones
       "Request"/"Requested change"/"Order at the time of this
       request" por separado -- ese detalle ya vive en la tabla de
       Services (que cambio) y en Change History (quien, cuando, que). */
    const unit = [
      clean(order.BuildingNumber) ? 'Building ' + clean(order.BuildingNumber) : '',
      clean(order.UnitNumber) ? 'Unit ' + clean(order.UnitNumber) : '',
      clean(order.Bedrooms) ? clean(order.Bedrooms) + ' bed' : '',
      clean(order.Bathrooms) ? clean(order.Bathrooms) + ' bath' : ''
    ].filter(Boolean).join('   ');
    doc.h2('Order Details');
    doc.kv2colGroups(
      [
        ['Division', clean(order.Division)],
        ['Unit', unit],
        ['Dirt Level', clean(order.DirtLevel)]
      ].filter(p => p[0] !== 'Unit' || unit),
      [
        ['Status', clean(order.Status)],
        ['Technician', clean(order.Supervisor) + (clean(order.TechnicianPhone) ? ' · ' + clean(order.TechnicianPhone) : '')],
        ['Requested by', clean(req.ChangedBy) || (data.origin === 'office' ? 'GS Solutions staff' : 'Client')],
        ['Requested on', fmtDateTime(req.ChangeDate)]
      ]
    );

    if (isCancel) {
      doc.gap(4);
      doc.text('The client requested this order be cancelled.', { size: 9.5 });
    }

    renderServicesTable(doc, order, services, history, data.serviceAssignments, data.prices);

    renderPhotoSections(doc, photos);

    renderChangeHistory(doc, history, order, 'staff');

    return doc.end(
      'GS Solutions   |   ' + orderId + '   |   ' + kindLabel + ' ' + revision,
      'Issued ' + fmtDateTime(new Date().toISOString())
    );
  }

  /* Punto de entrada: genera el documento de Solicitud, lo guarda en la
     MISMA carpeta que el resto de los PDF de la orden (patron
     "<orderId>-request-rN.pdf", nunca se sobreescribe), y regresa el
     resultado. NUNCA lanza hacia arriba. */
  async function generateAndSaveRequestPdf(data) {
    const order = (data && data.order) || {};
    const orderId = clean(order.OrderID);
    const clientId = clean(order.ClientID);
    if (!orderId || !clientId) {
      return { ok: false, error: 'Missing OrderID or ClientID' };
    }
    try {
      const folderPath = await ensureOrderFolder(clientId, order.BusinessName || order.Title);
      const revs = await existingRevisions(folderPath, orderId, 'request');
      const revision = (revs.length ? revs[revs.length - 1].revision : 0) + 1;
      const fileName = orderId + '-request-r' + revision + '.pdf';
      const isAssignByService = order.AssignByService === true || order.AssignByService === 'true';
      const [logoBuffer, clientInfo, techPhone, photos, serviceAssignments] = await Promise.all([
        fetchLogoBuffer(), findClientInfo(clientId), findTechPhoneByName(order.Supervisor),
        fetchOrderPhotoBuffers(order),
        isAssignByService ? fetchServiceAssignments(orderId) : Promise.resolve([])
      ]);
      const prices = await pricesFor(clientInfo);
      const buffer = buildRequestPdf(Object.assign({}, data, {
        order: Object.assign({}, order, {
          ClientPhone: clientInfo.phone, ClientContactName: clientInfo.name, ClientEmail: clientInfo.email,
          ClientAddress: clientInfo.address, ClientSuite: clientInfo.suite,
          ClientCity: clientInfo.city, ClientZip: clientInfo.zip,
          TechnicianPhone: techPhone
        }),
        revision: revision, logoBuffer: logoBuffer, photos: photos, serviceAssignments: serviceAssignments, prices: prices
      }));
      const uploaded = await uploadFile(folderPath, fileName, buffer, 'application/pdf');
      return {
        ok: true, fileName, revision, folderPath, buffer,
        webUrl: uploaded.webUrl || '', id: uploaded.id
      };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  /* ===== Punto de entrada: genera, sube y devuelve el resultado =====
     NUNCA lanza hacia arriba: si el PDF falla, la orden ya se guardo y no
     se debe perder la operacion. Devuelve { ok:false, error } para que el
     endpoint lo registre en el historial. */
  async function generateAndSaveOrderPdf(data) {
    const order = (data && data.order) || {};
    const orderId = clean(order.OrderID);
    const clientId = clean(order.ClientID);
    if (!orderId || !clientId) {
      return { ok: false, error: 'Missing OrderID or ClientID' };
    }
    try {
      const folderPath = await ensureOrderFolder(clientId, order.BusinessName || order.Title);
      const revs = await existingRevisions(folderPath, orderId);
      const revision = (revs.length ? revs[revs.length - 1].revision : 0) + 1;
      const fileName = orderId + '-r' + revision + '.pdf';
      const isAssignByService = order.AssignByService === true || order.AssignByService === 'true';
      const [logoBuffer, clientInfo, techPhone, photos, serviceAssignments] = await Promise.all([
        fetchLogoBuffer(), findClientInfo(clientId), findTechPhoneByName(order.Supervisor),
        fetchOrderPhotoBuffers(order),
        isAssignByService ? fetchServiceAssignments(orderId) : Promise.resolve([])
      ]);
      const prices = await pricesFor(clientInfo);
      const buffer = buildOrderPdf(Object.assign({}, data, {
        order: Object.assign({}, order, {
          ClientPhone: clientInfo.phone, ClientContactName: clientInfo.name, ClientEmail: clientInfo.email,
          ClientAddress: clientInfo.address, ClientSuite: clientInfo.suite,
          ClientCity: clientInfo.city, ClientZip: clientInfo.zip,
          TechnicianPhone: techPhone
        }),
        revision: revision, logoBuffer: logoBuffer, photos: photos, serviceAssignments: serviceAssignments, prices: prices
      }));
      const uploaded = await uploadFile(folderPath, fileName, buffer, 'application/pdf');
      return {
        ok: true,
        fileName: fileName,
        revision: revision,
        folderPath: folderPath,
        buffer: buffer,
        webUrl: uploaded.webUrl || '',
        id: uploaded.id
      };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  return {
    generateAndSaveOrderPdf,
    generateAndSaveCompletionPdf,
    generateAndSaveRequestPdf,
    buildOrderPdf,
    buildCompletionPdf,
    buildRequestPdf,
    estimateNumberOf,
    fetchOrderPhotoBuffers,
    latestOrderPdf,
    ensureOrderFolder,
    existingRevisions,
    serviceDiffText,
    photoStage,
    renderPhotoSections,
    fmtDate,
    fmtDateTime,
    gsLines
  };
};
