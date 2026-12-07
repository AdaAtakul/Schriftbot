// Eigene Striche auf dem Blatt: Datenmodell, Radieren, Rückgängig. Nur reine Funktionen, getestet in tests/striche.test.mjs.
// Strich: { id, page, pen, color, w, pts: [[x, y, druck], …] } – x/y und Breite w in mm ab der linken oberen Seitenecke.
// Radierstelle in der DeineSchrift-Schrift: { id, page, erase: true, r, pts: [[x, y], …] } – ein Wisch, Radius r in mm.
// Sie liegt im selben Stand wie die Striche (ein Rückgängig-Stapel) und bleibt am Ort, auch wenn sich der Text ändert.

const r2 = n => Math.round(n * 100) / 100;
const uid = () => Math.random().toString(36).slice(2, 10);
const finite = n => typeof n === 'number' && Number.isFinite(n);

// Aus den Punkten von attachPen ([x, y, druck, ms] in mm) einen Strich machen; Aussehen wird beim Zeichnen festgehalten
export const makeStroke = (page, points, { pen, color, w }) =>
  ({ id: uid(), page, pen, color, w, pts: points.map(([x, y, p]) => [r2(x), r2(y), r2(p)]) });

// Daten aus dem Speicher prüfen: kaputte Einträge fallen weg, statt später beim Zeichnen abzustürzen
const validMark = m => finite(m.r) && m.r > 0 && Array.isArray(m.pts) && m.pts.length &&
  m.pts.every(q => Array.isArray(q) && finite(q[0]) && finite(q[1]));
export function cleanStrokes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(s => s && typeof s.id === 'string' && Number.isInteger(s.page) && s.page >= 0 && (s.erase === true ? validMark(s) :
      typeof s.pen === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) && finite(s.w) && s.w > 0 &&
      Array.isArray(s.pts) && s.pts.length && s.pts.every(q => Array.isArray(q) && q.length >= 3 && finite(q[0]) && finite(q[1]) && finite(q[2]))))
    .map(({ id, page, erase, r, pen, color, w, pts }) => (erase === true
      ? { id, page, erase, r, pts: pts.map(([x, y]) => [x, y]) }
      : { id, page, pen, color, w, pts: pts.map(([x, y, p]) => [x, y, p]) }));
}

// Abstand von (x, y) zur Strecke a–b
function segDist(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

export function hitStroke(st, x, y, r) {
  if (st.erase) return false; // Radierstellen selbst radiert man nicht
  const lim = r + st.w / 2, p = st.pts;
  if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) <= lim;
  for (let i = 1; i < p.length; i++) if (segDist(x, y, p[i - 1], p[i]) <= lim) return true;
  return false;
}

// Nichts getroffen → dieselbe Liste zurück, damit kein leerer Rückgängig-Schritt entsteht
export function eraseWhole(list, page, x, y, r) {
  const out = list.filter(s => s.page !== page || !hitStroke(s, x, y, r));
  return out.length === list.length ? list : out;
}

// Punkte so verdichten, dass zwischen zwei Punkten höchstens `step` mm liegen (Druck wird mitgezogen)
function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay, ap] = pts[i - 1], [bx, by, bp] = pts[i];
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
    for (let k = 1; k < n; k++) out.push([r2(ax + (bx - ax) * k / n), r2(ay + (by - ay) * k / n), r2(ap + (bp - ap) * k / n)]);
    out.push(pts[i]);
  }
  return out;
}

// Genau radieren: getroffene Striche an der Radierstelle teilen; Reste unter 2 Punkten fallen weg
export function erasePrecise(list, page, x, y, r) {
  let changed = false;
  const out = [];
  for (const s of list) {
    if (s.page !== page || !hitStroke(s, x, y, r)) { out.push(s); continue; }
    changed = true;
    const lim = r + s.w / 2;
    let run = [];
    const flush = () => { if (run.length >= 2) out.push({ ...s, id: uid(), pts: run }); run = []; };
    for (const q of densify(s.pts, Math.max(r / 2, 0.05))) {
      if (Math.hypot(q[0] - x, q[1] - y) <= lim) flush();
      else run.push(q);
    }
    flush();
  }
  return changed ? out : list;
}

