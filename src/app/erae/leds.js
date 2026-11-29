/**
 * Decides which parts of the LED image go to the Erae, and when.
 *
 * Web MIDI send() reports nothing back: no completion, no queue depth. During a
 * fast two-handed roll the full 42 x 24 image, sent every 40 ms, kept the device
 * busy enough that the whole grid went dark for a second and a half. Without a
 * signal to throttle on, the only lever is sending fewer bytes. So the surface is
 * cut into regions, and a region goes out only when its pixels differ from the
 * last copy sent.
 *
 * The drum is paced, because it changes every frame while anything rings, and
 * slower still when several voices are ringing. Control regions rarely change and
 * go out as soon as they do. A whole-zone image every two seconds repairs
 * anything the device dropped, or what another Erae layout drew over ours.
 */

const DRUM_MS = 40;
// With this many voices ringing the field is busy and the player is not studying it.
const BUSY_VOICES = 4;
const BUSY_MS = 66;
const REFRESH_MS = 2000;

function crop(rgb, width, r) {
  const out = new Uint8Array(r.w * r.h * 3);
  for (let j = 0; j < r.h; j++) {
    const from = ((r.y + j) * width + r.x) * 3;
    out.set(rgb.subarray(from, from + r.w * 3), j * r.w * 3);
  }
  return out;
}

function same(a, b) {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export class LedStream {
  /** send(x, y, w, h, rgb) puts one rectangle on the device. */
  constructor(send) {
    this.send = send;
    this.reset();
  }

  /** Forgets what the device holds, so the next frame sends the whole zone. */
  reset() {
    this.key = '';
    this.fullAt = -Infinity;
    this.regions = new Map();
    this.stamps = [];
  }

  /**
   * One frame. plan = { key, regions: [{ name, rect, paced }] }: the key names the
   * arrangement, and a different key means the old copies are void. Returns true
   * when anything was sent.
   */
  frame(now, rgb, width, height, plan, voices) {
    if (plan.key !== this.key) {
      this.key = plan.key;
      this.fullAt = -Infinity;
    }
    if (now - this.fullAt >= REFRESH_MS) {
      this.send(0, 0, width, height, rgb);
      this.fullAt = now;
      for (const r of plan.regions) this.regions.set(r.name, { bytes: crop(rgb, width, r.rect), at: now });
      this.stamps.push(now);
      return true;
    }
    let sent = false;
    for (const r of plan.regions) {
      const held = this.regions.get(r.name);
      const gap = r.paced ? (voices >= BUSY_VOICES ? BUSY_MS : DRUM_MS) : 0;
      if (held && now - held.at < gap) continue;
      const bytes = crop(rgb, width, r.rect);
      if (held && same(held.bytes, bytes)) continue;
      this.send(r.rect.x, r.rect.y, r.rect.w, r.rect.h, bytes);
      this.regions.set(r.name, { bytes, at: now });
      sent = true;
    }
    if (sent) this.stamps.push(now);
    return sent;
  }

  /** Frames sent in the last second. */
  fps(now) {
    while (this.stamps.length && now - this.stamps[0] > 1000) this.stamps.shift();
    return this.stamps.length;
  }
}
