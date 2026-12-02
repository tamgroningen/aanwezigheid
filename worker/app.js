/**
 * Koppeling met de TAM-app (~/projects/tam/tam-app).
 *
 * Aanwezigheid is het trainingssysteem: groepen, data, afmeldingen, presentie
 * en boetes (besluit Floris 28-11-2026). De app is de voorkant voor leden. Hij
 * vraagt hier per lid op wat dat lid aangaat, met het lidnummer: het Genkgo-id
 * uit de contributiemappen, hetzelfde id als in `playerIds`.
 *
 * Alleen de app-worker mag hier komen: header `X-App-Sleutel` moet gelijk zijn
 * aan het secret `APP_SLEUTEL`. Ontbreekt dat secret, dan is alles dicht. Het
 * lid is al ingelogd bij de app; die geeft alleen zijn eigen nummer door.
 *
 * Afmeldingen uit de app staan in D1 (binding `DB`), niet in KV:
 * - voor 09:00 melden veel leden zich tegelijk af; in één KV-blok zouden ze
 *   elkaar overschrijven, en losse KV-sleutels zie je pas na een minuut terug
 *   in een lijst;
 * - het logboek (`afmeldlog`) laat zien wie wanneer afmeldde en weer introk.
 *   Dat is het bewijs als iemand een boete betwist.
 * Afmeldingen uit Genkgo blijven zoals ze waren (KV `afmeldingen`, elke
 * ochtend om 10:00 opgehaald). Alles wat afmeldingen leest, gaat via
 * `metAppAfmeldingen()`, zodat de app-afmeldingen overal meetellen: de
 * trainerslijst, de boetes, de mail en het archief.
 *
 * Zonder binding `DB` doet dit bestand niets en werkt de worker zoals vroeger.
 */

const AFMELDEN_TOT_UUR = 9; // tam.nl/tennis/training/trainingsboetes: tot 09:00 op de dag zelf
const OVERNEMEN_DAGEN = 14; // zo ver vooruit tonen we open plekken
// Besluit Floris 28-11-2026: maximaal 2 keer overnemen per trainingsronde, voor iedereen. Daarboven kan het niet.
// (tam.nl noemt nog 3/5/7 keer kosteloos; die tekst moet mee veranderen.) Geen voorrang bij roulatie.
const MAX_OVERNAMES = 2;

