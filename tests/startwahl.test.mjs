// Selbsttest für die Startauswahl: node tests/startwahl.test.mjs
import assert from 'node:assert/strict';
import { zeigeStartwahl, variantVersteckt, getWahl } from '../js/startwahl.js';

// Von selbst nur ohne eigene Schrift und ohne frühere Wahl
assert.equal(zeigeStartwahl(0, null), true);
assert.equal(zeigeStartwahl(0, 'kaputt'), true, 'unbekannter Wert zählt nicht als Wahl');
for (const w of ['text', 'schnell', 'komplett']) assert.equal(zeigeStartwahl(0, w), false, w);
assert.equal(zeigeStartwahl(3, null), false, 'eigene Schrift vorhanden');
// Ohne localStorage (Node, privater Modus): keine Wahl → Auswahl zeigen
assert.equal(getWahl(), null);

// Schnell: Variante 2 und 3 blass, bis alle 26 Kleinbuchstaben da sind
assert.deepEqual([0, 1, 2].map(i => variantVersteckt('schnell', false, i)), [false, true, true]);
assert.deepEqual([0, 1, 2].map(i => variantVersteckt('schnell', true, i)), [false, false, false]);
assert.deepEqual([0, 1, 2].map(i => variantVersteckt('komplett', false, i)), [false, false, false]);
assert.deepEqual([0, 1, 2].map(i => variantVersteckt(null, false, i)), [false, false, false]);
console.log('startwahl ok');
