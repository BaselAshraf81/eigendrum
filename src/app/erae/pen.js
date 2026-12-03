/**
 * Drawing an outline with a finger on the Erae. No DOM: the stroke space the
 * page's own draw mode uses, a line rasteriser for the live trail, the session
 * that turns a stream of finger messages into points, and the LED image of the
 * drawing canvas.
 *
 * The finger's X and Y are floats in LED units, and the touch matrix under the
 * LEDs is much finer than 42 x 24, so points are kept unrounded and only
 * the trail on the LEDs is snapped to a cell.
 */
import { fillRect } from './controls.js';
import { contains, penPads } from './layout.js';

const BORDER = [46, 34, 12];
const BORDER_ERROR = [230, 20, 10];
const BORDER_CROSSING = [220, 120, 0];
const DOT = [4, 3, 3];
const TRAIL = [255, 214, 150]; // bright warm white
const JOIN = [90, 70, 40]; // the straight line the outline will take across a lift
const DONE = [10, 190, 70];
const CLEAR = [210, 24, 14];
const UNDO = [200, 110, 0];

// The sensor jitters by a fraction of an LED even when the finger is still, and
// a point that close to the last one only adds noise to the outline.
const MIN_STEP = 0.25;
// Moving-average window for the submitted outline, in points.
const SMOOTH_WINDOW = 15;
// A Release can arrive under another zone id and be dropped, so a finger that has
// said nothing for this long is treated as lifted.
const SILENT_MS = 500;
// The Erae's sequencer replays recorded taps while you draw. A tap barely moves, so a
// new touch only joins the outline once it has travelled this far in total, in LEDs.
const TAP_TRAVEL = 1;
// A loaded outline keeps this many LEDs clear of each edge of the canvas, past its frame.
const LOAD_MARGIN = 1.5;
const LOAD_STEP = 0.3;

const ACTION_CLICK = 0;
const ACTION_RELEASE = 2;

function put(rgb, width, i, j, c) {
  const o = (j * width + i) * 3;
  rgb[o] = c[0];
  rgb[o + 1] = c[1];
  rgb[o + 2] = c[2];
}

/**
 * Zone units to the stroke space of canvas.js (the shorter side spans -1 to 1,
 * y up). One scale for both axes keeps the shape undistorted. The outline is
 * normalised to unit area afterwards, so the size of the Erae does not matter
 * for the sound, only the shape does.
 */
export function toStrokeSpace(x, y, width, height) {
  const half = height / 2;
  return { x: (x - width / 2) / half, y: (y - half) / half };
}

/**
 * A saved outline back onto the canvas, in zone units: centred in the canvas
 * region { x, y, w, h }, scaled by one factor to fill it clear of the frame, as the
 * drum is shown, and filled in with points a little over MIN_STEP apart, so
 * smoothing treats it like a finger's trace. Its size does not matter for the
 * sound, as an outline is normalised to unit area before it is solved.
 */
export function outlineToZone(polygon, region) {
  const xs = polygon.map((p) => p.x);
  const ys = polygon.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const scale = Math.min((region.w - 2 * LOAD_MARGIN) / spanX, (region.h - 2 * LOAD_MARGIN) / spanY);
  const midX = region.x + region.w / 2;
  const midY = region.y + region.h / 2;
  const place = (p) => ({ x: midX + (p.x - minX - spanX / 2) * scale, y: midY + (p.y - minY - spanY / 2) * scale });
  const out = [];
  for (let k = 0; k < polygon.length; k++) {
    const a = place(polygon[k]);
    const b = place(polygon[(k + 1) % polygon.length]);
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / LOAD_STEP));
    for (let s = 0; s < steps; s++) out.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
  }
  return out;
}

/**
 * Stretch to fill, the console's opt-in: scales stroke-space points separately in
 * x and y so their bounding box fills the canvas region, whose stroke-space extent
 * is width / height across and 2 up. This changes the shape, so the sound.
 */
export function stretchToFill(points, region) {
  if (points.length < 3) return points.slice();
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  if (!(spanX > 0) || !(spanY > 0)) return points.slice();
  const halfX = region.w / region.h;
  return points.map((p) => ({ x: -halfX + ((p.x - minX) / spanX) * 2 * halfX, y: -1 + ((p.y - minY) / spanY) * 2 }));
}

