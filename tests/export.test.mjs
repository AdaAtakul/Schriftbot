// Selbsttest für den PDF-Export: node tests/export.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { emptyProfile, variantsOf } from '../js/profile.js';
import { layout, DEFAULTS } from '../js/layout.js';
import { itemPolygons, buildPdf, simplify } from '../js/export.js';

globalThis.window = { jspdf: createRequire(import.meta.url)('../vendor/jspdf.umd.min.js') };

// Drehung und Skalierung: Punkt (1, 0) eines um 90° gedrehten, doppelt großen Items landet bei (x, y + 2)
const it = { strokes: [[[0.9, 0, 0.5, 0], [1.1, 0, 0.5, 10]]], x: 10, y: 20, s: 2, rot: Math.PI / 2 };
const poly = itemPolygons(it)[0];
const cx = poly.reduce((n, p) => n + p[0], 0) / poly.length, cy = poly.reduce((n, p) => n + p[1], 0) / poly.length;
assert.ok(Math.abs(cx - 10) < 0.01 && Math.abs(cy - 22) < 0.1, `Mittelpunkt ${cx}, ${cy}`);

// Mehrseitiges PDF, reine Vektorpfade, keine eingebetteten Bilder
const p = emptyProfile();
variantsOf(p, 'a').forEach((v, i) => v.push([[0.2, -0.5, 0.5, 0], [0.8 + i * 0.1, -0.9, 0.7, 10], [0.9, 0, 0.4, 20]]));
const o = { ...DEFAULTS, ruled: true, lineSpacing: 8.8, lineTop: 20, chaos: 0.5 };
const result = layout(Array(60).fill('aaaa aaxa').join('\n'), p, o);
const blob = buildPdf(result, o, '#1f4fbf', true);
const text = Buffer.from(await blob.arrayBuffer()).toString('latin1');
assert.ok(text.startsWith('%PDF-'));
assert.equal((text.match(/\/Type \/Page\b/g) || []).length, result.pages.length, 'Seitenzahl');
assert.ok(result.pages.length >= 2);
assert.ok(!/\/Subtype \/Image/.test(text), 'keine Pixelbilder');
// Vereinfachen: gerade Linie schrumpft auf 2 Punkte, Ecke bleibt erhalten, Abweichung ≤ Toleranz
const straight = Array.from({ length: 50 }, (_, i) => [i / 10, 0.001 * Math.sin(i)]);
assert.equal(simplify(straight).length, 2);
const corner = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]];
assert.deepEqual(simplify(corner, 0.01), [[0, 0], [2, 0], [2, 2]]);
const wave = Array.from({ length: 200 }, (_, i) => [i / 20, Math.sin(i / 10)]);
const w2 = simplify(wave, 0.02);
assert.ok(w2.length < wave.length / 2, `${w2.length} von ${wave.length} Punkten`);
console.log(`OK – Export: ${result.pages.length} Seiten, ${Math.round(blob.size / 1024)} KB`);

// Strichdicke: doppelte Stiftbreite ergibt einen breiteren Umriss
const width = pts => Math.max(...pts.map(q => q[1])) - Math.min(...pts.map(q => q[1]));
const flat = { strokes: [[[0, 0, 0.5, 0], [1, 0, 0.5, 10]]], x: 0, y: 0, s: 1 };
assert.ok(width(itemPolygons(flat, 0.26)[0]) > 1.8 * width(itemPolygons(flat, 0.13)[0]), 'Strichdicke');
console.log('Strichdicke OK');

// GoodNotes bekommt eine feste Breite: sie muss so dick sein wie der Umriss der Vorschau (bei Druck 0,14 wie in den Schriften)
{
  const { PENS, penWidth, drawnWidthFactor } = await import('../js/ink.js');
  for (const pen of Object.keys(PENS)) {
    const line = { strokes: [Array.from({ length: 60 }, (_, i) => [i * 0.1, 0, 0.14, i * 8])], x: 0, y: 0, s: 1, pen };
    const mid = itemPolygons(line, 0.13).flat().filter(q => q[0] > 1 && q[0] < 5), ys = mid.map(q => q[1]);
    const drawn = Math.max(...ys) - Math.min(...ys), exported = 0.13 * penWidth(pen) * drawnWidthFactor(line.strokes[0], pen);
    assert.ok(Math.abs(drawn - exported) < 0.003, `${pen}: Vorschau ${drawn.toFixed(4)} gegen Export ${exported.toFixed(4)}`);
  }
  console.log('Export-Breite = Vorschau OK');
}

// Schreibfehler: Druck des Wortes (ink) macht den Strich dicker oder dünner, PDF entsteht auch mit Streichstrichen
assert.ok(width(itemPolygons({ ...flat, ink: 1.5 }, 0.13)[0]) > 1.3 * width(itemPolygons(flat, 0.13)[0]), 'Druck je Wort');
const words = emptyProfile();
[...'abcdehilnrst '].forEach(ch => variantsOf(words, ch).forEach((v, i) => v.push([[0.2, -0.5, 0.5, 0], [0.8 + i * 0.1, -0.9, 0.7, 10]])));
const slips = layout(Array(80).fill('dieser lesen schreiben').join(' '), words, { ...o, mistakes: 1 });
assert.ok(slips.pages.flatMap(pg => pg.items).some(it => it.strike));
const slipPdf = Buffer.from(await buildPdf(slips, { ...o, penSize: 0.13 }, '#1f4fbf', true).arrayBuffer()).toString('latin1');
assert.ok(slipPdf.startsWith('%PDF-'));
console.log('Schreibfehler OK');

// Eigene Striche auf dem Blatt: Breite und Stift kommen aus dem Item, nicht aus den Einstellungen
const own = size => ({ x: 0, y: 0, s: 1, strokes: [[[0, 0, 0.5], [10, 0, 0.5]]], size, pen: 'kugel' });
const tall = it => { const ys = itemPolygons(it, 0.05, 'filz')[0].map(p => p[1]); return Math.max(...ys) - Math.min(...ys); };
assert.ok(tall(own(1)) > 3 * tall(own(0.2)), `Breite je Strich: ${tall(own(1))} vs ${tall(own(0.2))}`);
const ownPdf = Buffer.from(await buildPdf({ pages: [{ size: [210, 297], items: [{ ...own(0.4), color: '#ff0000' }] }] }, o, '#1f4fbf', false).arrayBuffer()).toString('latin1');
assert.ok(ownPdf.startsWith('%PDF-'));
console.log('Eigene Striche OK');
