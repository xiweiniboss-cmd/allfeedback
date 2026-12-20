-- Five-minute server and browser totals. No request or user identifiers.
CREATE TABLE IF NOT EXISTS media_window(
 slot INTEGER NOT NULL, site TEXT NOT NULL, route TEXT NOT NULL,
 n INTEGER NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, slow INTEGER NOT NULL,
 priced INTEGER NOT NULL, micros INTEGER NOT NULL,
 PRIMARY KEY(slot,site,route)
) WITHOUT ROWID;
-- Confirmed daily RedFox totals, entered only via authenticated same-origin requests.
CREATE TABLE IF NOT EXISTS media_invoice(
 day INTEGER NOT NULL,site TEXT NOT NULL, micros INTEGER NOT NULL CHECK(micros>=0),
 edited INTEGER NOT NULL, PRIMARY KEY(day,site)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS media_alert(
 slot INTEGER NOT NULL, site TEXT NOT NULL, route TEXT NOT NULL,
 reason TEXT NOT NULL, n INTEGER NOT NULL, affected INTEGER NOT NULL,
 PRIMARY KEY(slot,site,route,reason)
) WITHOUT ROWID;
