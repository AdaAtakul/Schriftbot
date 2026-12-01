// Schnappschuss: Text in Handschrift auf ein Blattfoto setzen – auf Blanko, liniert oder kariert,
// mit Licht, Rauschen und JPEG wie von einem Handy. Eigener Reiter mit denselben Bausteinen wie „Schreiben“.
import { BUILTIN } from './schriften.js';
import { parseCollection } from './sammlung.js';
import { layout, DEFAULTS } from './layout.js';
import { drawPage } from './render.js';
import { PEN_SIZE } from './ink.js';
import { paperLines, paperShapes } from './paper.js';
import { homography, project, rng } from './foto-math.js';

const BASE = 'schnappschuss/fotos/';
const TINTE = { blau: [28, 44, 104], schwarz: [24, 24, 28] };
const PAPIER = { blanko: 'blanko', liniert: 'liniert-breit', kariert: 'kariert' };
const SHEET = { w: 210, h: 297 };                 // A4 in mm
const TEXT_W = 1200, TEXT_H = 1697;              // Ebenen in px (A4 bei 1200 px Breite)
const BLATT = [[0, 0], [SHEET.w, 0], [SHEET.w, SHEET.h], [0, SHEET.h]];
const SAMPLE = 'Hallo! So sieht dein Text auf einem Foto aus.';
const MIN = 0.08;                                // kleinster Zuschnitt, Anteil der Seite
const S = 3;                                     // Supersampling je Achse: S×S Proben je Bildpunkt
const LINIE_DICK = 0.5;                          // mm, sonst werden Linien beim Einpassen gestrichelt

const $ = id => document.getElementById(id);
const norm = rgb => rgb.map(v => v / 255);
const hexRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// Eine Ebene (Striche oder Linien) auf die A4-Fläche zeichnen; die Deckkraft ist der Anteil, den sie einfärbt
function ebene(zeichnen) {
  const c = document.createElement('canvas');
  c.width = TEXT_W; c.height = TEXT_H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(TEXT_W / SHEET.w, 0, 0, TEXT_H / SHEET.h, 0, 0);
  zeichnen(ctx);
  return ctx.getImageData(0, 0, TEXT_W, TEXT_H).data;
}

function textEbene(page, penSize) {
  return ebene(ctx => drawPage(ctx, page, '#000', penSize, 'kugel'));
}

// Linien oder Karos des Papiers, so wie GoodNotes sie zeichnet (mm). Mindestens LINIE_DICK dick.
function linienEbene(kind) {
  const s = paperShapes(kind, 'weiss', SHEET.w, SHEET.h);
  return ebene(ctx => {
    ctx.fillStyle = '#000';
    for (const [x, y, w, h] of s.rects) {
      const bw = Math.max(w, LINIE_DICK), bh = Math.max(h, LINIE_DICK);
      ctx.fillRect(x - (bw - w) / 2, y - (bh - h) / 2, bw, bh);
    }
    ctx.beginPath();
    for (const [x, y, r] of s.dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 2 * Math.PI); }
    ctx.fill();
  });
}

// Farbe einer Ebene über das Foto legen (Multiplikation). Supersampling gegen Treppen und Lücken.
function legen(d, W, toSheet, box, alpha, [fr, fg, fb]) {
  const [x0, x1, y0, y1] = box;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let acc = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const [u, v] = project(toSheet, x + (sx + 0.5) / S, y + (sy + 0.5) / S);
      if (u < 0 || v < 0 || u > SHEET.w || v > SHEET.h) continue;
      const tx = Math.min(TEXT_W - 1, Math.floor(u * TEXT_W / SHEET.w));
      const ty = Math.min(TEXT_H - 1, Math.floor(v * TEXT_H / SHEET.h));
      acc += alpha[(ty * TEXT_W + tx) * 4 + 3];
    }
    const a = acc / (S * S * 255);
    if (!a) continue;
    const i = (y * W + x) * 4;
    d[i] *= 1 - a * (1 - fr);
    d[i + 1] *= 1 - a * (1 - fg);
    d[i + 2] *= 1 - a * (1 - fb);
  }
}

