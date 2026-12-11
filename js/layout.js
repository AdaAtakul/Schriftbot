// Text → platzierte Glyphen auf A4-Seiten (ohne DOM, in Node testbar).
// Alle Maße in mm; y ist die Grundlinie der Zeile. Ein Glyph-Item wird mit s (mm je x-Höhe) skaliert
// und um rot (Bogenmaß) um seinen Ursprung auf der Grundlinie gedreht.
import { PEN_SIZE } from './ink.js';
import { recordedCount, groupsFor } from './profile.js';
import { kiZeichen } from './kizeichen.js';

export const DEFAULTS = {
  pageW: 210, pageH: 297,
  margin: 20,       // Rand in mm
  xHeight: 3,       // Schriftgröße: x-Höhe in mm
  lineHeight: 8.5,  // Zeilenabstand in mm
  spacing: 0.15,    // Abstand zwischen Buchstaben in x-Höhen
  connect: 0,       // Verbindungen 0..1: Anteil der Stellen, an denen ein Paar genutzt wird
  chaos: 0,         // Unordnung 0..1
  edges: 0,         // Ränder 0..1: Zeilenanfänge und -enden wandern links und rechts
  lineShift: 0,     // Zeilen versetzen 0..1: jede Zeile als Ganzes etwas nach links oder rechts (bis LINE_SHIFT mm)
  fatigue: 0,       // Müdigkeit 0..1: zum Textende hin größer, schräger, weiter und unordentlicher
  fix: 0,           // Korrekturen 0..1: nachgezogene Buchstaben, vergessene Wörter mit ^ eingefügt
  // strike 0..1: Durchstreichen – wie oft ein Wort erst falsch geschrieben und durchgestrichen wird
  // wobble 0..1: Zeilen & Druck – schwankende Zeilen, Druck je Wort, nachlassend zum Zeilenende
  // (alt: mistakes 0..1 setzt beide zugleich; ohne Angabe 0)
  cell: 0,          // Kästchenbreite in mm (Karo): Ziffern und Mathezeichen belegen je ein Kästchen, 0 = aus
  ruled: false,     // true: Grundlinien rasten auf Papierlinien ein
  lineSpacing: 8.8, // Abstand der Papierlinien in mm
  lineTop: 20,      // Lage der ersten Papierlinie in mm von oben
};

// Erste Grundlinie und Zeilenschritt. Auf liniertem/kariertem Papier sitzt jede Zeile auf einer Linie,
// der Zeilenabstand wird dafür auf ein Vielfaches des Linienabstands gerundet.
export function lineMetrics(options) {
  const o = { ...DEFAULTS, ...options };
  const minFirst = o.margin + 2 * o.xHeight; // Platz für Oberlängen unter dem Rand
  if (!o.ruled) return { first: minFirst, step: o.lineHeight, lines: 0 };
  const lines = Math.max(1, Math.round(o.lineHeight / o.lineSpacing));
  const k = Math.max(0, Math.ceil((minFirst - o.lineTop) / o.lineSpacing - 1e-9));
  return { first: o.lineTop + k * o.lineSpacing, step: lines * o.lineSpacing, lines };
}

// Stärke der Unordnung bei 100 %.
// Unter 100 % wächst die Wirkung langsamer (Ordentlich bei 30 % bleibt ruhig), darüber gleichmäßig.
const CHAOS = {
  rotate: 6 * Math.PI / 180,     // Drehung je Zeichen ±6° (um die Buchstabenmitte)
  size: 0.08,                    // Größe ±8 %
  shift: 0.15,                   // Höhenversatz je Zeichen ±0,15 x-Höhen
  gap: 0.15,                     // Buchstabenabstand ±0,15 x-Höhen
  wordShift: 0.1,                // ganzes Wort höher/tiefer ±0,1 x-Höhen
  wordTilt: 1.5 * Math.PI / 180, // ganzes Wort leicht schräg ±1,5°
  slant: 0.3 * Math.PI / 180     // Schräglage je Zeile ±0,3° (mehr würde auf liniertem Papier von der Linie laufen)
};
export const chaosCurve = c => (c <= 1 ? c ** 1.5 : c);

// Durchstreichen, Zeilen & Druck bei 100 %.
const MISTAKES = {
  rate: 0.15,  // Anteil der geeigneten Wörter, die erst falsch geschrieben werden
  gap: [10, 3], // mindestens so viele Wörter zwischen zwei Verschreibern (bei wenig … bei 100 %)
  minLen: 4,   // nur Wörter ab 4 Buchstaben
  wave: 0.1,   // Zeile schwankt um bis zu ±0,1 x-Höhen (bleibt auf liniertem Papier auf der Linie)
  flow: 0.18,  // Druck je Wort ±18 %
  fade: 0.12,  // bis zu 12 % dünner am Zeilenende
};
const LETTERS = [...'abcdefghijklmnopqrstuvwxyzäöüß'];
// Müdigkeit bei 100 %, am Textende erreicht (wächst gleichmäßig vom Anfang an).
const FATIGUE = {
  size: 0.12,                // 12 % größer
  lean: 5 * Math.PI / 180,   // 5° nach rechts gelehnt
  gap: 0.15,                 // Buchstaben 0,15 x-Höhen weiter auseinander
  chaos: 0.7,                // Unordnung +70 Prozentpunkte
};
// Korrekturen bei 100 %.
const FIX = {
  retrace: 0.03, // Anteil nachgezogener Buchstaben
  forget: 0.05,  // Anteil geeigneter Wörter, die erst vergessen und dann mit ^ eingefügt werden
  gap: 12,       // mindestens so viele Wörter zwischen zwei vergessenen
  scale: 0.72,   // eingefügtes Wort ist kleiner
  lift: 2.1,     // und steht so viele x-Höhen über der Zeile
};

