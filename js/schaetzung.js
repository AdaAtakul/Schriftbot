// „Von Hand etwa X–Y Minuten“: aus den echten Strichzeiten der aufgenommenen Zeichen (Punkt = [x, y, druck, ms]).
const LIFT_MS = 200;   // Stift absetzen und neu ansetzen, je Strich
const ITEM_MS = 60;    // Hand weiterführen, je Zeichen

export function handMs(pages) {
  let ms = 0;
  for (const page of pages) for (const it of page.items) {
    if (it.missing || it.caret || it.retrace) continue;
    ms += ITEM_MS;
    for (const st of it.strokes) ms += (st.at(-1)?.[3] || 0) + LIFT_MS;
  }
  return ms;
}

// Immer eine Spanne; '' ohne Schrift.
export function handZeitText(pages) {
  const min = handMs(pages) / 60000;
  if (min <= 0) return '';
  if (min < 0.75) return 'Von Hand unter 1 Minute';
  const lo = Math.max(1, Math.floor(min * 0.8)), hi = Math.max(lo + 1, Math.ceil(min * 1.25));
  return `Von Hand etwa ${lo}–${hi} Min.`;
}
