/* lib/address-complete: una direccion de Iowa a medias se completa sola (CFO 17/12/2026, factura 5919 "1724 Red Oak, IA").
   Correr: node lib/address-complete.test.js   (sin red: Census y OpenStreetMap de mentiras) */
'use strict';
const AC = require('./address-complete');
let ok = 0, bad = 0;
const check = (name, cond, x) => { if (cond) { ok++; console.log('OK   - ' + name); } else { bad++; console.log('FAIL - ' + name + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 500) : '')); } };
const m = (street, city, zip, x, y, comp) => ({ matchedAddress: (street + ', ' + city + ', IA, ' + zip).toUpperCase(), coordinates: { x, y },
  addressComponents: Object.assign({ preDirection: '', streetName: '', suffixType: '', suffixDirection: '', city: city.toUpperCase(), state: 'IA', zip }, comp) });
const RED_OAK = m('1724 Red Oak Dr SW', 'Altoona', '50009', -93.4655, 41.6372, { streetName: 'RED OAK', suffixType: 'DR', suffixDirection: 'SW' });
const RED_OAK_FAR = m('1724 Red Oak Dr', 'Cedar Rapids', '52402', -91.66, 42.02, { streetName: 'RED OAK', suffixType: 'DR' });
function fakeFetch(plan) {
  const calls = [];
  const f = async (url, opt) => {
    calls.push({ url: decodeURIComponent(url), ua: opt && opt.headers && opt.headers['User-Agent'] });
    for (const [re, body] of plan) if (re.test(decodeURIComponent(url))) return body === 'fail' ? (() => { throw new Error('network'); })() : { ok: true, json: async () => body };
    return { ok: true, json: async () => ({ result: { addressMatches: [] } }) };
  };
  f.calls = calls;
  return f;
}
const meadow = { City: 'Altoona', Zip: '50009', Latitude: 41.64, Longitude: -93.47 };

(async () => {
  /* 1. Census con la ciudad y el zip del cliente */
  let f = fakeFetch([[/onelineaddress.*1724 Red Oak, Altoona, IA 50009/, { result: { addressMatches: [RED_OAK] } }]]);
  let r = await AC.complete({ Address: '1724 Red Oak' }, { client: meadow }, { fetch: f });
  check('"1724 Red Oak" with the client\'s city: street, city and zip from the Census',
    r && r.Address === '1724 Red Oak Dr SW' && r.City === 'Altoona' && r.Zip === '50009' && r.how === 'census', r);
  check('the Census is asked with the client\'s city and zip', /1724 Red Oak, Altoona, IA 50009/.test(f.calls[0].url), f.calls);

  /* 2. Ya completa: no se pregunta nada */
  f = fakeFetch([]);
  r = await AC.complete({ Address: '1724 Red Oak Dr SW', City: 'Altoona', Zip: '50009' }, { client: meadow }, { fetch: f });
  check('an address that is already complete: nothing to do, nothing asked', r === null && f.calls.length === 0, { r, calls: f.calls });

  /* 3. Lo que ya traia no se cambia */
  f = fakeFetch([[/onelineaddress/, { result: { addressMatches: [RED_OAK] } }]]);
  r = await AC.complete({ Address: '1724 Red Oak', City: 'Altoona' }, { client: {} }, { fetch: f });
  check('city it already had stays; the zip is filled', r && r.City === 'Altoona' && r.Zip === '50009', r);
  r = await AC.complete({ Address: '1724 Red Oak', City: 'Ankeny' }, { client: {} }, { fetch: f });
  check('a Census answer in another city is not taken', r === null, r);

  /* 4. Otro numero u otra calle: no es */
  f = fakeFetch([[/onelineaddress/, { result: { addressMatches: [RED_OAK] } }]]);
  r = await AC.complete({ Address: '1726 Red Oak' }, { client: meadow }, { fetch: f });
  check('another house number: not taken', r === null, r);
  r = await AC.complete({ Address: '1724 Red Pine' }, { client: meadow }, { fetch: f });
  check('another street name: not taken', r === null, r);

  /* 5. Solo con IA: la mas cercana al edificio, 15 km o menos */
  f = fakeFetch([[/onelineaddress.*1724 Red Oak, IA$/, { result: { addressMatches: [RED_OAK_FAR, RED_OAK] } }]]);
  r = await AC.complete({ Address: '1724 Red Oak', Latitude: 41.637, Longitude: -93.466 }, { client: {} }, { fetch: f });
  check('only "IA": the closest match to the building\'s point', r && r.City === 'Altoona' && r.Zip === '50009' && r.how === 'census-near', r);
  f = fakeFetch([[/onelineaddress.*1724 Red Oak, IA$/, { result: { addressMatches: [RED_OAK_FAR] } }]]);
  r = await AC.complete({ Address: '1724 Red Oak', Latitude: 41.637, Longitude: -93.466 }, { client: {} }, { fetch: f });
  check('the only match is 150 km away: not taken', !r || r.how !== 'census-near', r);

  /* 6. El punto del mapa (OpenStreetMap): ciudad y zip, la calle igual */
  f = fakeFetch([[/nominatim.*reverse/, { address: { city: 'Newton', postcode: '50208-1234', state: 'Iowa', 'ISO3166-2-lvl4': 'US-IA' } }]]);
  r = await AC.complete({ Address: '505 1st St S', Latitude: 41.69, Longitude: -93.05 }, { client: {} }, { fetch: f });
  check('nothing in the Census: city and zip from the building\'s point (street stays)', r && r.Address === '505 1st St S' && r.City === 'Newton' && r.Zip === '50208' && r.how === 'map', r);
  check('OpenStreetMap is asked with our name (their rule)', f.calls.some(c => /nominatim/.test(c.url) && /GSOCD/.test(c.ua || '')), f.calls);
  f = fakeFetch([[/nominatim.*reverse/, { address: { city: 'Omaha', postcode: '68102', state: 'Nebraska', 'ISO3166-2-lvl4': 'US-NE' } }]]);
  r = await AC.complete({ Address: '505 1st St S', Latitude: 41.25, Longitude: -95.93 }, { client: {} }, { fetch: f });
  check('a point outside Iowa: not taken', r === null, r);

  /* 7. Sin respuesta: null, nunca truena */
  f = fakeFetch([[/./, 'fail']]);
  r = await AC.complete({ Address: '1724 Red Oak', Latitude: 41.637, Longitude: -93.466 }, { client: meadow }, { fetch: f });
  check('services down: null, no error', r === null, r);

  /* 8. Ultimo recurso: la zona del cliente */
  const w = AC.withClientArea({ Address: '1724 Red Oak' }, meadow);
  check('last resort: the client\'s city and zip', w.City === 'Altoona' && w.Zip === '50009' && w.how === 'client-area', w);

  console.log('\n' + ok + ' OK, ' + bad + ' FAIL');
  process.exit(bad ? 1 : 0);
})();
