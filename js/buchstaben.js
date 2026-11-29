// Buchstaben-Erkennung für den Scan-Import, ganz auf dem Gerät: kleines CNN (28×28, int8-Gewichte, ~200 KB),
// trainiert mit tools/buchstaben-training.py auf EMNIST, UJI Pen Characters, HWCD und den mitgelieferten Schriften.
// Das Netz erkennt die Form; Groß/klein bei gleicher Form (c/C, o/O …) und Satzzeichen entscheidet die Lage in der Zeile.
let cached = null;

export async function loadModel(base = new URL('../model/', import.meta.url)) {
  if (cached) return cached;
  const [meta, bin] = await Promise.all([
    fetch(new URL('buchstaben.json', base)).then(r => r.json()),
    fetch(new URL('buchstaben.bin', base)).then(r => r.arrayBuffer()),
  ]);
  return (cached = fromData(meta, bin));
}

export function fromData(meta, bin) {
  const q = new Int8Array(bin), layers = {};
  for (const L of meta.layers) {
    const n = L.shape.reduce((a, b) => a * b, 1), per = n / L.shape[0], w = new Float32Array(n);
    for (let o = 0; o < L.shape[0]; o++) for (let k = 0; k < per; k++) w[o * per + k] = q[L.offset + o * per + k] * L.scale[o];
    layers[L.name] = { w, b: Float32Array.from(L.bias), shape: L.shape };
  }
  return { labels: meta.labels, layers };
}

// Ausschnitt (0/1 oder 0..1, Breite w, Höhe h, eng um die Tinte) seitentreu auf 20 px, mittig in 28×28,
// je Pixel 4×4 Stichproben – genau wie norm28 im Training.
export function norm28(src, w, h) {
  const s = 20 / Math.max(w, h), ox = (28 - w * s) / 2, oy = (28 - h * s) / 2, out = new Float32Array(784);
  const at = (i, off, n) => { const v = Math.floor(((i + 0.5) / 4 - off) / s); return v >= 0 && v < n ? v : -1; };
  const xs = Array.from({ length: 112 }, (_, i) => at(i, ox, w)), ys = Array.from({ length: 112 }, (_, i) => at(i, oy, h));
  for (let y = 0; y < 112; y++) {
    if (ys[y] < 0) continue;
    const row = ys[y] * w, o = (y >> 2) * 28;
    for (let x = 0; x < 112; x++) if (xs[x] >= 0) out[o + (x >> 2)] += src[row + xs[x]];
  }
  for (let i = 0; i < 784; i++) out[i] /= 16;
  return out;
}

