/**
 * Two extra pads on the Erae's preset bank, after the built-in presets. They live
 * here rather than in presets.js and formulas.js so the shared app does not carry
 * them. The pads show no names; this is where they are told apart.
 *
 * Each entry's `source` is what main.js's solve() takes, so it goes through the
 * same validation and the worker like any other shape. A null source is a pad
 * that starts empty, waiting for the player to draw a shape for it.
 */

// A spiralling wobble that the collaborator found by hand: the cosine's frequency
// grows with t, so the lobes crowd together toward the end of the sweep.
const WOBBLE = { kind: 'polar', r: '1 + 0.5cos(t*(1+t*0.666))' };

export const EXTRA_SHAPES = [
  { id: 'wobble', source: { kind: 'formula', formula: WOBBLE } },
  { id: 'custom', source: null },
];
