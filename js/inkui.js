// Eigene Striche mit Werkzeugleiste (Auswählen, [Textfeld], Stift, Radierer, Rückgängig) – gemeinsam für „Ausfüllen“ und „Schreiben“.
// Datenmodell, Radieren und Rückgängig-Stapel stehen in js/striche.js; hier nur Leiste, Eingabe, Zeichnen und Speichern.
import { attachPen, nonPenAllowed } from './pen.js';
import { PENS } from './ink.js';
import { drawPage } from './render.js';
import { saveKey } from './storage.js';
import { current, options, inkColor, INKS } from './schreiben.js';
import { makeStroke, cleanStrokes, eraseWhole, erasePrecise, eraseText, history, toItems } from './striche.js';

const TOOLS = {
  auswahl: ['Auswählen', 'i-pointer'],
  textfeld: ['Textfeld aufziehen', 'i-plus'],
  stift: ['Stift', 'i-edit'],
  radierer: ['Radierer', 'i-eraser'],
};
const OPTS = new Set(['stift', 'radierer']); // Werkzeuge mit Popover: zweiter Tipp aufs aktive Werkzeug öffnet es
let seq = 0; // eindeutige IDs, die Leiste gibt es in „Schreiben“ und „Ausfüllen“
const WEIGHTS = [[70, 'Fein'], [100, 'Mittel'], [150, 'Dick']];
const ERASERS = [1, 2.5, 5]; // Radius in mm
const readPref = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const writePref = (k, v) => { try { localStorage.setItem(k, v); } catch { /* nur Komfort */ } };
const icon = id => `<svg class="icon" aria-hidden="true"><use href="#${id}"/></svg>`;