// 3×3-Faltung mit Rand 1, danach ReLU. x: Kanäle × s × s
function conv(x, s, L) {
  const [co, ci] = L.shape, n = s * s, p = s + 2, pn = p * p, w = L.w, out = new Float32Array(co * n);
  const xp = new Float32Array(ci * pn); // Eingang mit Nullrand, damit die innere Schleife ohne Grenzprüfung läuft
  for (let i = 0; i < ci; i++) for (let y = 0; y < s; y++) xp.set(x.subarray(i * n + y * s, i * n + y * s + s), i * pn + (y + 1) * p + 1);
  for (let o = 0; o < co; o++) {
    const ob = o * n;
    out.fill(L.b[o], ob, ob + n);
    for (let i = 0; i < ci; i++) {
      const k = (o * ci + i) * 9, xb = i * pn;
      const w0 = w[k], w1 = w[k + 1], w2 = w[k + 2], w3 = w[k + 3], w4 = w[k + 4], w5 = w[k + 5], w6 = w[k + 6], w7 = w[k + 7], w8 = w[k + 8];
      for (let y = 0; y < s; y++) {
        const r0 = xb + y * p, r1 = r0 + p, r2 = r1 + p, d = ob + y * s;
        for (let c = 0; c < s; c++) {
          out[d + c] += w0 * xp[r0 + c] + w1 * xp[r0 + c + 1] + w2 * xp[r0 + c + 2]
            + w3 * xp[r1 + c] + w4 * xp[r1 + c + 1] + w5 * xp[r1 + c + 2]
            + w6 * xp[r2 + c] + w7 * xp[r2 + c + 1] + w8 * xp[r2 + c + 2];
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) if (out[i] < 0) out[i] = 0;
  return out;
}
function pool(x, c, s) {
  const t = s >> 1, out = new Float32Array(c * t * t);
  for (let k = 0; k < c; k++) for (let y = 0; y < t; y++) for (let xx = 0; xx < t; xx++) {
    const b = k * s * s + 2 * y * s + 2 * xx;
    out[k * t * t + y * t + xx] = Math.max(x[b], x[b + 1], x[b + s], x[b + s + 1]);
  }
  return out;
}
function dense(x, L, relu) {
  const [o, n] = L.shape, out = new Float32Array(o);
  for (let i = 0; i < o; i++) {
    let v = L.b[i];
    for (let k = 0, wb = i * n; k < n; k++) v += L.w[wb + k] * x[k];
    out[i] = relu && v < 0 ? 0 : v;
  }
  return out;
}
export function logits(m, input) {
  const L = m.layers;
  let x = pool(conv(conv(input, 28, L.c1), 28, L.c2), 32, 28);
  x = pool(conv(x, 14, L.c3), 64, 14);
  x = pool(conv(x, 7, L.c4), 96, 7);
  return dense(dense(x, L.f1, true), L.f2, false);
}

// Erwartete Lage je Zeichen in x-Höhen: [Oberkante über der Grundlinie, Unterkante unter der Grundlinie].
// Median aus den 13 mitgelieferten Handschriften (schriften/*.json, demo/demo-schrift.json).
const GEOM = {"0":[1.46,-0.06],"1":[1.4,0],"2":[1.39,0],"3":[1.49,0],"4":[1.62,-0.01],"5":[1.55,-0.06],"6":[1.49,-0.04],"7":[1.54,0],"8":[1.57,0],"9":[1.6,0.07],"A":[1.69,-0.02],"B":[1.54,-0.02],"C":[1.54,-0.12],"D":[1.59,0],"E":[1.51,0],"F":[1.54,-0.01],"G":[1.51,-0.1],"H":[1.65,-0.02],"I":[1.53,0],"J":[1.62,0.05],"K":[1.58,-0.02],"L":[1.51,0.02],"M":[1.49,0],"N":[1.47,-0.02],"O":[1.42,0],"P":[1.5,-0.02],"Q":[1.49,0.09],"R":[1.58,0],"S":[1.57,-0.02],"T":[1.52,-0.08],"U":[1.42,-0.07],"V":[1.47,-0.02],"W":[1.57,0],"X":[1.47,0.02],"Y":[1.47,0.07],"Z":[1.45,0],"a":[1.06,0],"b":[1.86,0],"c":[1,0],"d":[1.87,-0.01],"e":[0.98,0],"f":[1.9,0.97],"g":[0.99,1],"h":[1.92,0.03],"i":[1.53,-0.06],"j":[1.55,0.96],"k":[1.63,0.09],"l":[1.88,0.14],"m":[0.99,0],"n":[0.96,0],"o":[0.99,0],"p":[0.95,0.86],"q":[0.94,0.97],"r":[1.04,0],"s":[1.01,0.02],"t":[1.71,-0.03],"u":[0.98,-0.04],"v":[0.99,-0.02],"w":[0.99,-0.03],"x":[1,0.02],"y":[0.97,0.91],"z":[1.03,0.04],"ä":[1.59,0],"ö":[1.5,0],"ü":[1.46,-0.1],"Ä":[2.23,-0.02],"Ö":[1.98,0],"Ü":[2.08,-0.07],"ß":[1.67,0.55],".":[0.23,-0.16],",":[0.23,0.34],"!":[1.6,0.14],"?":[1.49,0.11],":":[1.01,-0.13],";":[1.03,0.43],"-":[0.7,-0.61],"(":[1.64,0.07],")":[1.61,0.08],"/":[1.7,0.16],"+":[1.05,-0.09],"=":[0.8,-0.33],"%":[1.49,-0.03],"'":[1.69,-1.18]};
const SIGMA = 0.3;
const SAME = [...'cjkmopsuvwxyzöü'];
// Seltene Zeichen etwas zurückhaltender wählen, damit ein schräges l nicht zum / wird
const PRIOR = ch => (/[0-9]/.test(ch) ? 0.7 : /[a-zA-ZäöüÄÖÜß]/.test(ch) ? 1 : 0.3);

// Tintengruppe aus pageLetters (scan.js) → { ch, conf } oder null (berührende Buchstaben, Gekritzel).
// conf: Sicherheit 0..1 nach Form und Lage zusammen.
export function recognize(m, it) {
  const r = rate(m, it);
  return r && r.none <= 0.5 ? { ch: r.ch, conf: r.conf } : null;
}

// Teil einer Gruppe zwischen zwei senkrechten Schnitten (Spalten a ≤ x < b, relativ zur Gruppe)
function part(it, a, b) {
  const { g, w } = it, bw = g.x1 - g.x0 + 1, inside = new Set();
  for (const p of g.px) { const rx = (p % w) - g.x0; if (rx >= a && rx < b) inside.add(p); }
  // Kleine Bruchstücke am Schnittrand gehören zum Nachbarn (Rest eines Strichs, fremde Umlautpunkte): weglassen
  const seen = new Set(), keep = [], edge = rx => (rx === a && a > 0) || (rx === b - 1 && b < bw);
  for (const s of inside) {
    if (seen.has(s)) continue;
    const comp = [s], stack = [s];
    seen.add(s);
    let touches = false;
    while (stack.length) {
      const p = stack.pop();
      if (edge((p % w) - g.x0)) touches = true;
      for (const q of [p - 1, p + 1, p - w, p + w, p - w - 1, p - w + 1, p + w - 1, p + w + 1]) if (inside.has(q) && !seen.has(q)) { seen.add(q); comp.push(q); stack.push(q); }
    }
    if (!touches || comp.length >= 0.15 * inside.size) keep.push(...comp);
  }
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
  for (const p of keep) {
    const x = p % w, y = (p / w) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return keep.length < 3 ? null : { ...it, g: { px: keep, x0, x1, y0, y1, parts: 1 } };
}

// Gruppe lesen; verbundene Buchstaben per Erkennung zerlegen: Schnitte an dünnen Stellen (Spalten mit wenig Tinte),
// die Zerlegung, deren Teile zusammen am sichersten wie Buchstaben aussehen, gewinnt.
// Gibt [{ ch, conf, it }] zurück (it: Teil-Gruppe für toGlyph), leer, wenn nichts Brauchbares darin steckt.
export function readGroup(m, it) {
  const { g, w, xh } = it, bw = g.x1 - g.x0 + 1;
  const whole = rate(m, it);
  if (bw <= 1.3 * xh && whole && whole.none <= 0.5 && whole.conf >= 0.5) return [{ ch: whole.ch, conf: whole.conf, it }];
  if (bw < 0.5 * xh) return whole && whole.none <= 0.5 ? [{ ch: whole.ch, conf: whole.conf, it }] : [];
  const col = new Float32Array(bw);
  for (const p of g.px) col[(p % w) - g.x0]++;
  const ink = [...col].filter(v => v > 0).sort((a, b) => a - b), thin = ink[Math.floor(ink.length * 0.25)] || 1;
  let cuts = [];
  for (let x = 1; x < bw - 1; x++) if (col[x] <= 1.6 * thin && col[x] <= col[x - 1] && col[x] <= col[x + 1]) cuts.push(x);
  // nahe Schnitte zusammenfassen: die dünnste Stelle bleibt
  const gap = Math.max(2, 0.15 * xh), merged = [];
  for (const x of cuts) {
    const last = merged[merged.length - 1];
    if (last !== undefined && x - last < gap) { if (col[x] < col[last]) merged[merged.length - 1] = x; } else merged.push(x);
  }
  cuts = [0, ...merged, bw];
  const best = [{ s: 0, from: -1 }], memo = new Map();
  for (let j = 1; j < cuts.length; j++) {
    best[j] = { s: -Infinity, from: -1 };
    for (let i = j - 1; i >= Math.max(0, j - 6); i--) {
      const width = cuts[j] - cuts[i];
      if (width > 1.9 * xh) break;
      if (best[i].s === -Infinity || (width < 0.12 * xh && !(i === 0 && j === cuts.length - 1))) continue;
      const sub = part(it, cuts[i], cuts[j]);
      const r = sub ? rate(m, sub, j === cuts.length - 1 ? END : INNER) : null;
      // Teil ohne Tinte kostet wenig (Lücke), ein „none“-Teil viel
      const s = !sub ? -0.5 : Math.log(Math.max(1e-6, r ? r.conf : 0)) + SEG_BONUS;
      memo.set(i + ',' + j, { sub, r });
      if (best[i].s + s > best[j].s) best[j] = { s: best[i].s + s, from: i };
    }
  }
  const out = [];
  for (let j = cuts.length - 1; j > 0 && best[j].from >= 0; j = best[j].from) {
    const { sub, r } = memo.get(best[j].from + ',' + j);
    if (sub && r && r.none <= 0.5) out.unshift({ ch: r.ch, conf: r.conf, it: sub });
  }
  return out;
}
const SEG_BONUS = Math.log(3); // gleicht aus, dass mehr Teile mehr Faktoren < 1 bedeuten

// Innerhalb eines Wortes nur Buchstaben und Ziffern, am Ende auch Satzzeichen
const INNER = ch => /[\p{L}\p{N}]/u.test(ch), END = ch => INNER(ch) || '.,!?:;'.includes(ch);

// Netz und Lage → Wert je Zeichen (Form × Lage), dazu „none“
function scores(m, it) {
  const { g, mask, w, base, xh } = it, bw = g.x1 - g.x0 + 1, bh = g.y1 - g.y0 + 1, src = new Uint8Array(bw * bh);
  for (const p of g.px) src[(((p / w) | 0) - g.y0) * bw + (p % w) - g.x0] = mask[p];
  const z = logits(m, norm28(src, bw, bh)), mx = Math.max(...z);
  const e = Array.from(z, v => Math.exp(v - mx)), sum = e.reduce((a, b) => a + b, 0);
  const top = (base - g.y0) / xh, bottom = (g.y1 - base) / xh;
  // Gleiche Form in groß und klein: Wahrscheinlichkeit teilen, die Höhe entscheidet
  const p = e.map(v => v / sum), at = c => m.labels.indexOf(c);
  for (const c of SAME) { const i = at(c), j = at(c.toUpperCase()), v = (p[i] + p[j]) / 2; p[i] = p[j] = v; }
  const s = {};
  m.labels.forEach((ch, i) => {
    if (GEOM[ch]) s[ch] = p[i] * Math.exp(-((top - GEOM[ch][0]) ** 2 + (bottom - GEOM[ch][1]) ** 2) / (2 * SIGMA ** 2));
  });
  return { s, none: p[at('none')] };
}

function rate(m, it, allow = () => true) {
  const { s, none } = scores(m, it);
  let best = null, total = 0;
  for (const ch in s) {
    if (!allow(ch)) continue;
    const v = s[ch] * PRIOR(ch);
    total += v;
    if (!best || v > best.v) best = { ch, v };
  }
  return best ? { ch: best.ch, conf: (best.v / total) * (1 - none), none } : null;
}

// Wort mit bekanntem Text (z. B. aus der Texterkennung von GoodNotes im PDF) zerlegen: Schnitte so wählen,
// dass jedes Stück am besten zu „seinem“ Buchstaben passt. groups: Tintengruppen im Wortkasten (pageLetters).
// Gibt [{ ch, conf, it }] je Buchstabe zurück; conf: wie sicher das Stück wirklich dieser Buchstabe ist.
export function readWord(m, groups, text) {
  const chars = [...text].filter(c => c.trim());
  if (!groups.length || !chars.length) return [];
  const first = groups[0], w = first.w, px = groups.flatMap(g => g.g.px);
  const g = { px, x0: Math.min(...groups.map(o => o.g.x0)), x1: Math.max(...groups.map(o => o.g.x1)),
    y0: Math.min(...groups.map(o => o.g.y0)), y1: Math.max(...groups.map(o => o.g.y1)), parts: groups.length };
  const it = { ...first, g }, xh = it.xh, bw = g.x1 - g.x0 + 1;
  const col = new Float32Array(bw);
  for (const p of px) col[(p % w) - g.x0]++;
  // Schnittstellen: alle örtlichen Tiefpunkte der Tinte, nahe zusammengefasst; genug für die Zahl der Buchstaben
  let cuts = [];
  for (let x = 1; x < bw - 1; x++) if (col[x] <= col[x - 1] && col[x] <= col[x + 1] && (col[x] < col[x - 1] || col[x] < col[x + 1] || col[x] === 0)) cuts.push(x);
  const gap = Math.max(2, 0.18 * xh), merged = [];
  for (const x of cuts) {
    const last = merged[merged.length - 1];
    if (last !== undefined && x - last < gap) { if (col[x] < col[last]) merged[merged.length - 1] = x; } else merged.push(x);
  }
  cuts = [0, ...merged, bw];
  const n = cuts.length, K = chars.length, slack = Math.max(1.2 * xh, 0.2 * bw);
  if (n - 1 < K) return [];
  const cache = new Map(), piece = (i, j) => {
    const key = i * 1000 + j;
    if (!cache.has(key)) { const sub = part(it, cuts[i], cuts[j]); cache.set(key, sub ? { sub, ...scores(m, sub) } : null); }
    return cache.get(key);
  };
  // best[k][j]: bester Wert, wenn die ersten k Buchstaben bis Schnitt j reichen
  const best = Array.from({ length: K + 1 }, () => new Float64Array(n).fill(-Infinity)), from = Array.from({ length: K + 1 }, () => new Int32Array(n).fill(-1));
  best[0][0] = 0;
  for (let k = 1; k <= K; k++) {
    const ch = chars[k - 1];
    for (let j = 1; j < n; j++) {
      if (n - 1 - j < K - k) continue; // für die restlichen Buchstaben müssen Schnitte übrig bleiben
      if (Math.abs(cuts[j] - bw * k / K) > slack) continue; // Buchstabe k endet ungefähr bei k/K der Wortbreite
      for (let i = j - 1; i >= 0; i--) {
        const width = cuts[j] - cuts[i];
        if (width > 2.2 * xh) break;
        if (best[k - 1][i] === -Infinity) continue;
        const pc = piece(i, j);
        const v = best[k - 1][i] + (pc ? Math.log(Math.max(1e-9, (pc.s[ch] ?? 0) * (1 - pc.none))) : -30);
        if (v > best[k][j]) { best[k][j] = v; from[k][j] = i; }
      }
    }
  }
  if (best[K][n - 1] === -Infinity) return [];
  const out = [];
  for (let k = K, j = n - 1; k > 0; k--) {
    const i = from[k][j], pc = piece(i, j), ch = chars[k - 1];
    if (pc && pc.s[ch] !== undefined) {
      // Passt das Stück zum erwarteten Buchstaben? Verhältnis zum bestpassenden Zeichen (1 = selbst das beste)
      const top = Math.max(...Object.values(pc.s));
      out.unshift({ ch, conf: (top ? pc.s[ch] / top : 0) * (1 - pc.none), it: pc.sub });
    }
    j = i;
  }
  return out;
}
