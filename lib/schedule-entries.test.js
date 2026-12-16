const E = require('./schedule-entries');
let fails = 0;
function assert(name, cond, info) { if (cond) console.log('OK   - ' + name); else { fails++; console.log('FAIL - ' + name, info !== undefined ? JSON.stringify(info) : ''); } }

const times = { 'J-1': { Level1Minutes: 30, Level2Minutes: 45 }, 'J-2': { Level1Minutes: 20 }, 'R-1': { Level1Minutes: 120 } };
const svc = (n, sku, lv, extra) => Object.assign({ Category: 'Janitorial', ServiceName: n, SubOption: sku, Level: lv || 'Level 1', Quantity: '' }, extra || {});
const orders = [
  { OrderID: 'A', ClientID: 'C1', BusinessName: 'Senior Lofts', Status: 'Assigned', Division: 'Mixed', BuildingNumber: '1521', UnitNumber: '501',
    Address: '1 Main', City: 'Dallas', Supervisor: 'Josafat Gamez, Luis Cruz', DispatchDate: '2026-09-28T12:00:00Z', ServiceWindow: '5:00 AM - 8:00 AM',
    ServicesDetailed: [svc('Dusting', 'J-1', 'Level 2'), svc('Vacuuming', 'J-2'), svc('Wall painting', 'R-1', '', { Category: 'Commercial' }), svc('Gone', 'J-2', '', { NotCompleted: true })] },
  { OrderID: 'B', ClientID: 'C1', Status: 'Received', AssignByService: true, DispatchDate: '', ServicesDetailed: [svc('Dusting', 'J-1'), svc('Vacuuming', 'J-2')] },
  { OrderID: 'C', ClientID: 'C1', Status: 'Cancelled', Supervisor: 'X', DispatchDate: '2026-09-28T12:00:00Z' },
  { OrderID: 'D', ClientID: 'C1', Status: 'Inspection', InspectionDate: '2026-09-29T15:00:00Z', InspectionWindow: '2:00 PM - 5:00 PM', InspectionBy: 'Rita Moreno', ServicesDetailed: [svc('Dusting', 'J-1')] },
  { OrderID: 'C1-REC5', ClientID: 'C1', Status: 'Recurring Scheduled', RecurringServiceID: '12', DispatchDate: '2026-09-30T12:00:00Z', ServiceWindow: '9:00 AM - 11:00 AM', Supervisor: 'Ana Lopez', ServicesDetailed: [svc('Dusting', 'J-1')] },
  { OrderID: 'E', ClientID: 'C1', Status: 'Assigned', Archived: true, Supervisor: 'X', DispatchDate: '2026-09-28T12:00:00Z' }
];
const sas = [
  { OrderID: 'A', Category: 'Commercial', ServiceName: 'Wall painting', AssignedTo: 'Rita Moreno', ScheduledDate: '2026-09-28', WorkStatus: 'Not Started' },
  { OrderID: 'B', Category: 'Janitorial', ServiceName: 'Dusting', AssignedTo: 'Leo Diaz', ScheduledDate: '2026-09-29', WorkStatus: 'Completed' },
  { OrderID: 'B', Category: 'Janitorial', ServiceName: 'Vacuuming', AssignedTo: 'Leo Diaz, Ana Lopez', ScheduledDate: '2026-09-30', WorkStatus: 'Not Started' }
];
const contracts = [{ id: '12', clientId: 'C1', buildingNumber: '1600', division: 'Janitorial', services: [svc('Dusting', 'J-1')], daysOfWeek: 'Mon,Wed', time: '9:00', totalHours: 4, expirationDate: '2026-10-05', people: ['Ana Lopez'] }];
const recurringDates = (c, from, to) => ['2026-09-28', '2026-09-30', '2026-10-05', '2026-10-07'];
const list = E.build({ from: '2026-09-28', to: '2026-10-10', today: '2026-09-27', orders, serviceAssignments: sas, contracts, recurringDates,
  clientsById: { C1: { name: 'Senior Lofts', address: '9 Office Rd' } }, timesBySku: times });
const byKey = k => list.find(e => e.key === k);

