/* Prueba de lib/app-emails.js y de notify.setAddresses (CFO 07/12/2026: los correos que usa la app, escogidos en Admin ›
   Developer › Settings › Emails the app uses). Sin red: Graph y Settings son de mentira.
   Uso: node lib/app-emails.test.js */
'use strict';
const AE = require('./app-emails');
const notify = require('./notify');

let ok = 0, fail = 0;
function assert(name, cond, extra) {
  if (cond) { ok++; console.log('OK   - ' + name); }
  else { fail++; console.error('FAIL - ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); process.exitCode = 1; }
}

/* Renglones de Settings como los deja Admin lib/settings-json updateJsonSafe (indicador + copia en trozos de 250). */
function safeRows(key, text, slot, startId) {
  let id = startId || 100;
  const rows = [];
  const parts = [];
  for (let i = 0; i < text.length; i += 250) parts.push(text.slice(i, i + 250));
  rows.push({ id: String(id++), fields: { Key: key, Value: JSON.stringify({ $gsj: 1, s: slot || 'a', n: parts.length, len: text.length, h: AE.hashOf(text) }) } });
  parts.forEach((p, i) => rows.push({ id: String(id++), fields: { Key: key + '~' + (slot || 'a') + (i ? '#' + (i + 1) : ''), Value: p } }));
  return rows;
}
const ENV0 = {};

(async () => {
  // ---------- readText ----------
  {
    const big = JSON.stringify({ values: { from: 'noreply@gsocd.com', officeTo: ['a@gsocd.com', 'b@gsocd.com', 'c@gsocd.com'], tasksBoxes: ['x'.repeat(240) + '@gsocd.com'] } });
    const rows = safeRows('AppEmails', big).concat([{ id: '5', fields: { Key: 'Other', Value: 'x' } }]);
    assert('readText: formato seguro de varios trozos', AE.readText(rows, 'AppEmails') === big);
    assert('readText: sin la llave = null', AE.readText([{ id: '1', fields: { Key: 'Other', Value: '1' } }], 'AppEmails') === null);
    const bad = rows.map(r => r.fields.Key === 'AppEmails~a#2' ? { id: r.id, fields: { Key: r.fields.Key, Value: 'zzz' } } : r);
    let code = '';
    try { AE.readText(bad, 'AppEmails'); } catch (e) { code = e.code; }
    assert('readText: copia danada (huella) = error, nunca vacio', code === 'SETTINGS_UNREADABLE');
    const old = [{ id: '1', fields: { Key: 'AppEmails', Value: '{"values":{"from":"a@gsoc' } }, { id: '2', fields: { Key: 'AppEmails#2', Value: 'd.com"}}' } }];
    assert('readText: formato viejo en trozos (clave, clave#2)', AE.readText(old, 'AppEmails') === '{"values":{"from":"a@gsocd.com"}}');
  }

  // ---------- parse ----------
  {
    const p = AE.parse(JSON.stringify({ values: { from: ' NoReply@GSOCD.com ', replyTo: '', officeTo: ['a@gsocd.com', 'bad', 'A@gsocd.com'], alertTo: [] }, meta: { from: { by: 'CFO@gsocd.com', at: '2026-12-07T15:00:00Z' } } }));
    assert('parse: minusculas y sin espacios', p.values.from === 'noreply@gsocd.com');
    assert('parse: vacio = no guardado', !('replyTo' in p.values) && !('alertTo' in p.values));
    assert('parse: lista sin malos ni repetidos', JSON.stringify(p.values.officeTo) === '["a@gsocd.com"]');
    assert('parse: meta', p.meta.from.by === 'cfo@gsocd.com');
    let code = '';
    try { AE.parse('{nope'); } catch (e) { code = e.code; }
    assert('parse: texto que no es JSON = error', code === 'SETTINGS_UNREADABLE');
    assert('parse: null / vacio = nada guardado', JSON.stringify(AE.parse(null)) === '{"values":{},"meta":{}}' && JSON.stringify(AE.parse('')) === '{"values":{},"meta":{}}');
  }

  // ---------- resolve: guardado -> variable -> default ----------
  {
    const slots = Object.assign({}, AE.NOTIFY_SLOTS, { bcc: { env: '', def: 'orders@gsocd.com', same: 'replyTo' }, boxes: { env: 'TASKS_MAIL_BOXES', def: '', many: true } });
    const r0 = AE.resolve(slots, {}, ENV0);
    assert('nada guardado ni variables = los defaults de hoy', r0.from.value === 'orders@gsocd.com' && r0.from.source === 'default' &&
      r0.alertTo.value.join() === 'CFO@gsocd.com' && r0.officeTo.value.join() === 'orders@gsocd.com' && r0.boxes.value.length === 0);
    const env = { NOTIFY_FROM: 'noreply@gsocd.com', NOTIFY_OFFICE_TO: 'a@gsocd.com, b@gsocd.com', NOTIFY_REPLY_TO: 'orders@gsocd.com', TASKS_MAIL_BOXES: 'service@gsocd.com' };
    const r1 = AE.resolve(slots, {}, env);
    assert('variable de Vercel manda si no hay nada guardado', r1.from.value === 'noreply@gsocd.com' && r1.from.source === 'server' &&
      r1.officeTo.value.join() === 'a@gsocd.com,b@gsocd.com' && r1.boxes.value.join() === 'service@gsocd.com');
    assert('copia de estimados = lo mismo que reply-to (como hoy)', r1.bcc.value === 'orders@gsocd.com' && r1.bcc.source === 'same' && r1.bcc.same === 'replyTo');
    const r2 = AE.resolve(slots, { values: { from: 'ops@gsocd.com', officeTo: ['ops@gsocd.com'], replyTo: 'cs@gsocd.com' } }, env);
    assert('lo guardado manda sobre la variable', r2.from.value === 'ops@gsocd.com' && r2.from.source === 'saved' && r2.officeTo.value.join() === 'ops@gsocd.com');
    assert('copia de estimados sigue al reply-to guardado', r2.bcc.value === 'cs@gsocd.com');
    const r3 = AE.resolve(slots, { values: { from: 'not-an-email' } }, env);
    assert('guardado mal escrito no cuenta (sigue la variable)', r3.from.value === 'noreply@gsocd.com' && r3.from.source === 'server');
  }

  // ---------- notify.setAddresses ----------
  delete process.env.NOTIFY_FROM; delete process.env.NOTIFY_REPLY_TO; delete process.env.NOTIFY_OFFICE_TO; delete process.env.NOTIFY_ALERT_TO;
  process.env.NOTIFY_MODE = 'live';
  const sent = [];
  const g = {
    siteListPath: x => '/list/' + x,
    createListItem: async () => {},
    graphFetch: async (url, opts) => {
      if (url.indexOf('/sendMail') !== -1) { sent.push({ url, body: JSON.parse(opts.body) }); return null; }
      if (url.indexOf('/list/Orders') === 0) return { value: [{ id: '1', fields: { OrderID: 'GS-1-1', ClientID: 'GS-1' } }] };
      if (url.indexOf('/list/Clients') === 0) return { value: [{ id: '2', fields: { ClientID: 'GS-1', Contact: 'real@client.com' } }] };
      return { value: [] };
    }
  };
  const fromOf = s => decodeURIComponent(/\/users\/([^/]+)\/sendMail/.exec(s.url)[1]);
  {
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    await notify.notifyAlert(g, { event: 'background-stuck', portal: 'Tech', label: 'Done', order: { OrderID: 'X' }, tries: 1 });
    await notify.notifyClient(g, { event: 'confirm', orderId: 'GS-1-1', diff: [] });
    const [o, a, c] = sent.splice(0);
    assert('sin setAddresses: manda desde orders@ (default de hoy)', fromOf(o) === 'orders@gsocd.com' && fromOf(c) === 'orders@gsocd.com');
    assert('sin setAddresses: oficina a orders@, avisos a CFO@', o.body.message.toRecipients[0].emailAddress.address === 'orders@gsocd.com' && a.body.message.toRecipients[0].emailAddress.address === 'CFO@gsocd.com');
    assert('sin setAddresses: reply-to del cliente = orders@', c.body.message.replyTo[0].emailAddress.address === 'orders@gsocd.com');
  }
  {
    process.env.NOTIFY_FROM = 'noreply@gsocd.com';
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('variable de Vercel sigue mandando sin setAddresses', fromOf(sent.splice(0)[0]) === 'noreply@gsocd.com');
  }
  {
    notify.setAddresses({ from: 'mailer@gsocd.com', replyTo: 'cs@gsocd.com', officeTo: ['ops@gsocd.com', 'bad'], alertTo: 'it@gsocd.com, boss@gsocd.com' });
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    await notify.notifyAlert(g, { event: 'background-stuck', portal: 'Tech', label: 'Done', order: { OrderID: 'X' }, tries: 1 });
    await notify.notifyClient(g, { event: 'confirm', orderId: 'GS-1-1', diff: [] });
    const [o, a, c] = sent.splice(0);
    assert('setAddresses: remitente nuevo', fromOf(o) === 'mailer@gsocd.com' && fromOf(c) === 'mailer@gsocd.com');
    assert('setAddresses: oficina (sin el mal escrito)', o.body.message.toRecipients.map(x => x.emailAddress.address).join() === 'ops@gsocd.com');
    assert('setAddresses: avisos a los dos', a.body.message.toRecipients.map(x => x.emailAddress.address).join() === 'it@gsocd.com,boss@gsocd.com');
    assert('setAddresses: reply-to del cliente', c.body.message.replyTo[0].emailAddress.address === 'cs@gsocd.com');
    const r = await notify.notifyOffice(g, { event: 'arrival-late', to: ['picked@gsocd.com'], client: 'W', start: '8:00a', people: ['Ana'], orderId: 'GS-1-1', date: '2026-10-19' });
    assert('opts.to (llegadas) sigue ganando', r.to === 'picked@gsocd.com');
    sent.splice(0);
  }
  {
    notify.setAddresses({ from: '', officeTo: [] });
    process.env.NOTIFY_OFFICE_TO = 'office@gsocd.com';
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    const o = sent.splice(0)[0];
    assert('setAddresses vacio = la variable (nunca un remitente vacio)', fromOf(o) === 'noreply@gsocd.com' && o.body.message.toRecipients[0].emailAddress.address === 'office@gsocd.com');
    delete process.env.NOTIFY_OFFICE_TO;
  }

  // ---------- install: Settings -> notify, copia de 60 s, ultimo bueno si falla ----------
  {
    let rows = safeRows('AppEmails', JSON.stringify({ values: { from: 'saved@gsocd.com', alertTo: ['cfo@gsocd.com'] } }));
    let reads = 0, broken = false;
    const read = AE.install(notify, { readRows: async gg => { reads++; if (gg !== g) throw new Error('not the graph of the email'); if (broken) throw new Error('Settings down'); return rows; } });
    assert('install regresa el lector', typeof read === 'function');
    await notify.notifyAlert(g, { event: 'background-stuck', portal: 'Tech', label: 'Done', order: { OrderID: 'X' }, tries: 1 });
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    const [a, o] = sent.splice(0);
    assert('install: remitente y avisos de Settings', fromOf(a) === 'saved@gsocd.com' && a.body.message.toRecipients[0].emailAddress.address === 'cfo@gsocd.com');
    assert('install: lo no guardado sigue su default (oficina orders@)', o.body.message.toRecipients[0].emailAddress.address === 'orders@gsocd.com');
    assert('install: una lectura para los dos (copia de 60 s)', reads === 1, reads);
    broken = true; read.forget();
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('install: Settings caido sin copia buena = la variable de hoy', fromOf(sent.splice(0)[0]) === 'noreply@gsocd.com');
    broken = false; read.forget();
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('install: vuelve a leer', fromOf(sent.splice(0)[0]) === 'saved@gsocd.com');
    broken = true;
    const realNow = Date.now; Date.now = () => realNow() + 120e3;
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    Date.now = realNow;
    assert('install: Settings caido con copia buena = lo ultimo bueno', fromOf(sent.splice(0)[0]) === 'saved@gsocd.com');
    const ad = await notify.addresses(g);
    assert('addresses(): lo que se usa ahorita', ad.from === 'saved@gsocd.com' && ad.replyTo === 'orders@gsocd.com' && ad.alertTo.join() === 'cfo@gsocd.com');
  }
  {
    /* Una funcion que nunca contesta no detiene el correo (4 s y sigue con lo ultimo). */
    notify.setAddresses(() => new Promise(() => {}));
    const t0 = Date.now();
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    const o = sent.splice(0)[0];
    assert('funcion colgada: sale en ~4 s con lo ultimo', o && fromOf(o) === 'saved@gsocd.com' && Date.now() - t0 < 6000, Date.now() - t0);
  }
  {
    process.env.NOTIFY_MODE = 'off';
    let called = 0;
    notify.setAddresses(async () => { called++; return {}; });
    await notify.notifyOffice(g, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('modo off: ni lee Settings', called === 0 && sent.length === 0);
    notify.setAddresses({});
  }
  assert('install sin setAddresses (shared viejo) = no hace nada', AE.install({}) === null);
  {
    /* Sin readRows: lee Settings con el mismo graph con que manda (en pruebas, el de mentira; nunca Microsoft). */
    process.env.NOTIFY_MODE = 'live';
    const rows = safeRows('AppEmails', JSON.stringify({ values: { officeTo: ['ops@gsocd.com'] } }));
    const urls = [];
    const g4 = Object.assign({}, g, { graphFetch: async (url, o) => { urls.push(url); if (url.indexOf('/list/Settings') === 0) return { value: rows }; return g.graphFetch(url, o); } });
    AE.install(notify);
    const r = await notify.notifyOffice(g4, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('install por defecto: Settings con el graph del correo', r.to === 'ops@gsocd.com' && urls[0].indexOf('/list/Settings?$expand=fields') === 0, urls);
    const r2 = await notify.notifyOffice({ graphFetch: async () => ({}) }, { event: 'contact-form', name: 'Ana', email: 'ana@x.com', message: 'hi' });
    assert('install por defecto: graph sin siteListPath no truena', r2 && typeof r2 === 'object');
    notify.setAddresses({}); sent.splice(0);
  }
  console.log(fail ? fail + ' FAIL' : 'all ' + ok + ' OK');
})();
