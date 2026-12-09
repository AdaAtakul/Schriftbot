// Arbeitsblatt einlesen: PDF (über pdf.js, erst bei Bedarf geladen) oder Foto/Bild.
// Jede Seite wird mit 200 dpi gerastert; aus dem PDF kommt zusätzlich der Text mit Position.
import './polyfill.js';
export const DPI = 200;
const MAX_PAGES = 20;
const MAX_IMAGE_W = Math.round(210 / 25.4 * DPI); // Fotos auf A4-Breite bei 200 dpi verkleinern
// Höchstens so viele Bildpunkte je Seite (≈ A4 bei 200 dpi). Größere Seiten (Scans mit riesigem Seitenformat)
// werden kleiner gerastert: iPads verweigern Canvas über ~16,7 Mio. Bildpunkte, und der Speicher reicht sonst nicht.
const MAX_PX = 1654 * 2339 * 1.1;
const MAX_MM = 320;        // breitere Seiten gelten wie Fotos als A4-breit
const OPEN_MS = 30000;     // so lange darf das Öffnen dauern, dann eine klare Meldung statt endlosem Laden

let lib;
async function pdfjs() {
  if (!lib) {
    const l = await import('../vendor/pdfjs/pdf.min.mjs');
    // Eigene Hülle für den Worker: lädt erst die Ergänzungen für ältere iPads (Promise.withResolvers), dann pdf.js
    l.GlobalWorkerOptions.workerSrc = new URL('./pdfworker.js', import.meta.url).href;
    lib = l;
  }
  return lib;
}

const timeout = (promise, ms, message) => Promise.race([
  promise, new Promise((_, fail) => setTimeout(() => fail(new Error(message)), ms)),
]);

// Verständliche Meldungen für typische PDF-Fehler
function pdfError(err) {
  if (err?.name === 'PasswordException') return new Error('Das PDF ist mit einem Passwort geschützt. Bitte ohne Passwort speichern und erneut öffnen.');
  if (err?.name === 'InvalidPDFException') return new Error('Die Datei ist kein gültiges PDF oder beschädigt.');
  return err;
}

const toBlob = (canvas, type, quality) => new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('Zu wenig Speicher für diese Seite. Bitte ein kleineres PDF oder weniger Seiten öffnen.')), type, quality));
export { toBlob };

export const isPdf = file => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

// onPage({ canvas, w, h (mm), dpmm, items, index, count }) wird je Seite aufgerufen.
// opts.maxPages: höchstens so viele Seiten rastern (der Rest wird gar nicht erst gezeichnet).
// opts.dpi: feiner rastern (nur PDF), z. B. 400 für den Buchstaben-Scan.
export async function importFile(file, onPage, opts = {}) {
  // opts.signal: { aborted } – wird vor jeder Seite geprüft (Abbrechen-Knopf)
  if (isPdf(file)) return importPdf(file, onPage, opts.maxPages || MAX_PAGES, opts.signal, opts.dpi || DPI);
  let bmp;
  try { bmp = await createImageBitmap(file); } catch {
    throw new Error('Dieses Bildformat kann der Browser nicht öffnen (z. B. HEIC). Bitte als JPG oder PNG speichern.');
  }
  const scale = Math.min(1, MAX_IMAGE_W / bmp.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height); // transparente PNGs
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const dpmm = canvas.width / 210; // Bild gilt als A4-breit
  await onPage({ canvas, w: 210, h: canvas.height / dpmm, dpmm, items: [], index: 0, count: 1 });
  return 1;
}

async function importPdf(file, onPage, maxPages, signal, dpi) {
  const { getDocument, Util } = await timeout(pdfjs(), OPEN_MS, 'Der PDF-Leser konnte nicht geladen werden. Bitte Internetverbindung prüfen und erneut versuchen.');
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
    isEvalSupported: false,
  });
  let doc;
  try {
    doc = await timeout(task.promise, OPEN_MS, 'Das PDF ließ sich nicht öffnen (Zeitüberschreitung). Bitte erneut versuchen.');
  } catch (err) {
    task.destroy();
    throw pdfError(err);
  }
  const count = Math.min(doc.numPages, maxPages);
  try {
    for (let n = 1; n <= count; n++) {
      if (signal?.aborted) break;
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      // Obergrenze wächst mit der Auflösung, bleibt aber unter der iPad-Grenze (A4 bei 400 dpi ≈ 15,5 Mio.)
      const maxPx = Math.min(16e6, MAX_PX * (dpi / DPI) ** 2);
      const vp = page.getViewport({ scale: Math.min(dpi / 72, Math.sqrt(maxPx / (base.width * base.height))) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const text = await page.getTextContent();
      const items = text.items.filter(it => it.str).map(it => {
        const t = Util.transform(vp.transform, it.transform);
        return { str: it.str, x: t[4], y: t[5], w: it.width * vp.scale, h: Math.hypot(t[2], t[3]) };
      });
      // Echte Seitengröße in mm; riesige Seiten (Scan-Apps speichern oft 72 dpi = Pixel als Punkte) gelten als A4-breit
      const realW = base.width * 25.4 / 72;
      const dpmm = realW > MAX_MM ? canvas.width / 210 : vp.scale * 72 / 25.4;
      await onPage({ canvas, w: canvas.width / dpmm, h: canvas.height / dpmm, dpmm, items, index: n - 1, count });
      page.cleanup();
    }
  } finally {
    doc.destroy();
  }
  return doc.numPages;
}

// Inhalt eines PDFs für den KI-Tab: Text aller Seiten (bis 40). Seiten mit wenig Text (Scan, Schaubild wie ein
// Organigramm) kommen zusätzlich als JPEG-Foto mit, höchstens maxImages; imagePages nennt ihre Seitennummern.
export const SCAN_CHARS = 300; // weniger Text auf einer Seite: als Bild mitschicken
export async function pdfContent(file, maxImages = 0) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
    isEvalSupported: false,
  }).promise;
  try {
    const pages = Math.min(doc.numPages, 40), texts = [], images = [], imagePages = [];
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const t = tc.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
      texts.push(t);
      if (images.length < maxImages && t.replace(/\s/g, '').length < SCAN_CHARS) {
        const vp = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        images.push(await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.85)));
        imagePages.push(n);
        canvas.width = canvas.height = 0;
      }
      page.cleanup();
    }
    const text = texts.map((t, i) => (t && pages > 1 ? `[Seite ${i + 1}]\n` : '') + t).filter(Boolean).join('\n\n');
    return { text, pages: doc.numPages, images, imagePages };
  } finally {
    doc.destroy();
  }
}
