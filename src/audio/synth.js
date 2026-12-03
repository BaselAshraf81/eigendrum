/**
 * Modal synthesis.
 *
 * A struck membrane's displacement is a sum over its modes:
 *
 *     u(x, t) = sum_k  a_k * phi_k(x) * sin(2 pi f_k t) * exp(-t / tau_k)
 *
 * The parts that come from the shape, and are therefore not negotiable:
 *   - f_k, the frequencies, from sqrt(lambda_k)
 *   - phi_k, the mode shapes, which decide how hard each mode is driven by a
 *     strike in a given place
 *
 * The parts that are honest modelling choices, because they depend on the
 * material and the mallet rather than the outline:
 *   - tau_k, the decay times
 *   - the wave speed c = sqrt(T / rho), which the pitch slider sets
 *
 * Note what is NOT in that second list: the pitch you actually hear. Given c,
 * f_1 = c sqrt(lambda_1) / (2 pi) is fixed by the domain, and since outlines are
 * normalised to unit area first, that is shape information rather than size. The
 * slider chooses the reference, the shape chooses where the fundamental lands
 * relative to it. See `frequencies`.
 *
 * The UI says as much. Nothing here is allowed to alter an overtone *ratio*.
 */
import { besselJZero } from '../math/bessel.js';

/** Lumped node areas: each triangle gives a third of its area to each vertex. */
export function nodeWeights(mesh) {
  const { nodes, nodeCount, triangles, triangleCount } = mesh;
  const w = new Float64Array(nodeCount);
  for (let t = 0; t < triangleCount; t++) {
    const a = triangles[t * 3];
    const b = triangles[t * 3 + 1];
    const c = triangles[t * 3 + 2];
    const ax = nodes[a * 2];
    const ay = nodes[a * 2 + 1];
    const area =
      Math.abs(
        (nodes[b * 2] - ax) * (nodes[c * 2 + 1] - ay) -
          (nodes[c * 2] - ax) * (nodes[b * 2 + 1] - ay),
      ) / 2;
    const share = area / 3;
    w[a] += share;
    w[b] += share;
    w[c] += share;
  }
  return w;
}

/**
 * lambda_1 of the unit-area disk, the reference drum the pitch slider names.
 *
 * For a disk of radius r, lambda_1 = (j_{0,1} / r)^2. Unit area means pi r^2 = 1,
 * so r^2 = 1/pi and lambda_1 = j_{0,1}^2 * pi = 18.1684...
 *
 * The disk is the right reference for two reasons. By Faber-Krahn it *minimises*
 * lambda_1 over all domains of a given area, so every other unit-area shape comes
 * out at or above the slider pitch and never below it. And it is the one shape
 * whose spectrum this repo knows in closed form, so the reference is exact rather
 * than meshed.
 */
export const REFERENCE_LAMBDA1 = besselJZero(0, 1) ** 2 * Math.PI;

/**
 * Frequencies in Hz.
 *
 * f_k = baseHz * sqrt(lambda_k / lambda_ref).
 *
 * The physics is f_k = c sqrt(lambda_k) / (2 pi), with c = sqrt(T / rho) set by
 * the tension and the areal density. So one constant, c, is chosen by the pitch
 * slider, and everything after that - including which note the fundamental lands
 * on - comes from the domain.
 *
 * This deliberately does NOT pin f_1 to `baseHz`. Pinning it silently re-chose a
 * different c for every outline, which cancelled exactly the part of the spectrum
 * that says most about the shape: since shapes are normalised to unit area first,
 * lambda_1 is pure shape information, and it varies by a factor of ~2 across the
 * built-in presets (18.2 for the disk to 35.7 for a Kac drum, i.e. 5.9
 * semitones). All of that was being discarded before it reached the ear, and
 * because 84-94% of the audible energy sits in mode 1, discarding it made every
 * drum open on the same note and left the shapes nearly indistinguishable.
 *
 * Ratios within one drum are untouched: f_k / f_1 is still exactly
 * sqrt(lambda_k / lambda_1). The isospectral pair still matches to the last
 * digit, because it has the same lambda_1 as well as the same ratios.
 */
