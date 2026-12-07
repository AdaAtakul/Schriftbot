// Selbsttest für eigene Striche auf dem Blatt: node tests/striche.test.mjs
import assert from 'node:assert/strict';
import { makeStroke, cleanStrokes, hitStroke, eraseWhole, erasePrecise, eraseText, itemBox, history, toItems } from '../js/striche.js';

const look = { pen: 'kugel', color: '#1f4fbf', w: 0.4 };
const line = (page, y = 10) => makeStroke(page, Array.from({ length: 21 }, (_, i) => [i, y, 0.5, i * 10]), look);

// ---------- Anlegen, Speichern, Laden ----------
const st = makeStroke(0, [[1.23456, 2.34567, 0.512, 0], [3, 4, 0.7, 8]], look);
assert.equal(st.page, 0);
assert.deepEqual(st.pts, [[1.23, 2.35, 0.51], [3, 4, 0.7]], 'auf 0,01 mm gerundet, Zeitstempel fällt weg');
assert.ok(typeof st.id === 'string' && st.id.length >= 6);
assert.equal(st.pen, 'kugel'); assert.equal(st.color, '#1f4fbf'); assert.equal(st.w, 0.4);

// Rundreise über JSON (so landet es auch in IndexedDB) bleibt gleich
const saved = [st, line(1)];
assert.deepEqual(cleanStrokes(JSON.parse(JSON.stringify(saved))), saved);
// Kaputte Daten aus dem Speicher werden verworfen, statt abzustürzen
assert.deepEqual(cleanStrokes(null), []);
assert.deepEqual(cleanStrokes('quatsch'), []);
const bad = [
  null, 5, {},
  { ...st, id: 3 },
  { ...st, page: -1 },
  { ...st, page: 1.5 },
  { ...st, color: 'red' },
  { ...st, w: 0 },
  { ...st, w: NaN },
  { ...st, pts: [] },
  { ...st, pts: [[1, NaN, 0.5]] },
  { ...st, pts: 'x' },
  { ...st, pen: 7 },
];
assert.deepEqual(cleanStrokes([...bad, st]), [st], 'nur der heile Strich bleibt');

// ---------- Treffertest ----------
const h = line(0); // waagrecht von (0|10) bis (20|10), Breite 0,4 mm
assert.ok(hitStroke(h, 5, 10, 0.5), 'direkt drauf');
assert.ok(hitStroke(h, 5.5, 10.6, 0.5), 'Radius plus halbe Strichbreite zählt');
assert.ok(!hitStroke(h, 5, 11, 0.5), 'knapp daneben');
assert.ok(!hitStroke(h, 25, 10, 2), 'hinter dem Ende');
const sparse = makeStroke(0, [[0, 0, 0.5, 0], [10, 0, 0.5, 5]], look);
assert.ok(hitStroke(sparse, 5, 0.3, 0.2), 'zwischen zwei weit entfernten Punkten');
const dot = makeStroke(0, [[3, 3, 0.5, 0]], look);
assert.ok(hitStroke(dot, 3.4, 3, 0.3));
assert.ok(!hitStroke(dot, 4, 3, 0.3));

// ---------- Radieren: ganze Striche ----------
const a = line(0, 10), b = line(0, 30), c = line(1, 10);
const list = [a, b, c];
assert.equal(eraseWhole(list, 0, 50, 50, 1), list, 'nichts getroffen → dieselbe Liste');
assert.deepEqual(eraseWhole(list, 0, 5, 10, 1), [b, c], 'nur Strich a auf Seite 0');
assert.equal(eraseWhole(list, 1, 5, 30, 1), list, 'Seite 1 hat bei y = 30 nichts');
assert.equal(list.length, 3, 'Eingabe bleibt unverändert');

// ---------- Radieren: genau ----------
assert.equal(erasePrecise(list, 0, 50, 50, 1), list, 'nichts getroffen → dieselbe Liste');
const mid = erasePrecise(list, 0, 10, 10, 1);
const pieces = mid.filter(s => s.page === 0 && s !== b);
assert.equal(pieces.length, 2, 'in der Mitte geteilt');
assert.ok(pieces.every(p => p.pts.length >= 2 && p.id !== a.id && p.pen === a.pen && p.color === a.color && p.w === a.w));
assert.ok(pieces.every(p => p.pts.every(([x]) => Math.abs(x - 10) > 1)), 'nichts im Radierkreis übrig');
assert.notEqual(pieces[0].id, pieces[1].id);
assert.ok(mid.includes(b) && mid.includes(c), 'andere Striche bleiben dieselben Objekte');
const end = erasePrecise([a], 0, 20, 10, 1);
assert.equal(end.length, 1, 'am Ende radiert → ein Stück');
assert.ok(end[0].pts.every(([x]) => x < 19));
assert.deepEqual(erasePrecise([dot], 0, 3, 3, 0.5), [], 'Punkt verschwindet ganz');
assert.ok(erasePrecise([a], 0, 1, 10, 1.4).every(s => s.pts.length >= 2), 'Reste unter 2 Punkten fallen weg');
// Lange gerade Strecke mit nur 2 Punkten wird trotzdem in der Mitte durchtrennt
const cut = erasePrecise([sparse], 0, 5, 0, 1);
assert.equal(cut.length, 2);
assert.ok(cut[0].pts.at(-1)[0] <= 4.01 && cut[1].pts[0][0] >= 5.99, JSON.stringify(cut.map(s => s.pts)));

