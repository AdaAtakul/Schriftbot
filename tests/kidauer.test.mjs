// Selbsttest der Dauer-Schätzung: node tests/kidauer.test.mjs
import assert from 'node:assert/strict';
import { estimate, remember, progressAt, etaText } from '../js/kidauer.js';

// Erste Schätzung ohne Läufe: 8 + 0,6·23 + 3·1 + 2·0 = 24,8 s, grobe Spanne
const first = estimate(23, 1, 0, []);
assert.ok(Math.abs(first.est - 24.8) < 1e-9);
assert.deepEqual([first.lo, first.hi, first.learned], [15, 45, 0]);
// Mehr Lücken, Seiten oder Dateien dauern länger
assert.ok(estimate(30, 1, 0, []).est > first.est && estimate(23, 2, 0, []).est > first.est && estimate(23, 1, 2, []).est > first.est);

// Nach drei gemessenen Läufen (jeweils 1,2-fach so lang) zählt der Median, die Spanne wird enger
const learned = estimate(23, 1, 0, [{ k: 1.2 }, { k: 1.2 }, { k: 1.2 }]);
assert.ok(Math.abs(learned.est - 29.76) < 1e-9);
assert.deepEqual([learned.lo, learned.hi, learned.learned], [25, 39, 3]);

// Läufe merken: nur die letzten 5, zu kurze (Fehler, Abbruch) nicht
let saved = null;
let runs = [];
for (let i = 1; i <= 7; i++) runs = remember(10, 10 * i, runs, r => { saved = r; });
assert.equal(runs.length, 5);
assert.deepEqual(runs.map(r => r.k), [3, 4, 5, 6, 7]);
assert.equal(saved, runs);
assert.equal(remember(10, 1, runs, () => assert.fail('zu kurz darf nicht gespeichert werden')), runs);
assert.equal(remember(0, 20, runs, () => assert.fail('ohne Grundwert nicht speichern')), runs);

// Fortschritt: steigt immer, bleibt unter 92 %, ist bei der geschätzten Dauer schon deutlich über der Hälfte
let last = -1;
for (let t = 0; t <= 300; t += 2) { const p = progressAt(t, 25); assert.ok(p >= last && p < 0.92); last = p; }
assert.equal(progressAt(0, 25), 0);
assert.ok(progressAt(25, 25) > 0.7 && progressAt(25, 25) < 0.85);

// Restzeit: auf 5 s gerundet, am Ende „gleich fertig“, danach ehrlich „dauert etwas länger“
assert.equal(etaText(0, 25), 'noch etwa 25 s');
assert.equal(etaText(7, 25), 'noch etwa 20 s');
assert.equal(etaText(20, 25), 'gleich fertig');
assert.equal(etaText(40, 25), 'dauert etwas länger …');
console.log('OK – Dauer-Schätzung');
