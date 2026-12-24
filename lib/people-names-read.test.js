/* Prueba de lib/people-names-read.js (CFO 24/12/2026: en el historial, el nombre de quien hizo el cambio, no su correo).
   Sin red: Settings de mentira con el formato de Admin lib/settings-json. Uso: node lib/people-names-read.test.js */
'use strict';
const PN = require('./people-names-read');
const AE = require('./app-emails');
let ok = 0, fail = 0;
const t = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { fail++; console.error('FAIL - ' + n + (x === undefined ? '' : '  ' + JSON.stringify(x))); process.exitCode = 1; } };
function safeRows(key, text, slot) {
  let id = 100; const rows = [], parts = [];
  for (let i = 0; i < text.length; i += 250) parts.push(text.slice(i, i + 250));
  rows.push({ id: String(id++), fields: { Key: key, Value: JSON.stringify({ $gsj: 1, s: slot || 'b', n: parts.length, len: text.length, h: AE.hashOf(text) }) } });
  parts.forEach((p, i) => rows.push({ id: String(id++), fields: { Key: key + '~' + (slot || 'b') + (i ? '#' + (i + 1) : ''), Value: p } }));
  return rows;
}
const SAVED = { 'cfo@gsocd.com': { name: 'Esmeralda Amezcua', how: 'auto' }, 'info@gsocd.com': { name: 'Jorge Amezcua', how: 'auto' },
  'x@gsocd.com': { name: 'x@gsocd.com' }, 'Warehouse@GSOCD.com': { name: 'Xitlaly Quintanilla' } };
(async () => {
  const names = PN.parse(JSON.stringify(SAVED));
  t('parse: emails to names, lower case; a "name" with @ is not a name', names['cfo@gsocd.com'] === 'Esmeralda Amezcua' && names['warehouse@gsocd.com'] === 'Xitlaly Quintanilla' && !names['x@gsocd.com']);
  t('parse: broken text gives nothing (never throws)', Object.keys(PN.parse('{bad')).length === 0 && Object.keys(PN.parse('')).length === 0);
  const rows = [
    { ChangeType: 'QuickBooks Estimate Created', ChangedBy: 'cfo@gsocd.com' },
    { ChangeType: 'QuickBooks Invoice Created', ChangedBy: 'INFO@gsocd.com' },
    { ChangeType: 'Work Completed', ChangedBy: 'Luis A. Cruz Calderon' },
    { ChangeType: 'Created', ChangedBy: 'GS-1071' },
    { ChangeType: 'Office Change', ChangedBy: 'Office' },
    { ChangeType: 'Note', ChangedBy: 'someone@else.com' }
  ];
  const out = PN.apply(rows, names);
  t('a saved email shows the person\'s name (any case)', out[0].ChangedBy === 'Esmeralda Amezcua' && out[1].ChangedBy === 'Jorge Amezcua', out.map(r => r.ChangedBy));
  t('technicians, ClientIDs and "Office" stay as they are', out[2].ChangedBy === 'Luis A. Cruz Calderon' && out[3].ChangedBy === 'GS-1071' && out[4].ChangedBy === 'Office');
  t('an email with no saved name stays (no name is made up)', out[5].ChangedBy === 'someone@else.com');
  t('the original rows are not changed', rows[0].ChangedBy === 'cfo@gsocd.com');
  // reader: safe format, copy, failure keeps the last good copy
  let calls = 0, down = false;
  const read = PN.cachedReader(async () => { calls++; if (down) throw new Error('Graph down'); return safeRows('PeopleEmailNames', JSON.stringify(SAVED)).concat([{ id: '9', fields: { Key: 'Other', Value: '1' } }]); }, { ttlMs: 1 });
  const a = await read({});
  t('reader: reads the names from Settings (Admin safe format)', a['info@gsocd.com'] === 'Jorge Amezcua' && calls === 1);
  await new Promise(r => setTimeout(r, 5)); down = true;
  const b = await read({});
  t('reader: Settings down -> the last good copy', b['info@gsocd.com'] === 'Jorge Amezcua' && calls === 2);
  const read2 = PN.cachedReader(async () => { throw new Error('never read'); });
  const c = await read2({});
  t('reader: never read -> empty names, history keeps what it has', c && Object.keys(c).length === 0 && PN.apply(rows, c) === rows);
  console.log('\n' + ok + ' ok, ' + fail + ' fail');
})().catch(e => { console.error(e); process.exit(1); });