/** Calls plot(i, j) for every LED cell the segment touches, stepping at half an LED. */
export function lineLeds(x0, y0, x1, y1, plot) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    plot(Math.floor(x0 + (x1 - x0) * t), Math.floor(y0 + (y1 - y0) * t));
  }
}

/** True when segments ab and cd cross at a point inside both. Touching ends do not count. */
function cross(a, b, c, d) {
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}
/** True when the segment ending at point k crosses an earlier segment that does not share a point with it. */
function crossesEarlier(points, k) {
  for (let i = 1; i < k - 1; i++) {
    if (cross(points[i - 1], points[i], points[k - 1], points[k])) return true;
  }
  return false;
}
/** Whether an open polyline crosses itself anywhere. */
export function selfCrosses(points) {
  for (let k = 2; k < points.length; k++) {
    if (crossesEarlier(points, k)) return true;
  }
  return false;
}
/**
 * Moving average over a closed loop: the last points wrap round to the first.
 * Only valid once the outline is being closed, which is when it is submitted.
 */
export function smoothClosed(points, window = SMOOTH_WINDOW) {
  const n = points.length;
  const reach = Math.floor(Math.min(window, n) / 2);
  if (n < 3 || reach < 1) return points.slice();
  const out = [];
  for (let i = 0; i < n; i++) {
    let sx = 0;
    let sy = 0;
    for (let k = -reach; k <= reach; k++) {
      const p = points[(i + k + n) % n];
      sx += p.x;
      sy += p.y;
    }
    out.push({ x: sx / (2 * reach + 1), y: sy / (2 * reach + 1) });
  }
  return out;
}

/**
 * One drawing session. The points belong to a single outline that may be put
 * down in several touches: lifting the finger leaves it open and the next touch
 * carries on from wherever it lands. Exactly one finger draws at a time; the
 * first to land on the canvas owns the stroke until it lifts.
 *
 * A touch is held back until it has moved TAP_TRAVEL, so a tap leaves no dot and
 * no join. Each touch that does draw is a stroke, and undo takes off the last one.
 */
