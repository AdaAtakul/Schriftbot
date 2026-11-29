// Scan-Import (Beta), Phase 1: eine digital geschriebene Seite (Bild oder PDF) hochladen, Gemini liest die Wörter
// samt Lage, scan.js löst die freistehenden Buchstaben heraus. In der Prüfansicht wählt man je Zeichen bis zu drei
// Varianten (Ampel: übernehmen / prüfen / weggelassen) und übernimmt sie in die aktuelle oder eine neue Handschrift.
// Vorhandene Aufnahmen werden nie überschrieben: nur freie Varianten werden gefüllt.
import { importFile } from './pdfimport.js';
import { hasKey, generate, textPart, filePart } from './gemini.js';
import { lettersOfWord, toGlyph } from './scan.js';
import { GROUPS, VARIANTS, variantsOf, recordedCount, align, emptyProfile, label } from './profile.js';
import { saveProfile, createProfile, saveGlyphs, setRecProfile, recProfile } from './storage.js';
import { fillStrokes } from './ink.js';
import { info, askText, toast } from './dialog.js';

const MAX_PAGES = 5;
const READ = 'Du liest handgeschriebenen Text auf einer Seite. Gib jedes handgeschriebene Wort genau so zurück, wie es ' +
  'geschrieben ist (Groß- und Kleinschreibung, Umlaute, ß; Satzzeichen, die direkt am Wort stehen, gehören zum Wort), ' +
  'in Lesereihenfolge, mit seinem Rahmen box_2d [ymin, xmin, ymax, xmax], normiert 0 bis 1000, eng um die Tinte ' +
  'inklusive i-Punkten, Ober- und Unterlängen. Gedruckten Text und Durchgestrichenes weglassen. Nichts erfinden.';
const WORDS = { type: 'ARRAY', items: { type: 'OBJECT', properties: {
  text: { type: 'STRING' }, box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } } }, required: ['text', 'box_2d'] } };
// Phase 1: nur einzelne Zeichen (verbundene Paare und das Leerzeichen kommen nicht aus dem Scan)
const CHARS = GROUPS.filter(g => !g.optional && !g.pairs).flatMap(g => g.chars).filter(c => c !== ' ');
const RANK = { ok: 0, check: 1, bad: 2 };
const median = v => { const s = v.filter(Boolean).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };

const jpeg = canvas => {
  const f = Math.min(1, 2000 / canvas.width), c = document.createElement('canvas');
  c.width = Math.round(canvas.width * f); c.height = Math.round(canvas.height * f);
  c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return url.slice(url.indexOf(',') + 1);
};

