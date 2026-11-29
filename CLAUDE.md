# Aanwezigheidsapp TAM

Presentielijst voor de tennistrainingen van TAM Groningen. Trainers vinken per
training aan wie er was; de trainingsleider ziet alles en beheert de koppeling
met Genkgo. De cijfers bepalen de trainingsboetes, een post van rond de 8.000
euro per jaar, dus verlies of een verkeerd bericht is hier duurder dan traag.

Het doel waar alles op gericht is: **Niels en Daphne vullen de trainingsgroepen
in Genkgo in, en de rest gaat vanzelf.** Floris hoeft er niet elke keer met zijn
IT-kennis aan te pas te komen. Kom je iets tegen dat dat doel ondergraaft, dan
is dat een bug, ook als niemand erom vraagt.

## Het adminwachtwoord

Deze repo is **openbaar** (github.com/tamgroningen/aanwezigheid). Het
adminwachtwoord hoort dus niet in de code. Het staat in het Cloudflare-secret
`ADMIN_PASSWORD`; ontbreekt dat, dan weigert elk `/admin`-eindpunt. Zetten met
`npx wrangler secret put ADMIN_PASSWORD` vanuit `worker/`, daarna `npx wrangler
deploy`, en de scripteigenschap `ADMIN_CODE` in het Apps Script bijwerken.

Tot 16-09-2026 stond `const ADMIN_PASSWORD = 'training2026'` gewoon in
`worker/index.js`. Samen met de Worker-URL uit `publiek/index.html` gaf dat
iedereen toegang tot alle veertien admin-eindpunten, waaronder `/admin/export`
(alle ledennamen en trainerscodes), `/admin/niet-gekomen` met `adressen: true`
(haalt live mailadressen op bij Genkgo) en `/admin/wis-toekomst`. Opgelost en
het wachtwoord is vervangen; `training2026` staat nog wel in de
commitgeschiedenis en werkt nergens meer.

Zet nooit een wachtwoord, token of code in een bestand in deze repo, ook niet
in een voorbeeld of een commentaarregel.

## Waar wat draait

| Onderdeel | Waar | Uitrollen |
| --- | --- | --- |
| Frontend | Deno Deploy, org `tam`, app `aanwezigheid`, op aanwezigheid.tam.nl | `deno deploy --prod publiek` vanuit de projectmap, met `DENO_DEPLOY_TOKEN` van Floris |
| Worker | Cloudflare `aanwezigheid-sync`, account `tam-floris` | `npx wrangler deploy` vanuit `worker/` |
| Verzender | Apps Script onder **fiscus@tam.nl**, project-id `11a3FKRaTlrc-d5XNrjikWethk2qhpmmuJx5guOJ4nSOJp_ISpW-x69n2` | plakken in de editor, zie de valkuilen hieronder |

KV-namespace `AANWEZIGHEID`, id `e1a81333d90f4976b13fd7dd877a732d`, met de
sleutels `data` (alles), `afmeldingen`, `nietgekomen` en `backup:<datum>`.

Crons in `wrangler.toml`: `0 3 * * SUN` (kopie naar KV) en `0 8,9 * * *`, waarvan
`isTienUurInAmsterdam()` er eentje doorlaat zodat de afmeldingen om 10:00
Nederlandse tijd worden opgehaald, zomer en winter.

## Regels die uit het clubbeleid komen, niet uit de code

Bron: https://tam.nl/tennis/training/trainingsboetes

- **Afmelden kan tot 09:00 uur** op de dag van de training. Niet 10:00. Tien uur
  is alleen het moment waarop wij de afmeldingen ophalen, een uur na de
  deadline. Dit is eerder op zes plekken door elkaar gehaald.
- 5 euro per gemiste training zonder afmelding, maximaal drie keer per
  trainingsmoment. Dus 15 euro bij een training per week, 30 euro bij twee.
- Mist iemand in een ronde niet meer dan drie trainingen van een
  trainingsmoment, dan worden de boetes **kwijtgescholden**.
- De begrotingstoelichting voor de OALV zegt nog "tot 10:00 uur afmelden". Dat
  is nog niet rechtgezet.

## De mail aan wie niet kwam opdagen

Gaat vanaf fiscus@tam.nl, dagelijks om 11:00, een uur na de ophaalronde.
Onderwerp "Afwezig training \<dag\>". Eronder de vaste handtekening van de
fiscus, met het TAM-logo als PNG in de mail zelf.

De selectie maakt de Worker, niet het script:

- Een regel ontstaat alleen voor een training die de trainer **al heeft
  ingevuld**. Een lege training zegt niets.
