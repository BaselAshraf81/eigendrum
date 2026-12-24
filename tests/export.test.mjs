/**
 * The mode export: JSON for one strike and a Scala .scl tuning.
 *
 * Built from real solves and the real hearing model, so the labels are checked
 * against the numbers they claim to be, and the exact zeros of a nodal-line strike
 * are checked on drums where theory says exactly which modes vanish at the centre.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { solveDrum } from '../src/fem/solve.js';
import { normalizeShape, PRESETS_BY_ID } from '../src/app/presets.js';
import {
  audibleAmps,
  decayTimes,
  frequencies,
  modeNorms,
  nodeWeights,
  strikeAmplitudes,
} from '../src/audio/synth.js';
import {
  buildModeExport,
  exportBaseName,
  MODE_EXPORT_FORMAT,
  MODE_EXPORT_VERSION,
  toJson,
  toScala,
} from '../src/app/modeexport.js';

const NOW = '2026-12-24T10:00:00.000Z';
const REF = 130;

function snapshotFor(id, { x = 0, y = 0, name, formula = null } = {}) {
  const preset = PRESETS_BY_ID.get(id);
  const { polygon, align } = normalizeShape(preset.polygon, preset.latticePitch || 0);
  const solved = solveDrum(polygon, { modes: 16, targetNodes: 2200, align });
  const { mesh, modes, eigenvalues, diagnostics: d } = solved;
  const weights = nodeWeights(mesh);
  const norms = modeNorms(mesh, modes, weights);
  const freqs = frequencies(eigenvalues, REF);
  const projected = strikeAmplitudes(mesh, modes, x, y, 0.09, weights);
  const amps = audibleAmps(projected, norms, freqs, 2.2, REF);
  const taus = decayTimes(freqs, 1.7, 0.5, REF);
  return {
    shape: {
      source: 'preset',
      id,
      name: name ?? preset.name,
      formula,
      link: `https://eigendrum.com/erae#p=${id}`,
      outline: polygon,
    },
    mesh: {
      nodes: d.nodeCount,
      interiorNodes: d.interiorCount,
      triangles: d.triangleCount,
      h: d.h,
      minAngleDeg: d.minAngleDeg,
      areaError: d.areaError,
      targetNodes: 2200,
    },
    eigenvalues,
    referenceHz: REF,
    fundamentalHz: freqs[0],
    strike: {
      x,
      y,
      malletRadius: 0.09,
      contactRatio: 2.2,
      contactSeconds: 1 / (2.2 * REF),
      velocity: 1,
      referenceHz: REF,
      ringOutSeconds: 1.7,
      dampingBrightness: 0.5,
      playbackRate: 1,
      renderGain: 0.41,
      freqs: Float64Array.from(freqs),
      projected,
      amps,
      taus,
    },
  };
}

// Solving is the slow part; each drum is solved once for the whole file.
const square = snapshotFor('square');
const circle = snapshotFor('circle');

const silentSet = (payload) => payload.modes.filter((m) => m.silent).map((m) => m.mode);

function levels(snap) {
  const a = snap.strike.amps;
  const peak = Math.max(...Array.from(a, Math.abs));
  return Array.from(a, (v, k) => `${k + 1}:${(Math.abs(v) / peak).toExponential(1)}`).join(' ');
}

function checkSilentModes(payload, silent, loud, snap) {
  assert.deepEqual(silentSet(payload), silent, levels(snap));
  for (const k of silent) {
    const m = payload.modes[k - 1];
    assert.equal(m.amplitude, 0);
    assert.equal(m.projection, 0);
    assert.equal(m.relative_to_loudest, 0);
    assert.equal(m.relative_to_loudest_db, null);
  }
  for (const k of loud) assert.equal(payload.modes[k - 1].silent, false, `mode ${k}`);
  assert.equal(payload.modes[0].relative_to_loudest, 1);
  assert.equal(payload.modes[0].relative_to_loudest_db, 0);
}

test('a centre strike on the square exports its nodal-line modes as exact zeros', () => {
  const payload = buildModeExport(square, { now: NOW });
  checkSilentModes(payload, [2, 3, 4, 7, 8, 9, 10, 12, 13, 14, 15], [1, 5, 6, 11, 16], square);
});

test('a centre strike on the circle exports its nodal-line modes as exact zeros', () => {
  const payload = buildModeExport(circle, { now: NOW });
  checkSilentModes(payload, [2, 3, 4, 5, 7, 8, 9, 10, 11, 13, 14, 16], [1, 6, 12, 15], circle);
});

test('q, amplitude and projection are the numbers they are labelled as', () => {
  for (const snap of [square, circle]) {
    const payload = buildModeExport(snap, { now: NOW });
    const { freqs, amps, projected, taus } = snap.strike;
    payload.modes.forEach((m, k) => {
      const q = Math.PI * freqs[k] * taus[k];
      assert.ok(Math.abs(m.q - q) <= q * 1e-5, `q ${k + 1}`);
      assert.ok(Math.abs(m.frequency_hz - freqs[k]) <= 5e-5, `f ${k + 1}`);
      if (m.silent) return;
      assert.equal(m.amplitude, Number(amps[k].toPrecision(9)));
      assert.equal(m.projection, Number(projected[k].toPrecision(9)));
      const ratio = Math.sqrt(snap.eigenvalues[k] / snap.eigenvalues[0]);
      assert.ok(Math.abs(m.ratio_to_mode_1 - ratio) <= ratio * 1e-7);
    });
  }
});

test('the JSON has a fixed shape: format, version, key order and no absolute dB', () => {
  const payload = buildModeExport(circle, { now: NOW });
  assert.equal(payload.format, MODE_EXPORT_FORMAT);
  assert.equal(payload.version, MODE_EXPORT_VERSION);
  assert.deepEqual(Object.keys(payload), [
    'format', 'version', 'generator', 'exported_at', 'shape', 'mesh', 'strike', 'sound', 'legend', 'modes',
  ]);
  assert.deepEqual(Object.keys(payload.modes[0]), [
    'mode', 'eigenvalue', 'frequency_hz', 'ratio_to_mode_1', 'cents_above_mode_1', 'note', 'note_cents',
    'decay_tau_s', 'q', 'projection', 'amplitude', 'relative_to_loudest', 'relative_to_loudest_db', 'silent',
  ]);
  assert.equal(payload.mesh.mode_count, 16);
  assert.equal(payload.mesh.nodes, circle.mesh.nodes);
  for (const key of ['projection', 'amplitude', 'relative_to_loudest', 'relative_to_loudest_db', 'q']) {
    assert.ok(payload.legend[key], key);
  }
  const text = toJson(payload);
  assert.ok(text.endsWith('\n'));
  assert.deepEqual(JSON.parse(text), payload);
  assert.doesNotMatch(text, /dBFS"|dB SPL"|"db_spl|"dbfs/i);
  assert.doesNotMatch(text, /[\u2013\u2014]/);
  assert.match(text, /^[\x20-\x7e\n]*$/);
});

test('the same snapshot and time give byte-identical files', () => {
  assert.equal(toJson(buildModeExport(square, { now: NOW })), toJson(buildModeExport(square, { now: NOW })));
  assert.equal(toScala(square, { now: NOW }), toScala(square, { now: NOW }));
});

test('an inconsistent snapshot is a loud error, not a quietly wrong file', () => {
  assert.throws(() => buildModeExport({ ...circle, strike: null }, { now: NOW }), /mode export: strike/);
  const short = { ...circle.strike, amps: circle.strike.amps.slice(0, 5) };
  assert.throws(() => buildModeExport({ ...circle, strike: short }, { now: NOW }), /same length/);
  const freqs = Float64Array.from(circle.strike.freqs);
  freqs[3] = NaN;
  assert.throws(() => buildModeExport({ ...circle, strike: { ...circle.strike, freqs } }, { now: NOW }), /frequency 4/);
  const mesh = { ...circle.mesh, nodes: undefined };
  assert.throws(() => buildModeExport({ ...circle, mesh }, { now: NOW }), /mesh\.nodes/);
});

/**
 * A strict reader of the Scala .scl format (huygens-fokker.org/scala/scl_format.html):
 * '!' lines are comments, then a description line, then the note count, then one
 * pitch per line. Nothing else may follow.
 */
