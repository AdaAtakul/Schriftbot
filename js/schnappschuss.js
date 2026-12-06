// Foto-Handschrift: der Text in der gewählten Handschrift auf einem Blattfoto, wie mit dem Handy fotografiert.
// Schrift, Stil, Papier, Tinte, Stift und Feineinstellungen kommen aus derselben Leiste wie in „Schreiben“
// (sie wandert in diesen Reiter, app.js). Dazu kommen Hintergrund, Linienfarbe, Zuschnitt und der JPG-Export.
import { current, options, inkColor } from './schreiben.js';
import { setSetting } from './storage.js';
import { layout } from './layout.js';
import { drawPage } from './render.js';
import { paperShapes, paperLines, HEFT } from './paper.js';
import { homography, project, rng } from './foto-math.js';

const BASE = 'schnappschuss/fotos/';
const SHEET = { w: 210, h: 297 };                 // A4 in mm, wie in „Schreiben“
const TEXT_W = 1200, TEXT_H = 1697;              // Ebenen in px (A4 bei 1200 px Breite)
const BLATT = [[0, 0], [SHEET.w, 0], [SHEET.w, SHEET.h], [0, SHEET.h]];
const SAMPLE = 'Hallo! So sieht dein Text auf einem Foto aus.';
const MIN = 0.08;                                // kleinster Zuschnitt, Anteil der Seite
const S = 3;                                     // Supersampling je Achse: S×S Proben je Bildpunkt
const LINIE_DICK = 0.5;                          // mm, sonst werden Linien beim Einpassen gestrichelt

const $ = id => document.getElementById(id);

// Das Schulheft-Blatt ist kein Foto, sondern wird nach dem Vorbild gezeichnet (scharf in jeder Größe):
// hellgraues Papier, Linien im Abstand HEFT.step, links und rechts je eine dunklere Randlinie, oben die freie Kopfzeile.
const HEFT_ID = 'heft';
function heftBlatt(pxProMm) {
  const c = document.createElement('canvas');
  c.width = Math.round(SHEET.w * pxProMm); c.height = Math.round(SHEET.h * pxProMm);
  const ctx = c.getContext('2d');
  ctx.scale(pxProMm, pxProMm);
  ctx.fillStyle = '#f6f6f6'; ctx.fillRect(0, 0, SHEET.w, SHEET.h);
  const dick = Math.max(0.2, 1.2 / pxProMm);
  ctx.fillStyle = '#d1d1d1';
  for (let y = HEFT.first; y < SHEET.h - 4; y += HEFT.step) ctx.fillRect(0, y - dick / 2, SHEET.w, dick);
  ctx.fillStyle = '#9e9e9e';
  for (const x of [HEFT.left, HEFT.right]) ctx.fillRect(x - dick / 2, 0, dick, SHEET.h);
  return c;
}

// Eine Ebene (Striche oder Linien) in ihrer Farbe auf die A4-Fläche zeichnen
function ebene(zeichnen) {
  const c = document.createElement('canvas');
  c.width = TEXT_W; c.height = TEXT_H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(TEXT_W / SHEET.w, 0, 0, TEXT_H / SHEET.h, 0, 0);
  zeichnen(ctx);
  return ctx.getImageData(0, 0, TEXT_W, TEXT_H).data;
}

// Linien, Karos oder Punkte des Papiers (mm). Mindestens LINIE_DICK dick.
function linienEbene(kind, farbe) {
  const s = paperShapes(kind, 'weiss', SHEET.w, SHEET.h);
  return ebene(ctx => {
    ctx.fillStyle = farbe;
    for (const [x, y, w, h] of s.rects) {
      const bw = Math.max(w, LINIE_DICK), bh = Math.max(h, LINIE_DICK);
      ctx.fillRect(x - (bw - w) / 2, y - (bh - h) / 2, bw, bh);
    }
    ctx.beginPath();
    for (const [x, y, r] of s.dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 2 * Math.PI); }
    ctx.fill();
  });
}

