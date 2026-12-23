/* camera-queue: las fotos que ya agotaron sus intentos rapidos se vuelven a intentar solas (CFO 23/12/2026) y sin
   señal no se gastan los intentos. Corre: node camera-queue/camera-queue.test.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, 'camera-queue.js'), 'utf8');

/* IndexedDB de mentiras: lo justo que usa camera-queue (open, transaction, objectStore add/put/delete/getAll). */
function fakeIDB() {
  const stores = {};
  function req(fn) {
    const r = {};
    setImmediate(() => { try { r.result = fn(); r.onsuccess && r.onsuccess(); } catch (e) { r.error = e; r.onerror && r.onerror(); } });
    return r;
  }
  return {
    open(name) {
      const r = {};
      setImmediate(() => {
        const s = stores[name] = stores[name] || { rows: new Map(), next: 1 };
        r.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          transaction() {
            return { objectStore() {
              return {
                add(it) { return req(() => { const id = s.next++; s.rows.set(id, JSON.parse(JSON.stringify(Object.assign({}, it, { id })))); return id; }); },
                put(it) { return req(() => { s.rows.set(it.id, JSON.parse(JSON.stringify(it))); return it.id; }); },
                delete(id) { return req(() => { s.rows.delete(id); }); },
                getAll() { return req(() => Array.from(s.rows.values()).map(x => JSON.parse(JSON.stringify(x)))); }
              };
            } };
          }
        };
        r.onsuccess && r.onsuccess();
      });
      return r;
    }
  };
}

function load(opts) {
  const nav = { onLine: true };
  const win = { addEventListener() {}, crypto: { getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = i * 7; return a; } } };
  let clock = opts && opts.now || Date.now();
  const ctx = {
    window: win, navigator: nav, indexedDB: fakeIDB(), setInterval: () => 1, clearInterval() {}, setImmediate,
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } },
    Uint8Array, Promise, Object, String, Array, JSON, Error
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { Q: win.GSCameraQueue, nav, tick(ms) { clock += ms; } };
}

const wait = () => new Promise(r => setTimeout(r, 15));
let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) ok++; else { bad++; console.log('FAIL', name); } };

