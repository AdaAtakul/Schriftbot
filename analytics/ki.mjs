// KI-Hilfe beim „PDF ausfüllen“: Blatt und Material gehen an Google Gemini (Flash) mit dem Schlüssel von DeineSchrift
// (Secret GEMINI_KEY, auch mehrere Schlüssel durch Komma getrennt; bezahltes Cloud-Projekt; für Nutzer in der EU erlaubt Google nur die bezahlte Variante).
// Googles Bedingungen verlangen Nutzer ab 18: Die App fragt das vor der ersten Nutzung ab (js/kiblatt.js).
// Nutzer brauchen keinen Schlüssel. Jeder hat ein Tageslimit an Anfragen.
// Gezählt wird unter einer täglich wechselnden Prüfsumme der IP; die IP selbst wird nicht gespeichert.
export const MODEL = 'gemini-3.5-flash'; // fest statt „flash-latest“: das neueste Flash war im Test überlastet (40–67 s, oft 503), 3.5 brauchte 2–3 s
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const DAY_BUDGET = 20; // Anfragen am Tag: ein Blatt = 1, jede Antwort für ein einzelnes Feld = 1
const MAX_BODY = 12e6, MAX_IMAGES = 20, MAX_TEXT = 60000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

const fail = (status, error) => Object.assign(new Error(error), { status });
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Anfrage der App ({ system, parts: [{ text } | { image }], schema?, temperature? }) → Anfrage an Gemini.
// Wirft { status: 400 } bei allem, was nicht von der App stammen kann.
export function toInput(body) {
  if (!body || typeof body.system !== 'string' || !Array.isArray(body.parts) || !body.parts.length) throw fail(400, 'format');
  let chars = body.system.length, images = 0;
  const parts = body.parts.map(p => {
    if (typeof p?.text === 'string') { chars += p.text.length; return { text: p.text }; }
    if (typeof p?.image === 'string' && B64.test(p.image)) { images++; return { inline_data: { mime_type: 'image/jpeg', data: p.image } }; }
    throw fail(400, 'format');
  });
  if (chars > MAX_TEXT) throw fail(413, 'text');
  if (images > MAX_IMAGES) throw fail(413, 'images');
  const t = Number(body.temperature);
  const generationConfig = {
    temperature: Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.4,
    thinkingConfig: { thinkingLevel: 'low' }, // sonst denkt Flash lange nach (ein Blatt brauchte ~1 Minute)
  };
  if (body.schema && typeof body.schema === 'object') Object.assign(generationConfig, { responseMimeType: 'application/json', responseJsonSchema: body.schema });
  return { systemInstruction: { parts: [{ text: body.system }] }, contents: [{ role: 'user', parts }], generationConfig };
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

  // Mehrere Schlüssel: Start reihum zufällig; ist einer ausgelastet (429) oder gestört (5xx, kein Netz), kommt der nächste
  const keys = String(env.GEMINI_KEY || '').split(/[\s,]+/).filter(Boolean);
  if (!keys.length) { console.warn('GEMINI_KEY fehlt'); return reply(503, { error: 'ai' }); }
  const first = Math.floor(Math.random() * keys.length);
  let res, data, status = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[(first + i) % keys.length];
    try {
      res = await fetch(API + MODEL + ':generateContent', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(input),
      });
      data = await res.json().catch(() => ({}));
      status = res.status;
    } catch (err) {
      console.warn('Gemini:', String(err?.message || err));
      status = 502;
      continue;
    }
    if (res.ok) break;
    console.warn('Gemini, Schlüssel', (first + i) % keys.length + 1, ':', status, data?.error?.message || '');
    if (status !== 429 && status < 500) break; // z. B. ungültige Anfrage: ein anderer Schlüssel hilft nicht
  }
  if (status !== 200) return reply(status === 429 ? 503 : 502, { error: status === 429 ? 'quota' : 'ai' });
  await env.DB.prepare('INSERT INTO ki_usage (day, who, used) VALUES (?, ?, ?) ON CONFLICT (day, who) DO UPDATE SET used = used + excluded.used')
    .bind(day, who, 1).run();
  const text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  return reply(200, { text });
}

// Täglich: Zähler von gestern und früher löschen
export const cleanupKi = (env, now = Date.now()) => env.DB.prepare('DELETE FROM ki_usage WHERE day < ?').bind(dayOf(now)).run();
