/* ============================================================
   gsocd-shared / i18n -- ENG / ESP de las pantallas (Tech desde el
   25/09/2026; Admin desde el 30/11/2026, CFO: "el que escoja ESP ve en
   español todo lo que está en inglés"). UN motor y UNA lista de frases
   para los portales; las pantallas se siguen escribiendo en inglés.

   Como funciona: traduce lo que ya se pinto (texto, placeholder, title,
   aria-label y el texto de las opciones de un <select> que tienen value)
   con un diccionario de frases EXACTAS + patrones con numeros, y un
   MutationObserver traduce lo que se pinta despues. alert/confirm/prompt
   tambien. Solo cambia lo que se VE: nunca un value, un input ni un
   textarea (lo que se manda al servidor queda igual).
   Nombres de clientes, personas, direcciones, telefonos, correos,
   numeros de orden y precios NO se tocan (no estan en el diccionario).

   Servicios/categorias/areas del catalogo: diccionario que da el
   servidor (DYN; en Tech /api/get-es-terms). Texto libre en ingles que
   no esta en el diccionario (notas de la oficina): solo dentro de
   cfg.free.selector, se pide al servidor (Google gratis, con cache en
   Neon) y se guarda en el navegador; si falla se queda en ingles.
   Lo que ya esta en español se queda tal cual.

   Configuracion (antes de cargar este archivo): window.GSI18nConfig =
     key          'gs_tech_lang'   -- donde se guarda el idioma (localStorage)
     termsKey     'gs_tech_terms'  -- cache del diccionario del servidor
     hasSession() -- hay sesion para pedir el diccionario
     fetchTerms() -- Promise<{ terms, missing }>
     save(lang)   -- Promise: guarda el idioma de la persona en el servidor
     onSetLang(l) -- algo mas al cambiar (Tech: la sesion del telefono)
     scope        -- selector: solo se traduce DENTRO de esto (null = todo)
     scopeWhen    -- { selector, when() }: tambien esto, solo cuando when() (Admin: el aviso de abajo)
     dialogs()    -- true si alert/confirm/prompt se traducen ahorita
     patchDates   -- true: toLocale* 'en-US' -> 'es-MX' (Tech)
     free         -- { selector, fetch(texts) -> Promise<{ map }>, cacheKey }
     nav          -- selector de la barra de pestañas y el encabezado: ahi manda NAV_ES ("Active" = "Activas")
     editNotes    -- selector de cuadros de texto (notas) que se ENSEÑAN en español mientras solo se ven: encima va
                     el español de solo lectura; al picar o enfocar sale el cuadro con el texto ORIGINAL (lo que
                     se guarda nunca cambia); al salir sin cambios vuelve el español. Lo que ya esta en español, igual.
   Sin configuracion = Tech, igual que siempre.
   Prueba: node i18n/i18n.test.js
============================================================ */
(function (root) {
  'use strict';
  if (root.GSI18n && root.GSI18n.__shared) return;
  var CFG = (function () {
    var c = root.GSI18nConfig || {};
    var post = function (url, body) {
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    };
    return {
      key: c.key || 'gs_tech_lang',
      termsKey: c.termsKey || 'gs_tech_terms',
      hasSession: c.hasSession || function () { try { return !!sessionStorage.getItem('gs_tech'); } catch (e) { return false; } },
      fetchTerms: c.fetchTerms || function () { return post('/api/get-es-terms', {}).then(function (r) { return r.ok ? r.json() : null; }); },
      save: c.save || function (l) { return post('/api/save-tech-language', { language: l }); },
      onSetLang: c.onSetLang || function (l) {
        try {
          var s = JSON.parse(sessionStorage.getItem('gs_tech') || 'null');
          if (s) { s.language = l; sessionStorage.setItem('gs_tech', JSON.stringify(s)); }
        } catch (e) {}
      },
      scope: c.scope || null,
      scopeWhen: c.scopeWhen || null,
      dialogs: c.dialogs || function () { return true; },
      patchDates: c.patchDates !== false,
      free: c.free || null,
      nav: c.nav || null,
      editNotes: c.editNotes || null
    };
  })();

  /* ================= FRASES (ingles exacto -> español) ================= */
  var ES = {
    /* --- navegacion / generales --- */
    'Tech Portal': 'Portal de técnicos',
    'Active Orders': 'Órdenes activas',
    'Recurring': 'Recurrentes',
    'History': 'Historial',
    'Gallery': 'Galería',

    /* --- Warehouse / closet de material (14/10/2026) --- */
    'Warehouse': 'Almacén',
    'Supplies closets of the places you work: where they are and who has the key.': 'Los clósets de material de los lugares donde trabajas: dónde están y quién tiene la llave.',
    'Supplies closets of your jobs and the ones you are in charge of: where they are and who has the key.': 'Los clósets de material de tus trabajos y los que tienes a tu cargo: dónde están y quién tiene la llave.',
    'No closets for your jobs yet. The office adds them in Warehouse.': 'Todavía no hay clósets para tus trabajos. La oficina los agrega en Warehouse.',
    'Supplies closet': 'Clóset de material',
    'No closet at this building': 'Este edificio no tiene clóset',
    'No closet': 'Sin clóset',
    'Not confirmed yet': 'Todavía sin confirmar',
    'Open after hours': 'Abierto fuera de horario',
    'Office hours only': 'Solo en horario de oficina',
    'View photos': 'Ver fotos',
    'I need the key': 'Necesito la llave',
    'When you finish, return what is left to the closet. Nothing stays in the unit.': 'Al terminar, regresa al clóset lo que sobró. En la unidad no se queda nada.',
    'Take your supplies as your supervisor tells you. Nothing stays in the unit.': 'Lleva tu material como te diga tu supervisor. En la unidad no se queda nada.',
    'No key holders on file.': 'No hay nadie con llave registrado.',
    /* Paquetes y conteo del closet (14/10/2026, plan material en sitio). */
    'I picked up my kit': 'Ya recogí mi paquete',
    'Green': 'Verde', 'Blue': 'Azul', 'White': 'Blanco', 'Orange': 'Naranja',
    'Equipment': 'Equipo',
    'Kits to drop off': 'Paquetes por dejar',
    'Left in closet': 'Lo dejé en el clóset',
    'In closet ✓': 'En el clóset ✓',
    'In closet': 'En el clóset',
    'Packed': 'Empacado',
    'To pack': 'Por empacar',
    'Not packed yet': 'Todavía no se empaca',
    'Count now': 'Contar ahora',
    'Never counted': 'Nunca se ha contado',
    'Count what is in the closet now.': 'Cuenta lo que hay ahorita en el clóset.',
    'Save count': 'Guardar conteo',
    'Items below the minimum go to the warehouse restock list.': 'Lo que quede abajo del mínimo pasa a la lista de reponer de bodega.',
    'Count saved.': 'Conteo guardado.',
    'Left in closet.': 'Listo, en el clóset.',
    'Got it. When you finish, return what is left to the closet.': 'Listo. Al terminar, regresa al clóset lo que sobró.',
    'Only the supervisor of this closet drops off its kits.': 'Solo el supervisor de este clóset deja sus paquetes.',
    'Only the supervisor of this closet counts it.': 'Solo el supervisor de este clóset lo cuenta.',
    'Sent. The key holders got an alert.': 'Listo. A quienes tienen llave les llegó el aviso.',
    'You already asked. Waiting for an answer.': 'Ya la pediste. Esperando respuesta.',
    'No photos of this closet yet.': 'Todavía no hay fotos de este clóset.',
    'Your area supervisor was told.': 'Ya se le avisó a tu supervisor del área.',
    'The office was told.': 'Ya se le avisó a la oficina.',
    'Key needed': 'Necesitan la llave',
    ' needs the closet key.': ' necesita la llave del clóset.',
    'On my way': 'Voy en camino',
    "Can't now": 'Ahorita no puedo',
    'Sent: On my way.': 'Enviado: Voy en camino.',
    "Sent: Can't now.": 'Enviado: Ahorita no puedo.',
    'This building has no closet on file. Call your supervisor or the office.': 'Este edificio no tiene clóset registrado. Llama a tu supervisor o a la oficina.',
    'Nobody has a key on file for this closet. Call your supervisor or the office.': 'Nadie tiene llave registrada de este clóset. Llama a tu supervisor o a la oficina.',
    'This key request is no longer open.': 'Esta solicitud de llave ya no está abierta.',
    'You are not on the key list for this closet.': 'No estás en la lista de llaves de este clóset.',
    'Sign out': 'Cerrar sesión',
    'Sign in': 'Entrar',
    'Sign In': 'Entrar',
    'Signing in…': 'Entrando…',
    'details': 'detalles', 'January': 'Enero', 'February': 'Febrero', 'March': 'Marzo', 'April': 'Abril', 'May': 'Mayo', 'June': 'Junio', 'July': 'Julio',
    'August': 'Agosto', 'September': 'Septiembre', 'October': 'Octubre', 'November': 'Noviembre', 'December': 'Diciembre',
    'Reassign keeps the same tech, day, and time as before. Reschedule applies the change and keeps the same tech, day, and time; the order waits in Active for Send to Tech (use its Reschedule to pick a new crew or day). Cancel Change Request discards the request entirely, as if it never happened.':
      'Reasignar deja el mismo técnico, día y hora de antes. Reprogramar aplica el cambio con el mismo técnico, día y hora; la orden espera en Active el Send to Tech (usa su Reprogramar para escoger otro equipo o día). Cancelar la solicitud de cambio la descarta por completo, como si nunca hubiera pasado.',
    'Approve adds it straight to this order\'s queue in Scheduling, ready to be scheduled like any other service. Cancel Change Request discards the request entirely, as if it never happened.':
      'Aprobar lo agrega directo a la fila de esta orden en Scheduling, listo para programarse como cualquier otro servicio. Cancelar la solicitud de cambio la descarta por completo, como si nunca hubiera pasado.',
    'Approve applies the change with whoever\'s picked above. Cancel Change Request discards the request entirely, as if it never happened.':
      'Aprobar aplica el cambio con quien esté escogido arriba. Cancelar la solicitud de cambio la descarta por completo, como si nunca hubiera pasado.',
    'Approve removes it from the order for good. Cancel Change Request keeps it exactly as it is.': 'Aprobar lo quita de la orden para siempre. Cancelar la solicitud de cambio lo deja exactamente como está.',
    'This change was sent to the client for confirmation. It moves forward once the client confirms it on their own portal.': 'Este cambio se le mandó al cliente para que lo confirme. Avanza cuando el cliente lo confirme en su portal.',
    'This order is being rescheduled. Pick the crew, day and time in Scheduling; then Send to Tech shows up here.': 'Esta orden se está reprogramando. Escoge equipo, día y hora en Scheduling; después aquí sale Send to Tech.',
    'This order was cancelled. Archive moves it to History; Mark as Active undoes the cancellation and returns it to Active.': 'Esta orden se canceló. Archive la pasa a History; Mark as Active deshace la cancelación y la regresa a Active.',
    'Loading…': 'Cargando…',
    'Loading history…': 'Cargando historial…',
    'Cancel': 'Cancelar',
    'Close': 'Cerrar',
    'Done': 'Listo',
    'Undo': 'Deshacer',
    'All': 'Todas',
    'Today': 'Hoy',
    'In 1 day': 'En 1 día',
    'Save changes': 'Guardar cambios',
    'Nothing was changed.': 'No se cambió nada.',
    'Something\'s not right': 'Algo no está bien',
    'Hi,': 'Hola,',

    /* --- divisiones (fijas; Google diria "Conserjeria") --- */
    'Janitorial': 'Limpieza',
    'Renovations': 'Renovaciones',
    'Mixed': 'Mixto',

    /* --- entrada / registro / telefono --- */
    'Sign in with your name and the last 4 digits of your phone.': 'Entra con tu nombre y los últimos 4 dígitos de tu teléfono.',
    'Sign in with your first name and the last 4 digits of your phone.': 'Entra con tu nombre y los últimos 4 dígitos de tu teléfono.',
    'Please fill in your first name and 4 phone digits.': 'Escribe tu nombre y los 4 dígitos de tu teléfono.',
    'Please enter your first name and phone digits.': 'Escribe tu nombre y los dígitos de tu teléfono.',
    'Please add your last name too.': 'Escribe también tu apellido.',
    'Turn on job alerts to know right away about new and changed jobs.': 'Prende los avisos para enterarte al momento de trabajos nuevos o con cambios.',
    'To get job alerts on iPhone, open this app from your Home Screen: tap Share, then Add to Home Screen.': 'Para recibir avisos en iPhone, abre esta app desde tu pantalla de inicio: toca Compartir y luego Agregar a inicio.',
    'Turn on': 'Prender',
    'Alerts are blocked on this phone. To turn them on, open your phone Settings > Notifications.': 'Los avisos están bloqueados en este teléfono. Para prenderlos, abre Ajustes > Notificaciones.',
    'This phone was disconnected. Sign in with your first name and phone digits, or ask the office for a new QR.': 'Este teléfono se desconectó. Entra con tu nombre y los dígitos de tu teléfono, o pide un QR nuevo en la oficina.',
    'First Name': 'Nombre',
    'Last Name': 'Apellido',
    'Last 4 digits of your phone': 'Últimos 4 dígitos de tu teléfono',
    'Phone Number': 'Teléfono',
    'Email': 'Correo',
    'New here?': '¿Eres nuevo?',
    'Create an account': 'Crear una cuenta',
    'Create Account': 'Crear cuenta',
    'Create Your Account': 'Crea tu cuenta',
    'Creating account…': 'Creando cuenta…',
    'Already registered?': '¿Ya tienes cuenta?',
    'Please fill in all fields.': 'Llena todos los campos.',
    'Please fill in your name and 4 phone digits.': 'Escribe tu nombre y los 4 dígitos de tu teléfono.',
    'Checking this phone…': 'Revisando este teléfono…',
    'Checking your link…': 'Revisando tu enlace…',
    'Setting up…': 'Configurando…',
    'Taking you to your orders…': 'Abriendo tus órdenes…',
    'You\'re all set': 'Todo listo',
    'Confirm — This Is Me': 'Confirmar — Soy yo',
    'Tap below to set up this phone. You\'ll only need to do this once — after that, this icon will take you straight to your orders.': 'Toca abajo para configurar este teléfono. Solo se hace una vez; después, este ícono te lleva directo a tus órdenes.',
    'Tap below to set up this phone. When it asks about notifications, tap Allow — that\'s how you get your job alerts. You\'ll only need to do this once.': 'Toca abajo para configurar este teléfono. Cuando te pregunte por notificaciones, toca Permitir: así te llegan los avisos de tus trabajos. Solo se hace una vez.',
    'First, add the app to this iPhone\'s home screen:': 'Primero, agrega la app a la pantalla de inicio de este iPhone:',
    'Tap the Share button (square with an arrow ↑) at the bottom of Safari.': 'Toca el botón Compartir (cuadro con flecha ↑) abajo en Safari.',
    'Tap "Add to Home Screen", then "Add".': 'Toca "Agregar a inicio" y luego "Agregar".',
    'Close Safari and open GS Tech from the new icon to finish.': 'Cierra Safari y abre GS Tech desde el ícono nuevo para terminar.',
    '🔔 Job alerts are on.': '🔔 Avisos de trabajo activados.',
    '🔕 Job alerts are off on this phone. Ask the office to help you turn on notifications.': '🔕 Los avisos están apagados en este teléfono. Pide a la oficina que te ayude a activar las notificaciones.',
    'You\'ll use your name and phone digits to sign in from now on.': 'De ahora en adelante vas a entrar con tu nombre y los dígitos de tu teléfono.',
    'This link is missing information. Please ask the office for a new QR code.': 'A este enlace le falta información. Pide a la oficina un código QR nuevo.',
    'e.g. (515) 555-4021': 'ej. (515) 555-4021',
    'e.g. 4021': 'ej. 4021',

    "Contractors don't have access to the tech app. Please contact the office.": 'Los contratistas no tienen acceso a la app de técnicos. Comunícate con la oficina.',
    'Account created': 'Cuenta creada',
    'Your account is waiting for the office to approve it. Once they do, sign in with your name and the last 4 digits of your phone.': 'Tu cuenta está esperando a que la oficina la apruebe. Cuando la aprueben, entra con tu nombre y los últimos 4 dígitos de tu teléfono.',
    'Back to sign in': 'Volver a entrar',
    'This account is inactive. Please contact the office.': 'Esta cuenta no está activa. Comunícate con la oficina.',
    'Too many tries. Please wait an hour or ask the office for help.': 'Demasiados intentos. Espera una hora o pide ayuda a la oficina.',

    /* --- tarjetas de orden --- */
    'Order': 'Orden',
    'Entry': 'Entrada',
    'Due': 'Fecha límite',
    'Service Window': 'Horario',
    'Service window': 'Horario',
    'Service Date': 'Fecha de servicio',
    'Expected time': 'Tiempo esperado',
    'Remaining after today': 'Restante después de hoy',
    'After today': 'Después de hoy',
    'Expected time · your part': 'Tiempo esperado · tu parte',
    'Your part': 'Tu parte',
    'Your part today': 'Tu parte hoy',
    'Your part after today': 'Tu parte después de hoy',
    'today': 'hoy',
    'remaining': 'restante',
    'Division': 'División',
    'Address': 'Dirección',
    'No address on this order yet. Ask the office.': 'Esta orden todavía no tiene dirección. Pregunta en la oficina.',
    'Building / Unit': 'Edificio / Unidad',
    'Building': 'Edificio',
    'Unit': 'Unidad',
    'Bed / Bath': 'Recámaras / Baños',
    'Contact': 'Contacto',
    'Supervisor': 'Supervisor',
    'Developer': 'Developer',
    'Exteriors': 'Exteriores',
    '📷 Add a photo (optional)': '📷 Agregar una foto (opcional)',
    'Add a photo (optional)': 'Agregar una foto (opcional)',
    'Commercial': 'Comercial',
    'Level': 'Nivel',
    'Level 1': 'Nivel 1',
    'Level 2': 'Nivel 2',
    'Level 3': 'Nivel 3',
    'Qty': 'Cant.',
    'Completed': 'Completado',
    'Pending Review': 'En revisión',
    'Not Started': 'Sin empezar',
    'Waiting on office': 'Esperando a la oficina',
    /* --- orden en espera (26/09/2026) --- */
    'Waiting on client': 'Esperando al cliente',
    'Inspection sent to the office': 'Inspección enviada a la oficina',
    'The office will schedule the work. You can still add photos.': 'La oficina va a programar el trabajo. Todavía puedes subir fotos.',
    'Cancellation requested': 'Cancelación pedida',
    'The office is reviewing it. Do not start new work on this order. You can still add photos.': 'La oficina lo está revisando. No empieces trabajo nuevo en esta orden. Todavía puedes subir fotos.',
    'Waiting on the client': 'Esperando al cliente',
    'The office sent a change for the client to confirm. You can still add photos.': 'La oficina le mandó un cambio al cliente para que lo confirme. Todavía puedes subir fotos.',
    'Service update sent to the office': 'Cambio de servicios enviado a la oficina',
    'You can keep adding photos and send more service changes while you wait.': 'Mientras esperas, puedes seguir subiendo fotos y mandar más cambios de servicios.',
    'Unit not ready was reported': 'Se reportó que la unidad no está lista',
    'The office will decide what happens next. You can still add photos.': 'La oficina va a decidir qué sigue. Todavía puedes subir fotos.',
    'The client asked for a change': 'El cliente pidió un cambio',
    'The office is reviewing it. See the history below. You can still add photos.': 'La oficina lo está revisando. Mira el historial abajo. Todavía puedes subir fotos.',
    'The office is reviewing a change': 'La oficina está revisando un cambio',
    'See the history below. You can still add photos.': 'Mira el historial abajo. Todavía puedes subir fotos.',
    /* --- barra de ordenar/filtrar compartida (26/09/2026) --- */
    'Sort: Most recent change': 'Ordenar: último cambio',
    'Sort: Order number': 'Ordenar: número de orden',
    'Sort: Due date': 'Ordenar: fecha límite',
    'Sort: Entry date': 'Ordenar: fecha de entrada',
    'Sort: Client (A-Z)': 'Ordenar: cliente (A-Z)',
    'All divisions': 'Todas las divisiones',
    'All statuses': 'Todos los estatus',
    'All services': 'Todos los servicios',
    'No orders match these filters.': 'Ninguna orden coincide con estos filtros.',
    /* --- estatus de Active Orders (26/09/2026) --- */
    'In progress': 'En curso',
    'Marked done': 'Marcadas como terminadas',
    /* --- marcar lo de otro, con nota (26/09/2026) --- */
    '✓ Mark as Done for': '✓ Marcar como terminada por',
    '✓ Mark done for': '✓ Marcar como terminado por',
    '✓ Marked as done — waiting for the office to confirm.': '✓ Marcado como terminado; esperando a que la oficina lo confirme.',
    /* 28/09/2026: Reopen despues de marcar como terminado */
    'Reopen': 'Reabrir',
    'Reopened. It is back in your list.': 'Reabierta. Ya está otra vez en tu lista.',
    '✓ Marked as done — waiting for the office to confirm and close it.': '✓ Marcada como terminada; esperando a que la oficina la confirme y la cierre.',
    'Please add a short note explaining why.': 'Agrega una nota corta explicando por qué.',
    /* --- sub-tabs de Active Orders del supervisor (26/09/2026) --- */
    'My Work': 'Mi trabajo',
    'Team': 'Equipo',
    'Nothing assigned to you right now.': 'Ahorita no tienes nada asignado.',
    'No other active orders in your department right now.': 'Ahorita no hay más órdenes activas en tu departamento.',
    /* --- "Mark my part done" por dia (26/09/2026) --- */
    '✓ Mark my part done': '✓ Marcar mi parte como terminada',
    '✓ You marked your part as done — waiting for the office to confirm.': '✓ Marcaste tu parte como terminada; esperando a que la oficina la confirme.',
    '✓ Completed': '✓ Completado',
    'Uploading photos… It will be marked as done when they finish.': 'Subiendo fotos… Se marcará como terminado cuando terminen.',
    /* Segundo plano (05/10/2026, gsocd-shared background) */
    'Saving…': 'Guardando…',
    'Retry': 'Reintentar',
    'Dismiss': 'Quitar',
    'Not saved': 'No se guardó',
    'Not saved: Mark as Done': 'No se guardó: Marcar como terminado',
    'Not saved: Inspection done': 'No se guardó: Inspección terminada',
    'Not saved: Send to Office': 'No se guardó: Enviar a la oficina',
    'Not saved: Unit not ready': 'No se guardó: Unidad no lista',
    'Inspection sent.': 'Inspección enviada.',
    'Take at least 1 photo or video of this order before marking your part done.': 'Toma al menos 1 foto o video de esta orden antes de marcar tu parte como terminada.',
    'There is nothing of yours left to mark for that day.': 'Ya no te queda nada por marcar ese día.',
    'Not scheduled yet': 'Todavía sin programar',
    /* --- historial (etiquetas de gsocd-shared/order-history) --- */
    'Order created': 'Orden creada',
    'Assigned': 'Asignada',
    'Change requested': 'Cambio pedido',
    'Change approved': 'Cambio aprobado',
    'Change not approved': 'Cambio no aprobado',
    'Change request withdrawn': 'Solicitud de cambio retirada',
    'New dates requested': 'Fechas nuevas pedidas',
    'Services change requested': 'Cambio de servicios pedido',
    'Service change requested': 'Cambio de servicio pedido',
    'Services updated': 'Servicios actualizados',
    'Schedule confirmed': 'Horario confirmado',
    'Rescheduling in progress': 'Reprogramando',
    'Order cancelled': 'Orden cancelada',
    'Cancellation not approved': 'Cancelación no aprobada',
    'Tech marked their work done': 'El técnico marcó su trabajo como terminado',
    'Inspection scheduled': 'Inspección programada',
    'Inspection done': 'Inspección terminada',
    'Service scheduled': 'Servicio programado',
    'Service completed': 'Servicio completado',
    /* 27/09/2026: etiquetas nuevas del historial compartido. */
    'Order updated': 'Orden actualizada',
    'Division changed': 'División cambiada',
    'Sent back to Scheduling': 'Regresada a programar',
    'Occupied unit reported': 'Unidad ocupada reportada',
    'Marked as ready': 'Marcada como lista',
    'Ready cancelled': 'Ya no está lista',
    'Reopened by tech': 'Reabierta por el técnico',
    'Site ready confirmed': 'Lugar listo confirmado',
    'Site not ready reported': 'Lugar no listo reportado',
    'Crew on site': 'Cuadrilla en el lugar',
    'Client says the site is not ready:': 'El cliente dice que el lugar no está listo:',
    'Extra requested': 'Trabajo extra pedido',
    'Schedule updated': 'Horario actualizado',
    'Reassigned': 'Reasignada',
    'Created in a batch': 'Creada en lote',
    'No history.': 'Sin historial.',
    'Added': 'Agregado',
    'No services on this order.': 'Esta orden no tiene servicios.',
    'No services recorded.': 'No hay servicios registrados.',
    'Search by order number or client…': 'Buscar por número de orden o cliente…',
    'Search anything: order #, client, address, unit…': 'Buscar lo que sea: # de orden, cliente, dirección, unidad…',
    'No orders match that search.': 'Ninguna orden coincide con la búsqueda.',
    'No active orders assigned to you right now.': 'Ahorita no tienes órdenes activas asignadas.',
    'No active orders in your department right now.': 'Ahorita no hay órdenes activas en tu departamento.',
    'Orders scheduled to you. Only orders assigned with your name show up here.': 'Órdenes programadas para ti. Aquí solo salen las que están asignadas a tu nombre.',
    'All active orders in your department — approved and already scheduled.': 'Todas las órdenes activas de tu departamento, aprobadas y ya programadas.',
    'All active orders across every division — approved and already scheduled.': 'Todas las órdenes activas de todas las divisiones, aprobadas y ya programadas.',
    'Not scheduled yet': 'Sin programar',

    /* --- acciones --- */
    '📷 Take a photo for this order': '📷 Tomar una foto para esta orden',
    /* Camara de gsocd-shared (17/10/2026): Gallery en el celular y fotos extra en History. */
    '📷 Add photos': '📷 Agregar fotos',
    'From gallery': 'De la galería',
    'Photos already on your phone': 'Fotos que ya están en tu teléfono',
    'The camera is still starting. Try again in a second.': 'La cámara todavía está arrancando. Intenta de nuevo en un segundo.',
    '🎥 Record a video': '🎥 Grabar un video',
    'Add a photo for this service': 'Agregar una foto para este servicio',
    'Add a photo of this place': 'Agregar una foto de este lugar',
    'Photo saved to this order.': 'Foto guardada en esta orden.',
    'Video saved to this order.': 'Video guardado en esta orden.',
    /* Videos por partes (CFO 12/11/2026, tech-video.js). */
    'Uploading video… You can keep working.': 'Subiendo video… Puedes seguir trabajando.',
    'No signal. The video will upload when you have signal.': 'Sin señal. El video se subirá cuando haya señal.',
    'This video is already uploading.': 'Este video ya se está subiendo.',
    'That video is too large. Please record a shorter one (5 minutes or less).': 'Ese video es muy grande. Graba uno más corto (5 minutos o menos).',
    'Video waiting for signal — will upload automatically.': 'Video esperando señal; se subirá solo.',
    'The signal was too weak.': 'La señal estaba muy débil.',
    'The signal is too slow right now.': 'La señal está muy lenta ahorita.',
    'No signal.': 'Sin señal.',
    'The video file is no longer on this phone. Please record it again.': 'El video ya no está en este teléfono. Grábalo otra vez.',
    'This video is missing its name. Please record it again.': 'A este video le falta su nombre. Grábalo otra vez.',
    'That video is empty. Please record it again.': 'Ese video está vacío. Grábalo otra vez.',
    'This video did not finish uploading. Please record it again.': 'Este video no terminó de subirse. Grábalo otra vez.',
    "That video is not in this order's folder.": 'Ese video no está en la carpeta de esta orden.',
    'The upload kept restarting.': 'La subida se reinició varias veces.',
    'Order not found.': 'No se encontró la orden.',
    'This order is not assigned to you.': 'Esta orden no está asignada a ti.',
    'This order is not in your department.': 'Esta orden no es de tu departamento.',
    'Videos must be 5 minutes or less — please record a shorter one.': 'Los videos deben durar 5 minutos o menos. Graba uno más corto.',
    'Record a video here. For photos, use "Take a photo".': 'Aquí se graba un video. Para fotos, usa "Take a photo".',
    'This job is today.': 'Este trabajo es hoy.',
    'Take at least 1 photo before finishing.': 'Toma al menos 1 foto antes de terminar.',
    '✓ Mark as Done': '✓ Marcar como terminado',
    'Mark as Done': 'Marcar como terminado',
    /* 27/09/2026: visita recurrente como orden + check in con foto */
    "Open today's visit →": 'Abrir la visita de hoy →',
    "Today's visit is not in your list yet.": 'La visita de hoy todavía no está en tu lista.',
    '📷 Check in': '📷 Registrar llegada',
    'Mark as done': 'Marcar como terminado',
    'marked done': 'marcado como terminado',
    'Marked done — the office will confirm and close it.': 'Marcado como terminado; la oficina lo confirma y lo cierra.',
    '✓ Marked done — waiting for the office to confirm and close it.': '✓ Marcado como terminado; esperando que la oficina lo confirme y lo cierre.',
    '✓ You marked this as done — waiting for the office to confirm and close it.': '✓ Marcaste esto como terminado; esperando que la oficina lo confirme y lo cierre.',
    'Update Services': 'Actualizar servicios',
    'Report: Unit Not Ready': 'Reportar: unidad no lista',
    'Why is the unit not ready?': '¿Por qué no está lista la unidad?',
    'Reported. Our office will review it.': 'Reportado. La oficina lo va a revisar.',
    'Send to Office': 'Enviar a la oficina',
    'Send to office': 'Enviar a la oficina',
    'Sent to the office for review.': 'Enviado a la oficina para revisión.',
    'Sent to the office. Wait for approval before doing it.': 'Enviado a la oficina. Espera la aprobación antes de hacerlo.',
    'This goes to the office for review — the client won\'t see it until GS Solutions sends it.': 'Esto va a la oficina para revisión; el cliente no lo ve hasta que GS Solutions se lo mande.',
    'Remove service': 'Quitar servicio',
    'Confirm Remove': 'Confirmar quitar',
    'Please add a note.': 'Agrega una nota.',
    'Please add a note explaining why.': 'Agrega una nota explicando por qué.',
    'Please add a short note explaining why.': 'Agrega una nota corta explicando por qué.',
    'Speak instead of typing': 'Dictar en vez de escribir',
    '💡 On iPhone: tap the microphone icon on your keyboard to dictate this note.': '💡 En iPhone: toca el micrófono del teclado para dictar la nota.',
    'Search the catalog...': 'Buscar en el catálogo...',
    'Search the catalog…': 'Buscar en el catálogo…',
    'No matching services.': 'No hay servicios que coincidan.',
    'No changes yet.': 'Todavía no hay cambios.',
    'An order needs at least one service — remove fewer, or add one before sending.': 'Una orden necesita al menos un servicio. Quita menos, o agrega uno antes de enviar.',
    'The client asked for something not on my list': 'El cliente pidió algo que no está en mi lista',
    'What did the client ask for?': '¿Qué pidió el cliente?',
    'A change for this visit is already waiting on the office.': 'Ya hay un cambio para esta visita esperando a la oficina.',
    'e.g. Clean the 2nd floor conference room': 'ej. Limpiar la sala de juntas del 2º piso',
    'e.g. Client confirmed this area does not need service this visit': 'ej. El cliente confirmó que esta área no necesita servicio esta visita',
    'Could not open the camera — check that you gave permission, then reload this page.': 'No se pudo abrir la cámara. Revisa que diste permiso y recarga la página.',
    'Could not read that file — please try again.': 'No se pudo leer el archivo. Intenta de nuevo.',
    'Camera': 'Cámara',
    '0 / 10 photos': '0 / 10 fotos',

    /* --- documentos --- */
    'Docs': 'Documentos',
    'Documents from your orders (PDF, Word, text). The office and the client add them.': 'Documentos de tus órdenes (PDF, Word, texto). Los suben la oficina y el cliente.',
    'No documents yet.': 'Todavía no hay documentos.',
    'No documents match that search.': 'Ningún documento coincide con la búsqueda.',
    'Search by order, client or file name…': 'Buscar por orden, cliente o nombre de archivo…',
    'View': 'Ver',
    'Download': 'Descargar',
    'Opening…': 'Abriendo…',
    "This file can't be shown here.": 'Este archivo no se puede mostrar aquí.',
    'Use Download to open it on your device.': 'Usa Descargar para abrirlo en tu teléfono.',
    'GS Solutions': 'GS Solutions',

    /* --- inspeccion --- */
    'Inspection': 'Inspección',
    '📷 Take inspection photos': '📷 Tomar fotos de inspección',
    'What did you find?': '¿Qué encontraste?',
    'Notes about the visit (the client can see these)…': 'Notas de la visita (el cliente las puede ver)…',
    'Who should do the work?': '¿Quién debe hacer el trabajo?',
    'No crew available in your department.': 'No hay personal disponible en tu departamento.',
    '✓ Inspection done': '✓ Inspección terminada',
    'Edit service changes': 'Editar cambios de servicios',
    'Saved with this inspection — the office reviews it when you tap Inspection done.': 'Se guarda con esta inspección; la oficina lo revisa cuando toques Inspección terminada.',
    'Changes saved. They go to the office when you finish the inspection.': 'Cambios guardados. Se mandan a la oficina cuando termines la inspección.',
    'Finish this inspection? The office will review it before the work is scheduled.': '¿Terminar esta inspección? La oficina la revisa antes de programar el trabajo.',
    'Inspection sent to the office.': 'Inspección enviada a la oficina.',
    'Inspection sent. The office will review your service changes.': 'Inspección enviada. La oficina va a revisar tus cambios de servicios.',

    /* --- recurrentes / historial / galeria --- */
    'Fixed weekly jobs assigned to you — these don\'t have a due date, they repeat every week.': 'Trabajos fijos semanales asignados a ti; no tienen fecha límite, se repiten cada semana.',
    'Fixed weekly jobs in your department — these don\'t have a due date, they repeat every week.': 'Trabajos fijos semanales de tu departamento; no tienen fecha límite, se repiten cada semana.',
    'No recurring jobs coming up in the next 3 days.': 'No hay trabajos recurrentes en los próximos 3 días.',
    'No recurring jobs in your department right now.': 'Ahorita no hay trabajos recurrentes en tu departamento.',
    'Orders you\'ve already worked on, with their full status history.': 'Órdenes en las que ya trabajaste, con todo su historial.',
    'Orders your department has already worked on, with their full status history.': 'Órdenes en las que ya trabajó tu departamento, con todo su historial.',
    'No completed or cancelled orders yet.': 'Todavía no hay órdenes completadas o canceladas.',
    'Photos you\'ve taken, grouped by order.': 'Tus fotos, agrupadas por orden.',
    'Photos taken across your department, grouped by order.': 'Fotos de tu departamento, agrupadas por orden.',
    'No photos yet.': 'Todavía no hay fotos.',
    'Photos': 'Fotos',
    'Scheduled Services': 'Servicios programados',
    'Inspection · before': 'Inspección · antes',
    'Work · after': 'Trabajo · después',
    'Inspection photos · before': 'Fotos de inspección · antes',

    /* --- Mapa del lugar + drive mode (CFO 14/11/2026, tech-site.js) --- */
    'Go': 'Ir',
    'Map': 'Mapa',
    'Next': 'Siguiente',
    'Arrival is marked on its own when you get there.': 'La llegada se marca sola cuando llegues.',
    'This order has no building on the map: arrival counts anywhere on the property.': 'Esta orden no tiene edificio en el mapa: la llegada cuenta en cualquier parte de la propiedad.',
    'Finding your location…': 'Buscando tu ubicación…',
    'Location is off': 'La ubicación está apagada',
    'Arrival is marked with your punch, opening the app or your first photo.': 'La llegada se marca con tu ponche, al abrir la app o con tu primera foto.',
    'No map for this place yet': 'Todavía no hay mapa de este lugar',
    'On site': 'En el lugar',
    'Take the before photos': 'Toma las fotos de antes',
    'Welcome back — tracking again': 'Bienvenido de vuelta — ubicando otra vez',
    'Screen stays on · keep the app open': 'La pantalla se queda prendida · deja la app abierta',
    'Keep the app open': 'Deja la app abierta',
    'On': 'En',
    'Head': 'Ve hacia el',
    'North': 'Norte', 'North-east': 'Noreste', 'East': 'Este', 'South-east': 'Sureste', 'South': 'Sur', 'South-west': 'Suroeste', 'West': 'Oeste', 'North-west': 'Noroeste',
    'Parking': 'Estacionamiento',
    'Entrance': 'Entrada'
  };

  /* Frases con numeros o nombres pegados. */
  var SITE_DIR = { 'north': 'norte', 'north-east': 'noreste', 'east': 'este', 'south-east': 'sureste', 'south': 'sur', 'south-west': 'suroeste', 'west': 'oeste', 'north-west': 'noroeste' };
  var PATTERNS = [
    /* Mapa del lugar + drive mode (CFO 14/11/2026, tech-site.js). */
    [/^Building (.+) is (.+) (north|north-east|east|south-east|south|south-west|west|north-west)$/, function (m, n, d, w) { return 'El edificio ' + n + ' está a ' + d + ' al ' + SITE_DIR[w]; }],
    [/^The property is (.+) (north|north-east|east|south-east|south|south-west|west|north-west)$/, function (m, d, w) { return 'La propiedad está a ' + d + ' al ' + SITE_DIR[w]; }],
    [/^Almost there — Building (.+)$/, 'Ya casi — edificio $1'],
    [/^Almost there — The property$/, 'Ya casi — la propiedad'],
    [/^You're at Building (.+) — arrival marked (.+)$/, 'Estás en el edificio $1 — llegada marcada $2'],
    [/^You're at the property — arrival marked (.+)$/, 'Estás en la propiedad — llegada marcada $1'],
    [/^Welcome back — you're at Building (.+)$/, 'Bienvenido de vuelta — estás en el edificio $1'],
    [/^Welcome back — you're at The property$/, 'Bienvenido de vuelta — estás en la propiedad'],
    [/^Arrival marked (.+)$/, 'Llegada marcada $1'],
    [/^This is Building (.+)\.$/, 'Este es el edificio $1.'],
    [/^Your unit is in Building (.+) →$/, 'Tu unidad está en el edificio $1 →'],
    [/^Arrived (\d{1,2}:\d{2} [AP]M) · (.+) on site$/, 'Llegada $1 · $2 en el lugar'],
    [/^Arrived (\d{1,2}:\d{2} [AP]M)$/, 'Llegada $1'],
    [/^Left site (\d{1,2}:\d{2} [AP]M)(.*)$/, 'Salida $1$2'],
    [/^Last seen (\d{1,2}:\d{2} [AP]M)(.*)$/, 'Visto por última vez $1$2'],
    /* Paquetes y conteo del closet (14/10/2026). */
    [/^Your kit: (.+)$/, 'Tu paquete: $1'],
    [/^Picked up (.+)$/, 'Recogido $1'],
    [/^(.+) · left by your supervisor today (.+)$/, '$1 · lo dejó tu supervisor hoy $2'],
    [/^(.+) · left by your supervisor yesterday (.+)$/, '$1 · lo dejó tu supervisor ayer $2'],
    [/^(.+) · left by your supervisor (.+)$/, '$1 · lo dejó tu supervisor el $2'],
    [/^Last count: (.+?)\.?$/, 'Último conteo: $1'],
    [/^Count · (.+)$/, 'Conteo · $1'],
    [/^Closet count · (.+)$/, 'Conteo del clóset · $1'],
    [/^Low · keep (\d+)$/, 'Bajo · mínimo $1'],
    [/^keep (\d+)$/, 'mínimo $1'],
    [/^Today and tomorrow, (.+)$/, 'Hoy y mañana, $1'],
    [/^Count saved\. (\d+) items? low: they go to the warehouse restock list\.$/, 'Conteo guardado. $1 bajo(s): pasan a la lista de reponer de bodega.'],
    [/^Offline\. Showing your orders from (.+)\. What you do is saved and sent when you have signal\.$/, 'Sin señal. Tus órdenes de las $1. Lo que hagas se guarda y se manda cuando haya señal.'],
    [/^In (\d+) days$/, 'En $1 días'],
    [/^([\d.]+)h \/ visit$/, '$1 h / visita'],
    /* 27/09/2026: el Done de una persona = un solo renglon en el historial */
    [/^Work completed · (.+) · (\d+) services$/, 'Trabajo terminado · $1 · $2 servicios'],
    [/^Work completed · (\d+) services · (\d+) people$/, 'Trabajo terminado · $1 servicios · $2 personas'],
    [/^ finished their work(.*)$/, ' terminó su trabajo$1'],
    [/^✓ (.+) marked it done — waiting for the office to confirm\.$/, '✓ $1 lo marcó como terminado; esperando a que la oficina lo confirme.'],
    [/^✓ On site · (.+)$/, '✓ En el lugar · $1'],
    /* "Assigned: <nombre>" del encabezado de la tarjeta (gsocd-shared order-card-header), CFO 15/11/2026 */
    [/^Assigned: (.+)$/, function (m, n) { return 'Asignada a: ' + n; }],
    [/^(\d+) services?$/, function (m, n) { return n + (n === '1' ? ' servicio' : ' servicios'); }],
    [/^(\d+) photos?$/, function (m, n) { return n + (n === '1' ? ' foto' : ' fotos'); }],
    [/^Not scheduled yet · (\d+) services?$/, function (m, n) { return 'Sin programar · ' + n + (n === '1' ? ' servicio' : ' servicios'); }],
    [/^Service changes saved \((\d+) services\)\. They go to the office when you finish the inspection\.$/, 'Cambios de servicios guardados ($1 servicios). Se mandan a la oficina cuando termines la inspección.'],
    [/^Could not (send the inspection|send this update|send it|send the report|save that|mark this done|mark this service done|mark this order Completed): (.*)$/, function (m, what, err) {
      var map = { 'send the inspection': 'enviar la inspección', 'send this update': 'enviar este cambio', 'send it': 'enviarlo', 'send the report': 'enviar el reporte',
        'save that': 'guardar', 'mark this done': 'marcar como terminado', 'mark this service done': 'marcar el servicio como terminado', 'mark this order Completed': 'marcar la orden como completada' };
      return 'No se pudo ' + (map[what] || what) + ': ' + err;
    }],
    [/^Could not open this file: (.*)$/, 'No se pudo abrir el archivo: $1'],
    /* Aviso de lugar listo (gsocd-shared order-badges.ready, 27/09/2026).
       Van antes de "Unit ..." para que no salga "Unidad ready". */
    [/^(Unit|Materials|Site) ready now — since (.+)$/, function (m, n, w) { return { Unit: 'Unidad lista', Materials: 'Materiales listos', Site: 'Lugar listo' }[n] + ' desde ' + w; }],
    [/^(Unit|Materials|Site) ready — (.+)$/, function (m, n, w) { return { Unit: 'Unidad lista', Materials: 'Materiales listos', Site: 'Lugar listo' }[n] + ' — ' + w; }],
    [/^Not ready — client said(?: for (.+))?$/, function (m, d) { return 'No está listo — dijo el cliente' + (d ? ' para el ' + d : ''); }],
    [/^Ready — confirmed(?: for (.+))?$/, function (m, d) { return 'Listo — confirmado' + (d ? ' para el ' + d : ''); }],
    [/^Created ([^·]+)$/, function (m, d) { return 'Creada ' + tr(d); }],
    [/^Unit ([^·]+)$/, 'Unidad $1'],
    [/^Building ([^·]+)$/, 'Edificio $1'],
    [/^Bldg ([^·]+)$/, 'Edif. $1'],
    [/^(\d+)\s*bd\s*\/\s*(\d+(?:\.\d)?)\s*ba$/, '$1 rec / $2 baño'],
    [/^Hi, (.+)$/, 'Hola, $1'],
    [/^Inspection ([^·]+)$/, 'Inspección $1'],
    [/^(.+) — Qty: (.+)$/, function (m, a, b) { return tr(a) + ' — Cant.: ' + b; }],
    [/^(.+) — Level (\d)(.*)$/, function (m, a, n, rest) { return tr(a) + ' — Nivel ' + n + tr(rest); }],
    [/^(.+) \(Level (\d)\)$/, function (m, a, n) { return tr(a) + ' (Nivel ' + n + ')'; }],
    [/^(.+) × (\d+)$/, function (m, a, n) { return tr(a) + ' × ' + n; }],
    [/^Qty: (.+)$/, 'Cant.: $1'],
    [/^Level (\d)$/, 'Nivel $1'],
    /* Barrita de fotos y videos (CFO 12/11/2026). */
    [/^(\d+) photos? waiting for signal — will upload automatically\.$/, function (m, n) { return n + (n === '1' ? ' foto esperando señal; se subirá sola.' : ' fotos esperando señal; se subirán solas.'); }],
    [/^(\d+) photos? could not be uploaded — open the order and try again\.$/, function (m, n) { return n + (n === '1' ? ' foto no se pudo subir' : ' fotos no se pudieron subir') + '; abre la orden e inténtalo otra vez.'; }],
    [/^Uploading video… (\d+)%$/, 'Subiendo video… $1%'],
    [/^Uploading (\d+) videos… (\d+)%$/, 'Subiendo $1 videos… $2%'],
    [/^(\d+) videos waiting for signal — will upload automatically\.$/, '$1 videos esperando señal; se subirán solos.'],
    [/^Video could not be uploaded: (.*) Tap here to try again\.$/, function (m, e) { return 'No se pudo subir el video: ' + tr(e) + ' Toca aquí para intentarlo otra vez.'; }],
    [/^(\d+) videos could not be uploaded\. Tap here to try again\.$/, '$1 videos no se pudieron subir. Toca aquí para intentarlo otra vez.'],
    [/^The video could not be uploaded: (.*)$/, function (m, e) { return 'No se pudo subir el video: ' + tr(e); }],
    [/^Upload failed \((\d+)\)\.$/, 'La subida falló ($1).'],
    [/^Uploading video… (\d+)%\. It will be marked as done when it finishes\.$/, 'Subiendo video… $1%. Se marcará como terminado cuando termine.']
  ];
  /* Dias de la semana ("Mon, Wed, Fri") de los recurrentes. */
  var DAYS = { Mon: 'Lun', Tue: 'Mar', Wed: 'Mié', Thu: 'Jue', Fri: 'Vie', Sat: 'Sáb', Sun: 'Dom',
    Monday: 'Lunes', Tuesday: 'Martes', Wednesday: 'Miércoles', Thursday: 'Jueves', Friday: 'Viernes', Saturday: 'Sábado', Sunday: 'Domingo' };
  var DAYS_RE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(\s*,\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday))*$/;
  /* ---- Tech: dia de trabajo (CFO 30/11/2026) ---- */
  ES['Sort: Work day'] = 'Ordenar: día de trabajo';
  ES['Tomorrow'] = 'Mañana';
  ES['Not scheduled yet'] = 'Sin programar';
  ES['Other days'] = 'Otros días';
  ES['on'] = 'el';   /* historial: "Assigned on Nov 27, 3:02 PM" (tech-workday.js) */
  PATTERNS.push(
    /* Historial (gsocd-shared order-history): "by <quien>", "for <cliente>": el nombre se queda igual. */
    [/^by (.+) for (.+)$/, 'por $1 para $2'],
    [/^by (.+)$/, 'por $1'],
    [/^for (.+)$/, 'para $1']
  );
  /* ================= Admin: Approvals, Review, Active, History y la orden abierta (CFO 30/11/2026) =================
     Solo se usan dentro de esas pantallas (GSI18nConfig.scope de admin.html). */
  var ADMIN_ES = {
    'Waiting for Approval': 'Esperando aprobación',
    'New orders. Set supervisor, service window and dates, then approve. Approving creates the order document and sends it to the client.': 'Órdenes nuevas. Pon supervisor, horario y fechas, y luego aprueba. Al aprobar se crea el documento de la orden y se le manda al cliente.',
    'Waiting for Review': 'Esperando revisión',
    'Change requests and cancellation requests from clients. Approving restores services or applies the change; rejecting keeps the order as it was.': 'Solicitudes de cambio y de cancelación de los clientes. Al aprobar se aplica el cambio; al rechazar la orden se queda como estaba.',
    'Approved orders in progress. Click an order to move it forward, or to edit supervisor, notes or services.': 'Órdenes aprobadas en proceso. Haz clic en una orden para avanzarla o para cambiar supervisor, notas o servicios.',
    'Order History': 'Historial de órdenes',
    'Completed and cancelled orders.': 'Órdenes completadas y canceladas.',
    'Photos taken across orders, grouped by order.': 'Fotos de las órdenes, agrupadas por orden.',
    'The next visit coming up for each recurring contract. Set up new contracts in Schedule > Recurring.': 'La siguiente visita de cada contrato recurrente. Los contratos nuevos se arman en Schedule > Recurring.',
    'Search anything: name, order #, address…': 'Buscar: nombre, # de orden, dirección…',
    'All': 'Todas', 'Units': 'Unidades', 'Orders': 'Órdenes',
    'Completed in': 'Completadas en',
    'Last 30 days': 'Últimos 30 días', 'Last 60 days': 'Últimos 60 días', 'Last 6 months': 'Últimos 6 meses', 'Last 12 months': 'Últimos 12 meses', 'All (slower)': 'Todas (más lento)',
    'Filter by division': 'Filtrar por división', 'Filter by status': 'Filtrar por estatus', 'sort': 'ordenar',
    'No orders found in the last 30 days. To find an older one, type its full order or client number (e.g. GS-1053-1005), or change the range.': 'No hay órdenes en los últimos 30 días. Para una más vieja, escribe el número completo de la orden o del cliente (por ejemplo GS-1053-1005) o cambia el rango.',
    'No photos yet on completed orders.': 'Todavía no hay fotos de órdenes completadas.',
    'No photos yet for this order.': 'Todavía no hay fotos de esta orden.',
    /* Tarjetas */
    'Individual units': 'Unidades individuales',
    '+ Add a Unit': '+ Agregar una unidad', 'Add Unit': 'Agregar unidad',
    'New Order': 'Orden nueva', 'Change Request': 'Solicitud de cambio', 'Cancellation Request': 'Solicitud de cancelación',
    'Inspected': 'Inspeccionada', 'Inspecting': 'En inspección', 'Scheduled': 'Programada', 'Working': 'Trabajando', 'Delayed': 'Retrasada',
    'Needs estimate': 'Necesita estimado', 'Overdue': 'Vencida', 'Now Open': 'Abierto ahora', 'Office access needed': 'Se necesita acceso de la oficina',
    '🔒 Password': '🔒 Contraseña', 'Password': 'Contraseña',
    'Not seen yet — just assigned from Scheduling': 'Sin ver todavía — recién asignada desde Scheduling',
    'Email to client': 'Correo al cliente', '(none sent yet)': '(ninguno enviado todavía)',
    'Supervisor': 'Supervisor', 'Technician': 'Técnico', 'Service Window': 'Horario', 'Service Date': 'Fecha del servicio', 'Inspection Date': 'Fecha de inspección',
    'Services Requested': 'Servicios solicitados', 'Order Details': 'Detalle de la orden', 'Order as it stands now': 'La orden como está ahora',
    'When': 'Cuándo', 'Where': 'Dónde', 'Who': 'Quién', 'Entry': 'Entrada', 'Due': 'Límite', 'Unit': 'Unidad',
    'Client': 'Cliente', 'Services': 'Servicios', 'Notes': 'Notas', 'Notes:': 'Notas:', 'Last change': 'Último cambio',
    'Requested by the client': 'Lo pidió el cliente', 'Requested by the office': 'Lo pidió la oficina', 'Created by the client': 'Lo creó el cliente', 'Created by the office': 'Lo creó la oficina',
    'Suggested by the supervisor': 'Lo sugiere el supervisor',
    'Service change suggested on-site by': 'Cambio de servicios sugerido en el lugar por',
    ". The client hasn't seen this yet.": '. El cliente todavía no lo ha visto.',
    'No description was recorded with the request.': 'La solicitud no trae descripción.',
    'The original request row is missing from the history.': 'Falta el renglón de la solicitud original en el historial.',
    'Estimated time': 'Tiempo estimado', 'Added': 'Agregado', 'Removed': 'Quitado',
    'Type of services': 'Tipo de servicios', 'Bedrooms': 'Recámaras', 'Bathrooms': 'Baños', 'Customer PO': 'PO del cliente',
    'Residential': 'Residencial', 'Commercial': 'Comercial',
    /* Botones */
    'Approve': 'Aprobar', 'Reject': 'Rechazar', 'Approve for client': 'Aprobar por el cliente', 'Approve changes and continue': 'Aprobar cambios y seguir',
    'Continue to scheduling': 'Seguir a programar', 'Continue without changes': 'Seguir sin cambios', 'Send to Scheduling': 'Mandar a Scheduling',
    'Send to Tech': 'Mandar al técnico', 'Send to Customer': 'Mandar al cliente', 'Send to client': 'Mandar al cliente', 'Send technician': 'Mandar técnico',
    'Reassign': 'Reasignar', 'Reschedule': 'Reprogramar', 'Cancel Change Request': 'Cancelar la solicitud de cambio', 'Print': 'Imprimir',
    'Update': 'Actualizar', 'Edit': 'Editar', 'Editing': 'Editando', 'Save': 'Guardar', 'Remove': 'Quitar', 'Cancel': 'Cancelar', 'Close': 'Cerrar',
    'Schedule inspection': 'Programar inspección', 'Schedule the work now.': 'Programar el trabajo ahora.', 'Split into its services': 'Separar en sus servicios',
    'Bypass (approval password)': 'Saltar (contraseña de aprobación)', 'Requires the approval password': 'Pide la contraseña de aprobación',
    'Reassign in Scheduling →': 'Reasignar en Scheduling →', 'Gallery →': 'Galería →', 'View Gallery': 'Ver galería',
    'Open the order document': 'Abrir el documento de la orden', 'Upload document': 'Subir documento',
    'Upload document (PDF, Word or text, up to 25 MB)': 'Subir documento (PDF, Word o texto, hasta 25 MB)',
    'Add a photo to this order': 'Agregar una foto a esta orden', 'Pick a date': 'Escoge una fecha', 'Not assigned yet': 'Sin asignar todavía',
    '— Select supervisor —': '— Escoge supervisor —', 'Showing as': 'Se ve como', 'Time window': 'Horario',
    'Search the catalog to add a service': 'Busca en el catálogo para agregar un servicio', 'Search the catalog to add a service…': 'Busca en el catálogo para agregar un servicio…',
    'Note for this service': 'Nota para este servicio', 'No changes to services yet.': 'Todavía no hay cambios de servicios.',
    'Moves it to QuickBooks › Estimates to be quoted': 'La pasa a QuickBooks › Estimates para cotizar',
    'A supervisor visits before the work is scheduled.': 'Un supervisor la visita antes de programar el trabajo.',
    'How should this order start?': '¿Cómo empieza esta orden?', 'Do we need anything from you?': '¿Necesitamos algo de ti?',
    'If something changed, update the services above. Then continue to schedule the work.': 'Si algo cambió, actualiza los servicios de arriba. Después sigue a programar el trabajo.',
    'Sending it lets the tech see the order, saves the order document and emails it to the client.': 'Al mandarla, el técnico ve la orden, se guarda el documento de la orden y se le manda por correo al cliente.',
    'Scheduling assigns who and when — once assigned, this order moves to Active on its own. Bypass is for urgent cases only and needs the approval password.': 'Scheduling asigna quién y cuándo; ya asignada, la orden pasa sola a Active. Saltar es solo para urgencias y pide la contraseña de aprobación.',
    'Reassign applies the change with the same tech, day, and time as before.': 'Reasignar aplica el cambio con el mismo técnico, día y hora de antes.',
    'Approve applies the level change with the same tech, day, and time as before.': 'Aprobar aplica el cambio de nivel con el mismo técnico, día y hora de antes.',
    'Reassign applies the change with the same tech, day, and time as before. Reschedule approves it and sends it back to Scheduling to pick a new tech, day and time.': 'Reasignar aplica el cambio con el mismo técnico, día y hora de antes. Reprogramar lo aprueba y lo regresa a Scheduling para escoger otro técnico, día y hora.',
    'Cancel ends the order for good and needs the approval password. Reject keeps the order alive and returns it to how it was before this was requested.': 'Cancelar termina la orden para siempre y pide la contraseña de aprobación. Rechazar la deja viva y la regresa a como estaba antes de la solicitud.',
    'The client should approve these changes. If they already confirmed by email or phone, you can approve for them.': 'El cliente debe aprobar estos cambios. Si ya confirmó por correo o teléfono, puedes aprobar por él.',
    'How did the client confirm? (required)': '¿Cómo confirmó el cliente? (obligatorio)',
    'e.g. Client confirmed by email on Sep 26': 'p. ej. El cliente confirmó por correo el 26 sep',
    'Notes (required if rejecting)': 'Notas (obligatorias si rechazas)', 'Reason…': 'Motivo…', 'Why?': '¿Por qué?',
    'Why is it delayed? Only our team sees this.': '¿Por qué se retrasa? Solo lo ve nuestro equipo.', 'Only our team sees this.': 'Solo lo ve nuestro equipo.',
    'Only our team sees this. The client never does.': 'Solo lo ve nuestro equipo. El cliente nunca.', 'Internal notes for supervisors': 'Notas internas para supervisores',
    'It will be marked Delayed.': 'Se va a marcar como retrasada.', '— the service date has arrived.': '— ya llegó la fecha del servicio.',
    'Example: The client asked to move it; the crew was full that week': 'Ejemplo: El cliente pidió moverla; el equipo estaba lleno esa semana',
    'e.g. Access keys, materials, special instructions...': 'p. ej. Llaves de acceso, materiales, instrucciones especiales...',
    'Due Date (optional, copies the order if left blank)': 'Fecha límite (opcional; si se deja vacía copia la de la orden)',
    'Entry Date (optional, copies the order if left blank)': 'Fecha de entrada (opcional; si se deja vacía copia la de la orden)',
    'No phone with job alerts on': 'Ningún teléfono con avisos de trabajo',
    'What the technicians see: the standard time plus 15 % for a short break or a slower pace': 'Lo que ven los técnicos: el tiempo estándar más 15 % por un descanso corto o un ritmo más lento',
    'Photo uploaded': 'Foto subida', 'Order created': 'Orden creada', 'Office': 'Oficina',
    /* Mensajes (alert / confirm / avisos) de estas pantallas */
    'Set supervisor, service window and service date before approving.': 'Pon supervisor, horario y fecha del servicio antes de aprobar.',
    'This order needs a supervisor, service window and service date before it can be approved.': 'Esta orden necesita supervisor, horario y fecha del servicio para poder aprobarla.',
    'Please explain why this is not approved.': 'Explica por qué no se aprueba.',
    'Write why the changes were not approved. The client will see it.': 'Escribe por qué no se aprobaron los cambios. El cliente lo va a ver.',
    'Write why the change is being withdrawn.': 'Escribe por qué se retira el cambio.', 'Write how the client confirmed.': 'Escribe cómo confirmó el cliente.',
    'Write what the supervisor found.': 'Escribe lo que encontró el supervisor.', 'Write the answer first.': 'Primero escribe la respuesta.',
    'Send these changes to the client for approval?': '¿Mandar estos cambios al cliente para que los apruebe?',
    'Send this update to the customer for confirmation?': '¿Mandar este cambio al cliente para que lo confirme?',
    'Updates will need approval. Continue?': 'Los cambios van a necesitar aprobación. ¿Seguir?',
    'Remove this order\'s assignment and send it back to the queue?': '¿Quitar la asignación de esta orden y regresarla a la fila?',
    'The tech already sent photos for this order. Are you sure you want to reschedule it?': 'El técnico ya mandó fotos de esta orden. ¿Seguro que la quieres reprogramar?',
    'Cancel the inspection? The order goes back to New Order.': '¿Cancelar la inspección? La orden regresa a Orden nueva.',
    'Approval password to confirm this action:': 'Contraseña de aprobación para confirmar:', 'Incorrect password.': 'Contraseña incorrecta.',
    'Delay reason "Other" needs a note explaining it.': 'El motivo "Other" necesita una nota que lo explique.',
    'That day is after the due date: write why it is delayed.': 'Ese día es después de la fecha límite: escribe por qué se retrasa.',
    'That day already passed.': 'Ese día ya pasó.', 'Pick the supervisor, the date and the time window.': 'Escoge el supervisor, la fecha y el horario.',
    'Pick the ready date and the time we can come in.': 'Escoge la fecha en que está listo y la hora en que podemos entrar.',
    'A removed / not-completed service needs its note filled in before saving.': 'Un servicio quitado o no terminado necesita su nota antes de guardar.',
    'Select at least one service.': 'Escoge al menos un servicio.', 'Select at least one service first.': 'Primero escoge al menos un servicio.',
    'Change the services above first, or choose No.': 'Primero cambia los servicios de arriba, o escoge No.',
    'Saved.': 'Guardado.', 'Deleted.': 'Borrado.', 'Changes discarded.': 'Cambios descartados.', 'Saving… one moment.': 'Guardando… un momento.',
    'Saving the correction…': 'Guardando la corrección…', 'Order not found.': 'No se encontró la orden.', 'Pick an order first.': 'Primero escoge una orden.',
    'Document deleted.': 'Documento borrado.', 'Estimate emailed.': 'Estimado enviado por correo.', 'Updated in QuickBooks.': 'Actualizado en QuickBooks.',
    'Saved. Creating the estimate in QuickBooks…': 'Guardado. Creando el estimado en QuickBooks…',
    'Sent to QuickBooks. See Sent for the numbers.': 'Mandado a QuickBooks. Los números están en Sent.',
    'Create this estimate in QuickBooks now? It waits in QuickBooks › Estimates and becomes an order only when you use "Make it an order".': '¿Crear este estimado en QuickBooks ahora? Espera en QuickBooks › Estimates y se vuelve orden solo cuando usas "Make it an order".',
    'Choose who gets the estimate.': 'Escoge a quién le llega el estimado.', 'Choose who gets the email.': 'Escoge a quién le llega el correo.',
    'Discard the changes you did not save?': '¿Descartar los cambios que no guardaste?', 'Close without saving the changes?': '¿Cerrar sin guardar los cambios?',
    'Fill in the fields in red first.': 'Primero llena los campos en rojo.', 'The file is too big (3 MB max).': 'El archivo es muy grande (máximo 3 MB).',
    'The catalog is still loading, try again in a moment.': 'El catálogo todavía está cargando; inténtalo en un momento.',
    'Split the package into its services on these orders?': '¿Separar el paquete en sus servicios en estas órdenes?',
    'Switched to Mixed — this order now has services from more than one division.': 'Cambió a Mixed: esta orden ya tiene servicios de más de una división.',
    'Pick who does it again — that person is not on the list for these services.': 'Escoge otra vez quién lo hace: esa persona no está en la lista de estos servicios.',
    'With Assign by service, pick the people in the Assign box.': 'Con Assign by service, escoge a la gente en el cuadro Assign.',
    'The system is slow: the order keeps saving in the background. You will see a message when it is created.': 'El sistema está lento: la orden se sigue guardando por detrás. Verás un aviso cuando se cree.',
    'Your choice works now but was not saved for next time.': 'Tu elección funciona ahora, pero no se guardó para la próxima vez.',
    'details': 'detalles', 'January': 'Enero', 'February': 'Febrero', 'March': 'Marzo', 'April': 'Abril', 'May': 'Mayo', 'June': 'Junio', 'July': 'Julio',
    'August': 'Agosto', 'September': 'Septiembre', 'October': 'Octubre', 'November': 'Noviembre', 'December': 'Diciembre',
    'Loading…': 'Cargando…', 'Saving…': 'Guardando…', 'Not saved · Retry': 'No se guardó · Reintentar', 'Retry': 'Reintentar'
  };
  Object.keys(ADMIN_ES).forEach(function (k) { if (!has(ES, k)) ES[k] = ADMIN_ES[k]; });
  /* Barra de pestañas y encabezado de Admin (CFO 30/11/2026: toda la barra, para que no se vea a medias). Developer,
     QuickBooks y Marketing son nombres y se quedan. */
  var NAV_ES = { 'Approvals': 'Aprobaciones', 'Review': 'Revisión', 'Active': 'Activas', 'History': 'Historial', 'Clients': 'Clientes',
    'Warehouse': 'Almacén', 'Gallery': 'Galería', 'Schedule': 'Horario', 'Changelog': 'Novedades', 'Sign out': 'Cerrar sesión',
    'Board': 'Tablero', 'Calendar': 'Calendario', 'Hours': 'Horas', 'Routing': 'Rutas', 'Recurring': 'Recurrentes' };
  ES['Click to edit (original text)'] = 'Haz clic para editar (texto original)';
  if (!has(ES, 'Internal note')) ES['Internal note'] = 'Nota interna';
  /* Chat de la orden (gsocd-shared order-chat, CFO 02/12/2026) y "Note from GS Solutions" del historial. */
  var CHAT_ES = {
    'Order chat': 'Chat de la orden', 'Our team only. The client never sees this chat.': 'Solo nuestro equipo. El cliente nunca ve este chat.',
    '7 days': '7 días', '14 days': '14 días', '21 days': '21 días', 'Yesterday': 'Ayer',
    'Message…': 'Mensaje…', 'Send': 'Enviar', 'Photo': 'Foto', 'Document': 'Documento', 'Photo or document': 'Foto o documento', 'Attach': 'Adjuntar',
    "Messages stay forever: they can't be edited or deleted.": 'Los mensajes se quedan para siempre: no se pueden editar ni borrar.',
    'Seen by': 'Visto por', 'Not yet': 'Aún no', 'nobody yet': 'nadie todavía', 'Who has seen it': 'Quién lo ha visto', 'No messages yet.': 'Todavía no hay mensajes.',
    'Their note when ordering': 'Su nota al pedir', 'Their note about access': 'Su nota sobre el acceso', 'Their reason for the delay': 'Su razón del retraso',
    'Note on the order': 'Nota de la orden', 'Note about access': 'Nota sobre el acceso',
    'Technician': 'Técnico', 'Supervisor': 'Supervisor', 'Sending…': 'Enviando…', 'Not sent · Retry': 'No se envió · Reintentar',
    'Could not load the chat.': 'No se pudo cargar el chat.', 'Send to client': 'Mandar al cliente',
    'The client will see this in their order history.': 'El cliente lo verá en el historial de su orden.',
    'The client will see it in their order history': 'El cliente lo verá en el historial de su orden',
    'Note from GS Solutions': 'Nota de GS Solutions', 'Photo from GS Solutions': 'Foto de GS Solutions',
    'Files cannot be sent from this page.': 'Desde esta pantalla no se pueden mandar archivos.', 'That file is empty.': 'Ese archivo está vacío.',
    'The limit is 25 MB.': 'El límite es de 25 MB.', 'That kind of file cannot be sent.': 'Ese tipo de archivo no se puede mandar.', 'That is not a photo.': 'Eso no es una foto.',
    'Write a message or attach a file.': 'Escribe un mensaje o adjunta un archivo.', 'You are not allowed to send messages to clients.': 'No tienes permiso de mandarle mensajes al cliente.',
    'This client does not get notes from GS Solutions.': 'Este cliente no recibe notas de GS Solutions.', 'It is being sent. Try again in a moment.': 'Se está mandando. Intenta en un momento.'
  };
  Object.keys(CHAT_ES).forEach(function (k) { if (!has(ES, k)) ES[k] = CHAT_ES[k]; });
  var CHAT_WHEN = /^(Today|Yesterday|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}), (\d{1,2}:\d{2} [AP]M)$/;
  PATTERNS.unshift(
    [CHAT_WHEN, function (m, d, t) { return tr(d) + ', ' + tr(t); }],
    [/^(\d+) new$/, function (m, n) { return n + (n === '1' ? ' nuevo' : ' nuevos'); }],
    [/^(\d+) of (\d+)$/, '$1 de $2'],
    [/^Their note on (.+)$/, function (m, x) { return 'Su nota sobre ' + tr(x); }],
    [/^No messages in the last (\d+) days\.$/, 'No hay mensajes en los últimos $1 días.'],
    [/^Show all (\d+)$/, 'Ver los $1'],
    [/^Uploading… (\d+)%$/, 'Subiendo… $1%'],
    [/^Note sent to (.+)$/, 'Nota mandada a $1'],
    [/^Internal note · sent to (.+)$/, 'Nota interna · mandada a $1'],
    [/^Not sent: (.+)$/, function (m, x) { return 'No se mandó: ' + tr(x); }],
    [/^In the client's history · sent by (.+?), ((?:Today|Yesterday|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \w{3} \d{1,2}), \d{1,2}:\d{2} [AP]M)$/, function (m, who, w) { return 'En el historial del cliente · lo mandó ' + who + ', ' + tr(w); }]
  );
  var STATUS_ES = { 'Received': 'Recibida', 'Assigned': 'Asignada', 'Active': 'Activa', 'Completed': 'Completada', 'Cancelled': 'Cancelada', 'Scheduled': 'Programada',
    'Working': 'Trabajando', 'Inspection': 'Inspección', 'Inspected': 'Inspeccionada', 'Delayed': 'Retrasada', 'Change Requested': 'Cambio solicitado',
    'Cancellation Requested': 'Cancelación solicitada', 'Pending Review': 'En revisión', 'New Order': 'Orden nueva' };
  Object.keys(STATUS_ES).forEach(function (k) { if (!has(ES, k)) ES[k] = STATUS_ES[k]; });
  function known(x) { return tr(x) !== x; }
  var LBL = { Date: 'Fecha', Due: 'Límite', Entry: 'Entrada', Window: 'Horario', Done: 'Hecho', 'Estimated time': 'Tiempo estimado', Technicians: 'Técnicos', Next: 'Siguiente' };
  var VERB = { submitted: 'enviada', requested: 'pedida', inspected: 'inspeccionada', created: 'creada', completed: 'completada', cancelled: 'cancelada' };
  PATTERNS.push(
    [/^(submitted|requested|inspected|created|completed|cancelled) ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(?:, \d{4})?(?:, \d{1,2}:\d{2} [AP]M)?)$/, function (m, v, d) { return VERB[v] + ' el ' + tr(d); }],
    [/^(Date|Due|Entry|Window|Done|Estimated time|Technicians|Next): (.+)$/, function (m, l, x) { return LBL[l] + ': ' + tr(x); }],
    [/^Next ((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(?:, \d{4})?)$/, function (m, x) { return 'Siguiente: ' + tr(x); }],
    [/^(\d+) to go$/, 'faltan $1'],
    [/^(\d+) units? awaiting scheduling$/, function (m, n) { return n + (n === '1' ? ' unidad esperando programarse' : ' unidades esperando programarse'); }],
    [/^Scheduled for (.+)$/, function (m, x) { return 'Programada para ' + tr(x); }],
    [/^⚠ After the due date \((.+)\)\.$/, function (m, x) { return '⚠ Después de la fecha límite (' + tr(x) + ').'; }],
    [new RegExp('^(' + 'Mon|Tue|Wed|Thu|Fri|Sat|Sun' + '), (' + 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec' + ') (\\d{1,2}) ·$'), function (m, d, mo, n) { return tr(d + ', ' + mo + ' ' + n) + ' ·'; }],
    [/^Send to ([A-Z][a-zá-ú]+(?: [A-Z][a-zá-ú]+)+)$/, 'Mandar a $1'],
    [/^Remove (.+)$/, function (m, x) { return known(x) ? 'Quitar ' + tr(x) : m; }],
    [/^Note for (.+)$/, function (m, x) { return known(x) ? 'Nota para ' + tr(x) : m; }],
    [/^Update (.+)$/, function (m, x) { return known(x) ? 'Actualizar ' + tr(x) : m; }],
    [/^(.+) \((Supervisor|Employee)\)$/, function (m, n, r) { return n + ' (' + (r === 'Employee' ? 'Empleado' : 'Supervisor') + ')'; }],
    [/^(.+) — Quantity$/, function (m, x) { return tr(x) + ' — Cantidad'; }],
    [/^(.+): \(none\) → Qty: (.+)$/, function (m, x, q) { return tr(x) + ': (nada) → Cant.: ' + q; }],
    [/^Open (.+\.(?:pdf|docx?|txt))$/i, 'Abrir $1'],
    [/^(.+) \(open in Gallery\)$/, '$1 (abrir en la galería)'],
    [/^Service changes proposed by (.+)$/, 'Cambios de servicios propuestos por $1'],
    [/^Service update suggested on-site by (.+)\.$/, 'Cambio de servicios sugerido en el lugar por $1.'],
    [/^Technicians: (.+)$/, 'Técnicos: $1'],
    [/^No orders found in the last (\d+) (days|months)\. To find an older one, type its full order or client number \(e\.g\. (.+)\), or change the range\.$/i, function (m, n, u, ex) {
      return 'No hay órdenes en los últimos ' + n + (/^d/i.test(u) ? ' días' : ' meses') + '. Para una más vieja, escribe el número completo de la orden o del cliente (por ejemplo ' + ex + ') o cambia el rango.'; }],
    [/^(.+) is a package: the order should list the services it includes\.$/, function (m, x) { return tr(x) + ' es un paquete: la orden debe traer los servicios que incluye.'; }],
    /* Avisos armados con varias frases conocidas ("Reassign applies ... before. Reschedule approves ..."): frase por frase. */
    [/^[A-Z][^.]{10,}\.(?: [A-Z][^.]{10,}[.)]?)+$/, function (m) {
      var parts = m.match(/[^.]+\.(?:\s|$)/g) || [];
      var out = parts.map(function (x) { var c = x.trim(); var y = has(ES, c) ? ES[c] : null; return y; });
      return out.every(function (y) { return y; }) ? out.join(' ') : m;
    }],
    /* "Received (7)" en los menus de estatus: el estatus traducido y el numero igual. */
    [/^(.+) \((\d+)\)$/, function (m, x, n) { var y = tr(x); return (y === x ? x : y) + ' (' + n + ')'; }],
    /* "Residential: Drywall Repair" (categoria: servicio), solo si se conoce alguna parte. */
    [/^([A-Z][^:]{2,40}): (.+)$/, function (m, a, b) { return known(a) && known(b) ? tr(a) + ': ' + tr(b) : m; }]
  );

  /* ---- Fechas y horas en ingles que arman las pantallas (Admin no cambia el idioma de Date) ---- */
  var MESES = { Jan: 'ene', Feb: 'feb', Mar: 'mar', Apr: 'abr', May: 'may', Jun: 'jun', Jul: 'jul', Aug: 'ago', Sep: 'sep', Oct: 'oct', Nov: 'nov', Dec: 'dic' };
  var WD = 'Mon|Tue|Wed|Thu|Fri|Sat|Sun', MO = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
  function hm(h, ap) { return h + ' ' + (/^a/i.test(ap) ? 'a.m.' : 'p.m.'); }
  PATTERNS.unshift(
    /* "Mon, Nov 30" -> "Lun 30 nov"; con año "Lun 30 nov 2026" */
    [new RegExp('^(' + WD + '), (' + MO + ') (\\d{1,2})(?:, (\\d{4}))?$'), function (m, d, mo, n, y) { return DAYS[d] + ' ' + n + ' ' + MESES[mo] + (y ? ' ' + y : ''); }],
    /* "Nov 27, 3:02 PM" -> "27 nov, 3:02 p.m." */
    [new RegExp('^(' + MO + ') (\\d{1,2}), (\\d{1,2}:\\d{2}) ([AP]M)$'), function (m, mo, n, h, ap) { return n + ' ' + MESES[mo] + ', ' + hm(h, ap); }],
    /* "Nov 30, 2026" -> "30 nov 2026"; "Nov 30" -> "30 nov" */
    [new RegExp('^(' + MO + ') (\\d{1,2})(?:, (\\d{4}))?$'), function (m, mo, n, y) { return n + ' ' + MESES[mo] + (y ? ' ' + y : ''); }],
    /* "on Nov 27, 3:02 PM" (historial: Assigned on ...) */
    [new RegExp('^on (' + MO + ') (\\d{1,2}), (\\d{1,2}:\\d{2}) ([AP]M)$'), function (m, mo, n, h, ap) { return 'el ' + n + ' ' + MESES[mo] + ', ' + hm(h, ap); }],
    /* "9:00 AM", "9:00 AM – 1:00 PM", "8:00 AM - 11:00 AM", "8:00–11:00 AM" */
    [/^(\d{1,2}:\d{2}) ([AP]M)$/, function (m, h, ap) { return hm(h, ap); }],
    [/^(\d{1,2}:\d{2}) ([AP]M) ([–-]) (\d{1,2}:\d{2}) ([AP]M)$/, function (m, a, ap1, s, b, ap2) { return hm(a, ap1) + ' ' + s + ' ' + hm(b, ap2); }],
    [/^(\d{1,2}:\d{2})([–-])(\d{1,2}:\d{2}) ([AP]M)$/, function (m, a, s, b, ap) { return a + s + hm(b, ap); }],
    [/^Starts (\d{1,2}:\d{2}) ([AP]M)$/, function (m, h, ap) { return 'Empieza ' + hm(h, ap); }],
    /* "TODAY"/"TOMORROW" de la banda del dia */
    [/^(\d+) days? ago$/, function (m, n) { return n === '1' ? 'hace 1 día' : 'hace ' + n + ' días'; }]
  );

  /* Diccionario que llega del servidor (servicios, categorias, areas). */
  var DYN = {};
  try { DYN = (JSON.parse(localStorage.getItem(CFG.termsKey) || 'null') || {}).terms || {}; } catch (e) { DYN = {}; }

  function lang() {
    try { return localStorage.getItem(CFG.key) === 'es' ? 'es' : 'en'; } catch (e) { return 'en'; }
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* Traduccion de una frase (o la misma si no se sabe). */
  function tr(s) {
    if (s == null) return s;
    var str = String(s);
    var lead = str.match(/^\s*/)[0], trail = str.match(/\s*$/)[0];
    var core = str.trim();
    if (!core) return s;
    if (has(ES, core)) return lead + ES[core] + trail;
    if (has(DYN, core)) return lead + DYN[core] + trail;
    if (has(FREE, core)) return lead + FREE[core] + trail;
    /* Viñeta o emoji al principio ("• Hallway Vacuum"): se traduce lo demas. */
    var pre = core.match(/^([•·✓✔→▼▲⬤⚠\-–—]\s+|(?:\p{Extended_Pictographic}️?\s*)+)(.+)$/u);
    if (pre) { var rest = tr(pre[2]); if (rest !== pre[2]) return lead + pre[1] + rest + trail; }
    if (DAYS_RE.test(core)) return lead + core.replace(/[A-Za-z]+/g, function (d) { return DAYS[d] || d; }) + trail;
    for (var i = 0; i < PATTERNS.length; i++) {
      if (PATTERNS[i][0].test(core)) return lead + core.replace(PATTERNS[i][0], PATTERNS[i][1]) + trail;
    }
    /* Lineas armadas con " · " (direccion · edificio · unidad · fecha):
       se traduce cada pedazo por su cuenta. */
    if (core.indexOf(' · ') !== -1) {
      var parts = core.split(' · '), changed = false;
      parts = parts.map(function (x) { var y = tr(x); if (y !== x) changed = true; return y; });
      if (changed) return lead + parts.join(' · ') + trail;
    }
    return s;
  }
  function t(s) { return lang() !== 'es' ? s : tr(s); }

  /* ---- ¿Ya esta en español? ¿Parece ingles? (texto libre) ---- */
  var ES_W = /^(de|la|el|que|y|en|los|las|por|para|con|una|un|se|del|al|es|está|esta|no|lo|le|su|sus|pero|como|más|ya|muy|hay|son|fue|favor|gracias|cuando|donde|también)$/;
  var EN_W = /^(the|and|to|of|for|is|with|on|at|it|this|be|please|was|will|are|from|by|has|have|not|you|we|they|after|before|can|should|if|when|all|an|a|or)$/;
  function looksSpanish(s) {
    var str = String(s || '');
    if (/[áéíóúñ¿¡]/i.test(str)) return true;
    var es = 0, en = 0;
    str.toLowerCase().split(/[^a-záéíóúñü]+/).forEach(function (w) { if (ES_W.test(w)) es++; else if (EN_W.test(w)) en++; });
    return es > en;
  }
  function looksEnglish(s) {
    var str = String(s || '').trim();
    var words = str.split(/\s+/).filter(function (w) { return /[A-Za-z]{2,}/.test(w); });
    if (words.length < 2 || looksSpanish(str)) return false;
    return true;
  }

  /* ---- Texto libre (notas): cola, una peticion por tanda ---- */
  var FREE = {}, FREE_ASKED = {}, freeQ = [], freeTimer = null, freeDown = 0;
  var FREE_MAX = 800;
  (function () {
    if (!CFG.free || !CFG.free.cacheKey) return;
    try { FREE = JSON.parse(localStorage.getItem(CFG.free.cacheKey) || '{}') || {}; } catch (e) { FREE = {}; }
  })();
  function freeSave() {
    if (!CFG.free || !CFG.free.cacheKey) return;
    try {
      var keys = Object.keys(FREE);
      if (keys.length > FREE_MAX) keys.slice(0, keys.length - FREE_MAX).forEach(function (k) { delete FREE[k]; });
      localStorage.setItem(CFG.free.cacheKey, JSON.stringify(FREE));
    } catch (e) {}
  }
  function freeQueue(node, core) {
    if (FREE_ASKED[core] || Date.now() < freeDown) return;
    freeQ.push({ node: node, core: core });
    if (!freeTimer) freeTimer = setTimeout(freeFlush, 250);
  }
  function freeFlush() {
    freeTimer = null;
    var batch = freeQ.splice(0, freeQ.length);
    var texts = [];
    batch.forEach(function (b) { if (!FREE_ASKED[b.core]) { FREE_ASKED[b.core] = 1; texts.push(b.core); } });
    if (!texts.length) return;
    var chunks = [];
    for (var i = 0; i < texts.length; i += 40) chunks.push(texts.slice(i, i + 40));
    chunks.forEach(function (chunk) {
      Promise.resolve().then(function () { return CFG.free.fetch(chunk); }).then(function (d) {
        var map = (d && d.map) || {};
        chunk.forEach(function (k) { if (typeof map[k] === 'string' && map[k]) FREE[k] = map[k]; else delete FREE_ASKED[k]; });
        freeSave();
        batch.forEach(function (b) { if (FREE[b.core] && b.node && b.node.isConnected) translateText(b.node); });
        notesRefreshAll();
      }, function () {
        /* Google o el servidor no contestan: se queda en ingles y no se vuelve a pedir en 2 min. */
        chunk.forEach(function (k) { delete FREE_ASKED[k]; });
        freeDown = Date.now() + 2 * 60 * 1000;
      });
    });
  }

  /* ---- Pintar ---- */
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, CODE: 1, NOSCRIPT: 1 };
  function elOf(n) { return n && (n.nodeType === 1 ? n : n.parentElement); }
  function inScope(n) {
    if (!CFG.scope) return true;
    var el = elOf(n);
    if (!el || !el.closest) return false;
    if (el.closest(CFG.scope)) return true;
    return !!(CFG.scopeWhen && el.closest(CFG.scopeWhen.selector) && CFG.scopeWhen.when());
  }
  function translateTree(rootNode) {
    if (lang() !== 'es' || !rootNode) return;
    if (CFG.scope && !inScope(rootNode)) {
      if (rootNode.nodeType === 1 && rootNode.querySelectorAll) {
        var inner = rootNode.querySelectorAll(CFG.scope + (CFG.scopeWhen && CFG.scopeWhen.when() ? ', ' + CFG.scopeWhen.selector : ''));
        for (var i = 0; i < inner.length; i++) if (!inScope(inner[i].parentElement)) walk(inner[i]);
      }
      return;
    }
    walk(rootNode);
  }
  function walk(rootNode) {
    if (rootNode.nodeType === 3) { translateText(rootNode); return; }
    if (rootNode.nodeType !== 1 || (rootNode.hasAttribute && rootNode.hasAttribute('data-no-i18n'))) return;
    if (rootNode.closest && rootNode.closest('[data-no-i18n]')) return;
    translateAttrs(rootNode);
    if (rootNode.tagName === 'SELECT') { translateOptions(rootNode); return; }
    if (rootNode.tagName === 'TEXTAREA') { noteBox(rootNode); return; }
    if (SKIP[rootNode.tagName]) return;
    var walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: function (n) {
        if (n.nodeType === 1) {
          if (n.hasAttribute('data-no-i18n')) return NodeFilter.FILTER_REJECT;
          translateAttrs(n);
          if (n.tagName === 'SELECT') { translateOptions(n); return NodeFilter.FILTER_REJECT; }
          if (n.tagName === 'TEXTAREA') { noteBox(n); return NodeFilter.FILTER_REJECT; }
          return SKIP[n.tagName] ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var node;
    while ((node = walker.nextNode())) translateText(node);
  }
  /* Menus: solo el texto de las opciones con value (el value no cambia). */
  function translateOptions(sel) {
    for (var i = 0; i < sel.options.length; i++) {
      var o = sel.options[i];
      if (!o.hasAttribute('value')) continue;
      var cur = o.text, src = (o.__gsOut !== undefined && cur === o.__gsOut) ? o.__gsEn : cur;
      var next = tr(src);
      if (next !== cur) { o.__gsEn = src; o.__gsOut = next; o.text = next; }
    }
  }
  /* Se guarda el ingles de cada texto: cuando llega el diccionario del
     servidor se vuelve a traducir desde el original. */
  function translateText(node) {
    var cur = node.nodeValue;
    var src = (node.__gsOut !== undefined && cur === node.__gsOut) ? node.__gsEn : cur;
    var navEl = CFG.nav && node.parentElement && node.parentElement.closest && node.parentElement.closest(CFG.nav);
    var core0 = String(src || '').trim();
    var next = navEl && has(NAV_ES, core0) ? String(src).replace(core0, NAV_ES[core0]) : tr(src);
    if (next !== cur) { node.__gsEn = src; node.__gsOut = next; node.nodeValue = next; return; }
    if (next === src && CFG.free && CFG.free.fetch) {
      var core = String(src || '').trim(), el = node.parentElement;
      if (core && el && el.closest && el.closest(CFG.free.selector) && looksEnglish(core) && !has(FREE, core)) freeQueue(node, core);
    }
  }
  /* ---- Notas en un cuadro de texto: español de solo lectura encima, el original al editar ---- */
  function noteTranslation(core) {
    if (!core) return null;
    var t1 = tr(core);
    if (t1 !== core) return t1;
    if (has(FREE, core)) return FREE[core] !== core ? FREE[core] : null;
    if (CFG.free && CFG.free.fetch && looksEnglish(core)) freeQueue(null, core);
    return null;
  }
  function noteShow(ta, on) {
    var ro = ta.__gsRo;
    if (!ro) return;
    ro.hidden = !on;
    if (on) { if (ta.__gsDisp === undefined) ta.__gsDisp = ta.style.display; ta.style.display = 'none'; }
    else if (ta.__gsDisp !== undefined) { ta.style.display = ta.__gsDisp; }
  }
  function noteRefresh(ta) {
    if (!ta.__gsRo || ta.__gsEditing || !ta.isConnected) return;
    /* Solo lo que llego del servidor (defaultValue); lo que la persona escribe no se toca. */
    var src = ta.value, es = src === ta.defaultValue ? noteTranslation(String(src || '').trim()) : null;
    if (es) { ta.__gsRoSrc = src; ta.__gsRo.textContent = es; noteShow(ta, true); }
    else { ta.__gsRoSrc = null; noteShow(ta, false); }
  }
  function noteEdit(ta) {
    ta.__gsEditing = true;
    noteShow(ta, false);
    try { ta.focus(); } catch (e) {}
  }
  function noteBox(ta) {
    if (!CFG.editNotes || lang() !== 'es' || ta.__gsRo || !ta.matches || !ta.matches(CFG.editNotes) || !inScope(ta)) { if (ta.__gsRo) noteRefresh(ta); return; }
    var ro = document.createElement('div');
    ro.className = 'gs-i18n-ro';
    ro.hidden = true;
    ro.tabIndex = 0;
    ro.setAttribute('data-no-i18n', '');
    ro.setAttribute('role', 'button');
    ro.title = tr('Click to edit (original text)');
    try {
      var cs = getComputedStyle(ta);
      ['fontFamily', 'fontSize', 'lineHeight', 'padding', 'border', 'borderRadius', 'background', 'color'].forEach(function (k) { if (cs[k]) ro.style[k] = cs[k]; });
    } catch (e) {}
    ro.addEventListener('click', function () { noteEdit(ta); });
    ro.addEventListener('focus', function () { noteEdit(ta); });
    ta.addEventListener('focus', function () { ta.__gsEditing = true; noteShow(ta, false); });
    /* Al salir: despues de lo que haga la pagina (su onblur guarda el ORIGINAL o lo que se escribio). */
    ta.addEventListener('blur', function () {
      setTimeout(function () { ta.__gsEditing = false; if (document.activeElement !== ta && ta.value === ta.__gsRoSrc) noteRefresh(ta); }, 0);
    });
    ta.parentNode.insertBefore(ro, ta);
    ta.__gsRo = ro;
    noteStyle();
    noteRefresh(ta);
  }
  function notesRefreshAll() {
    if (!CFG.editNotes || typeof document === 'undefined') return;
    var list = document.querySelectorAll(CFG.editNotes);
    for (var i = 0; i < list.length; i++) { if (list[i].__gsRo) noteRefresh(list[i]); else noteBox(list[i]); }
  }
  function noteStyle() {
    if (document.getElementById('gs-i18n-ro-style')) return;
    var st = document.createElement('style');
    st.id = 'gs-i18n-ro-style';
    st.textContent = '.gs-i18n-ro{display:block;box-sizing:border-box;width:100%;min-height:3.2em;white-space:pre-wrap;word-break:break-word;cursor:text;text-align:left}.gs-i18n-ro[hidden]{display:none}';
    document.head.appendChild(st);
  }

  function translateAttrs(el) {
    ['placeholder', 'title', 'aria-label'].forEach(function (a) {
      if (el.hasAttribute && el.hasAttribute(a)) {
        var v = el.getAttribute(a), nv = tr(v);
        if (nv !== v) el.setAttribute(a, nv);
      }
    });
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) {
      var bv = tr(el.value); if (bv !== el.value) el.value = bv;
    }
  }

  /* Pide el diccionario al servidor (solo en ESP y con sesion). Lo
     guardado se usa luego luego; se refresca cada 30 min. */
  function loadTerms() {
    var cached = null;
    try { cached = JSON.parse(localStorage.getItem(CFG.termsKey) || 'null'); } catch (e) {}
    if (cached && cached.at && Date.now() - cached.at < 30 * 60 * 1000 && !cached.missing) return;
    if (!CFG.hasSession() || typeof fetch === 'undefined') return;
    Promise.resolve().then(CFG.fetchTerms)
      .then(function (d) {
        if (!d || !d.terms) return;
        DYN = d.terms;
        try { localStorage.setItem(CFG.termsKey, JSON.stringify({ at: Date.now(), terms: DYN, missing: d.missing || 0 })); } catch (e) {}
        translateTree(document.body);
      })
      .catch(function () {});
  }

  /* Fechas (Tech): las pantallas piden 'en-US'; en ESP se cambia a 'es-MX'. */
  if (CFG.patchDates && typeof Date !== 'undefined') {
    ['toLocaleDateString', 'toLocaleTimeString', 'toLocaleString'].forEach(function (fn) {
      var orig = Date.prototype[fn];
      Date.prototype[fn] = function (loc, opts) {
        if (lang() === 'es' && (!loc || loc === 'en-US' || loc === 'en')) loc = 'es-MX';
        return orig.call(this, loc, opts);
      };
    });
  }

  var started = false;
  function start() {
    if (started || lang() !== 'es' || typeof document === 'undefined') return;
    started = true;
    document.documentElement.lang = 'es';
    loadTerms();
    translateTree(document.body);
    if (document.title && !CFG.scope) document.title = tr(document.title);
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        if (m.type === 'characterData') { if (inScope(m.target)) translateTree(m.target); }
        else if (m.type === 'attributes') { if (inScope(m.target)) translateAttrs(m.target); }
        else { m.addedNodes.forEach(translateTree); if (m.target && m.target.tagName === 'TEXTAREA') noteBox(m.target); }
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
    /* El value de un cuadro cambia sin avisar (la pagina lo llena despues): se revisa cada 1.5 s. */
    if (CFG.editNotes) setInterval(notesRefreshAll, 1500);
  }

  /* alert/confirm/prompt tambien en español (en Admin solo en las pantallas que se traducen). */
  ['alert', 'confirm', 'prompt'].forEach(function (fn) {
    var orig = root[fn];
    if (!orig) return;
    root[fn] = function (msg) {
      var args = Array.prototype.slice.call(arguments);
      if (lang() === 'es' && CFG.dialogs()) args[0] = tr(msg);
      return orig.apply(root, args);
    };
  });

  /* Selector ENG | ESP. mountToggle(el, before): lo pone al final de el (o antes de before). */
  function mountToggle(el, before) {
    if (!el || el.querySelector('.gs-lang')) return;
    var cur = lang();
    var wrap = document.createElement('span');
    wrap.className = 'gs-lang';
    wrap.setAttribute('data-no-i18n', '');
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Language');
    wrap.innerHTML = '<button type="button" data-l="en"' + (cur === 'en' ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>ENG</button>' +
      '<button type="button" data-l="es"' + (cur === 'es' ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>ESP</button>';
    wrap.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-l]');
      if (!b || b.getAttribute('data-l') === lang() || wrap.__busy) return;
      wrap.__busy = true;
      setLang(b.getAttribute('data-l'), true);
    });
    if (before && before.parentNode === el) el.insertBefore(wrap, before); else el.appendChild(wrap);
    if (!document.getElementById('gs-lang-style')) {
      var st = document.createElement('style');
      st.id = 'gs-lang-style';
      st.textContent = '.gs-lang{display:inline-flex;gap:2px;margin:0 8px;padding:2px;border:1px solid rgba(140,111,42,.45);border-radius:99px;vertical-align:middle}' +
        '.gs-lang button{all:unset;cursor:pointer;font:600 11px/1 Inter,sans-serif;letter-spacing:.06em;padding:5px 9px;border-radius:99px;color:inherit;opacity:.7}' +
        '.gs-lang button.on{background:#C9A84C;color:#fff;opacity:1}' +
        '.gs-lang button:focus-visible{outline:2px solid #C9A84C;outline-offset:1px}';
      document.head.appendChild(st);
    }
  }

  /* save=true: tambien lo guarda en la cuenta de la persona (si se puede). Despues recarga. */
  function setLang(l, save) {
    l = l === 'es' ? 'es' : 'en';
    try { localStorage.setItem(CFG.key, l); } catch (e) {}
    try { CFG.onSetLang(l); } catch (e) {}
    var done = function () { location.reload(); };
    if (save && typeof fetch !== 'undefined') {
      var timer = setTimeout(done, 4000);
      Promise.resolve().then(function () { return CFG.save(l); }).then(function () { clearTimeout(timer); done(); }, function () { clearTimeout(timer); done(); });
    } else done();
  }

  /* El idioma guardado en la cuenta gana sobre el del navegador. true = cambio (hay que recargar). */
  function adoptFromSession(who) {
    var l = who && (who.language === 'es' || who.language === 'en') ? who.language : null;
    if (!l) return false;
    if (l === lang()) return false;
    try { localStorage.setItem(CFG.key, l); } catch (e) {}
    return true;
  }

  root.GSI18n = {
    __shared: true, t: t, lang: lang, setLang: setLang, mountToggle: mountToggle, translateTree: translateTree, adoptFromSession: adoptFromSession,
    ES: ES, terms: function () { return DYN; }, looksSpanish: looksSpanish, looksEnglish: looksEnglish, tr: tr
  };
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : this);
