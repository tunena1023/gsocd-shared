/* node common-area/common-area.test.js -- common-area/common-area.js (CFO 30/11/2026: los servicios de areas comunes no
   se piden en una casa ni dentro de una unidad). Los Unit # son los que de verdad hay en Neon (30/11); el caso real es
   GS-1028-1342 (casa 1633 26th Ave SW con Move-In, Move-out y 9 de areas comunes). */
'use strict';
const CA = require('./common-area');
let ok = 0, bad = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { bad++; console.log('FAIL - ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); } };
const svc = (sku, name) => ({ Category: 'Commercial', ServiceName: name, SubOption: sku, Division: 'Janitorial' });

/* Los 9 de GS-1342, mas los dos paquetes de la casa. */
const MV1342 = [svc('111-48', 'Move-In Cleaning'), svc('111-50', 'Move-out cleaning'),
  svc('111-18', 'Entryway & door glass cleaning'), svc('111-30', 'High-traffic area maintenance'), svc('111-39', 'Fitness Center Cleaning'),
  svc('111-21', 'Glass & interior partition cleaning'), svc('111-19', 'Restroom supply restocking'), svc('111-37', 'Common Area Cleaning'),
  svc('111-26', 'Waiting area cleaning'), svc('111-40', 'Mail Room Cleaning'), svc('111-41', 'Clubhouse Cleaning')];

/* La lista de la CFO (30/11/2026 22:30; 23:46 sin Laundry room ni Boiler/Hot water): 23 nombres; el catalogo real (Neon 30/11)
   los tiene con estos SKU. */
const CFO_23 = ['Breakroom cleaning', 'Clubhouse Cleaning', 'Common Area Cleaning', 'Conference room cleaning', 'Elevator cleaning',
  'Entryway & door glass cleaning', 'Fitness Center Cleaning', 'Glass & interior partition cleaning', 'High-traffic area maintenance',
  'Litter pick-up (grounds & parking)', 'Lobby & reception', 'Locker room cleaning', 'Mail Room Cleaning', 'Medical exam room cleaning', 'Office cleaning',
  'Pet wash station cleaning', 'Pool area cleaning', 'Sanctuary cleaning', 'Stairwell cleaning', 'Trash room & chute cleaning', 'Waiting area cleaning',
  'Walkway & entrance sweeping', 'Restroom supply restocking'];
check('The list is exactly the 23 names the CFO approved', CFO_23.length === 23 && [...new Set(CA.LIST.map(x => x.name))].sort().join('|') === CFO_23.slice().sort().join('|'), CA.LIST);
check('Commercial SKUs of the 23 (catalog 30/11)', ['111-12', '111-41', '111-37', '111-66', '111-16', '111-18', '111-39', '111-21', '111-30', '111-63', '111-14', '111-28', '111-40',
  '111-31', '111-60', '111-68', '111-67', '111-69', '111-17', '111-62', '111-26', '111-64', '111-19'].every(s => CA.isCommonAreaService(s)));
check('Residential twin only when it is the same common-area service (Entryway 110-52)', CA.isCommonAreaService('110-52') && CA.SKUS.length === 24);
check('CFO 30/11 23:46: Laundry room (111-61, 110-32) and Boiler/Hot water (111-38) are OFF the list (River View uses them inside units)',
  ['111-61', '110-32', '111-38'].every(s => !CA.isCommonAreaService(s)));
check('The 9 common-area services of GS-1028-1342 are all on the list', ['111-18', '111-19', '111-21', '111-26', '111-30', '111-37', '111-39', '111-40', '111-41'].every(s => CA.isCommonAreaService(s)));
/* Los 13 que se quedan en unidades y casas (CFO 30/11 22:30 y 23:46), Commercial y Residential. */
check('The 13 that stay in units and houses are NOT on the list (Ozone, Odor, Trash Pick-Up, Trash collection, Dusting, High dusting, Ceiling vent dusting, High-touch disinfection, Ceiling Repair, Ceiling fan install, Remove Cable & Wires, Laundry room, Boiler/Hot water)',
  ['111-54', '110-58', '111-46', '110-37', '111-44', '110-53', '111-15', '111-59', '110-46', '111-82', '110-14', '111-24', '111-11', '222-44', '222-20', '222-69', '111-61', '110-32', '111-38'].every(s => !CA.isCommonAreaService(s)));
check('Packages and other Residential "Common Areas" items stay as they are (Move-In, Move-out, Regular Cleaning, Disinfection, Vent, Trash bin, inactive 111-29)',
  ['111-48', '111-50', '110-39', '110-11', '110-31', '110-34', '110-19', '110-43', '111-29'].every(s => !CA.isCommonAreaService(s)));
check('Reads a SKU string, {SubOption}, {sku} and {SKU}', CA.isCommonAreaService('111-37') && CA.isCommonAreaService({ SubOption: '111-37' }) && CA.isCommonAreaService({ sku: '111-37' }) && CA.isCommonAreaService({ SKU: ' 111-37 ' }) && !CA.isCommonAreaService(null) && !CA.isCommonAreaService({}));

/* Unit # reales (Neon 30/11) */
const P = (unit, address, extra) => CA.placeOf(Object.assign({ UnitNumber: unit, Address: address || '100 Main St' }, extra || {}));
const building = ['', null, undefined, 'N/A', 'n/a', '-', 'Common Areas', 'common areas', 'Common Area Inspection', 'areas comunes', 'Áreas comunes', 'Leasing Office',
  'Trash Room', 'Building hallway and stairs ', 'Staircase', 'Hallway', 'Elevator', 'Clubhouse', 'Pool area', 'Fitness center', 'Mail room', 'All 6 buildings', 'Bldg 2', 'Lobby'];
building.forEach(u => check('Building-level Unit # "' + u + '" -> common areas allowed', P(u) === '', P(u)));
const units = ['101', '1E', '2A', 'A-114', 'B-227', 'B 312', 'F01', '1-19', '918', 'TBD', 'Apt 3B', 'Unit 12', '#205', 'garage #10', 'Bldg 15490 · Unit 201'];
units.forEach(u => check('Unit # "' + u + '" -> unit', P(u) === 'unit', P(u)));
/* CFO 30/11 23:46: una suite (oficina de un edificio comercial) es de edificio: Office cleaning y los demas se pueden pedir. */
['Suite 200', 'suite 310', 'Ste 4', 'Ste. 12B'].forEach(u => check('Commercial suite "' + u + '" -> building level (allowed)', P(u) === '', P(u)));
check('Office cleaning on "Suite 200": nothing blocked', CA.blocked({ UnitNumber: 'Suite 200' }, [svc('111-60', 'Office cleaning'), svc('111-66', 'Conference room cleaning')]).length === 0);
check('House: Unit # = the house number of the address (GS-1342: 1633 at 1633 26th Ave SW)', P('1633', '1633 26th Ave SW') === 'house');
check('House: Unit # = the whole address (Nick Darland 771 NE 57th Ave)', P('771 NE 57th Ave', '771 NE 57th Ave') === 'house');
check('Another site\'s address in Unit # (Cintas) -> building-level', P('4025 Lower Beaver Rd Des Moines, IA 50310', '1325 Metro E Dr') === '' && P('3300 Easton Blvd Des Moines, IA', '1325 Metro E Dr') === '');
check('house: true always counts (caller knows it is a house)', CA.placeOf({ UnitNumber: '', house: true }) === 'house');
check('Lower-case field names work too', CA.placeOf({ unitNumber: '1633', address: '1633 26th Ave SW' }) === 'house' && CA.isUnitOrHouse({ unitNumber: '205' }));
check('Free text that is not a unit or a place -> not blocked (in doubt, allow)', P('Model') === '' && P('Front desk') === '');

/* blocked / refusal / warning */
const b = CA.blocked({ UnitNumber: '1633', Address: '1633 26th Ave SW' }, MV1342);
check('GS-1342 as a new order: the 9 are blocked, the 2 packages are not', b.length === 9 && !b.some(x => x.sku === '111-48' || x.sku === '111-50') && b[0].name === 'Entryway & door glass cleaning', b);
check('The same services on a "Common Areas" order: nothing blocked', CA.blocked({ UnitNumber: 'Common Areas' }, MV1342).length === 0);
check('Repeated service counts once', CA.blocked({ UnitNumber: '101' }, [svc('111-37', 'Common Area Cleaning'), svc('111-37', 'Common Area Cleaning')]).length === 1);
const r = CA.refusal({ UnitNumber: '101' }, [svc('111-39', 'Fitness Center Cleaning'), svc('111-40', 'Mail Room Cleaning'), svc('111-55', 'Carpet Shampoo')]);
check('refusal: English message naming the services, code and list', r && r.code === 'common-area' && r.services.join() === 'Fitness Center Cleaning,Mail Room Cleaning' &&
  r.error === "These are common-area services and can't be ordered for a unit or a house: Fitness Center Cleaning, Mail Room Cleaning. Remove them to continue.", r);
const r1 = CA.refusal({ UnitNumber: '205' }, [{ sku: '111-41', serviceName: 'Clubhouse Cleaning' }], 'Unit 205');
check('refusal: one service and a unit label (multi-unit)', r1 && r1.error === "Unit 205: This is a common-area service and can't be ordered for a unit or a house: Clubhouse Cleaning. Remove it to continue.", r1);
check('refusal: null when nothing is blocked', CA.refusal({ UnitNumber: '101' }, [svc('111-55', 'Carpet Shampoo')]) === null && CA.refusal({ UnitNumber: 'Common Areas' }, MV1342) === null);
check('warning (Approvals): house / unit / none', CA.warning({ UnitNumber: '1633', Address: '1633 26th Ave SW' }, [svc('111-39', 'Fitness Center Cleaning')]) === 'Common-area services on a house: Fitness Center Cleaning' &&
  CA.warning({ UnitNumber: '101' }, [svc('111-39', 'Fitness Center Cleaning')]) === 'Common-area services on a unit: Fitness Center Cleaning' && CA.warning({ UnitNumber: 'Leasing Office' }, [svc('111-41', 'Clubhouse Cleaning')]) === '');
/* Editar una orden que ya existe: solo lo que se agrega (las ordenes de antes no quedan trabadas). */
const OLD = { UnitNumber: '101', Address: '1 Main St', services: [svc('111-39', 'Fitness Center Cleaning'), svc('111-55', 'Carpet Shampoo')] };
check('refusalOnEdit: an old order that already had one can still be edited (dates, levels)', CA.refusalOnEdit({ UnitNumber: '101' }, OLD.services, OLD) === null);
const re1 = CA.refusalOnEdit({ UnitNumber: '101' }, OLD.services.concat([svc('111-40', 'Mail Room Cleaning')]), OLD);
check('refusalOnEdit: adding a new one is refused, naming only it', re1 && re1.services.join() === 'Mail Room Cleaning', re1);
const re2 = CA.refusalOnEdit({ UnitNumber: '205' }, [svc('111-39', 'Fitness Center Cleaning')], { UnitNumber: 'Common Areas', services: [svc('111-39', 'Fitness Center Cleaning')] });
check('refusalOnEdit: changing the Unit # from "Common Areas" to a unit counts everything it has', re2 && re2.services.join() === 'Fitness Center Cleaning', re2);
check('refusalOnEdit: building-level order: nothing refused', CA.refusalOnEdit({ UnitNumber: '' }, [svc('111-40', 'Mail Room Cleaning')], { UnitNumber: '' }) === null);
check('Name falls back to the SKU', CA.blocked({ UnitNumber: '101' }, ['111-37'])[0].name === '111-37');
check('SKUS is a copy (cannot be changed from outside)', (() => { CA.SKUS.push('999-99'); return !CA.isCommonAreaService('999-99'); })());

console.log('\n' + ok + ' OK, ' + bad + ' FAIL');
process.exit(bad ? 1 : 0);