const a = byKey('order:A');
assert('Whole order: crew, window, start/end from the window', a && a.people.join() === 'Josafat Gamez,Luis Cruz' && a.start === '05:00' && a.end === '08:00' && a.date === '2026-09-28', a);
assert('Whole order: services minus the one assigned apart and minus NotCompleted', a && a.services.map(s => s.name).join() === 'Dusting,Vacuuming', a && a.services);
assert('Whole order: minutes with levels (45 + 20)', a && a.minutes === 65, a && a.minutes);
assert('Whole order: address, unit, building', a && a.address === '1 Main, Dallas' && a.unit === '501' && a.building === '1521');
const ra = byKey('service:A:Rita Moreno:2026-09-28');
assert('Service assigned apart on a whole order: its own entry for Rita, same window', ra && ra.services[0].name === 'Wall painting' && ra.start === '05:00' && ra.kind === 'service', ra);
assert('By service: one entry per person(s) and day', byKey('service:B:Leo Diaz:2026-09-29') && byKey('service:B:Leo Diaz, Ana Lopez:2026-09-30'));
assert('By service: all rows completed -> Completed', byKey('service:B:Leo Diaz:2026-09-29').status === 'Completed');
assert('By service: no window -> start from nothing, no invented time', byKey('service:B:Leo Diaz, Ana Lopez:2026-09-30').start === '');
assert('Cancelled and archived orders are left out', !list.some(e => e.orderId === 'C' || e.orderId === 'E'));
const d = byKey('inspection:D');
assert('Inspection: supervisor, day and window', d && d.people[0] === 'Rita Moreno' && d.start === '14:00' && d.end === '17:00' && d.date === '2026-09-29', d);
assert('Generated recurring visit shows as recurring with its crew', byKey('order:C1-REC5') && byKey('order:C1-REC5').kind === 'recurring' && byKey('order:C1-REC5').people[0] === 'Ana Lopez');
assert('Contract: no projected visit on a day that already has its REC order', !byKey('recurring:12:2026-09-30'));
assert('Contract: projected visits up to its end date only', byKey('recurring:12:2026-09-28') && byKey('recurring:12:2026-10-05') && !byKey('recurring:12:2026-10-07'));
const p = byKey('recurring:12:2026-09-28');
assert('Projected visit: planned, start time only (no end, owner 18/10), people, minutes from services', p && p.planned === true && p.start === '09:00' && p.end === '' && p.people[0] === 'Ana Lopez' && p.minutes === 30, p);
const keys = list.map(e => e.date + ' ' + (e.start || '99'));
assert('Sorted by day, then start time', keys.every((k, i) => i === 0 || keys[i - 1] <= k), keys);
assert('windowTimes / to24', E.windowTimes('11:00 AM - 2:00 PM').start === '11:00' && E.windowTimes('11:00 AM - 2:00 PM').end === '14:00' && E.to24('12:30 AM') === '00:30');
assert('dayOf uses Chicago (late UTC is still the same local day)', E.dayOf('2026-09-29T03:00:00Z') === '2026-09-28');
const past = E.build({ from: '2026-09-20', to: '2026-09-30', today: '2026-09-27', contracts, recurringDates: () => ['2026-09-21', '2026-09-28'] });
assert('Contract: no projected visits before today', !past.some(e => e.date === '2026-09-21') && past.some(e => e.date === '2026-09-28'), past.map(e => e.date));
const est = E.estimate(E.liveServices([svc('Dusting', 'J-1', 'Level 2', { Quantity: 2 }), svc('Vacuuming', 'J-2'), svc('Gone', 'J-2', '', { NotCompleted: true }), svc('No time', 'X-9')]), times);
assert('estimate: level minutes x quantity, NotCompleted left out, missing counted', est.minutes === 45 * 2 + 20 && est.missing === 1, est);
/* Proyecto que salta el domingo (17/10/2026): vie, sab y lun siguen siendo un solo proyecto de 3 dias. */
const proj = E.build({ from: '2026-10-01', to: '2026-10-07', today: '2026-10-01',
  orders: [{ OrderID: 'P', ClientID: 'C1', Status: 'Assigned', Supervisor: 'Sam Ortiz', DispatchDate: '2026-10-02T12:00:00Z', ServiceWindow: '8:00 AM - 11:00 AM', ServicesDetailed: [svc('Wall painting', 'R-1')] }],
  crewDays: { P: { '2026-10-02': ['Sam Ortiz'], '2026-10-03': ['Sam Ortiz'], '2026-10-05': ['Sam Ortiz'] } }, timesBySku: times });
const pd = proj.filter(e => e.orderId === 'P').map(e => e.date + ' ' + e.dayIndex + '/' + e.dayCount);
assert('Project over a Sunday: Fri, Sat and Mon are days 1-3 of 3', pd.join() === '2026-10-02 1/3,2026-10-03 2/3,2026-10-05 3/3', pd);
const gap = E.build({ from: '2026-10-01', to: '2026-10-09', today: '2026-10-01',
  orders: [{ OrderID: 'Q', ClientID: 'C1', Status: 'Assigned', Supervisor: 'Sam Ortiz', DispatchDate: '2026-10-02T12:00:00Z', ServicesDetailed: [svc('Wall painting', 'R-1')] }],
  crewDays: { Q: { '2026-10-02': ['Sam Ortiz'], '2026-10-06': ['Sam Ortiz'] } }, timesBySku: times });
