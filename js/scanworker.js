// Scan-Erkennung im Hintergrund (Web Worker): die Rechnerei blockiert so weder die Seite noch die Scanner-Animation.
// Ein: { img: ImageData, words: [{ text, x0, y0, x1, y1 }], chars: [Zeichen, die übernommen werden können] }
// Aus: { progress: 0..1 } zwischendurch, am Ende { items: [{ ch, strokes, status, why, conf }] } oder { error }.
import { pageLetters, toGlyph } from './scan.js';
import { loadModel, readGroup, readWord } from './buchstaben.js';

self.onmessage = async ({ data: { img, words, chars } }) => {
  try {
    const model = await loadModel(), allowed = new Set(chars), items = [];
    const letters = pageLetters(img), used = new Set();
    // Mit Text im PDF: je Wort nach dem bekannten Text zerlegen; sonst jede Gruppe frei erkennen.
    // Längere Wörter zuerst: ein Satzzeichen-„Wort“ soll keine Tinte des Nachbarworts an sich ziehen.
    const jobs = words.length ? [...words].sort((a, b) => b.text.length - a.text.length).map(wd => {
      const pad = 0.3 * (wd.y1 - wd.y0);
      const groups = letters.filter(it => {
        const cx = (it.g.x0 + it.g.x1) / 2, cy = (it.g.y0 + it.g.y1) / 2;
        return !used.has(it) && cx >= wd.x0 - 2 && cx <= wd.x1 + 2 && cy >= wd.y0 - pad && cy <= wd.y1 + pad;
      }).sort((a, b) => a.g.x0 - b.g.x0);
      groups.forEach(it => used.add(it));
      return { known: true, size: wd.text.length, run: () => readWord(model, groups, wd.text) };
    }) : letters.map(it => ({ known: false, size: 1, run: () => readGroup(model, it) }));
    const total = jobs.reduce((n, j) => n + j.size, 0) || 1;
    let done = 0;
    for (const [k, job] of jobs.entries()) {
      if (k % 4 === 0) self.postMessage({ progress: done / total }); // nach Buchstaben, nicht nach Wörtern
      done += job.size;
      // Bekannter Text: die Erkennung prüft nur noch, ob das Stück passt; daher mildere Schwellen
      const [low, high] = job.known ? [0.1, 0.5] : [0.45, 0.8];
      for (const r of job.run()) {
        if (!allowed.has(r.ch)) continue;
        const g = { ...toGlyph({ ...r.it, ch: r.ch }), conf: r.conf };
        // Unsichere Erkennung: nie grün, sehr unsicher rot
        if (r.conf < low) Object.assign(g, { status: 'bad', why: ['Erkennung unsicher', g.why].filter(Boolean).join(', ') });
        else if (r.conf < high && g.status === 'ok') Object.assign(g, { status: 'check', why: 'Erkennung unsicher' });
        items.push(g);
      }
    }
    self.postMessage({ items });
  } catch (err) {
    self.postMessage({ error: err.message || String(err) });
  }
};
