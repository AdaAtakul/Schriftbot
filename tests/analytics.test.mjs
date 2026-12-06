import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRow, deviceOf, clampDays, canonicalRedirect } from '../analytics/worker.mjs';

test('canonicalRedirect: http und www auf https://deineschrift.de, sonst nichts', () => {
  assert.equal(canonicalRedirect('http://deineschrift.de/anleitung?x=1'), 'https://deineschrift.de/anleitung?x=1');
  assert.equal(canonicalRedirect('https://www.deineschrift.de/'), 'https://deineschrift.de/');
  assert.equal(canonicalRedirect('http://www.deineschrift.de/en/text-to-handwriting'), 'https://deineschrift.de/en/text-to-handwriting');
  assert.equal(canonicalRedirect('https://deineschrift.de/'), null);
  assert.equal(canonicalRedirect('http://localhost:8766/'), null);
  assert.equal(canonicalRedirect('https://deineschrift.ada.workers.dev/'), null);
});

const ctx = { country: 'DE', device: 'desktop' };

test('deviceOf erkennt Gerätetypen', () => {
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0)'), 'tablet');
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), 'mobile');
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0)'), 'desktop');
  assert.equal(deviceOf(''), 'desktop');
});

test('clampDays begrenzt auf 1 bis 90 und nimmt sonst 30', () => {
  assert.equal(clampDays('0'), 1);
  assert.equal(clampDays('500'), 90);
  assert.equal(clampDays('abc'), 30);
  assert.equal(clampDays(null), 30);
});

test('Seitenaufruf mit Besucher-ID wird gespeichert, ohne ID nicht', () => {
  const row = toRow({ type: 'pv', path: '/editor', vid: 'abc', ref: 'google.com' }, ctx);
  assert.equal(row.type, 'pv');
  assert.equal(row.path, '/editor');
  assert.equal(row.vid, 'abc');
  assert.equal(row.country, 'DE');
  assert.equal(toRow({ type: 'pv', path: '/editor' }, ctx), null);
});

test('Klick ohne Besucher-ID (also ohne Zustimmung) wird verworfen', () => {
  assert.equal(toRow({ type: 'click', path: '/', x: 10, y: 20 }, ctx), null);
});

test('Klick speichert nur Position, keine Besucher-ID', () => {
  const row = toRow({ type: 'click', path: '/', vid: 'abc', x: 150, y: -3 }, ctx);
  assert.equal(row.vid, null);
  assert.equal(row.x, 100);
  assert.equal(row.y, 0);
});

test('Zustimmung akzeptiert nur yes oder no', () => {
  assert.equal(toRow({ type: 'consent', path: '/', val: 'yes' }, ctx).val, 'yes');
  assert.equal(toRow({ type: 'consent', path: '/', val: 'vielleicht' }, ctx), null);
});

test('Pfad ohne führendes / und unbekannte Typen werden verworfen', () => {
  assert.equal(toRow({ type: 'pv', path: 'editor', vid: 'a' }, ctx), null);
  assert.equal(toRow({ type: 'replay', path: '/', vid: 'a' }, ctx), null);
  assert.equal(toRow(null, ctx), null);
});