export async function appRoute(request, env, path) {
  if (!path.startsWith('/app/')) return null;
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
  if (!env.APP_SLEUTEL || request.headers.get('X-App-Sleutel') !== env.APP_SLEUTEL) {
    return json({ error: 'Geen toegang' }, 401);
  }

  const url = new URL(request.url);
  const data = JSON.parse(await env.AANWEZIGHEID.get('data') || '{"trainers":[]}');
  const afm = JSON.parse(await env.AANWEZIGHEID.get('afmeldingen') || '{}');

  if (request.method === 'GET' && path === '/app/trainingen') {
    const lid = String(url.searchParams.get('lid') || '');
    if (!/^\d+$/.test(lid)) return json({ error: 'lid ontbreekt' }, 400);
    const app = await leesAppAfmeldingen(env);
    return json(trainingenVan(data, afm, app, lid, nuInAmsterdam()));
  }

  if (request.method === 'GET' && path === '/app/open') {
    const lid = String(url.searchParams.get('lid') || '');
    if (!/^\d+$/.test(lid)) return json({ error: 'lid ontbreekt' }, 400);
    const [app, over] = await Promise.all([leesAppAfmeldingen(env), leesOvernames(env)]);
    return json(openPlekken(data, afm, app, over, lid, nuInAmsterdam()));
  }

  if (request.method === 'POST' && (path === '/app/overnemen' || path === '/app/overname-intrekken')) {
    if (!env.DB) return json({ error: 'Overnemen via de app staat nog niet aan.' }, 503);
    const body = await request.json().catch(() => ({}));
    const lid = String(body.lid || '');
    const naam = String(body.naam || '').trim().slice(0, 120);
    const groep = Number(body.groep);
    const datum = String(body.datum || '');
    if (!/^\d+$/.test(lid) || !naam || !groep || !/^\d{4}-\d{2}-\d{2}$/.test(datum)) {
      return json({ error: 'lid, naam, groep en datum zijn nodig' }, 400);
    }
    const [app, over] = await Promise.all([leesAppAfmeldingen(env), leesOvernames(env)]);
    const o = openPlekken(data, afm, app, over, lid, nuInAmsterdam());
    const tijd = new Date().toISOString();

    if (path === '/app/overnemen') {
      const plek = o.plekken.find((p) => p.genkgoId === groep && p.datum === datum);
      if (!plek) return json({ error: 'Deze plek is er niet (meer).' }, 404);
      if (!plek.kanOvernemen) return json({ error: plek.reden || 'Overnemen kan niet.' }, 409);
      // In één opdracht tellen en invoegen: twee leden die tegelijk de laatste plek nemen, krijgen hem niet allebei.
      // Ook het maximum per lid zit in dezelfde opdracht, zodat twee snelle tikken er geen drie van maken.
      const res = await env.DB.prepare(
        `INSERT INTO overnames (groep, datum, lid, naam, tijd)
         SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM overnames WHERE groep = ? AND datum = ?) < ?
           AND (SELECT COUNT(*) FROM overnames WHERE lid = ? AND datum >= ?) < ?`)
        .bind(groep, datum, Number(lid), naam, tijd, groep, datum, plek.plekkenViaApp,
          Number(lid), o.rondeVanaf, MAX_OVERNAMES).run();
      if (!res.meta.changes) {
        return json({ error: o.teller.gebruikt >= MAX_OVERNAMES ? plek.reden || 'Je hebt je maximum bereikt.'
          : 'Net te laat: de plek is al door een ander overgenomen.' }, 409);
      }
      await env.DB.prepare("INSERT INTO afmeldlog (tijd, groep, datum, lid, naam, actie) VALUES (?, ?, ?, ?, ?, 'overgenomen')")
        .bind(tijd, groep, datum, Number(lid), naam).run();
      return json({ ok: true });
    }

    const mijn = o.mijnOvernames.find((x) => x.genkgoId === groep && x.datum === datum);
    if (!mijn) return json({ error: 'Je hebt deze training niet overgenomen.' }, 404);
    if (!mijn.kanIntrekken) return json({ error: 'Na 09:00 op de dag zelf kun je een overname niet meer intrekken.' }, 409);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM overnames WHERE groep = ? AND datum = ? AND lid = ?').bind(groep, datum, Number(lid)),
      env.DB.prepare("INSERT INTO afmeldlog (tijd, groep, datum, lid, naam, actie) VALUES (?, ?, ?, ?, ?, 'overname-ingetrokken')")
        .bind(tijd, groep, datum, Number(lid), naam),
    ]);
    return json({ ok: true });
  }

  if (request.method === 'POST' && (path === '/app/afmelden' || path === '/app/afmelding-intrekken')) {
    if (!env.DB) return json({ error: 'Afmelden via de app staat nog niet aan.' }, 503);
    const body = await request.json().catch(() => ({}));
    const lid = String(body.lid || '');
    const groep = Number(body.groep);
    const datum = String(body.datum || '');
    if (!/^\d+$/.test(lid) || !groep || !/^\d{4}-\d{2}-\d{2}$/.test(datum)) {
      return json({ error: 'lid, groep en datum zijn nodig' }, 400);
    }
    const app = await leesAppAfmeldingen(env);
    const overzicht = trainingenVan(data, afm, app, lid, nuInAmsterdam());
    const g = overzicht.groepen.find((x) => x.genkgoId === groep);
    const t = g && g.trainingen.find((x) => x.datum === datum);
    if (!t) return json({ error: 'Deze training staat niet in jouw planning.' }, 404);

    if (path === '/app/afmelden') {
      if (!t.kanAfmelden) return json({ error: redenNiet(t) }, 409);
      const naam = g.naamInGroep;
      const tijd = new Date().toISOString();
      await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO afmeldingen (groep, datum, lid, naam, tijd) VALUES (?, ?, ?, ?, ?)')
          .bind(groep, datum, Number(lid), naam, tijd),
        env.DB.prepare("INSERT INTO afmeldlog (tijd, groep, datum, lid, naam, actie) VALUES (?, ?, ?, ?, ?, 'afgemeld')")
          .bind(tijd, groep, datum, Number(lid), naam),
      ]);
      return json({ ok: true, status: 'afgemeld' });
    }

    if (!t.kanIntrekken) {
      const reden = t.status !== 'afgemeld' ? 'Je bent niet afgemeld voor deze training.'
        : t.bron === 'app' ? 'Na 09:00 op de dag zelf kun je niet meer intrekken.'
          : 'Deze afmelding is niet via de app gedaan; intrekken kan alleen bij de trainer.';
      return json({ error: reden }, 409);
    }
    // Is jouw plek al door een ander overgenomen, dan kun je niet meer terug: anders is de groep te vol.
    const over = await leesOvernames(env);
    const vrij = vrijePlekken(afm, app, over, groep, datum);
    if (vrij.vrij <= 0 && vrij.bezet > 0) {
      return json({ error: 'Je plek is al overgenomen door een ander lid; intrekken kan niet meer.' }, 409);
    }
    const tijd = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM afmeldingen WHERE groep = ? AND datum = ? AND lid = ?').bind(groep, datum, Number(lid)),
      env.DB.prepare("INSERT INTO afmeldlog (tijd, groep, datum, lid, naam, actie) VALUES (?, ?, ?, ?, ?, 'ingetrokken')")
        .bind(tijd, groep, datum, Number(lid), g.naamInGroep),
    ]);
    return json({ ok: true, status: 'gepland' });
  }

  return json({ error: 'Onbekend' }, 404);
}