// Einfügezeichen ^ in x-Höhen um die Einfügestelle auf der Grundlinie.
export function caretStrokes(r, pressure = 0.5) {
  const w = 0.25 + r() * 0.1, h = 0.75 + r() * 0.15, tilt = (r() - 0.5) * 0.1;
  const pts = [[-w, 0.3], [tilt, 0.3 - h], [w, 0.3]];
  const out = [];
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      if (k && !i) continue;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t, pressure, out.length * 8]);
    }
  }
  return [out];
}

// Ränder bei 100 % (in x-Höhen): Zeilenanfang rückt bis zu so weit ein, Zeile bricht bis zu so viel früher um.
const EDGES = { left: 1.2, right: 4 };
const LINE_SHIFT = 8; // mm bei 100 %: so weit wandert eine Zeile höchstens nach links oder rechts
const PAGE_EDGE = 4;  // mm: näher an die Blattkante rückt keine Zeile

// Ersatzzeichen, falls ein Zeichen nicht aufgenommen ist (z. B. typografische Zeichen der iPad-Tastatur).
const ALIASES = {
  '’': ["'", '‘'], '‘': ["'"], '‚': [','], '”': ['“', '"'], '“': ['"'], '„': ['"'],
  '–': ['-'], '—': ['–', '-'], '…': ['...'], '\t': [' '], ' ': [' '],
  'ß': ['ss'], // fehlt das ß (z. B. in mitgelieferten Schriften), dann „ss“
  '•': ['-'], // Aufzählungspunkt: ohne Punkt-Aufnahme ein Strich
  // Mathe ohne eigene Aufnahme (² und ³ werden als kleine Hochzahl gesetzt, siehe SUP)
  // „·“ nur ohne Punkt-Aufnahme als ×, sonst kleiner Punkt (MIDDOT)
  '×': ['x'], '·': ['×', 'x'], '÷': [':'], '−': ['-'], '±': ['+-'], '≤': ['<='], '≥': ['>='],
  // → und ⇨ ohne Aufnahme: Pfeil aus deinem „-“ (compose)
  '⇒': ['=>', '->', '-'], '⇨': ['→'], '*': ['x'], '←': ['<-', '-'], '⇐': ['<=', '<-', '-'], '↔': ['<->', '-'], '⇔': ['<=>', '-'],
};

// Hochzahlen: x^2, x^(n+1), a^b – und ² ³ ohne eigene Aufnahme – klein und hochgestellt, Klammern fallen weg.
const SUP = /\^(\([^()\s]+\)|\d+|\p{L})/u;
const SUP_K = 0.6, SUP_LIFT = 0.9; // Größe; Anhebung in x-Höhen
// Tiefzahlen R₉, K₁₀: so klein wie Hochzahlen, unter die Grundlinie gesetzt
const SUB = /[₀-₉]+/, SUB_DROP = 0.35; // Absenkung in x-Höhen
const SUP_DIGIT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', 'ⁿ': 'n' };

// Mathezeichen (Mathe-Paket) und Ziffern: auf Karos je ein Kästchen.
const MATH = '×÷−^<>≤≥≠≈[]{}|²³°π√∞∑';
const CELL_CHARS = new Set([...'0123456789', ...MATH]);
// shortcut: feste Ziffernhöhe 1,7 x-Höhen statt deiner gemessenen, damit Ziffern in jedes Kästchen passen; upgrade: Höhe aus dem Profil messen
const DIGIT_H = 1.7;

// Aufzählungspunkt „•“: der normale Punkt der Schrift, größer und auf halber x-Höhe
const BULLET = '•', BULLET_SCALE = 4.5, BULLET_LIFT = 0.4;
// Mittelpunkt „·“ (Malpunkt, Trenner): derselbe Punkt, etwas größer, auf halber x-Höhe
const MIDDOT = '·', MIDDOT_SCALE = 1.4, MIDDOT_LIFT = 0.45;

// Akzente aus vorhandenen Zeichen: Basisbuchstabe plus Marke aus der Schrift (' für ´ und `, ^, - für ~, " für ¨, Komma für ¸).
// key: Zeichen, aus dem die Marke entsteht; s: Größe; dy: Höhenversatz in x-Höhen (negativ = höher); rot: Drehung.
const MARKS = {
  '́': { key: "'", s: 1.6, dy: 0, rot: 0.5 },   // ´
  '̀': { key: "'", s: 1.6, dy: 0, rot: -0.5 },  // `
  '̂': { key: '^', alt: "'", s: 1.3, dy: 0, rot: 0 }, // ˆ
  '̃': { key: '-', s: 1, dy: -0.8, rot: -0.2 },  // ~
  '̈': { key: '"', s: 0.9, dy: 0.1, rot: 0 },      // ¨
  '̧': { key: ',', s: 0.8, dy: 0, rot: 0 },        // ¸
};
const UPPER_LIFT = -0.6;

// Brüche gestapelt: 3/4, (a+b)/2 – Zähler über einem Strich, Nenner darunter, beide kleiner.
// Nicht bei Datumsangaben (12/05/2026) oder langen Zahlen; Klammern um Zähler oder Nenner fallen weg.
const FRAC = /(?<![\d/])(\([^()\s]+\)|\d{1,3})\/(\([^()\s]+\)|\d{1,3})(?![\d/])/;
const FRAC_K = 0.62;    // Größe von Zähler und Nenner: klein genug, dass der Bruch nicht in die Nachbarzeilen ragt
const FRAC_BAR = -0.5;  // Bruchstrich in x-Höhen über der Grundlinie
const FRAC_SUP_DROP = 0.55; // Hochzahlen in Zähler und Nenner so viel tiefer (x-Höhen, vor der Verkleinerung)
const FRAC_UP = 0.3, FRAC_DOWN = 1.4; // Grundlinie des Zählers über, des Nenners unter dem Strich (x-Höhen) // Marken über Großbuchstaben höher setzen

