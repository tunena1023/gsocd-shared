/* tour/tour.js + tour/order-chat-steps.js + lib/tour-state.js sin navegador: una pagina de mentira (las cosas que
   buscan los pasos estan o no), Driver.js de mentira (recuerda el globo; la prueba pica Next / Done / ✕ como una
   persona) y el servidor de verdad en memoria. Cada "aparato" tiene su propio localStorage.
   Correr: node tour/tour.test.js
   Caminos (CFO 02/12/2026, la misma regla que el arreglo de Marketing): sale solo una vez al ver el chat; ✕ / Esc /
   Done / "Don't show this again" = nunca mas solo, en ningun aparato; ✕ en el ultimo globo = terminado; servidor sin
   contestar = no sale; "listo" solo en este navegador = no sale y el servidor se entera; pasos nuevos despues = no
   sale; a medias sin cerrar = sigue donde iba; el "?" aparece donde dice replayIn y lo repite; pasos sin su cosa se
   saltan; los textos del chat (1-3 frases, max 220, sin "!") y su español. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ENGINE = fs.readFileSync(path.join(__dirname, 'tour.js'), 'utf8');
const STEPS = fs.readFileSync(path.join(__dirname, 'order-chat-steps.js'), 'utf8');
const TS = require('../lib/tour-state');
TS._setDeps({ sql: null }); /* en memoria */

