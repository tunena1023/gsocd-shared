/* lib/reopen-work.test.js -- "Reopen" de Tech y de Admin (CFO 18/12/2026). Correr: node lib/reopen-work.test.js */
'use strict';
const RW = require('./reopen-work');
let fails = 0;
function assert(name, cond, info) { if (cond) console.log('OK   - ' + name); else { fails++; console.log('FAIL - ' + name, info !== undefined ? JSON.stringify(info) : ''); } }

function world() {
  const DB = { Orders: [], ServiceAssignments: [], OrderHistory: [] };
  let n = 1;
  const add = (list, fields) => { const it = { id: String(n++), fields: Object.assign({}, fields) }; DB[list].push(it); return it; };
  const deps = {
    lists: { ORDERS_LIST: 'Orders', SERVICE_ASSIGNMENTS_LIST: 'ServiceAssignments', ORDER_HISTORY_LIST: 'OrderHistory' },
    fetchByValues: async (list, field, values) => DB[list].filter(it => values.map(String).includes(String(it.fields[field]))),
    update: async (list, id, patch) => { const it = DB[list].find(x => x.id === id); Object.assign(it.fields, patch); return it; },
    create: async (list, fields) => add(list, fields),
    serviceDays: f => String(f.ScheduledDays || '').split(',').map(s => s.trim()).filter(Boolean),
    now: () => new Date('2026-12-18T21:55:00Z')
  };
  return { DB, add, deps };
}

