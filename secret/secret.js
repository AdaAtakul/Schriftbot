// Foto-Blatt: Text auf eines der Blattfotos setzen, mit Licht, Rauschen und JPEG wie von einem Handy.
import { parseCollection } from '../js/sammlung.js';
import { layout, DEFAULTS } from '../js/layout.js';
import { drawPage } from '../js/render.js';
import { PEN_SIZE } from '../js/ink.js';
import { homography, project, rng } from './foto-math.js';

const SCHRIFTEN = { marie: '../demo/demo-schrift.json', lena: '../schriften/schrift-a.json', mia: '../schriften/schrift-b.json' };
const TINTE = { blau: [28, 44, 104], schwarz: [24, 24, 28] };
const SHEET = { w: 210, h: 297 };                 // A4 in mm
const TEXT_W = 1200, TEXT_H = 1697;              // Textebene in px (A4 bei 1200 px Breite)
const BLATT = [[0, 0], [SHEET.w, 0], [SHEET.w, SHEET.h], [0, SHEET.h]];
const SAMPLE = 'Hallo! So sieht dein Text auf einem Foto aus.';

const $ = id => document.getElementById(id);
const textEl = $('text'), schriftEl = $('schrift'), tinteEl = $('tinte'), fotosEl = $('fotos');
const vorschau = $('vorschau'), hinweis = $('hinweis'), laden = $('laden');

let quads = {}, fotoId = null, seed = 1, job = 0, timer = null;
const profiles = new Map(), images = new Map();

// Handschrift laden (einmal je Schrift)
function profil(key) {
  if (!profiles.has(key)) profiles.set(key, fetch(SCHRIFTEN[key])
    .then(res => { if (!res.ok) throw new Error('Die Schrift konnte nicht geladen werden.'); return res.text(); })
    .then(text => {
      const [entry] = parseCollection(text);
      if (!entry?.handwriting) throw new Error('Die Schriftdatei ist beschädigt.');
      return entry.handwriting;
    })
    .catch(e => { profiles.delete(key); throw e; }));
  return profiles.get(key);
}

function bild(id) {
  if (!images.has(id)) images.set(id, new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => { images.delete(id); fail(new Error('Das Foto konnte nicht geladen werden.')); };
    img.src = `fotos/foto-${id}.jpg`;
  }));
  return images.get(id);
}

// Textebene: die Striche auf einer A4-Fläche, die Deckkraft ist der Tintenanteil
function textEbene(page, penSize) {
  const c = document.createElement('canvas');
  c.width = TEXT_W; c.height = TEXT_H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(TEXT_W / SHEET.w, 0, 0, TEXT_H / SHEET.h, 0, 0);
  drawPage(ctx, page, '#000', penSize, 'kugel');
  return ctx.getImageData(0, 0, TEXT_W, TEXT_H).data;
}

// Text in das Blatt einsetzen (perspektivisch), dann Licht, Farbstich und Rauschen über das ganze Foto
function zusammensetzen(img, quad, alpha, tinte, seedValue) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, W, H), d = px.data;

  const toSheet = homography(quad, BLATT);
  const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  const [ir, ig, ib] = TINTE[tinte].map(v => v / 255);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const [u, v] = project(toSheet, x + 0.5, y + 0.5);
    if (u < 0 || v < 0 || u > SHEET.w || v > SHEET.h) continue;
    const tx = Math.min(TEXT_W - 1, Math.floor(u * TEXT_W / SHEET.w));
    const ty = Math.min(TEXT_H - 1, Math.floor(v * TEXT_H / SHEET.h));
    const a = alpha[(ty * TEXT_W + tx) * 4 + 3] / 255;
    if (!a) continue;
    const i = (y * W + x) * 4;
    d[i] *= 1 - a * (1 - ir);
    d[i + 1] *= 1 - a * (1 - ig);
    d[i + 2] *= 1 - a * (1 - ib);
  }

  // Licht: zum Rand hin dunkler. Farbstich: etwas wärmer. Rauschen: wie beim Sensor.
  const r = rng(seedValue), cx = W / 2, cy = H / 2, rmax2 = cx * cx + cy * cy;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const shade = 1 - 0.12 * (((x - cx) ** 2 + (y - cy) ** 2) / rmax2);
    const n = (r() - 0.5) * 14;
    d[i] = d[i] * shade * 1.02 + n;
    d[i + 1] = d[i + 1] * shade + n;
    d[i + 2] = d[i + 2] * shade * 0.95 + n;
  }
  ctx.putImageData(px, 0, 0);
  return out;
}

function optionen() {
  return { ...DEFAULTS, pageW: SHEET.w, pageH: SHEET.h, margin: 18, xHeight: 3, lineHeight: 8.8,
    ruled: false, lineSpacing: 8.8, lineTop: 20, penSize: PEN_SIZE, pen: 'kugel',
    connect: 0.4, chaos: 0.35, wobble: 0.3, edges: 0.2, lineShift: 0.2, fatigue: 0.2, fix: 0.5, strike: 0.2 };
}

let letztes = null;
async function vorschauRendern() {
  const mein = ++job;
  try {
    const [handschrift, img] = await Promise.all([profil(schriftEl.value), bild(fotoId)]);
    if (mein !== job) return;
    const text = textEl.value.trim() ? textEl.value : SAMPLE;
    const o = optionen();
    const res = layout(text, handschrift, o, seed);
    const page = res.pages[0];
    if (!page) { hinweis.textContent = 'Kein Text zum Anzeigen.'; laden.disabled = true; return; }
    const alpha = textEbene(page, o.penSize);
    letztes = zusammensetzen(img, quads[fotoId], alpha, tinteEl.value, seed);
    vorschau.width = letztes.width; vorschau.height = letztes.height;
    vorschau.getContext('2d').drawImage(letztes, 0, 0);
    laden.disabled = false;
    const fehlt = [...new Set((res.missing || []).filter(c => c !== ' '))];
    const hinweise = [];
    if (res.pages.length > 1) hinweise.push('Der Text passt nicht auf ein Blatt: gezeigt wird die erste Seite.');
    if (fehlt.length) hinweise.push('In dieser Schrift fehlen: ' + fehlt.join(' '));
    hinweis.textContent = hinweise.join(' ');
  } catch (e) {
    if (mein === job) hinweis.textContent = e.message;
  }
}

function fotosZeigen(ids) {
  fotosEl.replaceChildren(...ids.map((id, n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(id === fotoId));
    const img = document.createElement('img');
    img.src = `fotos/foto-${id}.jpg`;
    img.alt = `Hintergrund ${n + 1}`;
    img.loading = 'lazy';
    b.append(img);
    b.addEventListener('click', () => {
      fotoId = id;
      for (const x of fotosEl.children) x.setAttribute('aria-pressed', String(x === b));
      vorschauRendern();
    });
    return b;
  }));
}

async function start() {
  try {
    quads = await (await fetch('fotos/fotos.json')).json();
  } catch {
    hinweis.textContent = 'Die Fotos konnten nicht geladen werden.';
    return;
  }
  const ids = Object.keys(quads).map(Number);
  fotoId = ids[0];
  fotosZeigen(ids);
  vorschauRendern();
}

textEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(vorschauRendern, 300); });
schriftEl.addEventListener('change', vorschauRendern);
tinteEl.addEventListener('change', vorschauRendern);
$('neu').addEventListener('click', () => { seed = (Math.random() * 1e6) | 0; vorschauRendern(); });
laden.addEventListener('click', () => {
  if (!letztes) return;
  letztes.toBlob(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'foto-blatt.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/jpeg', 0.85);
});

start();
