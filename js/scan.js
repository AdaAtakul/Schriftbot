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

// Mittellinie als Linienzüge: Skelett → Graph (Enden/Kreuzungen als Knoten, Pixelwege als Kanten).
// Stummel kürzer als spur (Pixel) fallen weg; an Kreuzungen werden Kanten, die am geradesten weiterlaufen,
// zu einem Strich verbunden. So wird ein in einem Zug geschriebenes „a“ nicht zu vielen Einzelstücken.
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
export function trace(sk, w, h, spur = 0) {
  const a = sk.slice();
  const nbrs = p => {
    const x = p % w, y = (p / w) | 0, out = [];
    for (const [dx, dy] of RING) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < w && ny < h && a[ny * w + nx]) out.push(ny * w + nx); }
    return out;
  };
  // Treppenstufen weg: Pixel, deren Nachbarn auch ohne sie zusammenhängen (sonst entstehen Schein-Kreuzungen)
  for (let p = 0; p < a.length; p++) {
    if (!a[p]) continue;
    const x = p % w, y = (p / w) | 0, n = RING.map(([dx, dy]) => (x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h ? a[(y + dy) * w + x + dx] : 0));
    const on = n.map((v, k) => (v ? k : -1)).filter(k => k >= 0);
    if (on.length < 2) continue;
    // Ring-Nachbarn hängen zusammen, wenn sie aneinander grenzen (auch zwei gerade Nachbarn über Eck, z. B. N und O)
    const seen = new Set([on[0]]), st = [on[0]];
    while (st.length) {
      const i = st.pop();
      for (const j of on) { const d = (j - i + 8) % 8; if (!seen.has(j) && (d === 1 || d === 7 || ((d === 2 || d === 6) && i % 2 === 0))) { seen.add(j); st.push(j); } }
    }
    if (seen.size === on.length) a[p] = 0;
  }
  // Knoten: Pixel mit ≠ 2 Nachbarn; benachbarte Knotenpixel bilden einen Knoten
  const node = new Int32Array(a.length).fill(-1), nodes = [];
  for (let p = 0; p < a.length; p++) {
    if (!a[p] || node[p] >= 0 || nbrs(p).length === 2) continue;
    const id = nodes.length, px = [p], st = [p];
    node[p] = id;
    while (st.length) for (const q of nbrs(st.pop())) if (node[q] < 0 && nbrs(q).length !== 2) { node[q] = id; px.push(q); st.push(q); }
    nodes.push({ x: px.reduce((s, q) => s + (q % w), 0) / px.length, y: px.reduce((s, q) => s + ((q / w) | 0), 0) / px.length });
  }
  const xy = p => [p % w, (p / w) | 0], used = new Uint8Array(a.length), edges = [], pairDone = new Set();
  for (let p = 0; p < a.length; p++) {
    if (node[p] < 0) continue;
    for (const q of nbrs(p)) {
      if (node[q] >= 0) { // zwei Knoten direkt nebeneinander
        const k = Math.min(p, q) + ',' + Math.max(p, q);
        if (node[q] !== node[p] && !pairDone.has(k)) { pairDone.add(k); edges.push({ pts: [xy(p), xy(q)], n: [node[p], node[q]] }); }
        continue;
      }
      if (used[q]) continue;
      const pts = [xy(p)];
      let prev = p, cur = q;
      while (node[cur] < 0) {
        used[cur] = 1; pts.push(xy(cur));
        const nx = nbrs(cur).find(r => r !== prev && (node[r] >= 0 || !used[r]));
        if (nx === undefined) break;
        prev = cur; cur = nx;
      }
      if (node[cur] >= 0) pts.push(xy(cur));
      edges.push({ pts, n: [node[p], node[cur] >= 0 ? node[cur] : -1] });
    }
  }
  for (let p = 0; p < a.length; p++) { // Schleifen ohne Knoten (o, 0)
    if (!a[p] || used[p] || node[p] >= 0) continue;
    const pts = [];
    for (let prev = -1, cur = p; cur !== undefined && !used[cur];) { used[cur] = 1; pts.push(xy(cur)); const nx = nbrs(cur).find(r => r !== prev && !used[r]); prev = cur; cur = nx; }
    pts.push(pts[0]);
    edges.push({ pts, n: [-1, -1] });
  }
  // Stummel abschneiden: kurze Kanten mit einem freien Ende an einer Kreuzung (zweimal, falls dadurch neue entstehen)
  const degree = id => edges.reduce((s, e) => s + (e.dead ? 0 : (e.n[0] === id) + (e.n[1] === id)), 0);
  for (let round = 0; round < 2; round++) {
    for (const e of edges) {
      if (e.dead || e.pts.length >= spur || e.n[0] < 0) continue;
      const d0 = degree(e.n[0]), d1 = e.n[1] < 0 ? 1 : degree(e.n[1]);
      if (e.n[0] === e.n[1] ? d0 > 2 : (d0 === 1) !== (d1 === 1) && Math.max(d0, d1) >= 3) e.dead = true;
    }
  }
  const live = edges.filter(e => !e.dead);
  // An jedem Knoten Kantenenden paaren, die am geradesten durchlaufen (Richtung aus ein paar Pixeln Abstand)
  const reach = Math.max(3, spur);
  const dirOf = (e, s) => {
    const pts = s ? [...e.pts].reverse() : e.pts, o = pts[0], q = pts[Math.min(reach, pts.length - 1)];
    const dx = q[0] - o[0], dy = q[1] - o[1], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const partner = new Map();
  for (let id = 0; id < nodes.length; id++) {
    const ends = [];
    live.forEach((e, i) => { for (const s of [0, 1]) if (e.n[s] === id) ends.push({ k: i * 2 + s, d: dirOf(e, s) }); });
    const cand = [];
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
      if ((ends[i].k >> 1) === (ends[j].k >> 1) && ends.length > 2) continue; // eine Schleife nur schließen, wenn nichts anderes da ist
      const dot = ends[i].d[0] * ends[j].d[0] + ends[i].d[1] * ends[j].d[1];
      if (ends.length === 2 || dot < 0.5) cand.push({ i, j, dot });
    }
    const taken = new Set();
    for (const c of cand.sort((x, y) => x.dot - y.dot)) {
      if (taken.has(c.i) || taken.has(c.j)) continue;
      taken.add(c.i); taken.add(c.j);
      partner.set(ends[c.i].k, ends[c.j].k); partner.set(ends[c.j].k, ends[c.i].k);
    }
  }
  // Kanten zu Strichen verketten: erst von freien Enden aus, dann geschlossene Ringe
  const done = new Set(), lines = [];
  const chain = (i, s) => {
    const line = [];
    for (let k = i * 2 + s; k !== undefined && !done.has(k >> 1);) {
      const e = live[k >> 1], pts = k & 1 ? [...e.pts].reverse() : e.pts;
      done.add(k >> 1);
      line.push(...(line.length ? pts.slice(1) : pts));
      k = partner.get(k ^ 1);
    }
    const [f, l] = [line[0], line[line.length - 1]];
    lines.push(l[1] < f[1] || (l[1] === f[1] && l[0] < f[0]) ? line.reverse() : line); // oben beginnen
  };
  live.forEach((_, i) => { for (const s of [0, 1]) if (!done.has(i) && !partner.has(i * 2 + s)) chain(i, s); });
  live.forEach((_, i) => { if (!done.has(i)) chain(i, 0); });
  nodes.forEach((nd, id) => { if (!live.some(e => e.n.includes(id))) lines.push([[nd.x, nd.y]]); }); // einzelner Punkt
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
  // Stummel bis etwa 1,5 Strichbreiten gelten als Verdünnungs-Rest (Strichbreite ≈ Tintenpixel / Skelettpixel)
  const sk = thin(sub, bw, bh), ink = sub.reduce((s, v) => s + v, 0), skel = sk.reduce((s, v) => s + v, 0) || 1;
  const lines = trace(sk, bw, bh, Math.max(3, Math.round(1.5 * ink / skel)));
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