// Eine Ebene über das Foto legen wie Tinte auf Papier (Multiplikation mit ihrer Farbe).
// Supersampling gegen Treppen und Lücken: S×S Proben je Bildpunkt, gemittelt.
function legen(d, W, toSheet, box, ebeneData) {
  const [x0, x1, y0, y1] = box, n = S * S;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let kr = 0, kg = 0, kb = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const [u, v] = project(toSheet, x + (sx + 0.5) / S, y + (sy + 0.5) / S);
      if (u < 0 || v < 0 || u > SHEET.w || v > SHEET.h) continue;
      const tx = Math.min(TEXT_W - 1, Math.floor(u * TEXT_W / SHEET.w));
      const ty = Math.min(TEXT_H - 1, Math.floor(v * TEXT_H / SHEET.h));
      const j = (ty * TEXT_W + tx) * 4, a = ebeneData[j + 3] / 255;
      if (!a) continue;
      kr += a * (1 - ebeneData[j] / 255);
      kg += a * (1 - ebeneData[j + 1] / 255);
      kb += a * (1 - ebeneData[j + 2] / 255);
    }
    if (!kr && !kg && !kb) continue;
    const i = (y * W + x) * 4;
    d[i] *= 1 - kr / n;
    d[i + 1] *= 1 - kg / n;
    d[i + 2] *= 1 - kb / n;
  }
}

// Ebenen perspektivisch auf das Blatt legen, dann Licht, Farbstich und Rauschen über das ganze Foto
function zusammensetzen(img, quad, schichten, seedValue, flach) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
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
  for (const e of schichten) legen(d, W, toSheet, box, e);

  // Licht: zum Rand hin dunkler. Farbstich: etwas wärmer. Rauschen: wie beim Sensor.
  const r = rng(seedValue), cx = W / 2, cy = H / 2, rmax2 = cx * cx + cy * cy;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let shade = 1 - 0.12 * (((x - cx) ** 2 + (y - cy) ** 2) / rmax2);
    // Flaches Blatt: Licht von links oben und ein weicher Schatten am Rand, sonst wirkt es wie eine Vorlage
    if (flach) shade = 1.03 - 0.05 * (x / W + y / H) / 2 - 0.04 * (((x - cx) ** 2 + (y - cy) ** 2) / rmax2) - 0.06 * (1 - Math.min(1, Math.min(x, W - x, y, H - y) / (0.03 * W)));
    const n = (r() - 0.5) * 14;
    const warm = flach ? 0.99 : 0.95; // das flache Blatt bleibt fast neutral grau
    d[i] = d[i] * shade * 1.02 + n;
    d[i + 1] = d[i + 1] * shade + n;
    d[i + 2] = d[i + 2] * shade * warm + n;
  }
  ctx.putImageData(px, 0, 0);
  return out;
}

