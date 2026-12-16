/* ============================================================
   gsocd-shared/lib/notify.js
   Correos de notificacion de los 3 portales (clientes y oficina),
   mandados desde orders@gsocd.com por Microsoft Graph (sendMail).
   Reemplaza los flows de Power Automate que nunca quedaron armados
   (pedido del dueño, 25/09/2026; vista previa aprobada:
   https://claude.ai/artifact/2VhdVbEYgSsxDwRuvbTNbv).

   Requisito en Azure (ya hecho por el dueño, 25/09/2026): la app
   GSPortal (GRAPH_CLIENT_ID) tiene Mail.Send tipo Application con
   admin consent. Recomendado ademas: Application Access Policy que la
   limite a mandar solo como orders@gsocd.com.

   MISMO CRITERIO QUE division-rules.js: este es el original, y cada
   backend (Admin, Orders, Tech) trae su COPIA en lib/notify.js --
   Vercel reusa su cache de node_modules y no instala tags nuevos de
   gsocd-shared (ver el comentario de lib/division-rules.js en Admin).
   Si cambia algo aqui, se copia tal cual a los 3.

   VARIABLES DE ENTORNO (en Vercel, por proyecto):
     NOTIFY_MODE      'off' (default) | 'test' | 'live'
                        off  -> no sale NINGUN correo (seguro por default:
                                subir este codigo no manda nada hasta que
                                alguien lo prenda a proposito)
                        test -> todo correo se desvia a NOTIFY_TEST_TO,
                                con el destinatario real en el asunto. Para
                                probar en Preview, que usa el MISMO
                                SharePoint real que produccion.
                        live -> a los destinatarios reales
     NOTIFY_TEST_TO   a donde van los correos en modo test
     NOTIFY_FROM      buzon que manda (default orders@gsocd.com). OJO: tiene
                      que ser un buzon de verdad (usuario o compartido);
                      orders@gsocd.com es un GRUPO de distribucion y Graph lo
                      rechaza ("The requested user ... is invalid"). En Vercel
                      va noreply@gsocd.com (buzon compartido "GS Solutions").
     NOTIFY_REPLY_TO  a donde van las respuestas de los clientes (default
                      orders@gsocd.com: el grupo que ya reparte los correos)
     NOTIFY_OFFICE_TO a quien le llegan los avisos de oficina (default
                      orders@gsocd.com; se pueden poner varios con coma)

   REGLAS DE PREFERENCIAS (las que ya guardan Orders y Admin):
     - Confirmations: SIEMPRE sale si la orden necesita que el cliente
       confirme algo, sin importar ningun ajuste (el "candado" que
       save-order-notifications.js decia que viviria en Power Automate).
     - Changes / Updates: el ajuste de la ORDEN (Yes/No) gana; '' hereda
       el de la cuenta (Clients). En la cuenta, vacio = Si (para no
       silenciar clientes viejos sin querer, mismo criterio que
       update-client-profile.js). El maestro apaga todo menos
       Confirmations.
     - A quien: contacto elegido en la orden -> contacto del edificio
       (ClientAddresses.ContactId, emparejado por direccion porque la
       orden no guarda el id del edificio) -> contacto marcado como
       "recibe notificaciones" -> email principal de la cuenta
       (Clients.Contact) -> el email con que se hizo la orden. Un
       contacto de tipo Phone se salta (no hay SMS todavia).

   NUNCA truena: todo el modulo atrapa sus errores y regresa un
   resultado. Un correo que falla nunca debe tumbar el guardado real de
   una orden (mismo criterio que lib/push.js). Cada intento queda en la
   lista NotificationLog si existe (si no existe, se ignora).
============================================================ */

const LISTS = {
  CLIENTS: 'Clients',
  CONTACTS: 'ClientContacts',
  ADDRESSES: 'ClientAddresses',
  ORDERS: 'Orders',
  ORDER_SERVICES: 'OrderServices',
  LOG: 'NotificationLog'
};

const ORDERS_URL = 'https://orders.gsocd.com';
const ADMIN_URL = 'https://admin.gsocd.com';
const OFFICE_PHONE = '(515) 421-3310'; /* the company number, everywhere (CFO 15/11/2026) */
/* Company contact en el pie y en "call ..." (CFO 07/12/2026: un solo lugar, Admin › Developer › Website phones). El portal lo
   da con setContact(fn): fn() -> { phone, email } (sincrono; email = el de ordenes). Sin fn, o si truena o trae algo que no
   sirve: lo de siempre (OFFICE_PHONE y orders@gsocd.com). */
let contactFn = null;
function setContact(fn) { contactFn = typeof fn === 'function' ? fn : null; }
function contactNow() {
  let c = null;
  try { c = contactFn ? contactFn() : null; } catch (e) { c = null; }
  const ph = String((c && c.phone) || '').trim(), em = String((c && c.email) || '').trim();
  return { phone: /^\(\d{3}\) \d{3}-\d{4}$/.test(ph) ? ph : OFFICE_PHONE, email: looksLikeEmail(em) && !/[<>"]/.test(em) ? em : 'orders@gsocd.com' };
}
const TZ = 'America/Chicago';
/* sendMail acepta ~4 MB por peticion con adjuntos en linea; con el
   base64 (+33%) se deja el PDF en maximo 2.8 MB. Si pesa mas (muchas
   fotos), el correo sale sin adjunto y con el enlace al portal. */
const MAX_ATTACHMENT_BYTES = 2.8 * 1024 * 1024;

const CATEGORY_OF = {
  received: 'updates',
  scheduled: 'updates',
  completed: 'updates',
  changed: 'changes',
  'request-decision': 'changes',
  confirm: 'confirmations',
  'reactivation-confirm': 'confirmations',
  /* Un dia habil antes de la visita (27/09/2026): siempre sale. */
  'visit-check': 'confirmations',
  /* Recurrentes (27/09/2026, dueño): en vez del correo del dia antes, uno
     al mes con todas las fechas (Updates) y uno cuando cambia el contrato
     (Changes). Los dos se apagan desde el panel de notificaciones. */
  'recurring-month': 'updates',
  'recurring-changed': 'changes',
  /* Reporte del mes (02/10/2026, dueño): el dia de la ultima visita del
     mes, con el PDF del recurrente (sin precios). */
  'recurring-report': 'updates'
};
const CATEGORY_LABEL = { updates: 'Updates', changes: 'Changes', confirmations: 'Confirmations' };

/* ===================== configuracion ===================== */

/* Direcciones escogidas en Admin › Developer › Settings › Emails the app uses (CFO 07/12/2026: "todo se basa en el
   email, nada debe ir escrito a mano"). El portal las pasa con setAddresses({ from, replyTo, officeTo, alertTo }) o con
   una funcion async que las regresa (lib/app-emails install: Settings AppEmails, copia de 60 s). Cada una manda sobre
   su variable; vacia o mal escrita no cuenta. Sin llamar a setAddresses, todo igual que antes. */
let ADDR = {}, ADDR_FN = null;
const ADDR_WAIT_MS = 4000;
function cleanAddresses(a) {
  const out = {};
  if (!a || typeof a !== 'object') return out;
  const list = v => (Array.isArray(v) ? v : String(v == null ? '' : v).split(',')).map(x => String(x || '').trim()).filter(looksLikeEmail);
  ['from', 'replyTo'].forEach(k => { const l = list(a[k]); if (l.length) out[k] = l[0]; });
  ['officeTo', 'alertTo'].forEach(k => { const l = list(a[k]); if (l.length) out[k] = l; });
  return out;
}
function setAddresses(a) {
  if (typeof a === 'function') { ADDR_FN = a; return; }
  ADDR_FN = null;
  ADDR = cleanAddresses(a);
}
/* Antes de mandar: lo ultimo de la funcion del portal (recibe el graph con que se va a mandar). Si tarda mas de 4 s o
   truena, se queda lo de la vez pasada. */
async function refreshAddresses(g) {
  if (!ADDR_FN) return;
  let timer = null;
  try {
    const late = new Promise(res => { timer = setTimeout(() => res(undefined), ADDR_WAIT_MS); });
    const a = await Promise.race([Promise.resolve().then(() => ADDR_FN(g)), late]);
    if (a && typeof a === 'object') ADDR = cleanAddresses(a);
  } catch (e) { console.error('notify: addresses not read, using the last ones (' + (e && e.message) + ')'); }
  finally { clearTimeout(timer); }
}

function config() {
  const mode = String(process.env.NOTIFY_MODE || 'off').trim().toLowerCase();
  return {
    mode: mode === 'live' || mode === 'test' ? mode : 'off',
    testTo: String(process.env.NOTIFY_TEST_TO || '').trim(),
    from: ADDR.from || String(process.env.NOTIFY_FROM || 'orders@gsocd.com').trim(),
    replyTo: ADDR.replyTo || String(process.env.NOTIFY_REPLY_TO || 'orders@gsocd.com').trim(),
    officeTo: (ADDR.officeTo || String(process.env.NOTIFY_OFFICE_TO || 'orders@gsocd.com')
      .split(',').map(s => s.trim()).filter(Boolean)).slice(),
    /* Avisos de que algo de la app no esta saliendo (dueño, 05/10: a CFO). */
    alertTo: (ADDR.alertTo || String(process.env.NOTIFY_ALERT_TO || 'CFO@gsocd.com')
      .split(',').map(s => s.trim()).filter(Boolean)).slice()
  };
}
/* config() con las direcciones al dia (solo si algo puede salir: apagado no lee nada). */
async function liveConfig(g) {
  if (config().mode === 'off') return config();
  await refreshAddresses(g);
  return config();
}
/* Lo que se usa ahorita (Orders lib/quote-mail, pantallas): { from, replyTo, officeTo, alertTo }. g = el graph del portal. */
async function addresses(g) {
  await refreshAddresses(g);
  const c = config();
  return { from: c.from, replyTo: c.replyTo, officeTo: c.officeTo, alertTo: c.alertTo };
}

/* ===================== reglas (puras, con pruebas) ===================== */

function truthy(v) {
  return v === true || v === 'true' || v === 1 || v === '1' || v === 'Yes';
}

/* Cuenta: vacio/null = Si. */
function accountPref(v) {
  if (v === undefined || v === null || v === '') return true;
  return truthy(v);
}

/* Orden: 'Yes' / 'No' / '' (hereda). Regresa true/false/null. */
function orderPref(v) {
  const s = String(v == null ? '' : v).trim();
  if (s === 'Yes' || v === true) return true;
  if (s === 'No' || v === false) return false;
  return null;
}

const SUB_COLUMN = { changes: 'Changes', updates: 'Updates', confirmations: 'Confirmations' };

function shouldSend(category, order, client) {
  if (category === 'confirmations') return true;
  const o = order || {};
  const c = client || {};
  const masterOrder = orderPref(o.OrderNotificationsEnabled);
  const master = masterOrder !== null ? masterOrder : accountPref(c.NotificationsEnabled);
  if (!master) return false;
  const col = SUB_COLUMN[category];
  if (!col) return false;
  const subOrder = orderPref(o['OrderNotify' + col]);
  return subOrder !== null ? subOrder : accountPref(c['Notify' + col]);
}

function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function looksLikeEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());
}

