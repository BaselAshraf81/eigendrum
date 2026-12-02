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

// Real mbira tines are bending metal bars, tuned by length, and this app solves membranes.
// So this is the membrane approximation: each lobe is its own small drum, tuned by its size.
//
// A drum's pitch goes as one over its size, so the radii shrink by a near-constant
// ratio from left to right and each lobe sounds roughly one scale step above the
// last. The radii were chosen by solving the shape and striking each lobe's centre;
// the pitches still come from the solve.
const LOBE_RADII = [1, 0.87, 0.76, 0.66, 0.58];
// A neck much narrower than a lobe only lets a lobe's low modes leak through it
// weakly, so the lobes ring almost independently but still feel each other. At the
// default node budget the neck is about five mesh cells across, so it is resolved.
const NECK_W = 0.5;
const NECK_LEN = 0.5;
// Points per half circle. Enough to read as round without crowding the vertex budget.
const ARC_STEPS = 16;

/**
 * A row of round lobes joined by narrow necks, largest on the left, counter-clockwise
 * from the left end of the largest lobe: along the bottom to the right, back along the top.
 */
export function mbiraOutline() {
  const half = NECK_W / 2;
  const lobes = [];
  let x = 0;
  for (let i = 0; i < LOBE_RADII.length; i++) {
    const r = LOBE_RADII[i];
    // Where a neck meets the circle, measured from the lobe's horizontal axis.
    const gap = Math.asin(half / r);
    lobes.push({ cx: x + r, r, left: i > 0 ? gap : 0, right: i < LOBE_RADII.length - 1 ? gap : 0 });
    x += 2 * r + NECK_LEN;
  }
  const arc = (lobe, from, to) => {
    const pts = [];
    for (let s = 0; s <= ARC_STEPS; s++) {
      const a = from + ((to - from) * s) / ARC_STEPS;
      pts.push({ x: lobe.cx + lobe.r * Math.cos(a), y: lobe.r * Math.sin(a) });
    }
    return pts;
  };
  const outline = [];
  // Bottom halves, left to right: from the left neck (or the far left) down and round to the right neck.
  for (const lobe of lobes) outline.push(...arc(lobe, Math.PI + lobe.left, 2 * Math.PI - lobe.right));
  // Top halves, right to left.
  for (let i = lobes.length - 1; i >= 0; i--) {
    const lobe = lobes[i];
    outline.push(...arc(lobe, lobe.right, Math.PI - lobe.left));
  }
  // The two end lobes have no neck on their outer side, so the bottom and top arcs
  // meet in a shared point there; keep one copy.
  return outline.filter((p, i) => {
    const q = outline[(i + 1) % outline.length];
    return Math.hypot(p.x - q.x, p.y - q.y) > 1e-9;
  });
}

export const EXTRA_SHAPES = [
  { id: 'wobble', source: { kind: 'formula', formula: WOBBLE } },
  { id: 'mbira', source: { kind: 'custom', polygon: mbiraOutline() } },
];
