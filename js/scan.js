// Scan-Import, Phase 1 (digitale Seiten): Buchstaben eines geschriebenen Wortes aus dem Bild lösen, auf ihre
// Mittellinie verdünnen und als Striche im Maß der Schrift speichern (Grundlinie y = 0, x-Höhe y = −1).
// Nur freistehende Buchstaben: berühren sich zwei, wird das Wort übersprungen. Ohne DOM, in Node testbar.
import { simplify } from './export.js';

export const DARK = 110; // dunkler als das: Tinte (helle Papierlinien bleiben draußen)
const DESC = new Set([...'gjpqyß']), XLET = new Set([...'acemnorsuvwxzäöü']), PUNCT = new Set([...'.,;:!?\'"„“”‚‘’-–()']);

// Tintenmaske eines Ausschnitts (1 = Tinte)
export function inkMask(img, x0, y0, w, h) {
  const m = new Uint8Array(w * h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * img.width + x0 + x) * 4;
    m[y * w + x] = d[i + 3] > 128 && 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < DARK ? 1 : 0;
  }
  return m;
}

// Zusammenhängende Tintenflächen (8 Nachbarn): [{ px: [Index …], x0, x1, y0, y1 }]
export function components(m, w, h, minPx = 4) {
  const seen = new Uint8Array(w * h), out = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const px = [], stack = [s];
    seen[s] = 1;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p / w) | 0;
      px.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, q = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && m[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    if (px.length >= minPx) out.push({ px, x0, x1, y0, y1 });
  }
  return out;
}

// Punkte und Striche über einem Buchstaben (i, j, ä, ö, ü) gehören zum Buchstaben darunter:
// Flächen, die sich waagerecht zu mehr als der Hälfte der schmaleren überlappen, werden zusammengelegt.
export function groupColumns(comps) {
  const groups = [];
  for (const c of [...comps].sort((a, b) => a.x0 - b.x0)) {
    const g = groups.find(g => Math.min(g.x1, c.x1) - Math.max(g.x0, c.x0) + 1 > 0.5 * Math.min(g.x1 - g.x0 + 1, c.x1 - c.x0 + 1));
    if (g) { g.px.push(...c.px); g.x0 = Math.min(g.x0, c.x0); g.x1 = Math.max(g.x1, c.x1); g.y0 = Math.min(g.y0, c.y0); g.y1 = Math.max(g.y1, c.y1); g.parts++; }
    else groups.push({ ...c, px: [...c.px], parts: 1 });
  }
  return groups.sort((a, b) => a.x0 - b.x0);
}

// Zhang-Suen-Verdünnung: Tinte auf eine Pixel breite Mittellinie
export function thin(m, w, h) {
  const a = m.slice(), at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : a[y * w + x]);
  for (let changed = true; changed;) {
    changed = false;
    for (const step of [0, 1]) {
      const del = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!a[y * w + x]) continue;
        const n = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
        const b = n.reduce((s, v) => s + v, 0);
        let t = 0;
        for (let k = 0; k < 8; k++) if (!n[k] && n[(k + 1) % 8]) t++;
        const ok = step === 0 ? !(n[0] && n[2] && n[4]) && !(n[2] && n[4] && n[6]) : !(n[0] && n[2] && n[6]) && !(n[0] && n[4] && n[6]);
        if (b >= 2 && b <= 6 && t === 1 && ok) del.push(y * w + x);
      }
      for (const p of del) a[p] = 0;
      if (del.length) changed = true;
    }
  }
  return a;
}

// Mittellinie als Linienzüge verfolgen: erst von Enden aus, dann übrige Schleifen (z. B. o)
export function trace(sk, w, h) {
  const left = sk.slice(), nb = p => {
    const x = p % w, y = (p / w) | 0, out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h && left[ny * w + nx]) out.push(ny * w + nx);
    }
    return out;
  };
  const walk = start => {
    const line = [];
    for (let p = start; p !== undefined;) { left[p] = 0; line.push([p % w, (p / w) | 0]); p = nb(p)[0]; }
    return line;
  };
  const lines = [];
  for (let pass = 0; pass < 2; pass++) {
    for (let p = 0; p < left.length; p++) if (left[p] && (pass === 1 || nb(p).length === 1)) lines.push(walk(p));
  }
  return lines;
}

