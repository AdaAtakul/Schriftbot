// Selbsttest für /api/ki im Worker (analytics/ki.mjs) mit nachgebauter D1-Datenbank und Gemini-Schnittstelle
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toInput, handleKi, cleanupKi, dayOf, whoOf, DAY_BUDGET, MODEL } from '../analytics/ki.mjs';

// D1 nur so weit nachgebaut, wie ki.mjs es braucht
function fakeDb() {
  const rows = new Map(); // `${day}|${who}` → used
  return {
    rows,
    prepare: sql => ({
      bind: (...a) => ({
        first: async () => (rows.has(`${a[0]}|${a[1]}`) ? { used: rows.get(`${a[0]}|${a[1]}`) } : null),
        run: async () => {
          if (sql.startsWith('INSERT')) rows.set(`${a[0]}|${a[1]}`, (rows.get(`${a[0]}|${a[1]}`) || 0) + a[2]);
          if (sql.startsWith('DELETE')) for (const k of [...rows.keys()]) if (k.split('|')[0] < a[0]) rows.delete(k);
        },
      }),
    }),
  };
}
const req = (body, ip = '203.0.113.7') => new Request('https://deineschrift.de/api/ki', {
  method: 'POST', headers: { 'cf-connecting-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const ok = { system: 'Füllen', parts: [{ text: 'Seite 1:' }, { image: 'QUJD' }], schema: { type: 'object' }, temperature: 0.3 };
const NOW = Date.UTC(2026, 11, 6, 12);
const KEY = 'test-schluessel';
// Gemini nachgebaut: answer(url, init) → { status, body }
let calls = [];
const gemini = answer => { calls = []; globalThis.fetch = async (url, init) => { calls.push({ url, init }); const { status, body } = answer(url, init); return new Response(JSON.stringify(body), { status }); }; };
const okBody = text => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: 'nachgedacht', thought: true }, { text }] } }] } });

test('toInput baut Nachrichten mit Bild und Schema, lehnt Fremdes ab', () => {
  const input = toInput(ok);
  assert.equal(input.systemInstruction.parts[0].text, 'Füllen');
  assert.deepEqual(input.contents[0].parts[1], { inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } });
  assert.equal(input.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(input.generationConfig.responseJsonSchema, { type: 'object' });
  assert.equal(input.generationConfig.temperature, 0.3);
  assert.equal(toInput({ ...ok, temperature: 9 }).generationConfig.temperature, 1);
  assert.throws(() => toInput({ system: 'x', parts: [{ image: 'kein base64!' }] }), e => e.status === 400);
  assert.throws(() => toInput({ system: 'x', parts: [{ url: 'https://example.com' }] }), e => e.status === 400);
  assert.throws(() => toInput({ parts: [{ text: 'x' }] }), e => e.status === 400);
  assert.throws(() => toInput({ system: 'x', parts: Array(21).fill({ image: 'QUJD' }) }), e => e.status === 413);
});

test('Prüfsumme wechselt mit dem Tag und enthält die IP nicht', async () => {
  const a = await whoOf('203.0.113.7', '2026-12-06'), b = await whoOf('203.0.113.7', '2026-12-07');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.ok(!a.includes('203'));
});

test('Antwort, Verbrauch zählen und Tageslimit', async () => {
  const DB = fakeDb();
  gemini(() => okBody('{"antworten":[]}'));
  const res = await handleKi(req(ok), { DB, GEMINI_KEY: KEY }, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: '{"antworten":[]}' }, 'Gedanken des Modells gehen nicht mit');
  assert.ok(calls[0].url.endsWith(MODEL + ':generateContent'));
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.ok(!calls[0].url.includes(KEY), 'Schlüssel steht nicht in der Adresse');
  assert.deepEqual([...DB.rows.values()], [1]);
  assert.ok([...DB.rows.keys()][0].startsWith(dayOf(NOW) + '|'));
  assert.ok(![...DB.rows.keys()][0].includes('203.0.113.7'), 'IP wird nicht gespeichert');

  // Budget aufgebraucht: 429, Gemini wird nicht mehr gefragt; andere IP ist nicht betroffen
  DB.rows.set([...DB.rows.keys()][0], DAY_BUDGET);
  gemini(() => okBody('x'));
  const env = { DB, GEMINI_KEY: KEY };
  assert.equal((await handleKi(req(ok), env, NOW)).status, 429);
  assert.equal(calls.length, 0);
  assert.equal((await handleKi(req(ok, '198.51.100.1'), env, NOW)).status, 200);
  // Am nächsten Tag geht es wieder
  assert.equal((await handleKi(req(ok), env, NOW + 864e5)).status, 200);
});

test('Ungültige Anfragen und Fehler von Gemini', async () => {
  const DB = fakeDb();
  const env = { DB, GEMINI_KEY: KEY };
  gemini(() => assert.fail('darf nicht aufgerufen werden'));
  assert.equal((await handleKi(req('kein json'), env, NOW)).status, 400);
  assert.equal((await handleKi(req({ system: 'x', parts: [] }), env, NOW)).status, 400);
  assert.equal((await handleKi(req(ok), { DB }, NOW)).status, 503, 'ohne Schlüssel');
  gemini(() => ({ status: 429, body: { error: { message: 'Resource exhausted' } } }));
  const quota = await handleKi(req(ok), env, NOW);
  assert.equal(quota.status, 503);
  assert.deepEqual(await quota.json(), { error: 'quota' });
  gemini(() => ({ status: 500, body: {} }));
  const broken = await handleKi(req(ok), env, NOW);
  assert.equal(broken.status, 502);
  assert.equal(DB.rows.size, 0, 'Fehler zählen nicht zum Verbrauch');
});

test('Mehrere Schlüssel: bei Auslastung der nächste, bei ungültiger Anfrage nicht', async () => {
  const DB = fakeDb();
  const env = { DB, GEMINI_KEY: 'a, b,c' };
  gemini((url, init) => (init.headers['x-goog-api-key'] === 'c' ? okBody('fertig') : { status: 429, body: {} }));
  const res = await handleKi(req(ok), env, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: 'fertig' });
  assert.ok(calls.length >= 1 && calls.length <= 3);
  gemini(() => ({ status: 429, body: {} }));
  assert.equal((await handleKi(req(ok), env, NOW)).status, 503);
  assert.equal(calls.length, 3, 'alle drei versucht');
  gemini(() => ({ status: 400, body: {} }));
  assert.equal((await handleKi(req(ok), env, NOW)).status, 502);
  assert.equal(calls.length, 1, 'kein Wechsel bei 400');
});

test('cleanupKi löscht alle Tage vor heute', async () => {
  const DB = fakeDb();
  DB.rows.set('2026-12-05|a', 5);
  DB.rows.set('2026-12-06|b', 7);
  await cleanupKi({ DB }, NOW);
  assert.deepEqual([...DB.rows.keys()], ['2026-12-06|b']);
});