function redenNiet(t) {
  if (t.status === 'afgemeld') return 'Je bent al afgemeld.';
  if (t.status === 'afgelast') return 'Deze training gaat niet door.';
  return 'Afmelden kan tot 09:00 uur op de dag van de training.';
}

/** Alle afmeldingen uit de app: { [genkgoId]: { [datum]: [{lid, naam, tijd}] } }. */
export async function leesAppAfmeldingen(env) {
  if (!env.DB) return {};
  const { results } = await env.DB.prepare('SELECT groep, datum, lid, naam, tijd FROM afmeldingen').all();
  const uit = {};
  for (const r of results) {
    ((uit[r.groep] ||= {})[r.datum] ||= []).push({ lid: r.lid, naam: r.naam, tijd: r.tijd });
  }
  return uit;
}

/**
 * De afmeldingen uit Genkgo (`perGroep` uit KV) aangevuld met die uit de app.
 * Geeft een nieuw object terug; het origineel blijft ongemoeid, zodat KV
 * `afmeldingen` alleen Genkgo bevat en de twee bronnen te onderscheiden zijn.
 *
 * Een app-afmelding komt in `gekoppeld` (wat trainerslijst en boetes lezen) én
 * in `afzeggers` (de telling), en daarnaast in `app` zodat je ziet waar hij
 * vandaan kwam. Bestaat de datum nog niet in de Genkgo-planning, dan maken we
 * hem aan: het afmeldeindpunt laat alleen echte trainingsdata van de groep toe.
 */
export function voegAppToe(perGroep, app, over = {}) {
  const uit = JSON.parse(JSON.stringify(perGroep || {}));
  // Overnames uit de app: de trainer ziet ze bij naam als invaller (`invallers`).
  for (const [gid, dagen] of Object.entries(over || {})) {
    for (const [datum, rijen] of Object.entries(dagen)) {
      const dag = ((uit[gid] ||= {})[datum] ||= { afzeggers: [], gekoppeld: [], overnames: 0 });
      dag.invallers = rijen.map((r) => r.naam);
    }
  }
  for (const [gid, dagen] of Object.entries(app || {})) {
    for (const [datum, rijen] of Object.entries(dagen)) {
      const dag = ((uit[gid] ||= {})[datum] ||= { afzeggers: [], gekoppeld: [], overnames: 0 });
      dag.gekoppeld ||= [];
      dag.app = [];
      for (const r of rijen) {
        dag.app.push(r.naam);
        if (dag.gekoppeld.includes(r.naam)) continue; // ook al via Genkgo afgemeld
        dag.gekoppeld.push(r.naam);
        dag.afzeggers.push(r.naam);
      }
    }
  }
  return uit;
}