export class PenSession {
  /**
   * region { x, y, w, h } is the canvas: the part of the zone the drum is shown in,
   * so a drawing plays back where it was drawn. Points outside it are clamped to it.
   */
  constructor(width, height, region = { x: 0, y: 0, w: width, h: height }) {
    this.width = width;
    this.height = height;
    this.region = region;
    this.pads = penPads(width);
    this.points = [];
    // Indices of the points that start a new touch, so the trail can show the join.
    this.starts = new Set();
    // Index of the first point of each stroke, oldest first, for undo.
    this.strokes = [];
    // The touch that has not yet moved far enough to draw: { points, travel }, or null.
    this.pending = null;
    // Whether the outline so far crosses itself.
    this.crossing = false;
    this.id = null;
    this.seen = 0;
    this.lastId = null;
    this.fresh = false;
    // True while the canvas holds exactly the outline load() put there.
    this.loaded = false;
  }
  /** Starts from an outline drawn before, as one stroke, so undo or clear takes it off. */
  load(points) {
    this.clear();
    this.strokes.push(0);
    for (const p of points) this.add(p.x, p.y);
    this.loaded = true;
  }
  /** Returns 'done', 'undo' or 'clear' when a pad was tapped, otherwise null. */
  touch(f, now) {
    if (f.action === ACTION_CLICK && this.id === null) {
      for (const name of ['done', 'undo', 'clear']) {
        if (contains(this.pads[name], f.x, f.y)) return name;
      }
      this.begin(f.id);
    }
    // A finger that went quiet was let go of by expire(). If it speaks again it was
    // still down, and carries on as a new touch of the same outline.
    if (this.id === null && f.action !== ACTION_RELEASE && f.id === this.lastId) this.begin(f.id);
    if (f.id !== this.id) return null;
    this.seen = now;
    if (this.pending) this.hold(f.x, f.y);
    else this.add(f.x, f.y);
    if (f.action === ACTION_RELEASE) this.lift();
    return null;
  }
  begin(id) {
    this.id = id;
    this.fresh = true;
    this.pending = { points: [], travel: 0 };
  }
  /** Keeps a held touch's points until it has travelled far enough, then draws them all. */
  hold(x, y) {
    const held = this.pending.points;
    const prev = held[held.length - 1];
    if (prev) this.pending.travel += Math.hypot(x - prev.x, y - prev.y);
    held.push({ x, y });
    if (this.pending.travel <= TAP_TRAVEL) return;
    this.pending = null;
    this.loaded = false;
    this.strokes.push(this.points.length);
    for (const p of held) this.add(p.x, p.y);
  }
  /** Lets go of a drawing finger that has said nothing for SILENT_MS. */
  expire(now) {
    if (this.id !== null && now - this.seen > SILENT_MS) this.lift();
  }
  /** A touch that was still held back when it lifted was a tap, and is forgotten. */
  lift() {
    this.lastId = this.id;
    this.id = null;
    this.pending = null;
  }
  add(x, y) {
    const r = this.region;
    // Clamped to the centres of the canvas's edge LEDs, so a point off the canvas lands on its frame.
    const p = { x: Math.min(r.x + r.w - 0.5, Math.max(r.x + 0.5, x)), y: Math.min(r.y + r.h - 0.5, Math.max(r.y + 0.5, y)) };
    const last = this.points[this.points.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < MIN_STEP) {
      this.fresh = false;
      return;
    }
    if (this.fresh && last) this.starts.add(this.points.length);
    this.fresh = false;
    this.points.push(p);
    if (!this.crossing) this.crossing = crossesEarlier(this.points, this.points.length - 1);
  }
  /** Takes off the last stroke, with the join that led into it. Returns false when there was none. */
  undo() {
    const from = this.strokes.pop();
    if (from === undefined) return false;
    this.loaded = false;
    this.points.length = from;
    for (const k of this.starts) {
      if (k >= from) this.starts.delete(k);
    }
    this.crossing = selfCrosses(this.points);
    return true;
  }
  clear() {
    this.loaded = false;
    this.points = [];
    this.starts.clear();
    this.strokes = [];
    this.crossing = false;
  }
  /** A zone point in stroke space, measured within the canvas region. */
  toStroke(p) {
    const r = this.region;
    return toStrokeSpace(p.x - r.x, p.y - r.y, r.w, r.h);
  }
  /** The smoothed outline in the stroke space the page's draw mode uses. */
  stroke() {
    return smoothClosed(this.points).map((p) => this.toStroke(p));
  }
  /** The raw points in stroke space, for the preview on the page. */
  preview() {
    return this.points.map((p) => this.toStroke(p));
  }
}
/**
 * The drawing canvas: dim dots across the drum region, a dim frame on its edges,
 * the trail so far, and the clear, undo and done pads. The frame goes red while an
 * outline is being refused, and amber while the line crosses itself.
 */
export function paintPen(rgb, width, height, session, refused) {
  rgb.fill(0);
  const r = session.region;
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(width, Math.ceil(r.x + r.w)) - 1;
  const y1 = Math.min(height, Math.ceil(r.y + r.h)) - 1;
  for (let j = y0; j <= y1; j++) {
    for (let i = x0; i <= x1; i++) put(rgb, width, i, j, DOT);
  }
  const edge = refused ? BORDER_ERROR : session.crossing ? BORDER_CROSSING : BORDER;
  for (let i = x0; i <= x1; i++) {
    put(rgb, width, i, y0, edge);
    put(rgb, width, i, y1, edge);
  }
  for (let j = y0; j <= y1; j++) {
    put(rgb, width, x0, j, edge);
    put(rgb, width, x1, j, edge);
  }
  const points = session.points;
  // Joins first, so the end of one touch and the start of the next stay bright over them.
  for (const joins of [true, false]) {
    const colour = joins ? JOIN : TRAIL;
    const plot = (i, j) => {
      if (i >= 0 && j >= 0 && i < width && j < height) put(rgb, width, i, j, colour);
    };
    for (let k = 1; k < points.length; k++) {
      if (session.starts.has(k) !== joins) continue;
      lineLeds(points[k - 1].x, points[k - 1].y, points[k].x, points[k].y, plot);
    }
  }
  if (points.length === 1) put(rgb, width, Math.min(width - 1, Math.floor(points[0].x)), Math.min(height - 1, Math.floor(points[0].y)), TRAIL);
  fillRect(rgb, width, session.pads.done, DONE);
  fillRect(rgb, width, session.pads.clear, CLEAR);
  fillRect(rgb, width, session.pads.undo, UNDO);
}
