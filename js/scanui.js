// Scan-Import (Beta): eine digital geschriebene Seite als PDF hochladen (am besten aus GoodNotes, mit Texterkennung);
// scanworker.js zerlegt sie im Hintergrund in Buchstaben, ganz auf dem Gerät. In der Prüfansicht wählt man je Zeichen bis zu drei
// Varianten (Ampel: übernehmen / prüfen / weggelassen) und übernimmt sie in die aktuelle oder eine neue Handschrift.
// Vorhandene Aufnahmen werden nie überschrieben: nur freie Varianten werden gefüllt.
import { importFile, isPdf } from './pdfimport.js';
import { GROUPS, VARIANTS, variantsOf, recordedCount, align, emptyProfile, label } from './profile.js';
import { saveProfile, createProfile, saveGlyphs, setRecProfile, recProfile } from './storage.js';
import { fillStrokes } from './ink.js';
import { info, askText, toast } from './dialog.js';

const MAX_PAGES = 5;
const SCAN_DPI = 400; // doppelt so fein wie beim Blatt: Schlaufen bleiben offen, dünne Verbindungen (Arme des k) reißen nicht ab
// Phase 1: nur einzelne Zeichen (verbundene Paare und das Leerzeichen kommen nicht aus dem Scan)
const CHARS = GROUPS.filter(g => !g.optional && !g.pairs).flatMap(g => g.chars).filter(c => c !== ' ');
// Text im PDF (z. B. die Handschrift-Erkennung von GoodNotes) → Wörter mit Kasten in Pixeln.
// pdf.js liefert je Eintrag Grundlinie (y) und Schriftgröße (h); mehrere Wörter je Eintrag werden anteilig geteilt.
function wordsOf(items) {
  const out = [];
  for (const it of items) {
    const n = it.str.length || 1;
    for (const mt of it.str.matchAll(/\S+/g)) {
      out.push({ text: mt[0], x0: it.x + it.w * mt.index / n, x1: it.x + it.w * (mt.index + mt[0].length) / n, y0: it.y - 0.85 * it.h, y1: it.y + 0.25 * it.h });
    }
  }
  return out;
}
const RANK = { ok: 0, check: 1, bad: 2 };

export function initScan(own, onSaved) {
  const $ = id => document.getElementById(id);
  const fileInput = $('scan-file'), grid = $('scan-grid');
  let found = new Map(), fileName = '', pageCount = 0, worker = null, target = 'own';

  const show = step => { for (const s of ['start', 'stage', 'result']) $('scan-' + s).hidden = s !== step; };
  const free = ch => (target === 'own' ? VARIANTS - recordedCount(own, ch) : VARIANTS);

  $('scan-pick').addEventListener('click', () => fileInput.click());
  $('scan-again').addEventListener('click', () => { found = new Map(); show('start'); });
  fileInput.addEventListener('change', () => { const f = fileInput.files[0]; fileInput.value = ''; if (f) read(f); });
  $('scan-cancel').addEventListener('click', () => worker?.cancel());

  // Eine Seite im Hintergrund erkennen lassen; onProgress(0..1)
  function recognizePage(canvas, words, onProgress) {
    const w = new Worker(new URL('./scanworker.js', import.meta.url), { type: 'module' });
    return new Promise((resolve, reject) => {
      worker = { cancel: () => { w.terminate(); reject(Object.assign(new Error('Abgebrochen.'), { aborted: true })); } };
      w.onmessage = ({ data }) => {
        if (data.progress !== undefined) return onProgress(data.progress);
        w.terminate();
        data.error ? reject(new Error(data.error)) : resolve(data.items);
      };
      w.onerror = e => { w.terminate(); reject(new Error(e.message || 'Die Erkennung ist abgestürzt.')); };
      const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      w.postMessage({ img, words, chars: CHARS }, [img.data.buffer]); // übergeben statt kopieren (~60 MB je Seite)
    }).finally(() => { worker = null; });
  }

  async function read(file) {
    if (!isPdf(file)) return info('Bitte eine PDF-Datei wählen. Am besten exportierst du die Seite in GoodNotes als PDF – dann weiß DeineSchrift, welche Wörter dastehen.', { title: 'Nur PDF' });
    fileName = file.name;
    show('stage');
    $('scan-status').textContent = 'Datei wird geöffnet …';
    // Jede Seite gleich nach dem Rastern erkennen und freigeben: bei 400 dpi hat eine Seite ~60 MB,
    // fünf auf einmal sprengen den Canvas-Speicher des iPads.
    const items = [];
    let opened = false, withText = false;
    pageCount = 0;
    try {
      await importFile(file, async ({ canvas, index, items: text, count }) => {
        opened = true;
        if (index === 0) {
          const preview = $('scan-preview'), f = Math.min(1, 1654 / canvas.width);
          preview.width = Math.round(canvas.width * f); preview.height = Math.round(canvas.height * f);
          preview.getContext('2d').drawImage(canvas, 0, 0, preview.width, preview.height);
        }
        const words = wordsOf(text || []), label = count > 1 ? ` (Seite ${index + 1} von ${count})` : '';
        withText ||= words.length > 0;
        $('scan-status').textContent = `Buchstaben werden erkannt${label} …`;
        items.push(...await recognizePage(canvas, words, p => { $('scan-status').textContent = `Buchstaben werden erkannt${label} … ${Math.round(p * 100)} %`; }));
        canvas.width = canvas.height = 0;
        pageCount++;
      }, { maxPages: MAX_PAGES, dpi: SCAN_DPI });
    } catch (err) {
      show('start');
      if (!err.aborted) info(opened ? err.message : 'Die Datei konnte nicht geöffnet werden: ' + err.message, opened ? { title: 'Seite nicht gelesen' } : undefined);
      return;
    }
    if (!withText) toast('Dieses PDF enthält keine Texterkennung – die Buchstaben werden frei erkannt und sind unsicherer.');
    found = new Map();
    for (const g of items) if (CHARS.includes(g.ch)) (found.get(g.ch) || found.set(g.ch, []).get(g.ch)).push(g);
    for (const list of found.values()) list.sort((a, b) => RANK[a.status] - RANK[b.status] || b.conf - a.conf || a.strokes.length - b.strokes.length);
    if (!found.size) { show('start'); return info('Auf dieser Seite wurden keine Buchstaben gefunden. Am besten klappt es mit einem PDF-Export aus GoodNotes.', { title: 'Nichts gefunden' }); }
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
    b.className = 'scan-tile st-' + g.status;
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