/** Leest KV `afmeldingen` en voegt de app-afmeldingen toe. Zelfde vorm als het KV-object. */
export async function metAppAfmeldingen(env) {
  const afm = JSON.parse(await env.AANWEZIGHEID.get('afmeldingen') || '{}');
  const [app, over] = await Promise.all([leesAppAfmeldingen(env), leesOvernames(env)]);
  return { ...afm, perGroep: voegAppToe(afm.perGroep, app, over) };
}

/** Voor de back-ups: de ruwe app-afmeldingen plus het logboek. */
export async function exportApp(env) {
  if (!env.DB) return null;
  const [a, l, o] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM afmeldingen ORDER BY datum, groep, lid'),
    env.DB.prepare('SELECT * FROM afmeldlog ORDER BY id'),
    env.DB.prepare('SELECT * FROM overnames ORDER BY datum, groep, lid'),
  ]);
  return { afmeldingen: a.results, log: l.results, overnames: o.results };
}

export function nuInAmsterdam() {
  const delen = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { datum: `${delen.year}-${delen.month}-${delen.day}`, uur: Number(delen.hour), minuut: Number(delen.minute) };
}

/** Mag je je voor deze datum nog afmelden (of intrekken)? Tot 09:00 op de dag zelf. */
export function voorDeGrens(datum, nu) {
  return datum > nu.datum || (datum === nu.datum && nu.uur < AFMELDEN_TOT_UUR);
}

export function trainingenVan(data, afm, app, lid, nu) {
  const groepen = [];
  for (const t of data.trainers || []) {
    for (const g of t.groups || []) {
      const naam = (g.playerIds || {})[lid];
      if (!naam) continue;
      const genkgo = (afm.perGroep || {})[String(g.genkgoId)] || {};
      const vanApp = (app || {})[String(g.genkgoId)] || {};
      const afgelast = new Set(g.cancelled || []);
      const sinds = (g.playerSince || {})[naam] || null;
      const datums = [...new Set([...(g.dates || []), ...Object.keys(genkgo)])].sort();

      const trainingen = datums.map((datum) => {
        const viaApp = (vanApp[datum] || []).some((r) => String(r.lid) === lid);
        const viaGenkgo = ((genkgo[datum] || {}).gekoppeld || []).includes(naam);
        const viaTrainer = ((g.excused || {})[datum] || []).includes(naam);
        const ingevuld = !!(g.attendance && datum in g.attendance);
        let status;
        if (afgelast.has(datum)) status = 'afgelast';
        else if (viaApp || viaGenkgo || viaTrainer) status = 'afgemeld';
        else if (sinds && datum <= sinds) status = 'nog niet in groep';
        else if (!ingevuld) status = 'gepland';
        else status = g.attendance[datum].includes(naam) ? 'aanwezig' : 'afwezig';
        const bron = viaApp ? 'app' : viaGenkgo ? 'genkgo' : viaTrainer ? 'trainer' : null;
        const open = voorDeGrens(datum, nu);
        return {
          datum, status, bron,
          kanAfmelden: open && status === 'gepland',
          kanIntrekken: open && bron === 'app',
        };
      });

      // Groepsgenoten (TAM-app, 02-12-2026): wie er in de groep zit en wie zich voor de volgende training heeft
      // afgemeld, zodat de app hun foto's kan tonen. Alleen lidnummer en naam; geen aanwezigheid van anderen.
      const volgende = trainingen.find((x) => x.datum >= nu.datum && x.status !== 'afgelast');
      const afgemeldVolgende = new Set();
      if (volgende) {
        const d = volgende.datum;
        for (const [id, n] of Object.entries(g.playerIds || {})) {
          if ((vanApp[d] || []).some((r) => String(r.lid) === id) || ((genkgo[d] || {}).gekoppeld || []).includes(n)
            || ((g.excused || {})[d] || []).includes(n)) afgemeldVolgende.add(Number(id));
        }
      }
      const genoten = Object.entries(g.playerIds || {}).filter(([id]) => id !== lid)
        .map(([id, n]) => ({ id: Number(id), naam: n, afgemeld: afgemeldVolgende.has(Number(id)) }))
        .sort((a, b) => a.naam.localeCompare(b.naam));

      groepen.push({
        genkgoId: g.genkgoId,
        naam: g.name,
        naamInGroep: naam,
        trainer: t.name,
        baan: g.baan || null,
        trainingen,
        genoten,
      });
    }
  }
  return { lid: Number(lid), groepen, afmeldingenBijgewerkt: afm.bijgewerkt || null, nu };
}