- Iemand komt pas op de verzendlijst als hij **24 uur onveranderd op afwezig
  staat**. Dat wordt niet met tijdstempels gemeten maar door de meting van
  vandaag te vergelijken met die van gisteren (`vorige` versus `huidig` in
  `werkNietGekomenBij`). Een trainer die halverwege het invullen is stuurt dus
  niemand iets, en de 24 uur begint te lopen bij het invullen, niet op de dag
  van de training.
- De sleutel is `groepId|datum|speler`. Staat die in `gemaild`, dan komt hij
  nooit meer terug.
- `g.playerSince[naam]` houdt bij vanaf wanneer iemand in een groep zit. Bij
  een overstap halverwege de ronde telt hij anders als afwezig bij alle
  trainingen die de groep daarvoor had, en krijgt hij daar ook nog berichten
  over. Geen datum betekent: zat er vanaf het begin bij.
- `MAIL_VENSTER_DAGEN = 21`: nooit mailen over oudere trainingen. Dat is een
  noodrem, want `groepId` komt van de groepsnaam, en hernoemen in Genkgo zou
  anders de hele historie opnieuw mailbaar maken.
- `data.mailAan === false` (de checkbox in de instellingen) laat
  `/admin/niet-gekomen` een lege lijst teruggeven. Het script vinkt dan ook
  niets af, dus wat er tijdens het uitzetten bijkomt gaat later alsnog mee.

Het Apps Script haalt **eerst alle pagina's op en verstuurt daarna pas**, en
vinkt **per bericht meteen** af. Beide zijn bewust: afvinken verandert de lijst
bij de Worker, en KV is niet meteen overal bijgewerkt, dus doorbladeren tijdens
het versturen leverde dubbele of overgeslagen regels op. Lukt het afvinken niet,
dan stopt de run. Draai dat niet terug.

Mailadressen worden per run bij Genkgo opgehaald en nergens bewaard; de app
slaat van spelers alleen naam en persoonsnummer op.

## Regels en remmen rond de mails

**De selectie van dinsdag en donderdag krijgt nooit een boetemail.** Die
groepen melden zich af in hun eigen appgroep, dus een ontbrekend vinkje zegt
daar niets. Staat als `GEEN_BOETES` in de Worker, op **Genkgo-nummer** en niet
op naam: de groeps-id komt van de groepsnaam en verandert bij het minste of
geringste, en dan zou de regel stil vervallen. De vrijdaggroep *Selectie / 4*
(18113) hoort er **niet** bij en krijgt gewoon boetes. Besluit van Floris,
22-09-2026.

**Drie remmen in het Apps Script**, voor het geval er iets stuk is:

- `MAX_PER_RUN = 40`. Meer klaar dan dit is geen drukke week maar een storing,
  bijvoorbeeld een hernoemde groep waardoor alle sleutels veranderen en de hele
  historie binnen het venster van 21 dagen opnieuw mailbaar wordt. Dan gaat er
  niets uit, wordt er niets afgevinkt, en krijgt de fiscus bericht.
- `MAX_PER_PERSOON = 1` per dag. Drie mails op een ochtend leest als spam, ook
  als ze kloppen. De rest blijft staan en gaat de dagen erna, een per dag.
- Na elke run die iets verstuurde gaat er een samenvatting naar `MELD_AAN` met
  wie er bericht heeft gehad. Er gebeurt dus nooit iets in stilte.

**Verzenden met MailApp, niet GmailApp.** GmailApp legt van elk bericht een
kopie in Verzonden, en bij tientallen per ochtend loopt die map van de fiscus
vol met post die hij zelf nooit schreef. MailApp verstuurt vanaf hetzelfde
adres en bewaart niets. Wat je opgeeft is het teruglezen in Gmail; daarvoor is
de dagelijkse samenvatting naar `MELD_AAN` in de plaats gekomen.

Let op: MailApp vraagt een ander OAuth-recht dan GmailApp. Na deze wissel moet
de eigenaar het script eenmalig opnieuw goedkeuren, anders faalt de trigger met
"Authorization required".

**Antwoorden gaan naar motivator@tam.nl.** De mail vertrekt vanaf
fiscus@tam.nl, want het gaat over boetes, maar de vragen die erop komen gaan
over de training zelf. `replyTo` is geen doorsturen: het bericht gaat alleen
naar de speler, alleen wie op Beantwoorden drukt komt bij de trainingsleider
uit.

