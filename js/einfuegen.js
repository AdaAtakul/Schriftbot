// Text aus Claude (oder einer anderen Quelle) bereinigen und einsetzen. Ohne DOM, in Node testbar.

// Formatierungsreste entfernen, damit die Handschrift nichts Fremdes rot markiert:
// Markdown-Fett/Kursiv, Überschriften-Rauten, Aufzählungspunkte, Pfeile, Häkchen und Emojis.
// Formeln aus ChatGPT (LaTeX) in einfache Schreibweise: \frac{a}{b} → a/b, \times → ×, ½ → 1/2 …
// shortcut: Brüche werden mit Schrägstrich geschrieben, nicht gestapelt; upgrade: gestapelter Bruch im Layout
const BRUCH = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅛': '1/8' };
const LATEX = { times: '×', div: '÷', cdot: '×', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', approx: '≈', pi: 'π', infty: '∞', sum: '∑', pm: '+-', rightarrow: '-', to: '-' };
export function formelnEinfach(t) {
  let s = String(t ?? '');
  s = s.replace(/\$\$?([^$]+)\$\$?/g, '$1').replace(/\\\(|\\\)|\\\[|\\\]/g, '');
  for (let i = 0; i < 3; i++) s = s.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a, b) => `${/^[\w.]+$/.test(a) ? a : `(${a})`}/${/^[\w.]+$/.test(b) ? b : `(${b})`}`);
  s = s.replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\^\{([^{}]*)\}/g, '^$1').replace(/_\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:left|right)/g, '').replace(/\\([a-zA-Z]+)/g, (m, k) => LATEX[k] ?? m);
  return s.replace(/[½⅓⅔¼¾⅕⅛]/g, c => BRUCH[c]);
}

export function cleanPasted(t) {
  return formelnEinfach(String(t ?? '')).replace(/\r\n?/g, '\n')
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/(^|\s)\*(\S[^*\n]*?)\*(?=\s|$)/g, '$1$2')
    .replace(/^#{1,6}\s+/gm, '').replace(/^[ \t]*[•*·▪◦-][ \t]+/gm, '• ').replace(/[→⇒➔]/g, '-').replace(/[✓✔]/g, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Ersatz für Zeichen, die in der Schrift fehlen: typografische Zeichen → einfache, Akzente weg, sonst entfernen.
const ERSATZ = {
  '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‘': "'", '’': "'", '‚': ',', '‹': "'", '›': "'",
  '–': '-', '—': '-', '−': '-', '…': '...', '•': '-', '·': '-', '→': '-', '×': 'x', '÷': ':', ' ': ' ',
};
export function ersatzFuer(c) {
  if (c in ERSATZ) return ERSATZ[c];
  const a = c.normalize('NFD').replace(/\p{M}/gu, '');
  return a !== c ? a : '';
}

// Die fehlenden Zeichen im Text ersetzen. changes: Liste { von, nach, anzahl } für die Rückfrage.
export function ersetzeFehlende(text, fehlend) {
  const changes = [];
  let out = String(text);
  for (const c of new Set(fehlend)) {
    const anzahl = out.split(c).length - 1;
    if (!anzahl) continue;
    const nach = ersatzFuer(c);
    out = out.split(c).join(nach);
    changes.push({ von: c, nach, anzahl });
  }
  return { text: out, changes };
}

// Neuen Text einsetzen: ersetzen oder mit Leerzeile anhängen.
export function mergeText(current, incoming, mode) {
  if (mode === 'append' && current.trim()) return current.replace(/\s+$/, '') + '\n\n' + incoming;
  return incoming;
}

export const wordCount = t => (String(t).trim().match(/\S+/g) || []).length;