/* El edificio de la orden: misma direccion (sin importar mayusculas,
   espacios ni puntuacion) y, si los dos lo tienen, mismo # de edificio. */
function matchAddress(order, addresses) {
  const o = order || {};
  const street = norm(o.Address);
  if (!street) return null;
  const bldg = norm(o.BuildingNumber);
  const candidates = (addresses || []).filter(a => a && !truthy(a.Archived) && norm(a.Address) === street);
  if (!candidates.length) return null;
  if (bldg) {
    const exact = candidates.find(a => norm(a.BuildingNumber) === bldg);
    if (exact) return exact;
  }
  return candidates.find(a => !norm(a.BuildingNumber)) || candidates[0];
}

/* contacts: [{ id, Name, ContactType, Value, Archived, NotifyRecipient }]

   Varios destinatarios (dueño 13/10/2026: "deberian de poder tener varias
   opciones"). Orders.OrderContactId y ClientAddresses.ContactId guardan uno
   o varios ids de ClientContacts separados por coma (lo de antes, un solo id,
   se lee igual). Fichas especiales: 'default' en la orden = tambien los del
   edificio (o de la cuenta); 'account' en el edificio = tambien los de la
   cuenta. Cuenta: los contactos con NotifyRecipient + el correo principal
   (Clients.Contact) si Clients.NotifyPrimary esta en Si; vacio = como antes,
   solo cuando no hay ningun contacto marcado. Un contacto de tipo Phone se
   salta (no hay SMS). Gana el nivel mas cercano: orden -> edificio -> cuenta
   -> el email con que se hizo la orden. */
function idList(v) {
  return String(v == null ? '' : v).split(',').map(s => s.trim()).filter(Boolean);
}

function pickRecipients(order, client, contacts, addresses) {
  const o = order || {};
  const c = client || {};
  const live = (contacts || []).filter(x => x && !truthy(x.Archived));
  const asEmail = (ct, source) => {
    if (!ct) return null;
    const type = String(ct.ContactType || 'Email');
    if (type !== 'Email' || !looksLikeEmail(ct.Value)) return null;
    return { email: String(ct.Value).trim(), name: ct.Name || '', source, contactId: String(ct.id || '') };
  };
  const byId = id => live.find(x => String(x.id) === String(id));
  const fromIds = (ids, source) => ids.map(id => asEmail(byId(id), source)).filter(Boolean);
  const primary = () => looksLikeEmail(c.Contact) ? [{ email: String(c.Contact).trim(), name: c.ClientName || '', source: 'account', contactId: 'account' }] : [];
  const account = () => {
    const marked = live.filter(x => truthy(x.NotifyRecipient)).map(x => asEmail(x, 'recipient')).filter(Boolean);
    const pref = c.NotifyPrimary;
    const withPrimary = (pref === undefined || pref === null || pref === '') ? !marked.length : truthy(pref);
    const list = (withPrimary ? primary() : []).concat(marked);
    return list.length ? list : primary();
  };
  const building = () => {
    const bldg = matchAddress(o, addresses);
    const ids = idList(bldg && bldg.ContactId);
    if (!ids.length) return [];
    return fromIds(ids.filter(id => id !== 'account'), 'building').concat(ids.includes('account') ? account() : []);
  };
  const buildingOrAccount = () => { const b = building(); return b.length ? b : account(); };

  let list = [];
  const ids = idList(o.OrderContactId);
  if (ids.length) list = fromIds(ids.filter(id => id !== 'default'), 'order').concat(ids.includes('default') ? buildingOrAccount() : []);
  if (!list.length) list = buildingOrAccount();
  if (!list.length && looksLikeEmail(o.Email)) list = [{ email: String(o.Email).trim(), name: o.Requester || '', source: 'order-email', contactId: '' }];
  const seen = {};
  return list.filter(r => { const k = r.email.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true; });
}

/* El primero de la lista (quien llama y solo necesita uno, p. ej. para sugerir). */
function pickRecipient(order, client, contacts, addresses) {
  return pickRecipients(order, client, contacts, addresses)[0] || null;
}

/* ===================== formato ===================== */

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* Fechas de dia (SharePoint las guarda a mediodia UTC): se lee solo el
   dia, sin que la zona horaria lo mueva. */
/* Dia en Iowa de una fecha guardada (14/10/2026): el due date se guarda a las 23:59:59 de aqui,
   que en UTC ya es el dia siguiente; tomar los 10 primeros caracteres daba un dia de mas.
   'YYYY-MM-DD', medianoche UTC (solo dia) y una hora sin zona se quedan con su dia escrito. */
function iowaDay(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  const head = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
  if (head && (s.length === 10 || /T00:00(:00(\.0+)?)?Z$/.test(s) || !/(Z|[+-]\d{2}:?\d{2})$/.test(s))) return head;
  const d = new Date(s);
  if (isNaN(d.getTime())) return head;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/* ServiceWindow es un rango ("8:00 AM - 11:00 AM") o, en una visita recurrente, solo la hora de inicio ("6:00 PM";
   dueña 18/10/2026: sin hora de salida). */
const ONE_TIME = /^\s*\d{1,2}:\d{2}\s*(AM|PM)\s*$/i;
const windowRow = w => ONE_TIME.test(String(w || '')) ? ['Start time', w] : ['Arrival window', w];
const windowText = w => (ONE_TIME.test(String(w || '')) ? 'starts ' : '') + w;
function fmtDay(v) {
  if (!v) return '';
  const m = iowaDay(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)) : new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/* 'HH:MM' -> '9:00 AM' */
function hhmm12(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
  if (!m) return String(v || '');
  const h = Number(m[1]);
  return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' AM' : ' PM');
}
function fmtDateTime(v) {
  const d = new Date(v || Date.now());
  if (isNaN(d.getTime())) return String(v || '');
  return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ });
}

function locationLines(o) {
  o = o || {};
  const top = [o.BusinessName || o.Title || '',
    o.BuildingNumber ? 'Bldg ' + o.BuildingNumber : '',
    o.UnitNumber ? 'Unit ' + o.UnitNumber : ''].filter(Boolean).join(' · ');
  const street = [o.Address, o.Suite].filter(Boolean).join(', ');
  const city = [o.City, o.Zip].filter(Boolean).join(' ');
  return [top, [street, city].filter(Boolean).join(', ')].filter(Boolean);
}

function serviceLine(s) {
  s = s || {};
  const name = s.ServiceName || s.service || '';
  const extra = [s.SubOption || s.subOption, s.Level || s.level].filter(Boolean).join(', ');
  const qty = s.Quantity || s.qty;
  const place = s.Category || s.category || '';
  return name + (extra ? ' (' + extra + ')' : '') + (qty ? ' ×' + qty : '') + (place ? ' — ' + place : '');
}

/* ===================== plantillas ===================== */

const C = { black: '#111111', gold: '#C9A84C', goldLt: '#E2C97E', goldDk: '#8C6F2A', off: '#F7F6F3', border: '#E0D9CC', gray: '#6B6B6B', warn: '#B4541F' };