export function initScan(own, onSaved) {
  const $ = id => document.getElementById(id);
  const fileInput = $('scan-file'), grid = $('scan-grid');
  let found = new Map(), fileName = '', pageCount = 0, ctrl = null, target = 'own';

  const show = step => { for (const s of ['start', 'stage', 'result']) $('scan-' + s).hidden = s !== step; };
  const free = ch => (target === 'own' ? VARIANTS - recordedCount(own, ch) : VARIANTS);

  $('scan-pick').addEventListener('click', () => {
    if (!hasKey()) return info('Für den Scan-Import brauchst du deinen eigenen, kostenlosen Gemini-Schlüssel. Du richtest ihn einmal unter „PDF ausfüllen“ → „KI-Hilfe“ ein.', { title: 'Gemini-Schlüssel fehlt' });
    fileInput.click();
  });
  $('scan-again').addEventListener('click', () => { found = new Map(); show('start'); });
  fileInput.addEventListener('change', () => { const f = fileInput.files[0]; fileInput.value = ''; if (f) read(f); });
  $('scan-cancel').addEventListener('click', () => ctrl?.abort());

  async function read(file) {
    fileName = file.name;
    const pages = [];
    show('stage');
    $('scan-status').textContent = 'Datei wird geöffnet …';
    try {
      await importFile(file, ({ canvas, index }) => { if (index < MAX_PAGES) pages.push(canvas); });
    } catch (err) { show('start'); return info('Die Datei konnte nicht geöffnet werden: ' + err.message); }
    pageCount = pages.length;
    const preview = $('scan-preview');
    preview.width = pages[0].width; preview.height = pages[0].height;
    preview.getContext('2d').drawImage(pages[0], 0, 0);
    ctrl = new AbortController();
    const items = [];
    try {
      for (const [i, canvas] of pages.entries()) {
        $('scan-status').textContent = pages.length > 1 ? `Gemini liest Seite ${i + 1} von ${pages.length} …` : 'Gemini liest deine Schrift …';
        const words = await generate({ system: READ, parts: [textPart('Handgeschriebene Seite:'), filePart('image/jpeg', jpeg(canvas))], schema: WORDS, temperature: 0, signal: ctrl.signal });
        $('scan-status').textContent = 'Buchstaben werden geprüft …';
        const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        const onPage = [];
        for (const w of Array.isArray(words) ? words : []) {
          const [y0, x0, y1, x1] = (w.box_2d || []).map(Number);
          if (![y0, x0, y1, x1].every(Number.isFinite) || !w.text) continue;
          const sx = canvas.width / 1000, sy = canvas.height / 1000, pad = (y1 - y0) * sy * 0.12;
          onPage.push(...lettersOfWord(img, w.text, { x: x0 * sx - pad, y: y0 * sy - pad, w: (x1 - x0) * sx + 2 * pad, h: (y1 - y0) * sy + 2 * pad }));
        }
        const pageXh = median(onPage.map(l => l.xh));
        items.push(...onPage.map(l => toGlyph(l, pageXh)));
      }
    } catch (err) {
      show('start');
      if (!err.aborted) info(err.message, { title: 'Scan nicht gelesen' });
      return;
    } finally { ctrl = null; }
    found = new Map();
    for (const g of items) if (CHARS.includes(g.ch)) (found.get(g.ch) || found.set(g.ch, []).get(g.ch)).push(g);
    for (const list of found.values()) list.sort((a, b) => RANK[a.status] - RANK[b.status] || a.strokes.length - b.strokes.length);
    if (!found.size) { show('start'); return info('Auf dieser Seite wurden keine einzeln stehenden Buchstaben gefunden. Phase 1 kann nur Buchstaben übernehmen, die sich nicht berühren.', { title: 'Nichts gefunden' }); }
    preselect();
    show('result');
    render();
  }

  // Bis zu „frei“ viele Varianten vorwählen, nur grüne und gelbe
  function preselect() {
    for (const [ch, list] of found) {
      let n = free(ch);
      for (const g of list) g.on = g.status !== 'bad' && n-- > 0;
    }
  }

  function tile(g, ch) {
    const b = document.createElement('button'), c = document.createElement('canvas'), px = 56, dpr = window.devicePixelRatio || 1;
    b.className = 'scan-tile ' + g.status;
    b.setAttribute('aria-pressed', g.on);
    b.title = { ok: 'Passt', check: 'Bitte prüfen', bad: 'Weggelassen' }[g.status] + (g.why ? ': ' + g.why : '');
    b.setAttribute('aria-label', `${label(ch)}, ${b.title}`);
    c.width = c.height = px * dpr; c.style.width = c.style.height = px + 'px';
    const pts = g.strokes.flat(), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    if (pts.length) {
      const x0 = Math.min(...xs), w = Math.max(...xs) - x0, top = Math.min(-1.9, ...ys), bot = Math.max(0.8, ...ys);
      const s = Math.min(px * 0.8 / (bot - top), px * 0.8 / Math.max(w, 0.5)) * dpr, ctx = c.getContext('2d');
      ctx.setTransform(s, 0, 0, s, px * dpr / 2 - (x0 + w / 2) * s, px * dpr * 0.1 - top * s);
      ctx.fillStyle = getComputedStyle(b.ownerDocument.body).color || '#1d1d1f';
      fillStrokes(ctx, g.strokes);
    }
    b.append(c);
    b.addEventListener('click', () => {
      if (!g.on && found.get(ch).filter(x => x.on).length >= free(ch)) return toast(free(ch) ? `Höchstens ${free(ch)} für „${label(ch)}“ frei` : `„${label(ch)}“ hat schon ${VARIANTS} Varianten`);
      g.on = !g.on;
      render();
    });
    return b;
  }

  function render() {
    const all = [...found.values()].flat(), chosen = all.filter(g => g.on).length;
    const has = ch => (target === 'own' && recordedCount(own, ch) > 0) || found.get(ch)?.some(g => g.on);
    const missing = CHARS.filter(ch => !has(ch));
    $('scan-file-name').textContent = `${fileName} · ${pageCount} ${pageCount === 1 ? 'Seite' : 'Seiten'}`;
    $('scan-coverage').textContent = `${CHARS.length - missing.length} von ${CHARS.length} Zeichen · ${all.length} Buchstaben gefunden`;
    $('scan-bar').max = CHARS.length; $('scan-bar').value = CHARS.length - missing.length;
    $('scan-own-name').textContent = recProfile()?.name || 'Meine Schrift';
    for (const b of document.querySelectorAll('[data-scan-target]')) b.setAttribute('aria-pressed', b.dataset.scanTarget === target);
    $('scan-import').disabled = !chosen;
    $('scan-import-label').textContent = `${chosen} ${chosen === 1 ? 'Buchstabe' : 'Buchstaben'} übernehmen`;
    grid.replaceChildren(...CHARS.filter(ch => found.has(ch)).map(ch => {
      const row = document.createElement('div'), h = document.createElement('span');
      row.className = 'scan-char';
      h.className = 'scan-char-label';
      h.textContent = ch;
      row.append(h, ...found.get(ch).slice(0, 6).map(g => tile(g, ch)));
      return row;
    }));
    $('scan-missing-count').textContent = missing.length;
    $('scan-missing').textContent = missing.join(' ');
    $('scan-missing-box').hidden = !missing.length;
  }

  for (const b of document.querySelectorAll('[data-scan-target]')) b.addEventListener('click', () => { target = b.dataset.scanTarget; preselect(); render(); });

  // Gewählte Varianten in freie Plätze schreiben
  const fill = profile => {
    let n = 0;
    for (const [ch, list] of found) for (const g of list.filter(x => x.on)) {
      const slots = variantsOf(profile, ch), i = slots.findIndex(v => !v.length);
      if (i < 0) break;
      align(ch, g.strokes);
      slots[i] = g.strokes;
      n++;
    }
    return n;
  };

  $('scan-import').addEventListener('click', async () => {
    if (target === 'own') {
      const n = fill(own);
      await saveProfile(own);
      onSaved();
      found = new Map();
      show('start');
      return toast(`${n} Buchstaben übernommen`);
    }
    const name = await askText('Name der neuen Handschrift', 'Meine Scan-Schrift', { ok: 'Anlegen' });
    if (!name) return;
    const data = emptyProfile(), n = fill(data), id = createProfile({ name });
    await saveGlyphs(id, data);
    setRecProfile(id);
    toast(`${n} Buchstaben übernommen`);
    try { sessionStorage.setItem('startView', 'aufnahme'); } catch {}
    location.reload();
  });

  // Fehlende selbst schreiben: zur Einzel-Aufnahme beim nächsten fehlenden Zeichen
  $('scan-write-missing').addEventListener('click', () => {
    document.querySelector('[data-mode="einzeln"]').click();
    $('next-missing').click();
  });

  show('start');
}
