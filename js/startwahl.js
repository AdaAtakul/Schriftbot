// Startauswahl im Reiter „Eigene Schrift“: als Text schreiben, schnell oder komplett aufnehmen.
const KEY = 'startwahl';
export const WAHLEN = ['text', 'schnell', 'komplett'];

export function getWahl() { try { return localStorage.getItem(KEY); } catch { return null; } }
function setWahl(w) { try { localStorage.setItem(KEY, w); } catch {} }

// Von selbst nur ohne eigene Schrift und ohne frühere Wahl (ohne Speicher gibt es keine Wahl → Auswahl zeigen).
export const zeigeStartwahl = (done, wahl) => done === 0 && !WAHLEN.includes(wahl);
// Schnell aufnehmen: Variante 2 und 3 ausgeblendet, bis jeder Kleinbuchstabe einmal geschrieben ist.
export const variantVersteckt = (wahl, schnellFertig, i) => wahl === 'schnell' && !schnellFertig && i > 0;

// done: aufgenommene Zeichen der eigenen Schrift; goTo: Reiter wechseln; onWahl: Aufnahme neu zeichnen.
export function initStartwahl({ done, goTo, onWahl }) {
  const box = document.getElementById('setup-choice'), view = document.getElementById('view-aufnahme');
  const show = open => { box.hidden = !open; view.classList.toggle('startwahl-offen', open); };
  for (const b of box.querySelectorAll('[data-wahl]')) b.addEventListener('click', () => {
    setWahl(b.dataset.wahl);
    show(false);
    // Schnell und komplett laufen in den Einzel-Kästchen, „Text“ in der Aufnahme als ganzer Text.
    // Erst die Ansicht wählen, dann neu zeichnen: sonst werden die Kästchen in einem versteckten Bereich vermessen (winzig).
    document.querySelector(`[data-mode="${b.dataset.wahl === 'text' ? 'text' : 'einzeln'}"]`).click();
    onWahl();
  });
  document.getElementById('startwahl-menu').addEventListener('click', () => {
    show(true);
    goTo('aufnahme');
    box.querySelector('[data-wahl]').focus();
  });
  show(zeigeStartwahl(done, getWahl()));
}
