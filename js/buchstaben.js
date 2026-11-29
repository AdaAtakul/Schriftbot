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
  const [co, ci] = L.shape, n = s * s, out = new Float32Array(co * n), w = L.w;
  for (let o = 0; o < co; o++) {
    const ob = o * n;
    out.fill(L.b[o], ob, ob + n);
    for (let i = 0; i < ci; i++) {
      const xb = i * n, wb = (o * ci + i) * 9;
      for (let k = 0; k < 9; k++) {
        const wv = w[wb + k];
        if (!wv) continue;
        const dy = ((k / 3) | 0) - 1, dx = (k % 3) - 1;
        const x0 = Math.max(0, -dx), x1 = Math.min(s, s - dx);
        for (let y = Math.max(0, -dy), y1 = Math.min(s, s - dy); y < y1; y++) {
          const src = xb + (y + dy) * s + dx, dst = ob + y * s;
          for (let xx = x0; xx < x1; xx++) out[dst + xx] += wv * x[src + xx];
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
  const { g, mask, w, base, xh } = it, bw = g.x1 - g.x0 + 1, bh = g.y1 - g.y0 + 1, src = new Uint8Array(bw * bh);
  for (const p of g.px) src[(((p / w) | 0) - g.y0) * bw + (p % w) - g.x0] = mask[p];
  const z = logits(m, norm28(src, bw, bh)), mx = Math.max(...z);
  const e = Array.from(z, v => Math.exp(v - mx)), sum = e.reduce((a, b) => a + b, 0);
  const top = (base - g.y0) / xh, bottom = (g.y1 - base) / xh;
  // Gleiche Form in groß und klein: Wahrscheinlichkeit teilen, die Höhe entscheidet
  const p = e.map(v => v / sum), at = c => m.labels.indexOf(c);
  for (const c of SAME) { const i = at(c), j = at(c.toUpperCase()), v = (p[i] + p[j]) / 2; p[i] = p[j] = v; }
  let best = null, total = 0;
  m.labels.forEach((ch, i) => {
    if (!GEOM[ch]) return;
    const [t, b] = GEOM[ch], score = p[i] * PRIOR(ch) * Math.exp(-((top - t) ** 2 + (bottom - b) ** 2) / (2 * SIGMA ** 2));
    total += score;
    if (!best || score > best.score) best = { ch, score };
  });
  const none = p[at('none')];
  if (!best || none > 0.5) return null;
  return { ch: best.ch, conf: (best.score / total) * (1 - none) };
}
