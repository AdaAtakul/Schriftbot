// Dauer von „Alles ausfüllen“ schätzen. Gemini meldet keinen Fortschritt, also gibt es nur eine Schätzung:
// erst aus der Größe des Blatts (Lücken, Seiten, Dateien), danach aus den eigenen letzten Läufen.
// Die Leiste füllt sich nach dieser Schätzung und springt erst auf 100 %, wenn Gemini wirklich fertig ist.
const KEY = 'ki-dauer', KEEP = 5;

export function readRuns() {
  try { const r = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(r) ? r : []; } catch { return []; }
}
const writeRuns = runs => { try { localStorage.setItem(KEY, JSON.stringify(runs)); } catch {} };

// → { base, est, lo, hi, learned }: Sekunden; lo/hi: Spanne für die Anzeige; learned: Zahl der gemessenen Läufe
export function estimate(lines, pages, files, runs = readRuns()) {
  // shortcut: Faustwerte ohne Messung (8 s + 0,6 s je Lücke + 3 s je Seite + 2 s je Datei); die gemessenen Läufe ersetzen sie nach und nach
  const base = 8 + 0.6 * lines + 3 * pages + 2 * files;
  const ks = runs.map(r => r.k).filter(k => k > 0).sort((a, b) => a - b);
  const k = ks.length ? ks[ks.length >> 1] : 1, [lo, hi] = ks.length >= 3 ? [0.85, 1.3] : [0.6, 1.8];
  return { base, est: base * k, lo: Math.max(1, Math.round(base * k * lo)), hi: Math.round(base * k * hi), learned: ks.length };
}

// Gemessenen Lauf merken (nur die letzten 5); gibt die neue Liste zurück
export function remember(base, seconds, runs = readRuns(), save = writeRuns) {
  if (!(base > 0) || !(seconds >= 2)) return runs; // zu kurz = vermutlich Fehler oder Abbruch
  const next = [...runs, { k: +(seconds / base).toFixed(3), at: Date.now() }].slice(-KEEP);
  save(next);
  return next;
}

// Anteil 0..1 nach t Sekunden bei geschätzter Dauer est: steigt zügig, wird gegen Ende langsamer, bleibt unter 0,92
export const progressAt = (t, est) => 0.92 * (1 - Math.exp(-1.8 * t / Math.max(est, 1)));

export function etaText(t, est) {
  const left = est - t;
  return left > 8 ? `noch etwa ${Math.round(left / 5) * 5} s` : left > 0 ? 'gleich fertig' : 'dauert etwas länger …';
}