// Rückgängig-Stapel aus Ständen der Strichliste (Stände werden nie verändert, nur ersetzt)
const MAX_STEPS = 100;
export function history(initial) {
  let states = [initial], i = 0;
  return {
    current: () => states[i],
    canUndo: () => i > 0,
    canRedo: () => i < states.length - 1,
    push(state) {
      states = states.slice(0, i + 1).concat([state]);
      if (states.length > MAX_STEPS + 1) states.shift();
      i = states.length - 1;
    },
    undo: () => (i > 0 ? states[--i] : null),
    redo: () => (i < states.length - 1 ? states[++i] : null),
    reset(state) { states = [state]; i = 0; },
  };
}

// Als Items für drawPage und die Exporte: eine Seite in mm, Aussehen je Strich
export const toItems = (list, page) => list.filter(s => s.page === page && !s.erase)
  .map(s => ({ x: 0, y: 0, s: 1, strokes: [s.pts], color: s.color, pen: s.pen, size: s.w }));

// DeineSchrift-Schrift einer Seite an den Radierstellen genau ausschneiden (Vorschau und Export).
// Die Stellen werden in die Koordinaten jedes Buchstabens umgerechnet; der Buchstabe behält Lage, Größe und Aussehen.
// Nichts getroffen → dieselbe Liste zurück. size: Stiftbreite der Schrift wie bei drawPage.
// Rahmen eines Buchstabens in seinen eigenen Einheiten [x0, y0, x1, y1]; je Strich-Liste nur einmal gerechnet
const boxes = new WeakMap();
function localBox(it) {
  let b = boxes.get(it.strokes);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const st of it.strokes) for (const [x, y] of st) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    boxes.set(it.strokes, b);
  }
  return b;
}
// Rahmen eines Buchstabens auf der Seite in mm (auch gedreht), mit pad mm Rand; für das Neuzeichnen nur eines Ausschnitts
export function itemBox(it, pad = 0) {
  if (it.missing || !it.strokes?.length) return [it.x - pad, it.y - 2 * it.s - pad, it.x + (it.w || 0) + pad, it.y + it.s + pad];
  const [a, b, c, d] = localBox(it), co = Math.cos(it.rot || 0), si = Math.sin(it.rot || 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [lx, ly] of [[a, b], [c, b], [a, d], [c, d]]) {
    const x = it.x + it.s * (lx * co - ly * si), y = it.y + it.s * (lx * si + ly * co);
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

export function eraseText(items, marks, size) {
  if (!marks.length) return items;
  let changed = false;
  const out = items.map(it => {
    if (it.missing || !it.strokes?.length) return it;
    const w = (it.size ?? size) * (it.ink || 1), c = Math.cos(it.rot || 0), sn = Math.sin(it.rot || 0);
    const [x0, y0, x1, y1] = localBox(it);
    const start = it.strokes.map((pts, k) => ({ id: String(k), page: 0, w, pts }));
    let list = start;
    for (const m of marks) {
      const r = m.r / it.s, pad = r + w;
      for (const [px, py] of m.pts) {
        const dx = px - it.x, dy = py - it.y, lx = (dx * c + dy * sn) / it.s, ly = (dy * c - dx * sn) / it.s; // in den Buchstaben zurückdrehen
        if (lx < x0 - pad || lx > x1 + pad || ly < y0 - pad || ly > y1 + pad) continue;
        list = erasePrecise(list, 0, lx, ly, r);
      }
    }
    if (list === start) return it;
    changed = true;
    return { ...it, strokes: list.map(s => s.pts) };
  });
  return changed ? out : items;
}