**Let op bij triggers:** een tijdtrigger in Apps Script geeft een
gebeurtenisobject mee als eerste argument. `verstuurNietGekomen(droog)` kreeg
dat object, en dat is waar, dus de trigger draaide van 17 tot 22 september een
droge test zonder dat iemand iets kreeg. Het logboek stond vol met ZOU MAILEN.
Zet een vlag daarom nooit op de eerste plaats van een functie die een trigger
aanroept; die staat nu in `draaiVerzending()`.

## Twee percentages, niet één

Verwar ze niet, want ze reageren verschillend op een speler erbij:

- **Per speler**: aanwezig gedeeld door de trainingen die voor hem meetellen.
  Begint bij zijn `playerSince`, dus instromen verlaagt zijn percentage niet.
- **Gemiddelde opkomst van de groep**: aanwezigen gedeeld door het aantal
  plaatsen. Dat aantal wordt **per trainingsdag** geteld, alleen de spelers die
  er toen in zaten. Werd eerst gedeeld door het aantal spelers van vandaag, ook
  voor trainingen van weken terug; dan zakte het gemiddelde van een hele groep
  zodra er iemand bij kwam. Bij twaalf spelers en drie ingevulde trainingen was
  dat 75% naar 69% zonder dat er iets aan de opkomst veranderde.

## Verplaatsen wist de openstaande boetes, en dat is met opzet

Haal je iemand uit een groep, dan verdwijnen zijn nog niet verstuurde regels
voor die groep meteen. De lijst wordt elke ochtend opgebouwd door per groep de
huidige spelers langs te lopen, dus wie er niet meer in zit levert niets op. Er
wordt niets afgevinkt; de regel bestaat gewoon niet meer. Zet je hem er weer
in, dan komt de regel ook niet terug, want de sync zet zijn instapdatum dan op
vandaag en de gemiste training ligt daarvoor.

**Dit is geen bug en moet niet gerepareerd worden.** Besluit van Floris,
17-09-2026: wie verplaatst wordt zat kennelijk op een trainingstijd die niet
paste, dus die gemiste trainingen zeggen weinig en hij begint met een schone
lei. Al verstuurde berichten blijven wel staan.

Gevolg om te kennen: uit een groep halen en er weer in zetten is daarmee een
knop waarmee je iemands openstaande boetes wist. Wil een volgend bestuur dat
anders, dan moet de wachtrij losgekoppeld worden van het huidige
groepslidmaatschap: de hele regel bewaren in plaats van alleen de sleutel, en
hem laten staan tot hij verstuurd of bewust afgevinkt is.

## Back-ups

Drie kopieën bij drie partijen, allemaal op zondag:

| Waar | Door |
| --- | --- |
| Cloudflare KV, `backup:<datum>` | de Worker zelf, 03:00 |
| Drive, map *Aanwezigheid trainingen* (gedeelde drive, id `13xIpjVi3aHWHZ40jZXzSW9UGYasELxUL`) | `backupNaarDrive` in het Apps Script, 04:00 |
| `backups/` op Floris' laptop | `scripts/backup-lokaal.sh` via launchd, 04:00 |

De kopie in KV staat in dezelfde namespace als de live gegevens en is dus geen
echte back-up. Behandel de andere twee als de echte.

## Archief

Een afgesloten trainingsronde gaat naar `archief:<seizoen>-<ronde>` in KV.
Dat gebeurt op twee momenten:

- **Bij een bewuste overstap** in `/admin/sync`: alleen als het verzoek zelf
  een `ronde` meestuurt, de gekozen ronde afwijkt van de opgeslagen, en het
  geen terugval is. Er zit geen datum of cron op.
  Dit is de belangrijkste: de sync koppelt de nieuwe groepen aan de bestaande
  en overschrijft ze, dus zonder archivering is het eindoverzicht van de
  afgesloten ronde daarna niet meer op te vragen, terwijl je dat nodig hebt om
  de boetes te innen.
- **Handmatig** via `/admin/archiveer` en de knop in de instellingen. Zonder
  `wissen` maak je alleen een kopie; met `wissen: true` gaan daarna de vinkjes,
  `excused`, `cancelled` en `playerSince` weg.

Het archief staat op zichzelf. De afmeldingen worden erin bevroren als
`afgemeld: {datum: [namen]}` per groep, want `afmeldingen` in KV gaat straks
over de nieuwe ronde en de oude planning is dan niet meer op te vragen. Zonder
die bevriezing zou een archief zeggen dat niemand zich ooit had afgemeld.

Alleen aanwezigheid gaat mee. Wie er gemaild is en welke boetes eruit kwamen
bewaren we hier bewust niet; die keuze is van Floris, 16-09-2026.