function rowsTable(rows) {
  const body = rows.filter(r => r && r[1] !== undefined && r[1] !== null && r[1] !== '').map((r, i, arr) =>
    `<tr><td style="padding:6px 0;color:${C.gray};font-size:14px;vertical-align:top;${i < arr.length - 1 ? `border-bottom:1px solid #ECE6DA;` : ''}">${esc(r[0])}</td>` +
    `<td style="padding:6px 0 6px 12px;font-size:14px;font-weight:bold;text-align:right;vertical-align:top;${i < arr.length - 1 ? `border-bottom:1px solid #ECE6DA;` : ''}">${r[2] ? r[1] : esc(r[1])}</td></tr>`
  ).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${C.border};background:${C.off};border-radius:4px;margin:18px 0;"><tr><td style="padding:10px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${body}</table></td></tr></table>`;
}

/* old -> new, con lo viejo tachado encima */
function diffValue(oldV, newV) {
  const o = String(oldV == null ? '' : oldV);
  const n = String(newV == null ? '' : newV);
  const e = v => esc(v).replace(/\n/g, '<br>');
  if (!o || o === n) return e(n || '—');
  return `<span style="display:block;color:#8a8a8a;text-decoration:line-through;font-weight:normal;">${e(o)}</span>${e(n || '—')}`;
}

function listHtml(lines) {
  if (!lines || !lines.length) return '';
  return lines.map(esc).join('<br>');
}

function button(label, href, dark) {
  return `<a href="${esc(href)}" style="display:inline-block;background:${dark ? C.black : C.gold};color:${dark ? C.goldLt : C.black};font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:3px;margin:6px 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;">${esc(label)}</a>`;
}

function p(html, muted) {
  return `<p style="margin:0 0 14px;${muted ? `font-size:13px;color:${C.gray};` : ''}">${html}</p>`;
}

function quote(text) {
  return `<div style="border-left:3px solid ${C.gold};padding:4px 0 4px 14px;margin:14px 0;font-style:italic;color:#333;">${esc(text).replace(/\n/g, '<br>')}</div>`;
}

function alertBox(text) {
  return `<div style="background:#FDF3E7;border-left:3px solid ${C.warn};padding:10px 14px;font-size:14px;margin:0 0 16px;">${esc(text)}</div>`;
}

function layout(tag, heading, inner, footer) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#EFEDE8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFEDE8;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1d1d1b;">
<tr><td style="background:${C.black};padding:18px 24px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td style="font-family:Georgia,serif;color:${C.gold};font-size:20px;font-weight:bold;">GS Solutions<div style="color:#ffffff;font-weight:normal;font-size:12px;letter-spacing:2px;margin-top:2px;">ORDERS</div></td>
  <td align="right" style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${C.goldLt};">${esc(tag)}</td>
  </tr></table>
</td></tr>
<tr><td style="padding:26px 24px 10px;">
  <h1 style="font-family:Georgia,serif;font-size:24px;line-height:1.25;margin:0 0 12px;color:${C.black};font-weight:bold;">${esc(heading)}</h1>
  ${inner}
</td></tr>
<tr><td style="border-top:1px solid ${C.border};padding:16px 24px 22px;font-size:12px;color:#8a8a8a;line-height:1.5;">GS Solutions Inc. · ${esc(contactNow().phone)} · ${esc(contactNow().email)}<br>${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

function clientFooter(category, what) {
  if (category === 'confirmations') return 'We send this email even when notifications are off, because your order needs your answer.';
  if (category === 'self') return 'You requested this email from orders.gsocd.com.';
  return `You get these emails because <b>${esc(CATEGORY_LABEL[category] || category)}</b> notifications are on for this ${esc(what || 'order')}. <a href="${ORDERS_URL}/customer.html?tab=profile" style="color:${C.goldDk};">Change notification settings</a>`;
}

const OFFICE_FOOTER = 'Internal message from the GS Solutions portals.';

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

/* Cada plantilla regresa { subject, html }. ctx siempre trae order
   (campos de SharePoint) y lo demas depende del evento. */
/* Recurrentes: cada servicio del contrato en una linea. */
function contractServiceLine(s) {
  s = s || {};
  const name = s.serviceName || s.ServiceName || s.sku || '';
  const place = [s.area, s.zone].filter(Boolean).join(' · ');
  const extra = [s.level || s.Level, (s.quantity || s.Quantity) ? '×' + (s.quantity || s.Quantity) : ''].filter(Boolean).join(', ');
  return name + (extra ? ' (' + extra + ')' : '') + (place ? ' — ' + place : '');
}

const CLIENT_TEMPLATES = {
  /* ctx: order (el contrato como "orden": RC-<id>, ClientID, BusinessName,
     BuildingNumber), monthLabel ('October 2026'), dates ['2026-10-02',...],
     schedule ('Mon, Wed, Fri · 6:00 AM'), services (entradas del contrato). */
  /* ctx: order (contrato), monthLabel, dates, schedule, services, partial (alta a medio mes). */
  'recurring-month'(ctx) {
    const o = ctx.order;
    const dates = ctx.dates || [];
    return {
      subject: `Your ${ctx.monthLabel} schedule: ${dates.length} visit${dates.length === 1 ? '' : 's'}${o.BusinessName ? ' at ' + o.BusinessName : ''}`,
      html: layout('Recurring service', `Your ${ctx.monthLabel} schedule`,
        /* 02/10/2026 (dueño): sale el dia 1 con el mes en curso; un contrato
           nuevo a medio mes lo manda al crearse, de manana a fin de mes. */
        p(ctx.partial
          ? `Your recurring service is set up. These are the visits planned for the rest of ${ctx.monthLabel}; you'll get each month's schedule on the 1st.`
          : `These are the dates we have planned for your recurring service this month.`) +
        rowsTable([
          ['Location', listHtml(locationLines(o)), true],
          ['Schedule', ctx.schedule || ''],
          ['Visits', listHtml(dates.map(fmtDay)), true],
          ['Services', listHtml((ctx.services || []).map(contractServiceLine)), true]
        ]) +
        button('View recurring service', `${ORDERS_URL}/customer.html?tab=recurring` + (ctx.contractId ? '&openId=' + encodeURIComponent(ctx.contractId) : '')) +
        p("If anything changes, we'll email you the update.", true),
        clientFooter('updates', 'account'))
    };
  },

  /* ctx: order (contrato), monthLabel, completed, cancelled, contractId, attachmentName. */
  'recurring-report'(ctx) {
    const o = ctx.order;
    const n = Number(ctx.completed) || 0;
    return {
      subject: `Your ${ctx.monthLabel} service report${o.BusinessName ? ': ' + o.BusinessName : ''}`,
      html: layout('Recurring service', `Your ${ctx.monthLabel} service report`,
        p(`Here is the summary of your recurring service for ${ctx.monthLabel}: ${n} visit${n === 1 ? '' : 's'} completed` +
          (Number(ctx.cancelled) ? `, ${Number(ctx.cancelled)} canceled` : '') + '.') +
        rowsTable([['Location', listHtml(locationLines(o)), true]]) +
        (ctx.attachmentName ? p(`The report is attached (${esc(ctx.attachmentName)}).`) : '') +
        button('View recurring service', `${ORDERS_URL}/customer.html?tab=recurring` + (ctx.contractId ? '&openId=' + encodeURIComponent(ctx.contractId) : '')) +
        p('Photos and details of each visit are in your portal.', true),
        clientFooter('updates', 'account'))
    };
  },

  /* ctx: order (contrato), diff [{ label, old, next }], schedule, services. */
  'recurring-changed'(ctx) {
    const o = ctx.order;
    return {
      subject: `Your recurring service was updated${o.BusinessName ? ': ' + o.BusinessName : ''}`,
      html: layout('Recurring service', 'Your recurring service was updated.',
        rowsTable([['Location', listHtml(locationLines(o)), true]].concat(
          (ctx.diff || []).map(d => [d.label, diffValue(d.old, d.next), true]))) +
        button('View recurring service', `${ORDERS_URL}/customer.html?tab=recurring` + (ctx.contractId ? '&openId=' + encodeURIComponent(ctx.contractId) : '')) +
        p('Questions about the change? Reply to this email or call ' + esc(contactNow().phone) + '.', true),
        clientFooter('changes', 'account'))
    };
  },

  received(ctx) {
    const o = ctx.order;
    const hi = firstName(ctx.recipientName);
    /* Un PO de varias unidades manda UN solo correo con todas. */
    const ids = (ctx.orderIds && ctx.orderIds.length > 1) ? ctx.orderIds : null;
    return {
      subject: ids ? `We received your order for ${ids.length} units` : `We received your order ${o.OrderID}`,
      html: layout('Order received', hi ? `Thanks, ${hi}. We got your order.` : 'Thanks. We got your order.',
        p("Our office will review it and schedule a date and time. We'll email you as soon as it's scheduled.") +
        rowsTable([
          ids ? ['Orders', listHtml(ids), true] : ['Order', o.OrderID],
          ['Location', listHtml(locationLines(o)), true],
          ['Requested date', fmtDay(o.DueDate || o.EntryDate)],
          ['Services', listHtml((ctx.services || []).map(serviceLine)), true]
        ]) +
        button('View order', `${ORDERS_URL}/customer.html?tab=processing`) +
        p("Need to change something? You can edit or cancel it from the portal until it's scheduled.", true),
        clientFooter('updates'))
    };
  },

  scheduled(ctx) {
    const o = ctx.order;
    /* Orden programada POR SERVICIO (01/10/2026, dueño): cada servicio con su
       dia (ServiceAssignments), sin la gente. ctx.scheduledServices =
       [{ name, date }] ordenados por fecha. */
    const list = Array.isArray(ctx.scheduledServices) ? ctx.scheduledServices.filter(x => x && x.name && x.date) : [];
    if (list.length) {
      /* Un servicio de varios dias (Assign by service › Days, CFO 15/12/2026) trae `to`: "Dec 18 – Dec 21". */
      const when = x => fmtDay(x.date) + (x.to && x.to !== x.date ? ' \u2013 ' + fmtDay(x.to) : '');
      const days = [...new Set(list.map(when))];
      return {
        subject: `Scheduled: ${o.OrderID}` + (days.length === 1 ? ` on ${days[0]}` : ''),
        html: layout('Scheduled', 'Your services are scheduled.',
          rowsTable([
            ['Services', listHtml(list.map(x => x.name + ' \u2014 ' + when(x))), true],
            ['Location', listHtml(locationLines(o)), true],
            ['Order', o.OrderID]
          ]) +
          p('Please make sure the unit is unlocked or that access instructions are in the order.') +
          button('View order', `${ORDERS_URL}/customer.html?tab=processing`),
          clientFooter('updates'))
      };
    }
    return {
      subject: `Scheduled: ${o.OrderID} on ${fmtDay(o.DispatchDate)}${o.ServiceWindow ? ', ' + windowText(o.ServiceWindow) : ''}`,
      html: layout('Scheduled', 'Your service is scheduled.',
        rowsTable([
          ['Date', fmtDay(o.DispatchDate)],
          windowRow(o.ServiceWindow),
          ['Location', listHtml(locationLines(o)), true],
          ['Order', o.OrderID]
        ]) +
        p('Please make sure the unit is unlocked or that access instructions are in the order.') +
        button('View order', `${ORDERS_URL}/customer.html?tab=processing`),
        clientFooter('updates'))
    };
  },

  confirm(ctx) {
    const o = ctx.order;
    const rows = (ctx.diff || []).map(d => [d.label, diffValue(d.old, d.next), true]);
    rows.push(['Order', o.OrderID]);
    return {
      subject: `Action needed: please confirm a change to ${o.OrderID}`,
      html: layout('Action needed', 'Please confirm this change.',
        alertBox('Your order is on hold until you confirm or decline.') +
        p(ctx.reason ? esc(ctx.reason) : 'Our office is proposing these changes to your order:') +
        rowsTable(rows) +
        button('Review and confirm', `${ORDERS_URL}/customer.html?tab=processing`, true) +
        p(`Questions? Reply to this email or call ${OFFICE_PHONE}.`, true),
        clientFooter('confirmations'))
    };
  },

  'reactivation-confirm'(ctx) {
    const o = ctx.order;
    return {
      subject: `Action needed: confirm reactivating ${o.OrderID}`,
      html: layout('Action needed', 'Do you want this order back?',
        p(`Our office wants to reactivate order ${esc(o.OrderID)}, which was cancelled.` + (ctx.reason ? ' ' + esc(ctx.reason) : '')) +
        rowsTable([['Order', o.OrderID], ['Location', listHtml(locationLines(o)), true]]) +
        button('Review and confirm', `${ORDERS_URL}/customer.html?tab=processing`, true) +
        p(`Questions? Reply to this email or call ${OFFICE_PHONE}.`, true),
        clientFooter('confirmations'))
    };
  },

  changed(ctx) {
    const o = ctx.order;
    const rows = (ctx.diff || []).map(d => [d.label, diffValue(d.old, d.next), true]);
    rows.push(['Order', o.OrderID]);
    const first = (ctx.diff || [])[0];
    return {
      subject: `Updated: ${o.OrderID}` + (first && first.label === 'Date' && first.next ? ` moved to ${first.next}` : ''),
      html: layout('Order updated', 'We updated your order.',
        rowsTable(rows) +
        (ctx.backToScheduling ? p("We'll email you the new date and arrival window as soon as it's scheduled.") : p("If this doesn't work for you, request a different date from the portal.")) +
        button('View order', `${ORDERS_URL}/customer.html?tab=processing`),
        clientFooter('changes'))
    };
  },

  'request-decision'(ctx) {
    const o = ctx.order;
    const kindLabel = { cancel: 'cancellation', change: 'change request' }[ctx.kind] || 'request';
    const approved = !!ctx.approved;
    let heading, intro;
    if (ctx.kind === 'cancel' && approved && ctx.byOffice) {
      heading = 'Your order was cancelled.';
      intro = `Our office cancelled order ${esc(o.OrderID)}. No crew will be sent. Questions? Call ${OFFICE_PHONE}.`;
    } else if (ctx.kind === 'cancel' && approved) {
      heading = 'Your cancellation was approved.';
      intro = `Order ${esc(o.OrderID)} is now cancelled. No crew will be sent.`;
    } else if (ctx.kind === 'cancel') {
      heading = 'Your cancellation was not approved.';
      intro = `Order ${esc(o.OrderID)} stays active.`;
    } else if (approved) {
      heading = 'Your change request was approved.';
      intro = ctx.backToScheduling
        ? "We applied your changes. We'll email you the new date and arrival window as soon as it's scheduled."
        : 'We applied your changes. Your date and arrival window stay the same.';
    } else {
      heading = 'Your change request was not approved.';
      intro = 'Your order stays as it was.';
    }
    const rows = [['Request', kindLabel.charAt(0).toUpperCase() + kindLabel.slice(1)], ['Decision', approved ? 'Approved' : 'Not approved']];
    (ctx.diff || []).forEach(d => rows.push([d.label, diffValue(d.old, d.next), true]));
    rows.push(['Location', listHtml(locationLines(o)), true]);
    return {
      subject: ctx.kind === 'cancel' && approved && ctx.byOffice ? `Cancelled: ${o.OrderID}`
        : `${ctx.kind === 'cancel' ? 'Cancellation' : 'Change request'} ${approved ? 'approved' : 'not approved'}: ${o.OrderID}`,
      html: layout(approved ? 'Request approved' : 'Request declined', heading,
        p(intro) + (ctx.notes && (!approved || ctx.byOffice) ? quote(ctx.notes) : '') + rowsTable(ctx.byOffice ? rows.slice(2) : rows) +
        button('View order', `${ORDERS_URL}/customer.html?tab=processing`),
        clientFooter('changes'))
    };
  },

  /* Confirmacion del dia antes (dueno, 27/09/2026): un dia habil antes
     de la visita se le pregunta al cliente si el lugar esta listo. El
     boton abre esa orden en el portal (?confirmVisit=). */
  'visit-check'(ctx) {
    const o = ctx.order;
    const day = fmtDay(ctx.visitDate || o.DispatchDate);
    return {
      subject: `Is the site ready? Our crew is scheduled for ${day}${o.ServiceWindow ? ', ' + windowText(o.ServiceWindow) : ''}`,
      html: layout('Please confirm', 'Is the site ready for our crew?',
        rowsTable([
          ['Date', day],
          windowRow(o.ServiceWindow),
          ['Location', listHtml(locationLines(o)), true],
          ['Order', o.OrderID]
        ]) +
        p('Please let us know if the site is ready for us to come in.') +
        button('Confirm in the portal', `${ORDERS_URL}/customer.html?confirmVisit=${encodeURIComponent(o.OrderID)}`, true),
        clientFooter('confirmations'))
    };
  },

  completed(ctx) {
    const o = ctx.order;
    const where = locationLines(o).join(', ');
    return {
      subject: `Completed: ${o.OrderID}`,
      html: layout('Completed', 'Your service is complete.',
        p(`Our team finished the work${where ? ' at ' + esc(where) : ''}.`) +
        rowsTable([['Order', o.OrderID], ['Completed', fmtDateTime(ctx.completedAt)]]) +
        (ctx.attachmentName
          ? p(`The completion report is attached (${esc(ctx.attachmentName)}).`)
          : p('You can see the completion report and photos in the portal.')) +
        button('See photos', `${ORDERS_URL}/customer.html?tab=gallery`) +
        p("Something not right? Reply to this email and we'll take care of it.", true),
        clientFooter('updates'))
    };
  }
};

const OFFICE_TEMPLATES = {
  /* El cliente aprobo un estimado en el portal (28/09/2026): ya es orden y
     esta en Approvals (dueño: "que se hicieran orden inmediatamente"). */
  'estimate-accepted'(ctx) {
    const o = ctx.order;
    const client = `${o.BusinessName || o.Title || ''}${o.ClientID ? ' (' + o.ClientID + ')' : ''}`;
    return {
      subject: `Estimate approved: ${o.OrderID}${ctx.docNumber ? ' (Estimate ' + ctx.docNumber + ')' : ''} is now in Approvals`,
      html: layout('Estimate approved', 'The client approved the estimate. It is now an order.',
        rowsTable([
          ['Order', o.OrderID],
          ['Estimate', ctx.docNumber || ''],
          ['Client', client],
          ['Location', listHtml(locationLines(o).slice(1)), true],
          ['Approved by', ctx.by || '']
        ]) +
        button('Open Approvals', `${ADMIN_URL}/?tab=approvals`, true),
        OFFICE_FOOTER)
    };
  },
  /* Site readiness (dueno, 27/09/2026). kind:
     'ready'      el cliente dice que ya esta listo (switch o "Yes" del dia antes)
     'not-ready'  apago el switch despues de 24 h, con tecnico programado
     'late-ready' su fecha de listo quedo despues del dia del tecnico
     'visit-no'   contesto "No" en la confirmacion del dia antes
     'no-answer'  no contesto la confirmacion antes del mediodia */
  'site-readiness'(ctx) {
    const o = ctx.order;
    const k = ctx.kind || 'ready';
    const visit = ctx.visitDate ? fmtDay(ctx.visitDate) + (o.ServiceWindow ? ', ' + windowText(o.ServiceWindow) : '') + (o.Supervisor ? ' · ' + o.Supervisor : '') : '';
    const readyAt = ctx.readyDate ? fmtDay(ctx.readyDate) + (ctx.readyTime ? ' at ' + ctx.readyTime : '') : '';
    const client = `${o.BusinessName || o.Title || ''}${o.ClientID ? ' (' + o.ClientID + ')' : ''}`;
    const T = {
      'ready':      { tag: 'Site ready',          head: 'The client says the site is ready.',             subject: `Site ready: ${o.OrderID}${readyAt ? ' — ' + readyAt : ''}` },
      'not-ready':  { tag: 'Needs attention',     head: 'The client says the site is not ready.',         subject: `Site not ready: ${o.OrderID}${visit ? ' — tech scheduled ' + fmtDay(ctx.visitDate) : ''}` },
      'late-ready': { tag: 'Needs attention',     head: 'The site will be ready after the scheduled visit.', subject: `Ready after visit: ${o.OrderID} — ready ${readyAt}` },
      'visit-no':   { tag: 'Needs attention',     head: 'The client says the site is not ready for the visit.', subject: `Not ready for visit: ${o.OrderID} (${fmtDay(ctx.visitDate)})` },
      'no-answer':  { tag: 'Needs attention',     head: 'The client has not confirmed the visit.',        subject: `No answer: ${o.OrderID} — visit ${fmtDay(ctx.visitDate)} not confirmed` }
    }[k] || { tag: 'Site readiness', head: 'Site readiness update.', subject: `Site readiness: ${o.OrderID}` };
    return {
      subject: T.subject,
      html: layout(T.tag, T.head,
        rowsTable([
          ['Order', o.OrderID],
          ['Client', client],
          ['Location', listHtml(locationLines(o).slice(1)), true],
          ['Tech scheduled', visit],
          ['Ready', readyAt],
          ['Contact', ctx.contact]
        ]) +
        (ctx.note ? quote(ctx.note) : '') +
        button('Open in Admin', `${ADMIN_URL}/admin.html?tab=${k === 'ready' ? 'active' : 'review'}`, true),
        OFFICE_FOOTER)
    };
  },

  'tech-done'(ctx) {
    const o = ctx.order;
    return {
      subject: `Review needed: ${o.OrderID} marked done by ${ctx.tech || 'tech'}`,
      html: layout('Needs review', ctx.service ? 'Tech finished a service.' : 'Tech marked this order done.',
        rowsTable([
          ['Order', o.OrderID],
          ['Client', `${o.BusinessName || o.Title || ''}${o.ClientID ? ' (' + o.ClientID + ')' : ''}`],
          ['Location', listHtml(locationLines(o).slice(1)), true],
          ['Service', ctx.service],
          ['Tech', ctx.tech],
          ['Marked done', fmtDateTime(ctx.at)],
          ['Photos', ctx.photoCount ? ctx.photoCount + ' uploaded' : '']
        ]) +
        button('Open in Admin', `${ADMIN_URL}/admin.html?tab=active`, true) +
        p('The client is notified only after you mark it Completed.', true),
        OFFICE_FOOTER)
    };
  },

  /* Inspeccion terminada (25/09/2026): el supervisor le dio "Inspection
     done" en Tech. La orden espera en Approvals a que la oficina revise
     lo que encontro y continue. */
  'inspection-done'(ctx) {
    const o = ctx.order;
    return {
      subject: `Inspection done: ${o.OrderID} by ${ctx.tech || 'supervisor'}${ctx.changes ? ' — service changes proposed' : ''}`,
      html: layout('Inspection done', ctx.changes ? 'The supervisor proposed service changes.' : 'Ready to schedule the work.',
        rowsTable([
          ['Order', o.OrderID],
          ['Client', `${o.BusinessName || o.Title || ''}${o.ClientID ? ' (' + o.ClientID + ')' : ''}`],
          ['Location', listHtml(locationLines(o).slice(1)), true],
          ['Supervisor', ctx.tech],
          ['Done', fmtDateTime(ctx.at)],
          ['Service changes', ctx.changes ? 'Yes — review them in Approvals' : 'None'],
          ['Suggested crew', (ctx.crew || []).join(', ')],
          ['Photos', ctx.photoCount ? ctx.photoCount + ' uploaded' : '']
        ]) + (ctx.notes ? quote(ctx.notes) : '') +
        button('Open in Approvals', `${ADMIN_URL}/admin.html?tab=approvals`, true),
        OFFICE_FOOTER)
    };
  },

  'client-request'(ctx) {
    const o = ctx.order || {};
    const who = o.BusinessName || o.Title || o.ClientID || 'A client';
    const what = {
      new: 'sent a new order',
      edit: 'changed an order',
      change: 'asked to change an order',
      cancel: 'asked to cancel an order',
      reschedule: 'asked for new dates',
      confirmed: 'confirmed the change you sent',
      declined: 'declined the change you sent',
      'reactivation-confirmed': 'confirmed reactivating an order',
      'login-locked': 'had portal sign-in locked after too many wrong tries',
      'send-stuck': 'sent an order that has not reached the system yet (the portal keeps retrying on its own)'
    }[ctx.kind] || 'sent a request';
    const tab = ctx.kind === 'new' || ctx.kind === 'send-stuck' ? 'approvals' : ctx.kind === 'login-locked' ? 'clients'
      : ctx.kind === 'confirmed' || ctx.kind === 'declined' || ctx.kind === 'reactivation-confirmed' ? 'active' : 'review';
    const label = { new: 'New order', edit: 'Order edited', change: 'Change', cancel: 'Cancellation', reschedule: 'New dates', confirmed: 'Change confirmed', declined: 'Change declined', 'reactivation-confirmed': 'Reactivation confirmed', 'login-locked': 'Sign-in locked', 'send-stuck': 'Order not received yet' }[ctx.kind] || 'Request';
    const rows = [['Order', o.OrderID], ['Request', label]];
    (ctx.details || []).forEach(d => rows.push([d[0], d[1]]));
    /* Lista al crearla / gente en la unidad (dueño 18/10): va aqui adentro, no en otro correo. ctx.ready = [{ unit, date, time 'HH:MM', occupied }]. */
    const many = (ctx.ready || []).length > 1 || !!ctx.lot;
    (ctx.ready || []).filter(r => r.date).forEach(r => rows.push(['Unit ready', (many && r.unit ? 'Unit ' + r.unit + ': ' : '') + fmtDay(r.date) + (r.time ? ' at ' + hhmm12(r.time) : '')]));
    const occ = (ctx.ready || []).filter(r => r.occupied);
    if (occ.length) rows.push(['People in the unit', many ? occ.map(r => 'Unit ' + (r.unit || '?')).join(', ') : 'Yes']);
    /* Con "Unit ready" adentro, lo mismo que traia el correo "Site ready" de antes: donde y a quien llamar. */
    const readyRows = (ctx.ready || []).filter(r => r.date);
    if (readyRows.length) {
      const loc = locationLines(o).slice(1);
      if (loc.length) rows.push(['Location', listHtml(loc), true]);
      if (ctx.contact) rows.push(['Contact', ctx.contact]);
    }
    if (o.DispatchDate) rows.push(['Scheduled for', fmtDay(o.DispatchDate) + (o.ServiceWindow ? ' · ' + windowText(o.ServiceWindow) : '')]);
    rows.push(['Sent', fmtDateTime(ctx.at)]);
    return {
      subject: `Client request: ${label.toLowerCase()} — ${o.OrderID || who}` + (ctx.kind === 'new' && readyRows.length
        ? (readyRows.length > 1 ? ` · ${readyRows.length} units ready` : ` · ready ${fmtDay(readyRows[0].date)}${readyRows[0].time ? ' at ' + hhmm12(readyRows[0].time) : ''}`) : ''),
      html: layout('Client request', `${who} ${what}.` + (ctx.kind === 'new' && readyRows.length ? ' The site is ready.' : ''),
        rowsTable(rows) + (ctx.notes ? quote(ctx.notes) : '') +
        (ctx.kind === 'login-locked' ? p('If this was the client, they can try again in an hour or you can confirm their ZIP/phone on file. If it was not them, someone is guessing Client IDs.', true) : '') +
        (ctx.kind === 'send-stuck' ? p('The client sees the order as "Sending" and does not need to do anything. It will show up in Approvals as soon as it arrives. If it is still not there in a while, call the client.', true) : '') +
        button(tab === 'approvals' ? 'Open in Approvals' : tab === 'review' ? 'Open in Review' : tab === 'clients' ? 'Open Clients' : 'Open in Admin', `${ADMIN_URL}/admin.html?tab=${tab}`, true),
        OFFICE_FOOTER)
    };
  },

  /* GSBackground (05/10/2026, dueño): una accion lleva 15 min sin salir.
     Va a NOTIFY_ALERT_TO (CFO@gsocd.com), no a la oficina. */
  'background-stuck'(ctx) {
    const o = ctx.order || {};
    /* Arreglo 30/10/2026: una LECTURA (GSLoad, kind 'load' o label "Loading …" de los portales
       viejos) no es algo sin guardar: dice "not loaded". */
    const isLoad = ctx.kind === 'load' || /^Loading\s/.test(String(ctx.label || ''));
    const what = (isLoad ? String(ctx.label || '').replace(/^Loading\s+/, '') : ctx.label) || (isLoad ? 'A screen' : 'An action');
    return {
      subject: `Still not ${isLoad ? 'loaded' : 'saved'} after 15 min: ${what}${o.OrderID ? ' — ' + o.OrderID : ''} (${ctx.portal || 'portal'})`,
      html: layout('App alert', isLoad ? `${what} has not loaded after 15 minutes on screen.` : `${what} has not reached the system after 15 minutes.`,
        rowsTable([['Portal', ctx.portal], ['Who', ctx.who], ['Order', o.OrderID], [isLoad ? 'Screen' : 'What', what],
          ['Waiting since', fmtDateTime(ctx.since)], ['Tries so far', String(ctx.tries || '')], ['Last error', ctx.error || '(no answer)']]) +
        p(isLoad
          ? 'Nothing is unsaved: this is only a screen that could not read its data. The app keeps retrying on its own. If it keeps happening, check the Vercel logs.'
          : 'The app keeps retrying on its own and the person kept working: nothing was lost. If it is still not saved in a while, check SharePoint and the Vercel logs.', true),
        OFFICE_FOOTER)
    };
  },

  /* lib/error-alert.js (dueño 18/10/2026): la misma falla se repitio en produccion. A NOTIFY_ALERT_TO. */
  'app-error'(ctx) {
    const what = ctx.route || 'A function';
    /* Correos que no salieron en 24 h (lib/mail-outbox, CFO 12/11/2026): mismo aviso, con su titulo y la lista. */
    if (ctx.title) {
      return {
        subject: `App alert: ${ctx.title}`,
        html: layout('App alert', ctx.title + '.',
          rowsTable([['What failed', what], ['Error', ctx.error], ['First of these', fmtDateTime(ctx.since)], ['How many', String(ctx.count || '')],
            ['Which', listHtml(ctx.lines || []), true]]) +
          p(esc(ctx.note || ''), true),
          OFFICE_FOOTER)
      };
    }
    return {
      subject: `App error: ${what} failed ${ctx.count || 3} times in 10 min (${ctx.portal || 'portal'})`,
      html: layout('App alert', `${what} failed ${ctx.count || 3} times in the last 10 minutes.`,
        rowsTable([['Portal', ctx.portal], ['What failed', what], ['Error', [ctx.status, ctx.error].filter(Boolean).join(' · ')],
          ['First of these', fmtDateTime(ctx.since)], ['Times', String(ctx.count || '')]]) +
        p('People may have seen an error on that screen. If it keeps failing you get another email in 2 hours at the most. The details are in the Vercel logs.', true),
        OFFICE_FOOTER)
    };
  },

  /* Llegadas (18/10/2026, dueño: correo a la oficina a los 30 min si nadie ha llegado; a quien, se escoge en
     Developer › Arrival check-in -> opts.to). ctx: { client, building, start, people: [names], orderId, date } */
  'arrival-late'(ctx) {
    const who = (ctx.people || []).join(', ');
    const place = [ctx.client, ctx.building].filter(Boolean).join(' · ');
    return {
      subject: `Not on site yet: ${who || 'the crew'} at ${place || ctx.orderId || ''} (${ctx.start || ''})`,
      html: layout('Not on site yet', `${who || 'The crew'} should have started at ${ctx.start || 'the scheduled time'} and nobody has arrived 30 minutes later.`,
        rowsTable([['Who', who], ['Place', place], ['Order', ctx.orderId], ['Day', ctx.date], ['Start', ctx.start]]) +
        p('An arrival counts when they open the tech app at the place or take the first photo. Call them to see what happened.', true),
        OFFICE_FOOTER)
    };
  },

  /* Warehouse (14/10/2026): el tecnico pidio la llave del closet y en 20 min
     no contesto nadie (ni quien tiene llave ni el supervisor del area). */
  'key-no-answer'(ctx) {
    const o = ctx.order || {};
    const client = `${o.BusinessName || o.Title || ''}${o.ClientID ? ' (' + o.ClientID + ')' : ''}`;
    return {
      subject: `Closet key: nobody answered — ${ctx.who || 'a tech'} at ${o.BusinessName || o.ClientID || ''}${o.OrderID ? ' (' + o.OrderID + ')' : ''}`,
      html: layout('Closet key', `${ctx.who || 'A tech'} asked for the closet key and nobody has answered in 20 minutes.`,
        rowsTable([['Who is waiting', ctx.who], ['Client', client], ['Order', o.OrderID], ['Closet', ctx.where],
          ['Key holders', ctx.keys], ['Area supervisor', ctx.supervisor], ['Asked at', fmtDateTime(ctx.since)]]) +
        p('Call the key holders or the property contact so the tech can start.', true),
        OFFICE_FOOTER)
    };
  },

  'contact-form'(ctx) {
    return {
      subject: `Contact form: ${ctx.name || 'Portal visitor'}${ctx.clientId ? ' (' + ctx.clientId + ')' : ''}`,
      html: layout('Contact form', 'New message from the portal.',
        rowsTable([['Name', ctx.name], ['Email', ctx.email], ['Client ID', ctx.clientId]]) +
        quote(ctx.message || '') +
        (looksLikeEmail(ctx.email) ? p(`Reply to this email to answer ${esc(firstName(ctx.name) || 'them')} directly.`, true) : ''),
        OFFICE_FOOTER)
    };
  }
};

/* Estimado (28/09/2026, dueño): lo manda la oficina con el boton "Email
   to client" de Admin > QuickBooks > Estimates, con el PDF de QuickBooks
   adjunto y un boton para verlo en el portal (Processing > Estimates).
   ctx: order, docNumber, services, recipientName, attachmentName. */
function estimateTemplate(ctx) {
  const o = ctx.order || {};
  const num = ctx.docNumber ? 'Estimate ' + ctx.docNumber : 'Your estimate';
  const hi = firstName(ctx.recipientName);
  return {
    subject: `${num} from GS Solutions${o.BusinessName ? ' · ' + o.BusinessName : ''}`,
    html: layout('Estimate', (hi ? hi + ', here' : 'Here') + ` is ${ctx.docNumber ? 'estimate ' + ctx.docNumber : 'your estimate'}.`,
      p(ctx.attachmentName ? 'The estimate is attached to this email as a PDF.' : 'You can see the estimate in your portal.') +
      rowsTable([
        ['Estimate', ctx.docNumber || ''],
        ['Order', o.OrderID],
        ['Location', listHtml(locationLines(o)), true],
        ['Services', listHtml((ctx.services || []).map(serviceLine)), true]
      ]) +
      button('View your estimate', `${ORDERS_URL}/customer.html?tab=processing&sub=estimates&openOrder=` + encodeURIComponent(o.OrderID || '')) +
      p('In your portal you can ask for changes or approve the estimate. Questions? Reply to this email or call ' + OFFICE_PHONE + '.', true),
      'You got this email because GS Solutions prepared an estimate for you.')
  };
}

function clientIdTemplate(ctx) {
  return {
    subject: 'Your GS Solutions Client ID',
    html: layout('Client ID', "Here's your Client ID.",
      rowsTable([['Client ID', `<span style="font-size:20px;letter-spacing:1px;">${esc(ctx.clientId)}</span>`, true], ['Account', ctx.businessName]]) +
      button('Go to orders.gsocd.com', ORDERS_URL) +
      p("Didn't ask for this? You can ignore this email.", true),
      clientFooter('self'))
  };
}

/* Master ID (05/10/2026, dueño): la oficina crea el maestro en Admin >
   Developer > Master accounts y al manager le llega la invitacion, con un
   link de un solo uso que vence en 7 dias (Orders index.html?setup=).
   ctx: masterId, accountName, contactName, properties: [nombres], link,
   expiresAt. */
function masterInviteTemplate(ctx) {
  const hi = firstName(ctx.contactName);
  const props = (ctx.properties || []).filter(Boolean);
  return {
    subject: 'Set up your master account · GS Solutions',
    html: layout('Master account', 'Set up your master account',
      p((hi ? esc(hi) + ', GS' : 'GS') + ' Solutions created a master account' + (ctx.accountName ? ' for <b>' + esc(ctx.accountName) + '</b>' : '') +
        '. With it you sign in once and see all your properties.') +
      rowsTable([
        ['Master ID', `<span style="font-size:20px;letter-spacing:1px;">${esc(ctx.masterId)}</span>`, true],
        ['Properties', listHtml(props), true]
      ]) +
      button('Set up my account', ctx.link || ORDERS_URL) +
      p('This link works once and expires on ' + esc(fmtDay(ctx.expiresAt)) + ". To confirm it's you, we'll send a 6-digit code to this email.", true),
      "You got this email because GS Solutions set up a master account for you. Didn't expect it? You can ignore it.")
  };
}

/* El codigo de 6 digitos (15 min, 5 intentos). Nunca va en el asunto: el
   asunto queda en NotificationLog. ctx: code, minutes. */
function masterCodeTemplate(ctx) {
  return {
    subject: 'Your GS Solutions security code',
    html: layout('Security code', 'Your security code',
      p('Enter this code to finish setting up your master account.') +
      rowsTable([['Code', `<span style="font-size:26px;letter-spacing:6px;">${esc(ctx.code)}</span>`, true]]) +
      p('It expires in ' + esc(ctx.minutes || 15) + " minutes. Didn't ask for it? You can ignore this email.", true),
      clientFooter('self'))
  };
}

/* ===================== Graph ===================== */

async function fetchByField(g, listName, field, value) {
  const filter = encodeURIComponent(`fields/${field} eq '${String(value).replace(/'/g, "''")}'`);
  let url = g.siteListPath(listName) + `?$expand=fields&$top=200&$filter=${filter}`;
  const out = [];
  while (url) {
    const data = await g.graphFetch(url, { headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } });
    out.push(...(data.value || []));
    url = data['@odata.nextLink'] || null;
  }
  return out.filter(it => it.fields).map(it => Object.assign({ id: it.id }, it.fields));
}