// Wurzeln: √(a²+b²), √144, √x – ein Haken mit Dach über dem ganzen Inhalt, in einem Zug wie von Hand; Klammern fallen weg.
const ROOT = /√(\([^()\s]+\)|\d+|\p{L})/u;
const ROOT_HOOK = 1.05, ROOT_TOP = -2.05; // Breite des Hakens und Höhe des Dachs in x-Höhen

const MISSING_W = 1; // Breite einer Fehlmarkierung in x-Höhen
const SPACE_W = 1;   // Wortabstand, falls kein Leerzeichen aufgenommen wurde

// Kleiner Zufallsgenerator mit Startwert, damit die Vorschau beim Tippen nicht springt.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Verschreiber für ein Wort: Buchstabendreher („Hasue“) oder abgebrochener Anfang mit falschem
// Buchstaben („Hauf“ statt „Haus“). letters: Buchstaben, die als Ersatz in Frage kommen. null, wenn nichts passt.
export function misspell(core, letters, r) {
  const chars = [...core];
  if (chars.length < 3) return null;
  const swaps = chars.map((_, i) => i).filter(i => i >= 1 && i < chars.length - 1 && chars[i] !== chars[i + 1]);
  const swap = () => {
    const i = swaps[Math.floor(r() * swaps.length)];
    [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]];
    return chars.join('');
  };
  if (swaps.length && r() < 0.5) return swap();
  const k = 1 + Math.floor(r() * (chars.length - 2)); // 1 bis n−2 richtige Buchstaben, dann ein falscher
  const wrong = letters.filter(c => c !== chars[k].toLowerCase());
  if (!wrong.length) return swaps.length ? swap() : null;
  return chars.slice(0, k).join('') + wrong[Math.floor(r() * wrong.length)];
}

// Durchstreichen: Striche in x-Höhen ab dem Wortanfang auf der Grundlinie. len: Wortlänge, max: bis zum Rand.
// Meist ein Strich, manchmal zwei (der zweite zurück) oder ein Gekritzel in einem Zug.
export function strikeStrokes(len, max, r, pressure = 0.5) {
  const t0 = { ms: 0 };
  const line = (from, y0, to, y1) => {
    const n = Math.max(2, Math.ceil(Math.abs(to - from) / 0.2));
    const amp = 0.02 + r() * 0.03, ph = r() * 2 * Math.PI;
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, taper = Math.min(1, t * 6, (1 - t) * 6); // Anfang und Ende dünner
      return [from + (to - from) * t, y0 + (y1 - y0) * t + amp * Math.sin(ph + t * 7), pressure * (0.55 + 0.45 * taper), t0.ms += 6];
    });
  };
  const over = () => 0.1 + r() * 0.2;                       // Überstand links und rechts
  const L = () => -over(), R = () => Math.min(len + over(), max);
  const style = r(), y = -0.45 + (r() * 2 - 1) * 0.1, tilt = (r() * 2 - 1) * 0.1;
  if (style < 0.6) return [line(L(), y + tilt, R(), y - tilt)];
  if (style < 0.9) return [line(L(), y - 0.12 + tilt, R(), y - 0.12 - tilt), line(R(), y + 0.12 - tilt, L(), y + 0.12 + tilt)];
  const a = L(), b = R();
  return [[...line(a, -0.25, b, -0.3), ...line(b, -0.35, a, -0.55).slice(1), ...line(a, -0.6, b, -0.75).slice(1)]];
}

// Typischer Druck der eigenen Schrift, damit der Streichstrich so kräftig wirkt wie die Buchstaben.
const pressures = new WeakMap();
function typicalPressure(glyphs) {
  if (pressures.has(glyphs)) return pressures.get(glyphs);
  const all = [];
  for (const variants of Object.values(glyphs)) for (const v of variants) for (const s of v) for (const p of s) {
    if (Number.isFinite(p[2])) all.push(p[2]);
  }
  all.sort((a, b) => a - b);
  const med = all.length ? all[all.length >> 1] : 0.5;
  pressures.set(glyphs, med);
  return med;
}

// Strich auf feste Länge ziehen (x-Höhen): ein kurzes „-“ reicht sonst nicht für Pfeil oder ≈
function stretch(g, len) {
  const old = g.maxX - g.minX || 1, f = len / old;
  return { ...g, maxX: g.minX + len, w: g.w + (len - old) * g.u * g.sc,
    strokes: g.strokes.map(s => s.map(([x, ...rest]) => [g.minX + (x - g.minX) * f, ...rest])) };
}

// Striche wellen: aus einem „-“ wird eine Tilde (für ≈). Koordinaten in x-Höhen.
function wavy(g, amp = 0.12, phase = 0) {
  const len = g.maxX - g.minX || 1;
  return { ...g, strokes: g.strokes.map(s => s.map(([x, y, ...rest]) => [x, y + amp * Math.sin(2 * Math.PI * (x - g.minX) / len + phase), ...rest])) };
}

// Pfeil: Schaft plus zwei Striche, die vom Schaftende schräg nach hinten laufen (up/down: Winkel, size: Länge in x-Höhen)
function arrow(shaft, head, up = 0.6, down = -0.6, size = 0.45) {
  const pts = head.strokes.flat(), span = head.maxX - head.minX || 1;
  const tip = shaft.strokes.flat().reduce((a, p) => (p[0] > a[0] ? p : a));
  const mid = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const barb = a => head.strokes.map(s => s.map(([x, y, ...rest]) => {
    const t = (x - head.maxX) / span * size, v = y - mid;
    return [tip[0] + t * Math.cos(a) - v * Math.sin(a), tip[1] + t * Math.sin(a) + v * Math.cos(a), ...rest];
  }));
  return { ...shaft, strokes: [...shaft.strokes, ...barb(up), ...barb(down)] };
}

export function bounds(strokes) {
  let minX = Infinity, maxX = -Infinity;
  for (const s of strokes) for (const p of s) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; }
  return { minX, maxX };
}

