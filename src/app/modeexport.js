/**
 * A drum's modes in a form that can leave the page: JSON for one strike, and a
 * Scala .scl tuning of the drum's mode ratios.
 *
 * Three amplitudes exist and this module refuses to blur them, because they
 * answer different questions:
 *
 *   - projection: the geometric projection of the mallet onto a mode, from
 *     strikeAmplitudes(). Answers "can this strike reach this mode at all?"
 *   - amplitude: what is actually left ringing, from audibleAmps(): mass
 *     correction, 1 / omega and the mallet contact rolloff.
 *   - relative_to_loudest (and its dB): amplitude scaled so the loudest mode of
 *     this strike is 1. The model has no calibrated pressure anywhere, so an
 *     absolute dB figure would be invented. Relative is what is real.
 *
 * A strike on a nodal line leaves a mode at (numerically) zero. That zero is a
 * result, so it exports as an exact 0 with dB null, not as missing data.
 *
 * Pure: no DOM, no clock, no audio. `now` is passed in so tests are exact.
 * Ported from the strike-export branch (src/app/export.js, src/app/strikedata.js).
 */
import { freqToNote } from '../audio/notes.js';

export const MODE_EXPORT_FORMAT = 'eigendrum-modes';
export const MODE_EXPORT_VERSION = 1;
/** Under this fraction of the loudest mode (100 dB down), a mode exports as silent. */
export const SILENT_FLOOR = 1e-5;

const GENERATOR = 'Eigendrum, https://eigendrum.com/erae';

const LEGEND = Object.freeze({
  projection:
    'Signed projection of the normalised mallet force onto the mode shape, from strikeAmplitudes(). ' +
    'Geometry only, before any hearing model. The mode shapes are scaled to a peak of 1, so it is not ' +
    'comparable between modes.',
  amplitude:
    "Signed audible modal amplitude, from audibleAmps(): the projection divided by the mode's squared " +
    'mass norm, integral(phi_k^2), and by its frequency ratio to the reference pitch, then the mallet ' +
    'contact rolloff. Arbitrary units, comparable between strikes on this drum at the same reference ' +
    "pitch and mallet. This is what sets each partial's level in render_model.",
  relative_to_loudest:
    '|amplitude| divided by the largest |amplitude| in this strike. 1 is the loudest mode of this ' +
    'strike, not a fixed level.',
  relative_to_loudest_db:
    '20 log10(relative_to_loudest). Relative only: the model has no absolute sound level, so there is ' +
    'no dB SPL or dBFS here. null when the mode is silent.',
  silent:
    'true when |amplitude| is under 1e-5 of the loudest mode, 100 dB down. A strike on a nodal line ' +
    'usually lands here. The mesh is not perfectly symmetric, so a mode the exact drum would not excite ' +
    'can keep a small leftover (for example about -64 dB for mode 12 of the circle struck at its ' +
    'centre). It is exported as it sounds. Silent modes export projection and amplitude as exactly 0.',
  eigenvalue:
    'P1 finite element eigenvalue of the unit-area drum. Each is an upper bound on the exact value, ' +
    'and the gap shrinks as the mesh gets finer.',
  decay_tau_s:
    'Rayleigh damping, 1 / tau = alpha + beta omega^2, keyed to the reference pitch. From decayTimes().',
  q: 'pi * frequency_hz * decay_tau_s, the Q of a resonator with this decay, for a modal filter bank.',
});

const RENDER_MODEL =
  'sample(t) = render_gain * sum_k amplitude_k * sin(2 pi frequency_hz_k t) * exp(-t / decay_tau_s_k), ' +
  'eased in by a raised cosine over contact_seconds, then a limiter that is exact below 0.9, as in the ' +
  'saved .wav';

/** n significant digits, as a plain number. */
function sig(v, n) {
  return v === 0 ? 0 : Number(v.toPrecision(n));
}
/** n decimals, as a plain number, with no negative zero. */
function dec(v, n) {
  const r = Number(v.toFixed(n));
  return r === 0 ? 0 : r;
}

