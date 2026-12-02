/**
 * Paints the side controls into an LED image that already holds the drum.
 * Rectangles come from layout.js; values arrive as 0 to 1 so this module never
 * needs to know a slider's units.
 */

// Kept dim beside the drum so the eye goes to the membrane first. None of these
// is red or blue, which the drum uses for the two signs of displacement.
const FADER_COLOURS = {
  pitch: { track: [10, 9, 7], fill: [58, 52, 42], handle: [210, 195, 170] }, // warm white
  bright: { track: [12, 7, 0], fill: [78, 44, 0], handle: [235, 140, 10] }, // amber
  mallet: { track: [0, 10, 4], fill: [8, 66, 28], handle: [60, 215, 105] }, // green
};
const NOTE = [190, 180, 160];
const PRESET_IDLE = [40, 33, 8];
const PRESET_ON = [235, 195, 25]; // chrome yellow marks the selection, as on screen
// One brighter corner on a pad that holds the player's own outline.
const CUSTOM_IDLE = [130, 108, 26];
const CUSTOM_ON = [255, 250, 225];
// A pad is only 2 x 2, so its outline is its fill: an empty pad lights two opposite corners instead.
const EMPTY = [24, 20, 5];
// Violet is not used anywhere else on the surface, so the pen is never mistaken for a preset.
const DRAW_IDLE = [44, 12, 64];
const DRAW_TIP = [215, 110, 255];
const TENSION_IDLE = [14, 14, 14];
const TENSION_LIT = [96, 96, 96];
const TENSION_TIP = [255, 255, 255];

// A 3 x 5 LED font, top row first, only the characters a note name needs.
const GLYPHS = Object.assign(Object.create(null), {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'],
  '#': ['#.#', '###', '#.#', '###', '#.#'],
  0: ['###', '#.#', '#.#', '#.#', '###'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '##.', '..#', '##.'],
  6: ['.##', '#..', '###', '#.#', '###'],
  7: ['###', '..#', '.#.', '.#.', '.#.'],
  8: ['###', '#.#', '###', '#.#', '###'],
  9: ['###', '#.#', '###', '..#', '##.'],
});

const textWidth = (s) => s.length * 4 - 1;

function put(rgb, width, i, j, c) {
  const o = (j * width + i) * 3;
  rgb[o] = c[0];
  rgb[o + 1] = c[1];
  rgb[o + 2] = c[2];
}

export function fillRect(rgb, width, r, c) {
  for (let j = r.y; j < r.y + r.h; j++) {
    for (let i = r.x; i < r.x + r.w; i++) put(rgb, width, i, j, c);
  }
}

function fader(rgb, width, r, value, colours) {
  // Bottom is the minimum. Even at zero the bottom row is the handle, so you can see where it is.
  const top = Math.min(r.h - 1, Math.round(value * (r.h - 1)));
  for (let j = 0; j < r.h; j++) {
    const c = j === top ? colours.handle : j < top ? colours.fill : colours.track;
    for (let i = 0; i < r.w; i++) put(rgb, width, r.x + i, r.y + j, c);
  }
}

/** The pen pad holds a pen as a rising diagonal: the bright LED is the nib, bottom left. */
function drawButton(rgb, width, r, ground) {
  fillRect(rgb, width, r, ground);
  put(rgb, width, r.x, r.y, DRAW_TIP);
  put(rgb, width, r.x + 1, r.y + 1, DRAW_TIP.map((v) => v >> 1));
  if (r.w > 2) put(rgb, width, r.x + 2, r.y + 1, DRAW_TIP.map((v) => v >> 2));
}
const mix = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));

/**
 * One shape pad. A finger holding it turns it toward the pen's violet as the hold
 * fills, so the player sees the editor coming before it opens.
 */
function presetPad(rgb, width, r, values) {
  const on = r.index === values.selected;
  const holding = values.holding && values.holding.index === r.index ? values.holding.progress : -1;
  if (values.empty.has(r.index) && holding < 0) {
    fillRect(rgb, width, r, [0, 0, 0]);
    put(rgb, width, r.x, r.y + r.h - 1, EMPTY);
    put(rgb, width, r.x + r.w - 1, r.y, EMPTY);
    return;
  }
  const ground = on ? PRESET_ON : PRESET_IDLE;
  fillRect(rgb, width, r, holding >= 0 ? mix(ground, DRAW_TIP, holding) : ground);
  if (holding < 0 && values.custom.has(r.index)) put(rgb, width, r.x, r.y + r.h - 1, on ? CUSTOM_ON : CUSTOM_IDLE);
}
function text(rgb, width, r, s) {
  // The octave goes first when space is short: the letter matters more than the digit.
  if (textWidth(s) > r.w) s = s.replace(/\d+$/, '');
  if (textWidth(s) > r.w) return;
  let x = r.x + Math.floor((r.w - textWidth(s)) / 2);
  for (const ch of s) {
    const g = GLYPHS[ch];
    if (!g) return;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (g[row][col] === '#') put(rgb, width, x + col, r.y + r.h - 1 - row, NOTE);
      }
    }
    x += 4;
  }
}

/**
 * ui: the layout. values: { faders: { pitch, bright, mallet } as 0 to 1,
 * note: a name like 'F#3' or '', selected: index of the lit preset or -1,
 * tension: 0 to 1, or -1 when no finger holds the strip, custom: a Set of
 * pads holding a drawn outline, empty: a Set of pads with no shape at all,
 * holding: { index, progress } for a pad being held, progress 0 to 1, or null }.
 */
export function paintControls(rgb, width, ui, values) {
  for (const r of ui.faders) fader(rgb, width, r, values.faders[r.name], FADER_COLOURS[r.name]);
  if (ui.note && values.note) text(rgb, width, ui.note, values.note);
  for (const r of ui.presets) presetPad(rgb, width, r, values);
  if (ui.draw) drawButton(rgb, width, ui.draw, DRAW_IDLE);
  if (ui.tension) {
    const t = ui.tension;
    fillRect(rgb, width, t, TENSION_IDLE);
    if (values.tension >= 0) {
      // Row 0 is the bottom. Lit from there up to the finger, whose own LED is the brightest.
      const at = t.y + Math.round(values.tension * (t.h - 1));
      fillRect(rgb, width, { x: t.x, y: t.y, w: t.w, h: at - t.y }, TENSION_LIT);
      fillRect(rgb, width, { x: t.x, y: at, w: t.w, h: 1 }, TENSION_TIP);
    }
  }
}
