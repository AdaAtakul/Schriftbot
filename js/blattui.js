// Modul 4: Arbeitsblatt. PDF oder Foto öffnen, blaue Antworten werden erkannt, vom Blatt entfernt und
// an derselben Stelle in Handschrift gesetzt. Felder lassen sich verschieben, in der Größe ziehen und neu aufziehen.
import { detect, layoutField, eraseBlue, aiFields, findLines, markItems, lineField } from './blatt.js';
import { importFile, toBlob } from './pdfimport.js';
import { current, options, inkColor } from './schreiben.js';
import { drawPage } from './render.js';
import { buildPdf, buildPng, shareFiles } from './export.js';
import { buildGoodnotes } from './goodnotes.js';
import { loadKey, saveKey } from './storage.js';
import { ask, info as showInfo, toast } from './dialog.js';
import { initInk } from './inkui.js';

const MIN_W = 12, MIN_H = 6; // kleinstes Feld in mm
// Seiten werden nur in voller Größe gehalten, solange sie sichtbar sind (KEEP Seiten im Zwischenspeicher);
// im Speicher bleibt sonst nur das PNG je Seite. Darum gehen auch längere PDFs, ohne dass Safari auf dem iPad abstürzt.
const MAX_PAGES = 40;
const KEEP = 4;
const HINT_UP = 6, HINT_H = 7;    // Markierung über der Linie in mm
const linesShown = () => { try { return localStorage.getItem('blatt-linien') !== 'aus'; } catch { return true; } };
const newSeed = () => Math.floor(Math.random() * 2 ** 31);
const uid = () => Math.random().toString(36).slice(2, 10);