/* meta (correos automaticos): si Microsoft no contesta y MAIL_OUTBOX esta prendido, entra a la fila de pendientes
   (lib/mail-outbox) y regresa { queued, id }; sin meta (lo que pide una persona con un boton) falla como siempre. */
async function sendMail(g, cfg, msg, meta) {
  let to = msg.to;
  let subject = msg.subject;
  const bcc = (msg.bcc || []).filter(looksLikeEmail);
  if (cfg.mode === 'test') {
    if (!cfg.testTo) throw new Error('NOTIFY_MODE=test but NOTIFY_TEST_TO is empty');
    subject = `[TEST → ${to.join(', ')}${bcc.length ? ' · bcc ' + bcc.join(', ') : ''}] ${subject}`;
    to = [cfg.testTo];
  }
  const message = {
    subject,
    body: { contentType: 'HTML', content: msg.html },
    toRecipients: to.map(a => ({ emailAddress: { address: a } }))
  };
  /* Copia oculta (estimados, 28/09/2026): solo en 'live'; en 'test' va en
     el asunto y todo se desvia a NOTIFY_TEST_TO. */
  if (cfg.mode === 'live' && bcc.length) message.bccRecipients = bcc.map(a => ({ emailAddress: { address: a } }));
  if (msg.replyTo && looksLikeEmail(msg.replyTo)) message.replyTo = [{ emailAddress: { address: msg.replyTo } }];
  if (msg.attachment && msg.attachment.buffer) {
    message.attachments = [{
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: msg.attachment.name,
      contentType: msg.attachment.contentType || 'application/pdf',
      contentBytes: Buffer.from(msg.attachment.buffer).toString('base64')
    }];
  }
  return require('./mail-outbox').send(g, cfg.from, message, meta || null);
}