Bekijken kan in de app onder `#archief/<id>`, per trainer of per speler,
afdrukbaar. `archiefStats()` in de frontend rekent los van `calcGroupStats()`,
omdat het archief zijn eigen afmeldingen meedraagt. Die twee moeten wel
dezelfde uitkomst geven; dat is bij de bouw op 481 spelers gecontroleerd.

## Koppeling met Genkgo

- Integratie-API `https://tam.genkgo.app/_/integration/api/v1`, alleen lezen,
  token in het secret `GENKGO_API_TOKEN` (lokaal `worker/.env.local`).
- `PLANNING_MAP = 3433`. `vindTrainingsronde()` loopt Planning → seizoen
  (`/^\d{4}-\d{4}$/`) → Training → trainingsronde en telt de groepen per ronde.
  Hij blijft op de opgeslagen ronde zolang die groepen heeft en kiest nooit een
  lege ronde. Daardoor loopt het jaarlijks door en breekt het niet als Niels de
  indeling over een paar dagen uitsmeert.
- Afmeldingen komen niet uit de API maar van de beheerpagina, via
  `worker/afmeldingen.js` met de cookies `gsitesess1` en `gadminsess`
  (`GENKGO_UID` / `GENKGO_PASSWORD` als secrets).
- **Bekende bug:** Genkgo zet afzeggers en overnemers in één kolom. De parser
  telt die nog door elkaar, zo'n 16 namen. Trap er niet in dat iemand zich heeft
  afgemeld terwijl hij juist een training overnam.
- De indeling wordt **niet** automatisch overgenomen. Iemand klikt Controleren
  en daarna Toepassen. Dat is met opzet: je wilt zien wat er verandert. Dat is
  de enige handmatige stap die overblijft.

### Twee dingen die hier stil mis konden gaan

`vindTrainingsronde` deed `Number(huidige.ronde)` terwijl `data.genkgo.ronde`
een object `{id, naam}` is. Dat werd `NaN`, dus de keuze viel altijd terug op
`gevuld[gevuld.length - 1]`: de hoogste gevulde ronde. De app zou dus
overspringen zodra de nieuwe ronde zijn eerste groep kreeg, precies wat het
commentaar erboven zegt te voorkomen. Het bleef onzichtbaar omdat ronde 2 leeg
was. Vergelijk voortaan met `idVan()`, dat allebei de vormen aankan.

`keuze.terugval` zegt dat de opgeslagen ronde niet meer in Genkgo staat. Dan
wordt er niet gearchiveerd en niet leeggemaakt: dat hoort een besluit te zijn,
geen gevolg van iets dat in Genkgo is weggehaald.

De proefversie van een overstap telt de trainingen van de lopende ronde die de
trainer nog niet heeft ingevuld en zet dat als waarschuwing bovenaan het plan.
Die tellen namelijk nergens in mee, ook niet in het archief.

## Valkuilen die tijd hebben gekost

**Uitrollen frontend.** Alleen `publiek/` uitrollen, vanuit de goede map, en
`Deno.serve` mag geen vaste poort binden. Zie de losse memory
`aanwezigheid-deploy-valkuilen`.

**Cloudflare rolt geleidelijk uit.** De eerste 10 tot 30 seconden na
`wrangler deploy` beantwoorden oude en nieuwe versies door elkaar. Een nieuw
eindpunt dat "Not found" geeft betekent dus niets; probeer opnieuw. Dit heeft
een keer een schakelaar op de verkeerde stand achtergelaten.

**launchd.** Zie de memory `launchd-node-valkuil`. Kort: node staat niet op de
PATH van launchd, en de node in `/usr/local/bin` is te oud voor wrangler. Test
met `env -i HOME=$HOME USER=$USER PATH=/usr/bin:/bin:/usr/sbin:/sbin ...`.

**De Apps Script-editor.** De functiekiezer reageert niet op klikken vanuit
browserautomatisering, hoe je de coördinaten ook omrekent. Wat wel werkt:

- Plakken lukt alleen na een **echte muisklik** in de editor. Focus zetten met
  JavaScript is niet genoeg.
- Schermafbeeldingcoördinaten zijn niet de coördinaten van de pagina. Reken om
  met `frame / window.innerWidth` (was 1381/1300).
- Controleer achteraf met `monaco.editor.getModels()[0].getValue()`, niet met
  `innerText`: de editor rendert alleen wat in beeld staat.
- Na opslaan springt de functiekiezer terug naar de eerste functie. De knop
  Uitvoeren werkt wel gewoon. Laat het kiezen van een functie dus aan Floris.

