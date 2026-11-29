/**
 * Two extra shapes on the Erae's preset bank, after the built-in presets. They
 * live here rather than in presets.js and formulas.js so the shared app does not
 * carry them. The pads show no names; this is where they are told apart.
 *
 * Each entry's `source` is what main.js's solve() takes, so both go through the
 * same validation and the worker like any other shape.
 */

// A spiralling wobble that the collaborator found by hand: the cosine's frequency
// grows with t, so the lobes crowd together toward the end of the sweep.
const WOBBLE = { kind: 'polar', r: '1 + 0.5cos(t*(1+t*0.666))' };

const BODY_W = 4.1;
const BODY_H = 3;
const TONGUE_W = 0.8;
const SLOT_W = 0.3;
// How far each slot is cut down from the top edge. A tongue is as long as its slot is deep,
// and varied lengths are what give a tongue drum its different notes.
const SLOT_DEPTHS = [1.7, 2.1, 1.7];

/**
 * A slab with narrow slots cut in from the top edge, leaving four tongues
 * fixed at the bottom and free at the top, like a tongue drum or an mbira.
 * Counter-clockwise from the bottom left.
 */
export function mbiraOutline() {
  const outline = [
    { x: 0, y: 0 },
    { x: BODY_W, y: 0 },
    { x: BODY_W, y: BODY_H },
  ];
  // Walk the top edge from right to left, dipping into each slot.
  for (let s = SLOT_DEPTHS.length - 1; s >= 0; s--) {
    const left = (s + 1) * TONGUE_W + s * SLOT_W;
    const right = left + SLOT_W;
    outline.push({ x: right, y: BODY_H }, { x: right, y: BODY_H - SLOT_DEPTHS[s] }, { x: left, y: BODY_H - SLOT_DEPTHS[s] }, { x: left, y: BODY_H });
  }
  outline.push({ x: 0, y: BODY_H });
  return outline;
}

export const EXTRA_SHAPES = [
  { id: 'wobble', source: { kind: 'formula', formula: WOBBLE } },
  { id: 'mbira', source: { kind: 'custom', polygon: mbiraOutline() } },
];