/* Bitacora opcional: si la lista NotificationLog no existe (o le falta
   una columna), se ignora sin tumbar nada. */
async function logAttempt(g, entry) {
  try {
    await g.createListItem(LISTS.LOG, {
      Title: (entry.event || '') + ' ' + (entry.orderId || ''),
      OrderID: entry.orderId || '',
      Event: entry.event || '',
      Recipient: entry.recipient || '',
      Subject: String(entry.subject || '').slice(0, 250),
      Result: entry.result || '',
      Detail: String(entry.detail || '').slice(0, 1000),
      Mode: entry.mode || ''
    });
  } catch (e) { /* lista opcional */ }
}

/* ===================== puntos de entrada ===================== */

/* Correo al cliente de una orden.
   opts: { event, orderId, order?, services?, diff?, reason?, notes?,
           kind?, approved?, backToScheduling?, completedAt?,
           attachment?: { name, buffer },
           manual?: true (Admin a mano: sin ver preferencias, sin push),
           to?: [emails] (solo con manual), by? }
   order puede venir ya armado (fields de SharePoint, con cambios
   recien aplicados encima); si no, se lee de Orders. */
/* ===================== canales =====================
   Cada aviso al cliente sale por CORREO (Graph) y por PUSH (Web Push,
   gratis) a la misma persona. Un canal nuevo (p. ej. SMS) iria aqui,
   junto a clientPush: ver NOTES.md "Mensajes de texto (SMS)". */