export function frequencies(eigenvalues, baseHz = 130) {
  const out = new Float64Array(eigenvalues.length);
  if (!eigenvalues.length) return out;
  const root = Math.sqrt(REFERENCE_LAMBDA1);
  for (let k = 0; k < eigenvalues.length; k++) {
    out[k] = (baseHz * Math.sqrt(eigenvalues[k])) / root;
  }
  return out;
}

/**
 * How strongly a strike at (px, py) drives each mode.
 *
 * This is the projection of the mallet's force distribution onto each mode:
 * a_k = integral(phi_k * g), with g a normalised Gaussian of the given radius.
 * Two consequences fall out for free, both audible:
 *   - striking a mode's nodal line cannot excite that mode at all
 *   - a wide mallet cannot excite fine modes, so it sounds duller
 */
export function strikeAmplitudes(mesh, modes, px, py, radius, weights = null) {
  const { nodes, nodeCount } = mesh;
  const w = weights || nodeWeights(mesh);
  const g = new Float64Array(nodeCount);
  const r2 = Math.max(1e-9, radius * radius);
  let sum = 0;

  for (let i = 0; i < nodeCount; i++) {
    const dx = nodes[i * 2] - px;
    const dy = nodes[i * 2 + 1] - py;
    const v = Math.exp(-(dx * dx + dy * dy) / r2) * w[i];
    g[i] = v;
    sum += v;
  }

  if (sum <= 0) {
    // Degenerate mallet: fall back to the single nearest node.
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < nodeCount; i++) {
      const dx = nodes[i * 2] - px;
      const dy = nodes[i * 2 + 1] - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    g.fill(0);
    g[best] = 1;
    sum = 1;
  }

  for (let i = 0; i < nodeCount; i++) g[i] /= sum;

  const amps = new Float64Array(modes.length);
  for (let k = 0; k < modes.length; k++) {
    const phi = modes[k];
    let acc = 0;
    for (let i = 0; i < nodeCount; i++) acc += g[i] * phi[i];
    amps[k] = acc;
  }
  return amps;
}

/**
 * Squared mass norm of each stored mode, integral(phi_k^2).
 *
 * `solveDrum` normalises every mode to a *peak* of 1 so the colour map has a
 * predictable range. That is the wrong normalisation for a modal expansion: the
 * coefficient of phi_k in u = sum c_k phi_k is only integral(phi_k g) when the
 * modes are orthonormal in the mass inner product. Dividing the projection by
 * this restores that, and it matters - the norm varies by a factor of ~2 across
 * the first sixteen modes of a disk, so without it high modes come out several
 * times too loud for no physical reason.
 */
export function modeNorms(mesh, modes, weights = null) {
  const w = weights || nodeWeights(mesh);
  const out = new Float64Array(modes.length);
  for (let k = 0; k < modes.length; k++) {
    const phi = modes[k];
    let acc = 0;
    for (let i = 0; i < phi.length; i++) acc += w[i] * phi[i] * phi[i];
    out[k] = acc;
  }
  return out;
}

/**
 * Turns a geometric strike projection into the modal amplitudes you actually
 * hear. Three factors, none of which touches a frequency:
 *
 *  1. 1 / integral(phi_k^2) - the mass normalisation described above.
 *  2. 1 / omega_k. A mallet delivers an impulse of *force*, which sets the
 *     membrane's initial velocity rather than its displacement. Solving
 *     u_k(0) = 0, u_k'(0) = a_k gives u_k(t) = (a_k / omega_k) sin(omega_k t),
 *     so displacement carries a 6 dB/octave rolloff. Leaving it out is why the
 *     old code produced sixteen inharmonic partials at *equal* level, which is
 *     the recipe for a gong, not a drum.
 *  3. The mallet's contact time. No beater is an impulse: a force pulse lasting
 *     T cannot pump a mode whose period is much shorter than T. Modelled as a
 *     one-pole rolloff with its corner at `contactRatio` times `refHz`, so
 *     T is about 1 / (contactRatio * refHz). The mallet slider sets this ratio:
 *     a hard stick is a high ratio and keeps the upper modes, a soft beater a
 *     low one that leaves mostly the fundamental.
 *
 * `refHz` is the reference pitch (the slider), NOT this drum's own fundamental.
 * One mallet has one contact time, so the corner must not move when the outline
 * changes; keying it to f_1 would have handed every shape a different beater as
 * soon as f_1 stopped being pinned. Keying it to the slider keeps the original
 * intent - the timbre does not drift as you move the pitch - while leaving the
 * mallet identical across shapes. Defaults to freqs[0] so a caller that has no
 * reference behaves as before.
 *
 * Factor 3 is a modelling choice about the mallet and is declared as such. The
 * first two are not choices; they were missing.
 *
 * Zeros are preserved exactly, so "striking a nodal line cannot excite this
 * mode" survives untouched.
 */
