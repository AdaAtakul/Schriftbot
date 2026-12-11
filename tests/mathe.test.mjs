// Selbsttest für Mathe-Zeichen beim Einfügen und Schreiben: node tests/mathe.test.mjs
import assert from 'node:assert/strict';
import { formelnEinfach, cleanPasted, ersetzeFehlende, istMathe } from '../js/einfuegen.js';
import { layout, DEFAULTS } from '../js/layout.js';
import { emptyProfile, variantsOf } from '../js/profile.js';

// LaTeX aus ChatGPT → einfache Schreibweise, Bedeutung bleibt erhalten
const F = formelnEinfach;
assert.equal(F('$x^{n+1}$'), 'x^(n+1)', 'Hochzahl mit mehreren Zeichen behält Klammer');
assert.equal(F('$x^{2}$'), 'x^2');
assert.equal(F('$\\sqrt{2}$ und $\\sqrt2$'), '√(2) und √2');
assert.equal(F('$90^\\circ$ und $90^{\\circ}$'), '90° und 90°');
assert.equal(F('$5 \\text{ cm} \\cdot 3\\,\\text{m}$'), '5  cm × 3 m');
assert.equal(F('$a \\neq b$, $a \\ne b$'), 'a ≠ b, a ≠ b');
assert.equal(F('$\\pm 3$'), '± 3');
assert.equal(F('$x \\to \\infty$'), 'x → ∞');
assert.equal(F('$50\\%$'), '50%');
assert.equal(F('$\\left( a \\right)$'), '( a )');
assert.equal(F('$\\frac{1}{2} + \\dfrac{a+1}{b}$'), '1/2 + (a+1)/b');

// Pfeile und Malpunkt beim Einfügen nicht zu Minus machen (x → 3 ist nicht x - 3)
assert.equal(cleanPasted('x → 3'), 'x → 3');
assert.equal(cleanPasted('2·3 = 6'), '2·3 = 6');

// Fehlt ein Mathe-Zeichen in der Schrift, wird es sinngleich ersetzt statt gelöscht
const fix = ersetzeFehlende('x ≤ 3, y ≥ 1, a ≠ b, π ≈ 3,14, √9, 90°, ∞, ± 2, x², 1 < 2 > 0', ['≤', '≥', '≠', '≈', 'π', '√', '°', '∞', '±', '²', '<', '>']);
assert.equal(fix.text, 'x kleiner gleich 3, y größer gleich 1, a ungleich b, pi ungefähr 3,14, Wurzel 9, 90 Grad, unendlich, plus/minus 2, x^2, 1 kleiner als 2 größer als 0');
assert.equal(ersetzeFehlende('2·3', ['·']).text, '2x3', 'Malpunkt wird Mal, nicht Minus');

// Schreiben: Hochzahlen klein und hochgestellt, Ersatz über vorhandene Zeichen
const p = emptyProfile();
for (const c of '0123456789abnx+-()<=>:') variantsOf(p, c).forEach(v => v.push([[0.2, 0, 0.5, 0], [0.9, -1, 0.5, 10]]));
const run = t => layout(t, p, { ...DEFAULTS, chaos: 0 });
const small = it => it.s < DEFAULTS.xHeight * 0.8;

for (const t of ['x²', 'x^2', 'x^(n+1)']) {
  const r = run(t), it = r.pages[0].items;
  assert.deepEqual(r.missing, [], `${t}: nichts fehlt`);
  const [base, ...sup] = it;
  assert.ok(!small(base) && sup.length && sup.every(small), `${t}: Hochzahl klein`);
  assert.ok(sup.every(s => s.y < base.y - DEFAULTS.xHeight * 0.5), `${t}: Hochzahl hochgestellt`);
}
assert.equal(run('x^(n+1)').pages[0].items.length, 4, 'Klammern um die Hochzahl fallen weg');
assert.equal(run('a ^ b').pages[0].items.length, 3, 'einzelnes ^ bleibt ein Zeichen');

