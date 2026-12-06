// Selbsttest für gestapelte Brüche: node tests/bruch.test.mjs
import assert from 'node:assert/strict';
import { layout, DEFAULTS } from '../js/layout.js';
import { emptyProfile, variantsOf } from '../js/profile.js';

const p = emptyProfile();
for (const c of '0123456789ab+()/x') variantsOf(p, c).forEach(v => v.push([[0.2, 0, 0.5, 0], [0.9, -1, 0.5, 10]]));
const small = it => it.s && it.s < DEFAULTS.xHeight * 0.8 && !it.missing;
const items = t => layout(t, p, { ...DEFAULTS, chaos: 0 }).pages[0].items;

// 3/4: zwei kleine Ziffern, ein Strich dazwischen, Zähler über dem Nenner
const f = items('3/4');
assert.equal(f.filter(small).length, 2);
const [top, bot] = f.filter(small);
assert.ok(top.y < bot.y, 'Zähler über dem Nenner');
assert.equal(f.length, 3, 'Zähler, Nenner, Strich – kein Schrägstrich');

// (a+b)/2: Klammern fallen weg
assert.equal(items('(a+b)/2').filter(small).length, 4);

// Datum und lange Zahlen bleiben normal geschrieben
assert.equal(items('12/05/2026').filter(small).length, 0, 'Datum');
assert.equal(items('1000/3').filter(small).length, 0, 'lange Zahl');

console.log('OK – Brüche');