**Cloudflare staat 50 subrequests per aanroep toe.** Daarom haalt
`/admin/niet-gekomen` hoogstens 45 personen per keer op en knipt hij de pagina
af op de regel waar de 46e persoon zou beginnen. Simpelweg de eerste 45 regels
pakken ging mis: dan komen er regels mee van iemand die er niet bij zat en die
krijgen geen adres.

## Schrijfstijl

Nederlands, geen em-dashes (dat leest als AI), "TAM" en niet "T.A.M.",
ondertekenen met "Met sportieve groet, Bestuur 63 der Tennisclub Albertus
Magnus". Korte zinnen, geen ingewikkelde constructies. Commentaar in de code
legt uit *waarom* iets zo is, niet wat de regel doet.

## Nog open

**De stand van zaken van 22-09-2026 staat in `../STAND-2026-09-22.md`.** Lees
die eerst: daar staat waarom de mails uit staan, wat er klaarligt maar nog niet
is ingezet, en welke twee presentielijsten nog nagetrokken moeten worden.

- De overnemers-parser in `afmeldingen.js`.
- Afmelden voor trainingen via de Youmie-app: onderzoek en plan in
  `docs/afmelden-via-youmie.md` (2 okt 2026). Eerst een Webview naar
  `tam.nl/mijn-profiel/mijn-planning`; eigen afmeldpagina alleen als dat wringt.
- De begrotingstoelichting voor de OALV zegt nog 10:00 in plaats van 09:00.
- Het mailadres van Kristjan Liiv ontbreekt in de trainerslijst
  (`docs/trainers-genkgo.csv`).
- Frans Wouters heeft nog trainingen openstaan.
- Bij Genkgo navragen of losse trainersaccounts met eenmalige aanmelding kunnen,
  en melden dat "Download voorbeeld" bij de importfunctie een interne fout geeft.

## Koppeling met de TAM-app (in opbouw, 28-11-2026, nog niet uitgerold)

Besluit Floris 28-11-2026: afmelden en aanwezigheid gebeuren volledig hier, niet meer in Genkgo. De TAM-app
(`~/projects/tam/tam-app`) is de voorkant voor leden. Code in `worker/app.js`, test in
`worker/test/app-afmeldingen.test.mjs` (`node test/app-afmeldingen.test.mjs ../backups/<back-up>.json`).

- `GET /app/trainingen?lid=`, `POST /app/afmelden`, `POST /app/afmelding-intrekken`, alleen met header
  `X-App-Sleutel` (secret `APP_SLEUTEL`; zonder secret alles dicht).
- App-afmeldingen staan in **D1** (binding `DB`, tabellen `afmeldingen` en `afmeldlog`), niet in KV. KV `afmeldingen`
  blijft alleen Genkgo. Alles wat afmeldingen leest gaat via `metAppAfmeldingen()` / `voegAppToe()`: trainerslijst,
  boetes (`nietGekomen`), archief, sync-voorproef. Nieuwe lezer erbij? Ook via die functies, anders krijgt wie zich
  via de app afmeldde alsnog een boete.
- Back-ups: `/admin/export` geeft `app` mee (Drive), de zondagse KV-kopie schrijft `backup:<datum>:app`, het
  laptopscript haalt D1 op (en schrijft `null` als dat niet lukt).
- **Overnemen** (28-11-2026): `GET /app/open?lid=` (vrije plekken komende 14 dagen, je eigen overnames, teller)
  en `POST /app/overnemen` / `/app/overname-intrekken` {lid, naam, groep, datum}. Tabel `overnames`
  (migratie 0002), logboek in `afmeldlog`. Een plek komt vrij door een afmelding (Genkgo of app), min de overnames in
  Genkgo (alleen als aantal bekend). Tellen en invoegen in één SQL-opdracht, dus de laatste plek gaat naar één lid.
  Maximaal 2 per trainingsronde (besluit 28-11-2026), ook in de SQL-opdracht. Overnemen kan tot de begintijd uit de groepsnaam, intrekken tot 09:00. Een afmelding intrekken kan niet meer als je
  plek al is overgenomen. De trainer ziet de invallers bij naam in de rij "Invallers (app)" (`dag.invallers` uit
  `voegAppToe`). Bewust niet: voorrang bij roulatie. Vrije plek = alleen een afmelding, niet de capaciteit. Genkgo-overnames tellen niet mee in de teller.
- Vóór de eerste uitrol: `npx wrangler d1 create aanwezigheid`, id in `wrangler.toml` (staat nu op een nep-id, zodat
  een uitrol faalt), `npx wrangler d1 migrations apply aanwezigheid --remote`, `APP_SLEUTEL` zetten.