assert('A row days later (not just a Sunday) is not a day 2', gap.filter(e => e.orderId === 'Q').length === 1, gap.filter(e => e.orderId === 'Q').map(e => e.date));
/* Festivo en medio (18/10/2026): miercoles 25/11 + Thanksgiving 26/11 -> 25, 27 y 28 son un solo proyecto de 3 dias. */
const hol = E.build({ from: '2026-11-22', to: '2026-11-30', today: '2026-11-20', holidays: ['2026-11-26'],
  orders: [{ OrderID: 'H', ClientID: 'C1', Status: 'Assigned', Supervisor: 'Sam Ortiz', DispatchDate: '2026-11-25T12:00:00Z', ServiceWindow: '8:00 AM - 11:00 AM', ServicesDetailed: [svc('Wall painting', 'R-1')] }],
  crewDays: { H: { '2026-11-25': ['Sam Ortiz'], '2026-11-27': ['Sam Ortiz'], '2026-11-28': ['Sam Ortiz'] } }, timesBySku: times });
const hd = hol.filter(e => e.orderId === 'H').map(e => e.date + ' ' + e.dayIndex + '/' + e.dayCount);
assert('Project over a holiday: Wed, Fri and Sat are days 1-3 of 3', hd.join() === '2026-11-25 1/3,2026-11-27 2/3,2026-11-28 3/3', hd);
const noHol = E.build({ from: '2026-11-22', to: '2026-11-30', today: '2026-11-20',
  orders: [{ OrderID: 'H', ClientID: 'C1', Status: 'Assigned', Supervisor: 'Sam Ortiz', DispatchDate: '2026-11-25T12:00:00Z', ServicesDetailed: [svc('Wall painting', 'R-1')] }],
  crewDays: { H: { '2026-11-25': ['Sam Ortiz'], '2026-11-27': ['Sam Ortiz'] } }, timesBySku: times });
assert('Without the holiday list, the gap is still not joined', noHol.filter(e => e.orderId === 'H').length === 1);
/* Dias festivos (CFO 09/12/2026, lib/holiday-note): la visita del 25 se paso al 23; la del 24 no va. */
const holOrders = [
  { OrderID: 'GS-1-REC1', ClientID: 'C1', Status: 'Recurring Scheduled', RecurringServiceID: '45', AssignByService: false, Supervisor: 'Norma Castillo',
    DispatchDate: '2026-12-23T08:00:00Z', ServiceWindow: '6:00 AM', ServicesDetailed: [svc('Dusting', 'J-1')],
    InternalNotes: 'Holiday: moved from Fri 12/25 to Wed 12/23 (Christmas Day (Fri 12/25)), confirmed with the customer (Fernanda 12/07-12/08).' },
  { OrderID: 'GS-2-REC2', ClientID: 'C1', Status: 'Cancelled', RecurringServiceID: '46', DispatchDate: '2026-12-24T08:00:00Z', ServiceWindow: '5:00 PM',
    InternalNotes: 'Holiday: Christmas Eve (Thu 12/24) - no service, confirmed with the customer (Holiday Schedule, Fernanda 12/07).' },
  { OrderID: 'GS-2-REC3', ClientID: 'C1', Status: 'Cancelled', RecurringServiceID: '46', DispatchDate: '2026-12-22T08:00:00Z', InternalNotes: 'Client asked to skip' }
];
const holContracts = [
  { id: '45', clientId: 'C1', services: [svc('Dusting', 'J-1')], daysOfWeek: 'Wed,Fri', time: '6:00', people: ['Norma Castillo'] },
  { id: '46', clientId: 'C1', services: [svc('Dusting', 'J-1')], daysOfWeek: 'Thu', time: '17:00', people: ['Fatima Calvillo'] }
];
const holDates = c => c.id === '45' ? ['2026-12-23', '2026-12-25'] : ['2026-12-24'];
const holArgs = { from: '2026-12-20', to: '2026-12-26', today: '2026-12-09', orders: holOrders, contracts: holContracts, recurringDates: holDates, timesBySku: times };
const plain = E.build(holArgs);
assert('Moved for a holiday: no "Planned" ghost on the original day', !plain.some(e => e.planned && e.contractId === '45' && e.date === '2026-12-25'), plain.filter(e => e.planned));
assert('Without withHolidays: nothing gray, the cancelled one stays out, no holiday field', !plain.some(e => e.status === 'Holiday' || e.holiday) && !plain.some(e => e.orderId === 'GS-2-REC2'));
const withH = E.build(Object.assign({ withHolidays: true }, holArgs));
const away = withH.find(e => e.key === 'holiday:GS-1-REC1:2026-12-25');
assert('withHolidays: gray card on the original day', away && away.status === 'Holiday' && away.minutes === 0 && away.holiday.kind === 'away' &&
  away.holiday.text === 'Christmas Day · Moved to Wed, Dec 23 · Confirmed by the customer' && away.people.join() === 'Norma Castillo', away);
