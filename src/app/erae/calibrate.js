/**
 * Pressure calibration. No DOM apart from localStorage.
 *
 * The Erae reports pressure as a float from 0 upward, but how much of that range
 * a finger actually reaches depends on the finger and on the silicone skin. So a
 * light and a hard press are measured once, and every reading is then mapped
 * onto 0 to 1 between them, for strike loudness and the off-drum bend alike.
 */
const KEY = 'eigendrum-erae-pressure';
// Used until a calibration is stored: light contact and the very hardest press both left unused.
export const DEFAULT_PRESSURE = Object.freeze({ light: 0.1, hard: 0.9 });
// Each press is measured for this long, from the first frame a finger is down.
const HOLD_MS = 3000;
// A hard press barely above a light one would stretch the smallest wobble over the whole range.
const MIN_SPREAD = 0.05;
// The light press is the middle of the hold. The hard one is near its top, as a finger takes a moment to press in.
const STEPS = [
  { prompt: 'press lightly with one finger and hold', quantile: 0.5, colour: [120, 95, 30] },
  { prompt: 'press hard and hold', quantile: 0.9, colour: [235, 140, 10] },
];
const WAITING = [10, 8, 3];
const ACTION_RELEASE = 2;
/** Pressure z as a fraction of the calibrated range, clamped to 0 to 1. */
export function normalisePressure(z, cal) {
  return Math.min(1, Math.max(0, (z - cal.light) / (cal.hard - cal.light)));
}
function usable(c) {
  return !!c && Number.isFinite(c.light) && Number.isFinite(c.hard) && c.hard - c.light >= MIN_SPREAD;
}
// localStorage throws in some private windows, and then the default is all there is.
/** The stored calibration, or null. */
export function loadPressure() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY));
    if (usable(c)) return { light: c.light, hard: c.hard };
  } catch {
    // nothing stored, or storage refused
  }
  return null;
}
export function savePressure(c) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ light: c.light, hard: c.hard }));
  } catch {
    // kept for this visit only
  }
}
export function forgetPressure() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
}
function quantile(values, q) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}
/**
 * The two timed steps. Finger messages only say where a finger is when it
 * changes, so a finger held still would give one reading. Instead the held
 * pressure is sampled once per frame by tick(), which weights it by time.
 */
export class Calibration {
  constructor() {
    this.step = 0;
    this.fingers = new Map();
    this.started = -1;
    this.samples = [];
    this.results = [];
  }
  get prompt() {
    return STEPS[this.step].prompt;
  }
  /** The largest pressure held now, or 0 with no finger down. */
  get level() {
    let top = 0;
    for (const z of this.fingers.values()) top = Math.max(top, z);
    return top;
  }
  /** Every finger message during calibration comes here and nowhere else. */
  touch(f) {
    if (f.action === ACTION_RELEASE) this.fingers.delete(f.id);
    else this.fingers.set(f.id, f.z);
  }
  /** Whole seconds left in the current step, or null while it waits for a finger. */
  remaining(now) {
    if (this.started < 0) return null;
    return Math.max(0, Math.ceil((HOLD_MS - (now - this.started)) / 1000));
  }
  /**
   * One frame. Returns null while measuring, then { pressure } or { error } once both steps are done.
   */
  tick(now) {
    if (this.started < 0) {
      if (!this.fingers.size) return null;
      this.started = now;
    }
    this.samples.push(this.level);
    if (now - this.started < HOLD_MS) return null;
    this.results.push(quantile(this.samples, STEPS[this.step].quantile));
    this.step++;
    this.started = -1;
    this.samples = [];
    if (this.step < STEPS.length) return null;
    const [light, hard] = this.results;
    if (hard - light < MIN_SPREAD) return { error: `the hard press was not ${MIN_SPREAD} above the light one, calibration not saved` };
    return { pressure: { light, hard } };
  }
}
/** The whole zone: dim while a step waits for a finger, then the held pressure as a bar filling from the bottom. */
export function paintCalibration(rgb, width, height, cal) {
  const measuring = cal.started >= 0;
  const lit = measuring ? Math.round(Math.min(1, cal.level) * height) : 0;
  const colour = STEPS[Math.min(cal.step, STEPS.length - 1)].colour;
  for (let j = 0; j < height; j++) {
    const c = j < lit ? colour : WAITING;
    for (let i = 0; i < width; i++) {
      const o = (j * width + i) * 3;
      rgb[o] = c[0];
      rgb[o + 1] = c[1];
      rgb[o + 2] = c[2];
    }
  }
}
