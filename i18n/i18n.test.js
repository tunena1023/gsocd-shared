/* Prueba de i18n.js (motor y frases ENG -> ESP de Tech y Admin): node i18n/i18n.test.js
   Frases exactas, patrones con numeros y fechas; lo que NO se traduce (nombres, direcciones, telefonos, correos, numeros de
   orden, precios, SKUs); lo que ya esta en español se queda; deteccion de idioma para las notas. En el navegador (menus,
   alcance por pantalla, notas con Google) lo prueban los .sim.js de Tech y Admin. */
'use strict';
let ok = 0, fail = 0;
const eq = (name, got, want) => { if (got === want) { ok++; console.log('OK   - ' + name); } else { fail++; console.log('FAIL - ' + name + ' got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)); } };

const store = { gs_tech_lang: 'es' };
global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
global.window = global;
require('./i18n.js');
const I = window.GSI18n;

/* Frases de Tech (las de siempre) */
eq('Tech: Active Orders', I.t('Active Orders'), 'Órdenes activas');
eq('Tech: menu Sort', I.t('Sort: Most recent change'), 'Ordenar: último cambio');
eq('Tech: Sort: Work day', I.t('Sort: Work day'), 'Ordenar: día de trabajo');
eq('Tech: Today / Tomorrow', I.t('Today') + '/' + I.t('Tomorrow'), 'Hoy/Mañana');
eq('Tech: patron con numero', I.t('3 services'), '3 servicios');
eq('Tech: espacios alrededor se respetan', I.t('  History '), '  Historial ');
eq('Tech: dias de recurrentes', I.t('Mon, Wed, Fri'), 'Lun, Mié, Vie');

/* Fechas (nuevo estilo, CFO 30/11/2026) */
eq('dia de trabajo: Mon, Nov 30 -> Lun 30 nov', I.t('Mon, Nov 30'), 'Lun 30 nov');
eq('dia con año', I.t('Tue, Dec 1, 2026'), 'Mar 1 dic 2026');
eq('historial: Nov 27, 3:02 PM', I.t('Nov 27, 3:02 PM'), '27 nov, 3:02 p.m.');
eq('historial: on Nov 27, 3:02 PM', I.t('on Nov 27, 3:02 PM'), 'el 27 nov, 3:02 p.m.');
eq('fecha sola con año', I.t('Sep 30, 2026'), '30 sep 2026');
eq('hora sola', I.t('9:00 AM'), '9:00 a.m.');
eq('rango con guion largo', I.t('9:00 AM – 1:00 PM'), '9:00 a.m. – 1:00 p.m.');
eq('rango con guion', I.t('8:00 AM - 11:00 AM'), '8:00 a.m. - 11:00 a.m.');
eq('Starts 6:00 PM', I.t('Starts 6:00 PM'), 'Empieza 6:00 p.m.');
eq('linea con · se traduce por pedazos', I.t('Tomorrow · 2 services'), 'Mañana · 2 servicios');

/* Admin (frases de oficina) */
eq('Admin: Approve', I.t('Approve'), 'Aprobar');
eq('Admin: Reject', I.t('Reject'), 'Rechazar');
eq('Admin: Waiting for Approval', I.t('Waiting for Approval'), 'Esperando aprobación');
eq('Admin: Service Window', I.t('Service Window'), 'Horario');
eq('Admin: Individual units', I.t('Individual units'), 'Unidades individuales');

/* Lo que nunca se toca */
['Maple Court Apartments', 'Carlos Mendez', '2200 Hillcrest Ave', 'Urbandale, IA 50322', '(515) 421-3310', 'ana@gsocd.com',
  'GS-1042-1012', 'GS-Q-2026-0013', '$1,250.50', '111-76', 'PO #GS-1042-PO5000'].forEach(s => eq('no se toca: ' + s, I.t(s), s));
eq('ya en español se queda', I.t('Llamar a la gerente antes de entrar'), 'Llamar a la gerente antes de entrar');

/* Notas que empiezan como un patron de pantalla: no se traducen a medias (van completas a Google o se quedan) */
['Remove the old carpet please', 'requested more paint for unit 4', 'Send to the client the photos', 'Note: call first', 'Update the client when done'].forEach(s => eq('nota sin tocar: ' + s, I.t(s), s));
eq('Admin: estatus con cuantas', I.t('Received (7)'), 'Recibida (7)');
eq('Admin: enviada el', I.t('submitted Sep 28, 9:40 AM'), 'enviada el 28 sep, 9:40 a.m.');
eq('Admin: persona (Employee)', I.t('Carlos Mendez (Employee)'), 'Carlos Mendez (Empleado)');
eq('Admin: Send to <persona>', I.t('Send to Leo Park'), 'Mandar a Leo Park');
eq('Admin: linea con nombre y fecha', I.t('Assigned · Dana Brooks · Sep 28, 9:50 AM'), 'Asignada · Dana Brooks · 28 sep, 9:50 a.m.');
eq('historial: by <nombre>', I.t('by Dana Brooks'), 'por Dana Brooks');
eq('historial: by X for Y', I.t('by Maple Ridge Apartments for Maple Ridge Apartments'), 'por Maple Ridge Apartments para Maple Ridge Apartments');

/* Deteccion de idioma (notas) */
eq('looksSpanish con acentos', I.looksSpanish('Ya está lista la unidad'), true);
eq('looksSpanish sin acentos', I.looksSpanish('la llave de la oficina para el tecnico'), true);
eq('ingles no es español', I.looksSpanish('Pick up the keys at the office'), false);
eq('looksEnglish nota', I.looksEnglish('Pick up the keys at the office'), true);
eq('looksEnglish: un nombre de una palabra no', I.looksEnglish('Carlos'), false);
eq('looksEnglish: español no', I.looksEnglish('Recoger las llaves en la oficina'), false);

/* Chat de la orden (order-chat, 02/12/2026) */
eq('Chat: titulo y pie', I.t('Order chat') + ' | ' + I.t("Messages stay forever: they can't be edited or deleted."), 'Chat de la orden | Los mensajes se quedan para siempre: no se pueden editar ni borrar.');
eq('Chat: N new / N of M', I.t('3 new') + ' | ' + I.t('1 new') + ' | ' + I.t('5 of 9'), '3 nuevos | 1 nuevo | 5 de 9');
eq('Chat: dia y hora', I.t('Yesterday, 5:35 PM') + ' | ' + I.t('Sun, Nov 29, 2:35 PM'), 'Ayer, 5:35 p.m. | Dom 29 nov, 2:35 p.m.');
eq('Chat: nota del cliente', I.t('Their note when ordering') + ' | ' + I.t('Their note on Deep Clean'), 'Su nota al pedir | Su nota sobre Deep Clean');
eq('Chat: mandado al cliente', I.t("✓ In the client's history · sent by Dana Brooks, Today, 2:41 AM"), '✓ En el historial del cliente · lo mandó Dana Brooks, Hoy, 2:41 a.m.');
eq('Chat: sin mensajes en el rango', I.t('No messages in the last 7 days.') + ' | ' + I.t('Show all 12'), 'No hay mensajes en los últimos 7 días. | Ver los 12');
eq('Chat: historial del cliente', I.t('Note from GS Solutions'), 'Nota de GS Solutions');
/* En ENG nada cambia */
store.gs_tech_lang = 'en';
eq('ENG: sin traducir', I.t('Approve'), 'Approve');
eq('ENG: fechas sin traducir', I.t('Mon, Nov 30'), 'Mon, Nov 30');

console.log(`\n${ok} OK, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
