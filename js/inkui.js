// Eigene Striche mit Werkzeugleiste (Auswählen, [Textfeld], Stift, Radierer, Rückgängig) – gemeinsam für „Ausfüllen“ und „Schreiben“.
// Datenmodell, Radieren und Rückgängig-Stapel stehen in js/striche.js; hier nur Leiste, Eingabe, Zeichnen und Speichern.
import { attachPen, nonPenAllowed } from './pen.js';
import { PENS, PEN_SIZE, penColor } from './ink.js';
import { drawPage } from './render.js';
import { saveKey } from './storage.js';
import { current, options, INKS } from './schreiben.js';
import { hueColor, RANGES, toPercent, fromPercent } from './stil.js';
import { makeStroke, cleanStrokes, eraseWhole, erasePrecise, eraseText, history, toItems } from './striche.js';

const TOOLS = {
  auswahl: ['Auswählen', 'i-pointer'],
  textfeld: ['Textfeld aufziehen', 'i-plus'],
  stift: ['Stift', 'i-edit'],
  radierer: ['Radierer', 'i-eraser'],
};
const OPTS = new Set(['stift', 'radierer']); // Werkzeuge mit Popover: zweiter Tipp aufs aktive Werkzeug öffnet es
const PEN_ICONS = { kugel: 'i-pen-kugel', fueller: 'i-nib', bleistift: 'i-pen-blei', filz: 'i-pen-filz' };
const COLORS = [['#1b1b1b', 'Schwarz'], ['#6b6b6b', 'Grau'], ['#1f4fbf', 'Blau'], ['#162a66', 'Dunkelblau'],
  ['#c0281b', 'Rot'], ['#1d7a46', 'Grün'], ['#d9730d', 'Orange'], ['#6a3fb5', 'Lila']];
const HEX = /^#[0-9a-f]{6}$/i;
let seq = 0; // eindeutige IDs, die Leiste gibt es in „Schreiben“ und „Ausfüllen“
const readPref = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const writePref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* nur Komfort */ } };
const icon = id => `<svg class="icon" aria-hidden="true"><use href="#${id}"/></svg>`;
const mmText = v => `${String(v).replace('.', ',')} mm`;

// Aussehen der eigenen Striche: eigene Einstellungen der Leiste, getrennt von der Schrift (die stellt man links ein).
// Beim allerersten Mal übernimmt die Leiste Stift, Farbe und Dicke der Schrift. Gemeinsam für „Schreiben“ und „Ausfüllen“.
let LOOK = null;
function look() {
  if (LOOK) return LOOK;
  const s = current();
  let recent = [];
  try { recent = JSON.parse(readPref('stift-eigene', '[]')).filter(c => HEX.test(c)).slice(0, 3); } catch { /* leer lassen */ }
  const pen = readPref('stift-art', ''), color = readPref('stift-farbe', ''), weight = +readPref('stift-dicke', '');
  LOOK = {
    pen: PENS[pen] ? pen : options(s).pen,
    color: HEX.test(color) ? color : (s.ink === 'eigen' ? hueColor(+s.inkHue || 0) : (INKS[s.ink] || INKS.schwarz).color),
    weight: weight >= 40 && weight <= 250 ? weight : (+s.weight || 100),
    recent,
  };
  return LOOK;
}
function setInkLook(key, value) {
  const L = look();
  L[key] = value;
  if (key === 'color' && !COLORS.some(([c]) => c === value)) { // eigene Farbe vorn in die Liste der letzten drei
    L.recent = [value, ...L.recent.filter(c => c !== value)].slice(0, 3);
    writePref('stift-eigene', JSON.stringify(L.recent));
  }
  writePref({ pen: 'stift-art', color: 'stift-farbe', weight: 'stift-dicke' }[key], value);
  window.dispatchEvent(new Event('ink-look'));
}

