// KI-Hilfe beim „PDF ausfüllen“ (Beta), ohne Schlüssel über /api/ki (js/ki.js, Google Gemini): füllt das ganze Blatt aus oder ein
// einzelnes Feld. Das geöffnete Blatt geht immer mit; weiteres Material (PDF, Foto, Text) hängt man einmal an,
// es bleibt auf dem Gerät (IndexedDB) und wird per Häkchen für jedes Blatt wiederverwendet.
import { generate, textPart, imagePart, partsBytes, MAX_BYTES } from './ki.js';
import { pdfContent } from './pdfimport.js';
import { loadKey, saveKey } from './storage.js';
import { cleanAnswerText } from './blatt.js';
import { estimate, remember, progressAt, etaText } from './kidauer.js';
import { ask, info, askLongText, choose, contextStep } from './dialog.js';

const STORE = 'ki-material';
const PDF_IMAGES = 8; // Seiten je Material-PDF als Bild; der Worker nimmt höchstens 20 Bilder je Anfrage
const ADULT = 'ki-ab-18'; // Googles Gemini-Bedingungen erlauben die Nutzung erst ab 18; Antwort gilt für dieses Gerät

async function confirmAdult() {
  try { if (localStorage.getItem(ADULT) === 'ja') return true; } catch {}
  const yes = await ask('Die KI-Hilfe nutzt Google Gemini. Google erlaubt das nur Personen ab 18 Jahren. Bist du 18 oder älter?',
    { title: 'KI-Hilfe ab 18', ok: 'Ja, ich bin 18 oder älter', cancel: 'Nein' });
  if (yes) { try { localStorage.setItem(ADULT, 'ja'); } catch {} }
  else info('Die KI-Hilfe gibt es erst ab 18. Das Blatt kannst du weiterhin von Hand ausfüllen.');
  return yes;
}
const RULES = 'Schreibe auf Deutsch, so knapp wie eine Schülerin oder ein Schüler es von Hand täte. Nur der Antworttext selbst: ohne Nummer der Aufgabe, ohne „Antwort:“, ohne Anführungszeichen, ohne Markdown, ohne Emojis.';
const FILL = 'Du hilfst, ein Arbeitsblatt auszufüllen. Du bekommst die Seiten als Bilder und optional Material. ' +
  'Finde jede freie Stelle, an die eine Antwort geschrieben werden soll: Linien, Lücken in Sätzen (auch mehrere in einer Zeile), Kästen. ' +
  'Gib für jede Stelle einen Eintrag zurück: page (Seitennummer ab 1), box_2d [ymin, xmin, ymax, xmax] der freien Stelle (nicht der Frage), ' +
  'normiert auf 0 bis 1000 der Seite, und text: die Antwort, bei Lückensätzen nur das fehlende Wort oder die fehlenden Wörter, ' +
  'so dass der Satz grammatisch passt (kein Punkt am Ende, wenn der Satz danach weitergeht). Nutze vor allem das Material. ' +
  'Steht die Antwort weder auf dem Blatt noch im Material (z. B. Namen aus einem fehlenden Organigramm), rate nicht: gib die Stelle mit leerem text zurück. Bei zwei Lücken in einer Aufgabe gehört in jede Lücke ein eigener Eintrag. ' +
  'Felder für Name, Datum, Klasse oder Unterschrift lässt du weg. ' + 'Gib zu jeder Antwort in quelle an, woher sie stammt: „blatt“ (steht so auf dem Blatt), „material“ (steht im mitgeschickten Material) oder „unbekannt“ (weder noch, also geraten). ' + RULES;
// Festes Antwortformat (JSON Schema), damit die KI die Liste nicht anders verpackt.
// quelle: Die KI rät trotz Anweisung; mit der Pflichtangabe kennzeichnet es geratene Antworten, die App verwirft sie.
const QUELLE = { type: 'string', enum: ['blatt', 'material', 'unbekannt'] };
const SCHEMA = { type: 'array', items: { type: 'object', properties: {
  page: { type: 'integer' }, box_2d: { type: 'array', items: { type: 'integer' } }, text: { type: 'string' }, quelle: QUELLE }, required: ['page', 'box_2d', 'text', 'quelle'] } };