let ok = 0, fail = 0;
const t = (n, c, x) => { if (c) { ok++; console.log('OK  ', n); } else { fail++; console.log('FAIL', n, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ---------- la pagina de mentira ---------- */
function page(opts) {
  const present = new Set(opts.present || []);
  const els = new Map();
  const appended = [];
  function el(sel) {
    if (els.has(sel)) return els.get(sel);
    const e = {
      sel, isConnected: true, children: [], style: {}, textContent: '', attrs: {},
      getClientRects: () => [1], getBoundingClientRect: () => ({ top: 200, bottom: 240, left: 10, right: 200, width: 190, height: 40 }),
      scrollIntoView() {}, addEventListener(k, h) { (this._h = this._h || []).push(h); }, removeEventListener() {},
      click() { (this._h || []).forEach(h => h({})); },
      querySelector(q) { return this.children.find(c => q.indexOf('.gs-tour-btn') >= 0 && c.className === 'gs-tour-btn') || null; },
      appendChild(c) { this.children.push(c); appended.push(c); c.parentNode = this; return c; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      classList: { toggle() {}, add() {}, remove() {} }, closest: () => null
    };
    els.set(sel, e);
    return e;
  }
  /* un selector con comas: alguno de sus pedazos "esta" en la pagina */
  const has = sel => String(sel).split(',').map(s => s.trim()).some(s => present.has(s) || [...present].some(p => s.endsWith(p)));
  const document = {
    documentElement: {}, head: { appendChild() {} },
    querySelectorAll(sel) {
      if (sel.indexOf('.gs-tour-btn') >= 0) return appended.filter(b => b.className === 'gs-tour-btn');
      return has(sel) ? [el(sel)] : [];
    },
    querySelector(sel) { const l = this.querySelectorAll(sel); return l[0] || null; },
    getElementById: () => null,
    createElement: tag => Object.assign(el('new-' + tag + '-' + Math.random()), { tagName: tag, className: '', type: '', title: '' }),
    addEventListener(k, h) { (document._h = document._h || {})[k] = h; }
  };
  return { document, present, appended, el };
}
async function open(person, device, server, opts) {
  opts = opts || {};
  const P = page({ present: opts.present || ['.och-pill', '.ch-body', '.ch-comp textarea', '.ch-ticks', '.ch-tclink', '.ch-clip', '.ch-tools'] });
  const pops = [];
  const drv = { active: false };
  const win = {
    document: P.document, localStorage: device, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, JSON, Math, Object, Array, String,
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', position: 'static' }), innerHeight: 900, scrollBy() {},
    console: { warn() {}, error() {}, log() {} },
    MutationObserver: function (fn) { win._mo = fn; this.observe = () => {}; },
    driver: { js: { driver: o => ({ highlight(cfg) { drv.active = true; pops.push(cfg); }, isActive: () => drv.active, destroy() { drv.active = false; if (o.onDestroyed) o.onDestroyed(); } }) } }
  };
  if (opts.es) win.GSI18n = { ES: {}, t: s => (Object.prototype.hasOwnProperty.call(win.GSI18n.ES, s) ? win.GSI18n.ES[s] : s) };
  win.window = win; win.self = win;
  vm.runInNewContext(ENGINE, win);
  vm.runInNewContext(STEPS, win);
  const calls = [];
  const api = async body => {
    calls.push(body);
    if (server.down) throw Object.assign(new Error('down'), { status: 503 });
    const r = await TS.handler({ httpMethod: 'POST', body: JSON.stringify(body) }, { who: person });
    const j = JSON.parse(r.body);
    if (r.statusCode !== 200) throw Object.assign(new Error(j.error), { status: r.statusCode });
    return j;
  };
  const CHAT = '.och-col';
  const extra = opts.steps || (() => [{ key: 'admin:pill', sel: '.och-pill', title: 'Order chat', text: 'Every order has its own chat.', act: 'Click Chat.', click: true }]
    .concat(win.GSTourSteps.orderChat({ chat: CHAT })).concat([win.GSTourSteps.orderChatEnd({ chat: CHAT })]));
  win.GSTour.setup({ id: 'order-chat', me: person, api, trigger: opts.trigger || '.och-pill', replayIn: CHAT + ' .ch-tools', label: 'Order chat', steps: extra });
  await wait(400);          /* lee el estado y pone el "?" */
  await wait(900);          /* el momento antes de arrancar */
  const st = win.GSTour._st;
  const last = () => pops[pops.length - 1];
  return {
    win, P, pops, calls, st, started: () => pops.length > 0, step: () => st.list[st.i],
    next: async ms => { last().popover.onNextClick(); await wait(ms || 60); },
    close: async () => { last().popover.onCloseClick(); await wait(60); },
    esc: async () => { P.document._h.keydown({ key: 'Escape', preventDefault() {} }); await wait(60); },
    clickThing: async () => { last().element.click(); await wait(500); },
    toEnd: async () => { st.i = st.list.length - 2; last().popover.onNextClick(); await wait(60); },
    settle: async () => { await st.q; await wait(20); },
    state: async () => (await TS.state(person, 'order-chat'))
  };
}
const dev = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

(async () => {
  const server = { down: false };

  /* 1) sale solo una vez al ver el chat; el "?" queda en la fila de filtros */
  let p = await open('ana@gsocd.com', dev(), server);
  t('sale solo la primera vez que ve el boton Chat', p.started() && p.step().key === 'admin:pill');
  t('primer globo: sin Back, con Next? no: es de picar (Chat) y dice "Click Chat."', p.pops[0].popover.showButtons.join() === 'close' && /<b>Click Chat\.<\/b>/.test(p.pops[0].popover.description), p.pops[0].popover);
  t('el "?" se puso donde dice replayIn', p.P.appended.some(b => b.className === 'gs-tour-btn' && b.attrs['data-tour'] === 'order-chat'));
  await p.clickThing();
  t('picar el boton Chat lo pasa al chat', p.step().key === 'chat:chat', p.step());
  await p.next(1500);
  t('sin mensaje del cliente en esta orden: ese paso se salta (lo busca un momento)', p.step().key === 'chat:write', p.step());
  await p.next();
  t('palomitas: paso de picar', p.step().key === 'chat:ticks' && /Tap the ticks/.test(p.pops[p.pops.length - 1].popover.description));
  /* ✕ a medias = listo */
  await p.close(); await p.settle();
  t('✕ a medias: listo en el servidor', (await p.state()).done === true);
  t('✕ a medias: globo chico que apunta al "?" (una vez)', p.pops[p.pops.length - 1].popover.title === 'Tour');
  p = await open('ana@gsocd.com', dev(), server);
  t('otro aparato: no sale', !p.started());

  /* 2) ✕ en el ultimo globo = terminado */
  p = await open('ben@gsocd.com', dev(), server);
  await p.toEnd();
  t('el ultimo globo es el del "?"', p.step().end === true && p.step().key === 'chat:end', p.step());
  await p.close(); await p.settle();
  const sb = await p.state();
  t('✕ en el ultimo globo: terminado (antes en Marketing no contaba)', sb.done === true);
  p = await open('ben@gsocd.com', dev(), server);
  t('...y ya no sale', !p.started());

  /* 3) Esc tambien */
  p = await open('cy@gsocd.com', dev(), server);
  await p.esc(); await p.settle();
  t('Esc = listo', (await p.state()).done === true);

  /* 4) Done al final */
  p = await open('dee@gsocd.com', dev(), server);
  await p.toEnd(); await p.next(); await p.settle();
  t('Done: listo', (await p.state()).done === true);

  /* 5) el "?" lo repite; cerrarlo no saca nada mas */
  p = await open('dee@gsocd.com', dev(), server);
  t('ya listo: no sale', !p.started());
  p.win.GSTour.replay('order-chat'); await wait(300);
  t('el "?" lo repite', p.started() && p.step().key === 'admin:pill');
  const n = p.pops.length;
  await p.close(); await p.settle();
  t('cerrar la repeticion: nada mas', p.pops.length === n && (await p.state()).done === true);

  /* 6) servidor sin contestar: no sale (puede que ya lo vio en otro aparato) */
  server.down = true;
  p = await open('dee@gsocd.com', dev(), server);
  t('servidor caido, ya lo habia visto: no sale', !p.started());
  p = await open('eve@gsocd.com', dev(), server);
  t('servidor caido, persona nueva: esta vez no sale', !p.started());
  t('...pero el "?" si esta', p.P.appended.some(b => b.className === 'gs-tour-btn'));
  server.down = false;
  const eveDev = dev();
  p = await open('eve@gsocd.com', eveDev, server);
  t('servidor de vuelta: sale', p.started());

  /* 7) a medias sin cerrar (cerro la pagina): sigue donde iba */
  await p.clickThing(); await p.next(); await p.next();
  const where = p.step().key;
  p = await open('eve@gsocd.com', eveDev, server);
  t('a medias sin cerrar: sigue en el mismo paso', p.started() && p.step().key === where, [where, p.step() && p.step().key]);

  /* 8) "listo" solo en este navegador: no sale y el servidor se entera */
  const fay = dev(); fay.setItem('gs-tour|order-chat|fay@gsocd.com', JSON.stringify({ done: true, at: '2026-12-01T10:00:00Z' }));
  p = await open('fay@gsocd.com', fay, server); await p.settle();
  t('listo en este navegador: no sale y el servidor lo sabe', !p.started() && (await p.state()).done === true);

  /* 9) pasos nuevos despues: no sale */
  p = await open('ana@gsocd.com', dev(), server, { steps: () => [{ key: 'new:thing', sel: '.och-pill', title: 'New', text: 'New.' }] });
  t('pasos nuevos despues: no sale', !p.started());

  /* 10) no sale hasta que el chat se ve (trigger) */
  p = await open('gil@gsocd.com', dev(), server, { present: ['.ch-tools'] });
  t('sin boton Chat en pantalla: no sale', !p.started());
  p.P.present.add('.och-pill'); p.win._mo(); await wait(1300);
  t('aparece el boton Chat: sale', p.started());

  /* 11) ESP: la persona que escogio ESP lo ve en español */
  p = await open('hal@gsocd.com', dev(), server, { es: true });
  p.win.GSI18n.ES['Order chat'] = p.win.GSI18n.ES['Order chat'] || 'Chat de la orden';
  await p.clickThing();
  const pop = p.pops[p.pops.length - 1].popover;
  t('ESP: el globo del chat en español', pop.title === 'El chat de la orden' && /Solo nuestro equipo/.test(pop.description), pop);
  t('ESP: botones en español', pop.nextBtnText === 'Siguiente ›', pop.nextBtnText);

  /* 12) los textos: 1-3 frases, max 220, sin "!", y todos tienen su español */
  const S = require('./order-chat-steps');
  const all = S.orderChat({ chat: '.x' }).concat([S.orderChatEnd({ chat: '.x' })]);
  const short = x => (x.match(/[.!?](\s|$)/g) || []).length <= 3 && x.length <= 220;
  t('cada paso: titulo y 1-3 frases cortas, sin "!"', all.every(s => s.title && short(s.text) && !/!/.test(s.text + s.title)), all.filter(s => !short(s.text)).map(s => s.key));
  t('cada frase tiene su español', all.every(s => S.ES[s.title] && S.ES[s.text] && (!s.act || S.ES[s.act])), all.filter(s => !S.ES[s.text]).map(s => s.key));
  t('selectores dentro del chat abierto', S.inside('.a, .b', '.x, .y') === '.a .x, .a .y, .b .x, .b .y' && all.every(s => s.sel.split(',').every(x => x.trim().startsWith('.x '))));

  /* 13) a que apunta (CFO 03/12/2026, "quedo mal apuntado"): en la lista con scroll del chat, el mensaje que se ve
     COMPLETO (con su `frame`), el mas nuevo con `last`; el primer grupo del selector que tenga algo gana */
  {
    const box = { top: 100, bottom: 500 };
    const mk = (name, top, h, parent) => ({ name, isConnected: true, parentElement: parent, getClientRects: () => [1],
      getBoundingClientRect: () => ({ top, bottom: top + h, left: 0, right: 100, width: 100, height: h }),
      closest(q) { return q === '.ch-row' && this.row ? this.row : null; } });
    const list = { name: 'list', parentElement: null, scrollHeight: 2000, clientHeight: 400, getBoundingClientRect: () => ({ top: box.top, bottom: box.bottom, height: 400 }) };
    const rowA = mk('rowA', 40, 120, list), rowB = mk('rowB', 200, 80, list), rowC = mk('rowC', 330, 90, list);
    const tA = mk('tA', 140, 14, rowA), tB = mk('tB', 260, 14, rowB), tC = mk('tC', 400, 14, rowC);
    tA.row = rowA; tB.row = rowB; tC.row = rowC;
    const lists = { '.mine .tick': [], '.tick': [tA, tB, tC], 'a:not(.x, .y)': [tB] };
    const doc = { documentElement: {}, body: {}, head: { appendChild() {} }, querySelectorAll: q => lists[q] || [], querySelector: () => null, getElementById: () => null, addEventListener() {} };
    const w = { document: doc, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, JSON, Math, Object, Array, String,
      getComputedStyle: x => ({ visibility: 'visible', display: 'block', position: 'static', overflowY: x === list ? 'auto' : 'visible' }), innerHeight: 900 };
    w.window = w; w.self = w;
    vm.runInNewContext(ENGINE, w);
    const G = w.GSTour;
    t('selector: las comas de adentro de :not() no lo parten', JSON.stringify(G._groups('.a, b:not(.c, .d), [x="1,2"]')) === JSON.stringify(['.a', 'b:not(.c, .d)', '[x="1,2"]']));
    t('sin frame: el primero que se ve completo', G._pick('.tick', {}) === tA);
    t('con frame (el mensaje entero): nunca uno cortado arriba de la lista', G._pick('.tick', { frame: '.ch-row' }) === tB, (G._pick('.tick', { frame: '.ch-row' }) || {}).name);
    t('last: el mas nuevo de los que se ven completos', G._pick('.tick', { frame: '.ch-row', last: true }) === tC);
    t('grupos en orden: el primero que tenga algo gana', G._pick('.mine .tick, .tick', { last: true }) === tC && G._pick('a:not(.x, .y), .tick', {}) === tB);
    lists['.tick'] = [tA]; /* solo el cortado: se usa ese (y se acomoda al centro al enseñarlo) */
    t('si solo hay uno cortado, ese', G._pick('.tick', { frame: '.ch-row' }) === tA);
  }

  console.log('\n' + ok + ' ok, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
