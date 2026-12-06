// Arbeitsblatt: blaue Antworten finden und entfernen, freien Platz messen, Text in Felder einpassen.
// Ohne DOM, in Node testbar. Bilder sind { data: RGBA-Bytes, width, height }, dpmm = Pixel je mm.
import { layout } from './layout.js';

// ---------- Farben ----------
// Blaue Tinte/Schrift: deutlich blauer als rot und grün, nicht zu hell.
export const isBlue = (r, g, b) => b > 80 && b - r > 40 && b - g > 12 && r + g + b < 600;
// Kantenpixel blauer Schrift (Kantenglättung auf weißem Grund): leicht bläulich oder fast weiß.
// Beim Entfernen werden beide weiß, sonst bleibt ein blasser Schatten der Schrift stehen.
const isBluish = (r, g, b) => (b - r > 4 && b >= g) || (r > 215 && g > 215 && b > 215);
// Inhalt (Schrift, Linien, Bilder): nicht fast weiß.
const isInk = (r, g, b) => r + g + b < 600;

// ---------- Blaue Blöcke ----------
// Raster aus ~1-mm-Zellen; Zellen mit blauer Schrift werden über kleine Lücken
// (Wortabstand, Zeilenabstand) zu Blöcken verbunden. Ergebnis in Pixeln.
export function findBlueBlocks(img, dpmm, opts = {}) {
  const { gapX = 4, gapY = 2.6, minW = 10, minCells = 12 } = opts; // mm
  const { data, width, height } = img;
  const cell = Math.max(1, Math.round(dpmm));
  const cw = Math.ceil(width / cell), ch = Math.ceil(height / cell);
  const count = new Uint16Array(cw * ch);
  for (let y = 0; y < height; y++) {
    const row = (y / cell | 0) * cw;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (isBlue(data[i], data[i + 1], data[i + 2])) count[row + (x / cell | 0)]++;
    }
  }
  const on = Uint8Array.from(count, n => n >= 2);
  // Verbinden: Zellen, die waagerecht ≤ gapX oder senkrecht ≤ gapY auseinander liegen, gehören zusammen.
  const gx = Math.round(gapX * dpmm / cell), gy = Math.round(gapY * dpmm / cell);
  const label = new Int32Array(cw * ch).fill(-1);
  const blocks = [];
  for (let start = 0; start < on.length; start++) {
    if (!on[start] || label[start] >= 0) continue;
    const b = { x0: Infinity, y0: Infinity, x1: -1, y1: -1, cells: 0 };
    const stack = [start];
    label[start] = blocks.length;
    while (stack.length) {
      const c = stack.pop(), cx = c % cw, cy = c / cw | 0;
      b.cells++;
      b.x0 = Math.min(b.x0, cx); b.x1 = Math.max(b.x1, cx);
      b.y0 = Math.min(b.y0, cy); b.y1 = Math.max(b.y1, cy);
      for (let dy = -gy; dy <= gy; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= ch) continue;
        const span = dy === 0 ? gx : 1; // schräg nur direkt daneben, sonst kleben Spalten zusammen
        for (let dx = -span; dx <= span; dx++) {
          const nx = cx + dx;
          if (nx < 0 || nx >= cw) continue;
          const n = ny * cw + nx;
          if (on[n] && label[n] < 0) { label[n] = blocks.length; stack.push(n); }
        }
      }
    }
    blocks.push(b);
  }
  return blocks
    .filter(b => b.cells >= minCells && (b.x1 - b.x0 + 1) * cell >= minW * dpmm)
    .map(b => ({
      x: b.x0 * cell, y: b.y0 * cell,
      w: Math.min(width, (b.x1 + 1) * cell) - b.x0 * cell,
      h: Math.min(height, (b.y1 + 1) * cell) - b.y0 * cell,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

// Blaue (auch kantengeglättete) Pixel im Rechteck weiß färben. Schwarze Schrift darin bleibt.
export function eraseBlue(img, rect, pad = 2) {
  const { data, width, height } = img;
  const x0 = Math.max(0, Math.floor(rect.x - pad)), x1 = Math.min(width, Math.ceil(rect.x + rect.w + pad));
  const y0 = Math.max(0, Math.floor(rect.y - pad)), y1 = Math.min(height, Math.ceil(rect.y + rect.h + pad));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (isBluish(data[i], data[i + 1], data[i + 2])) data[i] = data[i + 1] = data[i + 2] = 255;
    }
  }
}

// Wie weit reicht der freie Platz unter y (Pixel) zwischen x0 und x1? Gibt die y-Position der nächsten
// Zeile mit Inhalt zurück (oder die Bildhöhe).
export function freeBelow(img, x0, x1, y) {
  for (let yy = Math.max(0, Math.ceil(y)); yy < img.height; yy++) if (rowHasInk(img, x0, x1, yy)) return yy;
  return img.height;
}

// Mindestens 3 Schriftpixel in Zeile y zwischen x0 und x1?
function rowHasInk(img, x0, x1, y) {
  const { data, width } = img;
  let n = 0;
  for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x++) {
    const i = (y * width + x) * 4;
    if (isInk(data[i], data[i + 1], data[i + 2]) && ++n >= 3) return true;
  }
  return false;
}

