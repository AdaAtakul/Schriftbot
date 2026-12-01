// Selbsttest für Karos: Ziffern und Mathezeichen belegen je ein Kästchen. node tests/karo.test.mjs
import assert from 'node:assert/strict';
import { emptyProfile, variantsOf } from '../js/profile.js';
import { layout, bounds } from '../js/layout.js';
import { paperLines } from '../js/paper.js';

const line = (x0, x1) => [[[x0, 0, 0.5, 0], [x1, -1, 0.5, 10]]];
const p = emptyProfile();
for (const ch of ['1', '2', '7', 'x', 'a', 'b']) variantsOf(p, ch).forEach((v, i) => v.push(...line(0.3, 1.2 + i * 0.1)));

const cell = 5;
const span = it => { // Tintenbreite eines Zeichens auf dem Blatt, in mm
  const b = bounds(it.strokes);
  return [it.x + b.minX * it.s, it.x + b.maxX * it.s];
};
const cellOf = x => Math.floor((x + 1e-6) / cell);

// Jede Ziffer liegt in genau einem Kästchen, und aufeinanderfolgende Ziffern in aufeinanderfolgenden Kästchen
const digits = layout('127', p, { chaos: 0, cell }).pages[0].items;
const idx = digits.map(it => { const [lo, hi] = span(it); assert.equal(cellOf(lo), cellOf(hi - 1e-3), 'Ziffer in einem Kästchen'); return cellOf(lo); });
assert.equal(idx[1], idx[0] + 1, '2 im nächsten Kästchen');
assert.equal(idx[2], idx[1] + 1, '7 im nächsten Kästchen');

// Ziffern sind mittig im Kästchen: Mitte der Tinte liegt in der Kästchenmitte (±0,3 mm)
for (const it of digits) {
  const [lo, hi] = span(it), mid = (lo + hi) / 2, center = (cellOf(lo) + 0.5) * cell;
  assert.ok(Math.abs(mid - center) < 0.3, `Ziffer mittig (${mid.toFixed(2)} vs ${center})`);
}

// Mathezeichen (Mal) bekommen ebenfalls ein Kästchen
const mixed = layout('1×2', p, { chaos: 0, cell }).pages[0].items; // × fehlt, ersatzweise „x“
assert.equal(mixed.length, 3, 'Mal-Zeichen ist ein eigenes Zeichen');
assert.equal(cellOf(span(mixed[1])[0]), cellOf(span(mixed[0])[0]) + 1, '× im nächsten Kästchen');
assert.equal(cellOf(span(mixed[2])[0]), cellOf(span(mixed[1])[0]) + 1, '2 danach');

// Buchstaben bleiben frei, werden also nicht auf Kästchen gezwungen
const letters = layout('ab', p, { chaos: 0, cell }).pages[0].items;
const plain = layout('ab', p, { chaos: 0 }).pages[0].items;
assert.deepEqual(letters.map(i => i.x), plain.map(i => i.x), 'Buchstaben unverändert');

// Ohne Karo (cell 0) bleibt alles wie bisher
assert.deepEqual(layout('127 ab', p, { chaos: 0, cell: 0 }), layout('127 ab', p, { chaos: 0 }), 'Ohne Karo ändert sich nichts');

// Karo-Papiere liefern die Kästchenbreite mit
assert.ok(Math.abs(paperLines('kariert').cell - 16 * 25.4 / 72) < 1e-9, 'kariert 5,64 mm');
assert.ok(Math.abs(paperLines('kariert-5').cell - 5) < 1e-9, 'kariert 5 mm');
assert.equal(paperLines('liniert-breit').cell, undefined, 'liniert hat kein Kästchen');

console.log('OK – Karo: Ziffern und Mathezeichen je ein Kästchen, Buchstaben frei');