// Optischer Abstand: Für jedes Höhenband merken, wo die Tinte links und rechts endet.
// So rückt z. B. ein o unter das Dach eines T, und schräge Schrift wird nicht zu breit.
const BAND = 0.25, B0 = -3, NB = 20; // Bänder von 3 x-Höhen über bis 2 unter der Grundlinie
const KERN = 0.8;                    // Anteil der Lücke, der geschlossen wird
const MAX_KERN = 0.6;                // höchstens so viel näher (x-Höhen)
const profiles = new WeakMap();      // je Variante nur einmal berechnen

function profileOf(strokes) {
  if (profiles.has(strokes)) return profiles.get(strokes);
  const lo = Array(NB).fill(Infinity), hi = Array(NB).fill(-Infinity);
  const add = (x, y) => {
    const b = Math.floor((y - B0) / BAND);
    if (b < 0 || b >= NB) return;
    if (x < lo[b]) lo[b] = x;
    if (x > hi[b]) hi[b] = x;
  };
  for (const s of strokes) {
    s.forEach(([x, y], i) => {
      if (i) { // Zwischenpunkte, damit schnelle Striche kein Band überspringen
        const [px, py] = s[i - 1];
        const n = Math.ceil(Math.hypot(x - px, y - py) / 0.1);
        for (let k = 1; k < n; k++) add(px + (x - px) * k / n, py + (y - py) * k / n);
      }
      add(x, y);
    });
  }
  const prof = { lo, hi };
  profiles.set(strokes, prof);
  return prof;
}

// Wie viel näher (in x-Höhen) darf R an L rücken? Kleinste Lücke über alle Bänder (±1 Band Toleranz).
function kerning(L, R) {
  const a = profileOf(L.strokes), b = profileOf(R.strokes);
  let free = Infinity;
  for (let i = 0; i < NB; i++) {
    if (a.hi[i] === -Infinity) continue;
    for (let j = Math.max(0, i - 1); j <= Math.min(NB - 1, i + 1); j++) {
      if (b.lo[j] === Infinity) continue;
      free = Math.min(free, (L.maxX - a.hi[i]) * L.sc + (b.lo[j] - R.minX) * R.sc);
    }
  }
  return free === Infinity ? 0 : Math.min(free * KERN, MAX_KERN); // keine gemeinsame Höhe (z. B. ' und s) → normaler Abstand
}

