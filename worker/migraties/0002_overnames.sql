-- Training overnemen via de app: een lid neemt de plek in van iemand die zich heeft afgemeld.
-- Het logboek staat in afmeldlog (actie 'overgenomen' / 'overname-ingetrokken').
CREATE TABLE overnames (
  groep INTEGER NOT NULL,         -- Genkgo-groepsnummer
  datum TEXT NOT NULL,            -- YYYY-MM-DD
  lid INTEGER NOT NULL,           -- lidnummer (Genkgo-id uit de contributiemappen)
  naam TEXT NOT NULL,
  tijd TEXT NOT NULL,
  PRIMARY KEY (groep, datum, lid)
);
