-- Tabelle für die Analyse (D1). Anlegen mit:
--   wrangler d1 execute deineschrift-analytics --remote --file=analytics/schema.sql
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,        -- Zeitpunkt in Millisekunden
  type TEXT NOT NULL,         -- 'pv' (Seitenaufruf), 'click', 'consent'
  path TEXT NOT NULL,
  vid TEXT,                   -- Besucher-ID, nur bei Seitenaufrufen gespeichert
  country TEXT,               -- Ländercode aus Cloudflare, z. B. 'DE'
  device TEXT,                -- desktop | mobile | tablet
  ref TEXT,                   -- Herkunft (nur Host), nur bei Seitenaufrufen
  val TEXT,                   -- utm_source bzw. Zustimmung yes/no
  x REAL,                     -- Klick-Position in % der Seitenbreite
  y REAL                      -- Klick-Position in % der Seitenhöhe
);
CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
CREATE INDEX IF NOT EXISTS events_path_ts ON events (path, ts);
