// Selbsttest für die KI-Anbindung im Browser (js/ki.js), ohne echtes Netz: node tests/ki.test.mjs
import assert from 'node:assert/strict';

const mem = new Map([['gemini-key', 'AIzaALT'], ['gemini-modell', 'x']]);
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
const calls = [];
let reply = () => ({ status: 200, body: { text: 'ok' } });
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  const { status, body } = reply();
  return { ok: status < 300, status, json: async () => body };
};
const K = await import('../js/ki.js');

// Alter Gemini-Schlüssel wird vom Gerät entfernt
assert.ok(!mem.has('gemini-key') && !mem.has('gemini-modell'));
assert.equal(K.cleanAnswer('```text\n**wichtig** ist das\n```\n'), 'wichtig ist das');

// Anfrage geht an /api/ki, ohne Schlüssel; Bilder als Base64, Schema wird mitgeschickt und die Antwort als JSON gelesen
reply = () => ({ status: 200, body: { text: '```json\n{"antworten":[{"nr":1,"text":"623"}]}\n```' } });
const schema = { type: 'object' };
const out = await K.generate({ system: 'Füllen', parts: [K.textPart('Seite 1:'), K.imagePart('QUJD')], schema });
assert.deepEqual(out, { antworten: [{ nr: 1, text: '623' }] });
const body = JSON.parse(calls.at(-1).init.body);
assert.equal(calls.at(-1).url, '/api/ki');
assert.deepEqual(body.parts, [{ text: 'Seite 1:' }, { image: 'QUJD' }]);
assert.deepEqual(body.schema, schema);
assert.ok(!JSON.stringify(calls.at(-1).init.headers).includes('key'));

// Zu große Anfragen werden vor dem Senden abgelehnt
calls.length = 0;
await assert.rejects(K.generate({ system: 's', parts: [K.imagePart('A'.repeat(11e6))] }), /zu groß/);
assert.equal(calls.length, 0);

// Tageslimit (429) und leeres Kontingent (503 quota): sofort eine klare Meldung, kein neuer Versuch
reply = () => ({ status: 429, body: { error: 'limit' } });
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')] }), /Kontingent für heute ist aufgebraucht/);
assert.equal(calls.length, 1);
calls.length = 0;
reply = () => ({ status: 503, body: { error: 'quota' } });
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')] }), /für heute ausgelastet/);
assert.equal(calls.length, 1);

// Überlastet (502): zweimal warten und neu versuchen, Erfolg beim dritten Mal; sonst Meldung mit Fehlercode
K.RETRY_MS[0] = K.RETRY_MS[1] = 1;
calls.length = 0;
let n = 0;
const retries = [];
reply = () => (n++ < 2 ? { status: 502, body: { error: 'ai' } } : { status: 200, body: { text: 'geschafft' } });
assert.equal(await K.generate({ system: 's', parts: [K.textPart('x')], onRetry: r => retries.push(r.attempt) }), 'geschafft');
assert.equal(calls.length, 3);
assert.deepEqual(retries, [1, 2]);
reply = () => ({ status: 502, body: { error: 'ai' } });
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')] }), /überlastet \(Fehler 502\)/);

// Kaputtes JSON und leere Antwort
reply = () => ({ status: 200, body: { text: '{"antworten": [' } });
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')], schema }), /unvollständig/);
reply = () => ({ status: 200, body: { text: '' } });
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')] }), /keinen Text/);

// Offline
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
await assert.rejects(K.generate({ system: 's', parts: [K.textPart('x')] }), /Keine Verbindung/);
console.log('OK – KI');

// Geratene Antworten der KI werden geleert (Lücke bleibt frei), echte bleiben
{
  const { dropGuesses } = await import('../js/kiblatt.js');
  const a = { antworten: [{ nr: 1, text: 'Frau Müller', quelle: 'unbekannt' }, { nr: 2, text: 'zwei', quelle: 'blatt' }, { nr: 3, text: 'Herr Peters', quelle: 'material' }] };
  assert.deepEqual(dropGuesses(a, false).antworten.map(x => x.text), ['', 'zwei', '']);
  assert.deepEqual(dropGuesses(a, true).antworten.map(x => x.text), ['', 'zwei', 'Herr Peters']);
  assert.deepEqual(dropGuesses([{ text: 'x', quelle: 'unbekannt' }, { text: 'y' }], true).map(x => x.text), ['', 'y']);
  console.log('OK – geratene Antworten verworfen');
}
