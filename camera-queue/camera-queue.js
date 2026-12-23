/* ============================================================
   gsocd-shared / camera-queue
   Cola de fotos pendientes de subir -- para cuando no hay señal (el
   caso real que la origino: un tecnico en un edificio con punto
   muerto tomando varias fotos seguidas).

   Regla de oro, confirmada con el dueño: LAS FOTOS SIEMPRE SE DEBEN
   GUARDAR, no importa que. Por eso esto usa IndexedDB (no
   localStorage -- una foto en base64 pesa varios MB, localStorage
   tiene un limite total de ~5-10MB y se llenaria con pocas fotos) y
   guarda la foto completa ANTES de siquiera intentar subirla, no
   despues de que falle. Asi, aunque cierren la pestana a medio
   camino, nada se pierde.

   No sabe nada de endpoints ni de la forma del body -- cada pagina
   que use esto ya tiene su propio helper de API (GS.api en Tech,
   api() en Admin, GS.api en Orders), asi que la pagina misma decide
   que URL y que datos van en cada foto; esto solo la guarda, la
   reintenta, y avisa cuando cambia el estado.

   Uso:
     GSCameraQueue.init({
       dbName: 'gs-tech-camera-queue',      // unico por dominio/app
       uploadFn: async function (item) {     // item.endpoint, item.body
         return GS.api(item.endpoint, { body: item.body });
       },
       maxAttempts: 10,                      // default 10
       retryIntervalMs: 30000,               // default 30s
       failedRetryMs: 1800000,               // default 30 min: las que ya fallaron
       onChange: function (pending) { ... }  // se llama cada vez que
                                              // cambia la cola (para
                                              // pintar el contador)
     });

     const id = await GSCameraQueue.enqueue({
       endpoint: '/upload-photo',
       body: { orderId, imageBase64, ... },
       meta: { orderId, thumbUrl }           // libre, solo para que la
                                              // pagina pinte la UI
     });

     const pending = await GSCameraQueue.getPending();
     // [{ id, endpoint, body, meta, attempts, failed, lastError, createdAt }]

     await GSCameraQueue.retryNow(id);        // un item a la fuerza
     await GSCameraQueue.retryAll();          // todos los que se pueda

     // Caso especial: una foto que SI se debe guardar de inmediato
     // pero todavia no se sabe a donde subirla (ej. foto tomada
     // mientras se crea una orden nueva, sin OrderID real todavia).
     const pendingId = await GSCameraQueue.enqueue({
       endpoint: '/upload-client-photo', body: { orderId: null, imageBase64 },
       notReady: true                        // no se toca sola hasta release()
     });
     // ... cuando ya se sepa el OrderID real:
     await GSCameraQueue.release(pendingId, { orderId: realOrderId });
     await GSCameraQueue.remove(pendingId);   // borrar sin subir (ej. se cancelo)

   Un item con "failed: true" ya agoto sus intentos rapidos (10 por
   default) -- se queda guardado igual (nunca se borra solo) y, desde
   el 23/12/2026, se vuelve a intentar SOLO, despacio: al abrir la
   pagina y luego cada failedRetryMs (30 min por default) desde su
   ultimo intento, mientras haya señal. Antes se quedaba atorada para
   siempre en el telefono (CFO 23/12/2026: fotos de Luis, Clara, Juan
   y Julia que nunca subieron): bastaban 5 minutos sin señal (10
   intentos cada 30 s) para que una foto ya no subiera nunca.
   Sin señal (navigator.onLine === false) el intento no cuenta: no se
   gastan los 10 intentos en un sotano.
============================================================ */
(function () {
  'use strict';
  if (window.GSCameraQueue) return;

  var cfg = null;
  var dbPromise = null;
  var changeListeners = [];
  var retryTimer = null;
  /* BUG REAL reportado por el dueno (19/09/2026, confirmado en los 3
     repos): una foto salia duplicada -- el mismo item se subia 2
     veces. Causa real: enqueue() dispara un intento inmediato de
     subida, pero ese intento puede tardar (SharePoint via Graph no
     es instantaneo); mientras sigue en curso, el temporizador de
     retryAll() (cada retryIntervalMs) o el evento "online" pueden
     disparar OTRO intento para el MISMO item -- sigue en la cola
     (nadie lo borro todavia, eso solo pasa cuando el upload termina
     bien) asi que retryAll() lo vuelve a tomar. Los 2 intentos suben
     la foto en paralelo antes de que cualquiera alcance a borrarlo.
     Fix: un guard en memoria (uploadingIds), compartido por
     enqueue()/retryAll()/retryNow() dentro de la MISMA pagina --
     mientras un item ya se esta subiendo, cualquier otro intento
     para ese mismo id se ignora en vez de duplicar la subida. */
  var uploadingIds = {};

  /* v1.70.0 (25/09/2026, el dueño: "cuando se toma una foto se
     duplica"): el guard de arriba solo cuida la MISMA pagina. Si la
     foto seguia subiendo al tocar Done, la pagina de regreso
     (customer.html / employee.html / admin.html, que tambien leen esta
     cola) la volvia a mandar, y el servidor le ponia OTRO nombre al
     azar -> 2 copias. Ahora cada foto lleva su nombre fijo desde que se
     toma (body.photoKey, "AAAA-MM-DD_HHMMSS-xxxxxx" en UTC) y se guarda
     con ella en la cola: el servidor la usa como nombre del archivo, asi
     que un segundo envio de la misma foto la reemplaza en vez de
     duplicarla. */
  function makePhotoKey() {
    var d = new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', rnd = '';
    var bytes = new Uint8Array(6);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) rnd += chars[bytes[i] % chars.length];
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + '_' +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + '-' + rnd;
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(cfg.dbName, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('items')) {
          db.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
        }
      };
      req.onsuccess = function () {
        var db = req.result;
        /* El iPhone cierra la conexion con la app en el fondo: la siguiente vez se abre otra. */
        db.onclose = function () { dbPromise = null; };
        db.onversionchange = function () { try { db.close(); } catch (e) { /* ya cerrada */ } dbPromise = null; };
        resolve(db);
      };
      req.onerror = function () { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  /* La transaccion se abre y se usa en el MISMO paso (CFO 23/12/2026, el iPhone de Juan: "Attempt to get records from
     database without an in-progress transaction"): el iPhone la cierra si espera un turno. Si la conexion ya estaba
     cerrada (la app estuvo en el fondo), se abre otra y se intenta una vez mas. */
  function stale(e) {
    var n = (e && e.name) || '', m = (e && e.message) || '';
    return n === 'InvalidStateError' || n === 'TransactionInactiveError' || /in-progress transaction|connection is closing|database.*closed/i.test(m);
  }
  function run(mode, fn, again) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req;
        try { req = fn(db.transaction('items', mode).objectStore('items')); } catch (e) { reject(e); return; }
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function (e) {
      if (again || !stale(e)) throw e;
      dbPromise = null;
      return run(mode, fn, true);
    });
  }

  function dbAdd(item) { return run('readwrite', function (store) { return store.add(item); }); }
  function dbPut(item) { return run('readwrite', function (store) { return store.put(item); }); }
  function dbDelete(id) { return run('readwrite', function (store) { return store.delete(id); }).then(function () {}); }
  function dbGetAll() { return run('readonly', function (store) { return store.getAll(); }).then(function (r) { return r || []; }); }

  function notifyChange() {
    dbGetAll().then(function (pending) {
      changeListeners.forEach(function (fn) { try { fn(pending); } catch (e) {} });
      if (cfg.onChange) { try { cfg.onChange(pending); } catch (e) {} }
    }).catch(function () {});
  }

  /* Intenta subir UN item. Si sale bien, lo borra de la cola. Si
     falla, le suma un intento y guarda el error -- si ya llego al
     maximo, lo marca failed (deja de reintentarse solo). "force"
     (para retryNow) ignora el limite una vez, sin resetear el
     contador de intentos ya hechos. */
  function attemptUpload(item, force) {
    if (item.failed && !force) return Promise.resolve(false);
    if (uploadingIds[item.id]) return Promise.resolve(false); // ya se esta subiendo -- no dupliques
    uploadingIds[item.id] = true;
    return cfg.uploadFn(item).then(function () {
      delete uploadingIds[item.id];
      return dbDelete(item.id).then(function () { return true; });
    }).catch(function (err) {
      delete uploadingIds[item.id];
      item.lastError = (err && err.message) || String(err);
      item.lastTriedAt = Date.now();
      /* Sin señal y el servidor ni contesto: no cuenta como intento (23/12/2026). */
      if (!(isOffline() && !(err && err.status))) item.attempts = (item.attempts || 0) + 1;
      item.failed = item.attempts >= (cfg.maxAttempts || 10);
      return dbPut(item).then(function () { return false; });
    });
  }

  function isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /* Foto esperando su ubicacion (waitLoc, 18/10/2026): ya esta guardada; si en WAIT_LOC_MS no llego la ubicacion
     (GPS lento, la app se cerro) sube sin ella. */
  var WAIT_LOC_MS = 20000;
  function retryAll() {
    return dbGetAll().then(function (items) {
      var now = Date.now();
      var todo = items.filter(function (it) { return !it.failed && !it.notReady && (!it.waitLoc || now - (it.createdAt || 0) > WAIT_LOC_MS); });
      var late = todo.filter(function (it) { return it.waitLoc; });
      late.forEach(function (it) { it.waitLoc = false; });
      /* Las que ya agotaron sus intentos rapidos: una vez mas cada failedRetryMs (y al abrir), si hay señal. */
      var slow = isOffline() ? [] : items.filter(function (it) {
        return it.failed && !it.notReady && now - (it.lastTriedAt || 0) >= cfg.failedRetryMs;
      });
      if (!todo.length && !slow.length) return;
      return Promise.all(late.map(dbPut))
        .then(function () {
          return Promise.all(todo.map(function (it) { return attemptUpload(it, false); })
            .concat(slow.map(function (it) { return attemptUpload(it, true); })));
        })
        .then(notifyChange);
    });
  }

  window.GSCameraQueue = {
    init: function (config) {
      cfg = Object.assign({ maxAttempts: 10, retryIntervalMs: 30000, failedRetryMs: 30 * 60 * 1000 }, config);
      if (!cfg.dbName) throw new Error('GSCameraQueue.init needs dbName');
      if (!cfg.uploadFn) throw new Error('GSCameraQueue.init needs uploadFn');

      window.addEventListener('online', retryAll);
      if (retryTimer) clearInterval(retryTimer);
      retryTimer = setInterval(retryAll, cfg.retryIntervalMs);

      /* Al abrir la pagina (o reabrir la app despues de cerrada del
         todo), se intenta de una vez lo que haya quedado pendiente de
         una sesion anterior -- asi no espera hasta el proximo evento
         "online" o el proximo tick del temporizador. */
      retryAll();
      notifyChange();
    },

    /* opts.notReady: true -- para cuando la foto SI se debe guardar
       de inmediato (regla de oro, sin excepcion) pero todavia no se
       sabe a donde subirla (ej. una foto tomada mientras se crea una
       orden nueva, que aun no tiene OrderID real). El item se guarda
       igual que cualquier otro, pero ni retryAll() ni el evento
       "online" ni el temporizador lo tocan solos -- se queda
       esperando hasta que alguien llame release() con el dato que
       faltaba. */
    enqueue: function (opts) {
      var body = Object.assign({}, opts.body);
      if (!body.photoKey) body.photoKey = makePhotoKey();
      var item = {
        endpoint: opts.endpoint,
        body: body,
        meta: opts.meta || {},
        attempts: 0,
        failed: false,
        notReady: !!opts.notReady,
        waitLoc: !!opts.waitLoc && !opts.notReady,
        lastError: null,
        createdAt: Date.now()
      };
      return dbAdd(item).then(function (id) {
        item.id = id;
        if (item.notReady || item.waitLoc) { notifyChange(); return id; }
        /* Intento inmediato -- si hay señal, sube al toque; si no,
           ya quedo guardada de todos modos (eso ya paso arriba, antes
           de este intento). */
        return attemptUpload(item, false).then(function () {
          notifyChange();
          return id;
        });
      });
    },

    getPending: function () { return dbGetAll(); },

    retryNow: function (id) {
      return dbGetAll().then(function (items) {
        var item = items.filter(function (it) { return it.id === id; })[0];
        if (!item) return false;
        return attemptUpload(item, true).then(function (ok) { notifyChange(); return ok; });
      });
    },

    retryAll: function () { return retryAll().then(function () { notifyChange(); }); },

    /* La ubicacion de una foto guardada con waitLoc (camera-capture): se le pone y se sube. Si ya subio sin ella
       (paso WAIT_LOC_MS), no hace nada. */
    addLocation: function (id, bodyPatch) {
      return dbGetAll().then(function (items) {
        var item = items.filter(function (it) { return it.id === id; })[0];
        if (!item || !item.waitLoc || Date.now() - (item.createdAt || 0) > WAIT_LOC_MS) return false;
        item.body = Object.assign({}, item.body, bodyPatch || {});
        item.waitLoc = false;
        return dbPut(item).then(function () { return attemptUpload(item, false); }).then(function (ok) { notifyChange(); return ok; });
      });
    },

    /* Completa un item que se guardo con notReady:true, en cuanto se
       sepa el dato que faltaba (ej. el OrderID real ya existe) --
       mezcla bodyPatch encima del body que ya tenia, quita notReady,
       e intenta subir de inmediato (igual que un enqueue() normal). */
    release: function (id, bodyPatch) {
      return dbGetAll().then(function (items) {
        var item = items.filter(function (it) { return it.id === id; })[0];
        if (!item) return false;
        item.body = Object.assign({}, item.body, bodyPatch || {});
        item.notReady = false;
        return attemptUpload(item, false).then(function (ok) { notifyChange(); return ok; });
      });
    },

    remove: function (id) { return dbDelete(id).then(function () { notifyChange(); }); },

    makePhotoKey: makePhotoKey,

    onChange: function (fn) { changeListeners.push(fn); }
  };
})();