// ---------- Rückgängig / Wiederholen ----------
const hist = history([]);
assert.ok(!hist.canUndo() && !hist.canRedo());
assert.equal(hist.undo(), null, 'leerer Stapel');
const s1 = [a], s2 = [a, b], s3 = [b];
hist.push(s1); hist.push(s2);
assert.equal(hist.undo(), s1);
assert.deepEqual(hist.undo(), [], 'bis ganz zum Anfang');
assert.equal(hist.undo(), null);
assert.equal(hist.redo(), s1);
assert.equal(hist.redo(), s2);
assert.equal(hist.redo(), null, 'nichts mehr zu wiederholen');
hist.undo();
hist.push(s3);
assert.ok(!hist.canRedo(), 'neuer Schritt löscht Wiederholen');
assert.equal(hist.current(), s3);
assert.equal(hist.undo(), s1);
const big = history([]);
for (let i = 0; i < 150; i++) big.push([i]);
let n = 0;
while (big.undo()) n++;
assert.equal(n, 100, 'höchstens 100 Schritte zurück');
big.reset([]);
assert.ok(!big.canUndo() && !big.canRedo());

// ---------- Export-Items ----------
const items = toItems([a, c], 0);
assert.equal(items.length, 1);
assert.deepEqual(items[0], { x: 0, y: 0, s: 1, strokes: [a.pts], color: a.color, pen: a.pen, size: a.w });

// ---------- Radierstellen in der DeineSchrift-Schrift ----------
const mark = { id: 'm1', page: 0, erase: true, r: 1, pts: [[12, 10]] };
// Laden: Radierstellen überleben, kaputte fallen weg
assert.deepEqual(cleanStrokes(JSON.parse(JSON.stringify([mark, a]))), [mark, a]);
assert.deepEqual(cleanStrokes([{ ...mark, r: 0 }, { ...mark, pts: [[1, NaN]] }, { ...mark, pts: [] }]), []);
// Eigene Striche: Radierstelle wird nicht gezeichnet, nicht exportiert und selbst nicht radiert
assert.equal(toItems([mark], 0).length, 0);
assert.equal(hitStroke(mark, 12, 10, 5), false);
assert.equal(erasePrecise([mark], 0, 12, 10, 5)[0], mark);
// Buchstabe bei x = 10 mm, Maßstab 2 mm je Einheit: waagerechter Strich von 0 bis 4 Einheiten (= 10 bis 18 mm)
const glyph = { x: 10, y: 10, s: 2, strokes: [Array.from({ length: 9 }, (_, k) => [k / 2, 0, 0.5, k])] };
const kept = [glyph];
assert.equal(eraseText(kept, [], 0.1), kept, 'ohne Radierstellen dieselbe Liste');
assert.equal(eraseText(kept, [{ ...mark, pts: [[40, 40]] }], 0.1), kept, 'daneben: nichts geändert');
const cutText = eraseText(kept, [mark], 0.1);
assert.notEqual(cutText, kept);
assert.equal(cutText[0].strokes.length, 2, 'in der Mitte (12 mm = 1 Einheit) geteilt');
assert.equal(cutText[0].x, 10); assert.equal(cutText[0].s, 2); // Lage und Größe bleiben
const xs = cutText[0].strokes.flat().map(q => q[0]);
assert.ok(xs.every(x => Math.abs(x - 1) > 0.5), 'um 12 mm (1 mm Radius = 0,5 Einheiten) ist nichts mehr');
// Gedrehter Buchstabe (90°): der Strich läuft jetzt senkrecht nach unten ab (10 | 10)
const turned = [{ ...glyph, rot: Math.PI / 2 }];
assert.equal(eraseText(turned, [mark], 0.1), turned, 'waagerechte Stelle trifft den gedrehten Strich nicht');
assert.notEqual(eraseText(turned, [{ ...mark, pts: [[10, 12]] }], 0.1), turned, 'senkrecht darunter schon');
// Fehlende Zeichen bleiben unberührt
const miss = [{ x: 10, y: 10, s: 2, w: 3, missing: 'ß' }];
assert.equal(eraseText(miss, [mark], 0.1), miss);

// Rahmen auf der Seite (für das Neuzeichnen nur eines Ausschnitts): Strich 10–18 mm, gedreht senkrecht 10–18 mm
assert.deepEqual(itemBox(glyph), [10, 10, 18, 10]);
assert.deepEqual(itemBox(glyph, 1), [9, 9, 19, 11]);
const tb = itemBox(turned[0]).map(v => Math.round(v * 1000) / 1000);
assert.deepEqual(tb, [10, 10, 10, 18]);

console.log('striche: alles ok');