function fail(what) {
  throw new Error(`mode export: ${what}`);
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** File name stem, the same rule the WAV file uses. */
export function exportBaseName(shape) {
  return (shape && shape.source === 'preset' && shape.id) || 'custom';
}

/**
 * One printable-ASCII line: anything outside 0x20 to 0x7E becomes '?', and the
 * text is capped at `max` characters, ending in '...' when cut.
 */
export function sanitizeLine(s, max = 200) {
  let out = String(s ?? '').replace(/[^\x20-\x7e]/g, '?');
  if (out.length > max) out = `${out.slice(0, max - 3)}...`;
  return out;
}

const MESH_FIELDS = ['nodes', 'interiorNodes', 'triangles', 'h', 'minAngleDeg', 'areaError', 'targetNodes'];

function checkMesh(mesh) {
  if (!mesh) fail('mesh');
  for (const f of MESH_FIELDS) if (!finite(mesh[f])) fail(`mesh.${f}`);
}

/**
 * The JSON payload for the snapshot's strike. Throws on inconsistent input,
 * which is a programmer error: the app only builds snapshots from a finished solve.
 */
export function buildModeExport(snapshot, { now }) {
  const { shape, mesh, eigenvalues, strike } = snapshot || {};
  if (!strike) fail('strike is required');
  const { freqs, projected, amps, taus } = strike;
  const n = freqs?.length;
  if (!(n >= 2) || projected?.length !== n || amps?.length !== n || taus?.length !== n) {
    fail('freqs, projected, amps and taus must have the same length, at least 2');
  }
  if (!eigenvalues || eigenvalues.length < n) fail('eigenvalues');
  for (let k = 0; k < n; k++) {
    if (!(finite(freqs[k]) && freqs[k] > 0)) fail(`frequency ${k + 1}`);
    if (!(finite(taus[k]) && taus[k] > 0)) fail(`decay time ${k + 1}`);
    if (!finite(projected[k]) || !finite(amps[k])) fail(`amplitude ${k + 1}`);
    if (!(finite(eigenvalues[k]) && eigenvalues[k] > 0)) fail(`eigenvalue ${k + 1}`);
  }
  checkMesh(mesh);
  if (!shape || !Array.isArray(shape.outline)) fail('shape.outline');

  let peak = 0;
  for (let k = 0; k < n; k++) peak = Math.max(peak, Math.abs(amps[k]));

  const l1 = eigenvalues[0];
  const modes = [];
  for (let k = 0; k < n; k++) {
    const f = freqs[k];
    const note = freqToNote(f);
    const rel = peak > 0 ? Math.abs(amps[k]) / peak : 0;
    const silent = !(rel >= SILENT_FLOOR);
    modes.push({
      mode: k + 1,
      eigenvalue: sig(eigenvalues[k], 10),
      frequency_hz: dec(f, 4),
      ratio_to_mode_1: sig(Math.sqrt(eigenvalues[k] / l1), 8),
      cents_above_mode_1: dec(600 * Math.log2(eigenvalues[k] / l1), 4),
      note: `${note.name}${note.octave}`,
      note_cents: note.cents,
      decay_tau_s: sig(taus[k], 6),
      q: sig(Math.PI * f * taus[k], 6),
      projection: silent ? 0 : sig(projected[k], 9),
      amplitude: silent ? 0 : sig(amps[k], 9),
      relative_to_loudest: silent ? 0 : dec(rel, 6),
      relative_to_loudest_db: silent ? null : dec(20 * Math.log10(rel), 2),
      silent,
    });
  }

  return {
    format: MODE_EXPORT_FORMAT,
    version: MODE_EXPORT_VERSION,
    generator: GENERATOR,
    exported_at: now,
    shape: {
      source: shape.source,
      id: shape.id ?? null,
      name: shape.name,
      formula: shape.formula ?? null,
      link: shape.link,
      outline: shape.outline.map((p) => [dec(p.x, 6), dec(p.y, 6)]),
    },
    mesh: {
      method: 'P1 finite elements, u = 0 on the boundary',
      nodes: mesh.nodes,
      interior_nodes: mesh.interiorNodes,
      triangles: mesh.triangles,
      h: sig(mesh.h, 6),
      min_angle_deg: sig(mesh.minAngleDeg, 6),
      area_error: sig(mesh.areaError, 6),
      target_nodes: mesh.targetNodes,
      mode_count: n,
    },
    strike: {
      x: dec(strike.x, 6),
      y: dec(strike.y, 6),
      frame: 'unit-area outline coordinates, same as shape.outline',
      mallet_radius: sig(strike.malletRadius, 6),
      mallet_contact_ratio: sig(strike.contactRatio, 6),
      contact_seconds: sig(strike.contactSeconds, 6),
      velocity: sig(strike.velocity, 6),
    },
    sound: {
      reference_pitch_hz: sig(strike.referenceHz, 8),
      ring_out_seconds: sig(strike.ringOutSeconds, 6),
      damping_brightness: sig(strike.dampingBrightness, 6),
      playback_rate: sig(strike.playbackRate, 6),
      render_gain: sig(strike.renderGain, 6),
      render_model: RENDER_MODEL,
    },
    legend: { ...LEGEND },
    modes,
  };
}

/** 2-space indent, trailing newline. */
export function toJson(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/**
 * The drum's modes as a Scala tuning: mode 1 is the implied 1/1 and each later
 * mode is one pitch in cents above it. Needs no strike.
 */
export function toScala(snapshot, { now }) {
  const { shape, mesh, eigenvalues } = snapshot || {};
  const n = eigenvalues?.length ?? 0;
  let ok = n >= 2;
  for (let k = 0; ok && k < n; k++) {
    ok = finite(eigenvalues[k]) && eigenvalues[k] > 0 && (k === 0 || eigenvalues[k] >= eigenvalues[k - 1]);
  }
  if (!ok) throw new Error('scala export: eigenvalues must be positive and ascending');

  const base = exportBaseName(shape);
  const name = sanitizeLine(shape?.name || 'drum', 200);
  const link = sanitizeLine(shape?.link || '', 200);
  const nodes = finite(mesh?.nodes) ? `${mesh.nodes}-node` : 'finite element';
  const f1 = finite(snapshot.fundamentalHz) ? snapshot.fundamentalHz.toFixed(4) : null;
  const ref = finite(snapshot.referenceHz) ? sig(snapshot.referenceHz, 8) : null;
  const date = String(now).slice(0, 10).replace(/[^0-9-]/g, '');

  const lines = [
    `! eigendrum-${base}.scl`,
    '!',
    `! Eigendrum drum modes, exported from https://eigendrum.com/erae on ${date}.`,
    `! Shape: ${name}.${link ? ` Link: ${link}` : ''}`,
    '! Each pitch is one mode of the drum, in cents above mode 1, from P1 finite',
    `! element eigenvalues on a ${nodes} mesh. Each eigenvalue is an upper bound on`,
    '! the exact one, so the ratios depend on the mesh and are not exact.',
    `! Mode 1 is the implied 1/1. Mode ${n} is the last line, so Scala treats it as the`,
    `! period: a keyboard map repeats the modes every ${n - 1} keys.`,
    '! Pairs of equal modes (a circle has many) appear as two equal or near-equal pitches.',
  ];
  if (f1 && ref) lines.push(`! At a reference pitch of ${ref} Hz, mode 1 sounds at ${f1} Hz.`);
  lines.push('!');
  const desc = sanitizeLine(
    `Eigendrum ${name}: ${n} drum modes as cents above mode 1 (FEM, mesh dependent)`,
    120,
  ).replace(/^!+/, '');
  lines.push(desc, ` ${n - 1}`, '!');
  const l1 = eigenvalues[0];
  for (let k = 1; k < n; k++) lines.push(` ${(600 * Math.log2(eigenvalues[k] / l1)).toFixed(5)}`);
  return `${lines.join('\n')}\n`;
}
