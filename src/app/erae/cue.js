/**
 * A brief ring on the drum when the mallet changes, so the fader can be seen as
 * well as heard. The ring's radius is the mallet's own radius in LEDs. A soft
 * beater is a wide, blurred ring, and the hardest stick has shrunk to one LED.
 * No DOM. Added to the field rather than replacing it, and kept faint.
 */

export const CUE_MS = 600;
// Below this radius the ring is narrower than the LED pitch and is drawn as a single LED.
const POINT_RADIUS = 0.6;
const PEAK = 90;
const LEVEL_POINT = 0.8;

/**
 * region: the rectangle the drum may use. (cx, cy) is the ring's centre and radius
 * its size, both in LEDs. soft: 0 for the hardest mallet to 1 for the softest.
 * fade: 1 as the cue starts, down to 0 as it ends.
 */
export function paintMalletCue(rgb, width, region, cx, cy, radius, soft, fade) {
  const add = (i, j, level) => {
    if (i < region.x || j < region.y || i >= region.x + region.w || j >= region.y + region.h) return;
    const o = (j * width + i) * 3;
    const v = Math.round(PEAK * level * fade);
    rgb[o] = Math.min(255, rgb[o] + v);
    rgb[o + 1] = Math.min(255, rgb[o + 1] + v);
    rgb[o + 2] = Math.min(255, rgb[o + 2] + v);
  };
  if (radius < POINT_RADIUS) {
    add(Math.floor(cx), Math.floor(cy), LEVEL_POINT);
    return;
  }
  // The wider the beater, the softer its edge.
  const sigma = 0.4 + 1.4 * soft;
  const reach = Math.ceil(radius + 3 * sigma);
  for (let j = Math.floor(cy) - reach; j <= Math.floor(cy) + reach; j++) {
    for (let i = Math.floor(cx) - reach; i <= Math.floor(cx) + reach; i++) {
      const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy);
      add(i, j, Math.exp(-((d - radius) ** 2) / (2 * sigma * sigma)) * (1 - 0.5 * soft));
    }
  }
}
