/**
 * Where everything sits on the Erae's API zone. Pure maths, no DOM: given the
 * zone size it returns named rectangles in LED units, { x, y, w, h }, with
 * y = 0 the bottom row like the rest of the Erae code.
 *
 * On the usual 42 x 24 surface:
 *   columns 0 to 7    three faders (pitch, ring-out, mallet)
 *   columns 8 and 9   dark, so a strike near the drum's edge cannot land on a fader
 *   columns 10 to 32  the drum
 *   columns 33 to 41  preset pads and the pen pad, tension strip at the edge
 *
 * Every preset is a 2 x 2 pad with a dark LED on each side. The note name sits
 * above the pads when there is room for it, and is left off when the preset
 * bank is long enough to need those rows.
 */

const FADER_W = 2;
// Faders are 2 wide with a dark column after each, so the last one ends at column 7.
const FADERS_W = 8;
// Two dark columns between the last fader and the drum, as a left-handed strike lands close to the edge.
const GAP = 2;
const RIGHT = 9;
// Below this width the drum would be squeezed to nothing, so it gets the whole zone.
const MIN_WIDTH_FOR_CONTROLS = 34;
const NOTE_H = 5;
const PAD = 2;
const PAD_STEP = 3; // a 2 x 2 pad and one dark LED
const PEN_W = 3;

export const FADERS = ['pitch', 'bright', 'mallet'];

export const contains = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** The pads of the drawing canvas along the bottom edge: clear at the left, undo in the middle, done at the right. */
export function penPads(width) {
  return {
    clear: { x: 0, y: 0, w: PEN_W, h: PAD },
    undo: { x: Math.floor((width - PEN_W) / 2), y: 0, w: PEN_W, h: PAD },
    done: { x: width - PEN_W, y: 0, w: PEN_W, h: PAD },
  };
}

/** presetCount: how many preset pads to place. Pads that do not fit are left out. */
export function layout(width, height, presetCount) {
  if (width < MIN_WIDTH_FOR_CONTROLS) {
    return { drum: { x: 0, y: 0, w: width, h: height }, faders: [], note: null, presets: [], draw: null, tension: null, left: null, right: null };
  }
  const drum = { x: FADERS_W + GAP, y: 0, w: width - FADERS_W - GAP - RIGHT, h: height };
  const faders = FADERS.map((name, i) => ({ name, x: i * (FADER_W + 1), y: 0, w: FADER_W, h: height }));
  const left = { x: 0, y: 0, w: FADERS_W, h: height };

  const right = width - RIGHT;
  const rightPanel = { x: right, y: 0, w: RIGHT, h: height };
  const below = height - NOTE_H - 1;
  const tension = { x: width - 2, y: 0, w: 2, h: below };

  // The pen pad is 3 wide, so it takes a row of its own after the last preset row.
  const cols = 2;
  const penRow = Math.ceil(presetCount / cols);
  const rowsWithNote = Math.floor((below + 1) / PAD_STEP);
  const noteFits = penRow < rowsWithNote;
  const rows = noteFits ? rowsWithNote : Math.floor(height / PAD_STEP);
  const note = noteFits ? { x: right, y: height - NOTE_H, w: RIGHT, h: NOTE_H } : null;

  // Pads run top row first, reading left to right. The first pad column leaves the
  // column next to the drum dark, and the second ends a column short of the strip.
  const top = noteFits ? below : height - 1;
  const rowY = (r) => top - PAD - r * PAD_STEP;
  const presets = [];
  for (let k = 0; k < Math.min(presetCount, cols * rows); k++) {
    presets.push({ index: k, x: right + 1 + (k % cols) * PAD_STEP, y: rowY(Math.floor(k / cols)), w: PAD, h: PAD });
  }
  const draw = penRow < rows ? { x: right + 1, y: rowY(penRow), w: PEN_W, h: PAD } : null;
  return { drum, faders, note, presets, draw, tension, left, right: rightPanel };
}
