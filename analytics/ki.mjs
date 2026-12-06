// KI-Hilfe beim „PDF ausfüllen“: Blatt und Material gehen an Mistral Small 3.1 auf Cloudflare Workers AI.
// Nutzer brauchen keinen Schlüssel. Jeder hat ein Tagesbudget in Neurons (Cloudflares Recheneinheit, ~100 je Blatt).
// Gezählt wird unter einer täglich wechselnden Prüfsumme der IP; die IP selbst wird nicht gespeichert.
export const MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';
export const DAY_BUDGET = 1000; // ≈ 10 Blätter am Tag
const MAX_BODY = 12e6, MAX_IMAGES = 10, MAX_TEXT = 60000, MAX_TOKENS = 4000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

const fail = (status, error) => Object.assign(new Error(error), { status });
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Anfrage der App ({ system, parts: [{ text } | { image }], schema?, temperature? }) → Eingabe für Workers AI.
// Wirft { status: 400 } bei allem, was nicht von der App stammen kann.
export function toInput(body) {
  if (!body || typeof body.system !== 'string' || !Array.isArray(body.parts) || !body.parts.length) throw fail(400, 'format');
  let chars = body.system.length, images = 0;
  const content = body.parts.map(p => {
    if (typeof p?.text === 'string') { chars += p.text.length; return { type: 'text', text: p.text }; }
    if (typeof p?.image === 'string' && B64.test(p.image)) { images++; return { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + p.image } }; }
    throw fail(400, 'format');
  });
  if (chars > MAX_TEXT) throw fail(413, 'text');
  if (images > MAX_IMAGES) throw fail(413, 'images');
  const t = Number(body.temperature);
  const input = {
    messages: [{ role: 'system', content: body.system }, { role: 'user', content }],
    max_tokens: MAX_TOKENS,
    temperature: Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.4,
  };
  if (body.schema && typeof body.schema === 'object') input.response_format = { type: 'json_schema', json_schema: { name: 'antwort', schema: body.schema } };
  return input;
}

export const dayOf = now => new Date(now).toISOString().slice(0, 10);

// Prüfsumme aus Tag und IP: wechselt täglich, lässt sich nicht einem anderen Tag zuordnen
export async function whoOf(ip, day) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}|deineschrift-ki`));
  return [...new Uint8Array(hash)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function handleKi(request, env, now = Date.now()) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return reply(413, { error: 'size' });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return reply(413, { error: 'size' });
  let input;
  try { input = toInput(JSON.parse(raw)); } catch (err) { return reply(err.status || 400, { error: err.status ? err.message : 'format' }); }

  const day = dayOf(now), who = await whoOf(request.headers.get('cf-connecting-ip') || '', day);
  const row = await env.DB.prepare('SELECT used FROM ki_usage WHERE day = ? AND who = ?').bind(day, who).first();
  // shortcut: Prüfen und Zählen sind nicht atomar, gleichzeitige Anfragen können das Budget leicht überschreiten
  if ((row?.used || 0) >= DAY_BUDGET) return reply(429, { error: 'limit' });

  let out;
  try {
    out = await env.AI.run(MODEL, input);
  } catch (err) {
    // Gratis-Tarif: Ist das Tageskontingent des Kontos verbraucht, lehnt Workers AI bis 00:00 UTC ab
    const quota = /neuron|quota|limit|capacity|3036|429/i.test(String(err?.message || err));
    console.warn('Workers AI:', String(err?.message || err));
    return reply(quota ? 503 : 502, { error: quota ? 'quota' : 'ai' });
  }
  const neurons = Math.ceil(out?.usage?.neurons || 100);
  await env.DB.prepare('INSERT INTO ki_usage (day, who, used) VALUES (?, ?, ?) ON CONFLICT (day, who) DO UPDATE SET used = used + excluded.used')
    .bind(day, who, neurons).run();
  const text = out?.response ?? out?.choices?.[0]?.message?.content ?? '';
  return reply(200, { text: typeof text === 'string' ? text : JSON.stringify(text) });
}

// Täglich: Zähler von gestern und früher löschen
export const cleanupKi = (env, now = Date.now()) => env.DB.prepare('DELETE FROM ki_usage WHERE day < ?').bind(dayOf(now)).run();