export function audibleAmps(amps, norms, freqs, contactRatio = 3, refHz = 0) {
  const out = new Float64Array(amps.length);
  if (!amps.length || !(freqs[0] > 0)) return out;
  const ref = refHz > 0 ? refHz : freqs[0];
  const cut = Math.max(0.5, contactRatio) * ref;
  for (let k = 0; k < amps.length; k++) {
    const n2 = norms[k] > 1e-12 ? norms[k] : 1;
    // 1 / omega_k, up to the global constant 2 pi ref that the gain absorbs.
    const ratio = freqs[k] / ref;
    const lowpass = 1 / (1 + (freqs[k] / cut) * (freqs[k] / cut));
    out[k] = (amps[k] / n2 / Math.max(1e-9, ratio)) * lowpass;
  }
  return out;
}

/**
 * A single loudness reference for one drum: the total drive of the hardest
 * available strike, taken at the fundamental's own peak.
 *
 * The renderer scales by this instead of per-strike normalising, so a strike near
 * the rim stays quieter than one in the middle - that difference is information
 * the physics is trying to convey - while nothing ever reaches the limiter.
 */
export function strikeHeadroom(
  mesh,
  modes,
  norms,
  freqs,
  weights,
  radius,
  contactRatio = 3,
  refHz = 0,
) {
  const phi1 = modes[0];
  let best = 0;
  let node = 0;
  for (let i = 0; i < phi1.length; i++) {
    const a = Math.abs(phi1[i]);
    if (a > best) {
      best = a;
      node = i;
    }
  }
  const amps = strikeAmplitudes(
    mesh,
    modes,
    mesh.nodes[node * 2],
    mesh.nodes[node * 2 + 1],
    radius,
    weights,
  );
  const heard = audibleAmps(amps, norms, freqs, contactRatio, refHz);
  let l1 = 0;
  for (let k = 0; k < heard.length; k++) l1 += Math.abs(heard[k]);
  return l1 > 1e-12 ? l1 : 1;
}

/**
 * Decay time per mode, from Rayleigh damping: C = alpha M + beta K, the standard
 * proportional-damping model for exactly this kind of finite element system. In
 * modal coordinates that is
 *
 *     1 / tau_k = alpha + beta omega_k^2
 *
 * so loss grows with the *square* of frequency. That is the important part. The
 * old law used a tunable power of the frequency ratio, whose exponent sat below 1
 * at the default setting, leaving the high inharmonic cluster ringing for half a
 * second. A real membrane loses those partials in tens of milliseconds, and that
 * fast darkening is most of what makes a drum read as a pitched thud.
 *
 * `brightness` in [0, 1] moves weight from the stiffness term to the mass term.
 *
 * `refHz` plays the same role as in `audibleAmps`: alpha and beta are properties
 * of the material and the air, so the absolute frequency is what decides how fast
 * a mode dies. Measuring omega against this drum's own fundamental would instead
 * give every outline its own alpha and beta, so a taut little shape would ring
 * exactly as long as a slack big one. Keyed to the slider, a shape that sits
 * higher because of its geometry also decays faster, which is the audible half of
 * why shapes differ. Defaults to freqs[0], which reproduces the old behaviour.
 */
