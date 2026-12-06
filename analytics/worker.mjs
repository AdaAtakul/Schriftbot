// Analyse-Backend für DeineSchrift (Cloudflare Worker + D1).
// Nimmt nur Ereignisse an, die aus einer Zustimmung entstehen (der Client sendet nichts ohne Zustimmung).
// Keine Sitzungsaufnahmen: nur Seitenaufrufe, Land, Gerät, Herkunft und Klick-Positionen.

import { handleKi, cleanupKi } from './ki.mjs';

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_BODY = 8 * 1024;
const MAX_BATCH = 50;

const clean = (s, max) => (typeof s === 'string' ? s.slice(0, max) : null);
const clamp = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
};

export function deviceOf(ua = '') {
  if (/tablet|ipad/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function clampDays(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(90, Math.max(1, n)) : 30;
}

// Macht aus einem Client-Ereignis einen Datensatz oder null (ungültig oder ohne Zustimmung).
export function toRow(e, { country, device }) {
  if (!e || typeof e !== 'object') return null;
  const path = clean(e.path, 200);
  if (!path || !path.startsWith('/')) return null;
  const base = { ts: Date.now(), path, country: clean(country, 2), device };
  if (e.type === 'consent') {
    if (e.val !== 'yes' && e.val !== 'no') return null;
    return { ...base, type: 'consent', vid: null, ref: null, val: e.val, x: null, y: null };
  }
  // Ohne Besucher-ID gibt es keine Zustimmung, also wird nichts gespeichert.
  if (!clean(e.vid, 64)) return null;
  if (e.type === 'pv') {
    return { ...base, type: 'pv', vid: clean(e.vid, 64), ref: clean(e.ref, 100), val: clean(e.utm, 40), x: null, y: null };
  }
  if (e.type === 'click') {
    const x = clamp(e.x);
    const y = clamp(e.y);
    if (x === null || y === null) return null;
    return { ...base, type: 'click', vid: null, ref: null, val: null, x, y };
  }
  return null;
}

// Nur eine Adresse für Suchmaschinen: http:// und www. leiten dauerhaft (301) auf https://deineschrift.de um.
// Andere Hosts (localhost, *.workers.dev) bleiben unangetastet.
export function canonicalRedirect(href) {
  const url = new URL(href);
  if (url.hostname !== 'deineschrift.de' && url.hostname !== 'www.deineschrift.de') return null;
  if (url.protocol === 'https:' && url.hostname === 'deineschrift.de') return null;
  url.protocol = 'https:';
  url.hostname = 'deineschrift.de';
  return url.href;
}

const json = (obj) =>
  new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function collect(request, env) {
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response(null, { status: 413 });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const events = Array.isArray(body) ? body.slice(0, MAX_BATCH) : [body];
  const ctx = { country: request.cf?.country, device: deviceOf(request.headers.get('user-agent') || '') };
  const rows = events.map((e) => toRow(e, ctx)).filter(Boolean);
  if (rows.length) {
    await env.DB.batch(
      rows.map((r) =>
        env.DB.prepare(
          'INSERT INTO events (ts, type, path, vid, country, device, ref, val, x, y) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(r.ts, r.type, r.path, r.vid, r.country, r.device, r.ref, r.val, r.x, r.y),
      ),
    );
  }
  return new Response(null, { status: 204 });
}

async function stats(request, env, url) {
  const h = request.headers.get('authorization') || '';
  if (!env.ADMIN_TOKEN || h !== `Bearer ${env.ADMIN_TOKEN}`) return new Response('unauthorized', { status: 401 });

  const days = clampDays(url.searchParams.get('days'));
  const since = Date.now() - days * 864e5;
  const q = (sql, ...binds) => env.DB.prepare(sql).bind(...binds).all().then((r) => r.results);

  const heat = url.searchParams.get('heat');
  if (heat) {
    const dev = url.searchParams.get('device');
    const useDev = ['desktop', 'mobile', 'tablet'].includes(dev);
    const sql = `SELECT x, y FROM events WHERE type = 'click' AND path = ? AND ts > ?${useDev ? ' AND device = ?' : ''} LIMIT 5000`;
    return json({ points: await q(sql, ...(useDev ? [heat, since, dev] : [heat, since])) });
  }

  const [live, totals, daily, countries, pages, refs, devices, consent] = await Promise.all([
    q(`SELECT COUNT(DISTINCT vid) AS visitors, COUNT(*) AS pageviews FROM events WHERE type = 'pv' AND ts > ?`, Date.now() - 5 * 60e3),
    q(`SELECT COUNT(DISTINCT vid) AS visitors, COUNT(*) AS pageviews FROM events WHERE type = 'pv' AND ts > ?`, since),
    q(`SELECT date(ts / 1000, 'unixepoch') AS day, COUNT(*) AS pageviews FROM events WHERE type = 'pv' AND ts > ? GROUP BY day ORDER BY day`, since),
    q(`SELECT country, COUNT(*) AS n FROM events WHERE type = 'pv' AND ts > ? GROUP BY country ORDER BY n DESC LIMIT 15`, since),
    q(`SELECT path, COUNT(*) AS n FROM events WHERE type = 'pv' AND ts > ? GROUP BY path ORDER BY n DESC LIMIT 15`, since),
    q(`SELECT ref, COUNT(*) AS n FROM events WHERE type = 'pv' AND ts > ? AND ref IS NOT NULL GROUP BY ref ORDER BY n DESC LIMIT 10`, since),
    q(`SELECT device, COUNT(*) AS n FROM events WHERE type = 'pv' AND ts > ? GROUP BY device`, since),
    q(`SELECT val, COUNT(*) AS n FROM events WHERE type = 'consent' AND ts > ? GROUP BY val`, since),
  ]);
  return json({ days, live: live[0], totals: totals[0], daily, countries, pages, refs, devices, consent });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = canonicalRedirect(request.url);
    if (target) return Response.redirect(target, 301);
    if (url.pathname === '/api/collect' && request.method === 'POST') return collect(request, env);
    if (url.pathname === '/api/stats' && request.method === 'GET') return stats(request, env, url);
    if (url.pathname === '/api/ki' && request.method === 'POST') return handleKi(request, env);
    // Die Seite zum Gemini-Schlüssel gibt es nicht mehr (KI läuft jetzt ohne Schlüssel)
    if (/^\/gemini-schluessel(\.html)?$/.test(url.pathname)) return Response.redirect(`${url.origin}/`, 301);

    const res = await env.ASSETS.fetch(request);
    const isPage = res.status === 200 && (res.headers.get('content-type') || '').includes('text/html');
    if (!isPage || url.pathname.startsWith('/admin/')) return res;
    // Tracker in jede Seite einfügen, ohne die HTML-Dateien selbst anzufassen.
    return new HTMLRewriter()
      .on('head', {
        element(el) {
          el.append('<script src="/js/analytics.js" defer></script>', { html: true });
        },
      })
      .transform(res);
  },

  async scheduled(event, env) {
    await env.DB.prepare('DELETE FROM events WHERE ts < ?').bind(Date.now() - RETENTION_MS).run();
    await cleanupKi(env);
  },
};