// Ebenen perspektivisch auf das Blatt legen, dann Licht, Farbstich und Rauschen über das ganze Foto
function zusammensetzen(img, quad, schichten, seedValue) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, W, H), d = px.data;

  const toSheet = homography(quad, BLATT);
  const xs = quad.map(p => p[0]), ys = quad.map(p => p[1]);
  const box = [
    Math.max(0, Math.floor(Math.min(...xs))), Math.min(W - 1, Math.ceil(Math.max(...xs))),
    Math.max(0, Math.floor(Math.min(...ys))), Math.min(H - 1, Math.ceil(Math.max(...ys))),
  ];
  for (const [alpha, farbe] of schichten) legen(d, W, toSheet, box, alpha, farbe);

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

// Blanko: Rand und Zeilenabstand wie vorgegeben. Liniert und kariert: die Schrift rastet auf die Linien ein.
function optionen(kind) {
  return { ...DEFAULTS, pageW: SHEET.w, pageH: SHEET.h, margin: 18, xHeight: 3, lineHeight: 8.8,
    penSize: PEN_SIZE, pen: 'kugel',
    connect: 0.4, chaos: 0.35, wobble: 0.3, edges: 0.2, lineShift: 0.2, fatigue: 0.2, fix: 0.5, strike: 0.2,
    ...paperLines(kind) };
}

