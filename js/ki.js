// KI-Hilfe (Beta) ohne Schlüssel: Anfragen gehen an /api/ki auf dem eigenen Cloudflare-Worker
// (analytics/ki.mjs, Mistral Small 3.1 auf Workers AI). Je Nutzer gibt es ein Tageslimit (~10 Blätter).
export const RETRY_MS = [1500, 4000]; // Wartezeiten bei Überlastung vor dem nächsten Versuch
export const MAX_BYTES = 10e6;        // der Worker nimmt höchstens 12 MB je Anfrage (Base64 eingerechnet)

// Früher lag hier ein eigener Gemini-Schlüssel; den vom Gerät entfernen, er wird nicht mehr gebraucht
try { localStorage.removeItem('gemini-key'); localStorage.removeItem('gemini-modell'); } catch {}

// Teile einer Anfrage: Text oder JPEG-Bild (Base64)
export const textPart = text => ({ text });
export const imagePart = data => ({ image: data });
export const partsBytes = parts => parts.reduce((n, p) => n + (p.image ? p.image.length : (p.text || '').length), 0);

// Verständliche Fehlermeldung zu einer Antwort von /api/ki
export function errorText(status, code = '') {
  if (status === 429) return 'Dein kostenloses KI-Kontingent für heute ist aufgebraucht (etwa 10 Blätter am Tag). Morgen geht es weiter – von Hand ausfüllen geht immer.';
  if (status === 503 && code === 'quota') return 'Die kostenlose KI ist für heute ausgelastet. Morgen früh geht es weiter – von Hand ausfüllen geht immer.';
  if (status === 413) return code === 'images' ? 'Zu viele Seiten auf einmal (höchstens 10 Bilder). Nimm weniger Material mit.' : 'Blatt und Material sind zusammen zu groß. Nimm weniger Material mit.';
  if (status >= 500) return `Die KI ist gerade überlastet (Fehler ${status}). Versuch es in ein paar Minuten noch einmal.`;
  return `Die KI hat nicht geantwortet (Fehler ${status}).`;
}

const aborted = () => Object.assign(new Error('Abgebrochen.'), { status: -1, aborted: true });

async function request(body, signal) {
  let res;
  try {
    res = await fetch('/api/ki', { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (err) {
    if (err?.name === 'AbortError') throw aborted();
    throw Object.assign(new Error('Keine Verbindung. Bist du online?'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(errorText(res.status, data?.error)), { status: res.status, code: data?.error });
  return data;
}

// Anfrage stellen. schema: festes Antwortformat (JSON Schema), dann kommt das gelesene JSON zurück, sonst Text.
// signal: zum Abbrechen; onRetry({ kind: 'busy', attempt }) bei Überlastung
export async function generate({ system, parts, schema = null, temperature = 0.4, signal, onRetry }) {
  if (partsBytes(parts) > MAX_BYTES) throw new Error('Blatt und Material sind zusammen zu groß (über 10 MB). Nimm weniger Material mit.');
  const pause = ms => new Promise((ok, fail) => {
    const t = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); fail(aborted()); });
  });
  let data;
  // Überlastet (5xx außer „Kontingent leer“): kurz warten und bis zu zweimal neu versuchen
  for (let attempt = 0; ; attempt++) {
    try {
      data = await request({ system, parts, schema, temperature }, signal);
      break;
    } catch (err) {
      if (!(err.status >= 500 && err.code !== 'quota') || attempt >= RETRY_MS.length) throw err;
      onRetry?.({ kind: 'busy', attempt: attempt + 1 });
      await pause(RETRY_MS[attempt]);
    }
  }
  const out = String(data.text || '').trim();
  if (!out) throw new Error('Die KI hat keinen Text geliefert. Versuch es noch einmal.');
  if (!schema) return cleanAnswer(out);
  try { return JSON.parse(out.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new Error('Die Antwort der KI war unvollständig. Versuch es noch einmal.'); }
}

// Antwort aufräumen: Codeblöcke, Fettdruck und Leerzeilen am Rand entfernen
export function cleanAnswer(text) {
  return String(text || '').replace(/^```\w*\n?|```$/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^\s+|\s+$/g, '');
}
