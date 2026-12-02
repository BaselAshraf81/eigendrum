/**
 * Outlines the player drew for the Erae's shape pads, kept in localStorage so they
 * survive a reload. No DOM apart from localStorage.
 *
 * Whatever is stored there can have been edited by hand or by another page on the
 * same origin, so on load it is treated like a shared link: every outline is checked
 * point by point and then passed through the same gate as a freehand stroke.
 */
import { cleanClosedOutline } from '../../geom/polygon.js';
import { normalizeShape } from '../presets.js';

const KEY = 'eigendrum-erae-pads';
// A cleaned outline has at most 220 vertices, so anything far longer was not written by this page.
const MAX_POINTS = 400;
// A unit-area outline sits within a few units of the origin; this only rules out absurd values.
const MAX_COORD = 100;
// Four decimals of a unit-area outline is well under a mesh cell, and keeps the stored text short.
const round = (v) => Math.round(v * 1e4) / 1e4;

function readPoints(value) {
  if (!Array.isArray(value) || value.length < 3 || value.length > MAX_POINTS) return null;
  const points = [];
  for (const p of value) {
    if (!p || typeof p !== 'object') return null;
    const { x, y } = p;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.abs(x) > MAX_COORD || Math.abs(y) > MAX_COORD) return null;
    points.push({ x, y });
  }
  return points;
}

/**
 * The stored outlines as a null-prototype object from pad index to polygon. Pads
 * outside 0 to count - 1 and anything that does not check out are dropped.
 */
export function loadPads(count) {
  const pads = Object.create(null);
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(KEY));
  } catch {
    // nothing stored, storage refused, or not JSON
    return pads;
  }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return pads;
  for (const key of Object.keys(stored)) {
    if (!/^\d{1,3}$/.test(key)) continue;
    const index = Number(key);
    if (index >= count) continue;
    const points = readPoints(stored[key]);
    if (!points) continue;
    // A stored outline is already simplified, so it may have fewer points than a raw stroke needs.
    const result = cleanClosedOutline(points, { minPoints: 3 });
    if (result.ok) pads[index] = result.polygon;
  }
  return pads;
}

/** Unit area, centred, rounded: the form an outline is stored in. */
export function storedForm(polygon) {
  return normalizeShape(polygon).polygon.map((p) => ({ x: round(p.x), y: round(p.y) }));
}

/** pads: pad index to polygon, already in stored form. */
export function savePads(pads) {
  try {
    localStorage.setItem(KEY, JSON.stringify(pads));
  } catch {
    // kept for this visit only
  }
}

export function forgetPads() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
}