// host: leerer Platz für die Leiste · stage: Element mit den Seiten (bekommt die Klassen inking/erasing/finger)
// tools: Werkzeuge in der Reihenfolge der Leiste · storageKey: Schlüssel in IndexedDB · active(): darf Strg+Z wirken?
// pageSize(i): [Breite, Höhe] in mm · redraw(i): Seite neu zeichnen (ohne i: alle) · pageCanvas(i): gezeichnete Seite oder null
// setLook(key, wert): Stift, Tinte, Dicke über die gemeinsamen Einstellungen · onTool(werkzeug): nach jedem Wechsel
// text(i): { items, size } der DeineSchrift-Schrift auf Seite i – nur wo sie radierbar sein soll (sonst weglassen)
export function initInk({ host, stage, tools, storageKey, active, pageSize, redraw, pageCanvas, setLook, onTool = () => {}, text = null }) {
  let strokes = [], tool = 'auswahl', penBusy = false, erasing = null, open = false;
  const uid = `ink${++seq}`;
  let eraseMode = readPref('radierer-art', 'genau'), eraseR = +readPref('radierer-mm', '2.5') || 2.5;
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
      <div class="ink-group" data-group="pen" role="group" aria-label="Stiftart"></div>
      <span class="lb-sep" aria-hidden="true"></span>
      <div class="ink-group" data-group="ink" role="group" aria-label="Farbe"></div>
      <span class="lb-sep" aria-hidden="true"></span>
      <div class="ink-group" data-group="weight" role="group" aria-label="Dicke"></div>
    </div>
    <div class="ink-opts" id="${uid}-radierer" data-opts="radierer" role="group" aria-label="Radierer-Optionen" hidden>
      <div class="ink-group" data-group="mode" role="group" aria-label="Radierer-Art"></div>
      <span class="lb-sep" aria-hidden="true"></span>
      <div class="ink-group" data-group="size" role="group" aria-label="Radierer-Größe"></div>
    </div>
  </div>`;
  const bar = host.firstElementChild, q = s => bar.querySelector(s);
  const toolBtns = [...bar.querySelectorAll('[data-tool]')], undoBtn = q('[data-act="undo"]'), redoBtn = q('[data-act="redo"]');
  const group = name => q(`[data-group="${name}"]`);

  const chip = (label, data, onClick, aria) => {
    const b = document.createElement('button');
    b.type = 'button';
    Object.assign(b.dataset, data);
    b.innerHTML = label;
    if (aria) { b.setAttribute('aria-label', aria); b.title = aria; }
    b.addEventListener('click', onClick);
    return b;
  };
  for (const [key, p] of Object.entries(PENS)) group('pen').append(chip(p.label, { pen: key }, () => setLook('pen', key)));
  for (const [key, ink] of Object.entries(INKS)) {
    if (key === 'weiss') continue; // weiße Tinte ist auf weißem Papier unsichtbar
    const b = chip('', { ink: key }, () => setLook('ink', key), ink.label);
    b.className = 'swatch ink-swatch';
    b.style.setProperty('--c', ink.color);
    group('ink').append(b);
  }
  for (const [v, label] of WEIGHTS) {
    group('weight').append(chip(`<i class="ink-dot" style="--d:${Math.round(v / 12)}px"></i>`, { weight: v }, () => setLook('weight', v), `Dicke ${label}`));
  }
  for (const [key, label] of [['ganz', 'Ganze Striche'], ['genau', 'Genau']]) {
    group('mode').append(chip(label, { mode: key }, () => { eraseMode = key; writePref('radierer-art', key); syncBar(); }));
  }
  for (const mm of ERASERS) {
    group('size').append(chip(`<i class="ink-dot ring" style="--d:${4 + mm * 3}px"></i>`, { mm },
      () => { eraseR = mm; writePref('radierer-mm', mm); syncBar(); }, `Radierer ${String(mm).replace('.', ',')} mm`));
  }
  function syncBar() {
    const s = current(), o = options(s);
    const press = (name, fn) => { for (const b of group(name).children) b.setAttribute('aria-pressed', fn(b.dataset)); };
    // Stiftdicke ist im Regler stufenlos: die nächstliegende Stufe gilt als gewählt
    const near = WEIGHTS.reduce((a, [v]) => (Math.abs(v - s.weight) < Math.abs(a - s.weight) ? v : a), WEIGHTS[0][0]);
    press('pen', d => d.pen === o.pen);
    press('ink', d => d.ink === s.ink);
    press('weight', d => +d.weight === near);
    press('mode', d => d.mode === eraseMode);
    press('size', d => +d.mm === eraseR);
    q('.ink-cur')?.style.setProperty('--c', inkColor(s)); // Punkt am Stift = aktuelle Farbe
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
  function set(next, step = true) {
    strokes = next;
    if (step) undo.push(next);
    save();
    syncUndo();
    redraw();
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
    const s = current(), o = options(s);
    return { pen: o.pen, color: inkColor(s), w: o.penSize * o.xHeight };
  };
  const clearInk = c => { if (c.width) c.width = 0; }; // gibt auch den Speicher frei
  function drawLive(c, i, pts) {
    penBusy = true;
    const dpr = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d'), k = w / pageSize(i)[0], look = strokeLook();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPage(ctx, { items: [{ x: 0, y: 0, s: 1, strokes: [pts], color: look.color, pen: look.pen, size: look.w }] });
  }
  function addStroke(i, pts) {
    penBusy = false;
    syncFinger(); // nach dem ersten Pencil-Strich scrollt der Finger wieder
    if (!pts.length) return;
    const st = makeStroke(i, pts, strokeLook()), pc = pageCanvas(i);
    // Sofort auf die Seite malen: das Neuzeichnen der ganzen Seite kommt erst später, und der nächste Strich leert die Zeichenfläche
    if (pc?.width) draw(pc.getContext('2d'), pc.width / pageSize(i)[0], i, [st]);
    set([...strokes, st]);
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
    if (next !== strokes) strokes = next;
    if (next !== strokes || (erasing.mark && erasing.done > from)) redraw(i);
  }
  function eraseEnd(i, pts) {
    eraseLive(i, pts); // kurzes Tippen: attachPen meldet dann nur das Ende
    syncFinger();
    const { base, mark } = erasing;
    erasing = null;
    const t = mark && text(i);
    // Radierstelle nur behalten, wenn sie Schrift trifft: sonst entstünde ein leerer Rückgängig-Schritt
    const next = t && eraseText(t.items, [mark], t.size) !== t.items ? [...strokes, mark] : strokes;
    if (next !== base) set(next); else if (mark) redraw(i);
  }
  // Radierstellen einer Seite, auch die des gerade laufenden Wischs
  const marks = i => {
    const list = strokes.filter(s => s.erase && s.page === i);
    if (erasing?.mark?.page === i && erasing.mark.pts.length) list.push(erasing.mark);
    return list;
  };

  // Vorschau des Radierers: Kreis in Radierer-Größe folgt Stift oder Maus
  const ring = document.createElement('div');
  ring.className = 'ink-ring';
  ring.hidden = true;

  // Zeichenfläche über eine Seite legen; nimmt nur bei Stift oder Radierer Eingaben an (CSS .inking)
  function attach(i, wrap) {
    const c = document.createElement('canvas');
    c.className = 'ink-layer';
    c.setAttribute('aria-hidden', 'true');
    wrap.append(c);
    inks.set(i, c);
    const moveRing = e => {
      if (tool !== 'radierer') return;
      const r = c.getBoundingClientRect(), d = 2 * eraseR * c.clientWidth / pageSize(i)[0];
      if (ring.parentNode !== wrap) wrap.append(ring);
      ring.style.width = ring.style.height = `${d}px`;
      ring.style.transform = `translate(${e.clientX - r.left - d / 2}px, ${e.clientY - r.top - d / 2}px)`;
      ring.hidden = false;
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
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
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
  window.addEventListener('setting-changed', () => { syncBar(); syncFinger(); });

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
    eraseText: (i, items, size) => eraseText(items, marks(i), size), // DeineSchrift-Schrift einer Seite mit Radierstellen
  };
}