function parseScl(text) {
  assert.match(text, /^[\x20-\x7e\r\n]*$/, 'only printable ASCII and line breaks');
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const body = lines.filter((l) => !l.startsWith('!'));
  const [description, countLine, ...rest] = body;
  assert.ok(description !== undefined, 'description line');
  assert.match(countLine, /^\s*\d+\s*$/, 'count line');
  const count = Number(countLine.trim());
  assert.equal(rest.length, count, 'exactly count pitches, nothing after');
  const pitches = rest.map((l) => {
    const tok = l.trim().split(/\s+/)[0];
    if (/^-?\d+\.\d*$/.test(tok)) return { cents: Number(tok) };
    const m = tok.match(/^(\d+)(?:\/(\d+))?$/);
    assert.ok(m && (m[2] === undefined || Number(m[2]) > 0), `pitch "${l}"`);
    return { ratio: Number(m[1]) / Number(m[2] ?? 1) };
  });
  return { description, count, pitches };
}

test('the .scl file is valid Scala: description, count, then ascending cents', () => {
  for (const snap of [square, circle]) {
    const text = toScala(snap, { now: NOW });
    const { description, count, pitches } = parseScl(text);
    assert.ok(description.includes(snap.shape.name), description);
    assert.equal(count, 15);
    const l = snap.eigenvalues;
    pitches.forEach((p, i) => {
      assert.ok('cents' in p);
      assert.ok(Math.abs(p.cents - 600 * Math.log2(l[i + 1] / l[0])) <= 1e-5);
      if (i > 0) assert.ok(p.cents >= pitches[i - 1].cents);
    });
    assert.match(text, /upper bound/);
    assert.match(text, /depend on the mesh/);
    assert.doesNotMatch(text, /[\u2013\u2014]/);
    assert.ok(text.startsWith(`! eigendrum-${exportBaseName(snap.shape)}.scl\n`));
  }
});

test('a hostile shape name cannot break the .scl lines', () => {
  const snap = {
    ...circle,
    shape: { ...circle.shape, source: 'formula', id: null, name: '!r = 1\n+ 0.2cos(5t) \u00e9\u2014', link: 'x\ry' },
  };
  const text = toScala(snap, { now: NOW });
  const { description, count } = parseScl(text);
  assert.equal(count, 15);
  assert.ok(!description.startsWith('!'));
  assert.ok(text.startsWith('! eigendrum-custom.scl\n'));
  for (const line of text.split('\n').slice(0, -1)) assert.match(line, /^[\x20-\x7e]*$/);
});

test('the .scl export refuses eigenvalues that are not positive and ascending', () => {
  const bad = Float64Array.from(circle.eigenvalues).reverse();
  assert.throws(() => toScala({ ...circle, eigenvalues: bad }, { now: NOW }), /positive and ascending/);
  const neg = Float64Array.from(circle.eigenvalues);
  neg[0] = -1;
  assert.throws(() => toScala({ ...circle, eigenvalues: neg }, { now: NOW }), /positive and ascending/);
});
