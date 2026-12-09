/* ============================================================
   lib/holiday-note.js -- una visita recurrente quitada o movida por un dia
   festivo (CFO 09/12/2026: "que en ese dia diga confirmado por el customer
   ... que quede en gris"). La marca vive en la nota interna de la orden
   (Orders.InternalNotes, nunca le llega al cliente), en un renglon que empieza
   con "Holiday:":

     Holiday: Christmas Eve (Thu 12/24) - no service, confirmed with the customer (...)
     Holiday: moved from Fri 12/25 to Wed 12/23 (Christmas Day (Fri 12/25)), confirmed with the customer (...)

   parse(nota, diaDeLaVisita 'YYYY-MM-DD') ->
     null | { kind: 'off' | 'moved', name, from, to, confirmed }
       off:   la visita de ese dia no va (from = to = el dia de la visita).
       moved: la visita se paso de `from` a `to` (to = el dia de la visita).
     Las fechas de la nota no traen ano: se toma el ano mas cercano al dia de la visita.
   Textos para la pantalla (en ingles):
     offText(h)   "Christmas Day · No service · Confirmed by the customer"
     awayText(h)  "Christmas Day · Moved to Wed, Dec 23 · Confirmed by the customer"  (el dia original)
     hereText(h)  "Moved here from Fri, Dec 25 (Christmas Day) · Confirmed by the customer"  (el dia nuevo)
============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GSHolidayNote = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LINE = /(?:^|\n)[ \t]*Holiday:[ \t]*([^\n]*)/i;
  var MOVED = /^moved from [A-Za-z]{3,9}\.?\s+(\d{1,2})\/(\d{1,2})\s+to\s+[A-Za-z]{3,9}\.?\s+(\d{1,2})\/(\d{1,2})\s*(?:\((.*?)\s*(?:\([A-Za-z]{3,9}\.?\s+\d{1,2}\/\d{1,2}\))?\))?/i;
  var OFF = /^(.*?)\s*\([A-Za-z]{3,9}\.?\s+(\d{1,2})\/(\d{1,2})\)\s*-\s*no service/i;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  /* mes/dia sin ano -> 'YYYY-MM-DD' en el ano mas cercano a near ('YYYY-MM-DD'). */
  function nearDate(m, d, near) {
    var y = Number(String(near).slice(0, 4));
    if (!y || m < 1 || m > 12 || d < 1 || d > 31) return '';
    var best = '', gap = Infinity;
    [y - 1, y, y + 1].forEach(function (yy) {
      var iso = yy + '-' + pad(m) + '-' + pad(d);
      var g = Math.abs(Date.parse(iso + 'T12:00:00Z') - Date.parse(near + 'T12:00:00Z'));
      if (!isNaN(g) && g < gap) { gap = g; best = iso; }
    });
    return best;
  }
  function cap(s) { s = String(s || '').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Holiday'; }

  function parse(note, visitDay) {
    var m = String(note || '').match(LINE);
    var day = String(visitDay || '').slice(0, 10);
    if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    var body = m[1].trim();
    var confirmed = /confirmed (?:with|by) the (?:customer|client)/i.test(body);
    var mv = body.match(MOVED);
    if (mv) {
      var to = nearDate(Number(mv[3]), Number(mv[4]), day) || day;
      var from = nearDate(Number(mv[1]), Number(mv[2]), to);
      if (!from || from === to) return null;
      return { kind: 'moved', name: cap(mv[5] || 'Holiday'), from: from, to: to, confirmed: confirmed };
    }
    var off = body.match(OFF);
    if (off) return { kind: 'off', name: cap(off[1]), from: day, to: day, confirmed: confirmed };
    return null;
  }

  /* 'YYYY-MM-DD' -> "Wed, Dec 23" */
  function short(iso) {
    var d = new Date(String(iso) + 'T12:00:00Z');
    return isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  function tail(h) { return h && h.confirmed ? ' · Confirmed by the customer' : ''; }
  function offText(h) { return h ? h.name + ' · No service' + tail(h) : ''; }
  function awayText(h) { return h ? h.name + ' · Moved to ' + short(h.to) + tail(h) : ''; }
  function hereText(h) { return h ? 'Moved here from ' + short(h.from) + ' (' + h.name + ')' + tail(h) : ''; }

  return { parse: parse, offText: offText, awayText: awayText, hereText: hereText, short: short };
}));