for (const [t, n] of [['a ≤ b', 4], ['a ≥ b', 4], ['a ± b', 4], ['a → b', 3], ['2·3', 3], ['6÷2', 3], ['2×3', 3], ['5−1', 3]]) {
  const r = run(t);
  assert.deepEqual(r.missing, [], `${t}: über Ersatz geschrieben`);
  assert.equal(r.pages[0].items.length, n, `${t}: ${n} Zeichen`);
}
// Tiefzahl klein und abgesenkt; ≈ aus zwei gewellten „-“; → und ⇨ als gezeichneter Pfeil aus „-“
{
  const r = run('x₉'), [base, sub] = r.pages[0].items;
  assert.deepEqual(r.missing, [], 'x₉: nichts fehlt');
  assert.ok(!small(base) && small(sub) && sub.y > base.y, 'Tiefzahl klein und tiefer');
}
for (const t of ['a ≈ b', 'a ⇨ b', '2 * 3']) assert.deepEqual(run(t).missing, [], `${t}: ohne Aufnahme geschrieben`);
assert.equal(run('≈').pages[0].items.length, 2, '≈: zwei Striche');
// Mit Unordnung sieht Mathe nicht mehr gestempelt aus: zwei ≈ und zwei Bruchstriche sind verschieden
{
  const wild = t => layout(t, p, { ...DEFAULTS, chaos: 1 }).pages[0].items;
  const [a, , , b] = wild('≈ ≈');
  assert.notDeepEqual(a.strokes, b.strokes, '≈ schwankt');
  const bars = wild('1/2 1/2').filter(it => it.strokes[0].length === 13);
  assert.equal(bars.length, 2);
  assert.notDeepEqual(bars[0].strokes, bars[1].strokes, 'Bruchstrich schwankt');
}
// Karo: Komma zwischen Ziffern auf der Kästchenlinie, zwischen zwei Zahlen genau ein leeres Kästchen
{
  variantsOf(p, ',').forEach(v => v.push([[0.2, 0, 0.5, 0], [0.1, 0.3, 0.5, 10]]));
  const cell = 5, karo = t => layout(t, p, { ...DEFAULTS, chaos: 0, cell }).pages[0].items;
  const [eins, , null_] = karo('1,05');
  assert.ok(Math.abs(null_.x - eins.x - cell) < 1e-6, 'Komma belegt kein eigenes Kästchen');
  const [, drei, zwei] = karo('63 2');
  assert.ok(Math.abs(zwei.x - drei.x - 2 * cell) < 1e-6, 'Zwischen Zahlen genau ein leeres Kästchen');
}
// Erkennung für den Karo-Vorschlag
for (const t of ['3 + 4 = 7', 'Aufgabe 1:\nx² + 2x = 0\nx = 0', 'a^(n+1)', '5 · 3 ≤ 20', 'x = -2']) assert.ok(istMathe(t), t);
for (const t of ['', 'Liebe Oma,\nam 12/05/2026 komme ich.', 'Siehe Seite 3-4', 'Hallo\nwie geht es dir?\nIch habe 2 Katzen.',
  'Sehr geehrte Frau Becker,\n\nleider konnte Mia nicht kommen.\nDanke.\nPS: 2 + 2 = 4']) assert.ok(!istMathe(t), JSON.stringify(t));
console.log('OK – Mathe');

// Wurzel: gezeichneter Haken, dessen Dach über den ganzen Inhalt reicht; Klammern fallen weg, kein rotes Kästchen
{
  const pw = emptyProfile();
  for (const c of '()0123456789') variantsOf(pw, c).forEach(v => v.push([[0.2, 0, 0.5, 0], [0.9, -1, 0.5, 10]]));
  const miss = layout('√9', pw, { ...DEFAULTS, chaos: 0 }).pages[0].items.filter(it => it.missing);
  assert.equal(miss.length, 0, 'Wurzel fehlt nicht');
  const items = layout('√(144)', pw, { ...DEFAULTS, chaos: 0 }).pages[0].items;
  assert.equal(items.length, 4, 'drei Ziffern plus Wurzelzug, keine Klammern');
  const roof = items.at(-1), lastDigit = items[2];
  const roofEnd = roof.x + Math.max(...roof.strokes[0].map(p => p[0])) * roof.s;
  assert.ok(roofEnd > lastDigit.x, 'Dach reicht über die letzte Ziffer');
}
console.log('OK – Wurzel');
