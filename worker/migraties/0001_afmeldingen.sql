-- Afmeldingen uit de TAM-app. Zie app.js voor het waarom (D1 i.p.v. KV).
-- groep = Genkgo-id van de trainingsgroep, lid = Genkgo-id van het lid (zoals in playerIds),
-- naam = de naam zoals die in de groep staat (daarop matchen trainerslijst en boetes).
CREATE TABLE afmeldingen (
  groep  INTEGER NOT NULL,
  datum  TEXT    NOT NULL,
  lid    INTEGER NOT NULL,
  naam   TEXT    NOT NULL,
  tijd   TEXT    NOT NULL,
  PRIMARY KEY (groep, datum, lid)
);

-- Alles wat er gebeurt, ook intrekken. Nooit wissen: dit is het bewijs bij een betwiste boete.
CREATE TABLE afmeldlog (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  tijd   TEXT    NOT NULL,
  groep  INTEGER NOT NULL,
  datum  TEXT    NOT NULL,
  lid    INTEGER NOT NULL,
  naam   TEXT    NOT NULL,
  actie  TEXT    NOT NULL   -- 'afgemeld' of 'ingetrokken'
);