// Wort im Bild → freistehende Buchstaben mit Grundlinie und x-Höhe (Pixel). Passt die Zahl der
// Buchstaben nicht zur Zahl der Tintengruppen (berührende Buchstaben), gibt es nichts zurück.
export function lettersOfWord(img, text, box) {
  const chars = [...String(text)].filter(c => c.trim());
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const w = Math.min(img.width - x0, Math.ceil(box.w)), h = Math.min(img.height - y0, Math.ceil(box.h));
  if (!chars.length || w < 3 || h < 3) return [];
  const mask = inkMask(img, x0, y0, w, h);
  const groups = groupColumns(components(mask, w, h));
  if (groups.length !== chars.length) return [];
  const med = v => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };
  const base = med(groups.filter((g, i) => !DESC.has(chars[i]) && !PUNCT.has(chars[i])).map(g => g.y1)) ?? Math.max(...groups.map(g => g.y1));
  const xh = med(groups.filter((g, i) => XLET.has(chars[i])).map(g => g.y1 - g.y0 + 1));
  return groups.map((g, i) => ({ ch: chars[i], g, mask, w, h, base, xh }));
}

// Buchstabe → Striche im Maß der Schrift und Ampel ('ok' übernehmen, 'check' prüfen, 'bad' weglassen).
// pageXh: x-Höhe der Seite (Pixel), falls das Wort selbst keine x-Höhen-Buchstaben hat.
export function toGlyph(it, pageXh) {
  const { ch, g, mask, w, base } = it, xh = it.xh || pageXh;
  if (!xh) return { ch, strokes: [], status: 'bad', why: 'Größe unbekannt' };
  const bw = g.x1 - g.x0 + 3, bh = g.y1 - g.y0 + 3, sub = new Uint8Array(bw * bh);
  for (const p of g.px) sub[((p / w | 0) - g.y0 + 1) * bw + (p % w) - g.x0 + 1] = mask[p];
  const lines = trace(thin(sub, bw, bh), bw, bh);
  let t = 0;
  // shortcut: fester Druck 0,5 statt aus der Strichdicke, reicht für digitale Stifte mit gleichmäßiger Breite
  const strokes = lines.map(l => {
    const pts = simplify(l, 0.6).map(([x, y]) => [
      Math.round((x + g.x0 - 1 - g.x0) / xh * 1000) / 1000, Math.round((y + g.y0 - 1 - base) / xh * 1000) / 1000, 0.5, (t += 8)]);
    return pts.length === 1 ? [...pts, [pts[0][0] + 0.02, pts[0][1] + 0.02, 0.5, (t += 8)]] : pts;
  }).filter(s => s.length >= 2).sort((a, b) => a[0][1] - b[0][1] || a[0][0] - b[0][0]);
  const hgt = (g.y1 - g.y0 + 1) / xh, off = (base - g.y1) / xh;
  const isX = XLET.has(ch), isP = PUNCT.has(ch), isD = DESC.has(ch);
  const sizeOk = isP || (isX ? hgt > 0.7 && hgt < 1.4 : hgt > 1.1 && hgt < 2.6);
  const sizeFar = !isP && (isX ? hgt < 0.5 || hgt > 1.8 : hgt < 0.8 || hgt > 3.2);
  const baseOk = isP || isD || Math.abs(off) < 0.3, baseFar = !isP && !isD && Math.abs(off) > 0.6;
  const why = [];
  if (!strokes.length) why.push('keine Striche');
  if (sizeFar) why.push('Größe passt nicht'); else if (!sizeOk) why.push('Größe auffällig');
  if (baseFar) why.push('nicht auf der Linie'); else if (!baseOk) why.push('leicht neben der Linie');
  if (strokes.length > 6) why.push('viele Striche');
  const status = !strokes.length || sizeFar || baseFar ? 'bad' : why.length ? 'check' : 'ok';
  return { ch, strokes, status, why: why.join(', ') };
}