// ---------- Overnemen ----------

/** Alle overnames uit de app: { [genkgoId]: { [datum]: [{lid, naam, tijd}] } }. */
export async function leesOvernames(env) {
  if (!env.DB) return {};
  const { results } = await env.DB.prepare('SELECT groep, datum, lid, naam, tijd FROM overnames ORDER BY tijd').all();
  const uit = {};
  for (const r of results) ((uit[r.groep] ||= {})[r.datum] ||= []).push(r);
  return uit;
}

/**
 * Hoeveel plekken zijn er vrij in deze groep op deze datum?
 * Een plek komt vrij door een afmelding (Genkgo of app). Overnames in Genkgo kennen we alleen als aantal,
 * overnames in de app bij naam. `viaApp` is wat de app nog mag uitdelen.
 */
export function vrijePlekken(afm, app, over, groep, datum) {
  const g = ((afm.perGroep || {})[String(groep)] || {})[datum] || {};
  const genkgoAf = new Set(g.gekoppeld || []);
  const appAf = ((app || {})[String(groep)] || {})[datum] || [];
  const afgemeld = Math.max((g.afzeggers || []).length, genkgoAf.size)
    + appAf.filter((r) => !genkgoAf.has(r.naam)).length;
  const viaApp = afgemeld - (g.overnames || 0);
  const bezet = (((over || {})[String(groep)] || {})[datum] || []).length;
  return { afgemeld, viaApp, bezet, vrij: viaApp - bezet };
}

/** 'Speelsterkte 5' -> 'ss5', 'Beginners' -> 'beginner', 'Selectie / 4' -> 'selectie'. */
export function niveau(groepsnaam) {
  const n = groepsnaam.toLowerCase();
  if (n.includes('selectie')) return 'selectie';
  if (n.includes('beginner')) return 'beginner';
  const m = n.match(/speelsterkte\s*(\d+)/);
  return m ? `ss${m[1]}` : null;
}

const NIVEAU_TEKST = (k) => (k === 'selectie' ? 'Selectie' : k === 'beginner' ? 'Beginners' : k ? `Speelsterkte ${k.slice(2)}` : '');

/** Begintijd uit de groepsnaam ('Woensdag 17:30-19:00 ...' -> [17, 30]); onbekend = einde van de dag. */
function begintijd(groepsnaam) {
  const m = groepsnaam.match(/(\d{1,2}):(\d{2})/);
  return m ? [Number(m[1]), Number(m[2])] : [23, 59];
}

function voorBegin(datum, naam, nu) {
  if (datum !== nu.datum) return datum > nu.datum;
  const [u, m] = begintijd(naam);
  return nu.uur * 60 + nu.minuut < u * 60 + m;
}

