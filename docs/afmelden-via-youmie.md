# Afmelden voor trainingen via de Youmie-app

Stand: 2 oktober 2026. Optie A is ingesteld: Meer-menu-item **"Afmelden
training"** (Youmie item-id 873), type Webview, gepubliceerd, direct onder
"Mijn foto's". Het inlogformulier op de beveiligde pagina post naar
`f/login/dologin?redir=/mijn-profiel/mijn-planning`, dus na inloggen kom je op
de planning uit. **Nog te doen: de telefoontest uit stap 2 hieronder.**

## Hoe het nu werkt

Een lid meldt zich af op **tam.nl/mijn-profiel/mijn-planning**. Die pagina toont
zijn eigen trainingen met per datum een link **Afmelden**, een gewone GET op
`mijn-profiel/mijn-planning?posttraining=<id>`. Daarvoor is alleen de
inlogsessie van de site nodig (cookie `gsitesess1`). Zonder sessie geeft de
pagina een 401 met het inlogformulier **in de pagina zelf**, met vinkje
"Blijf ingelogd". De pagina is responsive en werkt op een telefoon.

Genkgo zet de afmelding in de planning van de trainingsgroep. De Worker van deze
app leest dat om 10:00 uit de beheerpagina (`worker/afmeldingen.js`). De
afmeldtermijn is 09:00 op de dag zelf.

Cijfers uit de eerste twee weken van de ronde (backup 17-09-2026): 290
afmeldingen, 14 overnames, 8 aanmeldingen. Afmelden is dus de kernfunctie;
overnemen is bijzaak.

## Wat niet kan

- **Genkgo heeft geen schrijfkant.** De integratie-API is alleen-lezen en kent
  geen planning. In de beheeromgeving kan een beheerder bij een trainingstijd
  alleen reserves en baan aanpassen, niet iemand afmelden. Een afmelding in
  Genkgo kan dus alleen door het lid zelf, met zijn eigen sessie.
- **Youmie kent geen planning-type.** Items in het Meer-menu zijn: Lijst met
  meerdere items, Tekstpagina, PDF, Webview, Formulier, Prikbord, Fotoalbum,
  Agenda, Almanak. De Genkgo-koppeling van Youmie synct leden, groepen en
  profielen, en optioneel evenementen. Trainingen zijn geen evenementen.
- **De webview geeft niets over het lid mee** (geen parameters, headers of
  cookies; getest 29-09-2026 op iPhone). Opslag in de webview blijft wel
  bewaard na afsluiten van de app.
- Maatwerk door Zooma stuit op hetzelfde: zij kunnen niet in Genkgo schrijven
  en zouden net als wij moeten scrapen. Niet aanvragen.

## Optie A: Webview naar de bestaande pagina (aanbevolen, nu doen)

Meer-menu-item **"Afmelden training"**, type Webview, URL
`https://tam.nl/mijn-profiel/mijn-planning`. Het lid logt één keer in met
"Blijf ingelogd" en ziet daarna meteen zijn trainingen met de Afmelden-knop.
Er verandert niets aan Genkgo, de Worker of de boetes.

Kosten: een kwartier instellen, een avond testen.

Stappen:

1. Youmie admin > Meer menu > Add Item. Titel "Afmelden training", type
   Webview, URL hierboven, Gepubliceerd aan. Create moet Floris zelf klikken
   (de automatisering mag geen Youmie-formulieren opslaan). Slepen tot onder
   "Mijn foto's".
2. Testen op iPhone en Android, uitgelogd beginnen:
   - verschijnt het inlogformulier in de pagina en kom je na inloggen op de
     planning uit, of op de homepage?
   - werkt de Afmelden-link, en staat de afmelding daarna in de Genkgo-planning
     van de groep?
   - app helemaal afsluiten en opnieuw openen: nog ingelogd?
   - na een week nog ingelogd? (levensduur van "Blijf ingelogd" is onbekend)
3. Pas als dat klopt: bekendmaken via Nieuws en een pushbericht in Youmie, en
   de tekst op tam.nl/tennis/training/trainingsboetes en in
   `docs/mail-niet-gekomen.md` aanvullen met "of via de app".
4. Later eventueel een item type "Lijst met meerdere items" genaamd "Training"
   met drie sub-items: Afmelden, Training overnemen
   (`tam.nl/mijn-profiel/training-overnemen`) en Trainingsboetes.

Risico's: leden die hun tam.nl-wachtwoord kwijt zijn (de herstelmail opent in
Safari, niet in de webview, dus daarna opnieuw inloggen in de app), en een
Genkgo-sessie die eerder verloopt dan gehoopt. Blijkt dat laatste het geval,
dan is optie B het antwoord.

## Optie B: eigen pagina "Mijn trainingen" (als A te veel wrijving geeft)

Een eigen pagina, in de webview van Youmie, met de inlog van het fotoboek
(eenmalige code per mail, 30 dagen ingelogd) en een eigen afmeldknop. De
afmeldingen landen in de opslag van deze app, naast die uit Genkgo.

Kosten: een à twee dagen bouwen.

Onderdelen:

1. **Identiteit.** De code-per-mail van de fotoboek-gateway hergebruiken
   (Resend staat al ingericht). Het mailadres koppelen aan het Genkgo-
   persoonsnummer via de integratie-API (`/organization/entry`); alleen nummer
   en adres opslaan, verder niets.
2. **Worker.** `GET /mijn/trainingen`: de groepen waar het persoonsnummer in
   `playerIds` staat, met komende datums en status. `POST /mijn/afmelden`
   (en ongedaan maken) met controle op de termijn van 09:00 Amsterdamse tijd,
   weggeschreven in een eigen KV-sleutel `afmeldingen-app`.
3. **Samenvoegen.** Overal waar `afmeldingen.perGroep[g][datum].afzeggers`
   wordt gelezen (statistiek, niet-gekomen-lijst, archiefbevriezing) de
   app-afmeldingen erbij nemen, met een markering zodat de trainer ziet waar
   ze vandaan komen.
4. **Pagina.** Klein scherm in `publiek/` (of de gateway), geopend in Youmie
   met `?bron=app`, in de stijl van het fotoboek.

Wat je inlevert: deze afmeldingen staan niet in Genkgo, dus ook niet op
"Training overnemen" op tam.nl. Met 14 overnames op 290 afmeldingen is dat
te overzien; overnemen kan later in dezelfde pagina. En er zijn dan twee
bronnen van waarheid, die alleen in deze app samenkomen.

## Afgevallen

- **Youmie-formulier "Afmelden training"** met mail naar een postbus en een
  Apps Script dat de mail leest. Geen controle op wie het invult, breekbaar
  parsen, de termijn alleen te bewaken op het tijdstip van de mail. Hooguit
  een noodoplossing als tam.nl langdurig plat ligt.
- **Maatwerk door Zooma**: zie "Wat niet kan".

## Besluit

Optie A deze week instellen en twee weken aankijken. Optie B alleen bouwen als
leden structureel uitgelogd raken of de Genkgo-inlog te veel vragen oplevert.
