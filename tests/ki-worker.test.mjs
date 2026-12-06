// Selbsttest für /api/ki im Worker (analytics/ki.mjs) mit nachgebauter D1-Datenbank und Workers AI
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

test('toInput baut Nachrichten mit Bild und Schema, lehnt Fremdes ab', () => {
  const input = toInput(ok);
  assert.equal(input.messages[0].content, 'Füllen');
  assert.deepEqual(input.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } });
  assert.equal(input.response_format.type, 'json_schema');
  assert.equal(input.temperature, 0.3);
  assert.equal(toInput({ ...ok, temperature: 9 }).temperature, 1);
  assert.throws(() => toInput({ system: 'x', parts: [{ image: 'kein base64!' }] }), e => e.status === 400);
  assert.throws(() => toInput({ system: 'x', parts: [{ url: 'https://example.com' }] }), e => e.status === 400);
  assert.throws(() => toInput({ parts: [{ text: 'x' }] }), e => e.status === 400);
  assert.throws(() => toInput({ system: 'x', parts: Array(11).fill({ image: 'QUJD' }) }), e => e.status === 413);
});

test('Prüfsumme wechselt mit dem Tag und enthält die IP nicht', async () => {
  const a = await whoOf('203.0.113.7', '2026-12-06'), b = await whoOf('203.0.113.7', '2026-12-07');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  assert.ok(!a.includes('203'));
});

test('Antwort, Verbrauch zählen und Tageslimit', async () => {
  const DB = fakeDb();
  let input;
  const AI = { run: async (model, i) => { input = i; assert.equal(model, MODEL); return { response: '{"antworten":[]}', usage: { neurons: 98.4 } }; } };
  const res = await handleKi(req(ok), { DB, AI }, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: '{"antworten":[]}' });
  assert.equal(input.messages.length, 2);
  assert.deepEqual([...DB.rows.values()], [99]);
  assert.ok([...DB.rows.keys()][0].startsWith(dayOf(NOW) + '|'));
  assert.ok(![...DB.rows.keys()][0].includes('203.0.113.7'), 'IP wird nicht gespeichert');

  // Budget aufgebraucht: 429, Workers AI wird nicht mehr gefragt; andere IP ist nicht betroffen
  DB.rows.set([...DB.rows.keys()][0], DAY_BUDGET);
  let asked = 0;
  const AI2 = { run: async () => { asked++; return { response: 'x', usage: { neurons: 1 } }; } };
  assert.equal((await handleKi(req(ok), { DB, AI: AI2 }, NOW)).status, 429);
  assert.equal(asked, 0);
  assert.equal((await handleKi(req(ok, '198.51.100.1'), { DB, AI: AI2 }, NOW)).status, 200);
  // Am nächsten Tag geht es wieder
  assert.equal((await handleKi(req(ok), { DB, AI: AI2 }, NOW + 864e5)).status, 200);
});

test('Ungültige Anfragen und Fehler von Workers AI', async () => {
  const DB = fakeDb();
  const never = { run: async () => assert.fail('darf nicht aufgerufen werden') };
  assert.equal((await handleKi(req('kein json'), { DB, AI: never }, NOW)).status, 400);
  assert.equal((await handleKi(req({ system: 'x', parts: [] }), { DB, AI: never }, NOW)).status, 400);
  const quota = await handleKi(req(ok), { DB, AI: { run: async () => { throw new Error('3036: Account has exceeded the daily free allocation of 10,000 neurons'); } } }, NOW);
  assert.equal(quota.status, 503);
  assert.deepEqual(await quota.json(), { error: 'quota' });
  const broken = await handleKi(req(ok), { DB, AI: { run: async () => { throw new Error('InferenceUpstreamError'); } } }, NOW);
  assert.equal(broken.status, 502);
  assert.equal(DB.rows.size, 0, 'Fehler zählen nicht zum Verbrauch');
});

test('cleanupKi löscht alle Tage vor heute', async () => {
  const DB = fakeDb();
  DB.rows.set('2026-12-05|a', 5);
  DB.rows.set('2026-12-06|b', 7);
  await cleanupKi({ DB }, NOW);
  assert.deepEqual([...DB.rows.keys()], ['2026-12-06|b']);
});