// Mit gefundenen Antwortlinien: Die KI muss die Stellen nicht selbst suchen, nur die nummerierten Linien beantworten.
// Ohne „weitere“ Stellen: Die KI setzte dort im Test nur Felder an falsche Stellen.
const FILL_MARKS = 'Du hilfst, ein Arbeitsblatt auszufüllen. Du bekommst die Seiten als Bilder und optional Material. ' +
  'Auf den Bildern sind die Antwortlinien rot umrahmt und mit einer roten Nummer versehen. Gib in „antworten“ für jede Nummer einen Eintrag: ' +
  'nr und text, also was auf diese Linie geschrieben wird – bei Lückensätzen nur die fehlenden Wörter, so dass der Satz grammatisch passt ' +
  '(kein Punkt am Ende, wenn der Satz danach weitergeht). Ist eine markierte Linie keine Stelle für eine Antwort (Trennlinie, Kopfzeile, Unterstreichung) ' +
  'oder ein Feld für Name, Datum, Klasse oder Unterschrift, gib text leer zurück. Passt die Antwort auf eine Linie, bleiben die weiteren Linien ' +
  'derselben Aufgabe leer. Nutze vor allem das Material. ' +
  'Steht die Antwort weder auf dem Blatt noch im Material (z. B. Namen aus einem fehlenden Organigramm), rate nicht: lass text leer. Schreibe nie nur eine Anrede wie „Herr“ oder „Frau“ ohne Namen. ' + 'In fehlt nennst du kurz das Material, auf das die Aufgaben verweisen (z. B. „Organigramm der PEPP GmbH“, ein Text, eine Tabelle, eine Buchseite), wenn es weder auf dem Blatt abgedruckt ist noch mitgeschickt wurde; sonst bleibt fehlt leer. ' + 'Gib zu jeder Antwort in quelle an, woher sie stammt: „blatt“ (steht so auf dem Blatt), „material“ (steht im mitgeschickten Material) oder „unbekannt“ (weder noch, also geraten). ' + RULES;
const SCHEMA_MARKS = { type: 'object', properties: {
  antworten: { type: 'array', items: { type: 'object', properties: { nr: { type: 'integer' }, text: { type: 'string' }, quelle: QUELLE }, required: ['nr', 'text', 'quelle'] } }, fehlt: { type: 'string' } },
  required: ['fehlt', 'antworten'] };
const FIELD = 'Du hilfst, eine einzelne Stelle auf einem Arbeitsblatt auszufüllen. Du bekommst die Seite als Bild, die Lage der Stelle ' +
  '(box_2d: ymin, xmin, ymax, xmax, normiert 0 bis 1000) und optional Material. Antworte nur mit dem Text, der an diese Stelle gehört. Steht die Antwort weder auf dem Blatt noch im Material, rate nicht und antworte nur mit einem Fragezeichen: ? ' + RULES;

// Geratene Antworten leeren: „unbekannt“, und „material“ ohne mitgeschicktes Material
export function dropGuesses(answer, hasMaterial) {
  const clean = a => (a && (a.quelle === 'unbekannt' || (a.quelle === 'material' && !hasMaterial)) ? { ...a, text: '' } : a);
  if (Array.isArray(answer)) return answer.map(clean);
  return Array.isArray(answer?.antworten) ? { ...answer, antworten: answer.antworten.map(clean) } : answer;
}

const kindOf = mime => (mime === 'application/pdf' ? 'pdf' : mime.startsWith('image/') ? 'image' : 'text');
const ICON = { pdf: 'i-file', image: 'i-image', text: 'i-clipboard' };
const uid = () => Math.random().toString(36).slice(2, 10);

const toB64 = bytes => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

