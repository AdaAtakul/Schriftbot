// Scan-Import (digitale Seiten): Buchstaben einer geschriebenen Seite aus dem Bild lösen, auf ihre Mittellinie
// verdünnen und als Striche im Maß der Schrift speichern (Grundlinie y = 0, x-Höhe y = −1). Nur freistehende
// Buchstaben; sich berührende erkennt buchstaben.js als „none“. Ohne DOM, in Node testbar.
import { simplify } from './export.js';

export const DARK = 110; // dunkler als das: Tinte (helle Papierlinien bleiben draußen)
const DESC = new Set([...'gjpqyß']), XLET = new Set([...'acemnorsuvwxz']), PUNCT = new Set([...'.,;:!?\'"„“”‚‘’-–()']);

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

const med = (v, q = 0.5) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : null; };

// Ganze Seite → Tintengruppen (Buchstaben samt i-Punkten) je Zeile, mit Grundlinie und x-Höhe der Zeile (Pixel).
// Ohne Texterkennung: welcher Buchstabe es ist, entscheidet danach buchstaben.js.
export function pageLetters(img) {
  const w = img.width, h = img.height, mask = inkMask(img, 0, 0, w, h);
  let comps = components(mask, w, h);
  if (!comps.length) return [];
  const hgt = c => c.y1 - c.y0 + 1, cy = c => (c.y0 + c.y1) / 2;
  const area = med(comps.map(c => c.px.length));
  const mainH = med(comps.filter(c => c.px.length >= area).map(hgt));
  comps = comps.filter(c => hgt(c) < 4 * mainH && c.x1 - c.x0 < 8 * mainH); // Linien, Rahmen, Zeichnungen weg
  const lines = [];
  for (const c of comps.filter(c => hgt(c) >= 0.5 * mainH).sort((a, b) => cy(a) - cy(b))) {
    const l = lines.find(l => Math.abs(l.cy - cy(c)) < 0.5 * mainH);
    if (l) { l.comps.push(c); l.cy += (cy(c) - l.cy) / l.comps.length; } else lines.push({ cy: cy(c), comps: [c] });
  }
  if (!lines.length) return [];
  // Kleines (Punkte, Kommas, Striche) zur nächsten Zeile; i-Punkte liegen über ihrer Zeile, daher nach unten bevorzugt
  for (const c of comps.filter(c => hgt(c) < 0.5 * mainH)) {
    const d = l => (cy(c) < l.cy ? (l.cy - cy(c)) * 0.6 : cy(c) - l.cy);
    lines.reduce((a, b) => (d(b) < d(a) ? b : a)).comps.push(c);
  }
  const out = [];
  for (const l of lines) {
    const groups = groupColumns(l.comps), big = groups.filter(g => hgt(g) >= 0.5 * mainH);
    const base = med(big.map(g => g.y1));
    // x-Höhe: die kleineren der Gruppen auf der Grundlinie (x-Buchstaben sind die häufigsten)
    const xh = med(big.filter(g => Math.abs(g.y1 - base) < 0.3 * mainH).map(hgt), 0.35) || mainH;
    for (const g of groups) out.push({ g, mask, w, h, base, xh });
  }
  // Zeile nur aus Großbuchstaben/Ziffern (Überschrift): ihre „x-Höhe“ ist die Versalhöhe → die der Seite nehmen
  const pageXh = med([...new Set(out.map(o => o.xh))]);
  for (const o of out) if (o.xh > 1.25 * pageXh) o.xh = pageXh;
  return out;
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
