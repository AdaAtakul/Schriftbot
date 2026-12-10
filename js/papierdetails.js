// Papier-Details nur fürs Bild-Export (PNG): Lochrand, Spirale, Collegeblock-Kopf, abgerissene Kante, Recyclingpapier.
// Alles in mm, unter der Schrift gezeichnet. Zufall ist fest (gleiche Seite = gleiches Bild).

// Welche Details zu welchem Papier gehören (Dunkel und Blanko bekommen keine Kante/Kopf/Spirale).
export function detailsFor(paper = '', paperColor) {
  if (paperColor === 'dunkel') return [];
  const list = [];
  if (paper === 'liniert-breit' || paper === 'liniert-schmal') list.push('kopf');
  else if (paper === 'schulheft') list.push('loch');
  else if (paper.startsWith('kariert')) list.push('spirale');
  else if (paper === 'gepunktet') list.push('kante');
  if (paperColor === 'gelb') list.push('recycling');
  return list;
}

const rng = seed => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

const DRAW = {
  kopf(ctx, w, h) {
    ctx.fillStyle = '#e6f1fb';
    ctx.fillRect(0, 0, w, 11);
    ctx.fillStyle = '#b5d4f4';
    ctx.fillRect(0, 11, w, 0.3);
    ctx.fillStyle = '#e24b4a';
    ctx.fillRect(14, 0, 0.3, h); // roter Korrekturrand
    ctx.fillRect(15.2, 0, 0.15, h);
  },
  loch(ctx, w, h) {
    for (const y of [h / 2 - 40, h / 2 + 40]) {
      ctx.beginPath();
      ctx.arc(9, y, 3, 0, 2 * Math.PI);
      ctx.fillStyle = '#d3d1c7'; // Loch zeigt den Untergrund
      ctx.fill();
      ctx.lineWidth = 0.3;
      ctx.strokeStyle = '#b4b2a9';
      ctx.stroke();
    }
  },
  spirale(ctx, w) {
    ctx.lineCap = 'round';
    for (let x = 12; x < w - 8; x += 8) {
      ctx.beginPath();
      ctx.arc(x, 6, 1.1, 0, 2 * Math.PI);
      ctx.fillStyle = '#d3d1c7';
      ctx.fill();
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = '#5f5e5a';
      ctx.beginPath();
      ctx.moveTo(x, 0.5);
      ctx.bezierCurveTo(x + 2.2, 1.5, x + 2.2, 9.5, x, 10);
      ctx.stroke();
    }
  },
  kante(ctx, w) {
    const r = rng(7);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    for (let x = 0; x <= w; x += 2) ctx.lineTo(x, 3 + r() * 3);
    ctx.lineTo(w, 0);
    ctx.closePath();
    ctx.clip();
    ctx.clearRect(0, 0, w, 7); // abgerissen: oben bleibt Transparenz
    ctx.restore();
    ctx.fillStyle = '#d3d1c7';
    for (let x = 4; x < w; x += 4) { ctx.beginPath(); ctx.arc(x, 9.5, 0.35, 0, 2 * Math.PI); ctx.fill(); } // Perforation
  },
  recycling(ctx, w, h) {
    const r = rng(11);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(120, 105, 80, 0.22)';
    ctx.lineWidth = 0.15;
    ctx.beginPath();
    for (let i = 0; i < 260; i++) {
      const x = r() * w, y = r() * h, a = r() * Math.PI, l = 1 + r() * 2.5;
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    }
    ctx.stroke();
  },
};

export function drawPaperDetails(ctx, details, w, h) {
  for (const d of details) { ctx.save(); DRAW[d](ctx, w, h); ctx.restore(); }
}
