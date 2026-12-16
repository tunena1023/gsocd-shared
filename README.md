# gsocd-shared

Componentes de código (JS/CSS) que usan más de uno de los 3 portales de GS Solutions:

- `tech.gsocd.com`
- `admin.gsocd.com` (repo: Admingsocd.com)
- `orders.gsocd.com` (repo: ordersgsocd.com)

## Por qué existe este repo

Antes, piezas como el visor de fotos, el reloj/calendario, o el selector de servicios estaban
pegadas a mano en cada portal por separado. Cuando aparecía un bug en una de esas piezas, había
que arreglarlo varias veces — una por cada lugar donde vivía copiada — y era fácil que se te
olvidara alguno.

Aquí cada pieza vive **una sola vez**. Los 3 portales la usan desde aquí, sin copiar nada.

Esto **no** hace que los 3 portales dependan uno del otro para funcionar — cada uno sigue siendo
su propia app, en su propio dominio. Si `tech.gsocd.com` se cae, `orders.gsocd.com` sigue
funcionando exactamente igual. Lo único que comparten es de dónde traen estas piezas de código.

## Cómo lo usa cada portal

Cada componente se sirve gratis a través de [jsDelivr](https://www.jsdelivr.com/), que toma
cualquier archivo de este repo (público) y lo entrega por internet sin que haya que configurar
ni pagar nada.

**Siempre se usa una versión fija, por SHA de commit, nunca "lo que esté ahora".** Así un cambio aquí no le
llega a ningún portal hasta que alguien cambia a propósito el SHA en ese portal (en su rama `preview`):

```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/lightbox/lightbox.js"></script>
```

Algunos componentes que no se han tocado en mucho tiempo todavía se cargan por un tag viejo (`@v1.x.y`); al
cambiarlos, pasarlos a SHA. Ya no se crean tags.

## Piezas de backend (Node)

Admin y Orders instalan este repo como dependencia de npm, fijado por SHA en su `package.json`
(`"gsocd-shared": "github:tunena1023/gsocd-shared#<sha>"`); Tech no lo usa por npm. Se usa con `require()`:

```js
const orderPdf = require('gsocd-shared/lib/order-pdf');
```

`lib/fields.js` (un dato por campo) y `lib/split-fields.js` (propone donde va cada parte de un campo con dos cosas; Admin › Developer › Contacts (Excel)) van igual, por los dos lados (21/10/2026). `lib/phone.js` (21/10/2026) va por los dos lados: en el navegador por jsDelivr (`window.GSPhone`; un input con `data-gs-phone` se engancha solo) y en el servidor por npm (`normalize()`), para que pantalla y servidor revisen igual el telefono de 10 digitos. Un telefono viejo mal puesto sale en ambar (Admin); con `data-gs-phone-quiet` en `<body>` (o `{ quietOld: true }`) no ensena nada (Orders y Tech: el cliente no ve nada, CFO 21/10/2026).

`common-area/common-area.js` (30/11/2026, CFO: los servicios de areas comunes no se piden en una casa ni dentro de una unidad) va por los dos lados: lista de servicios solo de areas comunes y cuando una orden es de unidad o casa (por su Unit #). Navegador `window.GSCommonArea` (el picker y la barra por unidad la leen con `unitPlace`); servidor `require('gsocd-shared/common-area/common-area')` (submit-order, add-batch-unit, admin-update-order). Prueba: `node common-area/common-area.test.js`.

Por npm se usan `lib/order-pdf`, `lib/pdf`, `lib/push`, `lib/order-seq`, `lib/site-readiness`,
`lib/schedule-entries`, `lib/service-notes`, `lib/submit-key` y `lib/order-rooms`. Para pasar a una versión nueva: cambiar el SHA en el `package.json` de
Admin y Orders (Vercel instala solo en cada deploy).

**Excepción, van como COPIA en cada portal:** `lib/notify.js` (copia idéntica en Admin, Orders y Tech) y
`lib/division-rules.js` (copia en Admin y Orders). Si cambian aquí, se copian a mano a esos portales en el mismo
cambio; el encabezado de la copia dice "no editar aquí".

Las piezas de backend son funciones **puras**: no hacen sus propias consultas a SharePoint/Graph; cada portal hace
sus consultas y guarda sus datos. Se prueban con Node solo: `node lib/<pieza>.test.js`.

**Excepción: `lib/sql-mirror` (CFO 22/10/2026)** sí escribe, en SQL (Postgres en Neon), no en SharePoint: envuelve el
`graphFetch` de cada portal y copia a la tabla del mismo nombre cada guardado en una lista (crear, cambiar, borrar).
Así empezó (22/10). Hoy (15/11/2026) Neon es la base principal y SharePoint solo respaldo: ver `lib/sql-first` y el
híbrido abajo. Si la copia falla, el guardado sigue normal y se escribe en el log.
Sin la variable `SQL_MIRROR_URL` no hace nada. Su prueba usa un Postgres en memoria:
`npm i --no-save @electric-sql/pglite && node lib/sql-mirror.test.js`. Es la única pieza con dependencia
(`@neondatabase/serverless`).
Con él va `lib/sql-read` (CFO 22/10/2026): las lecturas de listas (GET) según el switch Developer › SQL migration ›
Read from (Settings `SqlReadMode`, uno para test y otro para producción): `sharepoint` (como siempre), `compare`
(contesta SharePoint y anota en la tabla `_read_diffs` lo que SQL contestaría distinto) o `sql` (contesta SQL; si
falla o tarda, SharePoint). Los procesos de fondo marcados (`context({ background: true })` en el ruteador de cada portal:
los crons de una vez al día), la copia y el Compare leen siempre de SharePoint. `Settings` y `EquipmentPieces` (candado
If-Match, `LOCKED`, CFO 03/11): en modo `sql` también de SQL; guardar sigue con If-Match contra SharePoint (un 412 = vuelve a
leer de SharePoint). El switch mismo se lee de la copia en SQL (si SQL no contesta, de SharePoint).
Prueba: `node lib/sql-read.test.js`.
**Guardar en SQL primero: `lib/sql-first` (CFO 12/11/2026), APAGADO por default en el código; en Test y Production está
PRENDIDO para todas las listas desde el 13/11 (Settings `SqlWriteMode` `*`).** Switch por lista y ambiente: Settings
`SqlWriteMode` = `{"preview": {"Orders": "sql-first"}, "production": {}}`. Lista en `sql-first`: crear/cambiar/borrar van a
SQL (misma respuesta que SharePoint; If-Match contra la versión de SQL, 412 igual), con su renglón en `_sp_outbox` en el
mismo comando; SharePoint se llena por detrás (al final de cada guardado y con el cron `cron-sp-outbox` de Admin), en orden
por renglón, con reintentos; SQL gana si algo no cuadra (se anota en `note`); lo que no sale en 6 h se avisa una vez.
Lecturas de esa lista: de SQL (si SQL no contesta: el hibrido, abajo). ids nuevos desde el máximo + 1,000,000 (`_sp_seq`);
todo id ≥ 1,000,000 nació en SQL, siempre se guarda/lee de SQL y su id de SharePoint va en `sp_id`. Columnas que apuntan a
otra lista (`REFS`) se traducen a `sp_id` antes de mandar. `context({ backup: true })` = leer el SharePoint de verdad
(Compare / Copy all). Antes de guardar se rechaza (400, como SharePoint) lo que SharePoint no aceptaría: columna desconocida,
texto de una línea largo, valor fuera de una choice (columnas de SharePoint en `_sp_columns`, el cron de Admin las lee una vez al
día). Marca "¿cambió algo?" de la lista desde `_sp_list_mod`. Fecha sin hora o con hora sin zona: zona del sitio, como SharePoint.
Prueba: `node lib/sql-first.test.js`.
**Hibrido, si Neon no contesta (CFO 12/11/2026; solo con listas en sql-first, `SQL_FIRST_HYBRID=off` = como antes).**
Lectura: si SQL no contesta en 2 s (`SQL_FIRST_HYBRID_MS`) sale de SharePoint en ese momento; 3 fallas seguidas = el freno de
`sql-read` (1 min todo de SharePoint, cada minuto un intento). Guardar: un "estas?" de 2 s si hace 30 s que no se habla con SQL;
si no contesta, a SharePoint y cada cambio al diario `lib/sql-journal` (lista `SqlOutageLog`, SPEC): hora, lista, renglon y los
campos exactos, anotado ANTES del guardado. Renglon nacido en SQL: al renglon de SharePoint si este servidor ya sabe su id; si no,
solo al diario y la persona ve "Saved". Cuando SQL vuelve (por detras en cada servidor que lo sabe y en el cron de Admin, antes de
la fila): en orden y campo por campo, cada cambio con su llave en `_sql_journal` en el mismo comando (reanuda sin duplicar); un
campo que SQL cambio despues gana; los cambios viejos de la fila pierden los campos que el diario cambio despues
(`_sql_journal_state.open` frena la fila mientras tanto). Lo que no se pudo pasar: anotado y el aviso de errores del cron.
La respuesta lleva `X-GS-Data` (`lib/vercel-adapter`) para `reconnecting/`. Prueba: `node lib/sql-hybrid.test.js` (PGlite).

**Aviso "Reconnecting…": `reconnecting/reconnecting.js` (CFO 12/11/2026).** Un `<script>` en cada pantalla, nada que llamar.
Con `X-GS-Data: sharepoint` o `down` enseña arriba un aviso chiquito "Reconnecting…" y se quita solo con `sql`. Con `down` y
`X-GS-Replay: 1` (Neon y Microsoft caidos, nada guardado antes en esa peticion) el guardado se queda en el telefono o la
computadora (`localStorage`, en orden), la pantalla recibe 202 `{ ok, queued }` y sale solo cuando alguno vuelve (token nuevo en
Admin, `X-GS-Replayed`). Sin el header (switch apagado) no hace nada. Prueba: `node reconnecting/reconnecting.test.js` (jsdom).

**Correos que esperan a Microsoft: `lib/mail-outbox` (CFO 12/11/2026, caída de Outlook TM1550488).** Apagado por
default: sin `MAIL_OUTBOX=on` en el proyecto de Vercel todo sale (o falla) igual que antes. Prendido: un correo automático
ya armado (`notifyClient`, `notifyOffice`; no los que pide una persona con un botón ni los avisos `app-error`) que Microsoft
no acepta por algo suyo (5xx, 429, 408, red) entra a la tabla `_mail_outbox` (la crea el código) y se manda solo cuando
Microsoft regresa: `kick()` al final de cada petición (`vercel-adapter`, máx. 1/min por instancia) y el cron de Admin
`cron-mail-outbox` (5 min). Sin duplicados: llave por contenido + día de Iowa, candado por renglón y, antes de reintentar,
búsqueda en Enviados por la marca escondida `GSOutboxKey`. Correo al cliente de una orden cancelada o borrada: no sale
(`skipped` + porqué). 24 h sin salir: `gave_up` y aviso `app-error` a `NOTIFY_ALERT_TO`. Un 4xx no entra.
Prueba: `node lib/mail-outbox.test.js` (PGlite).

**Los correos que usa la app: `lib/app-emails` + `notify.setAddresses` (CFO 07/12/2026, "nada debe ir escrito a mano").**
Remitente, reply-to, avisos de oficina y avisos de errores se escogen en Admin › Developer › Settings › Emails the app uses
(Settings `AppEmails`, formato seguro de Admin `lib/settings-json`). Cada portal llama una vez
`require('gsocd-shared/lib/app-emails').install(require('gsocd-shared/lib/notify'))`: antes de mandar, notify lee
Settings con el mismo graph con que manda (copia de 60 s; si falla, lo último bueno). De cada uno manda lo guardado → la
variable de Vercel (`NOTIFY_FROM`, …) → el default de siempre. Sin `install` o sin nada guardado: igual que antes.
Prueba: `node lib/app-emails.test.js`.

**Que la base solo se prenda cuando hay trabajo: `lib/db-wake` (CFO 12/11/2026).** Apagado por default: sin `DB_WAKE=on`
en el proyecto de Vercel (los 3 a la vez) `touch()` no hace nada y `due()` siempre dice "corre". Prendido: quien encola o
guarda deja una marca chica en el drive de SharePoint (`App Data/DB wake/flag-<nombre>.json`: `saves` en cada guardado de
una lista vía `sql-mirror.wrap`, `sp-outbox`, `mail-<ambiente>`, `keys`), máx. 1 escritura/min por instancia; cada cron
pregunta `due(g, cron, { flags, safety })` antes de tocar SQL y al terminar bien deja `done-<cron>.json` (`at`, `until` =
cuándo vence algo aunque nadie marque, `info`). Si una marca no se puede leer o escribir: camino seguro (revisar la base).
`quiet(['saves'], fn)`: lo que guarda ese cron no lo despierta a él mismo. Revisión de seguridad: `safetyHourly(min)` (la
primera vuelta de cada hora de 7 a 19 h de Iowa y a las 5:00). Prueba: `node lib/db-wake.test.js`.

**Fotos: `lib/photo-link` y `lib/gallery-build` (CFO 30/10/2026).** Estas sí consultan Graph (con el `graph` del portal).
`photo-link`: la liga de cada foto que regresan las galerías ya no es la de SharePoint (caduca en ~1 h) sino
`/api/photo?i=<id>&e=<vence>&s=<firma>` (HMAC con `PHOTO_LINK_SECRET` o, si no hay, una llave sacada de
`GRAPH_CLIENT_SECRET`; vence en 7–14 días, igual toda la semana) y el servidor contesta 302 a un downloadUrl fresco
(memoria de 20 min por id; lo que trae el listado de la carpeta ya cuenta). `&k=t` = miniatura, `&f=1` = los bytes
desde el mismo dominio (zip de "Download all"). Cada portal: `lib/photo-link.js` (una línea) y la ruta pública `photo`
en `api/[...slug].js`. `gallery-build`: lo común de las 3 galerías (carpetas, pie por servicio, fechas en hora de
Iowa, `photoFields` con la liga nueva, `photoMarker` = "llegó una foto" para `GSGalleryGroups.watch`).
Pruebas: `node lib/photo-link.test.js`, `node lib/gallery-build.test.js`.

**`live-refresh`: modo idle (CFO 22/10/2026).** A los 10 min sin mover nada la pantalla se oscurece un poco y deja de
revisar; con cualquier movimiento se aclara y revisa al momento. Prueba: `npm i --no-save jsdom && node live-refresh/live-refresh.test.js`.

**`lib/price-for` + `lib/price-data`: precios por cliente (CFO 15/11/2026).** `price-for` (puro) da el precio de un
servicio para un cliente en un día de Iowa: cotización de Marketing → especial del cliente → especial de su
administradora (`MasterClientID`) → estándar con fecha (`StandardPrices.EffectiveFrom`; `NewClientsOnly` = los clientes
de antes se quedan con el catálogo de hoy) → catálogo (`ServicesCatalog.Price` con su nivel); nunca 0 (sin precio =
null). Pausa: `Clients.PriceStatus` Paused/Restarted + `PriceStatusDate`. `price-data` lee eso por cliente
(`SpecialPrices` por `TargetID`, nunca de otro cliente) y, si una lectura falla, usa la última buena o dice que no hay
datos (`ok:false`). Lo usan Orders `get-services` y `submit-order`, y Admin `submit-order` y
`quickbooks-import-estimates` (`OrderServices.UnitPrice` + `PriceSource`). Prueba: `node lib/price-for.test.js`.

**`lib/services-menu` + `lib/menu-prices`: el menú de servicios del cliente y su precio por opción (CFO 15/11/2026; en
shared desde el 16/12/2026).** `services-menu` (UMD, sin precios) dice cada servicio con sus opciones `SKU|opción`; Orders
lo carga en el navegador por jsdelivr (`window.GSServicesMenu`, services.html y customer.html) y en el servidor por
`require`. `menu-prices` da el precio de cada opción para un cliente con `price-for` (lo que manda Orders `get-services`
y lo que enseña Admin › Clients › Client price list). Pruebas: `node lib/services-menu.test.js`, `node lib/menu-prices.test.js`.

### Lo del servidor que antes estaba copiado en los portales (Arreglo 30/10/2026)

Cada portal lo carga con UNA linea desde su archivo de siempre (`lib/graph.js`, `site-image.js`, ...). Pruebas:
`node lib/<pieza>.test.js`.

- **`lib/graph-core`**: el cliente de Graph. `require('gsocd-shared/lib/graph-core')({ portal, catalog })`.
  Antes 3 `lib/graph.js` (Admin 472, Orders 419, Tech 387 renglones). Lo que era distinto y como quedo:
  1. sp-heal: Admin y Tech si, Orders no (lo que faltaba lo creaba el cron de Admin) -> los 3 con el mismo catalogo.
  2. Catalogo: Admin `lib/sp-columns.js` tenia el SPEC y Tech una copia de 30 renglones -> uno solo, `lib/sp-catalog.js`;
     los dos lo leen completo.
  3. Error de Graph con `.status`: Admin y Tech si, Orders no -> los 3 si (en Orders `order-docs` ahora contesta el
     status de SharePoint en vez de 500, como Admin y Tech).
  4. `getSiteId`: Orders por el `graphFetch` envuelto, Admin/Tech directo -> directo (es un GET; no cambia nada).
  5. `listChildren(path, { thumbs })`, `thumb` y `webUrl`: solo Admin -> los 3 (campos de mas, nadie los pierde).
  6. `deleteDriveItemById` solo Admin; `geocodeAddress` Admin y Orders -> los 3.
  7. Listas: cada uno exportaba las suyas -> la union (mismo SharePoint; `PromoCodes`/`RedeemedPromoCodes` de Orders).
  Igual en los 3, como ya estaba: token con cache ~55 min por instancia, reintentos 429/503 (`lib/graph-retry`),
  copia a SQL de cada guardado (`lib/sql-mirror.wrap`), `jsonResponse`.
- **`lib/sp-catalog`**: las listas/columnas/indices que el codigo necesita (antes en Admin `lib/sp-columns.js`).
- **`lib/list-query` `fetchByField(list, field, value, opts)`**: un valor exacto, con el apostrofo escapado ("O'Brien").
  Reemplaza 35 copias en los endpoints (varias sin escapar, algunas sin paginar). Si falla, lanza (como las copias);
  `opts.fallback` para leer la lista completa; `opts.fields` para regresar solo los fields.
- **`lib/recurring-published`** (`audience: office | client | tech`): contratos sin publicar. Si la lista de
  contratos no se puede leer: office no esconde nada (y lo anota en el log); client y tech contestan 503 (la pantalla
  se queda con lo ultimo que vio y reintenta). Antes Admin ensenaba todo y Orders/Tech escondian sin avisar.
- **`lib/history-dedupe`**, **`lib/photo-name`** (nombre de las fotos subidas), **`lib/site-image`** (proxy publico
  de imagenes; `supply` solo Admin, Tech solo `name`), **`lib/order-document`** (get-order-document) y
  **`lib/order-detail`** (get-order-detail; `audience: 'client'` es una lista cerrada de campos: lo de la oficina
  nunca le llega al cliente).
- **`lib/site-visits`** (CFO 14/11/2026, drive mode de Tech): llegada y salida por orden y dia (`Orders.SiteVisits` +
  ArrivedAt…SiteSeenAt). Tech las escribe (`site-visit.js`, Done); Admin las lee (vista de la orden, Calendar).
  Llegada una vez por dia; salida = Done, 10 min fuera o la ultima vez visto. Pruebas: `node lib/site-visits.test.js`.
- **`lib/holiday-note`** (CFO 09/12/2026): visita REC quitada o movida por un festivo, leida del renglon "Holiday:" de
  `Orders.InternalNotes` (interno). `schedule-entries` no proyecta "Planned" en el dia original y, con `withHolidays`, da
  las tarjetas grises (status 'Holiday'). Pruebas: `node lib/holiday-note.test.js` y `node lib/schedule-entries.test.js`.

## Reglas que siguen vigentes

- **`camera-capture.html` va una copia por dominio** (vive en los 3 repos), porque IndexedDB no cruza dominios.
- **Las fotos siempre se guardan:** `camera-queue` es genérico y no sabe de endpoints; `notReady`/`release` existen
  solo para la orden nueva que todavía no tiene OrderID. El video sigue con la cámara nativa del teléfono.
- **`ServicesCatalog` es la fuente del selector de servicios**; `Services` es la lista vieja. `Category` no la toca el
  import; se edita a mano en Admin › Developer.
- **`groupByCategory: true`** es el estándar donde se crea o edita una orden o plantilla (Admin y Orders).

## Componentes disponibles

| Componente | Carpeta | Qué hace |
|---|---|---|
| Lightbox de fotos | [`lightbox/`](./lightbox) | Ver fotos en pantalla completa con flechas, sin descargarlas ni navegar a otra pestaña |
| Reloj y calendario | [`date-time-picker/`](./date-time-picker) | Elegir fecha y/o hora con el estilo oficial ya usado en toda la app |
| Selector de servicios | [`service-picker/`](./service-picker) | Buscador + chips o filas con niveles L1/L2/L3, para elegir servicios de un catálogo |
| Barra de navegación | [`nav-premium/`](./nav-premium) | Tarjeta dorada de pestañas + `<nav>` con logo -- usada por las 3 apps |
| Preview de foto al pasar el mouse | [`photo-hover-preview/`](./photo-hover-preview) | Al quedarse 1s con el mouse sobre una miniatura, crece a tamaño máximo en pantalla sin clic. Usado en Admin y Orders. |
| Lista + selector + diff de servicios | [`service-change-panel/`](./service-change-panel) | Servicios actuales (nombre + nota + cámara), selector real y diff agregados/quitados con nota obligatoria. Usado en Orders (Recurring, Processing) y Admin. |
| Llave contra órdenes duplicadas | [`submit-key/`](./submit-key) + [`lib/submit-key.js`](./lib/submit-key.js) | Cada envío que crea una orden lleva `SubmitKey` (amarrada al contenido del formulario); reintentar lo mismo regresa la orden que ya existía, también en un PO a medias. Admin (Create Order, Add Unit) y Orders (New Order, Add Unit). |
| Cargar sin error | [`load/`](./load) | `GSLoad.get(key, fn)`: nunca se queda en "Loading…" si hay algo guardado: con `GSLoad.init({ saved })` abre con lo último que se vio (por persona) y lo nuevo llega por detrás (`onUpdate` / `whenFresh`). Una falla de la señal o del sistema (5xx, 504, sin red, 60 s sin respuesta: `opts.timeoutMs`) se reintenta sola (2 s … 5 min, y al volver la señal o la pantalla); solo un error de dato (400/403/404/409) llega a la pantalla. `onStuck` a los 15 min a la vista y despierta, solo si la persona está esperando (`info.kind = 'load'`). Solo lecturas: los guardados van por `background/`. Los 3 portales. |
| Recámaras y baños de una orden | [`lib/order-rooms.js`](./lib/order-rooms.js) + `GSOrderFormPremium.roomsNone / setRoomsHidden` | Bedrooms/Bathrooms son columnas de número: `roomNumber` (vacío -> null). Una orden de Recurring (áreas comunes) va sin ellos (dueño 16/10/2026): en el formulario se esconden y no se piden; agregar una unidad a un lote que ya va sin ellos tampoco los pide (`roomsNone`). Admin y Orders, por npm y en el navegador. |
| Paquetes = templates | [`templates/templates.js`](./templates/templates.js) | `GSTemplates` (navegador) y `require('gsocd-shared/templates/templates')` (servidor): un template / My package es la foto de servicios sueltos con nivel y cantidad; los paquetes se guardan desarmados (`itemsFromPicker`), los templates viejos con el SKU del paquete se desarman al leerlos (`itemsOf`, `toSets`, `pickerStateOf`), `normalize` / `check` (nada vacío ni repetido), `sameName` (mismo nombre = se actualiza), `forClient` (propios + públicos, sin el público igual al suyo), `divisionFor`. CFO 22/10/2026. Orders (New Order, Templates) y Admin (Create Order, Developer › Templates). |
| Fechas en día de Iowa | [`dates/`](./dates) | `GSDates.day / fmtDate / fmtDateTime / today`: una fecha sola o a medianoche UTC sale en su día (antes salía un día antes en Chicago); con hora, su día y hora de Iowa. Revisado 30/11/2026 contra Neon: ninguna fecha de orden se guarda a las 00:00Z (días a las 07/08/12/14/16Z; la hora de la visita va en ServiceWindow). Los 3 portales. Prueba `node dates/dates.test.js`. |
| ENG / ESP de las pantallas | [`i18n/`](./i18n) + [`lib/translate.js`](./lib/translate.js) + [`lib/ui-translate.js`](./lib/ui-translate.js) | `GSI18n` (CFO 30/11/2026): UN motor y UNA lista de frases para Tech (todas sus pantallas) y Admin (solo Approvals, Review, Active, History y lo que se abre desde ahí: `GSI18nConfig.scope`). Frases exactas + patrones con números y fechas ("Mon, Nov 30" -> "Lun 30 nov"), menús (solo el texto de opciones con `value`), alert/confirm/prompt; nunca cambia un value, input ni textarea. Nombres, direcciones, teléfonos, correos, números de orden, precios y SKUs no se tocan. Notas en inglés: Google gratis (`lib/translate.js`) con caché en Neon (`_ui_translations`), lo que ya está en español se queda; si Google cambia un número/correo/precio no se usa. Idioma de Admin por persona: Neon `_ui_lang`. Pruebas `node i18n/i18n.test.js`, `node lib/ui-translate.test.js` (PGlite). |
| Búsqueda universal | [`search/`](./search) | `GSSearch`: una sola búsqueda para las barras de los 3 portales (CFO 12/11): sin mayúsculas, acentos, guiones ni espacios, varias palabras en cualquier orden, índice por renglón que se arma una vez; `noZoom()` pone los cuadros de texto en 16 px en celular (iPhone no hace zoom). Prueba `node search/search.test.js`. |
| Escapar texto | [`escape/`](./escape) | `GSEscape.esc / escAttr / jsStr`: escapa & < > " ' (la copia con el DOM no escapaba comillas dentro de atributos). Los 3 portales. Prueba `node escape/escape.test.js`. |
| Dirección en dos renglones + liga al mapa | [`address/`](./address) | `GSAddress.lines / text / html / mapHref / open`: "calle, suite" y "Ciudad, IA ZIP" (solo lo que haya; sin State va IA). `html(o, { link: true })`: en iPhone/iPad liga a Apple Maps (otra ventana), en Android `geo:` (si en 1.5 s nada lo abrió, Google Maps en otra ventana), en compu texto. La liga no abre/cierra la tarjeta; doble toque = una vez. `order-card-header` acepta `buildingNumber`, `addressLines`, `whenLine` (sin ellas sale igual). Tech (CFO 12/11). Pruebas `node address/address.test.js`, `node order-card-header/order-card-header.test.js`. |
| Ciudad de una dirección | [`lib/address-city.js`](./lib/address-city.js) | `splitInline` separa "calle ciudad, IA 50315" aunque falte la coma (ciudades de Iowa del área, "Wes Des Moines" -> West Des Moines); nunca deja "IA" ni un zip como ciudad. `cityProblem(city)`: mensaje en inglés si City es solo un estado o un número (Admin clientes/edificios, Orders edificios). CFO 12/11. Prueba `node lib/address-city.test.js`. |
| Errores del teléfono al log | [`page-errors/`](./page-errors) | `GSPageErrors.init({ endpoint, portal, who })`: errores de JavaScript, promesas sin catch y `report(kind, msg)` (cámara, cola de fotos, videos) al log `client-error:` de Admin, con portal y quién; el usuario no ve nada. El mismo error una vez por página y una vez cada 6 h por teléfono, máximo 20 por hora; sin `init` no manda nada. Tech (CFO 12/11). Prueba `node page-errors/page-errors.test.js`. |
| Login de Admin en cada petición | [`admin-auth/`](./admin-auth) | `GSAdminAuth.fetch / token / query / msal`: ID token de Microsoft en cada `/api`, se renueva solo, un 401 pide token nuevo y reintenta, un 401 doble = UNA vuelta al login (sin rebotar sin fin). Todas las páginas de Admin. Prueba `node admin-auth/admin-auth.test.js`. |
| Recorridos guiados | [`tour/`](./tour) + [`lib/tour-state.js`](./lib/tour-state.js) | `GSTour.setup({ id, api, me, steps, trigger, replayIn })` (CFO 02/12/2026; el primero: el chat de la orden, pasos de la pieza en `tour/order-chat-steps.js` y cada portal agrega solo lo suyo). Mismo look que el tutorial de Marketing (Driver.js 1.14.0, MIT, junto al archivo; se carga solo la primera vez). Sale solo UNA vez (la primera vez que se ve `trigger`, y solo si el servidor contestó "no lo ha terminado"); Done, ✕/Esc o "Don't show this again" = nunca más solo, en ningún aparato; el "?" que pone en `replayIn` lo repite. Servidor: `lib/tour-state.js` (`handler(event, { who })`, Neon `_tour_state`, "listo" para siempre en el mismo upsert; Neon caído = 503 y no sale). ESP por `GSI18n`. Pruebas `node tour/tour.test.js` y `node lib/tour-state.test.js` (PGlite). |
| Intentos de entrar al portal de clientes | [`lib/login-attempts.js`](./lib/login-attempts.js) | `record({ step, typed, client, method, value, result }, headers)` (CFO 02/12/2026): cada intento de Orders (Client Number y Confirm) en Neon `_login_attempts` (la crea el código), con lo que escribió el cliente; del teléfono/ZIP solo lo que NO coincidió, nunca el dato bueno. Navegador, teléfono o computadora, ciudad y una llave corta del dispositivo (sin IP). Solo diagnóstico: no cambia cómo se entra; si Neon falla o tarda (>1.2 s), el login sigue. Prueba `node lib/login-attempts.test.js` (PGlite). |
| Cliente de API de Orders y Tech | [`api-client/`](./api-client) | `GSApiClient.create({...})` -> `GS.api` + `GS.offline`: `opts.load` por GSLoad, lecturas guardadas para sin señal (mismas llaves de antes), 401 de sesión -> login, errores con `.status`. Prueba `node api-client/api-client.test.js`. |
| Tiempo estándar por unidad | [`estimated-time/unit-time.js`](./estimated-time/unit-time.js) | `GSUnitTime` (navegador) y `require('gsocd-shared/estimated-time/unit-time')` (servidor), CFO 15/11/2026: el tiempo de una orden sale de los tiempos por unidad del catálogo 111/222 (los de Marketing, `seed/standard-times.json`) por la banda de recámaras / baños; un paquete por unidad (move-in, move-out…) cuenta una vez y sus tareas ya no suman; lo que el catálogo no tiene por unidad, con `opts.perTask` (Service Times). `range` / `fmtRange`: el técnico ve de X a X × 1.15 (`MARGIN`); precio y piso de comisión usan X. `techSplit`: por técnico, solo lo asignado a cada uno (por servicio o, si no, su parte del día en Scheduling), hoy y restante después de hoy; nadie ve el total de la orden. Los datos se escriben con `node estimated-time/build-unit-times.js <seed>`. Admin, Tech. Prueba `node estimated-time/unit-time.test.js`. |
| Chat de cada orden | [`order-chat/`](./order-chat) + [`lib/order-chat.js`](./lib/order-chat.js) + [`lib/order-chat-api.js`](./lib/order-chat-api.js) | CFO 02/12/2026: cada orden su chat (oficina, supervisores, técnicos); el cliente NUNCA lo ve. Lo que el cliente escribió en su orden cae como mensaje del cliente (se arma al leer). Neon primero (listas `OrderChat`, `OrderChatSeen`, SPEC; la lib crea sus tablas) y SharePoint de respaldo por el camino normal. "Send to client" (permiso en Settings `OrderChatSendToClient` + interruptor `Clients.ChatNotesToClient`): renglón `GS Note` del historial ("Note from GS Solutions" en `order-history`) y copia del archivo en Documents/Photos; los archivos del chat viven en `<orden>/Chat` (el cliente no los lista). `handle(ctx, body, { viewer, canReachOrder, canSeeAll, canManageSettings })` = TODO el endpoint (Admin y Tech solo dicen quién); aviso al celular en `post()` (`lib/push` `pushChat`). Pantalla: `GSOrderChat.mount / pillHtml / barHtml / unreadBadge` (CSS adentro). Admin y Tech; Orders solo el historial. Prueba `node lib/order-chat.test.js` (PGlite). |
| Regla de Division Mixed (backend) | [`lib/division-rules.js`](./lib/division-rules.js) | Detecta si los servicios que se van a guardar en una orden pertenecen a otra división y calcula el cambio a 'Mixed' -- función pura de Node, no de navegador. Va como copia en Admin y Orders. |
| Orden de división de los servicios | [`lib/division-order.js`](./lib/division-order.js) | `require('gsocd-shared/lib/division-order')` y `GSDivisionOrder` (navegador): en toda orden, Renovations, Janitorial, Exteriors; sin SKU en el catálogo, al final. División SIEMPRE del catálogo por SKU; dentro de cada división el orden de llegada o el `Sequence` (`sort`, `sortAssignments`, `sequence`, `tag` → `CatalogDivision`). CFO 16/11/2026: solo en Admin › Scheduling (toda la orden, Assign by service, Board), reordenar y Sequence nuevo; el detalle, el PDF, Orders y Tech no la usan. Prueba: `node lib/division-order.test.js`. |

## Cómo agregar un componente nuevo (para referencia futura)

1. Crear su propia carpeta (ej. `reloj/`).
2. El archivo debe inyectarse su propio HTML/CSS solo si los necesita — el portal que lo use no
   debería tener que copiar nada más que la línea del `<script>`.
3. Documentar arriba del archivo: para qué sirve, y cómo se usa (mismo formato que
   `lightbox/lightbox.js`).
4. Agregar el componente a la tabla de arriba en este README.
5. Subirlo a `main` de este repo y, en el portal que lo use, poner el SHA nuevo (en su rama `preview`).

## order-history

Componente compartido para armar el historial de una orden -- una sola pieza para Admingsocd.com (staff), tech.gsocd.com (staff) y ordersgsocd.com (cliente). Agrupa/etiqueta/filtra igual sin importar quien la llama; el filtrado por modo (`staff` vs `client`) es lo único que cambia qué se ve, nunca cómo se llama lo que sí se ve.

```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/order-history/order-history.js"></script>
```

```js
// modo staff (Admin, Tech) -- todo, sin filtrar
const html = GSOrderHistory.html(orderId, history, { mode: 'staff' });

// modo client (Orders) -- filtrado a lo que le corresponde ver al cliente
const html = GSOrderHistory.html(orderId, history, { mode: 'client' });
```

`history` es el arreglo COMPLETO tal cual viene del backend -- este componente nunca lo trunca por fecha ni por contexto (quien llama nunca debe recortarlo antes de mandarlo).

## nav-premium

Formato OFICIAL de la barra de navegación superior -- tarjeta dorada con el logo real de GS Solutions flotando y rebotando dentro, destellos animados, y pestañas con línea subrayada deslizante. La usan las 3 apps (Admin, Orders, Tech) para su barra de pestañas.

```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/nav-premium/nav-premium.js"></script>
```

**`GSNavPremium.init(containerId, tabs)`** -- construye la tarjeta dorada completa dentro de `<div id="containerId"></div>`. Cada pestaña acepta:

```js
GSNavPremium.init('gsNav', [
  { label: 'New Order', href: 'customer.html', active: true },
  { label: 'Templates', dataView: 'templates', onclick: "showTab('templates')" },
  { label: 'Approvals', badgeHtml: '<span class="tab-count" id="appr-count">0</span>' }
]);
```
- `label` (obligatorio)
- `href` **o** `onclick` (string de JS) -- nunca ambos
- `active` -- cuál pestaña corresponde a la página actual
- `id` -- id personalizado del elemento (para páginas con lógica propia, ej. tracking.html)
- `dataView` -- para páginas que buscan su pestaña por `[data-view]` (Tech)
- `badgeHtml` -- HTML crudo de un contador, se agrega tal cual después del texto

**`GSNavPremium.showPanel(tab)`** -- cambia de pestaña SIN recargar ni parpadear: marca `[data-view="tab"]` como activo y muestra solo `#panel-tab` (oculta los demás `.panel`). Es la parte genérica de cambiar de vista en una página de un solo archivo con varios paneles fusionados (ej. admin.html: Approvals/Review/Gallery/Developer/etc, todos viven en el mismo archivo). El `showTab()` propio de cada página llama a esto adentro, y encima le agrega sus propios redirects o callbacks:

```js
function showTab(tab) {
  if (tab === 'assigned') { showTab('active'); showActiveSubTab('employee'); return; } // redirect propio
  GSNavPremium.showPanel(tab); // parte generica
  if (tab === 'schedule') onScheduleTabOpened(); // callback propio
}
```

**`GSNavPremium.applyChrome()`** -- inyecta las dimensiones OFICIALES del `<nav>` de arriba (el que trae el logo, distinto de la tarjeta dorada de pestañas): padding, alto mínimo, tamaño del logo. Se llama una vez al arrancar la página; inyecta un `<style>` una sola vez aunque se llame varias veces. Con esto, ningún portal necesita repetir estos valores a mano en su propio CSS -- si hay que ajustar el tamaño, se cambia aquí una vez y las 3 apps se actualizan solas la próxima vez que suban esa versión:

```js
if (client) {
  GSNavPremium.applyChrome();
  // ... resto del arranque de la pagina
}
```

Para que `applyChrome()` funcione, el HTML de cada página debe usar estos nombres: `<nav>` (el contenedor), y el logo dentro de `.nav-logo img` o con clase `.logo-diamond` -- si el logo usa otro selector, `applyChrome()` no lo va a alcanzar.

**`GSNavPremium.refresh(containerId)`** -- reacomoda la línea dorada debajo de la pestaña activa actual. Se llama después de que algo de afuera le cambia el ancho a una pestaña YA renderizada (ej. un contador que arranca en 0 y luego se actualiza al número real).

## order-details

`GSOrderDetails` (02/10/2026): el bloque "Order Details" en 3 grupos (When / Where / Who), el día asignado de una
orden (`assignedDayText`) y la ventana corta (`shortWindow`). Ver el comentario de arriba del archivo para las opciones.
```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/order-details/order-details.js"></script>
```

## order-badges

Componente compartido para los badges de "unidad ocupada" y "se necesita algo de la oficina" -- una sola pieza para Admingsocd.com, tech.gsocd.com y ordersgsocd.com.

```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/order-badges/order-badges.js"></script>
```

```js
GSOrderBadges.occupied(o)       // badge azul, o '' si no aplica
GSOrderBadges.officeNeed(o)     // badge morado, o '' si no aplica
GSOrderBadges.officeNeedNote(o) // texto completo, o '' si no aplica
```

## print-button

Botón "Print"/"Print PDF" de una orden -- una sola pieza para Admingsocd.com (staff) y ordersgsocd.com (cliente), para que los 2 portales impriman bajo las mismas reglas.

```html
<script src="https://cdn.jsdelivr.net/gh/tunena1023/gsocd-shared@<sha>/print-button/print-button.js"></script>
```

```js
GSPrintButton.html(order, { label: 'Print', className: 'gs-ofp-btn-secondary', storedDoc: null })
```

Se habilita desde que la orden ya se asignó (`Status !== 'Received'`) -- ya no depende de que exista un archivo guardado en ese momento; el backend (`get-order-document.js`) genera uno sobre la marcha si hace falta. Si el estatus es `Completed`, pide el documento de completion (con fotos) en vez del normal -- todo esto resuelto adentro del `onclick` que ya trae el HTML, sin que el portal tenga que conectar nada aparte.
