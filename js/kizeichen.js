// KI-typische Zeichen so umschreiben, wie man sie von Hand schreiben würde. Ohne DOM, in Node testbar.
// Wird beim Zeichnen angewendet (layout.js) und vom Knopf „KI-Zeichen entfernen“ auf den Text im Feld.
// Bleiben: deutsche Anführungszeichen, •, ·, …, × und Mathezeichen; die zeichnet die Handschrift selbst.

// Pfeil-Varianten auf die Grundpfeile; die zeichnet layout.js aus Strich und Spitze (ohne „>“ nur als Strich)
const PFEILE = { '⟶': '→', '➔': '→', '➜': '→', '➡': '→', '⟹': '⇒', '⟵': '←', '⬅': '←', '⟸': '⇐' };
const ZEICHEN = { '«': '„', '»': '“', '‹': '‚', '›': '‘', '″': '"', '′': "'" };
// Emojis, Häkchen, Kreuze, Sterne, Kästchen (© ® ™ zählen technisch auch dazu, bleiben aber)
const BILD = /(?![©®™↔])[\p{Extended_Pictographic}✓✗✘★☆☐-☒\u{1F3FB}-\u{1F3FF}️⃣‍]/u;
const BILDER = new RegExp(`(?:${BILD.source})+`, 'gu');

export function kiZeichen(t) {
  return String(t ?? '')
    .replace(/[   - 　]/g, ' ')                     // geschützte und schmale Leerzeichen
    .replace(/[​‌⁠­]/g, '')                              // unsichtbare Zeichen (ZWJ erst mit den Emojis)
    .replace(/[⟶➔➜➡⟹⟵⬅⟸]️?/g, c => PFEILE[c[0]]).replace(/([→←↔⇒⇐⇔])️/g, '$1') // Pfeil-Varianten
    .replace(new RegExp(`(^|[ \\t])${BILDER.source}[ \\t]?`, 'gmu'), '$1')   // „✅ Fertig“ → „Fertig“
    .replace(BILDER, '')
    .replace(/[«»‹›″′]/g, c => ZEICHEN[c])
    .replace(/[—–‒―‐‑]/g, '-')                                                // lange Striche wie von Hand
    .replace(/^[ \t]*```[^\n]*\n?/gm, '').replace(/`([^`\n]*)`/g, '$1')       // Code-Markierungen
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')                              // [Text](Link) → Text
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1')              // fett
    .replace(/(^|\s)\*(\S[^*\n]*?)\*(?=[\s.,;:!?]|$)/gm, '$1$2')              // kursiv
    .replace(/^#{1,6}[ \t]+/gm, '').replace(/^>[ \t]?/gm, '')                 // Überschriften, Zitate
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')                   // Trennlinien --- ***
    .replace(/^([ \t]*)[*+▪◦●‣∙⁃·][ \t]+/gm, '$1- ');                         // Listenpunkte → „- “
}
