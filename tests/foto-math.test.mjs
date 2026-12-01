import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homography, project, rng } from '../secret/foto-math.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('Homographie bildet die Eckpunkte exakt ab', () => {
  const src = [[0, 0], [210, 0], [210, 297], [0, 297]];
  const dst = [[232, 216], [1068, 232], [1064, 1420], [152, 1396]];
  const H = homography(src, dst);
  src.forEach(([x, y], i) => {
    const [X, Y] = project(H, x, y);
    close(X, dst[i][0]);
    close(Y, dst[i][1]);
  });
});

test('Homographie mit Verschiebung und Skalierung', () => {
  const src = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const dst = [[10, 20], [30, 20], [30, 60], [10, 60]];
  const [X, Y] = project(homography(src, dst), 0.5, 0.5);
  close(X, 20);
  close(Y, 40);
});

test('rng ist reproduzierbar und liegt in [0, 1)', () => {
  const a = rng(42), b = rng(42);
  for (let i = 0; i < 100; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});
