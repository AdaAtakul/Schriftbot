// Selbsttest für Karos: Ziffern frei wie von Hand, Leerzeilen nur eine Kästchenreihe. node tests/karo.test.mjs
import assert from 'node:assert/strict';
import { emptyProfile, variantsOf } from '../js/profile.js';
import { layout } from '../js/layout.js';
import { paperLines } from '../js/paper.js';

const line = (x0, x1) => [[[x0, 0, 0.5, 0], [x1, -1, 0.5, 10]]];
const p = emptyProfile();
for (const ch of ['1', '2', '7', 'x', 'a', 'b']) variantsOf(p, ch).forEach((v, i) => v.push(...line(0.3, 1.2 + i * 0.1)));

// Ziffern und Rechenzeichen stehen auf Karo genauso wie ohne Karo: kompakt, nicht je ein Kästchen
assert.deepEqual(layout('127 1×2 ab', p, { chaos: 0, cell: 5 }), layout('127 1×2 ab', p, { chaos: 0 }), 'Karo ändert Zahlen nicht');

// Leerzeile: auf Karo eine Kästchenreihe (halber Zeilenschritt), auf liniertem Papier eine ganze Zeile
const karo = paperLines('kariert-5'), opts = { chaos: 0, ...karo, lineHeight: karo.lineSpacing * 2 };
const gap = o => { const [a, b] = layout('1\n\n2', p, o).pages[0].items; return b.y - a.y; };
const step = karo.lineSpacing * 2;
assert.ok(Math.abs(gap(opts) - 1.5 * step) < 1e-6, 'Karo: Leerzeile eine Kästchenreihe');
assert.ok(Math.abs(gap({ ...opts, cell: 0 }) - 2 * step) < 1e-6, 'ohne Karo: Leerzeile eine ganze Zeile');

// Karo-Papiere liefern die Kästchenbreite mit
assert.ok(Math.abs(paperLines('kariert').cell - 16 * 25.4 / 72) < 1e-9, 'kariert 5,64 mm');
assert.ok(Math.abs(paperLines('kariert-5').cell - 5) < 1e-9, 'kariert 5 mm');
assert.equal(paperLines('liniert-breit').cell, undefined, 'liniert hat kein Kästchen');

console.log('OK – Karo: Ziffern frei, Leerzeile eine Kästchenreihe');
