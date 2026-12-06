// Selbsttest für den Scan-Import: node tests/scan.test.mjs
import assert from 'node:assert/strict';
import { pageLetters, toGlyph, components, inkMask, thin, trace } from '../js/scan.js';

// Künstliche Seite: weiß, helle Papierlinie, dicke schwarze Striche
const W = 200, H = 170, img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) };
const dot = (cx, cy, r, v = 20) => {
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
    if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= 0 && y >= 0 && x < W && y < H) img.data.set([v, v, v, 255], (y * W + x) * 4);
  }
};
const line = (x0, y0, x1, y1) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)); for (let k = 0; k <= n; k++) dot(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n, 1.6); };
for (let x = 0; x < W; x++) img.data.set([208, 210, 211, 255], (61 * W + x) * 4); // Papierlinie (hell)
// „oil“: Grundlinie y = 60, x-Höhe 20 px
for (let a = 0; a < 64; a++) dot(20 + 9 * Math.cos(a / 10), 50 + 9 * Math.sin(a / 10), 1.6); // o
line(45, 41, 45, 60); dot(45, 33, 2.2); // i mit Punkt
line(60, 22, 60, 60); // l
// „nn“, das sich berührt
line(110, 41, 110, 60); line(110, 44, 122, 42); line(122, 42, 122, 60); line(122, 60, 126, 42); line(126, 42, 136, 44); line(136, 44, 136, 60);
// zweite Zeile (Grundlinie y = 140): „oo“
for (const cx of [20, 50]) for (let a = 0; a < 64; a++) dot(cx + 9 * Math.cos(a / 10), 130 + 9 * Math.sin(a / 10), 1.6);

assert.equal(components(inkMask(img, 0, 0, W, H), W, H).length >= 4, true, 'Papierlinie zählt nicht als Tinte');
const all = pageLetters(img);
const line1 = all.filter(l => l.base < 100), line2 = all.filter(l => l.base > 100);
assert.equal(line1.length, 4, 'Zeile 1: o, i (mit Punkt), l, „nn“ als eine Gruppe');
assert.equal(line2.length, 2, 'Zeile 2: o, o');
const word = line1.slice(0, 3).map((l, i) => ({ ...l, ch: 'oil'[i] }));
assert.equal(word[1].g.parts, 2, 'i besteht aus Stamm und Punkt');
assert.ok(Math.abs(word[0].xh - 21) <= 2, 'x-Höhe der Zeile ' + word[0].xh);
assert.ok(Math.abs(word[0].base - 60) <= 2, 'Grundlinie Zeile 1');
assert.ok(Math.abs(line2[0].base - 140) <= 2 && Math.abs(line2[0].xh - 21) <= 2, 'Grundlinie und x-Höhe Zeile 2');
const gl = word.map(l => toGlyph(l));
assert.deepEqual(gl.map(g => g.status), ['ok', 'ok', 'ok'], gl.map(g => g.why).join(' | '));
const ys = g => g.strokes.flat().map(p => p[1]);
assert.ok(Math.max(...ys(gl[0])) > -0.15 && Math.min(...ys(gl[0])) < -0.8, 'o reicht von Grundlinie bis x-Höhe');
assert.ok(Math.min(...ys(gl[2])) < -1.6, 'l reicht über die x-Höhe');
assert.ok(gl[1].strokes.length >= 2, 'i: Stamm und Punkt als eigene Striche');
assert.ok(gl.every(g => g.strokes.every(s => s.every(p => p.length === 4))), 'Format [x, y, Druck, ms]');
// Falsche Größe: als „a“ ausgegebenes l wird rot
assert.equal(toGlyph({ ...word[2], ch: 'a' }).status, 'bad');

// Zerstückeln: dicke, in einem Zug geschriebene Formen bleiben ein Strich (vorher 4–8 Stücke je Buchstabe)
{
  const S = 120, m = new Uint8Array(S * S);
  const blob = (cx, cy, r) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) m[y * S + x] = 1; };
  const pen = (pts, r) => { for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])); for (let k = 0; k <= n; k++) blob(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, r); } };
  // „e“: Querstrich, Schleife oben herum, Bogen nach unten rechts aus – Strichbreite 7 px
  const e = [[20, 60], [90, 60]];
  for (let t = 0; t <= 1.6 * Math.PI; t += 0.05) e.push([55 + 35 * Math.cos(-t), 60 + 35 * Math.sin(-t)]);
  pen(e, 3.5);
  const sk = thin(m, S, S), ink = m.reduce((s, v) => s + v, 0), skel = sk.reduce((s, v) => s + v, 0);
  const lines = trace(sk, S, S, Math.max(3, Math.round(1.5 * ink / skel)));
  assert.equal(lines.length, 1, '„e“ als ein Strich, nicht ' + lines.length);
  assert.ok(lines[0].length > 150, 'Strich deckt die ganze Form ab');
  // Kreuz „+“: zwei gerade Striche, die geradeaus durch die Kreuzung laufen
  m.fill(0); pen([[20, 60], [100, 60]], 3.5); pen([[60, 20], [60, 100]], 3.5);
  const plus = trace(thin(m, S, S), S, S, 8);
  assert.equal(plus.length, 2, '„+“ als zwei Striche');
  assert.ok(plus.every(l => Math.hypot(l[0][0] - l.at(-1)[0], l[0][1] - l.at(-1)[1]) > 60), 'jeweils geradeaus durch');
}
console.log('OK – Scan-Import');
