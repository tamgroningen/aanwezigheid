// Test: tellen afmeldingen uit de app mee in de boetes? Draai met
//   node test/app-afmeldingen.test.mjs <back-up.json>
// nietGekomen() staat niet geëxporteerd in index.js (een worker exporteert alleen de handlers),
// dus we halen de functie uit de broncode.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { voegAppToe, trainingenVan, voorDeGrens, vrijePlekken, niveau, openPlekken } from '../app.js';

const bron = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const stuk = (begin) => { const i = bron.indexOf(begin); assert.ok(i >= 0, begin); return bron.slice(i, bron.indexOf('\n}\n', i) + 2); };
const geenBoetes = bron.slice(bron.indexOf('const GEEN_BOETES'), bron.indexOf(']);', bron.indexOf('const GEEN_BOETES')) + 3);
const nietGekomen = new Function(`${geenBoetes}\n${stuk('function vandaagInAmsterdam')}\n${stuk('function nietGekomen')}\nreturn nietGekomen;`)();

const backup = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { data, afmeldingen } = backup;

// 1. Zoek een echte boeteregel en meld die persoon via de app af.
const voor = nietGekomen(data, afmeldingen.perGroep, null);
assert.ok(voor.length > 0, 'de back-up moet boeteregels hebben');
const r = voor.find((x) => x.persoonId);
const app = { [r.genkgoId]: { [r.datum]: [{ lid: Number(r.persoonId), naam: r.speler, tijd: 'test' }] } };
const na = nietGekomen(data, voegAppToe(afmeldingen.perGroep, app), null);
assert.equal(na.length, voor.length - 1, 'precies één boeteregel minder');
assert.ok(!na.some((x) => x.sleutel === r.sleutel), 'de afgemelde regel is weg');
console.log(`ok  boetes: ${voor.length} -> ${na.length} na app-afmelding van regel ${r.groep} ${r.datum}`);

// 2. Het origineel uit KV blijft ongemoeid (bronnen moeten te onderscheiden blijven).
assert.ok(!(afmeldingen.perGroep[r.genkgoId]?.[r.datum]?.gekoppeld || []).includes(r.speler) ||
  voor.every((x) => x.sleutel !== r.sleutel), 'perGroep is niet aangepast');
assert.equal(nietGekomen(data, afmeldingen.perGroep, null).length, voor.length, 'origineel onveranderd');
console.log('ok  KV-object onveranderd');

// 3. Dubbel afgemeld (Genkgo én app) telt één keer in de trainerslijst.
const gid = Object.keys(afmeldingen.perGroep).find((k) => Object.values(afmeldingen.perGroep[k]).some((d) => d.gekoppeld?.some(Boolean)));
const [datum, dag] = Object.entries(afmeldingen.perGroep[gid]).find(([, d]) => d.gekoppeld?.some(Boolean));
const al = dag.gekoppeld.find(Boolean);
const dubbel = voegAppToe(afmeldingen.perGroep, { [gid]: { [datum]: [{ lid: 1, naam: al, tijd: 't' }] } });
assert.equal(dubbel[gid][datum].afzeggers.length, dag.afzeggers.length, 'geen dubbele telling');
console.log('ok  dubbel afgemeld telt één keer');

// 4. De 09:00-grens, in Amsterdamse tijd.
const nu = (datum, uur) => ({ datum, uur, minuut: 0 });
assert.equal(voorDeGrens('2026-12-02', nu('2026-12-02', 8)), true);
assert.equal(voorDeGrens('2026-12-02', nu('2026-12-02', 9)), false);
assert.equal(voorDeGrens('2026-12-02', nu('2026-12-01', 23)), true);
assert.equal(voorDeGrens('2026-12-01', nu('2026-12-02', 0)), false);
console.log('ok  09:00-grens');

// 5. trainingenVan: een app-afmelding geeft status afgemeld, bron app, intrekken mag tot de grens.
const t = data.trainers.flatMap((x) => x.groups).find((g) => g.genkgoId == r.genkgoId);
const lid = String(r.persoonId);
const toekomst = '2099-01-01';
t.dates = [...(t.dates || []), toekomst];
const ov = trainingenVan(data, afmeldingen, { [r.genkgoId]: { [toekomst]: [{ lid: Number(lid), naam: r.speler }] } }, lid, nu('2026-11-28', 12));
const tr = ov.groepen.find((g) => g.genkgoId == r.genkgoId).trainingen.find((x) => x.datum === toekomst);
assert.deepEqual([tr.status, tr.bron, tr.kanAfmelden, tr.kanIntrekken], ['afgemeld', 'app', false, true]);
console.log('ok  status en knoppen');
// ---------- Overnemen ----------
{
  assert.equal(niveau('Woensdag 17:30-19:00 Speelsterkte 4'), 'ss4');
  assert.equal(niveau('Vrijdag 17:00-18:30 Selectie / 4'), 'selectie');
  assert.equal(niveau('Maandag 15:30-16:30 Beginner'), 'beginner');
  const afm = { perGroep: { 7: { '2030-01-02': { afzeggers: ['A', 'B'], gekoppeld: ['A', 'B'], overnames: 1 } } } };
  const app = { 7: { '2030-01-02': [{ lid: 3, naam: 'C' }, { lid: 1, naam: 'A' }] } }; // A ook via Genkgo: telt één keer
  const over = { 7: { '2030-01-02': [{ lid: 9, naam: 'X' }] } };
  assert.deepEqual(vrijePlekken(afm, app, over, 7, '2030-01-02'), { afgemeld: 3, viaApp: 2, bezet: 1, vrij: 1 });
  const data = { trainers: [{ name: 'T', groups: [
    { genkgoId: 7, name: 'Woensdag 17:30-19:00 Speelsterkte 4', dates: ['2030-01-02'], playerIds: { 1: 'A' } },
    { genkgoId: 8, name: 'Donderdag 18:00-19:00 Speelsterkte 4', dates: ['2030-01-03'], playerIds: { 5: 'E' } },
  ] }] };
  const afm2 = { perGroep: { ...afm.perGroep, 8: { '2030-01-03': { afzeggers: ['E'], gekoppeld: ['E'], overnames: 0 } } } };
  const nu = { datum: '2030-01-01', uur: 12, minuut: 0 };
  const o = openPlekken(data, afm2, app, over, '1', nu);
  assert.deepEqual(o.plekken.map((p) => p.genkgoId), [8], 'eigen groep niet tonen');
  assert.equal(o.plekken[0].jouwNiveau, true);
  assert.deepEqual(o.teller, { gebruikt: 0, max: 2 });
  const tweeAl = { ...over, 9: { '2030-01-02': [{ lid: 1, naam: 'A' }], '2030-01-03': [{ lid: 1, naam: 'A' }] }, 6: { '2029-01-01': [{ lid: 1, naam: 'A' }] } };
  const vol = openPlekken(data, afm2, app, tweeAl, '1', nu);
  assert.equal(vol.teller.gebruikt, 2, 'vorige ronde telt niet mee');
  assert.equal(vol.plekken[0].kanOvernemen, false, 'na 2 keer niet meer');
  const laat = openPlekken(data, afm2, app, over, '42', { datum: '2030-01-03', uur: 18, minuut: 5 });
  assert.equal(laat.plekken.length, 0, 'na de begintijd niet meer overnemen');
  console.log('ok  overnemen: vrije plekken, niveau, eigen groep, teller max 2, begintijd');
}

console.log('alles goed');