// Datei → Base64; Fotos verkleinert als JPEG (längste Seite 2000 px)
async function toPart(file) {
  if (file.type === 'application/pdf') return { mime: 'application/pdf', data: toB64(new Uint8Array(await file.arrayBuffer())) };
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const url = c.toDataURL('image/jpeg', 0.85);
  c.width = c.height = 0;
  return { mime: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
}

// ai: Schnittstelle aus blattui.js; insertIntoField: Text ins gewählte Feld
export function initKiBlatt({ ai, insertIntoField }) {
  const $ = id => document.getElementById(id);
  const list = $('ki-material'), fileInput = $('ki-file');
  let material = [];

  // ---------- „NEU“ am Tab, bis man ihn einmal geöffnet hat ----------

  // ---------- Material ----------
  const save = () => saveKey(STORE, material).catch(() => info('Das Material konnte nicht gespeichert werden (Speicher voll?).', { error: true }));
  function render() {
    list.replaceChildren(...material.map(m => {
      const row = document.createElement('div');
      row.className = 'ki-mat';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = m.on;
      box.setAttribute('aria-label', `${m.name} mitschicken`);
      box.addEventListener('change', () => { m.on = box.checked; save(); });
      const name = document.createElement('span');
      name.className = 'ki-mat-name';
      name.textContent = m.name;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost';
      del.setAttribute('aria-label', `${m.name} entfernen`);
      del.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-x"/></svg>';
      del.addEventListener('click', async () => {
        if (!await ask(`„${m.name}“ aus dem Material entfernen?`, { ok: 'Entfernen', danger: true })) return;
        material = material.filter(x => x !== m);
        save();
        render();
      });
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = `<use href="#${ICON[m.kind]}"/>`;
      const label = document.createElement('label');
      label.append(box, icon, name);
      row.append(label, del);
      return row;
    }));
  }
  loadKey(STORE).then(v => { material = Array.isArray(v) ? v : []; render(); }).catch(() => {});

  // Dateiauswahl als Promise: Dateien oder [] beim Abbrechen
  const pickFiles = () => new Promise(resolve => {
    const finish = files => { fileInput.removeEventListener('change', onChange); fileInput.removeEventListener('cancel', onCancel); resolve(files); };
    const onChange = () => { const f = [...fileInput.files]; fileInput.value = ''; finish(f); };
    const onCancel = () => finish([]);
    fileInput.addEventListener('change', onChange);
    fileInput.addEventListener('cancel', onCancel);
    fileInput.click();
  });
  // Material anhängen (Knopf in der KI-Hilfe und Kontext-Schritt); fertig, wenn alles gelesen ist
  async function attach() {
    const what = await choose('', [{ label: 'PDF oder Foto', value: 'file', primary: true }, { label: 'Text einfügen', value: 'text' }], { title: 'Material anhängen' });
    if (what === 'file') await addFiles(await pickFiles());
    if (what === 'text') {
      const t = await askLongText('Text als Material', { placeholder: 'z. B. Notizen, Aufgabenstellung oder Merksätze' });
      if (t) { material.push({ id: uid(), name: t.name, kind: 'text', text: t.text, on: true }); save(); render(); }
    }
  }
  $('ki-attach').addEventListener('click', attach);
  async function addFiles(files) {
    for (const file of files) {
      if (file.size > 10e6) { info(`„${file.name}“ ist größer als 10 MB und kann nicht mitgeschickt werden.`, { error: true }); continue; }
      // Schon angehängt? Dann nicht doppelt
      if (material.some(m => m.name === file.name && m.size === file.size)) continue;
      try {
        const { mime, data } = await toPart(file);
        material.push({ id: uid(), name: file.name, kind: kindOf(mime), mime, data, size: file.size, on: true });
      } catch (err) {
        info(`„${file.name}“ konnte nicht gelesen werden: ${err.message}`, { error: true });
      }
    }
    save();
    render();
  }

  // Kontext-Schritt vor „Alles ausfüllen“, einmal je Blatt. false = abgebrochen.
  // error: Die KI hat fehlendes Material gemeldet – Schritt erneut mit roter Meldung; ohne Material geht es dann nicht weiter
  const contextAsked = new WeakSet();
  async function askContext(error = '') {
    const sheet = ai.sheet();
    if (!error && contextAsked.has(sheet)) return true;
    for (;;) {
      const names = material.filter(m => m.on).map(m => m.name);
      const choice = await contextStep(names, error);
      if (!choice) return false;
      if (choice === 'go') { if (error && !names.length) return false; break; }
      await attach();
    }
    contextAsked.add(sheet);
    return true;
  }
  // Die KI liest keine PDF-Dateien: von PDFs geht der Text mit, Seiten mit wenig Text (Scan, Schaubild) zusätzlich als Bild
  async function materialParts() {
    const out = [];
    for (const m of material.filter(x => x.on)) {
      if (m.kind === 'text') { out.push(textPart(`Material „${m.name}“:\n${m.text}`)); continue; }
      if (m.kind === 'image') { out.push(textPart(`Material „${m.name}“:`), imagePart(m.data)); continue; }
      const pdf = await pdfContent(new Blob([fromB64(m.data)], { type: 'application/pdf' }), PDF_IMAGES);
      if (pdf.text) out.push(textPart(`Material „${m.name}“:\n${pdf.text}`));
      for (const [i, img] of pdf.images.entries()) {
        out.push(textPart(`Material „${m.name}“, Seite ${pdf.imagePages[i]} als Bild:`), imagePart(toB64(new Uint8Array(await img.arrayBuffer()))));
      }
    }
    return out;
  }

  // ---------- Ausfüllen ----------
  // Während der Anfrage: Scanner über dem Blatt mit Schritt und „Abbrechen“
  let ctrl = null;
  ai.onCancel(() => ctrl?.abort());
  // work(signal, step, track, retry): step(Text) = neuer Schritt, track(estimate(...)) startet Leiste und Restzeit,
  // retry = onRetry für generate (Hinweis bei Überlastung)
  // work gibt Text (Ergebnis), { error } (rot anzeigen) oder { missing } (fehlendes Material: Kontext-Schritt erneut) zurück
  async function run(label, work, { context = false, contextError = '' } = {}) {
    if (!ai.hasSheet()) return info('Öffne zuerst ein PDF oder Foto.', { error: true });
    if (!await confirmAdult()) return;
    if (context && !await askContext(contextError)) return;
    ctrl = new AbortController();
    ai.setBusy(true);
    let cur = label, eta = null, note = '', timer = 0, t0 = Date.now(), ok = false, missing = '';
    const paint = () => {
      if (!eta) return ai.scan(cur);
      const t = (Date.now() - t0) / 1000;
      ai.scan(cur, { p: progressAt(t, eta.est), eta: etaText(t, eta.est), note: note || `Schätzung: ${eta.lo} bis ${eta.hi} s${eta.learned >= 3 ? '' : ' (grob)'}` });
    };
    const step = s => { cur = s; paint(); ai.status(s); };
    const track = e => { eta = e; t0 = Date.now(); clearInterval(timer); timer = setInterval(paint, 250); paint(); };
    const retry = r => { note = `Die KI ist ausgelastet, neuer Versuch (${r.attempt} von 2) …`; paint(); };
    paint();
    ai.status(label);
    try {
      const r = await work(ctrl.signal, step, track, retry);
      missing = r?.missing || '';
      if (missing) ai.status(`Für dieses Blatt fehlt Material: ${missing}.`, true);
      else ai.status(r?.error ?? r, !!r?.error);
      ok = true;
    } catch (err) {
      ai.status(err.aborted ? 'Abgebrochen.' : err.message, !err.aborted);
      if (!err.aborted) info(err.message, { error: true });
    } finally {
      clearInterval(timer);
      if (ok && eta) { // Lauf merken, Leiste kurz voll zeigen
        remember(eta.base, (Date.now() - t0) / 1000);
        ai.scan(cur, { p: 1, eta: 'fertig', note: '' });
        await new Promise(r => setTimeout(r, 350));
      }
      ctrl = null;
      ai.scan(null);
      ai.setBusy(false);
    }
    if (missing) return run(label, work, { context, contextError: `Für dieses Blatt fehlt: ${missing}. Häng es an, sonst würde die KI nur raten.` });
  }
  async function sheetParts(onlyPage, marks) {
    const imgs = await ai.pageImages(marks);
    return imgs.flatMap((data, i) => (onlyPage && onlyPage !== i + 1 ? [] : [textPart(`Arbeitsblatt „${ai.sheetName()}“, Seite ${i + 1}:`), imagePart(data)]));
  }
  $('ki-fill').addEventListener('click', () => run('Blatt wird vorbereitet …', async (signal, step, track, onRetry) => {
    const marks = await ai.answerLines(); // Antwortlinien findet DeineSchrift selbst; die KI beantwortet sie nur noch
    const sheet = await sheetParts(undefined, marks);
    const parts = [...sheet, ...await materialParts()];
    if (partsBytes(parts) > MAX_BYTES) throw new Error('Blatt und Material sind zusammen zu groß (über 10 MB). Nimm weniger Material mit.');
    step(marks.length ? `Die KI beantwortet ${marks.length} Lücken …` : 'Die KI liest das Blatt …');
    // Ohne Linien weiß man die Zahl der Lücken nicht: ein Blatt dann wie 15 Lücken schätzen
    track(estimate(marks.length || 15, sheet.length / 2, material.filter(m => m.on).length));
    const answer = dropGuesses(marks.length
      ? await generate({ system: FILL_MARKS, parts, schema: SCHEMA_MARKS, temperature: 0.3, signal, onRetry })
      : await generate({ system: FILL, parts, schema: SCHEMA, temperature: 0.3, signal, onRetry }), material.some(m => m.on));
    // Verweist das Blatt auf Material, das nicht mitgeschickt wurde, wären die Antworten geraten: nichts eintragen
    const missing = String(answer?.fehlt ?? '').trim();
    if (missing && !material.some(m => m.on)) return { missing };
    const { filled, empty } = ai.addAiFields(answer, marks.length ? marks : undefined);
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const open = marks.length ? new Set((answer?.antworten || []).filter(a => a?.nr >= 1 && a.nr <= marks.length && !String(a.text ?? '').trim()).map(a => a.nr)).size : 0;
    const tip = !open ? '' : ` ${n(open, 'Lücke', 'Lücken')} leer gelassen, weil die Antwort nicht auf dem Blatt ` +
      (material.some(m => m.on) ? 'oder im Material steht.' : 'steht. Häng passendes Material an (z. B. ein Organigramm).');
    if (!filled && !empty) {
      if (open) return { error: 'Keine Antwort eingetragen.' + tip };
      console.warn('KI-Antwort ohne verwertbare Felder:', answer); // zur Fehlersuche
      const got = (marks.length ? answer?.antworten : answer)?.length || 0;
      return { error: got ? `Die KI hat ${got} Einträge geschickt, aber keiner passte zu einer Stelle auf dem Blatt. Versuch es noch einmal.`
        : 'Die KI hat keine Antworten geliefert. Versuch es noch einmal oder tippe auf eine Stelle und nutze „KI-Antwort“.' };
    }
    return [filled && `${n(filled, 'Antwort', 'Antworten')} eingetragen`, empty && `${n(empty, 'Feld', 'Felder')} leer`]
      .filter(Boolean).join(' · ') + ' – bitte prüfen.' + tip;
  }, { context: true }));
  const field = how => run('Die KI schreibt die Antwort …', async signal => {
    const f = ai.selectedBox();
    if (!f) throw new Error('Tippe zuerst ein Feld an.');
    if (how !== 'neu' && how !== 'antwort' && !f.text.trim()) throw new Error('Das Feld ist noch leer.');
    const task = how === 'kuerzer' ? `Kürze die bisherige Antwort deutlich: „${f.text}“`
      : how === 'neu' ? `Schreibe eine andere Antwort als bisher${f.text.trim() ? `: „${f.text}“` : '.'}` : 'Schreibe die Antwort.';
    const parts = [...await sheetParts(f.page), ...await materialParts(), textPart(`Stelle: Seite ${f.page}, box_2d ${JSON.stringify(f.box_2d)}. ${task}`)];
    const out = cleanAnswerText(await generate({ system: FIELD, parts, temperature: how === 'neu' ? 0.9 : 0.4, signal }));
    if (!out) throw new Error('Die KI hat keinen Text geliefert. Versuch es noch einmal.');
    if (/^\?+$/.test(out)) throw new Error('Die Antwort steht weder auf dem Blatt noch im Material. Häng passendes Material an (z. B. ein Organigramm) und versuch es noch einmal.');
    insertIntoField(out);
    return 'Antwort eingetragen (Beta) – bitte prüfen.';
  });
  for (const [id, how] of [['fb-ki', 'antwort'], ['fb-short', 'kuerzer'], ['fb-new', 'neu']]) {
    $(id).addEventListener('click', () => field(how));
  }
}
