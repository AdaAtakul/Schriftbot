import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kiZeichen } from '../js/kizeichen.js';

test('Striche, Pfeile und Leerzeichen wie von Hand', () => {
  assert.equal(kiZeichen('A — B – C'), 'A - B - C');
  assert.equal(kiZeichen('a ➜ b ⟹ c ⬅ d ➡️ e'), 'a → b ⇒ c ← d → e');
  assert.equal(kiZeichen('x → y ⇒ z ← w'), 'x → y ⇒ z ← w', 'Grundpfeile zeichnet layout.js');
  assert.equal(kiZeichen('10 km​'), '10 km');
});

test('Markdown verschwindet, Listen werden zu „- “', () => {
  assert.equal(kiZeichen('## Titel\n**fett** und *kursiv*, `code`'), 'Titel\nfett und kursiv, code');
  assert.equal(kiZeichen('* eins\n+ zwei\n  ● drei'), '- eins\n- zwei\n  - drei');
  assert.equal(kiZeichen('[Quelle](https://x.de)\n---\n> Zitat'), 'Quelle\n\nZitat');
});

test('Emojis und Häkchen weg, Text bleibt', () => {
  assert.equal(kiZeichen('✅ Fertig\n❌ Offen\nSuper 🎉 toll ✓'), 'Fertig\nOffen\nSuper toll ');
  assert.equal(kiZeichen('👍🏽 ok ★'), 'ok ');
  assert.equal(kiZeichen('Familie 👨‍👩‍👧 da'), 'Familie da');
});

test('bleibt: deutsche Anführung, Mathe, Punkte, ©', () => {
  const t = '„Hallo“ ‚du‘ 3 · 4 × 2 • Punkt … a*b = c © 2026';
  assert.equal(kiZeichen(t), t);
  assert.equal(kiZeichen('«so»'), '„so“');
});
