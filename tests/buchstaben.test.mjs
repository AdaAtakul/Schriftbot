// Selbsttest der Buchstaben-Erkennung: node tests/buchstaben.test.mjs
// Prüft, dass die JS-Rechnung genau das trainierte Netz nachbildet (Werte aus tools/buchstaben-training.py)
// und dass die Lage in der Zeile Groß/klein entscheidet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromData, logits, norm28, recognize } from '../js/buchstaben.js';

const bin = readFileSync(new URL('../model/buchstaben.bin', import.meta.url));
const meta = JSON.parse(readFileSync(new URL('../model/buchstaben.json', import.meta.url), 'utf8'));
const m = fromData(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));

for (const f of JSON.parse(readFileSync(new URL('./buchstaben-fixture.json', import.meta.url), 'utf8'))) {
  const z = logits(m, Float32Array.from(f.input));
  const diff = Math.max(...f.logits.map((v, i) => Math.abs(v - z[i])));
  assert.ok(diff < 0.01, `Abweichung zum Training ${diff}`);
  assert.equal(z.indexOf(Math.max(...z)), f.logits.indexOf(Math.max(...f.logits)));
}

// Einpassen: ein 10×20-Block wird 10×20 px groß (Maßstab 1) und liegt mittig
const block = norm28(new Uint8Array(200).fill(1), 10, 20);
assert.ok(Math.abs(block.reduce((a, b) => a + b, 0) - 200) < 1e-9);
assert.equal(block[14 * 28 + 14], 1);
assert.equal(block[14 * 28 + 2], 0);

// Ring als „o“: auf x-Höhe klein, über die ganze Höhe groß
const W = 40, H = 40, mask = new Uint8Array(W * H), px = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const r = Math.hypot(x - 19.5, y - 19.5);
  if (r > 14 && r < 18) { mask[y * W + x] = 1; px.push(y * W + x); }
}
const g = { px, x0: 2, x1: 37, y0: 2, y1: 37 };
const small = recognize(m, { g, mask, w: W, base: 37, xh: 36 });
const big = recognize(m, { g, mask, w: W, base: 37, xh: 20 });
assert.ok(small && ['o', '0', 'O'].includes(small.ch) && small.ch !== 'O', 'kleiner Ring: ' + JSON.stringify(small));
assert.ok(big && ['O', '0'].includes(big.ch), 'großer Ring: ' + JSON.stringify(big));
console.log('OK – Buchstaben-Erkennung', meta.accuracy);