(async () => {
  /* 1. Con señal pero el servidor/red fallan: 10 intentos rapidos y queda failed (como siempre). */
  {
    const env = load(); let calls = 0, fail = true;
    env.Q.init({ dbName: 'a', uploadFn: async () => { calls++; if (fail) throw new Error('Load failed'); } });
    await wait();
    await env.Q.enqueue({ endpoint: '/upload-photo', body: { orderId: 'GS-1' } });
    for (let i = 0; i < 12; i++) { env.tick(30000); await env.Q.retryAll(); }
    let p = await env.Q.getPending();
    t('10 intentos rapidos y failed', p.length === 1 && p[0].failed === true && p[0].attempts === 10);
    const before = calls;
    env.tick(10 * 60 * 1000); await env.Q.retryAll();
    t('failed: no se reintenta antes de 30 min', calls === before);
    /* 2. A los 30 min de su ultimo intento se vuelve a intentar sola; ya hay señal y sube. */
    fail = false;
    env.tick(21 * 60 * 1000); await env.Q.retryAll(); await wait();
    p = await env.Q.getPending();
    t('a los 30 min se reintenta sola y sube', calls === before + 1 && p.length === 0);
  }
  /* 3. Foto vieja que ya estaba failed (sin lastTriedAt, de antes de este cambio): al abrir la pagina se intenta. */
  {
    const env = load(); let calls = 0;
    env.Q.init({ dbName: 'b', uploadFn: async () => { calls++; throw new Error('GS.api is not a function'); } });
    await wait();
    await env.Q.enqueue({ endpoint: '/upload-service-photo', body: { orderId: 'GS-2' } });
    for (let i = 0; i < 10; i++) { env.tick(30000); await env.Q.retryAll(); }
    let p = await env.Q.getPending();
    t('queda failed', p[0].failed === true);
    /* Otra pagina (la de Mis trabajos) abre con la cola sana: */
    const env2 = load({ now: Date.now() + 3600 * 1000 }); let ok2 = 0;
    env2.Q.init({ dbName: 'c', uploadFn: async () => { ok2++; } });
    await wait();
    t('cola nueva vacia no truena', (await env2.Q.getPending()).length === 0);
    /* El mismo item (sin lastTriedAt, como los que hoy estan atorados) en una cola que si sube: */
    const env3 = load(); let up3 = 0;
    const store3 = 'd';
    env3.Q.init({ dbName: store3, uploadFn: async () => { up3++; throw new Error('x'); } });
    await wait();
    await env3.Q.enqueue({ endpoint: '/upload-photo', body: { orderId: 'GS-3' } });
    for (let i = 0; i < 10; i++) { env3.tick(30000); await env3.Q.retryAll(); }
    p = await env3.Q.getPending();
    t('failed despues de 10', p[0].failed && up3 === 10);
  }
  /* 4. Sin señal: los intentos no cuentan, no queda failed; al regresar la señal sube. */
  {
    const env = load(); let calls = 0;
    env.nav.onLine = false;
    env.Q.init({ dbName: 'e', uploadFn: async () => { calls++; if (env.nav.onLine === false) throw new Error('Load failed'); } });
    await wait();
    await env.Q.enqueue({ endpoint: '/upload-photo', body: { orderId: 'GS-4' } });
    for (let i = 0; i < 30; i++) { env.tick(30000); await env.Q.retryAll(); }
    let p = await env.Q.getPending();
    t('sin señal: 15 min de intentos y no queda failed', p.length === 1 && !p[0].failed && (p[0].attempts || 0) === 0);
    env.nav.onLine = true; env.tick(30000); await env.Q.retryAll(); await wait();
    p = await env.Q.getPending();
    t('regresa la señal y sube', p.length === 0);
  }
  /* 5. Sin señal tampoco se hacen los reintentos lentos de las failed. */
  {
    const env = load(); let calls = 0;
    env.Q.init({ dbName: 'f', uploadFn: async () => { calls++; throw new Error('Request failed (500)'); } });
    await wait();
    await env.Q.enqueue({ endpoint: '/upload-photo', body: { orderId: 'GS-5' } });
    for (let i = 0; i < 10; i++) { env.tick(30000); await env.Q.retryAll(); }
    const n = calls; env.nav.onLine = false; env.tick(31 * 60 * 1000); await env.Q.retryAll();
    t('sin señal no se reintenta la failed', calls === n);
    /* Un error del servidor (con status) si cuenta aunque el telefono diga offline. */
    const p = await env.Q.getPending();
    t('sigue failed y guardada', p.length === 1 && p[0].failed);
  }
  /* 6. Un reintento lento que vuelve a fallar no la borra y espera otros 30 min. */
  {
    const env = load(); let calls = 0;
    env.Q.init({ dbName: 'g', uploadFn: async () => { calls++; const e = new Error('This order is not assigned to you.'); e.status = 403; throw e; } });
    await wait();
    await env.Q.enqueue({ endpoint: '/upload-photo', body: { orderId: 'GS-6' } });
    for (let i = 0; i < 10; i++) { env.tick(30000); await env.Q.retryAll(); }
    env.tick(31 * 60 * 1000); await env.Q.retryAll();
    const n = calls; env.tick(5 * 60 * 1000); await env.Q.retryAll();
    const p = await env.Q.getPending();
    t('403: se guarda, no se borra, y espera 30 min otra vez', calls === n && p.length === 1 && p[0].failed && /not assigned/.test(p[0].lastError));
  }
  console.log(ok + ' OK, ' + bad + ' FAIL');
  process.exit(bad ? 1 : 0);
})();