export function decayTimes(freqs, baseSeconds = 1.7, brightness = 0.5, refHz = 0) {
  const out = new Float64Array(freqs.length);
  if (!freqs.length) return out;
  const ref = refHz > 0 ? refHz : freqs[0];
  const stiff = 0.96 - 0.9 * brightness; // 0.96 (dull) .. 0.06 (bright)
  const mass = 1 - stiff;
  const rate = 1 / Math.max(0.02, baseSeconds);
  for (let k = 0; k < freqs.length; k++) {
    const ratio = ref > 0 ? freqs[k] / ref : 1;
    out[k] = Math.max(0.006, 1 / (rate * (mass + stiff * ratio * ratio)));
  }
  return out;
}

// How far below its peak a voice must fall before it may stop: 1e-3 is 60 dB,
// which is below what anyone hears over the rest of a mix.
const INAUDIBLE = 1e-3;
// A raised-cosine fade over the last few samples, so stopping at the threshold
// cannot click even when the signal there is not exactly zero.
const END_FADE_SECONDS = 0.04;
// 6.9 time constants of the longest base decay (3 s) is about 20.7 s, so the whole
// ring fits; a 21 s mono Float32 voice at 48 kHz is about 4 MB.
const MAX_SECONDS = 21;

/**
 * How long a strike sounds, in seconds, including the end fade.
 *
 * Each mode k decays as |a_k| exp(-t / tau_k). The threshold is referenced to the
 * largest single |a_k|: the real peak lies between that and the sum of |a_k|,
 * and the sum is a loose bound because modes are never all in phase, so
 * measuring against it stopped voices well short of 60 dB below the real peak.
 * The last mode to fall below INAUDIBLE times max |a_k| sets the length. A fixed multiple of the longest tau used to stop the voice
 * while the fundamental was still about 23 dB down, which you could hear as a
 * cut. Gain scales every amplitude alike, so the length does not depend on it.
 * Modes renderStrike drops (at or above Nyquist) count for nothing here either.
 */
export function ringSeconds(freqs, amps, taus, sampleRate = 48000) {
  const heard = (k) => (freqs[k] > 0 && freqs[k] < sampleRate / 2 ? Math.abs(amps[k]) : 0);
  let bound = 0;
  for (let k = 0; k < amps.length; k++) bound = Math.max(bound, heard(k));
  let last = 0;
  if (bound > 0) {
    for (let k = 0; k < amps.length; k++) {
      const a = heard(k);
      if (a <= INAUDIBLE * bound) continue;
      last = Math.max(last, taus[k] * Math.log(a / (INAUDIBLE * bound)));
    }
  }
  return Math.min(MAX_SECONDS, Math.max(0.25, last + END_FADE_SECONDS));
}

/** Where `limit` stops being the identity. */
export const LIMITER_KNEE = 0.9;

/**
 * The renderer's limiter: exactly x up to LIMITER_KNEE in magnitude, so a signal
 * below it gains no harmonics at all. Above the knee a tanh segment carries it
 * towards 1, which it reaches only asymptotically, joining with slope 1 so the
 * curve has no corner. Only an overload is ever shaped.
 */
export function limit(x) {
  const a = Math.abs(x);
  if (a <= LIMITER_KNEE) return x;
  const room = 1 - LIMITER_KNEE;
  return Math.sign(x) * (LIMITER_KNEE + room * Math.tanh((a - LIMITER_KNEE) / room));
}

/**
 * Renders a strike into a mono Float32Array.
 *
 * Sums the decaying sinusoids directly. A struck membrane starts flat and
 * moving, so each mode starts at zero displacement - hence sine rather than
 * cosine, and no click at onset.
 *
 * `gain` is the caller's job to set so the sum lands near full scale. The output
 * then goes through `limit`, which is exactly the identity up to LIMITER_KNEE, so
 * a normally scaled strike is rendered bit for bit linear and only a rare
 * overload is shaped. See `strikeHeadroom`.
 *
 * `onsetSeconds` is the mallet contact time, 1 / (contactRatio * refHz). 0 keeps
 * the ideal impulse.
 */