let pushFactory = null;
try { pushFactory = require('gsocd-shared/lib/push'); } catch (e) {
  try { pushFactory = require('./push'); } catch (e2) { pushFactory = null; }
}
async function clientPush(g, opts) {
  try {
    if (typeof pushFactory !== 'function') return 0;
    return await pushFactory(g).pushClient(opts);
  } catch (e) { console.error('notify push:', e.message); return 0; }
}
function pushBody(o) {
  const place = [o.BuildingNumber ? 'Bldg ' + o.BuildingNumber : '', o.UnitNumber ? 'Unit ' + o.UnitNumber : ''].filter(Boolean).join(' · ');
  return [o.OrderID, place].filter(Boolean).join(' · ');
}

async function notifyClient(g, opts) {
  const cfg = await liveConfig(g);
  const event = opts && opts.event;
  const orderId = (opts && (opts.orderId || (opts.order && opts.order.OrderID))) || '';
  const result = { event, orderId, sent: false };
  if (cfg.mode === 'off') return Object.assign(result, { skipped: 'NOTIFY_MODE is off' });
  const tpl = CLIENT_TEMPLATES[event];
  const category = CATEGORY_OF[event];
  if (!tpl || !category) return Object.assign(result, { skipped: 'unknown event' });
  let recipients = [];
  let subject = '';
  try {
    let order = opts.order;
    if (!order || !order.ClientID) {
      const rows = await fetchByField(g, LISTS.ORDERS, 'OrderID', orderId);
      order = Object.assign({}, rows[0] || {}, opts.order || {});
    }
    order = Object.assign({ OrderID: orderId }, order);
    if (!order.ClientID) throw new Error('order has no ClientID');

    const [clients, contacts, addresses] = await Promise.all([
      fetchByField(g, LISTS.CLIENTS, 'ClientID', order.ClientID),
      fetchByField(g, LISTS.CONTACTS, 'ClientID', order.ClientID).catch(() => []),
      fetchByField(g, LISTS.ADDRESSES, 'ClientID', order.ClientID).catch(() => [])
    ]);
    const client = clients[0] || {};

    /* Mandado a mano desde Admin (30/09/2026, dueño: "un link para que
       cuando ya se creo la orden y no se envio un correo, se lo podamos
       enviar de forma manual"): la oficina lo pide a proposito, asi que
       no se ven las preferencias; y ella escoge a quien (opts.to). */
    const manual = !!(opts && opts.manual);
    if (!manual && !shouldSend(category, order, client)) {
      Object.assign(result, { skipped: CATEGORY_LABEL[category] + ' notifications are off' });
      await logAttempt(g, { event, orderId, result: 'Skipped', detail: result.skipped, mode: cfg.mode });
      return result;
    }
    const manualTo = manual && Array.isArray(opts.to) ? opts.to.map(x => String(x || '').trim()).filter(looksLikeEmail) : [];
    recipients = manualTo.length ? [{ email: manualTo.join(', '), name: opts.recipientName || '', source: 'manual' }] : pickRecipients(order, client, contacts, addresses);
    if (!recipients.length) {
      Object.assign(result, { skipped: 'no email on file' });
      await logAttempt(g, { event, orderId, result: 'Skipped', detail: result.skipped, mode: cfg.mode });
      return result;
    }

    let services = opts.services;
    if (!services && event === 'received') {
      services = await fetchByField(g, LISTS.ORDER_SERVICES, 'OrderID', orderId).catch(() => []);
    }
    let attachment = opts.attachment && opts.attachment.buffer ? opts.attachment : null;
    if (attachment && Buffer.byteLength(attachment.buffer) > MAX_ATTACHMENT_BYTES) attachment = null;

    const rendered = tpl(Object.assign({}, opts, {
      order, services, recipientName: recipients.length === 1 ? recipients[0].name : '',
      attachmentName: attachment ? attachment.name : ''
    }));
    subject = rendered.subject;
    const toList = manualTo.length ? manualTo : recipients.map(r => r.email);
    const sources = recipients.map(r => r.source).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    const q = await sendMail(g, cfg, { to: toList, subject, html: rendered.html, attachment, replyTo: cfg.replyTo },
      manual ? null : { audience: 'client', event, orderId, kind: opts.kind || '' });
    Object.assign(result, { sent: true, to: toList.join(', '), source: sources }, q ? { queued: q.id } : {});
    /* Push al celular de esa misma persona (27/09/2026). Solo en 'live':
       en 'test' (Preview) nunca le llega nada a un cliente real. A mano
       (manual) solo va el correo, a quien escogio la oficina. */
    if (cfg.mode === 'live' && !manual) {
      result.pushed = 0;
      for (const recipient of recipients) result.pushed += (await clientPush(g, { order, recipient, category, title: subject,
        body: pushBody(order), url: event === 'visit-check' ? '/customer.html?confirmVisit=' + encodeURIComponent(order.OrderID)
          : /^recurring-/.test(event) ? '/customer.html?tab=recurring' : '/customer.html?openOrder=' + encodeURIComponent(order.OrderID),
        tag: order.OrderID + '-' + event })) || 0;
    }
    await logAttempt(g, { event, orderId, recipient: toList.join(', '), subject, result: q ? 'Queued' : 'Sent', detail: (q ? 'Microsoft did not answer; waiting to retry (#' + q.id + '); ' : '') + (manual ? 'sent by hand' + (opts.by ? ' by ' + opts.by : '') : 'recipient: ' + sources), mode: cfg.mode });
  } catch (e) {
    Object.assign(result, { error: e && e.message ? e.message : String(e) });
    console.error('notifyClient ' + event + ' ' + orderId + ':', result.error);
    await logAttempt(g, { event, orderId, recipient: recipients.map(r => r.email).join(', '), subject, result: 'Failed', detail: result.error, mode: cfg.mode });
  }
  return result;
}

