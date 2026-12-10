// Selbsttest Gruppe 1: Papier-Details und Zeitschätzung. node --test tests/gruppe1.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { detailsFor, drawPaperDetails } from '../js/papierdetails.js';
import { handZeitText } from '../js/schaetzung.js';
import { PAPER_KINDS, PAPER_COLORS } from '../js/paper.js';

test('Papier-Details je Sorte', () => {
  assert.deepEqual(detailsFor('liniert-breit', 'weiss'), ['kopf']);
  assert.deepEqual(detailsFor('liniert-schmal', 'weiss'), ['kopf']);
  assert.deepEqual(detailsFor('schulheft', 'weiss'), ['loch']);
  for (const k of ['kariert', 'kariert-4', 'kariert-5', 'kariert-6']) assert.deepEqual(detailsFor(k, 'weiss'), ['spirale']);
  assert.deepEqual(detailsFor('gepunktet', 'weiss'), ['kante']);
  assert.deepEqual(detailsFor('blanko', 'weiss'), []);
  assert.deepEqual(detailsFor('blanko', 'gelb'), ['recycling']);
  assert.deepEqual(detailsFor('kariert', 'gelb'), ['spirale', 'recycling']);
  assert.deepEqual(detailsFor('kariert', 'dunkel'), []);
  assert.deepEqual(detailsFor(undefined, undefined), []);
});

test('alle Details lassen sich zeichnen, und gleich oft gleich', () => {
  const run = () => {
    const calls = [];
    const ctx = new Proxy({}, { get: (_, n) => (...a) => calls.push([n, ...a.map(v => typeof v === 'number' ? +v.toFixed(3) : v)]), set: () => true });
    for (const paper of Object.keys(PAPER_KINDS)) for (const c of Object.keys(PAPER_COLORS)) drawPaperDetails(ctx, detailsFor(paper, c), 210, 297);
    return JSON.stringify(calls);
  };
  const a = run();
  assert.ok(a.length > 100);
  assert.equal(a, run());
});

const page = ms => ({ items: [{ strokes: [[[0, 0, 1, 0], [1, 1, 1, ms]]], x: 0, y: 0, s: 1 }] });
test('Zeitschätzung ist immer eine Spanne', () => {
  assert.equal(handZeitText([{ items: [] }]), '');
  assert.equal(handZeitText([page(100)]), 'Von Hand unter 1 Minute');
  // 600 Zeichen à 1 s ≈ 10 Min.
  const many = { items: Array.from({ length: 600 }, () => page(740).items[0]) };
  assert.match(handZeitText([many]), /^Von Hand etwa (\d+)–(\d+) Min\.$/);
  const [, lo, hi] = handZeitText([many]).match(/(\d+)–(\d+)/);
  assert.ok(+lo < 10 && +hi > 10 && +hi > +lo);
  assert.equal(handZeitText([{ items: [{ missing: 'x' }] }]), ''); // fehlende Zeichen zählen nicht
});
