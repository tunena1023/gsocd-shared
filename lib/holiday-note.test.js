const H = require('./holiday-note');
let fails = 0;
function assert(name, cond, info) { if (cond) console.log('OK   - ' + name); else { fails++; console.log('FAIL - ' + name, info !== undefined ? JSON.stringify(info) : ''); } }

/* Las notas tal como quedaron en produccion (CFO 09/12/2026). */
const off = H.parse('Holiday: Christmas Eve (Thu 12/24) - no service, confirmed with the customer (Holiday Schedule, Fernanda 12/07). Cancelled per CFO 12/09/2026.', '2026-12-24');
assert('Cancelled for a holiday: off, name, same day, confirmed', off && off.kind === 'off' && off.name === 'Christmas Eve' && off.from === '2026-12-24' && off.to === '2026-12-24' && off.confirmed, off);
assert('offText', H.offText(off) === 'Christmas Eve · No service · Confirmed by the customer', H.offText(off));

const mv = H.parse('Holiday: moved from Fri 12/25 to Wed 12/23 (Christmas Day (Fri 12/25)), confirmed with the customer (Fernanda 12/07-12/08). Per CFO 12/09/2026.', '2026-12-23');
assert('Moved: from, to, name', mv && mv.kind === 'moved' && mv.from === '2026-12-25' && mv.to === '2026-12-23' && mv.name === 'Christmas Day' && mv.confirmed, mv);
assert('awayText (the original day)', H.awayText(mv) === 'Christmas Day · Moved to Wed, Dec 23 · Confirmed by the customer', H.awayText(mv));
assert('hereText (the new day)', H.hereText(mv) === 'Moved here from Fri, Dec 25 (Christmas Day) · Confirmed by the customer', H.hereText(mv));

const ny = H.parse('Holiday: moved from Fri 01/01 to Thu 12/31 (New Year\'s Day (Fri 1/1)), confirmed with the customer (Fernanda 12/07-12/08). Per CFO 12/09/2026. Herendira only, about 4-5 h.', '2026-12-31');
assert('Moved across the new year: from is next year', ny && ny.from === '2027-01-01' && ny.to === '2026-12-31' && ny.name === 'New Year\'s Day', ny);

const lower = H.parse('Holiday: holiday schedule (Thu 1/7) - no service, confirmed with the customer.', '2027-01-07');
assert('Lowercase name is capitalized', lower && lower.name === 'Holiday schedule' && lower.from === '2027-01-07', lower);

const later = H.parse('Gate code 1234\nHoliday: Thanksgiving (Thu 11/26) - no service', '2026-11-26');
assert('Holiday line after other notes; not confirmed -> no "Confirmed" text', later && later.kind === 'off' && !later.confirmed && H.offText(later) === 'Thanksgiving · No service', later);

assert('No holiday line -> null', H.parse('Herendira only, about 4-5 h', '2026-12-24') === null);
assert('"Holiday" in the middle of a sentence -> null', H.parse('Call before the Holiday: no', '2026-12-24') === null);
assert('No visit day -> null', H.parse('Holiday: Christmas Eve (Thu 12/24) - no service', '') === null);
assert('Unknown holiday format -> null (nothing invented)', H.parse('Holiday: ask Fernanda', '2026-12-24') === null);

if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('all OK');