/* Aviso a la oficina. opts: { event, order?, orderId?, ...campos de la
   plantilla, replyTo? } */
async function notifyOffice(g, opts) {
  const cfg = await liveConfig(g);
  const event = opts && opts.event;
  const orderId = (opts && (opts.orderId || (opts.order && opts.order.OrderID))) || '';
  const result = { event, orderId, sent: false };
  if (cfg.mode === 'off') return Object.assign(result, { skipped: 'NOTIFY_MODE is off' });
  const tpl = OFFICE_TEMPLATES[event];
  if (!tpl) return Object.assign(result, { skipped: 'unknown event' });
  /* opts.to (18/10/2026): a quien se escogio en Developer (correo de llegadas); si no trae ninguno valido, la oficina. */
  const picked = ((opts && opts.to) || []).map(a => String(a || '').trim()).filter(looksLikeEmail);
  const officeTo = picked.length ? picked : opts && opts.alert ? cfg.alertTo : cfg.officeTo;
  if (!officeTo.length) return Object.assign(result, { skipped: 'NOTIFY_OFFICE_TO is empty' });
  let subject = '';
  try {
    let order = opts.order;
    if (orderId && (!order || !order.ClientID)) {
      const rows = await fetchByField(g, LISTS.ORDERS, 'OrderID', orderId);
      order = Object.assign({}, rows[0] || {}, opts.order || {});
    }
    /* Orden nueva ya lista: el contacto del cliente, como en el "Site ready" de antes. */
    let contact = opts.contact || '';
    if (!contact && event === 'client-request' && (opts.ready || []).some(r => r.date) && order && order.ClientID) {
      try { const c = (await fetchByField(g, LISTS.CLIENTS, 'ClientID', order.ClientID))[0] || {}; contact = [c.ClientName || '', c.Phone || ''].filter(Boolean).join(' · '); } catch (e) { contact = ''; }
    }
    const rendered = tpl(Object.assign({}, opts, { contact, order: Object.assign({ OrderID: orderId }, order || {}), at: opts.at || new Date().toISOString() }));
    subject = rendered.subject;
    const replyTo = opts.replyTo || (event === 'contact-form' ? opts.email : '');
    /* Los avisos de errores (app-error) no esperan: viejos ya no sirven. El de 24 h de la fila si (queue: true). */
    const queue = !(opts.alert && event === 'app-error' && !opts.queue);
    const q = await sendMail(g, cfg, { to: officeTo, subject, html: rendered.html, replyTo }, queue ? { audience: opts.alert ? 'alert' : 'office', event, orderId } : null);
    Object.assign(result, { sent: true, to: officeTo.join(', ') }, q ? { queued: q.id } : {});
    await logAttempt(g, { event, orderId, recipient: officeTo.join(', '), subject, result: q ? 'Queued' : 'Sent', detail: q ? 'Microsoft did not answer; waiting to retry (#' + q.id + ')' : '', mode: cfg.mode });
  } catch (e) {
    Object.assign(result, { error: e && e.message ? e.message : String(e) });
    console.error('notifyOffice ' + event + ' ' + orderId + ':', result.error);
    await logAttempt(g, { event, orderId, recipient: officeTo.join(', '), subject, result: 'Failed', detail: result.error, mode: cfg.mode });
  }
  return result;
}