(async () => {
  /* Caso real: GS-1065-1405, Cesar marco los 6 servicios por error (12/18). La oficina reabre la parte de "Cesar Flores, Edgar Camacho". */
  let w = world();
  w.add('Orders', { OrderID: 'GS-1065-1405', Status: 'Assigned', AssignByService: true });
  const svc = ['Baseboard Painting', 'Wall painting - Full Unit', 'Carpet removal'].map(s => w.add('ServiceAssignments',
    { OrderID: 'GS-1065-1405', ServiceName: s, AssignedTo: 'Cesar Flores, Edgar Camacho', ScheduledDate: '2026-12-11', WorkStatus: 'Pending Review', DoneBy: null }));
  const other = w.add('ServiceAssignments', { OrderID: 'GS-1065-1405', ServiceName: 'Ceiling Paint', AssignedTo: 'Juan Soto', ScheduledDate: '2026-12-11', WorkStatus: 'Pending Review' });
  const base = { orderId: 'GS-1065-1405', group: 'Cesar Flores, Edgar Camacho', changedBy: 'Fernanda Sordo', office: true, closedOk: false };

  let r = await RW.reopen(Object.assign({}, base, { note: ' ' }), w.deps);
  assert('sin nota: no deja (400) y no toca nada', r.status === 400 && /note/.test(r.body.error) && svc.every(s => s.fields.WorkStatus === 'Pending Review'), r);
  r = await RW.reopen(Object.assign({}, base, { note: 'Marked done by mistake' }), w.deps);
  assert('con nota: reabre los 3 de esa parte, todos los dias', r.status === 200 && r.body.reopened === 3 && svc.every(s => s.fields.WorkStatus === 'Not Started'), r);
  assert('la parte de otra persona no se toca', other.fields.WorkStatus === 'Pending Review');
  const h = w.DB.OrderHistory[0] && w.DB.OrderHistory[0].fields;
  const v = h ? JSON.parse(h.NewValue) : {};
  assert('historial: Reopened by Tech, por quien reabrio, con la nota, servicios, dia y office:true',
    h && h.ChangeType === 'Reopened by Tech' && h.ChangedBy === 'Fernanda Sordo' && h.Notes === 'Marked done by mistake' &&
    v.services.length === 3 && v.day === '2026-12-11' && v.office === true && /^GS-1065-1405-reopened-by-tech-\d+$/.test(h.Title), h);
  r = await RW.reopen(Object.assign({}, base, { note: 'again' }), w.deps);
  assert('otra vez (doble clic): ya no hay nada que reabrir (400) y no escribe otro historial', r.status === 400 && w.DB.OrderHistory.length === 1, r);

  /* Completed por la oficina, orden aun viva: tambien se reabre, y se quita el confirmado de esas personas */
  w = world();
  w.add('Orders', { OrderID: 'GS-2', Status: 'Assigned' });
  const c = w.add('ServiceAssignments', { OrderID: 'GS-2', ServiceName: 'Drywall', AssignedTo: 'Ana Lopez', ScheduledDate: '2026-12-10', WorkStatus: 'Completed', ConfirmedFor: 'Ana Lopez, Leo Diaz', DoneBy: 'Ana Lopez' });
  r = await RW.reopen({ orderId: 'GS-2', group: 'Ana Lopez', note: 'not finished', changedBy: 'cfo@gsocd.com', office: true, closedOk: false }, w.deps);
  assert('Completed (confirmado por la oficina): regresa a pendiente y se quita a Ana de ConfirmedFor y DoneBy', r.status === 200 && c.fields.WorkStatus === 'Not Started' && c.fields.ConfirmedFor === 'Leo Diaz' && c.fields.DoneBy === '', c.fields);

  /* Admin no reabre una orden ya cerrada (eso es Reactivate en History); Tech si (closedOk por omision) */
  w = world();
  const ord = w.add('Orders', { OrderID: 'GS-3', Status: 'Completed', TechMarkedComplete: true });
  w.add('ServiceAssignments', { OrderID: 'GS-3', ServiceName: 'Paint', AssignedTo: 'Ana Lopez', ScheduledDate: '2026-12-10', WorkStatus: 'Completed' });
  r = await RW.reopen({ orderId: 'GS-3', group: 'Ana Lopez', note: 'xyz', office: true, closedOk: false }, w.deps);
  assert('Admin: orden ya cerrada -> 400 "Use Reactivate in History", nada cambia', r.status === 400 && /Reactivate/.test(r.body.error) && ord.fields.Status === 'Completed', r);
  r = await RW.reopen({ orderId: 'GS-3', myName: 'ana lopez', day: '2026-12-10', note: 'xyz', changedBy: 'Ana Lopez' }, w.deps);
  assert('Tech (su parte, por nombre y dia): la orden cerrada vuelve a Assigned', r.status === 200 && ord.fields.Status === 'Assigned' && ord.fields.TechMarkedComplete === false, ord.fields);

  /* Dia: solo lo de ese dia, o uno de los dias de un servicio de varios dias */
  w = world();
  w.add('Orders', { OrderID: 'GS-4', Status: 'Assigned' });
  const d1 = w.add('ServiceAssignments', { OrderID: 'GS-4', ServiceName: 'A', AssignedTo: 'Ana Lopez', ScheduledDate: '2026-12-16', ScheduledDays: '2026-12-16,2026-12-17', WorkStatus: 'Pending Review' });
  const d2 = w.add('ServiceAssignments', { OrderID: 'GS-4', ServiceName: 'B', AssignedTo: 'Ana Lopez', ScheduledDate: '2026-12-20', WorkStatus: 'Pending Review' });
  r = await RW.reopen({ orderId: 'GS-4', myName: 'Ana Lopez', day: '2026-12-17', note: 'oops', changedBy: 'Ana Lopez' }, w.deps);
  assert('dia 12/17: solo el servicio que cae ese dia (varios dias)', r.status === 200 && d1.fields.WorkStatus === 'Not Started' && d2.fields.WorkStatus === 'Pending Review', r);
  r = await RW.reopen({ orderId: 'GS-4', myName: 'Ana Lopez', day: '17-12-2026', note: 'oops' }, w.deps);
  assert('dia mal escrito -> 400', r.status === 400, r);

  /* Orden completa marcada como hecha en Tech */
  w = world();
  const wo = w.add('Orders', { OrderID: 'GS-5', Status: 'Assigned', TechMarkedComplete: true, Supervisor: 'Ana Lopez' });
  r = await RW.reopen({ orderId: 'GS-5', wholeOrder: true, note: 'xyz', checkOrder: () => 'Only a supervisor can reopen someone else\'s work.' }, w.deps);
  assert('orden completa: el chequeo del portal manda (403) y no cambia nada', r.status === 403 && wo.fields.TechMarkedComplete === true, r);
  r = await RW.reopen({ orderId: 'GS-5', wholeOrder: true, note: 'closed by mistake', changedBy: 'cfo@gsocd.com', office: true, closedOk: false }, w.deps);
  const hw = w.DB.OrderHistory[0] && JSON.parse(w.DB.OrderHistory[0].fields.NewValue);
  assert('orden completa: TechMarkedComplete false e historial wholeOrder con office', r.status === 200 && r.body.reopened === 'order' && wo.fields.TechMarkedComplete === false && hw.wholeOrder === true && hw.office === true, hw);
  r = await RW.reopen({ orderId: 'GS-5', wholeOrder: true, note: 'again' }, w.deps);
  assert('orden completa otra vez: "not marked as done" (400)', r.status === 400 && /not marked as done/.test(r.body.error), r);

  /* Cancelada y no existe */
  w = world();
  w.add('Orders', { OrderID: 'GS-6', Status: 'Cancelled' });
  assert('cancelada -> 400', (await RW.reopen({ orderId: 'GS-6', group: 'X', note: 'xyz' }, w.deps)).status === 400);
  assert('no existe -> 404', (await RW.reopen({ orderId: 'GS-404', group: 'X', note: 'xyz' }, w.deps)).status === 404);
  assert('sin persona -> 400', (await RW.reopen({ orderId: 'GS-6x', note: 'xyz' }, w.deps)).status !== 200);

  /* El historial lo dice: "Reopened by office" (Admin) o "Reopened by tech" (Tech); el cliente no lo ve. */
  const oh = require('../order-history/order-history.js');
  const hr = (nv, by, at) => ({ ChangeType: 'Reopened by Tech', ChangedBy: by, ChangeDate: at, Notes: 'n', NewValue: JSON.stringify(nv) });
  const rows = [hr({ services: ['B'] }, 'Cesar Flores', '2026-12-17T21:00:00Z'), hr({ services: ['A'], office: true }, 'Fernanda Sordo', '2026-12-18T21:00:00Z')];
  const staff = oh.entriesPlain('GS-1', rows, { mode: 'staff' }), client = oh.entriesPlain('GS-1', rows, { mode: 'client' });
  assert('historial de Admin: "Reopened by tech" y "Reopened by office"; el cliente no ve ninguno',
    staff.length === 2 && staff[0].label === 'Reopened by tech' && staff[1].label === 'Reopened by office' && client.length === 0, staff.map(e => e.label));

  console.log(fails ? '\n' + fails + ' FAIL' : '\nTodo OK');
  process.exit(fails ? 1 : 0);
})();
