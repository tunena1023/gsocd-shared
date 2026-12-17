/* ============================================================
   gsocd-shared / lib/address-complete.js -- completa la calle, la ciudad y el zip de una direccion de Iowa que llego a
   medias ("1724 Red Oak", sin ciudad ni zip: factura 5919 del 17/12/2026). Regla de la CFO (15/11 y 17/12/2026): la app
   lo resuelve sola con la mejor estimacion; nadie la arregla a mano cada mes.

   complete(parts, ctx, deps) -> { Address, City, Zip, Latitude, Longitude, how } | null
     parts: { Address, City, Zip, Latitude, Longitude }   lo que trae la orden o el edificio
     ctx:   { client: { City, Zip, Latitude, Longitude } } la direccion principal del cliente = la zona
     deps:  { fetch, timeoutMs }                           (pruebas: fetch falso)
   Solo llena lo que falta: lo que ya venia (ciudad, zip) no se cambia. La calle se completa ("Red Oak" -> "Red Oak Dr SW")
   solo cuando el Census la encontro con el mismo numero y el mismo nombre.
   Orden (todo gratis y sin llave):
     1. Census (onelineaddress) con la calle + la ciudad/zip que traiga, o si no, los del cliente.
     2. Census con la calle y solo "IA", cuando se conoce un punto (el edificio, la orden o el cliente): la mas cercana,
        a 15 km o menos.
     3. OpenStreetMap (Nominatim reverse) con el punto del edificio o de la orden: ciudad y zip (la calle se queda igual).
     4. null: el que llama usa la ciudad y el zip del cliente como ultimo recurso y lo dice en el log.
   Nunca truena: un servicio que no contesta (8 s) se brinca.
============================================================ */
'use strict';

const str = v => String(v == null ? '' : v).trim();
const key = s => str(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const zip5 = z => (/^(\d{5})/.exec(str(z)) || [])[1] || '';
const UA = 'GSOCD app (info@gsocd.com)';
const SUF = { street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', boulevard: 'blvd', lane: 'ln', court: 'ct', parkway: 'pkwy',
  place: 'pl', circle: 'cir', terrace: 'ter', trail: 'trl', highway: 'hwy' };
const DIRS = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
const word = w => { const k = key(w); return SUF[k] || DIRS[k] || k; };
const streetKey = s => str(s).split(/\s+/).map(word).join('');

function complete_(parts) {
  return !!(str(parts.Address) && str(parts.City) && zip5(parts.Zip));
}
const num = s => (/^\s*(\d+[A-Za-z]?)\s+/.exec(str(s)) || [])[1] || '';
const restOf = s => str(s).replace(/^\s*\d+[A-Za-z]?\s+/, '');
const title = s => str(s).toLowerCase().replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
const point = o => {
  const la = Number(o && o.Latitude), lo = Number(o && o.Longitude);
  return o && o.Latitude !== '' && o.Latitude != null && isFinite(la) && isFinite(lo) && (la || lo) ? { lat: la, lon: lo } : null;
};
function km(a, b) {
  const R = 6371, r = x => x * Math.PI / 180;
  const dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function getJson(deps, url, headers) {
  const f = (deps && deps.fetch) || (typeof fetch === 'function' ? fetch : null);
  if (!f) return null;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), (deps && deps.timeoutMs) || 8000) : null;
  try {
    const res = await f(url, Object.assign({ headers: Object.assign({ 'User-Agent': UA }, headers || {}) }, ctl ? { signal: ctl.signal } : {}));
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) { return null; } finally { if (t) clearTimeout(t); }
}

/* La calle del Census con el mismo numero y lo escrito como principio del nombre ("Red Oak" -> RED OAK DR SW). */
function censusStreet(m, typed) {
  const c = (m && m.addressComponents) || {};
  const n = num(typed), want = streetKey(restOf(typed));
  if (!n || !want || !String(m.matchedAddress || '').startsWith(n + ' ')) return null;
  const pre = str(c.preDirection), name = str(c.streetName), suf = str(c.suffixType), sdir = str(c.suffixDirection);
  const full = streetKey([pre, name, suf, sdir].join(' '));
  const noPre = streetKey([name, suf, sdir].join(' '));
  if (!(full.startsWith(want) || noPre.startsWith(want))) return null;
  return [n, pre.toUpperCase(), title(name), title(suf), sdir.toUpperCase()].filter(Boolean).join(' ');
}