export function initBlatt(profile) {
  const $ = id => document.getElementById(id);
  const stage = $('sheet-pages'), statusEl = $('sheet-status'), info = $('sheet-info');
  // Statuszeile; error: rot (Fehler)
  const setStatus = (t, error = false) => { statusEl.textContent = t; statusEl.classList.toggle('error', error && !!t); };
  const editor = $('field-editor'), textEl = $('field-text'), autoEl = $('field-auto');
  const sizeEl = $('field-size'), sizeOut = $('field-size-out');
  const fileInput = $('sheet-file'), shareAgain = $('sheet-share-again');
  const clearBtn = $('sheet-clear'), restoreBtn = $('sheet-restore');

  let sheet = null;   // { name, pages: [{ blob, w, h, dpmm, lines: [{ x, y, w }] }] } – lines: erkannte Schreiblinien in mm
  let fields = [];    // [{ id, page, x, y, w, h, text, auto, xHeight, seed, erase }] in mm (erase in Pixeln)
  let views = [];     // je Seite: { wrap, canvas, overlay }
  const visible = new Set(); // Seiten im (oder nahe am) sichtbaren Bereich
  let inline = null;  // { f, input }: Antwort direkt auf der Linie tippen

  // Seite ohne die blauen Antworten, deren Feld noch existiert – nur die zuletzt gebrauchten KEEP Seiten im Speicher
  const cleanCache = new Map();
  const freeCanvas = c => { c.width = c.height = 0; };
  function keepClean(i, c) {
    cleanCache.delete(i);
    cleanCache.set(i, c);
    for (const [k, old] of cleanCache) {
      if (cleanCache.size <= KEEP) break;
      cleanCache.delete(k);
      freeCanvas(old);
    }
    return c;
  }
  async function cleanOf(i) {
    const c = cleanCache.get(i);
    return c ? keepClean(i, c) : keepClean(i, await compose(i));
  }
  const dropClean = (i = null) => {
    for (const [k, c] of [...cleanCache]) if (i === null || k === i) { cleanCache.delete(k); freeCanvas(c); }
  };
  let selected = null, drawMode = false, pending = null;
  let ink; // Werkzeugleiste und eigene Striche (js/inkui.js), angelegt weiter unten
  let previous = null; // gelöschte Antworten, bis man wieder etwas ändert (wie „Leeren“ im Schreiben-Tab)
  const forgetPrevious = () => { previous = null; restoreBtn.hidden = true; };
  const cache = new Map(); // Layout je Feld (ohne Position) → beim Verschieben nicht neu setzen

  // ---------- Laden & Speichern ----------
  let saveTimer;
  const saveFields = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveKey('blatt-felder', fields).catch(() => {}), 300);
  };

  // Ladezähler: Öffnet man ein neues Blatt, während das gespeicherte noch lädt, gewinnt das neue
  let loadGen = 0;
  async function restore() {
    const my = loadGen;
    try {
      const [s, f, st] = await Promise.all([loadKey('blatt'), loadKey('blatt-felder'), loadKey('blatt-striche')]);
      if (!s?.pages?.length || my !== loadGen) return;
      if (s.pages.some(pg => !pg.blob)) throw new Error('Seiten fehlen im Speicher. Bitte das Blatt neu öffnen.');
      sheet = s;
      fields = f || [];
      ink.load(st, s.pages.length);
      dropClean();
      build(); // die Seiten selbst werden erst gezeichnet, wenn sie sichtbar sind
    } catch (err) {
      setStatus('Gespeichertes Blatt konnte nicht geladen werden: ' + err.message, true);
    }
  }

  // Seite ohne die blauen Antworten der vorhandenen Felder (gelöschtes Feld → blauer Text kommt zurück).
  async function compose(i, sh = sheet, list = fields) {
    const pg = sh.pages[i];
    if (!pg.blob) throw new Error(`Seite ${i + 1} fehlt im Speicher. Bitte das Blatt neu öffnen.`);
    const bmp = await createImageBitmap(pg.blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close?.();
    const erase = list.filter(f => f.page === i && f.erase);
    if (erase.length || !pg.lines) {
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (const f of erase) eraseBlue(img, f.erase);
      if (erase.length) ctx.putImageData(img, 0, 0);
      // Blätter von früher haben noch keine Schreiblinien: beim ersten Zeichnen nachholen und merken
      if (!pg.lines) { pg.lines = findLines(img, canvas.width / pg.w); saveSheetSoon(); }
    }
    return canvas;
  }
  let sheetTimer;
  const saveSheetSoon = () => { clearTimeout(sheetTimer); sheetTimer = setTimeout(() => sheet && saveKey('blatt', sheet).catch(() => {}), 1000); };

  // ---------- Öffnen ----------
  $('sheet-open').addEventListener('click', () => fileInput.click());
  $('sheet-open-empty').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (sheet && !await ask('Das aktuelle Blatt mit seinen Feldern wird ersetzt. Weiter?', { ok: 'Ersetzen' })) return;
    loadGen++; // ein noch laufendes Laden des gespeicherten Blatts verwerfen
    const signal = { aborted: false };
    cancelImport = () => { signal.aborted = true; progress('Wird abgebrochen …'); };
    const name = file.name.replace(/\.[^.]+$/, '');
    let loaded = 0, total = 0, count = 0;
    setImporting(true);
    progress('Öffne die Datei …', 0);
    try {
      // Jede Seite erscheint, sobald sie gelesen ist; man kann sie schon ausfüllen, während der Rest lädt
      total = await importFile(file, async ({ canvas, w, h, dpmm, items, index, count: n }) => {
        count = n;
        progress(`Lese Seite ${index + 1} von ${n} …`, index / n);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const res = detect(img, dpmm, items);
        const cleanImg = { data: res.clean.data, width: canvas.width, height: canvas.height };
        const lines = findLines(cleanImg, dpmm);
        const blob = await toBlob(canvas, 'image/png');
        if (!loaded) startSheet(name); // erst jetzt das alte Blatt ersetzen: bei Fehlern vor Seite 1 bleibt es stehen
        sheet.pages.push({ blob, w, h, dpmm, lines });
        fields.push(...res.fields.map(f => ({ id: uid(), page: index, ...f, auto: true, seed: newSeed() })));
        ctx.putImageData(new ImageData(res.clean.data, canvas.width, canvas.height), 0, 0);
        keepClean(index, canvas);
        addView(index);
        sheetInfo();
        loaded++;
      }, { maxPages: MAX_PAGES, signal });
      progress(null);
      if (!loaded) { setStatus(signal.aborted ? 'Abgebrochen.' : 'Die Datei enthält keine Seiten.', !signal.aborted); return; }
      await saveKey('blatt', sheet);
      saveFields();
      ink.save(); // erst jetzt: bricht das Öffnen ab, bleiben altes Blatt und seine Striche zusammen
      const note = signal.aborted ? ` Abgebrochen: ${loaded} von ${count} Seiten geladen.`
        : total > loaded ? ` (nur die ersten ${loaded} von ${total} Seiten)` : '';
      const empty = fields.filter(f => !f.text).length, free = freeLineCount();
      setStatus((fields.length
        ? `${fields.length} blaue ${fields.length === 1 ? 'Antwort' : 'Antworten'} gefunden und in Handschrift gesetzt.` +
          (empty ? ` ${empty} ohne lesbaren Text (z. B. Foto): Feld antippen und Text eintragen.` : '')
        : free ? 'Tippe eine markierte Linie an und schreib deine Antwort.' : 'Tippe auf die Stelle im Blatt, an die deine Antwort soll.') + note);
    } catch (err) {
      progress(null);
      setStatus('Datei konnte nicht gelesen werden: ' + err.message + (loaded ? ` Die ersten ${loaded} Seiten sind da.` : ''), true);
      if (loaded) { saveKey('blatt', sheet).catch(() => {}); saveFields(); ink.save(); }
      if (!sheet) restore(); // das gespeicherte Blatt wieder zeigen, falls sein Laden abgebrochen wurde
    } finally {
      cancelImport = () => {};
      setImporting(false);
    }
  });

  function setBusy(on) {
    for (const b of document.querySelectorAll('#view-blatt button:not(#sheet-scan-cancel)')) b.disabled = on;
    if (!on) syncClear(); // „Leeren“ bleibt aus, solange kein Feld da ist
  }

  // Beim Öffnen: Bedienung, die das Blatt verändert oder ersetzt, ist aus; Felder bearbeiten geht schon
  function setImporting(on) {
    for (const id of ['sheet-open', 'sheet-open-empty', 'sheet-clear', 'sheet-goodnotes', 'sheet-pdf', 'sheet-png', 'ki-fill']) {
      const b = $(id);
      if (b) b.disabled = on;
    }
    if (!on) syncClear();
  }
  let cancelImport = () => {};
  $('sheet-progress-cancel').addEventListener('click', () => cancelImport());
  // Fortschritt in der Seitenleiste; text null blendet ihn aus
  function progress(text, p) {
    $('sheet-progress').hidden = text === null;
    if (text === null) return;
    $('sheet-progress-text').textContent = text;
    if (p !== undefined) $('sheet-progress-fill').style.width = Math.round(p * 100) + '%';
  }

  // ---------- Ansicht ----------
  // Nur Seiten nahe am sichtbaren Bereich werden gezeichnet; andere geben ihr Bild frei
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const i = +e.target.dataset.page;
      if (e.isIntersecting) { visible.add(i); renderPage(i); }
      else { visible.delete(i); if (views[i]) freeCanvas(views[i].canvas); }
    }
  }, { root: stage, rootMargin: '50% 0px' });

  function addView(i) {
    const pg = sheet.pages[i];
    const wrap = document.createElement('div');
    wrap.className = 'sheet-page';
    wrap.dataset.page = i;
    wrap.style.aspectRatio = `${pg.w} / ${pg.h}`;
    const canvas = document.createElement('canvas');
    const overlay = document.createElement('div');
    overlay.className = 'sheet-overlay';
    overlay.dataset.page = i;
    wrap.append(canvas, overlay);
    ink.attach(i, wrap); // Zeichenfläche für Stift und Radierer
    stage.append(wrap);
    views[i] = { wrap, canvas, overlay };
    io.observe(wrap);
  }
  function clearViews() {
    io.disconnect();
    visible.clear();
    views.forEach(v => freeCanvas(v.canvas));
    views = [];
    stage.replaceChildren();
  }
  function sheetInfo() {
    $('sheet-empty').hidden = true;
    $('view-blatt').classList.add('has-sheet');
    stage.hidden = false;
    info.textContent = `${sheet.name} · ${sheet.pages.length} ${sheet.pages.length === 1 ? 'Seite' : 'Seiten'}`;
    updateStatus();
    syncEditor();
  }
  // Neues Blatt beginnen (beim Öffnen, sobald die erste Seite gelesen ist)
  function startSheet(name) {
    sheet = { name, pages: [] };
    fields = [];
    dropClean();
    cache.clear();
    selected = null;
    inline = null;
    forgetPrevious(); // die gelöschten Antworten gehörten zum alten Blatt
    ink.reset([]); // eigene Striche gehören zum alten Blatt (gespeichert wird zusammen mit dem neuen Blatt)
    clearViews();
  }
  function build() {
    clearViews();
    sheet.pages.forEach((_, i) => addView(i));
    sheetInfo();
  }

  const layoutOf = f => {
    const o = options(current());
    const key = JSON.stringify([f.text, f.w, f.h, f.auto, f.xHeight, f.seed, o]);
    let res = cache.get(f.id);
    if (res?.key !== key) {
      res = { key, ...layoutField({ ...f, x: 0, y: 0 }, profile, o, f.seed) };
      cache.set(f.id, res);
    }
    return res;
  };

  const queued = new Set();
  function renderPage(i) {
    if (queued.has(i)) return;
    queued.add(i);
    requestAnimationFrame(() => { queued.delete(i); drawPageView(i); });
  }
  function renderAll() { sheet?.pages.forEach((_, i) => renderPage(i)); }

  async function drawPageView(i) {
    const v = views[i], pg = sheet?.pages[i];
    if (!v || !pg) return;
    if (!visible.has(i)) { ink.done(i); drawOverlay(i); return; } // Felder und Linien auch auf nicht gezeichneten Seiten richtig zeigen
    const cssW = v.wrap.clientWidth;
    if (!cssW) return; // Tab nicht sichtbar
    let src;
    try { src = await cleanOf(i); } catch (err) { setStatus(err.message, true); return; }
    if (views[i] !== v || !visible.has(i)) return; // inzwischen anderes Blatt oder weggescrollt
    // Nie schärfer als die eingelesene Seite: spart auf Retina-Bildschirmen viel Speicher
    const dpr = Math.min(window.devicePixelRatio || 1, src.width / cssW);
    v.canvas.width = Math.round(cssW * dpr);
    v.canvas.height = Math.round(cssW * dpr * pg.h / pg.w);
    const ctx = v.canvas.getContext('2d');
    ctx.drawImage(src, 0, 0, v.canvas.width, v.canvas.height);
    const k = v.canvas.width / pg.w, s = current();
    const color = inkColor(s), o = options(s), pen = o.penSize;
    for (const f of fields.filter(f => f.page === i)) {
      ctx.setTransform(k, 0, 0, k, f.x * k, f.y * k);
      drawPage(ctx, { items: layoutOf(f).items }, color, pen, o.pen);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ink.draw(ctx, k, i); // eigene Striche über der Schrift
    ink.done(i);
    drawOverlay(i);
    updateStatus();
  }

  const pct = (v, total) => (v / total * 100) + '%';
  function drawOverlay(i) {
    const { overlay } = views[i], pg = sheet.pages[i];
    overlay.classList.toggle('drawing', drawMode);
    overlay.replaceChildren(...fields.filter(f => f.page === i).map(f => {
      const box = document.createElement('div');
      box.className = 'field-box';
      box.dataset.id = f.id;
      if (f.id === selected) box.classList.add('selected');
      if (layoutOf(f).overflow) box.classList.add('overflow');
      Object.assign(box.style, { left: pct(f.x, pg.w), top: pct(f.y, pg.h), width: pct(f.w, pg.w), height: pct(f.h, pg.h) });
      const tag = document.createElement('span');
      tag.className = 'field-tag';
      tag.textContent = String(fields.indexOf(f) + 1) + (f.text ? '' : ' · Text fehlt');
      const handle = document.createElement('span');
      handle.className = 'field-handle';
      handle.dataset.handle = 'resize';
      box.append(tag, handle);
      return box;
    }));
    // Freie Schreiblinien: antippen legt dort ein Feld an und öffnet das Tippen direkt auf der Linie
    if (linesShown() && ink.tool() === 'auswahl') {
      freeLines(i).forEach(({ l, n }) => {
        const hint = document.createElement('div');
        hint.className = 'line-hint';
        hint.dataset.line = n;
        hint.setAttribute('role', 'button');
        hint.setAttribute('aria-label', 'Antwort auf diese Linie schreiben');
        Object.assign(hint.style, { left: pct(l.x, pg.w), top: pct(l.y - HINT_UP, pg.h), width: pct(l.w, pg.w), height: pct(HINT_H, pg.h) });
        overlay.append(hint);
      });
    }
    placeBar(i);
  }

  // Schreiblinien ohne Feld darauf (Nummer = Index in pg.lines)
  function freeLines(i) {
    const pg = sheet.pages[i], own = fields.filter(f => f.page === i);
    return (pg.lines || []).map((l, n) => ({ l, n })).filter(({ l }) =>
      !own.some(f => f.x < l.x + l.w && f.x + f.w > l.x && l.y >= f.y - 1 && l.y <= f.y + f.h + 1));
  }
  const freeLineCount = () => sheet ? sheet.pages.reduce((n, _, i) => n + freeLines(i).length, 0) : 0;
  function syncLines() {
    const n = freeLineCount(), any = sheet?.pages.some(pg => pg.lines?.length);
    $('sheet-lines').hidden = !any;
    $('sheet-lines-count').textContent = n ? `${n} ${n === 1 ? 'Schreiblinie' : 'Schreiblinien'} frei` : 'Alle Linien beschrieben';
    $('sheet-lines-show').checked = linesShown();
  }
  $('sheet-lines-show').addEventListener('change', e => {
    try { localStorage.setItem('blatt-linien', e.target.checked ? 'an' : 'aus'); } catch { /* nur Komfort */ }
    views.forEach((_, i) => drawOverlay(i));
  });

  // Linie angetippt: Feld so anlegen, dass die Grundlinie auf der Linie sitzt, und gleich dort tippen
  function startLine(i, n) {
    const pg = sheet.pages[i], l = pg.lines?.[n];
    if (!l) return;
    const f = { id: uid(), page: i, ...lineField(l, options().xHeight, pg.w), text: '', auto: true, seed: newSeed() };
    fields.push(f);
    forgetPrevious();
    const input = document.createElement('input');
    input.className = 'line-input';
    input.type = 'text';
    input.setAttribute('aria-label', 'Antwort');
    input.enterKeyHint = 'done';
    inline = { f, input };
    let done = false;
    const finish = keep => {
      if (done) return;
      done = true;
      inline = null;
      input.remove();
      f.text = input.value.trim();
      if (/\d\/\d|\)\//.test(f.text)) f.h += 1.5 * options().xHeight; // gestapelter Bruch braucht Platz unter der Linie
      if (!keep || !f.text) { fields = fields.filter(x => x !== f); cache.delete(f.id); if (selected === f.id) selected = null; }
      else { selected = f.id; textEl.value = f.text; }
      saveFields();
      syncEditor();
      renderPage(i);
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', e => e.stopPropagation()); // Tippen ins Feld ist kein Tipp aufs Blatt
    selected = null;
    syncEditor();
    drawOverlay(i);
    // Neben der Ebene der Felder, damit das Neuzeichnen der Felder das Tippen nicht unterbricht
    Object.assign(input.style, { left: pct(f.x, pg.w), top: pct(f.y, pg.h), width: pct(f.w, pg.w), height: pct(f.h, pg.h) });
    views[i].wrap.append(input);
    input.focus();
  }

  // Leiste mit allen Aktionen direkt über dem gewählten Feld (darunter, wenn oben kein Platz ist)
  const bar = $('field-bar'), barHome = bar.parentElement;
  function placeBar(i) {
    const f = sel();
    // Ohne gewähltes Feld zurück an ihren Platz (das Neuzeichnen einer Seite entfernt sonst die Leiste aus dem Dokument)
    if (!f || f.page !== i || drawMode) { if (!f || drawMode) { bar.hidden = true; barHome.append(bar); } return; }
    const { overlay } = views[i], pg = sheet.pages[i], W = overlay.clientWidth, mm = W / pg.w;
    bar.hidden = false;
    overlay.append(bar);
    const bw = bar.offsetWidth, bh = bar.offsetHeight, gap = 8;
    const above = f.y * mm - bh - gap >= 0;
    bar.style.left = Math.max(0, Math.min(f.x * mm, W - bw)) + 'px';
    bar.style.top = (above ? f.y * mm - bh - gap : (f.y + f.h) * mm + gap) + 'px';
  }
  bar.addEventListener('pointerdown', e => e.stopPropagation()); // nicht als Tipp aufs Blatt werten
  $('fb-text').addEventListener('click', () => { textEl.focus(); textEl.scrollIntoView({ block: 'nearest' }); });
  $('fb-reroll').addEventListener('click', () => $('field-reroll').click());
  $('fb-delete').addEventListener('click', () => $('field-delete').click());
  for (const [id, d] of [['fb-smaller', -0.25], ['fb-bigger', 0.25]]) $(id).addEventListener('click', () => {
    const f = sel();
    if (!f) return;
    const xh = f.auto !== false ? layoutOf(f).xHeight : f.xHeight || options().xHeight;
    f.auto = false;
    f.xHeight = Math.min(6, Math.max(1.4, Math.round((xh + d) * 100) / 100));
    changed(f);
    syncEditor();
  });

  function updateStatus() {
    const miss = new Set(), over = [];
    fields.forEach((f, n) => {
      const r = layoutOf(f);
      r.missing.filter(c => c !== ' ').forEach(c => miss.add(c));
      if (r.overflow) over.push(n + 1);
    });
    const notes = [];
    if (miss.size) notes.push(`Noch nicht aufgenommen: ${[...miss].join(' ')}`);
    if (over.length) notes.push(over.length === 1 ? `Feld ${over[0]} ist zu voll – größer ziehen` : `${over.length} Felder sind zu voll – größer ziehen`); // die Felder selbst sind auf dem Blatt markiert
    $('sheet-warn').textContent = notes.join(' · ');
    syncLines();
  }

  // ---------- Feld bearbeiten ----------
  const sel = () => fields.find(f => f.id === selected);
  function select(id) {
    selected = id;
    textEl.value = sel()?.text || ''; // auch wenn das Textfeld gerade aktiv ist
    syncEditor();
    renderAll();
  }
  function syncEditor() {
    syncClear();
    const f = sel();
    editor.hidden = !f;
    $('field-none').hidden = !!f || !sheet;
    if (!f) return;
    $('field-title').textContent = `Feld ${fields.indexOf(f) + 1} · Seite ${f.page + 1}`;
    if (document.activeElement !== textEl) textEl.value = f.text;
    autoEl.checked = f.auto !== false;
    const xh = f.auto !== false ? layoutOf(f).xHeight : f.xHeight || options().xHeight;
    sizeEl.value = xh;
    sizeEl.disabled = f.auto !== false;
    sizeOut.textContent = xh.toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' mm' + (f.auto !== false ? ' (automatisch)' : '');
  }
  const changed = f => { forgetPrevious(); saveFields(); renderPage(f.page); };
  let typing;
  textEl.addEventListener('input', () => {
    const f = sel();
    if (!f) return;
    f.text = textEl.value;
    clearTimeout(typing);
    typing = setTimeout(() => { changed(f); requestAnimationFrame(syncEditor); }, 150);
  });
  autoEl.addEventListener('change', () => {
    const f = sel();
    if (!f) return;
    f.auto = autoEl.checked;
    if (!f.auto) f.xHeight = layoutOf(f).xHeight; // mit der passenden Größe weitermachen
    changed(f);
    syncEditor();
  });
  sizeEl.addEventListener('input', () => {
    const f = sel();
    if (!f) return;
    f.xHeight = +sizeEl.value;
    changed(f);
    syncEditor();
  });
  $('field-delete').addEventListener('click', async () => {
    const f = sel();
    if (!f) return;
    const at = fields.indexOf(f), onSheet = sheet;
    fields = fields.filter(x => x !== f);
    cache.delete(f.id);
    selected = null;
    if (f.erase) dropClean(f.page); // blauer Text erscheint wieder (Seite wird neu zusammengesetzt)
    saveFields();
    syncEditor();
    renderAll();
    toast('Feld gelöscht', { label: 'Rückgängig', run: () => {
      if (sheet !== onSheet || fields.includes(f)) return; // inzwischen anderes Blatt geladen
      fields.splice(Math.min(at, fields.length), 0, f);
      if (f.erase) dropClean(f.page);
      saveFields();
      select(f.id);
    } });
  });
  // Leeren wie im Schreiben-Tab: alle Antworten weg (mit Rückfrage), das Blatt bleibt; wiederherstellbar, bis man etwas ändert
  const syncClear = () => { clearBtn.disabled = !sheet || !fields.length; };
  async function setFields(list) {
    fields = list;
    cache.clear();
    selected = null;
    dropClean(); // blaue Antworten aus dem Blatt erscheinen wieder (Seiten werden neu zusammengesetzt)
    saveFields();
    renderAll();
    syncEditor();
  }
  clearBtn.addEventListener('click', async () => {
    const n = fields.length;
    if (!n) return;
    if (!await ask(`Alle ${n} ${n === 1 ? 'Antwort' : 'Antworten'} löschen? Das Blatt bleibt.`, { ok: 'Löschen', danger: true })) return;
    previous = fields;
    restoreBtn.hidden = false;
    await setFields([]);
  });
  restoreBtn.addEventListener('click', async () => {
    if (!previous) return;
    const back = previous;
    forgetPrevious();
    await setFields(back);
  });
  $('field-reroll').addEventListener('click', () => {
    const f = sel();
    if (!f) return;
    f.seed = newSeed();
    changed(f);
  });
  $('sheet-reroll').addEventListener('click', () => {
    fields.forEach(f => { f.seed = newSeed(); });
    saveFields();
    renderAll();
  });
  const setDraw = on => ink.setTool(on ? 'textfeld' : 'auswahl');

  // ---------- Werkzeugleiste und eigene Striche (js/inkui.js) ----------
  ink = initInk({
    host: $('sheet-ink'),
    stage,
    tools: ['auswahl', 'textfeld', 'stift', 'radierer'],
    storageKey: 'blatt-striche',
    active: () => !$('view-blatt').hidden && !!sheet,
    pageSize: i => [sheet.pages[i].w, sheet.pages[i].h],
    redraw: i => (i === undefined ? renderAll() : renderPage(i)),
    pageCanvas: i => views[i]?.canvas,
    onTool: t => {
      drawMode = t === 'textfeld';
      if (drawMode) setStatus('Auf dem Blatt ein Rechteck aufziehen, wo die Antwort hin soll.');
      if (ink.inking() && selected) select(null); // keine Feldauswahl und keine Feldleiste beim Schreiben
      else views.forEach((_, i) => drawOverlay(i));
    },
  });

  // ---------- Ziehen: verschieben, Größe ändern, neu aufziehen ----------
  let drag = null, tap = null;
  stage.addEventListener('pointerdown', e => {
    tap = null;
    if (ink.inking()) return; // beim Schreiben keine Felder auswählen oder verschieben
    const overlay = e.target.closest('.sheet-overlay');
    if (!overlay || !sheet) return;
    const i = +overlay.dataset.page, pg = sheet.pages[i];
    const rect = overlay.getBoundingClientRect(), mm = rect.width / pg.w;
    const at = ev => [(ev.clientX - rect.left) / mm, (ev.clientY - rect.top) / mm];
    const [x, y] = at(e);
    const box = e.target.closest('.field-box'), hint = e.target.closest('.line-hint');
    if (hint && !drawMode) { // Linie: erst beim Loslassen, damit Wischen über die Linien weiter scrollt
      tap = { i, line: +hint.dataset.line, cx: e.clientX, cy: e.clientY, t: Date.now() };
      return;
    }
    if (drawMode && !e.target.dataset.handle) { // im Textfeld-Modus auch über einem vorhandenen Feld neu aufziehen
      const f = { id: uid(), page: i, x, y, w: 0, h: 0, text: '', auto: true, seed: newSeed() };
      fields.push(f);
      drag = { kind: 'new', f, x0: x, y0: y, at, pg };
      select(f.id);
    } else if (box) {
      const f = fields.find(q => q.id === box.dataset.id);
      drag = { kind: e.target.dataset.handle ? 'resize' : 'move', f, x0: x, y0: y, fx: f.x, fy: f.y, fw: f.w, fh: f.h, at, pg, moved: false };
      if (selected !== f.id) select(f.id);
    } else {
      // Freies Blatt: Wischen scrollt; ein kurzer Tipp legt dort ein Feld an (erst wählt er ein offenes Feld ab)
      if (selected) select(null);
      else tap = { i, x, y, cx: e.clientX, cy: e.clientY, t: Date.now() };
      return;
    }
    e.preventDefault();
    overlay.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    const [x, y] = drag.at(e), { f, pg } = drag;
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    if (drag.kind === 'new') {
      f.x = clamp(Math.min(x, drag.x0), 0, pg.w); f.y = clamp(Math.min(y, drag.y0), 0, pg.h);
      f.w = Math.min(Math.abs(x - drag.x0), pg.w - f.x); f.h = Math.min(Math.abs(y - drag.y0), pg.h - f.y);
    } else if (drag.kind === 'move') {
      f.x = clamp(drag.fx + x - drag.x0, 0, pg.w - f.w);
      f.y = clamp(drag.fy + y - drag.y0, 0, pg.h - f.h);
    } else {
      f.w = clamp(drag.fw + x - drag.x0, MIN_W, pg.w - f.x);
      f.h = clamp(drag.fh + y - drag.y0, MIN_H, pg.h - f.y);
    }
    drag.moved = true;
    // Während des Ziehens nur den Rahmen bewegen; die Schrift folgt beim Loslassen (bzw. sofort beim Verschieben).
    if (drag.kind === 'move') renderPage(f.page);
    else drawOverlay(f.page);
  });
  const endDrag = e => {
    if (!drag && tap && e?.type === 'pointerup') {
      const t = tap, pg = sheet.pages[t.i];
      tap = null;
      if (Math.hypot(e.clientX - t.cx, e.clientY - t.cy) > 8 || Date.now() - t.t > 500) return; // gewischt, nicht getippt
      if (t.line !== undefined) { startLine(t.i, t.line); return; }
      const x = Math.max(0, t.x - 2), y = Math.max(0, t.y - 9);
      const f = { id: uid(), page: t.i, x, y, w: Math.min(120, pg.w - x), h: Math.min(14, pg.h - y), text: '', auto: true, seed: newSeed() };
      fields.push(f);
      select(f.id);
      setStatus('Neues Feld: Text links eintragen. Ziehen verschiebt es.');
      changed(f);
      syncEditor();
      textEl.focus();
      return;
    }
    if (!drag) return;
    const { f, kind } = drag;
    drag = null;
    if (kind === 'new') {
      if (f.w < MIN_W || f.h < MIN_H) { // nur getippt → Feld in Standardgröße
        const pg = sheet.pages[f.page];
        f.w = Math.min(120, pg.w - f.x); f.h = Math.min(30, pg.h - f.y);
      }
      setDraw(false);
      setStatus('Neues Feld: Text links eintragen.');
      syncEditor();
      textEl.focus();
    }
    changed(f);
    syncEditor();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('lostpointercapture', endDrag);

  new ResizeObserver(() => renderAll()).observe(stage);

  // ---------- Export ----------
  const exportButtons = ['sheet-goodnotes', 'sheet-pdf', 'sheet-png'].map($);
  const jpeg = canvas => new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9))
    .then(b => b.arrayBuffer()).then(b => new Uint8Array(b));

  async function doExport(kind) {
    if (!sheet) return showInfo('Bitte zuerst ein Arbeitsblatt öffnen.');
    const s = current(), o = options(s), color = inkColor(s);
    const miss = new Set(fields.flatMap(f => layoutOf(f).missing).filter(c => c !== ' '));
    if (miss.size && !await ask(`Diese Zeichen hast du noch nicht aufgenommen: ${[...miss].join(' ')}\n\nSie erscheinen im Export als rote Kästchen.`, { title: 'Zeichen fehlen', ok: 'Trotzdem exportieren' })) return;
    const labels = exportButtons.map(b => b.innerHTML);
    exportButtons.forEach(b => { b.disabled = true; b.textContent = '⏳ …'; });
    shareAgain.hidden = true;
    try {
      const pages = sheet.pages.map((pg, i) => ({
        size: [pg.w, pg.h],
        items: [
          ...fields.filter(f => f.page === i).flatMap(f => layoutOf(f).items.map(it => ({ ...it, x: it.x + f.x, y: it.y + f.y }))),
          ...ink.items(i), // eigene Striche, mit eigener Farbe, Stiftart und Breite
        ],
      }));
      const name = (sheet.name || 'arbeitsblatt').replace(/[^\p{L}\p{N}_-]+/gu, '-');
      let files;
      if (kind === 'png') {
        files = [];
        for (const [i, page] of pages.entries()) {
          const blob = await buildPng({ ...page, backgroundImage: await cleanOf(i) }, o, color, false);
          files.push(new File([blob], `${name}-seite-${i + 1}.png`, { type: 'image/png' }));
        }
      } else {
        for (const [i, page] of pages.entries()) page.background = await jpeg(await cleanOf(i)); // Seite für Seite, der Speicher bleibt klein
        if (kind === 'pdf') {
          files = [new File([buildPdf({ pages }, o, color, false)], `${name}.pdf`, { type: 'application/pdf' })];
        } else {
          // Blatt als Papier je Seite, die Schrift als radierbare Striche darüber
          const papers = [];
          for (const page of pages) {
            papers.push(new Uint8Array(await buildPdf({ pages: [{ ...page, items: [] }] }, o, color, false).arrayBuffer()));
          }
          files = [new File([buildGoodnotes({ pages }, o, color, papers, sheet.name)], `${name}.goodnotes`, { type: 'application/octet-stream' })];
        }
      }
      if (!await shareFiles(files)) { pending = files; shareAgain.hidden = false; }
    } catch (err) {
      console.error(err);
      showInfo('Der Export hat nicht geklappt. Versuch es noch einmal. Hilft das nicht, lade die Seite neu oder wähle ein anderes Format.');
    } finally {
      exportButtons.forEach((b, i) => { b.disabled = false; b.innerHTML = labels[i]; });
    }
  }
  $('sheet-goodnotes').addEventListener('click', () => doExport('goodnotes'));
  $('sheet-pdf').addEventListener('click', () => doExport('pdf'));
  $('sheet-png').addEventListener('click', () => doExport('png'));
  shareAgain.addEventListener('click', async () => {
    shareAgain.hidden = true;
    try { await shareFiles(pending); } catch (err) { console.error(err); showInfo('Das Teilen hat nicht geklappt. Exportiere die Datei bitte noch einmal.'); }
    pending = null;
  });

  restore();
  // Schreib-Einstellungen (Tinte, Unordnung …) können sich im anderen Tab geändert haben
  // Text von außen ins gewählte Feld (KI-Tab). Gibt false zurück, wenn kein Feld gewählt ist.
  function insertIntoField(text, mode = 'replace') {
    const f = sel();
    if (!f) return false;
    f.text = mode === 'append' && f.text?.trim() ? f.text.replace(/\s+$/, '') + '\n\n' + text : text;
    textEl.value = f.text;
    changed(f);
    syncEditor();
    return true;
  }
  const selectedField = () => { const f = sel(); return f ? { number: fields.indexOf(f) + 1, page: f.page + 1, text: f.text || '' } : null; };
  // ---------- Für die KI (kiblatt.js) ----------
  // Antwortlinien aller Seiten (mm), in Lesereihenfolge; Nummer = Index + 1
  async function answerLines() {
    const out = [];
    for (const [page, pg] of sheet.pages.entries()) {
      if (!pg.lines) await cleanOf(page); // ältere Blätter: Linien beim Zusammensetzen ermitteln
      out.push(...(pg.lines || []).map(l => ({ ...l, page })));
    }
    return out;
  }
  // Seiten als JPEG (Base64), längste Seite höchstens 1600 px – reicht zum Lesen und hält die Anfrage klein.
  // marks: Antwortlinien, die rot umrahmt und nummeriert eingezeichnet werden (nur für die KI, nicht im Blatt)
  async function pageImages(marks = []) {
    const urls = [];
    for (const page of sheet.pages.keys()) urls.push(pageImage(await cleanOf(page), page, marks)); // nacheinander: wenig Speicher
    return urls;
  }
  function pageImage(c, page, marks) {
    {
      const k = Math.min(1, 1600 / Math.max(c.width, c.height));
      const t = document.createElement('canvas');
      t.width = Math.round(c.width * k);
      t.height = Math.round(c.height * k);
      const ctx = t.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, t.width, t.height);
      ctx.drawImage(c, 0, 0, t.width, t.height);
      const s = t.width / sheet.pages[page].w; // Pixel je mm im Bild
      ctx.lineWidth = Math.max(2, 0.4 * s);
      ctx.font = `bold ${Math.round(3 * s)}px sans-serif`;
      ctx.textBaseline = 'bottom';
      // Nummer in die freie Fläche über der Linie, damit der Text der Aufgabe lesbar bleibt
      marks.forEach((m, i) => {
        if (m.page !== page) return;
        ctx.strokeStyle = '#e00000';
        ctx.strokeRect(m.x * s, (m.y - 5) * s, m.w * s, 6 * s);
        const label = String(i + 1), lw = ctx.measureText(label).width + 0.8 * s;
        ctx.fillStyle = '#e00000';
        ctx.fillRect(m.x * s + 0.5 * s, (m.y - 4.5) * s, lw, 3.4 * s);
        ctx.fillStyle = '#fff';
        ctx.fillText(label, m.x * s + 0.9 * s, (m.y - 1.2) * s);
      });
      const url = t.toDataURL('image/jpeg', 0.82);
      t.width = t.height = 0;
      return url.slice(url.indexOf(',') + 1);
    }
  }
  // KI-Antworten als neue Felder anlegen; gibt die Anzahl zurück. marks: nummerierte Antwortlinien,
  // dann ist items die Antwort zu den Nummern ({ antworten, weitere })
  function addAiFields(items, marks) {
    forgetPrevious();
    if (marks) items = markItems(items, marks, sheet.pages, options().xHeight);
    const res = aiFields(items, sheet.pages, fields);
    for (const r of res.filter(r => r.fill)) { const f = fields.find(x => x.id === r.fill); if (f) f.text = r.text; } // leere Felder füllen
    const add = res.filter(r => !r.fill).map(f => ({ id: uid(), ...f, auto: true, seed: newSeed() }));
    fields.push(...add);
    if (selected) textEl.value = sel()?.text || '';
    saveFields();
    renderAll();
    syncEditor();
    const filled = res.filter(f => f.text).length;
    return { filled, empty: add.length - add.filter(f => f.text).length };
  }
  // Scanner über dem Blatt, solange die KI arbeitet (label: Schritt; null: aus)
  const scanEl = $('sheet-scan');
  // prog (optional): { p: 0..1, eta: Text, note: Text } für Leiste, Restzeit und Hinweis
  function scan(label, prog) {
    scanEl.hidden = !label;
    if (label) $('sheet-scan-text').textContent = label;
    $('sheet-scan-track').hidden = !prog;
    $('sheet-scan-eta').textContent = prog?.eta || '';
    $('sheet-scan-note').textContent = prog?.note || '';
    if (prog) {
      const pct = Math.round(Math.min(1, Math.max(0, prog.p)) * 100);
      $('sheet-scan-fill').style.width = pct + '%';
      $('sheet-scan-track').setAttribute('aria-valuenow', pct);
    }
  }
  let cancel = () => {};
  $('sheet-scan-cancel').addEventListener('click', () => cancel());
  // Gewähltes Feld als Stelle für die KI: Seite ab 1, box_2d 0–1000, bisheriger Text
  function selectedBox() {
    const f = sel();
    if (!f) return null;
    const pg = sheet.pages[f.page], n = v => Math.round(v * 1000);
    return { page: f.page + 1, box_2d: [n(f.y / pg.h), n(f.x / pg.w), n((f.y + f.h) / pg.h), n((f.x + f.w) / pg.w)], text: f.text || '' };
  }
  const ai = { hasSheet: () => !!sheet, sheet: () => sheet, sheetName: () => sheet?.name || '', pageImages, answerLines, addAiFields, selectedBox, setBusy, scan, onCancel: fn => { cancel = fn; }, status: (t, error) => setStatus(t, error) };
  // Vorführung auf dem leeren Blatt: die Antworten in der gewählten Handschrift (Animation per CSS)
  function drawDemo() {
    if (sheet) return;
    const s = current(), o = options(s), color = inkColor(s), dpr = window.devicePixelRatio || 1;
    for (const c of document.querySelectorAll('.fd-ans')) {
      if (!c.clientWidth) continue; // Tab nicht sichtbar
      c.width = Math.round(c.clientWidth * dpr);
      c.height = Math.round(c.clientHeight * dpr);
      const W = 60, k = c.width / W; // Feld 60 mm breit, Höhe passend zum Canvas
      const { items } = layoutField({ x: 0, y: 0, w: W, h: c.height / k, text: c.dataset.text, auto: true }, profile, o, 3);
      const ctx = c.getContext('2d');
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawPage(ctx, { items }, color, o.penSize, o.pen);
    }
  }
  new ResizeObserver(drawDemo).observe($('sheet-empty'));
  // Einstellungen der Leiste (Stil, Tinte, Stift, Größe …) wirken sofort auf die Felder; das Layout kommt aus dem Zwischenspeicher, wenn sich nichts ändert
  window.addEventListener('setting-changed', () => { renderAll(); drawDemo(); });

  return { render: () => { cache.clear(); renderAll(); syncEditor(); drawDemo(); }, insertIntoField, selectedField, ai };
}
