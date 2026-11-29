/**
 * Pressing on the surface outside the drum bends the pitch. No DOM.
 *
 * A finger that first lands on the drum region but clear of the outline holds
 * the head taut the way a hand on the frame would, and its pressure sets how
 * far. Raw pressure from the sensor is noisy, so it is smoothed before it
 * reaches the audio.
 */

// How far outside the outline a touch has to be before it counts, in LEDs. A strike that
// just misses the rim should do nothing, not bend the pitch.
export const MARGIN = 1;
// Pressure from here is the bottom of the bend and from here the top. Light contact
// and the very hardest press are both left unused.
const Z_LOW = 0.1;
const Z_HIGH = 0.9;
// Smoothing time constant, seconds.
const TAU = 0.06;

/** Distance from (x, y) to the nearest edge of a closed polygon, in the polygon's own units. */
export function outlineDistance(polygon, x, y) {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}

/** Pressure 0 to 1 as a fraction of the bend range: 0 at Z_LOW and below, 1 at Z_HIGH and above. */
export const bendFraction = (z) => Math.min(1, Math.max(0, (z - Z_LOW) / (Z_HIGH - Z_LOW)));

export class PressTracker {
  constructor() {
    this.fingers = new Map();
    this.at = 0;
  }

  get active() {
    return this.fingers.size > 0;
  }

  /** Records the finger's latest raw pressure. A new finger starts at its first reading. */
  set(id, z) {
    const f = this.fingers.get(id);
    if (f) f.raw = z;
    else this.fingers.set(id, { raw: z, smooth: z });
  }

  drop(id) {
    this.fingers.delete(id);
  }

  clear() {
    this.fingers.clear();
  }

  /** Moves every finger's smoothed pressure toward its raw one and returns the largest. 0 with none down. */
  value(now) {
    const dt = Math.max(0, (now - this.at) / 1000);
    this.at = now;
    const k = 1 - Math.exp(-dt / TAU);
    let top = 0;
    for (const f of this.fingers.values()) {
      f.smooth += (f.raw - f.smooth) * k;
      top = Math.max(top, f.smooth);
    }
    return top;
  }
}