// profile: die Schrift aus „Schreiben“ (wird beim Wechsel in place ersetzt); schreiben: für den gemeinsamen Zufall
export function initSchnappschuss(profile, schreiben) {
  const view = $('view-schnappschuss');
  const el = {
    text: $('snap-text'), fotos: $('snap-fotos'), thumb: $('bg-thumb'), farbe: $('snap-linienfarbe'),
    hinweis: $('snap-hinweis'), bildbox: $('snap-bildbox'), vorschau: $('snap-vorschau'),
    rahmen: $('snap-rahmen'), laden: $('snap-laden'),
  };
  let quads = null, fotoId = null, job = 0, timer = null, letztes = null, gestartet = false, veraltet = true;
  let zuschnitt = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const images = new Map();
  let heftCanvas = null, fotoIds = [];

  function bild(id) {
    if (id === HEFT_ID) return Promise.resolve(heftCanvas ??= heftBlatt(7.5));
    if (!images.has(id)) images.set(id, new Promise((ok, fail) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => { images.delete(id); fail(new Error('Das Foto konnte nicht geladen werden.')); };
      img.src = `${BASE}foto-${id}.jpg`;
    }));
    return images.get(id);
  }

  // Rechnet nur, wenn der Reiter sichtbar ist; sonst beim nächsten Anzeigen
  async function render() {
    if (view.hidden || !quads || fotoId == null) { veraltet = true; return; }
    veraltet = false;
    const mein = ++job;
    el.bildbox.classList.add('laedt');
    try {
      const img = await bild(fotoId);
      if (mein !== job) return;
      if (!profile.glyphs) { el.hinweis.textContent = 'Die Schrift wird noch geladen …'; el.bildbox.classList.remove('laedt'); return; }
      const s = current(), seed = schreiben.getSeed(), heft = fotoId === HEFT_ID;
      // Auf dem Schulheft stehen die Zeilen immer auf den Linien des Blatts, zwischen den Randlinien
      const o = heft ? { ...options(s), paper: 'schulheft', ...paperLines('schulheft'), margin: Math.min(+s.margin, 12) } : options(s);
      const text = el.text.value.trim() ? el.text.value : SAMPLE;
      const res = layout(text, profile, o, seed);
      const page = res.pages[0];
      if (!page) { el.hinweis.textContent = 'Kein Text zum Anzeigen.'; el.laden.disabled = true; el.bildbox.classList.remove('laedt'); return; }
      const schichten = [];
      if (!heft && o.paper !== 'blanko') schichten.push(linienEbene(o.paper, el.farbe.value));
      schichten.push(ebene(ctx => drawPage(ctx, page, inkColor(s), o.penSize, o.pen)));
      letztes = zusammensetzen(img, quads[fotoId], schichten, seed, heft);
      zeigeVorschau();
      if (mein === job) zeigeNeu();
      el.laden.disabled = false;
      const fehlt = [...new Set((res.missing || []).filter(c => c !== ' '))];
      const hinweise = [];
      if (res.pages.length > 1) hinweise.push('Der Text passt nicht auf ein Blatt: gezeigt wird die erste Seite.');
      if (fehlt.length) hinweise.push('Noch nicht aufgenommen: ' + fehlt.join(' '));
      el.hinweis.textContent = hinweise.join(' ');
    } catch (e) {
      el.bildbox.classList.remove('laedt');
      if (mein === job) el.hinweis.textContent = e.message;
    }
  }

  // Standard: das zugeschnittene Blatt. „Zuschnitt ändern“: ganzes Foto mit Rahmen zum Anpassen.
  let bearbeiten = false;
  function zeigeVorschau() {
    if (!letztes) return;
    const src = bearbeiten ? letztes : zugeschnitten(letztes);
    el.vorschau.width = src.width; el.vorschau.height = src.height;
    el.vorschau.getContext('2d').drawImage(src, 0, 0);
    el.rahmen.hidden = !bearbeiten;
    rahmenZeigen();
  }
  const zuschnittBtn = $('snap-ganz');
  zuschnittBtn.addEventListener('click', () => {
    bearbeiten = !bearbeiten;
    zuschnittBtn.textContent = bearbeiten ? 'Fertig' : 'Zuschnitt ändern';
    $('snap-hilfe').textContent = bearbeiten ? 'Rahmen verschieben oder Ecken ziehen' : 'Blatt ist zugeschnitten';
    zeigeVorschau();
  });

  // Kurze Rückmeldung, wenn ein neues Bild steht: Blitz und Scharfstellen (nach dem Ende entfernt)
  function zeigeNeu() {
    el.bildbox.classList.remove('laedt', 'neu');
    void el.bildbox.offsetWidth; // Neustart der Animation erzwingen
    el.bildbox.classList.add('neu');
  }
  el.vorschau.addEventListener('animationend', () => el.bildbox.classList.remove('neu'));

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
    // Am Rand anhalten, damit der Rahmen das Bild nicht verlässt
    const dx = Math.min(Math.max((e.clientX - verschieben.x) / r.width, -s.x0), 1 - s.x1);
    const dy = Math.min(Math.max((e.clientY - verschieben.y) / r.height, -s.y0), 1 - s.y1);
    zuschnitt = { x0: s.x0 + dx, x1: s.x1 + dx, y0: s.y0 + dy, y1: s.y1 + dy };
    rahmenZeigen();
  });
  const endeVerschieben = () => { verschieben = null; };
  el.rahmen.addEventListener('pointerup', endeVerschieben);
  el.rahmen.addEventListener('pointercancel', endeVerschieben);

  // Hintergrund: Auswahl im Menü der Leiste, die Vorschau im Knopf zeigt das gewählte Foto
  // Standard-Zuschnitt: das Blatt mit einem schmalen Rand, der Hintergrund bleibt nur angedeutet
  const RAND = 0.015;
  let heftThumb = null;
  const thumbSrc = id => id === HEFT_ID ? (heftThumb ??= heftBlatt(1).toDataURL('image/png')) : `${BASE}foto-${id}.jpg`;
  async function fotoWaehlen(id, vonNutzer = false) {
    fotoId = id;
    // Wer das Schulheft anklickt, bekommt auch das Papier „Schulheft“ (Menü und Blatt zeigen dasselbe); der Start ändert nichts
    if (vonNutzer && id === HEFT_ID && current().paper !== 'schulheft') { setSetting('paper', 'schulheft'); schreiben.sync(); }
    el.thumb.src = thumbSrc(id);
    for (const b of el.fotos.children) b.setAttribute('aria-pressed', String(b.dataset.id === String(id)));
    const img = await bild(id);
    if (fotoId !== id) return; // inzwischen ein anderes Foto gewählt
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const xs = quads[id].map(p => p[0] / iw), ys = quads[id].map(p => p[1] / ih);
    zuschnitt = {
      x0: Math.max(0, Math.min(...xs) - RAND), x1: Math.min(1, Math.max(...xs) + RAND),
      y0: Math.max(0, Math.min(...ys) - RAND), y1: Math.min(1, Math.max(...ys) + RAND),
    };
    rahmenZeigen();
    render();
  }

  function fotosZeigen(ids) {
    el.fotos.replaceChildren(...ids.map((id, n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'snap-thumb';
      b.dataset.id = id;
      const img = document.createElement('img');
      img.src = thumbSrc(id);
      img.alt = id === HEFT_ID ? 'Hintergrund Schulheft' : `Hintergrund ${n}`;
      img.loading = 'lazy';
      b.append(img);
      b.addEventListener('click', () => fotoWaehlen(id, true));
      return b;
    }));
  }

  // Erst laden, wenn der Reiter zum ersten Mal sichtbar wird, damit die Startseite schnell bleibt
  async function start() {
    gestartet = true;
    try {
      quads = await (await fetch(`${BASE}fotos.json`)).json();
    } catch {
      el.hinweis.textContent = 'Die Fotos konnten nicht geladen werden.';
      return;
    }
    const ids = Object.keys(quads).map(Number);
    fotoIds = ids;
    const heft = await bild(HEFT_ID);
    quads[HEFT_ID] = [[0, 0], [heft.width, 0], [heft.width, heft.height], [0, heft.height]];
    ids.unshift(HEFT_ID);
    fotosZeigen(ids);
    rahmenZeigen();
    fotoWaehlen(ids[0]);
  }

  // Jede Änderung in der Leiste (Stil, Tinte, Stift, Papier, Regler) zeichnet neu, ebenso „Neu mischen“
  window.addEventListener('setting-changed', e => {
    // Anderes Papier gewählt, während das Schulheft-Blatt steht: auf das erste Foto wechseln, die Linien kommen dann aus dem Papier
    if (e.detail === 'paper' && fotoId === HEFT_ID && current().paper !== 'schulheft' && fotoIds.length) fotoWaehlen(fotoIds[0]);
    else render();
  });
  $('reroll').addEventListener('click', render); // nach dem Handler von „Schreiben“, der den Zufall neu setzt
  el.farbe.addEventListener('change', render);
  el.text.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 300); });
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

  new MutationObserver(() => {
    if (view.hidden) return;
    if (!gestartet) start(); else if (veraltet) render();
  }).observe(view, { attributes: true, attributeFilter: ['hidden'] });
  if (!view.hidden) start();

  return { render };
}
