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

-- KI-Verbrauch je Nutzer und Tag (analytics/ki.mjs). who: täglich wechselnde Prüfsumme der IP, nicht die IP.
-- Wird täglich für alle Tage vor heute gelöscht.
CREATE TABLE IF NOT EXISTS ki_usage (
  day TEXT NOT NULL,          -- 'YYYY-MM-DD' (UTC)
  who TEXT NOT NULL,
  used INTEGER NOT NULL,      -- verbrauchte Neurons
  PRIMARY KEY (day, who)
);