// host: leerer Platz für die Leiste · stage: Element mit den Seiten (bekommt die Klassen inking/erasing/finger)
// tools: Werkzeuge in der Reihenfolge der Leiste · storageKey: Schlüssel in IndexedDB · active(): darf Strg+Z wirken?
// pageSize(i): [Breite, Höhe] in mm · redraw(i, rect): Seite neu zeichnen (ohne i: alle; rect [x0, y0, x1, y1] in mm: nur dieser
// Ausschnitt hat sich geändert, darf ignoriert werden) · pageCanvas(i): gezeichnete Seite oder null
// onTool(werkzeug): nach jedem Wechsel
// text(i): { items, size } der DeineSchrift-Schrift auf Seite i – nur wo sie radierbar sein soll (sonst weglassen)
export function initInk({ host, stage, tools, storageKey, active, pageSize, redraw, pageCanvas, onTool = () => {}, text = null }) {
  let strokes = [], tool = 'auswahl', penBusy = false, erasing = null, open = false;
  const uid = `ink${++seq}`;
  let eraseMode = readPref('radierer-art', 'genau'), eraseR = Math.min(8, Math.max(1, +readPref('radierer-mm', '2.5') || 2.5));
  const undo = history(strokes);
  const inks = new Map(); // Seite → Zeichenfläche

  // ---------- Leiste ----------
  host.innerHTML = `<div class="ink-bar" role="toolbar" aria-label="Werkzeuge">
    <div class="ink-group">
      ${tools.map(t => `<button type="button" data-tool="${t}" aria-pressed="${t === tool}" aria-label="${TOOLS[t][0]}"${OPTS.has(t)
        ? ` aria-controls="${uid}-${t}" title="${TOOLS[t][0]} (erneut tippen für Optionen)"` : ` title="${TOOLS[t][0]}"`}>${icon(TOOLS[t][1])}${t === 'stift' ? '<i class="ink-cur" aria-hidden="true"></i>' : ''}</button>`).join('')}
      <span class="lb-sep" aria-hidden="true"></span>
      <button type="button" data-act="undo" aria-label="Rückgängig" title="Rückgängig (Strg+Z)" disabled>${icon('i-undo')}</button>
      <button type="button" data-act="redo" aria-label="Wiederholen" title="Wiederholen (Strg+Umschalt+Z)" disabled>${icon('i-redo')}</button>
    </div>
    <div class="ink-opts" id="${uid}-stift" data-opts="stift" role="group" aria-label="Stift-Optionen" hidden>
      <div data-view="main">
        <button type="button" class="ink-penrow" data-act="pens"><span class="ink-penicon"></span><span class="ink-penname"></span>${icon('i-right')}</button>
        <p class="ink-lab" id="${uid}-farbe">Farbe</p>
        <div class="ink-swatches" role="group" aria-labelledby="${uid}-farbe"></div>
        <label class="ink-lab" for="${uid}-dicke">Dicke</label>
        <div class="style-slider ink-slider">
          <svg class="ink-prev" viewBox="0 0 34 20" aria-hidden="true"><path d="M2 14C10 4 22 18 32 6"/></svg>
          <input type="range" id="${uid}-dicke" min="0" max="100" step="1">
          <output for="${uid}-dicke"></output>
        </div>
      </div>
      <div data-view="pens" hidden>
        <button type="button" class="ink-back" data-act="back">${icon('i-left')}Stiftart</button>
        <div class="ink-tiles" role="group" aria-label="Stiftart">
          ${Object.entries(PENS).map(([k, p]) => `<button type="button" data-pen="${k}">${icon(PEN_ICONS[k])}<span>${p.label.replace('Kugelschreiber', 'Kugel­schreiber')}</span></button>`).join('')}
        </div>
      </div>
    </div>
    <div class="ink-opts" id="${uid}-radierer" data-opts="radierer" role="group" aria-label="Radierer-Optionen" hidden>
      <div class="ink-seg" role="group" aria-label="Radierer-Art">
        <button type="button" data-mode="genau">Genau</button><button type="button" data-mode="ganz">Ganze Striche</button>
      </div>
      <label class="ink-lab" for="${uid}-groesse">Größe</label>
      <div class="style-slider ink-slider">
        <span class="ink-ringprev" aria-hidden="true"></span>
        <input type="range" id="${uid}-groesse" min="1" max="8" step="0.5">
        <output for="${uid}-groesse"></output>
      </div>
    </div>
  </div>`;
  const bar = host.firstElementChild, q = s => bar.querySelector(s);
  const toolBtns = [...bar.querySelectorAll('[data-tool]')], undoBtn = q('[data-act="undo"]'), redoBtn = q('[data-act="redo"]');
  const penOpts = q('[data-opts="stift"]'), mainView = q('[data-view="main"]'), pensView = q('[data-view="pens"]');
  const penRow = q('[data-act="pens"]'), swatches = q('.ink-swatches'), weightIn = q(`#${uid}-dicke`), sizeIn = q(`#${uid}-groesse`);

  // Stiftart: Zeile mit dem aktuellen Stift, Tipp öffnet die Auswahl als Symbole
  const showPens = on => {
    mainView.hidden = on;
    pensView.hidden = !on;
    (on ? q(`[data-pen="${look().pen}"]`) : penRow).focus();
  };
  penRow.addEventListener('click', () => showPens(true));
  q('[data-act="back"]').addEventListener('click', () => showPens(false));
  for (const b of pensView.querySelectorAll('[data-pen]')) b.addEventListener('click', () => { setInkLook('pen', b.dataset.pen); showPens(false); });

  // Farben: feste, die letzten drei eigenen und der Farbwähler des Geräts
  function buildSwatches() {
    const L = look(), list = [...COLORS, ...L.recent.filter(c => !COLORS.some(([x]) => x === c)).map(c => [c, 'Eigene Farbe'])];
    swatches.innerHTML = list.map(([c, label]) =>
      `<button type="button" class="swatch ink-swatch" data-color="${c}" style="--c:${c}" aria-label="${label}" title="${label}" aria-pressed="${c === L.color}"></button>`).join('') +
      `<label class="swatch ink-swatch ink-custom" title="Eigene Farbe wählen"><input type="color" value="${L.color}" aria-label="Eigene Farbe wählen"></label>`;
  }
  swatches.addEventListener('click', e => { const b = e.target.closest('[data-color]'); if (b) setInkLook('color', b.dataset.color); });
  swatches.addEventListener('change', e => { if (HEX.test(e.target.value)) setInkLook('color', e.target.value.toLowerCase()); });
  weightIn.addEventListener('input', () => setInkLook('weight', fromPercent(+weightIn.value, RANGES.weight)));

  for (const b of bar.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { eraseMode = b.dataset.mode; writePref('radierer-art', eraseMode); syncBar(); });
  sizeIn.addEventListener('input', () => { eraseR = +sizeIn.value; writePref('radierer-mm', eraseR); syncBar(); });

  function syncBar() {
    const L = look(), shown = penColor(L.color, L.pen);
    q('.ink-penicon').innerHTML = icon(PEN_ICONS[L.pen]);
    q('.ink-penname').textContent = PENS[L.pen].label;
    penRow.setAttribute('aria-label', `Stiftart: ${PENS[L.pen].label}, ändern`);
    for (const b of pensView.querySelectorAll('[data-pen]')) b.setAttribute('aria-pressed', b.dataset.pen === L.pen);
    if (!swatches.contains(document.activeElement) || !swatches.querySelector(`[data-color="${L.color}"]`)) buildSwatches();
    else for (const b of swatches.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', b.dataset.color === L.color);
    const shownWeight = toPercent(L.weight, RANGES.weight);
    weightIn.value = shownWeight;
    weightIn.setAttribute('aria-valuetext', `${shownWeight} %`);
    weightIn.nextElementSibling.textContent = `${shownWeight} %`;
    const prev = q('.ink-prev');
    prev.style.color = shown;
    prev.style.setProperty('--w', `${(0.5 + 2.2 * L.weight / 100 * PENS[L.pen].size).toFixed(2)}px`);
    for (const b of bar.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === eraseMode);
    sizeIn.value = eraseR;
    sizeIn.setAttribute('aria-valuetext', mmText(eraseR));
    sizeIn.nextElementSibling.textContent = mmText(eraseR);
    q('.ink-ringprev').style.setProperty('--d', `${Math.round(6 + eraseR * 2.4)}px`);
    q('.ink-cur')?.style.setProperty('--c', shown); // Punkt am Stift = aktuelle Farbe
  }
  const syncFinger = () => stage.classList.toggle('finger', nonPenAllowed()); // darf der Finger schreiben, scrollt er dort nicht
  const syncUndo = () => { undoBtn.disabled = !undo.canUndo(); redoBtn.disabled = !undo.canRedo(); };

  function setTool(t) {
    tool = t;
    for (const b of toolBtns) b.setAttribute('aria-pressed', b.dataset.tool === t);
    open = false;
    syncOpen();
    stage.classList.toggle('inking', t === 'stift' || t === 'radierer');
    stage.classList.toggle('erasing', t === 'radierer');
    if (t !== 'radierer') ring.hidden = true;
    syncFinger();
    onTool(t);
  }
  // Popover mit den Optionen des aktiven Werkzeugs; der Pfeil zeigt auf dessen Knopf
  function syncOpen() {
    if (!open) { mainView.hidden = false; pensView.hidden = true; } // nächstes Öffnen beginnt wieder vorn
    for (const o of bar.querySelectorAll('[data-opts]')) {
      o.hidden = !(open && o.dataset.opts === tool);
      if (o.hidden) continue;
      const b = q(`[data-tool="${tool}"]`).getBoundingClientRect(), r = o.getBoundingClientRect();
      o.style.setProperty('--ax', `${b.left + b.width / 2 - r.left}px`);
    }
    for (const b of toolBtns) {
      if (!OPTS.has(b.dataset.tool)) continue;
      if (b.dataset.tool === tool) b.setAttribute('aria-expanded', open); else b.removeAttribute('aria-expanded');
    }
  }
  function close(focus) {
    if (!open) return;
    open = false;
    syncOpen();
    if (focus) q(`[data-tool="${tool}"]`).focus();
  }
  for (const b of toolBtns) b.addEventListener('click', () => {
    if (b.dataset.tool === tool && OPTS.has(tool)) { open = !open; syncOpen(); } else setTool(b.dataset.tool);
  });
  // Tipp außerhalb schließt, ohne ihn abzufangen: ein Strich auf dem Blatt beginnt sofort
  document.addEventListener('pointerdown', e => { if (open && !bar.contains(e.target)) close(false); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open && !document.querySelector('[aria-modal="true"]')) { e.preventDefault(); close(bar.contains(document.activeElement) || document.activeElement === document.body); } });

  // ---------- Striche: Stand, Speichern, Rückgängig ----------
  let saveTimer;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveKey(storageKey, strokes).catch(() => {}), 300); };
  // page: nur diese Seite neu zeichnen; false: gar nicht (steht schon da)
  function set(next, step = true, page) {
    strokes = next;
    if (step) undo.push(next);
    save();
    syncUndo();
    if (page !== false) redraw(page);
  }
  const undoStep = () => { const s = undo.undo(); if (s) set(s, false); };
  const redoStep = () => { const s = undo.redo(); if (s) set(s, false); };
  undoBtn.addEventListener('click', undoStep);
  redoBtn.addEventListener('click', redoStep);
  // Neuer Grundstand ohne Rückgängig-Schritte (Laden, neues Blatt); gespeichert wird nur auf Wunsch
  function reset(list, { store = false } = {}) {
    strokes = list;
    undo.reset(list);
    if (store) save();
    syncUndo();
    redraw();
  }

  // ---------- Zeichnen ----------
  // Aussehen kommt aus denselben Einstellungen wie die Schrift und wird beim Zeichnen am Strich festgehalten
  const strokeLook = () => {
    const L = look();
    return { pen: L.pen, color: penColor(L.color, L.pen), w: PEN_SIZE * L.weight / 100 * options().xHeight };
  };
  // Zeichenfläche für den laufenden Strich: bleibt beim Schreiben angelegt (neu anlegen kostet auf dem iPad jedes Mal
  // einen Ruckler) und wird nur dort geleert, wo der letzte Strich lag. Erst nach einer Pause wird der Speicher frei.
  const live = new WeakMap(); // Zeichenfläche → { box: [x, y, w, h] in Pixeln, free: Timer }
  function clearInk(c) {
    const st = live.get(c);
    if (!st) return;
    if (st.box) c.getContext('2d').clearRect(...st.box);
    st.box = null;
    clearTimeout(st.free);
    st.free = setTimeout(() => { if (!penBusy && !st.box) { c.width = 0; live.delete(c); } }, 4000);
  }
  function drawLive(c, i, pts) {
    penBusy = true;
    const dpr = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    let st = live.get(c);
    if (!st || c.width !== w || c.height !== h) { c.width = w; c.height = h; st = { box: null, free: 0 }; live.set(c, st); }
    clearTimeout(st.free);
    const ctx = c.getContext('2d'), k = w / pageSize(i)[0], look = strokeLook();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (st.box) ctx.clearRect(...st.box);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const pad = 2 * look.w * PENS[look.pen].size + 1; // Strichbreite und Enden in mm
    st.box = [Math.floor((x0 - pad) * k), Math.floor((y0 - pad) * k), Math.ceil((x1 - x0 + 2 * pad) * k) + 1, Math.ceil((y1 - y0 + 2 * pad) * k) + 1];
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPage(ctx, { items: [{ x: 0, y: 0, s: 1, strokes: [pts], color: look.color, pen: look.pen, size: look.w }] });
  }
  function addStroke(i, pts) {
    penBusy = false;
    syncFinger(); // nach dem ersten Pencil-Strich scrollt der Finger wieder
    if (!pts.length) return;
    const st = makeStroke(i, pts, strokeLook()), pc = pageCanvas(i);
    // Sofort auf die Seite malen: das Neuzeichnen der ganzen Seite kommt erst später, und der nächste Strich leert die Zeichenfläche
    // Danach muss nichts neu gezeichnet werden: kein Ruckler nach jedem Strich
    const onPage = !!pc?.width;
    if (onPage) draw(pc.getContext('2d'), pc.width / pageSize(i)[0], i, [st]);
    const c = inks.get(i);
    if (c) clearInk(c);
    set([...strokes, st], true, onPage ? false : i);
  }
  // Radierer: ein Wisch ist ein Rückgängig-Schritt. Eigene Striche je nach Art ganz oder genau,
  // die DeineSchrift-Schrift immer genau: der Wisch wird als Radierstelle festgehalten (js/striche.js)
  function eraseLive(i, pts) {
    erasing ??= { done: 0, base: strokes, mark: text?.(i) ? { id: Math.random().toString(36).slice(2, 10), page: i, erase: true, r: eraseR, pts: [] } : null };
    let next = strokes;
    const fn = eraseMode === 'genau' ? erasePrecise : eraseWhole, from = erasing.done;
    for (; erasing.done < pts.length; erasing.done++) {
      const [x, y] = pts[erasing.done];
      next = fn(next, i, x, y, eraseR);
      erasing.mark?.pts.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    }
    const changed = next !== strokes;
    strokes = next;
    if (!changed && !(erasing.mark && erasing.done > from)) return;
    // Nur der Fleck unter den neuen Radierpunkten ändert sich (ganze Striche können weiter reichen: dann die ganze Seite)
    let rect = null;
    if (eraseMode === 'genau') {
      const pad = eraseR + 3;
      rect = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = Math.max(0, from - 1); k < pts.length; k++) {
        const [x, y] = pts[k];
        rect = [Math.min(rect[0], x - pad), Math.min(rect[1], y - pad), Math.max(rect[2], x + pad), Math.max(rect[3], y + pad)];
      }
    }
    redraw(i, rect);
  }
  function eraseEnd(i, pts) {
    eraseLive(i, pts); // kurzes Tippen: attachPen meldet dann nur das Ende
    syncFinger();
    const { base, mark } = erasing;
    erasing = null;
    const t = mark && text(i);
    // Radierstelle nur behalten, wenn sie Schrift trifft: sonst entstünde ein leerer Rückgängig-Schritt
    const next = t && eraseText(t.items, [mark], t.size) !== t.items ? [...strokes, mark] : strokes;
    if (next !== base) set(next, true, i); else if (mark) redraw(i);
  }
  // Radierstellen einer Seite, auch die des gerade laufenden Wischs
  const marks = i => {
    const list = strokes.filter(s => s.erase && s.page === i);
    if (erasing?.mark?.page === i && erasing.mark.pts.length) list.push(erasing.mark);
    return list;
  };

  // Schrift mit Radierstellen je Seite zwischenspeichern: während eines Wischs kommen nur die neuen Punkte dazu,
  // statt jedes Bild alle Stellen gegen alle Buchstaben zu rechnen. Neu gerechnet wird, wenn sich Text, Dicke oder Stellen ändern.
  const textCache = new Map();
  function erasedText(i, items, size) {
    const list = marks(i);
    let c = textCache.get(i);
    const fits = c && c.items === items && c.size === size && c.done.length <= list.length &&
      c.done.every(([m, n], k) => list[k] === m && m.pts.length >= n);
    if (!fits) c = { items, size, done: [], out: items };
    list.forEach((m, k) => {
      const n = c.done[k]?.[1] ?? 0;
      if (m.pts.length > n) c.out = eraseText(c.out, [{ r: m.r, pts: m.pts.slice(n) }], size);
      c.done[k] = [m, m.pts.length];
    });
    textCache.set(i, c);
    return c.out;
  }

  // Vorschau des Radierers: Kreis in Radierer-Größe folgt Stift oder Maus
  const ring = document.createElement('div');
  ring.className = 'ink-ring';
  ring.hidden = true;

  let ringAt = null, ringRaf = 0;
  function placeRing() {
    ringRaf = 0;
    if (!ringAt || tool !== 'radierer') return;
    const { x, y, c, wrap, i } = ringAt, r = c.getBoundingClientRect(), d = 2 * eraseR * c.clientWidth / pageSize(i)[0];
    if (ring.parentNode !== wrap) wrap.append(ring);
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate3d(${x - r.left - d / 2}px, ${y - r.top - d / 2}px, 0)`;
    ring.hidden = false;
  }

  // Zeichenfläche über eine Seite legen; nimmt nur bei Stift oder Radierer Eingaben an (CSS .inking)
  function attach(i, wrap) {
    const c = document.createElement('canvas');
    c.className = 'ink-layer';
    c.setAttribute('aria-hidden', 'true');
    wrap.append(c);
    inks.set(i, c);
    // Der Pencil meldet bis zu 240 Bewegungen pro Sekunde: den Kreis nur einmal pro Bild setzen
    const moveRing = e => {
      if (tool !== 'radierer') return;
      ringAt = { x: e.clientX, y: e.clientY, c, wrap, i };
      ringRaf ||= requestAnimationFrame(placeRing);
    };
    c.addEventListener('pointermove', moveRing);
    c.addEventListener('pointerdown', moveRing);
    c.addEventListener('pointerleave', () => { ring.hidden = true; });
    c.addEventListener('pointerup', e => { if (e.pointerType === 'touch') ring.hidden = true; }); // Finger schwebt nicht
    attachPen(c, {
      unit: () => c.clientWidth / pageSize(i)[0], // Punkte in mm ab der linken oberen Seitenecke
      fingerScroll: true,
      onLive: pts => (tool === 'radierer' ? eraseLive(i, pts) : drawLive(c, i, pts)),
      onStroke: pts => (tool === 'radierer' ? eraseEnd(i, pts) : addStroke(i, pts)),
    });
    return c;
  }
  // Nach dem Neuzeichnen einer Seite (oder wenn sie nicht sichtbar ist): der gerade gezogene Strich steht jetzt darauf
  function done(i) {
    const c = inks.get(i);
    if (c && !penBusy) clearInk(c);
  }
  // Eigene Striche einer Seite in einen Kontext zeichnen (k = Pixel je mm)
  function draw(ctx, k, i, list = strokes) {
    ctx.save();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPage(ctx, { items: toItems(list, i) });
    ctx.restore();
  }

  // ---------- Tastatur ----------
  // Pfeiltasten wandern durch die Leiste; Strg/⌘+Z und Strg/⌘+Umschalt+Z (oder Strg+Y) für die Striche
  bar.addEventListener('keydown', e => {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.target.type === 'range') return; // Regler brauchen die Pfeiltasten selbst
    const list = [...bar.querySelectorAll('button')].filter(b => !b.disabled && b.offsetParent);
    const at = list.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    list[(at + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length].focus();
  });
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || !active() || document.querySelector('[aria-modal="true"]')) return; // hinter einem offenen Dialog nichts ändern
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return; // dort gehört Strg+Z dem Text
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoStep(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redoStep(); }
  });

  syncBar();
  syncUndo();
  window.addEventListener('setting-changed', syncFinger);
  window.addEventListener('ink-look', syncBar);

  return {
    inking: () => tool === 'stift' || tool === 'radierer',
    tool: () => tool,
    setTool,
    strokes: () => strokes,
    set,
    reset,
    load: (raw, pages = Infinity) => reset(cleanStrokes(raw).filter(s => s.page < pages)),
    save,
    attach,
    done,
    draw,
    items: i => toItems(strokes, i),
    eraseText: erasedText, // DeineSchrift-Schrift einer Seite mit Radierstellen
  };
}