export function renderStrike({
  freqs,
  amps,
  taus,
  sampleRate = 48000,
  duration = null,
  gain = 1,
  onsetSeconds = 0,
}) {
  const seconds = duration ?? ringSeconds(freqs, amps, taus, sampleRate);
  const length = Math.max(1, Math.floor(seconds * sampleRate));
  const out = new Float32Array(length);

  const nyquist = sampleRate / 2;
  for (let k = 0; k < freqs.length; k++) {
    const f = freqs[k];
    if (!(f > 0) || f >= nyquist) continue; // never alias
    const a = amps[k] * gain;
    if (Math.abs(a) < 1e-6) continue;
    const tau = taus[k];

    // Evaluate by recurrence rather than calling sin and exp per sample. Two
    // Math calls per sample across sixteen modes and a quarter of a million
    // samples is on the order of four million transcendental evaluations, which
    // is enough main-thread work to visibly stall the animation when strikes come
    // quickly. Rotating a unit vector and scaling an envelope is a handful of
    // multiplies instead, and the drift over a few hundred thousand steps is
    // around 1e-10 relative - far below the 16-bit floor we render to.
    const w = (2 * Math.PI * f) / sampleRate;
    const cosw = Math.cos(w);
    const sinw = Math.sin(w);
    const decay = Math.exp(-1 / (tau * sampleRate));

    // Stop once this mode is inaudible instead of grinding out silence.
    const audibleSamples = Math.ceil(6.9 * tau * sampleRate); // exp(-6.9) ~ 1e-3
    const nEnd = Math.min(length, audibleSamples);

    let sin = 0;
    let cos = 1;
    let env = 1;
    for (let n = 0; n < nEnd; n++) {
      out[n] += a * sin * env;
      const nextSin = sin * cosw + cos * sinw;
      cos = cos * cosw - sin * sinw;
      sin = nextSin;
      env *= decay;
    }
  }

  // Ease the strike in over the mallet's contact time. The model above is an ideal
  // impulse: velocity jumps from zero to its full value in one sample, which is a
  // slope kink in the waveform that reads as a click against voices already
  // ringing. A real mallet needs T = 1 / (contactRatio * refHz) to deliver its
  // force, so the first T seconds are scaled by a raised cosine. The ramp only
  // multiplies the sum, so every sample after it is unchanged, and modal
  // amplitudes, phases, frequencies and nodal zeros are untouched.
  const ramp = Math.min(length, Math.floor(onsetSeconds * sampleRate));
  for (let n = 0; n < ramp; n++) out[n] *= 0.5 * (1 - Math.cos((Math.PI * n) / ramp));

  // A limiter rather than peak normalisation: a strike near the rim really is
  // quieter than one in the middle, and flattening that would throw away
  // information the physics is trying to tell you. It used to be Math.tanh, which
  // bends the curve at every level, not only near full scale: at a peak of 0.42 a
  // lone mode came out with a third harmonic 41 dB down, and a strike's partials
  // intermodulated into lines that are not modes of the drum.
  for (let n = 0; n < length; n++) out[n] = limit(out[n]);

  // By the time the fade starts the voice is about 60 dB down, so this only
  // smooths the last step to zero; a raised cosine has no corner at either end.
  const fade = Math.min(length, Math.floor(END_FADE_SECONDS * sampleRate));
  for (let i = 0; i < fade; i++) {
    out[length - fade + i] *= 0.5 * (1 + Math.cos((Math.PI * i) / fade));
  }
  return out;
}

/** Displacement field at time t, for animating the drumhead as it rings. */
export function fieldAtTime(modes, amps, freqs, taus, t, out) {
  const n = out.length;
  out.fill(0);
  for (let k = 0; k < modes.length; k++) {
    const env = Math.exp(-t / taus[k]);
    if (env < 1e-4) continue;
    const c = amps[k] * Math.sin(2 * Math.PI * freqs[k] * t) * env;
    if (Math.abs(c) < 1e-9) continue;
    const phi = modes[k];
    for (let i = 0; i < n; i++) out[i] += c * phi[i];
  }
  return out;
}

/** Minimal 16-bit PCM WAV container. */
export function encodeWav(samples, sampleRate = 48000) {
  const bytesPerSample = 2;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);
  const writeStr = (offset, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 8 * bytesPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * bytesPerSample, true);

  let o = 44;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    o += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
