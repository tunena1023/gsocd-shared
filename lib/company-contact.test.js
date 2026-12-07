/* Company contact en el pie de los correos y en la columna de GS Solutions de los PDF de la orden (CFO 07/12/2026: un solo
   lugar, Admin › Developer › Website phones). node lib/company-contact.test.js
   - notify.setContact(fn): sin darlo = el pie de siempre; con lo que da el portal = eso; algo vacio, raro o que truena = lo
     de siempre (nunca un pie vacio); el "call ..." del contrato cambiado tambien.
   - order-pdf(graph, { contact }): sin darlo = las lineas de siempre ((515) 209-2204, orders@); con lo que da el portal = eso,
     pedazo por pedazo; vacio o que truena = lo de siempre; el PDF trae las lineas. */
'use strict';
let ok = 0, fail = 0;
const t = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { fail++; console.error('FAIL - ' + n + (x !== undefined ? '  -- ' + JSON.stringify(x).slice(0, 400) : '')); } };

const notify = require('./notify');
const T = notify.CLIENT_TEMPLATES;
const ctxOf = () => ({ order: { OrderID: 'GS-1-1', BusinessName: 'Acme' }, services: [], recipientName: 'Ana', diff: [], contractId: 'RC-1' });
const footer = html => (String(html).match(/GS Solutions Inc\. · ([^<]*)<br>/) || [])[1] || '';
const someHtml = () => {
  const k = Object.keys(T).find(x => { try { return /GS Solutions Inc\./.test(T[x](ctxOf()).html); } catch (e) { return false; } });
  return T[k](ctxOf()).html;
};

/* ---- notify ---- */
notify.setContact(null);
t('sin contacto: el pie de siempre', footer(someHtml()) === '(515) 421-3310 · orders@gsocd.com', footer(someHtml()));
t('sin contacto: contactNow = lo de siempre', JSON.stringify(notify.contactNow()) === JSON.stringify({ phone: '(515) 421-3310', email: 'orders@gsocd.com' }));
notify.setContact(() => ({ phone: '(515) 555-0100', email: 'office@gsocd.com' }));
t('con contacto: el pie trae el telefono y el correo del portal', footer(someHtml()) === '(515) 555-0100 · office@gsocd.com', footer(someHtml()));
const changed = T['recurring-changed'] ? T['recurring-changed'](ctxOf()).html : '';
t('con contacto: "call ..." del contrato cambiado usa el telefono nuevo', !changed || (/call \(515\) 555-0100\./.test(changed) && !/421-3310/.test(changed)));
t('el aviso a la oficina tambien', (() => { const k = Object.keys(notify.OFFICE_TEMPLATES)[0]; try { return footer(notify.OFFICE_TEMPLATES[k](Object.assign(ctxOf(), { at: new Date().toISOString() })).html) === '(515) 555-0100 · office@gsocd.com'; } catch (e) { return true; } })());
for (const [why, fn] of [['vacio', () => ({ phone: '', email: '' })], ['raro', () => ({ phone: '5155550100', email: 'not-an-email' })], ['con html', () => ({ phone: '(515) 555-0100<b>', email: 'a"@b.com' })], ['truena', () => { throw new Error('x'); }], ['null', () => null], ['no es objeto', () => 'x']]) {
  notify.setContact(fn);
  t('contacto ' + why + ': el pie de siempre, nunca vacio', footer(someHtml()) === '(515) 421-3310 · orders@gsocd.com', footer(someHtml()));
}
notify.setContact(() => ({ phone: '(515) 555-0100' }));
t('solo telefono: el correo de siempre', footer(someHtml()) === '(515) 555-0100 · orders@gsocd.com');
notify.setContact('no soy funcion');
t('setContact con algo que no es funcion = sin contacto', footer(someHtml()) === '(515) 421-3310 · orders@gsocd.com');
notify.setContact(null);

/* ---- order-pdf ---- */
const createOrderPdf = require('./order-pdf');
const DEF = ['GS Solutions', '1985 NW 94th St, Suite F', 'Clive, IA 50325', '(515) 209-2204', 'orders@gsocd.com'];
t('sin opts: las lineas de siempre', JSON.stringify(createOrderPdf({}).gsLines()) === JSON.stringify(DEF));
t('opts sin contact: las de siempre', JSON.stringify(createOrderPdf({}, {}).gsLines()) === JSON.stringify(DEF));
t('contact null: las de siempre', JSON.stringify(createOrderPdf({}, { contact: () => null }).gsLines()) === JSON.stringify(DEF));
t('contact que truena: las de siempre', JSON.stringify(createOrderPdf({}, { contact: () => { throw new Error('x'); } }).gsLines()) === JSON.stringify(DEF));
const NEW = { street: '100 Main St', city: 'Des Moines, IA 50309', phone: '(515) 421-3310', email: 'office@gsocd.com' };
const pdfNew = createOrderPdf({}, { contact: () => NEW });
t('con contact: las lineas del portal', JSON.stringify(pdfNew.gsLines()) === JSON.stringify(['GS Solutions', NEW.street, NEW.city, NEW.phone, NEW.email]));
t('pedazo vacio o largo: ese pedazo de siempre', JSON.stringify(createOrderPdf({}, { contact: () => ({ street: '  ', city: 'x'.repeat(200), phone: '(515) 421-3310', email: '' }) }).gsLines()) === JSON.stringify(['GS Solutions', DEF[1], DEF[2], '(515) 421-3310', DEF[4]]));
/* el PDF de verdad: el texto de la columna sale en el contenido (sin comprimir) */
const text = buf => buf.toString('latin1');
let built = null;
try { built = text(pdfNew.buildOrderPdf({ order: { OrderID: 'GS-1-1', BusinessName: 'Acme', ClientID: 'C1' }, services: [], history: [] })); } catch (e) { built = 'ERR ' + e.message; }
t('el PDF de la orden trae la direccion y el correo nuevos', /100 Main St/.test(built) && /office@gsocd\.com/.test(built) && !/209-2204/.test(built), built.slice(0, 200));
let old = null;
try { old = text(createOrderPdf({}).buildOrderPdf({ order: { OrderID: 'GS-1-1', BusinessName: 'Acme', ClientID: 'C1' }, services: [], history: [] })); } catch (e) { old = 'ERR ' + e.message; }
t('sin contacto el PDF sigue igual que hoy', /209-2204/.test(old) && /1985 NW 94th St, Suite F/.test(old) && /orders@gsocd\.com/.test(old), old.slice(0, 200));

console.log('\ncompany-contact: ' + ok + ' ok, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