// Anteil blauer Pixel unter allen Schriftpixeln in einem Rechteck (für Textstücke aus dem PDF).
export function blueShare(img, r) {
  const { data, width, height } = img;
  let blue = 0, ink = 0;
  for (let y = Math.max(0, r.y | 0); y < Math.min(height, r.y + r.h); y++) {
    for (let x = Math.max(0, r.x | 0); x < Math.min(width, r.x + r.w); x++) {
      const i = (y * width + x) * 4, R = data[i], G = data[i + 1], B = data[i + 2];
      if (!isInk(R, G, B)) continue;
      ink++;
      if (isBluish(R, G, B)) blue++;
    }
  }
  return ink ? blue / ink : 0;
}

// ---------- Text aus dem PDF ----------
// items: [{ str, x, y (Grundlinie), w, h }] in Pixeln. Liefert den Fließtext eines Blocks:
// Zeilen werden mit Leerzeichen verbunden, Trennstriche am Zeilenende aufgelöst, große Lücken werden Absätze.
export function joinText(items) {
  const parts = items.filter(it => it.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of parts) {
    const line = lines.at(-1);
    if (line && Math.abs(it.y - line.y) < it.h * 0.5) line.items.push(it);
    else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  const step = lines.length > 1
    ? [...lines.slice(1).map((l, i) => l.y - lines[i].y)].sort((a, b) => a - b)[(lines.length - 1) >> 1]
    : 0;
  let out = '';
  lines.forEach((line, i) => {
    let text = '';
    line.items.sort((a, b) => a.x - b.x).forEach((it, k) => {
      const prev = line.items[k - 1];
      const gap = prev ? it.x - (prev.x + prev.w) : 0;
      if (prev && gap > it.h * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
      text += it.str;
    });
    text = text.replace(/\s+/g, ' ').trim();
    if (!i) { out = text; return; }
    const paragraph = step && line.y - lines[i - 1].y > step * 1.6;
    if (paragraph) out += '\n' + text;
    else if (/\p{Ll}-$/u.test(out) && /^\p{Ll}/u.test(text)) out = out.slice(0, -1) + text; // Silbentrennung
    else if (/-$/.test(out)) out += text;                                                   // „30-Tage“
    else out += ' ' + text;
  });
  return out;
}

// ---------- Felder ----------
// Antwortfeld zu einem blauen Block: beginnt oben am Block, reicht nach unten bis kurz vor den nächsten Inhalt.
// img: Seite ohne blaue Schrift. Ergebnis in mm.
export function fieldFromBlock(block, img, dpmm) {
  const pad = 1 * dpmm;
  const next = freeBelow(img, block.x, block.x + block.w, block.y + block.h + pad);
  const bottom = Math.min(next - 2.5 * dpmm, img.height - 8 * dpmm);
  // Klebt die Antwort an der Frage (übrig gebliebene schwarze Schrift im Block), unterhalb davon beginnen
  let top = Math.max(0, block.y - pad);
  for (let y = Math.floor(block.y + block.h); y >= top; y--) {
    if (rowHasInk(img, block.x, block.x + block.w, y)) { top = y + pad; break; }
  }
  return {
    x: Math.max(0, block.x - pad) / dpmm,
    y: top / dpmm,
    w: Math.min(img.width - block.x + pad, block.w + 2 * pad) / dpmm,
    h: Math.max(block.h + 2 * pad, bottom - top) / dpmm,
  };
}

const MIN_X = 1.4; // kleinste Schrift beim Einpassen (x-Höhe in mm)

// Feld auf einer Schreiblinie l ({ x, y, w } in mm): base = Abstand der Linie von der Oberkante. layoutField hält
// die Grundlinie dort fest, auch wenn die Schrift verkleinert wird (sonst rutscht sie nach oben in den Aufgabentext).
export const LINE_TOP = 2, LINE_H = 3.2; // in x-Höhen
const LINE_IN = 1; // mm
export function lineField(l, xh, pageW) {
  // Schrift an den Platz über der Linie anpassen (sonst wirkt sie neben der Druckschrift riesig) und
  // etwas nach rechts rücken, damit sie nicht am Wort vor der Lücke klebt
  const maxX = l.room ? Math.min(xh, Math.max(1.8, l.room / 3.5)) : xh;
  const y = Math.max(0, l.y - LINE_TOP * maxX), x = l.x + LINE_IN;
  return { x, y, w: Math.min(l.w - LINE_IN, pageW - x), h: LINE_H * maxX, base: l.y - y, maxX };
}

// Handschrift für ein Feld setzen. o: Layout-Optionen aus dem Schreiben-Tab (Schriftgröße, Zeilenabstand, Unordnung …).
// Mit field.auto wird die Schrift so weit verkleinert (nie vergrößert), bis der Text ins Feld passt.
// Ergebnis: { items (mm auf der Seite), missing, xHeight, overflow }
export function layoutField(field, profile, o, seed = 1) {
  const ratio = o.lineHeight / o.xHeight;
  // layout setzt die erste Grundlinie 2 x-Höhen unter die Oberkante; Linienfelder schieben sie auf field.base
  const shift = xh => (field.base > 0 ? field.base - 2 * xh : 0);
  const run = xh => {
    const opt = {
      ...o, xHeight: xh, lineHeight: xh * ratio, margin: 0, ruled: false,
      // Keine gespielten Verschreiber oder Versatz im Feld: kurze Antworten sähen falsch aus und liefen in den Aufgabentext
      strike: 0, fix: 0, fatigue: 0, mistakes: 0, edges: 0, lineShift: 0,
      pageW: field.w, pageH: field.h - xh - shift(xh), // Platz für Unterlängen der letzten Zeile
    };
    const r = layout(field.text || '', profile, opt, seed);
    return { r, xh, fits: r.pages.length === 1 };
  };
  const max = field.auto === false ? field.xHeight || o.xHeight : Math.min(o.xHeight, field.maxX || o.xHeight);
  let best = run(max);
  if (!best.fits && field.auto !== false) {
    // Binäre Suche in 0,05-mm-Schritten nach der größten Schrift, die passt
    let lo = Math.round(MIN_X * 20), hi = Math.round(max * 20) - 1;
    let found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, t = run(mid / 20);
      if (t.fits) { found = t; lo = mid + 1; } else hi = mid - 1;
    }
    best = found || run(MIN_X);
  }
  const dy = field.y + shift(best.xh);
  const items = best.r.pages[0].items.map(it => ({ ...it, x: it.x + field.x, y: it.y + dy }));
  return { items, missing: best.r.missing, xHeight: best.xh, overflow: !best.fits };
}

// Rechter Rand des Inhalts (Pixel) zwischen y0 und y1: ganz rechts liegende Spalte mit Schrift,
// ohne die äußersten 3 %. So zählt der Textblock über der Antwort, nicht z. B. ein Logo im Kopf.
export function contentRight(img, y0 = 0, y1 = img.height) {
  const { data, width, height } = img;
  const edge = Math.round(width * 0.03);
  y0 = Math.max(0, Math.floor(y0)); y1 = Math.min(height, Math.ceil(y1));
  for (let x = width - edge - 1; x > edge; x--) {
    let n = 0;
    for (let y = y0; y < y1; y += 2) {
      const i = (y * width + x) * 4;
      if (isInk(data[i], data[i + 1], data[i + 2]) && ++n >= 3) return x + 1;
    }
  }
  return width - edge;
}

const inside = (it, b, m) => {
  const cx = it.x + it.w / 2, cy = it.y - it.h / 2;
  return cx >= b.x - m && cx <= b.x + b.w + m && cy >= b.y - m && cy <= b.y + b.h + m;
};

// Ganze Seite: blaue Antworten finden, ihren Text aus dem PDF lesen (falls vorhanden), sie vom Blatt
// entfernen und daraus Antwortfelder machen. Gibt die Felder (mm) und die bereinigte Seite zurück.
export function detect(img, dpmm, items = []) {
  const blocks = findBlueBlocks(img, dpmm);
  const blueItems = items.filter(it => blueShare(img, { x: it.x, y: it.y - it.h, w: it.w, h: it.h }) > 0.5);
  const clean = { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
  for (const b of blocks) eraseBlue(clean, b);
  const fields = blocks.map(b => {
    const f = fieldFromBlock(b, clean, dpmm);
    const right = contentRight(clean, b.y - 30 * dpmm, b.y + b.h); // Text über der Antwort (und die Antwort selbst)
    f.w = Math.max(f.w, (right - b.x) / dpmm + 1);
    // Nicht in die nächste Antwort darunter hineinragen
    const below = blocks.filter(o => o !== b && o.y > b.y + b.h && o.x < b.x + b.w && o.x + o.w > b.x);
    const limit = Math.min(...below.map(o => (o.y - 1.5 * dpmm) / dpmm));
    if (f.y + f.h > limit) f.h = Math.max(b.h / dpmm + 2, limit - f.y);
    return { ...f, text: joinText(blueItems.filter(it => inside(it, b, dpmm))), erase: b };
  });
  return { fields, clean };
}

// Antwortlinien finden (Unterstriche „____“, Schreiblinien): waagerechte, dünne Striche ab 12 mm Länge.
// Gelesen wird in Bändern von 3 Pixelzeilen, damit leicht schräg gescannte Linien nicht zerfallen; kleine Lücken
// werden überbrückt, Stücke auf gleicher Höhe zusammengesetzt. Dicke Balken und Textzeilen zählen nicht.
// Gibt [{ x, y, w }] in mm zurück, y = Höhe der Linie, sortiert nach Lesereihenfolge.
export function findLines(img, dpmm) {
  const { width: W, height: H, data } = img, gap = Math.max(1, Math.round(0.6 * dpmm));
  const level = lim => (x, y) => { if (y < 0 || y >= H) return 0; const i = (y * W + x) * 4; return data[i] + data[i + 1] + data[i + 2] < lim ? 1 : 0; };
  const ink = level(630), dark = level(510); // ink: auch blasse Scan-Linien (Grau bis ~210); dark: echte Schrift
  // Linienpunkt: Tinte im Band und in dieser Spalte darüber und darunter frei – so hängt sich keine Schrift an
  const band = (x, y) => (ink(x, y) | ink(x, y + 1) | ink(x, y + 2)) & (1 - dark(x, y - 3)) & (1 - dark(x, y + 5));
  const share = (f, y, x0, x1) => { let n = 0; for (let x = x0; x <= x1; x++) n += f(x, y); return n / (x1 - x0 + 1); };
  // 1. Stücke: Läufe im Band, über benachbarte Bänder zusammengefasst
  const pieces = [];
  for (let y = 0; y < H - 2; y++) {
    for (let x = 0; x < W;) {
      if (!band(x, y)) { x++; continue; }
      let end = x, miss = 0;
      for (let k = x + 1; k < W && miss <= gap; k++) { if (band(k, y)) { end = k; miss = 0; } else miss++; }
      if (end - x + 1 >= 4 * dpmm) {
        const s = pieces.find(o => o.y1 >= y - 1 && Math.min(o.x1, end) - Math.max(o.x0, x) > 0.5 * Math.min(o.x1 - o.x0, end - x));
        if (s) { s.y1 = y; s.x0 = Math.min(s.x0, x); s.x1 = Math.max(s.x1, end); } else pieces.push({ x0: x, x1: end, y0: y, y1: y });
      }
      x = end + 1;
    }
  }
  // 2. Echte Linienstücke: dünn, fast lückenlos, darüber und darunter frei (eine Textzeile ist nichts davon)
  const thin = pieces.filter(s => {
    // Spalten, in denen die (evtl. schräge) Linie als dünner Strich liegt; Schrift hat dazwischen senkrechte Striche
    let filled = 0;
    const stroke = Math.max(3, Math.round(0.5 * dpmm));
    for (let x = s.x0; x <= s.x1; x++) {
      let n = 0;
      for (let y = s.y0; y <= s.y1 + 2; y++) n += ink(x, y);
      if (n >= 1 && n <= stroke) filled++;
    }
    return s.y1 - s.y0 <= Math.max(3, 1.2 * dpmm) + 0.035 * (s.x1 - s.x0) && filled / (s.x1 - s.x0 + 1) > 0.85 // Höhe darf mit der Schräge wachsen (bis ~2°, schiefe Handyfotos)
      && share(dark, s.y0 - 2, s.x0, s.x1) < 0.25 && share(dark, s.y1 + 5, s.x0, s.x1) < 0.25;
  }).sort((a, b) => a.x0 - b.x0);
  // 3. Stücke auf gleicher Höhe zu einer Linie verbinden
  const lines = [];
  for (const s of thin) {
    // mit dem Ende der Linie vergleichen (nicht der mittleren Höhe), damit lange, schräg gescannte Linien zusammenbleiben
    const cy = (s.y0 + s.y1) / 2 + 1, l = lines.find(o => Math.abs(o.end - cy) <= 0.8 * dpmm && s.x0 - o.x1 <= 2 * dpmm);
    if (l) { l.x1 = Math.max(l.x1, s.x1); l.end = cy; l.sum += cy; l.n++; } else lines.push({ x0: s.x0, x1: s.x1, end: cy, sum: cy, n: 1 });
  }
  const long = lines.filter(l => l.x1 - l.x0 + 1 >= 12 * dpmm);
  for (const l of long) l.y = l.sum / l.n;
  // 4. Kästchen: Ober- und Unterkante gleich lang und an beiden Enden senkrecht verbunden. Die Oberkante ist keine
  // Schreiblinie (dort steht die Beschriftung), außer sie ist zugleich Unterkante des Kästchens darüber (Tabelle).
  const tol = 2 * dpmm, side = (x, y0, y1) => {
    for (let xx = Math.round(x - tol); xx <= x + tol; xx++) {
      if (xx < 0 || xx >= W) continue;
      let n = 0;
      for (let y = Math.round(y0); y <= y1; y++) n += ink(xx, y);
      if (n >= 0.8 * (y1 - y0 + 1)) return true;
    }
    return false;
  };
  const boxed = (a, b) => b.y - a.y >= 3 * dpmm && b.y - a.y <= 60 * dpmm && Math.abs(a.x0 - b.x0) <= tol && Math.abs(a.x1 - b.x1) <= tol
    && side(a.x0, a.y + 0.15 * (b.y - a.y), b.y - 0.15 * (b.y - a.y)) && side(a.x1, a.y + 0.15 * (b.y - a.y), b.y - 0.15 * (b.y - a.y));
  const out = long.filter(l => !long.some(b => boxed(l, b)) || long.some(a => boxed(a, l)))
    .map(l => ({ x: l.x0 / dpmm, y: l.sum / l.n / dpmm, w: (l.x1 - l.x0 + 1) / dpmm }))
    // Lange Linie ganz oben oder unten = Zierlinie der Kopf-/Fußzeile, keine Antwortstelle
    .filter(l => !(l.w > 0.65 * W / dpmm && (l.y < 0.08 * H / dpmm || l.y > 0.93 * H / dpmm)))
    // room: freie Höhe über der Linie (ohne die Enden, dort stehen Kästchenränder)
    .map(l => {
      let y = Math.floor((l.y - 1.5) * dpmm);
      while (y > 0 && l.y * dpmm - y < 20 * dpmm && !rowHasInk(img, (l.x + 2) * dpmm, (l.x + l.w - 2) * dpmm, y)) y--;
      return { ...l, room: l.y - Math.max(0, y) / dpmm };
    })
    .sort((a, b) => (Math.abs(a.y - b.y) < 3 ? a.x - b.x : a.y - b.y));
  // Eine Seite, eine Schriftgröße: nirgends mehr Platz annehmen als bei der typischen Linie
  const usual = out.map(l => l.room).sort((a, b) => a - b)[(out.length - 1) >> 1];
  return out.map(l => ({ ...l, room: Math.min(l.room, usual) }));
}

// Antworten der KI zu nummerierten Antwortlinien → Einträge für aiFields.
// answer: { antworten: [{ nr, text }], weitere: [{ page, box_2d, text }] } (oder nur die Liste der antworten),
// marks: [{ page (ab 0), x, y, w }] in mm, Nummer = Index + 1; pages: [{ w, h }] in mm; xh: Schriftgröße (x-Höhe).
// Leere Antwort = keine Antwortstelle (z. B. Trennlinie) → kein Feld.
export function markItems(answer, marks, pages, xh = 3) {
  const list = Array.isArray(answer) ? answer : answer?.antworten || [];
  const out = [];
  for (const a of list) {
    const m = marks[Math.round(Number(a?.nr)) - 1], text = cleanAnswerText(a?.text);
    if (!m || !text) continue;
    // Feld genau wie beim Antippen einer Linie: Grundlinie auf der Linie
    out.push({ page: m.page + 1, field: lineField(m, xh, pages[m.page].w), text });
  }
  return [...out, ...(Array.isArray(answer?.weitere) ? answer.weitere : [])];
}

// KI-Antworten in Felder umrechnen. items: [{ page (ab 1), box_2d: [ymin, xmin, ymax, xmax] 0–1000, text }]
// (auch in ein Objekt verpackt oder mit Zahlen als Text); leerer Text = Stelle gefunden, Antwort unbekannt → leeres Feld.
// pages: [{ w, h }] in mm, existing: vorhandene Felder. Stellen, die ein vorhandenes Feld überdecken, entfallen.
// Ist die Stelle flach (unter 9 mm, meist nur die Linie), steht das Feld 9 mm hoch auf der Mitte der Stelle,
// damit die Schrift auf der Linie sitzt und nicht durchgestrichen wirkt.
export function aiFields(items, pages, existing = []) {
  const out = [];
  const overlap = (a, b) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 && w * h > 0.3 * Math.min(a.w * a.h, b.w * b.h);
  };
  const list = Array.isArray(items) ? items : Object.values(items || {}).find(Array.isArray) || [];
  const base = list.some(it => Number(it?.page) === 0) ? 0 : 1; // manche Antworten zählen Seiten ab 0
  for (const it of list) {
    const pi = Math.round(Number(it?.page ?? base)) - base, pg = pages[pi], b = Array.isArray(it?.box_2d) ? it.box_2d.map(Number) : null;
    const text = cleanAnswerText(it?.text);
    let f;
    if (pg && it?.field) f = { page: pi, ...it.field }; // aus markItems: Linienfeld, schon in mm
    else {
      if (!pg || !b || b.length !== 4 || !b.every(Number.isFinite)) continue;
      const [y0, x0, y1, x1] = b.map(v => Math.min(1000, Math.max(0, v)) / 1000);
      const flat = (y1 - y0) * pg.h < 9;
      let x = x0 * pg.w, w = (x1 - x0) * pg.w, yb = (flat ? (y0 + y1) / 2 : y1) * pg.h + (flat ? 1 : 0), h = flat ? 9 : (y1 - y0) * pg.h;
      if (w < 12) w = Math.min(60, pg.w - x);
      f = { page: pi, x, y: Math.max(0, yb - h), w, h: Math.min(h, yb) };
    }
    if (f.w <= 0 || f.h <= 0) continue;
    // Liegt hier schon ein leeres Feld (z. B. von einem früheren Versuch), bekommt es die Antwort; sonst bleibt das vorhandene Feld
    const hit = existing.find(e => e.page === pi && overlap(e, f));
    if (hit) { if (text && !String(hit.text ?? '').trim() && !out.some(o => o.fill === hit.id)) out.push({ fill: hit.id, text }); continue; }
    if (out.some(e => e.page === pi && !e.fill && overlap(e, f))) continue;
    out.push({ ...f, text });
  }
  return out;
}

// KI-Antwort für ein Feld aufräumen: Nummern und Aufzählungszeichen am Zeilenanfang („1.“, „a)“, „-“, „•“),
// Vorsätze wie „Antwort:“, Markdown (**fett**, _kursiv_, `Code`, # Überschrift), umschließende Anführungszeichen,
// Formel-Dollarzeichen und doppelte Leerzeichen. Zeilenumbrüche bleiben.
export function cleanAnswerText(text) {
  let t = String(text ?? '').replace(/\r/g, '').replace(/^```\w*\n?|```$/gm, '');
  t = t.split('\n').map(line => {
    let l = line.trim();
    for (let k = 0; k < 3; k++) {
      l = l.replace(/^(#{1,6}\s+|>\s*|(?:[-–—•*·]|\d{1,3}[.)]|[a-zA-Z][.)]|\(\d{1,3}\)|\([a-zA-Z]\))\s+)/, '')
        .replace(/^(Antwort|Lösung|Loesung|Answer)\s*\d*\s*:\s*/i, '');
    }
    return l.replace(/\*\*(.+?)\*\*|__(.+?)__/g, '$1$2').replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$|[.,;:!?])/g, '$1$2')
      .replace(/`([^`]*)`/g, '$1').replace(/\$([^$]+)\$/g, '$1').replace(/\s{2,}/g, ' ');
  }).filter((l, i, all) => l || (i > 0 && i < all.length - 1)).join('\n').trim();
  const q = t.match(/^["„“”'‚‘’«»](.*)["“”'‘’«»]$/s);
  return (q ? q[1] : t).trim();
}