const here = withH.find(e => e.orderId === 'GS-1-REC1' && e.date === '2026-12-23');
assert('withHolidays: the moved visit says where it came from', here && here.status !== 'Holiday' && here.holiday && here.holiday.kind === 'here' &&
  here.holiday.text === 'Moved here from Fri, Dec 25 (Christmas Day) · Confirmed by the customer', here);
const offE = withH.find(e => e.key === 'holiday:GS-2-REC2:2026-12-24');
assert('withHolidays: the cancelled holiday visit shows gray, with the contract crew', offE && offE.holiday.kind === 'off' &&
  offE.holiday.text === 'Christmas Eve · No service · Confirmed by the customer' && offE.people.join() === 'Fatima Calvillo' && offE.minutes === 0, offE);
assert('withHolidays: a plain cancelled visit still stays out', !withH.some(e => e.orderId === 'GS-2-REC3'));
const outOfRange = E.build(Object.assign({ withHolidays: true }, holArgs, { from: '2026-12-21', to: '2026-12-23' }));
assert('Original day outside the range: no gray card', !outOfRange.some(e => e.status === 'Holiday'));
/* "Days" en Assign by service (CFO 15/12/2026): un servicio de varios dias sale en cada dia, con su parte del tiempo. */
const bsOrders = [{ OrderID: 'S', ClientID: 'C1', Status: 'Assigned', AssignByService: true, ServicesDetailed: [svc('Wall painting', 'R-1'), svc('Dusting', 'J-1')] }];
const bsSas = [
  { OrderID: 'S', Category: 'Janitorial', ServiceName: 'Wall painting', AssignedTo: 'Sam Ortiz', ScheduledDate: '2026-12-18', ScheduledDays: '2026-12-18,2026-12-21', WorkStatus: 'Not Started' },
  { OrderID: 'S', Category: 'Janitorial', ServiceName: 'Dusting', AssignedTo: 'Sam Ortiz', ScheduledDate: '2026-12-18', WorkStatus: 'Not Started' }
];
const bs = E.build({ from: '2026-12-14', to: '2026-12-27', today: '2026-12-15', orders: bsOrders, serviceAssignments: bsSas, timesBySku: times }).filter(e => e.orderId === 'S');
const bsFri = bs.find(e => e.date === '2026-12-18'), bsMon = bs.find(e => e.date === '2026-12-21');
assert('By service, 2 days: the service is on Fri and on Mon', bs.length === 2 && bsFri && bsMon, bs.map(e => e.date));
assert('By service, 2 days: Fri has both services, Mon only the 2-day one', bsFri.services.length === 2 && bsMon.services.map(x => x.name).join() === 'Wall painting', [bsFri.services, bsMon.services]);
assert('By service, 2 days: the 120 min are split (60 + 60), the 1-day service whole (30)', bsFri.minutes === 90 && bsMon.minutes === 60, [bsFri.minutes, bsMon.minutes]);
assert('By service, 2 days: Mon is day 2 of 2 (Fri mixes a 1-day service: no "day x of y")', bsMon.dayIndex === 2 && bsMon.dayCount === 2 && bsFri.dayIndex === undefined, [bsFri.dayIndex, bsMon.dayIndex]);
assert('By service, 2 days: the keys are the same as today (person and day)', bsFri.key === 'service:S:Sam Ortiz:2026-12-18' && bsMon.key === 'service:S:Sam Ortiz:2026-12-21');
const nextWeek = E.build({ from: '2026-12-21', to: '2026-12-27', today: '2026-12-15', orders: bsOrders, serviceAssignments: bsSas, timesBySku: times }).filter(e => e.orderId === 'S');
assert('By service, 2 days: the week of Monday shows only Monday', nextWeek.length === 1 && nextWeek[0].date === '2026-12-21');
assert('serviceDays: the days, or only ScheduledDate when ScheduledDays does not start on it', E.serviceDays(bsSas[0]).join() === '2026-12-18,2026-12-21' &&
  E.serviceDays({ ScheduledDate: '2026-12-22', ScheduledDays: '2026-12-18,2026-12-21' }).join() === '2026-12-22' && E.serviceDays(bsSas[1]).join() === '2026-12-18' && !E.serviceDays({}).length);
if (fails) { console.log(fails + ' FAIL'); process.exit(1); } else console.log('all OK');
