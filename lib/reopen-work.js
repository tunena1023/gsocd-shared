/* ============================================================
   lib/reopen-work.js -- "Reopen": regresa a pendiente trabajo que se marco como hecho por error. La misma regla para
   Tech (reopen-service-part.js, 27/09/2026) y Admin (reopen-work.js, CFO 18/12/2026: "pon ese mismo boton del lado de
   admin y que pida nota"). Cada portal revisa QUIEN puede (sesion de Tech o Developer › Access en Admin) y llama aqui.

   reopen(opts, deps) -> { status, body } (lo que el handler contesta)
   opts:
     orderId     la orden (GS-...)
     note        obligatoria (3 letras o mas)
     changedBy   nombre de quien reabre (historial)
     wholeOrder  true = orden de toda-la-orden marcada como hecha en Tech (TechMarkedComplete), antes de que la cierren
     day         YYYY-MM-DD: solo lo de ese dia (Tech). Vacio = todos los dias (Admin, por persona)
     group       la parte de la persona: AssignedTo tal cual (el encabezado "por persona" de Admin, o forAssignedTo de Tech)
     myName      Tech, su propia parte: los servicios donde aparece su nombre (en vez de group)
     people      nombres a los que se les quita el "hecho/confirmado" (ConfirmedFor / DoneBy); de arranque, los de group o myName
     notesPrefix texto antes de la nota (Tech: "Reopened for X: ")
     office      true = lo reabrio la oficina (el historial lo dice: "Reopened by office")
     closedOk    false = si la oficina ya cerro la orden (Completed) no se reabre aqui (Admin: eso es Reactivate en History)
     checkOrder  fn(fields de la orden) -> '' o el error 403 (Tech: la orden completa solo la reabre su cuadrilla o un supervisor)
   deps: { fetchByValues(list, field, values), update(list, id, patch), create(list, fields), lists: { ORDERS_LIST,
           SERVICE_ASSIGNMENTS_LIST, ORDER_HISTORY_LIST }, serviceDays(fields) -> [YYYY-MM-DD], now() }

   El historial es siempre "Reopened by Tech" (lo leen Tech para borrar el "lo marco X" y el historial del cliente para
   no enseñar dos veces el "Service completed"); con office:true el NewValue lo dice y se ve "Reopened by office".
============================================================ */
'use strict';

const namesOf = v => String(v || '').split(',').map(n => n.trim()).filter(Boolean);
const low = v => String(v || '').trim().toLowerCase();
const res = (status, body) => ({ status, body });

async function reopen(opts, deps) {
  const o = opts || {}, d = deps || {}, L = d.lists || {};
  const orderId = String(o.orderId || '').trim();
  const note = String(o.note || '').trim();
  const now = () => (d.now ? d.now() : new Date());
  if (!orderId) return res(400, { error: 'orderId is required' });
  const wholeOrder = o.wholeOrder === true;
  const day = String(o.day || '').slice(0, 10);
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return res(400, { error: 'day is required' });
  if (note.length < 3) return res(400, { error: 'Please add a short note explaining why you are reopening it.' });
  const changedBy = String(o.changedBy || '').trim();

  const orderItem = (await d.fetchByValues(L.ORDERS_LIST, 'OrderID', [orderId])).filter(it => it && it.fields && String(it.fields.OrderID) === orderId)[0];
  if (!orderItem) return res(404, { error: 'Order not found.' });
  const of = orderItem.fields;
  if (of.Status === 'Cancelled') return res(400, { error: 'This order is cancelled.' });
  if (o.closedOk === false && of.Status === 'Completed') return res(400, { error: 'The office already closed this order. Use Reactivate in History.' });
  const notes = (o.notesPrefix || '') + note;
  const extra = o.office ? { office: true } : {};

  if (wholeOrder) {
    if (!(of.TechMarkedComplete === true || of.TechMarkedComplete === 'true')) return res(400, { error: 'This order is not marked as done.' });
    if (of.Status === 'Completed') return res(400, { error: 'The office already closed this order.' });
    if (typeof o.checkOrder === 'function') { const why = o.checkOrder(of); if (why) return res(403, { error: why }); }
    await d.update(L.ORDERS_LIST, orderItem.id, { TechMarkedComplete: false });
    await d.create(L.ORDER_HISTORY_LIST, {
      Title: orderId + '-reopened-by-tech-' + now().getTime(),
      OrderID: orderId,
      ChangeType: 'Reopened by Tech',
      ChangedBy: changedBy,
      ChangeDate: now().toISOString(),
      Notes: notes,
      NewValue: JSON.stringify(Object.assign({ wholeOrder: true, services: [], note }, extra))
    });
    return res(200, { success: true, reopened: 'order' });
  }

  const group = String(o.group || '').trim();
  const myName = String(o.myName || '').trim();
  if (!group && !myName) return res(400, { error: 'Whose work? (person is required)' });
  const rows = (await d.fetchByValues(L.SERVICE_ASSIGNMENTS_LIST, 'OrderID', [orderId])).filter(it => it && it.fields && String(it.fields.OrderID) === orderId);
  const inGroup = it => group
    ? String(it.fields.AssignedTo || '').trim() === group
    : namesOf(it.fields.AssignedTo).some(n => low(n) === low(myName));
  /* el dia, o uno de los dias de un servicio de varios dias (Assign by service › Days, CFO 15/12/2026) */
  const onDay = f => !day || String(f.ScheduledDate || '').slice(0, 10) === day || (d.serviceDays ? d.serviceDays(f) : []).includes(day);
  const targets = rows.filter(it => inGroup(it) && onDay(it.fields) &&
    (it.fields.WorkStatus === 'Completed' || it.fields.WorkStatus === 'Pending Review'));
  if (!targets.length) return res(400, { error: day ? 'There is nothing marked done to reopen for that day.' : 'There is nothing marked done to reopen.' });

  /* Regresan a pendientes; se quita el "hecho/confirmado" de esas personas si la lista lo trae (ConfirmedFor / DoneBy). */
  const people = (Array.isArray(o.people) && o.people.length ? o.people : namesOf(group || myName)).map(low);
  await Promise.all(targets.map(t => {
    const patch = { WorkStatus: 'Not Started' };
    ['ConfirmedFor', 'DoneBy'].forEach(k => {
      if (t.fields[k] !== undefined) patch[k] = namesOf(t.fields[k]).filter(n => people.indexOf(low(n)) === -1).join(', ');
    });
    return d.update(L.SERVICE_ASSIGNMENTS_LIST, t.id, patch);
  }));
  /* Si la orden ya estaba cerrada completa (solo Tech llega aqui con Completed), vuelve a estar viva. */
  if (of.Status === 'Completed') await d.update(L.ORDERS_LIST, orderItem.id, { Status: 'Assigned', TechMarkedComplete: false });
  const services = targets.map(t => t.fields.ServiceName);
  const days = [...new Set(targets.map(t => String(t.fields.ScheduledDate || '').slice(0, 10)).filter(Boolean))].sort();
  await d.create(L.ORDER_HISTORY_LIST, {
    Title: orderId + '-reopened-by-tech-' + now().getTime(),
    OrderID: orderId,
    ChangeType: 'Reopened by Tech',
    ChangedBy: changedBy,
    ChangeDate: now().toISOString(),
    Notes: notes,
    NewValue: JSON.stringify(Object.assign({ serviceName: services.join(', '), services, day: day || days[0] || '', note },
      o.forAssignedTo ? { forAssignedTo: o.forAssignedTo } : {}, extra))
  });
  return res(200, { success: true, reopened: services.length, services });
}

module.exports = { reopen, namesOf };
