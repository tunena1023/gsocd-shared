'use strict';
/* node order-chat/order-chat.test.js -- necesita jsdom (npm i --no-save jsdom). Lo que se escribe en el chat de una orden
   no se pierde si la pantalla se vuelve a pintar o la pestaña se recarga (CFO 23/12/2026: a Fernanda se le borro lo que
   escribia "porque se actualizo"); al mandarlo, el borrador se quita. */
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch (e) { console.log('SKIP: npm i --no-save jsdom'); process.exit(0); }
const fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, 'order-chat.js'), 'utf8');
let ok = 0, bad = 0;
const check = (n, c, x) => { if (c) { ok++; console.log('OK   - ' + n); } else { bad++; console.log('FAIL - ' + n + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 300) : '')); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

function page(session) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="c"></div><div id="d"></div></body></html>',
    { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://admin.example/admin.html' });
  const w = dom.window;
  Object.keys(session || {}).forEach(k => w.sessionStorage.setItem(k, session[k]));
  w.eval(SRC);
  w.__posts = [];
  w.__api = (op, b) => op === 'list' ? Promise.resolve({ messages: [] }) : op === 'post' ? (w.__posts.push(b.text), Promise.resolve({ message: { id: 'm1', text: b.text, by: 'Fernanda', at: new Date().toISOString(), clientKey: b.clientKey } })) : Promise.resolve({});
  return w;
}
const mount = (w, id, oid) => w.GSOrderChat.mount(w.document.getElementById(id), { orderId: oid || 'GS-1008-1476', api: w.__api, me: { name: 'Fernanda' }, where: 'order', pollMs: 100000 });
const type = (w, id, text) => { const ta = w.document.querySelector('#' + id + ' textarea'); ta.focus(); ta.value = text; ta.dispatchEvent(new w.Event('input', { bubbles: true })); return ta; };
const val = (w, id) => (w.document.querySelector('#' + id + ' textarea') || {}).value;

(async () => {
  const w = page();
  let h = mount(w, 'c');
  await wait(20);
  type(w, 'c', 'Services: remove and reinstall 2 dispensers, patch and paint');
  /* la pantalla se vuelve a pintar (Admin repinta el detalle de la orden) */
  h.destroy(); w.document.getElementById('c').innerHTML = '';
  h = mount(w, 'c'); await wait(20);
  check('repainted: what was being typed is still there', val(w, 'c') === 'Services: remove and reinstall 2 dispensers, patch and paint', val(w, 'c'));
  check('...and the cursor is back in the box', w.document.activeElement === w.document.querySelector('#c textarea'));
  /* otro lugar de la pantalla con la misma orden */
  const h2 = mount(w, 'd'); await wait(20);
  check('the same order in another panel shows the same draft', val(w, 'd') === val(w, 'c'));
  h2.destroy();
  check('another order does not get it', (mount(w, 'd', 'GS-1-1'), val(w, 'd') === ''));
  /* la pestaña se recarga */
  const snap = {}; for (let i = 0; i < w.sessionStorage.length; i++) { const k = w.sessionStorage.key(i); snap[k] = w.sessionStorage.getItem(k); }
  const w2 = page(snap); mount(w2, 'c'); await wait(20);
  check('tab reloaded: the draft comes back', val(w2, 'c') === 'Services: remove and reinstall 2 dispensers, patch and paint', val(w2, 'c'));
  /* se manda: el borrador se quita */
  const ta = w2.document.querySelector('#c textarea');
  ta.dispatchEvent(new w2.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  await wait(30);
  check('sent: the message went out once', w2.__posts.length === 1 && w2.__posts[0].startsWith('Services:'), w2.__posts);
  w2.document.getElementById('c').innerHTML = ''; mount(w2, 'c'); await wait(20);
  check('...and after sending, a repaint shows an empty box', val(w2, 'c') === '' && !Object.keys(snap).some(k => w2.sessionStorage.getItem(k)), val(w2, 'c'));
  console.log('\n' + ok + ' OK, ' + bad + ' FAIL');
  process.exit(bad ? 1 : 0);
})();