export function initSchnappschuss() {
  const view = $('view-schnappschuss');
  const el = {
    text: $('snap-text'), schrift: $('snap-schrift'), schriftName: $('snap-font-name'), farbe: $('snap-linienfarbe'),
    fotos: $('snap-fotos'), hinweis: $('snap-hinweis'), bildbox: $('snap-bildbox'), vorschau: $('snap-vorschau'),
    rahmen: $('snap-rahmen'), laden: $('snap-laden'),
  };
  let quads = null, fotoId = null, seed = 1, job = 0, timer = null, letztes = null, gestartet = false;
  let papier = 'liniert', tinte = 'blau';
  let zuschnitt = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const profiles = new Map(), images = new Map();

  // Schriften wie in „Schreiben“: die mitgelieferten, einmal laden und merken
  for (const b of BUILTIN) el.schrift.append(new Option(b.name, b.id));
  el.schrift.value = BUILTIN[0].id;
  el.schriftName.textContent = el.schrift.selectedOptions[0].textContent;

  function profil(id) {
    if (!profiles.has(id)) {
      const spec = BUILTIN.find(b => b.id === id);
      profiles.set(id, fetch(spec.file)
        .then(res => { if (!res.ok) throw new Error('Die Schrift konnte nicht geladen werden.'); return res.text(); })
        .then(text => {
          const [entry] = parseCollection(text);
          if (!entry?.handwriting) throw new Error('Die Schriftdatei ist beschädigt.');
          return entry.handwriting;
        })
        .catch(e => { profiles.delete(id); throw e; }));
    }
    return profiles.get(id);
  }

  function bild(id) {
    if (!images.has(id)) images.set(id, new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => { images.delete(id); fail(new Error('Das Foto konnte nicht geladen werden.')); };
      img.src = `${BASE}foto-${id}.jpg`;
    }));
    return images.get(id);
  }

  // Auswahl mit Knöpfen (Papier, Tinte): ein Wert gleichzeitig
  function auswahl(name, wert) {
    for (const b of view.querySelectorAll(`[data-${name}]`)) b.setAttribute('aria-checked', String(b.dataset[name] === wert));
  }

  async function vorschauRendern() {
    if (!quads || fotoId == null) return;
    const mein = ++job;
    try {
      const kind = PAPIER[papier];
      const [handschrift, img] = await Promise.all([profil(el.schrift.value), bild(fotoId)]);
      if (mein !== job) return;
      const text = el.text.value.trim() ? el.text.value : SAMPLE;
      const o = optionen(kind);
      const res = layout(text, handschrift, o, seed);
      const page = res.pages[0];
      if (!page) { el.hinweis.textContent = 'Kein Text zum Anzeigen.'; el.laden.disabled = true; return; }
      const schichten = [];
      if (kind !== 'blanko') schichten.push([linienEbene(kind), norm(hexRgb(el.farbe.value))]);
      schichten.push([textEbene(page, o.penSize), norm(TINTE[tinte])]);
      letztes = zusammensetzen(img, quads[fotoId], schichten, seed);
      el.vorschau.width = letztes.width; el.vorschau.height = letztes.height;
      el.vorschau.getContext('2d').drawImage(letztes, 0, 0);
      rahmenZeigen();
      el.laden.disabled = false;
      const fehlt = [...new Set((res.missing || []).filter(c => c !== ' '))];
      const hinweise = [];
      if (res.pages.length > 1) hinweise.push('Der Text passt nicht auf ein Blatt: gezeigt wird die erste Seite.');
      if (fehlt.length) hinweise.push('In dieser Schrift fehlen: ' + fehlt.join(' '));
      el.hinweis.textContent = hinweise.join(' ');
    } catch (e) {
      if (mein === job) el.hinweis.textContent = e.message;
    }
  }

  // Zuschnitt: Rahmen und Griffe über der Vorschau
  function rahmenZeigen() {
    el.rahmen.style.left = zuschnitt.x0 * 100 + '%';
    el.rahmen.style.top = zuschnitt.y0 * 100 + '%';
    el.rahmen.style.width = (zuschnitt.x1 - zuschnitt.x0) * 100 + '%';
    el.rahmen.style.height = (zuschnitt.y1 - zuschnitt.y0) * 100 + '%';
  }

  function zugeschnitten(canvas) {
    const W = canvas.width, H = canvas.height;
    const sx = Math.round(zuschnitt.x0 * W), sy = Math.round(zuschnitt.y0 * H);
    const sw = Math.max(1, Math.round((zuschnitt.x1 - zuschnitt.x0) * W));
    const sh = Math.max(1, Math.round((zuschnitt.y1 - zuschnitt.y0) * H));
    const out = document.createElement('canvas');
    out.width = sw; out.height = sh;
    out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out;
  }

  for (const g of view.querySelectorAll('.snap-griff')) {
    let ziehen = false;
    const pos = e => {
      const r = el.bildbox.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      const ecke = g.dataset.ecke;
      if (ecke.includes('l')) zuschnitt.x0 = Math.min(fx, zuschnitt.x1 - MIN);
      else zuschnitt.x1 = Math.max(fx, zuschnitt.x0 + MIN);
      if (ecke.includes('t')) zuschnitt.y0 = Math.min(fy, zuschnitt.y1 - MIN);
      else zuschnitt.y1 = Math.max(fy, zuschnitt.y0 + MIN);
      rahmenZeigen();
    };
    g.addEventListener('pointerdown', e => { ziehen = true; g.setPointerCapture(e.pointerId); e.preventDefault(); });
    g.addEventListener('pointermove', e => { if (ziehen) pos(e); });
    const ende = () => { ziehen = false; };
    g.addEventListener('pointerup', ende);
    g.addEventListener('pointercancel', ende);
  }

  // Den ganzen Rahmen verschieben: Ziehen im Inneren (die Griffe sind eigene Ziele)
  let verschieben = null;
  el.rahmen.addEventListener('pointerdown', e => {
    if (e.target !== el.rahmen) return;
    verschieben = { x: e.clientX, y: e.clientY, start: { ...zuschnitt } };
    el.rahmen.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  el.rahmen.addEventListener('pointermove', e => {
    if (!verschieben) return;
    const r = el.bildbox.getBoundingClientRect();
    const s = verschieben.start;
    // Am Rand anhalten, damit der Rahmen die Seite nicht verlässt
    const dx = Math.min(Math.max((e.clientX - verschieben.x) / r.width, -s.x0), 1 - s.x1);
    const dy = Math.min(Math.max((e.clientY - verschieben.y) / r.height, -s.y0), 1 - s.y1);
    zuschnitt = { x0: s.x0 + dx, x1: s.x1 + dx, y0: s.y0 + dy, y1: s.y1 + dy };
    rahmenZeigen();
  });
  const endeVerschieben = () => { verschieben = null; };
  el.rahmen.addEventListener('pointerup', endeVerschieben);
  el.rahmen.addEventListener('pointercancel', endeVerschieben);

  function fotosZeigen(ids) {
    el.fotos.replaceChildren(...ids.map((id, n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'snap-thumb';
      b.setAttribute('aria-pressed', String(id === fotoId));
      const img = document.createElement('img');
      img.src = `${BASE}foto-${id}.jpg`;
      img.alt = `Hintergrund ${n + 1}`;
      img.loading = 'lazy';
      b.append(img);
      b.addEventListener('click', () => {
        fotoId = id;
        for (const x of el.fotos.children) x.setAttribute('aria-pressed', String(x === b));
        vorschauRendern();
      });
      return b;
    }));
  }

  // Erst laden, wenn der Reiter zum ersten Mal sichtbar wird, damit die Startseite schnell bleibt
  async function start() {
    if (gestartet) return;
    gestartet = true;
    try {
      quads = await (await fetch(`${BASE}fotos.json`)).json();
    } catch {
      el.hinweis.textContent = 'Die Fotos konnten nicht geladen werden.';
      return;
    }
    const ids = Object.keys(quads).map(Number);
    fotoId = ids[0];
    fotosZeigen(ids);
    rahmenZeigen();
    vorschauRendern();
  }

  // Popover der Leiste: eins zur Zeit, schließen mit Klick daneben
  const pops = [...view.querySelectorAll('[data-snap-pop]')];
  const closePops = except => {
    for (const b of pops) {
      if (b === except) continue;
      b.setAttribute('aria-expanded', 'false');
      $(b.dataset.snapPop).hidden = true;
    }
  };
  for (const b of pops) b.addEventListener('click', e => {
    e.stopPropagation();
    const offen = $(b.dataset.snapPop).hidden;
    closePops();
    $(b.dataset.snapPop).hidden = !offen;
    b.setAttribute('aria-expanded', String(offen));
  });
  document.addEventListener('click', e => { if (!e.target.closest('.pop, [data-snap-pop]')) closePops(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePops(); });

  for (const b of view.querySelectorAll('[data-papier]')) b.addEventListener('click', () => {
    papier = b.dataset.papier; auswahl('papier', papier); vorschauRendern();
  });
  for (const b of view.querySelectorAll('[data-tinte]')) b.addEventListener('click', () => {
    tinte = b.dataset.tinte; auswahl('tinte', tinte); vorschauRendern();
  });
  auswahl('papier', papier);
  auswahl('tinte', tinte);

  el.schrift.addEventListener('change', () => {
    el.schriftName.textContent = el.schrift.selectedOptions[0].textContent;
    vorschauRendern();
  });
  el.farbe.addEventListener('change', vorschauRendern);
  el.text.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(vorschauRendern, 300); });
  $('snap-neu').addEventListener('click', () => { seed = (Math.random() * 1e6) | 0; vorschauRendern(); });
  $('snap-ganz').addEventListener('click', () => { zuschnitt = { x0: 0, y0: 0, x1: 1, y1: 1 }; rahmenZeigen(); });
  el.laden.addEventListener('click', () => {
    if (!letztes) return;
    zugeschnitten(letztes).toBlob(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'foto-handschrift.jpg';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/jpeg', 0.85);
  });

  new MutationObserver(() => { if (!view.hidden) start(); }).observe(view, { attributes: true, attributeFilter: ['hidden'] });
  if (!view.hidden) start();
}