/* Estimado al cliente (28/09/2026). opts: { order, to: [emails], bcc:
   [emails], docNumber, services, attachment: { name, buffer } }. Lo pide
   una persona de la oficina con el boton, a los correos que ella confirmo:
   no pasa por las preferencias de notificaciones. */
async function sendEstimateEmail(g, opts) {
  const cfg = await liveConfig(g);
  const order = (opts && opts.order) || {};
  const orderId = order.OrderID || '';
  const result = { event: 'estimate', orderId, sent: false };
  if (cfg.mode === 'off') return Object.assign(result, { skipped: 'NOTIFY_MODE is off' });
  const to = ((opts && opts.to) || []).map(s => String(s || '').trim()).filter(looksLikeEmail);
  if (!to.length) return Object.assign(result, { skipped: 'bad email' });
  let subject = '';
  try {
    let attachment = opts.attachment && opts.attachment.buffer ? opts.attachment : null;
    if (attachment && Buffer.byteLength(attachment.buffer) > MAX_ATTACHMENT_BYTES) attachment = null;
    const rendered = estimateTemplate(Object.assign({}, opts, { order, recipientName: opts.recipientName || '', attachmentName: attachment ? attachment.name : '' }));
    subject = rendered.subject;
    await sendMail(g, cfg, { to, bcc: opts.bcc || [], subject, html: rendered.html, attachment, replyTo: cfg.replyTo });
    Object.assign(result, { sent: true, to: to.join(', '), attached: !!attachment });
    await logAttempt(g, { event: 'estimate', orderId, recipient: to.join(', '), subject, result: 'Sent', detail: 'estimate ' + (opts.docNumber || ''), mode: cfg.mode });
  } catch (e) {
    Object.assign(result, { error: e && e.message ? e.message : String(e) });
    console.error('sendEstimateEmail ' + orderId + ':', result.error);
    await logAttempt(g, { event: 'estimate', orderId, recipient: to.join(', '), subject, result: 'Failed', detail: result.error, mode: cfg.mode });
  }
  return result;
}

/* Recuperar Client ID: sale siempre (lo pidio el mismo cliente) al
   email con que lo pidio, que ya se verifico contra Clients.Contact. */
async function sendClientIdEmail(g, opts) {
  const cfg = await liveConfig(g);
  const result = { event: 'client-id', sent: false };
  if (cfg.mode === 'off') return Object.assign(result, { skipped: 'NOTIFY_MODE is off' });
  const to = String((opts && opts.to) || '').trim();
  if (!looksLikeEmail(to)) return Object.assign(result, { skipped: 'bad email' });
  let subject = '';
  try {
    const rendered = clientIdTemplate(opts);
    subject = rendered.subject;
    await sendMail(g, cfg, { to: [to], subject, html: rendered.html, replyTo: cfg.replyTo });
    Object.assign(result, { sent: true, to });
    await logAttempt(g, { event: 'client-id', recipient: to, subject, result: 'Sent', detail: opts.clientId, mode: cfg.mode });
  } catch (e) {
    Object.assign(result, { error: e && e.message ? e.message : String(e) });
    console.error('sendClientIdEmail:', result.error);
    await logAttempt(g, { event: 'client-id', recipient: to, subject, result: 'Failed', detail: result.error, mode: cfg.mode });
  }
  return result;
}

/* Master ID: invitacion (kind 'invite') o codigo (kind 'code'). Sale
   siempre a ese correo (lo pidio la oficina o el mismo manager), sin
   preferencias. En el log va el Master ID, nunca el codigo ni el link. */
async function sendMasterEmail(g, opts) {
  const cfg = await liveConfig(g);
  const kind = opts && opts.kind === 'code' ? 'code' : 'invite';
  const event = 'master-' + kind;
  const result = { event, sent: false };
  if (cfg.mode === 'off') return Object.assign(result, { skipped: 'NOTIFY_MODE is off' });
  const to = String((opts && opts.to) || '').trim();
  if (!looksLikeEmail(to)) return Object.assign(result, { skipped: 'bad email' });
  let subject = '';
  try {
    const rendered = kind === 'code' ? masterCodeTemplate(opts) : masterInviteTemplate(opts);
    subject = rendered.subject;
    await sendMail(g, cfg, { to: [to], subject, html: rendered.html, replyTo: cfg.replyTo });
    Object.assign(result, { sent: true, to });
    await logAttempt(g, { event, recipient: to, subject, result: 'Sent', detail: opts.masterId || '', mode: cfg.mode });
  } catch (e) {
    Object.assign(result, { error: e && e.message ? e.message : String(e) });
    console.error('sendMasterEmail ' + kind + ':', result.error);
    await logAttempt(g, { event, recipient: to, subject, result: 'Failed', detail: result.error, mode: cfg.mode });
  }
  return result;
}

/* Una linea en los logs de Vercel por CADA intento (mandado, saltado o
   fallido), con el porque. Antes solo quedaba rastro cuando fallaba: un
   correo aceptado por Microsoft o saltado por preferencias no dejaba
   nada y no habia como saber que paso (25/09/2026). */
function logged(name, fn) {
  return async (g, opts) => {
    const r = await fn(g, opts);
    const cfg = config();
    try {
      console.log('[notify] ' + name + ' ' + JSON.stringify({
        event: r.event, orderId: r.orderId || '', sent: r.sent, queued: r.queued || 0, to: r.to || '',
        skipped: r.skipped || '', error: r.error || '', mode: cfg.mode, from: cfg.from
      }));
    } catch (e) { /* nunca truena por el log */ }
    return r;
  };
}

module.exports = {
  notifyClient: logged('client', notifyClient),
  notifyOffice: logged('office', notifyOffice),
  /* A NOTIFY_ALERT_TO (CFO@gsocd.com): algo de la app no esta saliendo. */
  notifyAlert: logged('alert', (g, opts) => notifyOffice(g, Object.assign({}, opts, { alert: true }))),
  sendClientIdEmail: logged('client-id', sendClientIdEmail),
  sendEstimateEmail: logged('estimate', sendEstimateEmail),
  sendMasterEmail: logged('master', sendMasterEmail),
  /* Admin › Developer › Settings › Emails the app uses (CFO 07/12/2026): lib/app-emails install / addresses(). */
  setAddresses,
  addresses,
  /* Company contact del pie (CFO 07/12/2026): el portal da fn() -> { phone, email }; sin darlo, lo de siempre. */
  setContact,
  contactNow,
  /* expuestas para pruebas y para que cada backend arme su diff */
  shouldSend,
  pickRecipient,
  pickRecipients,
  idList,
  matchAddress,
  fmtDay,
  serviceLine,
  contractServiceLine,
  CLIENT_TEMPLATES,
  OFFICE_TEMPLATES,
  clientIdTemplate,
  estimateTemplate,
  masterInviteTemplate,
  masterCodeTemplate
};