function plusDagen(datum, n) {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Open plekken voor dit lid, de komende twee weken, en wat het lid zelf al heeft overgenomen.
 * Regels (tam.nl/tennis/training/trainingsboetes):
 * - je neemt de plek in van iemand die zich heeft afgemeld;
 * - speelsterkte is leidend: we tonen alles, maar zeggen welke groepen jouw niveau zijn (de trainer kan weigeren);
 * - maximaal 2 keer per trainingsronde (besluit Floris 28-11-2026), daarboven niet.
 * Overnames in Genkgo kennen we niet bij naam, dus die tellen niet mee in jouw teller.
 */
export function openPlekken(data, afm, app, over, lid, nu) {
  const eigen = [];
  for (const t of data.trainers || []) for (const g of t.groups || []) {
    if ((g.playerIds || {})[lid]) eigen.push(g);
  }
  const mijnNiveaus = new Set(eigen.map((g) => niveau(g.name)).filter(Boolean));
  const eigenIds = new Set(eigen.map((g) => g.genkgoId));
  const tot = plusDagen(nu.datum, OVERNEMEN_DAGEN);
  // De ronde begint bij de vroegste lesdag in de huidige data; oudere overnames tellen niet mee.
  const rondeVanaf = (data.trainers || []).flatMap((t) => (t.groups || []).flatMap((g) => g.dates || [])).sort()[0] || '0000-00-00';

  const mijnOvernames = [];
  for (const [gid, dagen] of Object.entries(over || {})) {
    for (const [datum, rijen] of Object.entries(dagen)) {
      if (datum >= rondeVanaf && rijen.some((r) => String(r.lid) === lid)) mijnOvernames.push({ genkgoId: Number(gid), datum });
    }
  }
  const gebruikt = mijnOvernames.length;
  const vol = gebruikt >= MAX_OVERNAMES;

  const plekken = [];
  for (const t of data.trainers || []) {
    for (const g of t.groups || []) {
      if (!g.genkgoId) continue;
      const afgelast = new Set(g.cancelled || []);
      const datums = new Set([...(g.dates || []), ...Object.keys((afm.perGroep || {})[String(g.genkgoId)] || {})]);
      for (const datum of datums) {
        if (datum < nu.datum || datum > tot || afgelast.has(datum)) continue;
        if (!voorBegin(datum, g.name, nu)) continue;
        const v = vrijePlekken(afm, app, over, g.genkgoId, datum);
        const alGenomen = (((over || {})[String(g.genkgoId)] || {})[datum] || []).some((r) => String(r.lid) === lid);
        if (v.vrij <= 0 || alGenomen) continue;
        if (eigenIds.has(g.genkgoId)) continue; // je eigen groep: daar zit je al
        const nv = niveau(g.name);
        const reden = vol ? `Je hebt deze ronde al ${MAX_OVERNAMES} keer overgenomen; meer kan niet.` : null;
        plekken.push({
          genkgoId: g.genkgoId, naam: g.name, trainer: t.name, baan: g.baan || null, datum,
          vrij: v.vrij, plekkenViaApp: v.viaApp, niveau: NIVEAU_TEKST(nv),
          jouwNiveau: !!nv && mijnNiveaus.has(nv), kanOvernemen: !reden, reden,
        });
      }
    }
  }
  plekken.sort((a, b) => a.datum.localeCompare(b.datum) || a.naam.localeCompare(b.naam));

  // Waar je al hebt overgenomen, met de gegevens van de groep erbij.
  const groepen = new Map();
  for (const t of data.trainers || []) for (const g of t.groups || []) groepen.set(g.genkgoId, { g, t });
  const mijn = mijnOvernames.map((o) => {
    const x = groepen.get(o.genkgoId);
    return {
      ...o, naam: x ? x.g.name : `Groep ${o.genkgoId}`, trainer: x ? x.t.name : '', baan: x?.g.baan || null,
      geweest: o.datum < nu.datum, kanIntrekken: voorDeGrens(o.datum, nu),
    };
  }).sort((a, b) => a.datum.localeCompare(b.datum));

  return { plekken, mijnOvernames: mijn, teller: { gebruikt, max: MAX_OVERNAMES }, rondeVanaf, mijnNiveaus: [...mijnNiveaus].map(NIVEAU_TEKST), nu };
}