// marks: Absatznummern der Überschriften, die mittig stehen und unterstrichen werden (Lernzettel im Beispiel); nur für die Vorschau, nicht für den Export
export function layout(text, profile, options = {}, seed = 1, { marks = null } = {}) {
  text = kiZeichen(text); // Striche, Pfeile, Markdown und Emojis wie von Hand statt roter Kästchen
  const o = { ...DEFAULTS, ...options };
  // Getrennte Zufallsquellen: Regler verschieben so nicht die Variantenwahl.
  const random = rng(seed), pairRandom = rng(seed + 1), jitterRandom = rng(seed + 2);
  const lineRandom = rng(seed + 3);
  // Glockenförmig (Summe zweier Zufallszahlen): meist kleine, selten große Abweichungen wie bei echter Schrift.
  const jitter = (amount, r = jitterRandom) => (r() + r() - 1) * amount * chaosCurve(o.chaos + tired * FATIGUE.chaos);
  const strike = o.strike ?? o.mistakes ?? 0, wobble = o.wobble ?? o.mistakes ?? 0, edges = o.edges || 0;
  const slipGap = Math.round(MISTAKES.gap[0] + (MISTAKES.gap[1] - MISTAKES.gap[0]) * strike);
  const edgeRandom = rng(seed + 5), shiftRandom = rng(seed + 7);
  const fatigue = o.fatigue || 0, fix = o.fix || 0;
  const totalChars = Math.max(1, text.replace(/\s/g, '').length);
  let tired = 0, done = 0; // Müdigkeit an der aktuellen Stelle: 0 am Anfang, fatigue am Ende
  const unit = o.xHeight;
  // Karo: Ziffern und Mathezeichen je ein Kästchen, mittig und nicht größer als das Kästchen (Kästchen 0 = aus)
  const cell = o.cell || 0, numUnit = cell ? Math.min(unit, cell * 0.85 / DIGIT_H) : unit;
  const snapCell = v => Math.ceil(v / cell - 1e-6) * cell; // nächste Kästchenlinie rechts von v (Karos ab Blattkante)
  const left = o.marginL ?? o.margin, right = o.pageW - (o.marginR ?? o.margin), bottom = o.pageH - o.margin;
  const has = key => recordedCount(profile, key) > 0;
  // Aufgenommene Paare, längste zuerst (aus „sch“ wird nicht „s“ + „ch“).
  const pairs = groupsFor(profile).find(g => g.pairs).chars
    .filter(has).map(p => [...p]).sort((a, b) => b.length - a.length);
  const lastVariant = {};
  const missing = new Set();
  const pages = [];
  const letters = LETTERS.filter(has);
  let page, x, baseline, lineAngle, wave, lineStart, lineRight, indent = 0;

  // Zufällige Variante, nie dieselbe wie beim letzten Auftreten dieses Zeichens.
  // r: eigene Zufallsquelle (für Verschreiber), sonst die gemeinsame.
  function pick(key, r = random) {
    const options = profile.glyphs[key].map((v, i) => i).filter(i => profile.glyphs[key][i].length);
    const choices = options.length > 1 ? options.filter(i => i !== lastVariant[key]) : options;
    const i = choices[Math.floor(r() * choices.length)];
    lastVariant[key] = i;
    return profile.glyphs[key][i];
  }

  // Zeichen → Liste aufgenommener Schlüssel, oder null wenn nichts passt.
  function resolve(ch) {
    for (const cand of [ch, ...(ALIASES[ch] || [])]) {
      if ([...cand].every(has)) return [...cand];
    }
    // Schnellstart: solange ein Großbuchstabe fehlt, den Kleinbuchstaben nehmen statt einer roten Lücke
    const low = ch.toLowerCase();
    if (low !== ch && [...low].every(has)) return [...low];
    return null;
  }

  function glyph(key, r, u = unit, turn = 0) {
    const strokes = pick(key, r);
    const b = bounds(strokes);
    const pad = PEN_SIZE / 2;
    const sc = (1 + jitter(CHAOS.size, r)) * (1 + FATIGUE.size * tired);
    const gap = (o.spacing + jitter(CHAOS.gap, r) + FATIGUE.gap * tired) * unit, shift = jitter(CHAOS.shift, r);
    const rot = jitter(CHAOS.rotate, r) + FATIGUE.lean * tired + turn;
    // Um die Buchstabenmitte drehen statt um den linken Fußpunkt, sonst hebt die rechte Seite von der Linie ab.
    const cx = (b.minX + b.maxX) / 2, cy = turn ? -1 : -0.5, cos = Math.cos(rot), sin = Math.sin(rot);
    return {
      strokes, sc, u, minX: b.minX, maxX: b.maxX, gap, rot,
      dx: (pad - b.minX + cx - (cx * cos - cy * sin)) * u * sc,
      w: (b.maxX - b.minX + 2 * pad) * u * sc,
      dy: (shift + (cy - (cx * sin + cy * cos)) * sc) * u,
    };
  }

  // Zeichen mit Akzent oder ¿ ¡ aus vorhandenen Zeichen setzen, sonst null.
  function compose(ch, r) {
    // Wurzel: ein „v“ mit einem Strich darüber, wenn die Schrift kein √ hat (der Inhalt steht danach in der Zeile)
    if (ch === '√' && has('v') && has('-')) {
      const g = glyph('v', r), bar = glyph('-', r, unit * 1.5);
      g.over = [{ g: bar, ox: (g.w - bar.w) / 2, dy: -1.1 * unit, rot: 0 }];
      return g;
    }
    // ≈ ohne Aufnahme: zwei gewellte Striche aus deinem „-“
    if (ch === '≈' && has('-')) {
      // Länge, Wellenhöhe und Lage schwanken mit der Unordnung
      const welle = () => wavy(stretch(glyph('-', r), 1.1 + jitter(0.15, r)), 0.12 + jitter(0.05, r), jitter(0.6, r));
      const g = welle();
      g.dy += 0.15 * unit;
      g.over = [{ g: welle(), ox: jitter(0.1, r) * unit, dy: (-0.25 + jitter(0.05, r)) * unit, rot: 0 }];
      return g;
    }
    // Pfeil ohne Aufnahme: dein „-“ als Schaft, zwei kurze schräge „-“ als Spitze (Winkel und Länge schwanken)
    if ((ch === '→' || ch === '⇨') && has('-')) {
      return arrow(stretch(glyph('-', r), 1.4 + jitter(0.2, r)), glyph('-', r), 0.6 + jitter(0.2, r), -0.6 + jitter(0.2, r), 0.45 * (1 + jitter(0.25, r)));
    }
    if (ch === '¿' && has('?')) return glyph('?', r, unit, Math.PI);
    if (ch === '¡' && has('!')) return glyph('!', r, unit, Math.PI);
    const parts = [...ch.normalize('NFD')];
    if (parts.length !== 2) return null;
    const m = MARKS[parts[1]], keys = resolve(parts[0]);
    if (!m || !keys || keys.length !== 1) return null;
    const key = has(m.key) ? m.key : m.alt && has(m.alt) ? m.alt : null;
    if (!key) return null;
    const g = glyph(keys[0], r), mark = glyph(key, r, unit * m.s);
    const upper = parts[0] !== parts[0].toLowerCase();
    g.over = [{ g: mark, ox: (g.w - mark.w) / 2, dy: (m.dy + (upper && m.dy <= 0.1 && key !== ',' ? UPPER_LIFT : 0)) * unit, rot: m.rot }];
    return g;
  }

  // Ziffer oder Mathezeichen im Kästchen: volle Kästchenbreite, Zeichen selbst mittig darin.
  function cellGlyph(key, r) {
    const g = glyph(key, r, numUnit), room = Math.max(0, (cell - g.w) / 2);
    // leicht versetzt statt genau mittig, aber nie über die Kästchenlinie
    const shiftX = Math.max(-room, Math.min(room, jitter(0.2, r) * cell));
    return { ...g, num: true, ink: g.w, w: cell, gap: 0, shiftX };
  }

  // Bruch als ein Zeichen: w ist die Breite des längeren Teils plus etwas Überstand des Strichs
  function fraction(top, bottom, r) {
    const strip = t => t.replace(/^\((.*)\)$/, '$1');
    // Hochzahlen im Bruch weniger anheben: sonst stößt x² im Nenner an den Bruchstrich und im Zähler an die Zeile darüber
    const lower = gs => gs.map(g => (g.sup ? { ...g, dy: g.dy + FRAC_SUP_DROP * unit } : g));
    const tg = lower(word(strip(top), r, true)), bg = lower(word(strip(bottom), r, true));
    const topW = widthOf(tg) * FRAC_K, botW = widthOf(bg) * FRAC_K;
    return { frac: { tg, bg, topW, botW }, w: Math.max(topW, botW) + 0.5 * unit, gap: o.spacing * unit };
  }

  function root(t, r) {
    const ig = word(t.replace(/^\((.*)\)$/, '$1'), r, true);
    // Zufall je Wurzel: Haken mal steiler, Dach mal etwas schräg
    const j = [jitter(0.12, r), jitter(0.15, r), jitter(0.1, r)];
    return { root: { ig, j }, w: ROOT_HOOK * unit + widthOf(ig) + 0.25 * unit, gap: o.spacing * unit };
  }

  function superscript(t, r) {
    const k = SUP_K, lift = (SUP_LIFT + jitter(0.12, r)) * unit; // Höhe schwankt mit der Unordnung
    return word(t.replace(/^\((.*)\)$/, '$1'), r, true).map(g => g.missing || g.frac ? g
      : { ...g, u: g.u * k, dx: g.dx * k, w: g.w * k, gap: g.gap * k, dy: g.dy * k - lift, sup: true });
  }

  function subscript(t, r) {
    const k = SUP_K, drop = (SUB_DROP + jitter(0.1, r)) * unit, digits = [...t].map(c => String(c.charCodeAt(0) - 0x2080)).join('');
    return word(digits, r, true).map(g => g.missing ? g
      : { ...g, u: g.u * k, dx: g.dx * k, w: g.w * k, gap: g.gap * k, dy: g.dy * k + drop });
  }

  function word(text, r, plain = false) {
    // Hochgestellte Ziffern ohne eigene Aufnahme als Hochzahl (^9)
    text = text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]/gu, c => has(c) ? c : '^' + SUP_DIGIT[c]);
    const rm = ROOT.exec(text);
    if (rm) return [...word(text.slice(0, rm.index), r, plain), root(rm[1], r), ...word(text.slice(rm.index + rm[0].length), r, plain)];
    const fm = FRAC.exec(text);
    if (fm) return [...word(text.slice(0, fm.index), r, plain), fraction(fm[1], fm[2], r), ...word(text.slice(fm.index + fm[0].length), r, plain)];
    const sm = SUP.exec(text);
    if (sm) return [...word(text.slice(0, sm.index), r, plain), ...superscript(sm[1], r), ...word(text.slice(sm.index + sm[0].length), r, plain)];
    const tm = SUB.exec(text);
    if (tm && ![...tm[0]].every(has)) return [...word(text.slice(0, tm.index), r, plain), ...subscript(tm[0], r), ...word(text.slice(tm.index + tm[0].length), r, plain)];
    const chars = [...text], glyphs = [];
    for (let i = 0; i < chars.length;) {
      if ((r || pairRandom)() < o.connect) {
        const pair = pairs.find(p => p.every((c, k) => chars[i + k] === c));
        if (pair) {
          glyphs.push(glyph(pair.join(''), r));
          i += pair.length;
          continue;
        }
      }
      if ((chars[i] === BULLET || (chars[i] === MIDDOT && !has(MIDDOT))) && has('.')) {
        const dot = chars[i] === MIDDOT;
        const g = glyph('.', r, unit * (dot ? MIDDOT_SCALE : BULLET_SCALE));
        g.dy -= (dot ? MIDDOT_LIFT : BULLET_LIFT) * unit;
        glyphs.push(g);
        i++;
        continue;
      }
      const keys = resolve(chars[i]), num = !plain && cell > 0 && CELL_CHARS.has(chars[i]);
      const comp = keys ? null : compose(chars[i], r);
      if (comp) { glyphs.push(comp); i++; continue; }
      if (keys) {
        glyphs.push(...keys.map(k => num ? cellGlyph(k, r) : glyph(k, r)));
        // Karo: Komma/Punkt zwischen Ziffern sitzt auf der Kästchenlinie, ohne eigenes Kästchen (1,056 statt 1, 056)
        if (!plain && cell > 0 && keys.length === 1 && (chars[i] === ',' || chars[i] === '.')
          && /\d/.test(chars[i - 1] ?? '') && /\d/.test(chars[i + 1] ?? '')) glyphs[glyphs.length - 1].onLine = true;
      }
      else {
        missing.add(chars[i]);
        glyphs.push(num ? { missing: chars[i], w: cell, gap: 0, num } : { missing: chars[i], w: MISSING_W * unit, gap: o.spacing * unit });
      }
      i++;
    }
    // Abstand zum Vorgänger um die optische Lücke verkleinern (Kästchen bleiben fest)
    for (let k = 1; k < glyphs.length; k++) {
      if (!glyphs[k].missing && !glyphs[k - 1].missing && !glyphs[k].num && !glyphs[k - 1].num) {
        glyphs[k].gap -= kerning(glyphs[k - 1], glyphs[k]) * unit;
      }
    }
    return glyphs;
  }

  function spaceWidth(r) {
    if (!has(' ')) return SPACE_W * unit;
    const b = bounds(pick(' ', r));
    return (b.maxX - b.minX) * unit;
  }

  const lm = lineMetrics(o);
  const startLine = () => {
    // Ränder: Einzug wandert langsam (halb alter, halb neuer Wert), rechts bricht die Zeile mal früher um
    indent = (indent + edgeRandom()) / 2;
    lineStart = left + indent * EDGES.left * edges * unit;
    lineRight = right - edgeRandom() * EDGES.right * edges * unit;
    // Zeilen versetzen: die ganze Zeile rückt um einen eigenen Betrag nach links oder rechts (Breite bleibt)
    const shift = (shiftRandom() * 2 - 1) * LINE_SHIFT * (o.lineShift || 0);
    const room = Math.max(0, Math.min(shift < 0 ? lineStart - PAGE_EDGE : o.pageW - PAGE_EDGE - lineRight, Math.abs(shift)));
    lineStart += Math.sign(shift) * room;
    lineRight += Math.sign(shift) * room;
    x = lineStart;
    lineAngle = jitter(CHAOS.slant);
    // Sanfte Welle: Wellenlänge 60–140 mm, Höhe bis ±MISTAKES.wave x-Höhen
    wave = { amp: (0.5 + 0.5 * lineRandom()) * MISTAKES.wave * wobble * unit, len: 60 + 80 * lineRandom(), ph: lineRandom() * 2 * Math.PI };
  };
  const yAt = px => baseline + (px - left) * Math.tan(lineAngle)
    + (wave.amp && wave.amp * Math.sin(wave.ph + 2 * Math.PI * (px - left) / wave.len));
  // Druck: je Wort etwas anders, zum Zeilenende hin nachlassend
  const inkAt = (px, flow) => flow * (1 - MISTAKES.fade * wobble * (px - left) / (right - left));
  const newPage = () => {
    page = { items: [] };
    pages.push(page);
    baseline = lm.first;
    startLine();
  };
  const newLine = () => {
    baseline += lm.step;
    startLine();
    if (baseline > bottom) newPage();
  };

  const widthOf = glyphs => glyphs.reduce((n, g, i) => n + g.w + (i ? g.gap : 0), 0);
  // Bruch: Zähler und Nenner mittig, dazwischen ein leicht verjüngter Strich
  function placeFraction(g, x0, y, tilt, flow) {
    const { tg, bg, topW, botW } = g.frac, k = FRAC_K, rot = tilt + lineAngle;
    const ink = wobble ? { ink: inkAt(x0, flow) } : {};
    const row = (glyphs, width, base) => {
      let xx = x0 + (g.w - width) / 2 + jitter(0.12) * unit; // Zähler/Nenner nicht exakt mittig
      glyphs.forEach((h, i) => {
        if (i) xx += h.gap * k;
        if (h.missing) page.items.push({ missing: h.missing, x: xx, y: base, w: h.w * k, s: unit * k, rot });
        else page.items.push({ strokes: h.strokes, x: xx + h.dx * k, y: base + h.dy * k, s: h.u * h.sc * k, rot: h.rot + rot, ...ink });
        xx += h.w * k;
      });
    };
    const bar = y + (FRAC_BAR + jitter(0.06)) * unit;
    row(tg, topW, bar - FRAC_UP * unit);
    row(bg, botW, bar + FRAC_DOWN * unit);
    const len = g.w / unit, p = typicalPressure(profile.glyphs), n = 12;
    // Bruchstrich von Hand: Anfang, Ende, Krümmung und Neigung schwanken mit der Unordnung
    const from = 0.1 + jitter(0.12), to = len - 0.1 + jitter(0.15), bend = 0.03 + jitter(0.05), slope = jitter(0.08);
    const stroke = Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n;
      return [from + (to - from) * t, bend * Math.sin(t * 3) + slope * (t - 0.5), p * (0.6 + 0.4 * Math.min(1, t * 5, (1 - t) * 5)), i * 8];
    });
    page.items.push({ strokes: [stroke], x: x0, y: bar, s: unit, rot, ...ink });
  }

  // Wurzel: Inhalt in voller Größe nach dem Haken, darüber ein Zug: kurzer Anstrich, runter zur Grundlinie, steil hoch, Dach nach rechts
  function placeRoot(g, x0, y, tilt, flow) {
    const { ig, j } = g.root, rot = tilt + lineAngle;
    const ink = wobble ? { ink: inkAt(x0, flow) } : {};
    let xx = x0 + ROOT_HOOK * unit;
    ig.forEach((h, i) => {
      if (i) xx += h.gap;
      if (h.missing) page.items.push({ missing: h.missing, x: xx, y, w: h.w, s: unit, rot });
      else page.items.push({ strokes: h.strokes, x: xx + h.dx, y: y + h.dy, s: h.u * h.sc, rot: h.rot + rot, ...ink });
      xx += h.w;
    });
    const len = g.w / unit, top = ROOT_TOP + j[1], p = typicalPressure(profile.glyphs);
    const corners = [[0.05, -0.45], [0.3, -0.62], [0.62 + j[0], 0.08], [ROOT_HOOK - 0.05, top], [len - 0.05, top + j[2] - 0.08]];
    const stroke = [];
    corners.slice(1).forEach(([bx, by], c) => {
      const [ax, ay] = corners[c], n = c === 3 ? 10 : 3;
      for (let i = c ? 1 : 0; i <= n; i++) {
        const t = i / n, last = c === 3;
        stroke.push([ax + (bx - ax) * t, ay + (by - ay) * t + (last ? 0.04 * Math.sin(t * 3) : 0),
          p * (c === 0 ? 0.6 : last ? 0.95 - 0.35 * t * t : 1), stroke.length * 10]);
      }
    });
    page.items.push({ strokes: [stroke], x: x0, y, s: unit, rot, ...ink });
  }

  // Wort setzen; gibt die x-Position des Wortanfangs zurück.
  let lastNum = false; // endete das vorige Wort mit einer Ziffer im Kästchen?
  function place(glyphs, sp, flow, rc) {
    // Karo: zwischen zwei Zahlen (63 295, n = 9) genau ein leeres Kästchen, nicht zwei
    if (cell && lastNum && glyphs[0]?.num) sp = Math.min(sp, cell / 2);
    lastNum = !!glyphs[glyphs.length - 1]?.num;
    if (x > lineStart && x + sp + widthOf(glyphs) > lineRight) newLine();
    else x += sp;
    const start = x;
    // Ganzes Wort etwas höher oder tiefer und leicht schräg
    const wordDy = jitter(CHAOS.wordShift) * unit, tilt = jitter(CHAOS.wordTilt);
    let from = x;
    glyphs.forEach((g, i) => {
      if (i && !g.onLine) x += g.gap;
      if (g.num) x = snapCell(x);
      if (x > lineStart && x + g.w > right) { newLine(); if (g.num) x = snapCell(x); from = x; } // Wort länger als eine Zeile
      const y = yAt(x) + wordDy + (x - from) * Math.tan(tilt);
      if (g.frac) placeFraction(g, x, y, tilt, flow);
      else if (g.root) placeRoot(g, x, y, tilt, flow);
      else if (g.missing) page.items.push({ missing: g.missing, x, y, w: g.w, s: g.num ? numUnit : unit, rot: lineAngle });
      else {
        // Ziffer ungefähr mittig im Kästchen; Komma mittig auf der Kästchenlinie
        const ox = g.num ? (cell - g.ink) / 2 + (g.shiftX || 0) : g.onLine ? -g.w / 2 : 0;
        const item = { strokes: g.strokes, x: x + ox + g.dx, y: y + g.dy, s: g.u * g.sc, rot: g.rot + tilt + lineAngle };
        if (wobble) item.ink = inkAt(x, flow);
        page.items.push(item);
        for (const o of g.over || []) {
          const mk = { strokes: o.g.strokes, x: x + o.ox + o.g.dx, y: y + o.dy + o.g.dy, s: o.g.u * o.g.sc, rot: o.g.rot + o.rot + tilt + lineAngle };
          if (wobble) mk.ink = item.ink;
          page.items.push(mk);
        }
        // Korrektur: Buchstabe nachgezogen – leicht versetzt ein zweites Mal geschrieben
        if (rc && rc() < FIX.retrace * fix) {
          page.items.push({ ...item, retrace: true, x: item.x + (rc() - 0.5) * 0.08 * unit,
            y: item.y + (rc() - 0.5) * 0.06 * unit, rot: item.rot + (rc() - 0.5) * 0.04 });
        }
      }
      if (!g.onLine) x += g.w;
      textEnd = Math.max(textEnd, x);
    });
    return start;
  }

  // Verschreiber: falscher Anfang als Glyphen, oder null. Nutzt die Zufallsquelle des Wortes,
  // damit der Rest des Textes dieselben Varianten behält.
  let wordIndex = 0, sinceSlip = Infinity;
  function slipFor(w, r, chance) {
    if (!(chance < MISTAKES.rate * strike) || sinceSlip < slipGap) return null;
    const core = w.match(/^\p{L}+/u)?.[0];
    if (!core || [...core].length < MISTAKES.minLen || ![...core].every(has)) return null;
    const wrong = misspell(core, letters, r);
    if (!wrong) return null;
    const glyphs = word(wrong, r);
    return widthOf(glyphs) <= right - left - EDGES.left * unit ? glyphs : null; // nie über zwei Zeilen
  }

  // Vergessenes Wort: ^ in die Lücke, das Wort klein darüber. Gibt true zurück, wenn es so gesetzt wurde.
  let sinceForget = Infinity;
  function forget(w, sp, words, wi, rc) {
    sinceForget++;
    if (!fix || !(rc() < FIX.forget * fix) || sinceForget < FIX.gap) return false;
    const chars = [...w];
    if (wi === 0 || wi >= words.length - 1 || !words[wi + 1] || x <= lineStart) return false; // braucht Nachbarn links und rechts
    if (chars.length < 2 || chars.length > 10 || !chars.every(c => resolve(c)) || FRAC.test(w) || ROOT.test(w)) return false;
    sinceForget = 0;
    const cx = x + sp / 2, base = yAt(cx);
    page.items.push({ strokes: caretStrokes(rc, typicalPressure(profile.glyphs)), x: cx, y: base, s: unit, rot: lineAngle, caret: true });
    const glyphs = word(w, rc), k = FIX.scale, width = widthOf(glyphs) * k;
    let xx = Math.min(Math.max(cx - width / 2, left), right - width);
    const y0 = base - FIX.lift * unit;
    glyphs.forEach((g, i) => {
      if (i) xx += g.gap * k;
      page.items.push({ strokes: g.strokes, x: xx + g.dx * k, y: y0 + g.dy * k, s: g.u * g.sc * k, rot: g.rot + lineAngle, inserted: true });
      xx += g.w * k;
    });
    return true;
  }

  newPage();
  let textEnd = -Infinity;
  text.split('\n').forEach((para, pi) => {
    if (pi > 0) newLine();
    const from = page.items.length, lineAtStart = baseline;
    textEnd = -Infinity;
    const words = para.split(' ');
    words.forEach((w, wi) => {
      const sp = wi > 0 && x > lineStart ? spaceWidth() : 0;
      if (!w) { x += sp; return; }
      tired = fatigue * done / totalChars;
      done += [...w].length;
      // Eigene Zufallsquelle für Korrekturen, damit sie die übrigen Entscheidungen nicht verschieben
      const rc = fix ? rng((Math.imul(seed ^ 0x5bd1e995, 0x27d4eb2d) + wordIndex * 0x165667b1) >>> 0) : null;
      if (rc && forget(w, sp, words, wi, rc)) { wordIndex++; sinceSlip++; return; }
      let flow = 1, slip = null, r;
      if (strike || wobble) {
        r = rng((Math.imul(seed, 0x9e3779b1) + wordIndex * 0x85ebca6b) >>> 0);
        const chance = r();
        flow = 1 + (r() * 2 - 1) * MISTAKES.flow * wobble;
        slip = slipFor(w, r, chance);
      }
      wordIndex++;
      sinceSlip++;
      if (!slip) { place(word(w), sp, flow, rc); return; }
      // Erst falsch, durchstreichen, dann richtig daneben
      sinceSlip = 0;
      const start = place(slip, sp, flow, rc), len = (x - start) / unit;
      page.items.push({
        strokes: strikeStrokes(len, (right - start) / unit, r, typicalPressure(profile.glyphs)),
        x: start, y: yAt(start), s: unit, rot: lineAngle, strike: true, ...(wobble ? { ink: inkAt(start, flow) } : {}),
      });
      place(word(w), spaceWidth(r), flow, rc);
    });
    if (marks?.includes(pi) && page.items.length > from && baseline === lineAtStart) {
      // Überschrift (Lernzettel): Textbreite von der ersten Buchstabenkante bis zur letzten, mittig auf der Seite
      const its = page.items.slice(from), x0t = Math.min(...its.map(it => it.x)), x1t = textEnd;
      const dx = (left + right) / 2 - (x0t + x1t) / 2;
      for (const it of its) it.x += dx;
      // Unterstrich: leicht geschwungen, nicht gerade, unter der Schrift
      const a0 = x0t + dx - 0.6 * unit, a1 = x1t + dx + 0.6 * unit, yl = Math.max(...its.map(it => it.y)) + 0.5 * unit, n = 12;
      const pts = Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [a0 + (a1 - a0) * t, yl + (0.12 * Math.sin(Math.PI * t) - 0.06 * t) * unit]; });
      page.lines = [...(page.lines || []), { pts, w: 0.35 }];
    }
  });

  return { pages, missing: [...missing], spaceMissing: !has(' ') };
}