async function census(deps, oneLine, typed, near, maxKm) {
  const j = await getJson(deps, 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(oneLine));
  const ms = ((j && j.result && j.result.addressMatches) || []).map(m => {
    const c = m.addressComponents || {};
    const street = censusStreet(m, typed);
    const at = m.coordinates && isFinite(m.coordinates.y) ? { lat: +m.coordinates.y, lon: +m.coordinates.x } : null;
    return street && str(c.state).toUpperCase() === 'IA' && str(c.city) && zip5(c.zip)
      ? { street, city: title(c.city), zip: zip5(c.zip), at, d: near && at ? km(near, at) : null } : null;
  }).filter(Boolean);
  if (!ms.length) return null;
  if (near) ms.sort((a, b) => (a.d == null ? 1e9 : a.d) - (b.d == null ? 1e9 : b.d));
  const best = ms[0];
  if (maxKm && (best.d == null || best.d > maxKm)) return null;
  return best;
}

async function reverse(deps, p) {
  const j = await getJson(deps, 'https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&zoom=18&lat=' + p.lat + '&lon=' + p.lon);
  const a = (j && j.address) || {};
  const state = str(a['ISO3166-2-lvl4'] || a.state);
  if (!/^(US-)?IA$|^iowa$/i.test(state)) return null;
  const city = str(a.city || a.town || a.village || a.hamlet || a.municipality);
  const zip = zip5(a.postcode);
  return city || zip ? { city: title(city), zip } : null;
}

async function complete(parts, ctx, deps) {
  const p = parts || {};
  const client = (ctx && ctx.client) || {};
  const street = str(p.Address);
  if (!street || complete_(p)) return null;
  const near = point(p) || point(client);
  const out = (s, how) => ({
    Address: s.street || street,
    City: str(p.City) || s.city || '',
    Zip: zip5(p.Zip) || s.zip || '',
    Latitude: point(p) ? point(p).lat : (s.at ? s.at.lat : null),
    Longitude: point(p) ? point(p).lon : (s.at ? s.at.lon : null),
    how
  });
  /* 1. Con la ciudad o el zip que traiga; si no trae, los del cliente. */
  const useClient = !str(p.City) && !zip5(p.Zip);
  const city = str(p.City) || (useClient ? str(client.City) : ''), zip = zip5(p.Zip) || (useClient ? zip5(client.Zip) : '');
  if (num(street) && (city || zip)) {
    const one = [street, city, 'IA' + (zip ? ' ' + zip : '')].filter(Boolean).join(', ');
    const got = await census(deps, one, street, near, 0);
    if (got && (!str(p.City) || key(got.city) === key(p.City))) return out(got, 'census');
  }
  /* 2. Solo con "IA": la mas cercana al punto que se conozca. */
  if (num(street) && near) {
    const got = await census(deps, street + ', IA', street, near, 15);
    if (got) return out(got, 'census-near');
  }
  /* 3. El punto del edificio o de la orden: ciudad y zip. */
  const own = point(p);
  if (own) {
    const got = await reverse(deps, own);
    if (got && (got.city || got.zip)) {
      const r = out({ city: got.city, zip: got.zip }, 'map');
      if (r.City && r.Zip) return r;
    }
  }
  return null;
}

/* Ultimo recurso para el Ship To: la ciudad y el zip del cliente (misma zona), nunca vacio si el cliente los tiene. */
function withClientArea(parts, client) {
  const p = parts || {}, c = client || {};
  return { Address: str(p.Address), City: str(p.City) || str(c.City), Zip: zip5(p.Zip) || zip5(c.Zip), how: 'client-area' };
}

module.exports = { complete, withClientArea, isComplete: complete_, streetKey, censusStreet };
