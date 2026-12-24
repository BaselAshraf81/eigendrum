/**
 * Eigendrum - wiring.
 *
 * Owns the DOM, the audio context, the animation loop, and the conversation with
 * the solver worker. All the physics lives in src/math, src/geom and src/fem;
 * nothing here is allowed to invent a frequency.
 */

import { adsAllowed, mountAds } from './ads.js';
import { mountPresence } from './presence.js';
import { Board } from './canvas.js';
import { PRESETS, PRESETS_BY_ID, normalizeShape } from './presets.js';
import { renderComb, renderSpectrum, setDrive, setSelected } from './spectrum.js';
import { strokeToPolygon } from './draw.js';
import { FORMULA_EXAMPLES, formulaLabel } from './formulas.js';
import { formulaToPolygon } from '../geom/curve.js';
import { readHash, shareUrl, writeHash } from './share.js';
import { freqToNote, harmonicity } from '../audio/notes.js';
import {
  audibleAmps,
  decayTimes,
  encodeWav,
  fieldAtTime,
  frequencies,
  modeNorms,
  nodeWeights,
  renderStrike,
  ringSeconds,
  strikeAmplitudes,
  strikeHeadroom,
} from '../audio/synth.js';
import {
  diskSpectrum,
  rectangleSpectrum,
  rightIsoscelesTriangleSpectrum,
} from '../math/analytic.js';

// 16 modes at 2200 nodes: accuracy against the exact answers is around half a
// percent, far finer than the ear can hear, and the solve is fast enough that
// drawing a shape feels immediate. The home page always uses this. Only the Erae
// page's detail slider asks for more modes on a finer mesh, through setDetail().
const STANDARD_DETAIL = Object.freeze({ modes: 16, nodes: 2200 });
let currentDetail = STANDARD_DETAIL;
// A detail step asked for while a solve was running, applied when it finishes.
let wantedDetail = null;
/** Mode count and node budget for every solve. */
function detail() {
  return currentDetail;
}
/** Asks for another detail step and re-solves the current drum with it. */
function setDetail(step) {
  wantedDetail = { modes: step.modes, nodes: step.nodes };
  if (els.solving.hidden) applyDetail();
}
function applyDetail() {
  const next = wantedDetail;
  wantedDetail = null;
  if (!next || (next.modes === currentDetail.modes && next.nodes === currentDetail.nodes)) return;
  currentDetail = next;
  const source = state.solvedSource || state.source;
  if (source) solve(source, { keepNotice: true });
}
const MAX_VOICES = 6;
const SVG_NS = 'http://www.w3.org/2000/svg';

const el = (id) => document.getElementById(id);
const els = {
  board: el('board'),
  prompt: el('prompt'),
  solving: el('solving'),
  solvingText: el('solving-text'),
  notice: el('notice'),
  readout: el('readout'),
  presets: el('presets'),
  formsBreak: document.querySelector('.forms-break'),
  spectrum: el('spectrum'),
  modesCount: el('modes-count'),
  staleNote: el('stale-note'),
  comb: el('comb'),
  facts: el('facts'),
  ledgerSummary: el('ledger-summary'),
  aboutBody: el('about-body'),
  drawBtn: el('btn-draw'),
  drawLabel: el('draw-label'),
  kac: el('kac'),
  kacText: el('kac-text'),
  kacSwap: el('btn-kac-swap'),
  pitch: el('ctl-pitch'),
  pitchOut: el('out-pitch'),
  bright: el('ctl-bright'),
  brightOut: el('out-bright'),
  mallet: el('ctl-mallet'),
  malletOut: el('out-mallet'),
  mesh: el('ctl-mesh'),
  sound: el('btn-sound'),
  iosSoundHint: el('ios-sound-hint'),
  iosSoundHintDismiss: el('ios-sound-hint-dismiss'),
  statusBanner: el('status-banner'),
  statusBannerDismiss: el('status-banner-dismiss'),
  soundLabel: el('sound-label'),
  soundCut: el('sound-cut'),
  formulaBtn: el('btn-formula'),
  formulaLabelEl: el('formula-label'),
  formula: el('formula'),
  formulaPolar: el('formula-polar'),
  formulaParam: el('formula-param'),
  formulaExamples: el('formula-examples'),
  formulaHint: el('formula-hint'),
  polarBtn: el('btn-polar'),
  paramBtn: el('btn-param'),
  inR: el('in-r'),
  inX: el('in-x'),
  inY: el('in-y'),
  about: el('btn-about'),
  dlgAbout: el('dlg-about'),
  share: el('btn-share'),
  wav: el('btn-wav'),
  png: el('btn-png'),
  shareStatus: el('share-status'),
  bench: el('bench'),
  promoToast: el('promo-toast'),
  promoToastDismiss: el('promo-toast-dismiss'),
};

const combEls = {
  axis: el('comb-axis'),
  lo: el('comb-lo'),
  hi: el('comb-hi'),
  caption: el('comb-caption'),
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const board = new Board(els.board);

/* iOS Safari's AudioContext silently obeys the hardware ring/silent switch and the
 * media volume, and there is no web API that can read either one - a strike can
 * succeed in every way this code can observe and still be inaudible. `navigator.platform`
 * is deprecated and unreliable; iPadOS also reports its platform as a Mac, which
 * `maxTouchPoints` distinguishes from an actual Mac (a real Mac reports 0). userAgent's
 * "iPhone|iPad|iPod" still catches the iPhone/iPod case directly. */
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// sessionStorage throws in some private-browsing modes; a hint that fails to
// remember being dismissed is a cosmetic annoyance, not a reason to break the page.
let iosSoundHintShown = false;
try {
  iosSoundHintShown = sessionStorage.getItem('eigendrum-ios-hint-dismissed') === '1';
} catch {
  /* ignore */
}

/** Reveal the iOS hint once, after a strike has had a chance to make sound. */
function maybeShowIosSoundHint() {
  if (!isIOS || iosSoundHintShown || state.muted || !els.iosSoundHint) return;
  iosSoundHintShown = true;
  els.iosSoundHint.hidden = false;
}

/* A light, one-time pointer to the community rather than a nag. Persist only
 * when the visitor dismisses it - not when it first appears - so a missed toast
 * can still show on the next visit until they close it. */
let promoToastDismissed = false;
try {
  // Earlier builds wrote `eigendrum-discord-toast-shown` the moment the toast
  // appeared, even when positioning made it easy to miss. Drop that key unless
  // the visitor actually dismissed the toast, so they get another chance.
  const dismissed = localStorage.getItem('eigendrum-discord-toast-dismissed') === '1';
  if (localStorage.getItem('eigendrum-discord-toast-shown') === '1' && !dismissed) {
    localStorage.removeItem('eigendrum-discord-toast-shown');
  }
  promoToastDismissed = dismissed;
} catch {
  /* ignore - a hint that fails to remember being dismissed is cosmetic, not fatal */
}

const desktopLayoutQuery = window.matchMedia('(min-width: 62.0625rem)');

/**
 * Floats the toast in the gap above the pinned bench on desktop. The ledger's
 * foot and the bench's top border meet with no gutter, so sitting *on* the bench
 * (or clamped to the viewport bottom when the bench is tall) buried the toast
 * among vermilion chips. Anchoring to the bench's top edge keeps the ledger's
 * accuracy rows clear and puts plaster-on-plaster contrast where the eye already
 * travels between the mode list and the controls.
 *
 * Only meaningful on the desktop layout, where `.bench` is pinned to the foot
 * of the viewport; below the breakpoint the page scrolls normally and the
 * stylesheet's own `bottom` is already clear of everything.
 */
function positionPromoToast() {
  if (!els.promoToast || els.promoToast.hidden) return;
  if (desktopLayoutQuery.matches && els.bench) {
    const benchTop = els.bench.getBoundingClientRect().top;
    const gap = 10;
    const bottom = window.innerHeight - benchTop + gap;
    els.promoToast.style.bottom = `${Math.max(gap, Math.round(bottom))}px`;
  } else {
    els.promoToast.style.bottom = '';
  }
}

/** Reveals the toast once, after the first moment there is something worth
 *  sharing: a strike that made sound, a hand-drawn shape that solved, or a mode
 *  played from the list. Tapping the drum is what most visitors try first, so
 *  waiting for a mode-row click alone meant the toast never appeared. */
function maybeShowPromoToast() {
  if (!els.promoToast || promoToastDismissed) return;
  promoToastDismissed = true;
  els.promoToast.hidden = false;
  els.promoToast.classList.add('is-hidden');
  positionPromoToast();
  // Two frames, not one: the browser has to paint the `.is-hidden` starting
  // state at least once before removing the class gives the transition below
  // something to animate from, or the toast just pops straight to rest.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => els.promoToast.classList.remove('is-hidden'));
  });
}

function dismissPromoToast() {
  if (!els.promoToast || els.promoToast.hidden) return;
  promoToastDismissed = true;
  try {
    localStorage.setItem('eigendrum-discord-toast-dismissed', '1');
  } catch {
    /* ignore */
  }
  els.promoToast.classList.add('is-hidden');
  setTimeout(() => {
    els.promoToast.hidden = true;
  }, 240);
}

const state = {
  source: { kind: 'preset', id: 'circle' },
  presetId: 'circle',
  drum: null,
  diagnostics: null,
  weights: null,
  freqs: null,
  view: 'mode',
  selectedMode: 0,
  strike: null,
  // Per-mode excitation of whatever is currently ringing, normalised to the
  // loudest. This is what makes "a strike is all the modes at once" visible.
  drive: null,
  fieldBuf: null,
  cursor: { x: 0, y: 0 },
  drawMode: false,
  // A finger tracing an outline on the Erae. Shares state.stroke with the mouse mode.
  eraeDraw: false,
  drawing: false,
  stroke: [],
  // The equation the current drum came from, when it came from one. Kept so the
  // readout can name it and the share link can carry the recipe rather than a
  // sampling of it.
  formula: null,
  formulaKind: 'polar',
  muted: false,
  lastWav: null,
  requestId: 0,
  voices: [],
  // Pitch bend from the Erae tension strip: the target factor, the one the
  // animation has reached, and how fast it gets there (seconds).
  bend: 1,
  shownBend: 1,
  bendSmooth: 0.05,
  // The other half of the isospectral pair, solved in the background so the comb
  // can draw its spectrum against this one and the match can be measured rather
  // than asserted.
  partner: null,
  partnerReqId: 0,
};

// --------------------------------------------------------------------- worker

const worker = new Worker(new URL('../worker/solver.worker.js', import.meta.url), {
  type: 'module',
});

const STAGES = {
  meshing: 'building the mesh',
  assembling: 'assembling the matrices',
  factorising: 'factorising',
  solving: 'finding the modes',
};

worker.onmessage = (event) => {
  const msg = event.data;

  // The background solve of the paired Kac drum, on its own request lane.
  if (msg.id === state.partnerReqId) {
    if (msg.type === 'done') {
      state.partner = { eigenvalues: msg.eigenvalues };
      refreshComb();
      updateKacMatch();
    }
    return;
  }

  if (msg.id !== state.requestId) return; // a newer request superseded this one

  if (msg.type === 'progress') {
    els.solvingText.textContent = STAGES[msg.stage] || 'solving';
    return;
  }
  if (msg.type === 'error') {
    setSolving(false);
    showNotice(msg.message);
    applyDetail();
    return;
  }
  setSolving(false);
  onSolved(msg);
  applyDetail();
};

/** Sends a shape to the worker. Returns false if there was nothing solvable. */
function solve(source, { keepNotice = false } = {}) {
  const preset = source.kind === 'preset' ? PRESETS_BY_ID.get(source.id) : null;

  // An equation is turned into an outline here rather than by the caller, so that
  // a formula typed into the box, a formula arriving from a shared link, and a
  // formula from the gallery all go through the same sampling and the same
  // validation. A link is untrusted input; this is where it gets checked.
  let rawPolygon = preset ? preset.polygon : source.polygon;
  if (source.kind === 'formula') {
    const traced = formulaToPolygon(source.formula);
    if (!traced.ok) {
      showNotice(traced.error);
      return false;
    }
    rawPolygon = traced.polygon;
  }
  if (!rawPolygon) return false;

  const { polygon, align } = normalizeShape(rawPolygon, preset?.latticePitch || 0);

  state.source = source;
  // Becomes state.outline when this request solves: the unit-area outline the
  // mode export reports, in the same frame as strike positions.
  state.pendingOutline = polygon;
  // The node budget this request asked for, so a failed detail re-solve does
  // not change what the export reports for the mesh on screen.
  state.pendingTargetNodes = detail().nodes;
  state.presetId = preset ? preset.id : null;
  state.formula = source.kind === 'formula' ? source.formula : null;
  state.requestId += 1;
  if (!keepNotice) clearNotice();
  setSolving(true);
  updatePresetChips();
  updateKac(preset);

  worker.postMessage({
    id: state.requestId,
    polygon,
    align,
    modes: detail().modes,
    targetNodes: detail().nodes,
  });

  // For a Kac drum, solve its partner too. The pair's whole claim is that the two
  // spectra are the same, and that is only worth showing if we have both.
  state.partner = null;
  const pairedId = preset?.pairedWith;
  if (pairedId && PRESETS_BY_ID.has(pairedId)) {
    const other = PRESETS_BY_ID.get(pairedId);
    const otherShape = normalizeShape(other.polygon, other.latticePitch || 0);
    state.partnerReqId = state.requestId + 100000;
    worker.postMessage({
      id: state.partnerReqId,
      polygon: otherShape.polygon,
      align: otherShape.align,
      modes: detail().modes,
      targetNodes: detail().nodes,
    });
  } else {
    state.partnerReqId = 0;
  }

  if (source.kind === 'preset') writeHash({ kind: 'preset', id: source.id });
  else if (source.kind === 'formula') writeHash({ kind: 'formula', formula: source.formula });
  else writeHash({ kind: 'custom', polygon });
  return true;
}

function onSolved(msg) {
  state.drum = { mesh: msg.mesh, modes: msg.modes, eigenvalues: msg.eigenvalues };
  // What the detail slider re-solves: the drum on screen, not a shape that was refused.
  state.solvedSource = state.source;
  state.diagnostics = msg.diagnostics;
  state.weights = nodeWeights(msg.mesh);
  state.norms = modeNorms(msg.mesh, msg.modes, state.weights);
  state.headroom = null;
  state.fieldBuf = new Float64Array(msg.mesh.nodeCount);
  state.strike = null;
  state.view = 'mode';
  state.selectedMode = 0;
  state.cursor = { x: 0, y: 0 };
  state.lastWav = null;
  state.outline = state.pendingOutline;
  state.targetNodes = state.pendingTargetNodes;
  state.lastStrike = null;

  recomputeFrequencies();
  board.setDrum(state.drum);
  erae.drumChanged();
  renderSpectrum(els.spectrum, Array.from(state.freqs), state.selectedMode, selectMode);
  els.modesCount.textContent = `${state.freqs.length} computed`;
  refreshComb();
  renderFacts();
  renderReadout();
  updateKacMatch();
  showPrompt();
  // A hand-drawn shape that solved is the first of the two "something worth
  // sharing" moments; playing a single mode from the list (selectMode) is the
  // other. A preset or a typed formula is not - the shape was not theirs.
  if (state.source.kind === 'custom') maybeShowPromoToast();
}

function partnerFreqs() {
  if (!state.partner) return null;
  return Array.from(frequencies(state.partner.eigenvalues, Number(els.pitch.value)));
}

function refreshComb() {
  if (!state.freqs) return;
  const ringing = state.view === 'struck' && Boolean(state.strike);
  // No tick is singled out while a mallet strike rings, because then you are
  // hearing every mode at once rather than one of them. A lone mode keeps its mark.
  const selected = ringing && state.strike.kind === 'strike' ? -1 : state.selectedMode;
  renderComb(
    combEls,
    Array.from(state.freqs),
    selected,
    partnerFreqs(),
    ringing ? state.drive : null,
  );
}

/** States the measured agreement between the two Kac drums, rather than claiming it. */
function updateKacMatch() {
  const existing = els.kac.querySelector('.kac-match');
  if (els.kac.hidden || !state.partner || !state.drum) {
    if (existing) existing.remove();
    return;
  }
  const a = state.drum.eigenvalues;
  const b = state.partner.eigenvalues;
  const n = Math.min(a.length, b.length);
  let worst = 0;
  for (let k = 0; k < n; k++) {
    worst = Math.max(worst, Math.abs(a[k] - b[k]) / ((a[k] + b[k]) / 2));
  }

  const line = document.createElement('p');
  line.className = 'kac-match';
  line.textContent =
    worst < 1e-9
      ? `Solved both just now: all ${n} frequencies agree to every digit computed.`
      : `Solved both just now: all ${n} frequencies agree to within ${(worst * 100).toPrecision(2)}%.`;
  if (existing) existing.replaceWith(line);
  else els.kacText.after(line);
}

/**
 * The reference pitch: the note a unit-area *disk* would sound at this slider
 * setting. Every other outline is placed against it by its own lambda_1, so this
 * is not necessarily the fundamental you hear. See `frequencies` in synth.js.
 */
function referenceHz() {
  return Number(els.pitch.value);
}

function recomputeFrequencies() {
  if (!state.drum) return;
  state.freqs = frequencies(state.drum.eigenvalues, Number(els.pitch.value));
}

// ---------------------------------------------------------------------- audio

let audioCtx = null;
let masterBus = null;

/**
 * One shared limiter that every voice routes through before the destination.
 *
 * `renderStrike`'s limiter is a safety net for a single voice, evaluated before
 * that voice is ever mixed with another, and it is the identity below its knee. Overlapping strikes - a fast series of
 * taps, several drums ringing in the demo, or just two hits close together -
 * sum *after* that, straight at ctx.destination, which has no limiter of its
 * own: the browser just hard-clamps to [-1, 1]. Measured with real strike
 * cadences, six overlapping voices reach a destination peak of 1.0-1.7, so this
 * was actually clipping, and hard-clamping is worse than a soft knee - it
 * is a flat ceiling rather than a curve, which is where the harshness came from.
 *
 * The threshold sits at -1 dB, just under full scale, so an ordinary single
 * strike (measured peak around -5 dBFS post-gain) never touches it and the
 * "quieter near the rim" information stays intact. It only engages when the
 * sum of voices actually threatens to clip.
 */
function ensureAudio() {
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
    masterBus = audioCtx.createDynamicsCompressor();
    masterBus.threshold.value = -1;
    masterBus.knee.value = 0;
    masterBus.ratio.value = 20;
    masterBus.attack.value = 0.001;
    masterBus.release.value = 0.1;
    masterBus.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

const malletRadius = () => Number(els.mallet.value) / 100;

// The ring-out slider sets how long the drum rings: decayTimes' base seconds, which
// is the decay time of a mode at the reference pitch. It used to move the balance
// between the mass and stiffness damping terms with the base fixed at 1.7 s, and
// that left the fundamental's decay time at 1.7 s across the whole range, so the
// main note rang just as long at either end. The balance now stays at the old
// default, so Rayleigh damping still kills the high modes first, and the base runs
// on a log scale, because ring length is heard as a ratio: 0.3 s at the left,
// 3 s at the right, and the old 1.7 s at the default position.
const RING_MIN = 0.3;
const RING_DEFAULT = 1.7;
// 3 s, so even the circle's fundamental falls 60 dB inside synth.js's render cap.
const RING_MAX = 3;
const RING_BALANCE = 0.5;
// decayTimes' brightness: the balance between the mass and stiffness damping terms.
// The home page always uses RING_BALANCE. Only the Erae page's overtones slider
// moves it, through setOvertones(): 0 is dull, where the high modes die fast, and
// 1 bright, where they last almost as long as the fundamental.
let ringBalance = RING_BALANCE;
function setOvertones(balance) {
  ringBalance = Math.min(1, Math.max(0, balance));
}

/** Base decay seconds for the ring-out slider, log interpolated through the anchors. */
function ringBase(value = Number(els.bright.value)) {
  const v = Math.min(100, Math.max(0, value));
  const [lo, from, to] = v <= 50 ? [0, RING_MIN, RING_DEFAULT] : [50, RING_DEFAULT, RING_MAX];
  const t = (v - lo) / 50;
  return Math.exp(Math.log(from) + t * (Math.log(to) - Math.log(from)));
}

// The mallet slider sets two things at once, because a real mallet does: how wide
// it is (the Gaussian radius, which decides what the strike can reach spatially)
// and how hard it is (the contact time, which decides which modes it can pump).
//
// Hardness is the contact ratio, the harmonic number where audibleAmps' contact
// rolloff turns over, so contact time T = 1 / (ratio * reference pitch). The
// default slider position keeps the old fixed 2.2 (about 3.5 ms at 130 Hz). It is
// interpolated on a log scale, because both hardness and perceived brightness are
// ratios: 8.8 at the narrow, hard-stick end (about 0.9 ms) and 0.55 at the wide,
// soft-beater end (about 14 ms). Nothing here moves where a mode sits.
const MALLET_MIN = 2;
const MALLET_DEFAULT = 9;
const MALLET_MAX = 30;
const CONTACT_HARD = 8.8;
const CONTACT_DEFAULT = 2.2;
const CONTACT_SOFT = 0.55;

/** Contact ratio for a slider value: log interpolation through the three anchors. */
function contactRatio(value = Number(els.mallet.value)) {
  const v = Math.min(MALLET_MAX, Math.max(MALLET_MIN, value));
  const [lo, hi, from, to] =
    v <= MALLET_DEFAULT
      ? [MALLET_MIN, MALLET_DEFAULT, CONTACT_HARD, CONTACT_DEFAULT]
      : [MALLET_DEFAULT, MALLET_MAX, CONTACT_DEFAULT, CONTACT_SOFT];
  const t = (v - lo) / (hi - lo);
  return Math.exp(Math.log(from) + t * (Math.log(to) - Math.log(from)));
}

// Where the hardest strike on this drum should land, taken at the fundamental's
// peak. Under renderStrike's limiter knee (0.9), so a strike is rendered linear;
// measured over every node at the hardest mallet, a lobed outline can still reach
// about 0.9, and only that rare overload is shaped.
const TARGET_PEAK = 0.72;

/**
 * One loudness scale per drum, taken at the hardest mallet the slider can make
 * (narrowest radius, shortest contact). That setting has the largest total drive,
 * so no strike on any setting can reach the limiter, and a softer mallet comes
 * out quieter as well as darker, as a real soft beater does. Scaling each radius
 * to its own headroom did the opposite: it made a wide mallet louder on the
 * fundamental and cancelled the cue. Depends only on the drum, so it is
 * recomputed only when the drum changes.
 */
function headroom() {
  if (state.headroom === null || state.headroom === undefined) {
    state.headroom = strikeHeadroom(
      state.drum.mesh,
      state.drum.modes,
      state.norms,
      state.freqs,
      state.weights,
      MALLET_MIN / 100,
      CONTACT_HARD,
      referenceHz(),
    );
  }
  return state.headroom;
}
/** |a_k| normalised to the loudest: how much of the sound each mode actually is. */
function driveProfile(amps) {
  let peak = 0;
  for (let k = 0; k < amps.length; k++) peak = Math.max(peak, Math.abs(amps[k]));
  const out = new Array(amps.length).fill(0);
  if (peak <= 0) return out;
  for (let k = 0; k < amps.length; k++) out[k] = Math.abs(amps[k]) / peak;
  return out;
}

/**
 * Sounds and animates a modal mixture. Every sound in the app goes through here,
 * so a single mode and a full strike cannot drift apart in how they are made.
 *
 * `kind` is 'strike' - a mallet, which excites every mode at once - or 'mode',
 * one mode by itself. The second is not something a mallet can do; it exists
 * because you cannot understand a mixture without first hearing its ingredients.
 */
function ring({ amps, taus, kind, x = 0, y = 0, gain = 1, vel = 1, ratio = CONTACT_DEFAULT }) {
  const { drum, freqs } = state;

  // Reference amplitude for the colour bands: peak displacement near the moment
  // the fundamental first reaches full swing.
  const probe = new Float64Array(drum.mesh.nodeCount);
  fieldAtTime(drum.modes, amps, freqs, taus, 1 / (4 * freqs[0]), probe);
  let peak = 0;
  for (let i = 0; i < probe.length; i++) {
    const a = Math.abs(probe[i]);
    if (a > peak) peak = a;
  }

  state.strike = {
    kind,
    x,
    y,
    amps,
    taus,
    // Stamped by the first frame that draws this strike, NOT here. A rAF callback
    // carries the start time of the frame it belongs to, so it can be older than
    // a performance.now() taken later in the same frame - and everything below
    // this line is synchronous main-thread work (creating the AudioContext,
    // strikeHeadroom's full node sweep on the first strike, renderStrike), which
    // on a first click can run for hundreds of ms. Reading the clock here
    // therefore produced a t0 *ahead* of the next frame's `now`, and a negative
    // elapsed time then blew up exp(-t/tau) into a huge frozen field and threw
    // out of the render loop on a negative arc radius. Letting the frame supply
    // its own clock makes elapsed >= 0 by construction.
    t0: null,
    // A soft hit moves the membrane less, so the colour scale follows vel.
    refAmp: (peak > 1e-9 ? peak : 1) / vel,
    // The same length renderStrike gives the sound, so the picture and the
    // voice end together, muted or not.
    ends: ringSeconds(freqs, amps, taus, audioCtx ? audioCtx.sampleRate : 48000),
  };
  state.view = 'struck';
  state.drive = driveProfile(amps);
  els.prompt.hidden = true;
  setDrive(els.spectrum, state.drive);
  refreshComb();

  if (state.muted) return;
  const ctx = ensureAudio();
  if (!ctx) return;

  const samples = renderStrike({
    freqs,
    amps,
    taus,
    sampleRate: ctx.sampleRate,
    gain: gain * vel,
    onsetSeconds: 1 / (ratio * referenceHz()),
  });
  state.lastWav = { samples, sampleRate: ctx.sampleRate };

  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.copyToChannel(samples, 0);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = state.bend;
  const out = ctx.createGain();
  out.gain.value = 0.85;
  src.connect(out).connect(masterBus);

  // Overlapping strikes are natural - a real drum does not mute itself when you
  // hit it again - but the pile-up has to be bounded. A voice is kept with its
  // gain node so the oldest can be faded out instead of cut: stopping a loud
  // voice mid-cycle is a step in the waveform, which is an audible click.
  const voice = { src, out };
  src.addEventListener('ended', () => {
    const i = state.voices.indexOf(voice);
    if (i >= 0) state.voices.splice(i, 1);
  });
  state.voices.push(voice);
  while (state.voices.length > MAX_VOICES) {
    const oldest = state.voices.shift();
    const now = ctx.currentTime;
    try {
      oldest.out.gain.cancelScheduledValues(now);
      oldest.out.gain.setValueAtTime(oldest.out.gain.value, now);
      oldest.out.gain.setTargetAtTime(0, now, 0.003);
      oldest.src.stop(now + 0.03);
    } catch {
      /* already finished */
    }
  }
  src.start();
}

/**
 * Retunes everything ringing, and every strike started while the bend holds, by
 * one factor. playbackRate scales every frequency by the same factor, which is
 * what a uniform change of tension does, and it also shortens the ring by that
 * factor. So this approximates a tension change; it is not a new solve. The
 * animation's clock runs at the same rate (drawFrame) so the field matches.
 */
function setBend(factor, smoothing) {
  state.bend = factor;
  state.bendSmooth = smoothing;
  if (!audioCtx) return;
  for (const voice of state.voices) {
    voice.src.playbackRate.setTargetAtTime(factor, audioCtx.currentTime, smoothing);
  }
}

/** A mallet lands at (x, y). Every mode responds, in proportion to how much it
 *  moves at that point - which is why where you hit changes the timbre. */
function strike(x, y, vel = 1) {
  const { drum } = state;
  if (!drum) return;
  // iOS Safari only unlocks an AudioContext when resume() is called synchronously,
  // as close to the top of a user-gesture handler as possible. Calling it here,
  // before the mesh projection and mode weighting below, is what makes a first
  // tap reliably produce sound instead of a silent context. See ensureAudio().
  if (!state.muted) ensureAudio();
  // The projection is pure geometry; audibleAmps turns it into what a mallet
  // impulse actually leaves ringing. Zeros survive, so a strike on a nodal line
  // still cannot wake that mode.
  const projected = strikeAmplitudes(
    drum.mesh,
    drum.modes,
    x,
    y,
    malletRadius(),
    state.weights,
  );
  const ratio = contactRatio();
  const refHz = referenceHz();
  const amps = audibleAmps(projected, state.norms, state.freqs, ratio, refHz);
  const taus = decayTimes(state.freqs, ringBase(), ringBalance, refHz);
  const gain = TARGET_PEAK / headroom();
  ring({
    amps,
    taus,
    kind: 'strike',
    x,
    y,
    gain,
    // vel scales only the one per-drum gain, never the modal amplitudes, so nodal
    // zeros stay exact and a soft hit is the same timbre, quieter.
    vel,
    ratio,
  });
  // What the /erae "save modes" json writes: the numbers this strike used, copied
  // so a later slider move or bend cannot change a strike already made.
  state.lastStrike = {
    x,
    y,
    malletRadius: malletRadius(),
    contactRatio: ratio,
    contactSeconds: 1 / (ratio * refHz),
    velocity: vel,
    referenceHz: refHz,
    ringOutSeconds: ringBase(),
    dampingBrightness: ringBalance,
    playbackRate: state.bend,
    renderGain: gain * vel,
    freqs: Float64Array.from(state.freqs),
    projected: Float64Array.from(projected),
    amps: Float64Array.from(amps),
    taus: Float64Array.from(taus),
  };
  // Say what is actually on screen. Leaving the readout on "Mode 8" while sixteen
  // modes ring together would be the interface lying about the physics.
  showStruckReadout(amps);
  maybeShowIosSoundHint();
  maybeShowPromoToast();
  setSelected(els.spectrum, -1);
}

/** Sounds one mode on its own, so the mixture a strike makes becomes legible. */
function playModeAlone(i) {
  const { drum, freqs } = state;
  if (!drum || !freqs || i < 0 || i >= freqs.length) return;
  // Same reasoning as strike(): unlock the context as the first thing this
  // gesture handler does, not after building the mode's amplitude vector.
  if (!state.muted) ensureAudio();
  const amps = new Float64Array(freqs.length);
  amps[i] = 1;
  // A lone sinusoid needs far less gain than a strike to reach the same level.
  // Its peak sits well under the limiter's knee, so it renders as a pure tone.
  ring({ amps, taus: decayTimes(freqs, ringBase(), ringBalance, referenceHz()), kind: 'mode', gain: 0.45 });
  setSelected(els.spectrum, i);
  showModeReadout(i, true);
}

// ------------------------------------------------------------------ rendering

/**
 * One animation frame.
 *
 * Wrapped so that the loop is rescheduled no matter what happens inside. This is
 * not decoration: `requestAnimationFrame` used to be the last statement, so a
 * single throw anywhere above it stopped the loop for the rest of the page's life
 * and the drum froze until a reload. A bad frame should cost one frame.
 */
function frame(now) {
  try {
    drawFrame(now);
    erae.send(now);
  } catch (err) {
    // Report once rather than every 16 ms, then carry on.
    if (!frame.warned) {
      frame.warned = true;
      console.error('frame failed, continuing', err);
    }
  }
  requestAnimationFrame(frame);
}

/* Erae 2 support lives on its own page, erae.html, which tools/erae-page.mjs builds
 * from index.html and marks with data-page="erae". Only that page imports
 * src/app/erae/, so the home page never requests a byte of it. Until the import
 * resolves, and for good on the home page, the frame loop talks to this stand-in. */
let erae = { send() {}, cancelDraw() {}, drumChanged() {} };
if (document.body.dataset.page === 'erae') {
  import('./erae/index.js')
    .then(({ setupErae }) => {
      erae = startErae(setupErae);
    })
    .catch((err) => console.error('erae support failed to load', err));
}

function startErae(setupErae) {
  return setupErae({
    state,
    els: {
      button: el('btn-erae'),
      label: el('erae-label'),
      status: el('erae-status'),
      line: el('erae-line'),
      lineText: el('erae-line-text'),
      press: el('erae-press'),
      stretch: el('erae-stretch'),
      banner: els.statusBanner,
      calibrate: el('erae-calibrate'),
      calibrateReset: el('erae-calibrate-reset'),
      padsReset: el('erae-pads-reset'),
      pressure: el('erae-pressure-text'),
      simLink: el('erae-sim-link'),
      detail: el('erae-detail'),
      detailOut: el('erae-detail-out'),
      overtones: el('erae-overtones'),
      overtonesOut: el('erae-overtones-out'),
      saveJson: el('erae-save-json'),
      saveScl: el('erae-save-scl'),
      saveStatus: el('erae-save-status'),
    },
    modes: { snapshot: modeSnapshot, download },
    strike,
    containsPoint: (x, y) => board.containsShapePoint(x, y),
    ensureAudio,
    sliders: { pitch: els.pitch, bright: els.bright, mallet: els.mallet },
    presetIds: PRESETS.map((p) => p.id),
    selectPreset: choosePreset,
    selectShape: chooseShape,
    isSolving: () => !els.solving.hidden,
    setDetail,
    setOvertones,
    setBend,
    advance: advanceHidden,
    drawing: {
      enter() {
        if (state.drawMode) setDrawMode(false);
        state.eraeDraw = true;
        state.stroke = [];
        clearNotice();
        showPrompt();
      },
      leave() {
        state.eraeDraw = false;
        state.stroke = [];
        showPrompt();
      },
      preview(points) {
        state.stroke = points;
      },
      // The same conversion and solve as finishStroke below, for a stroke that came from the Erae.
      submit(points) {
        // A finger on the Erae wobbles more than a mouse, so small kinks are simplified away
        // before the self-crossing check rather than refused by it.
        const result = strokeToPolygon(points, { tolerance: 0.02 });
        if (!result.ok) {
          showNotice(result.error);
          return result;
        }
        solve({ kind: 'custom', polygon: result.polygon });
        return result;
      },
    },
  });
}

/**
 * Steps the strike clock and fills state.fieldBuf for this moment. Both the frame
 * loop and the hidden-page Erae tick call it, with timestamps from one time base
 * (rAF timestamps and performance.now() share it), so dt is the time since
 * whichever of them ran last and the clock never advances twice for one moment.
 */
function advanceField(now) {
  const { drum } = state;
  let refAmp = 1;
  let ringing = false;
  let age = 0;

  if (state.view === 'struck' && state.strike) {
    // The first frame to see this strike owns its zero. Math.max is belt and
    // braces: one clock, but never let a skew of any origin run time backwards
    // into exp(-t/tau).
    // Time is accumulated rather than read off t0 so a pitch bend can speed
    // the clock up exactly as it speeds the sound up. shownBend eases toward
    // the target with the same time constant as the audio ramp.
    if (state.strike.t0 === null) {
      state.strike.t0 = now;
      state.strike.last = now;
      state.strike.played = 0;
    }
    const dt = Math.max(0, (now - state.strike.last) / 1000);
    state.strike.last = now;
    state.shownBend += (state.bend - state.shownBend) * (1 - Math.exp(-dt / state.bendSmooth));
    state.strike.played += dt * state.shownBend;
    const elapsed = state.strike.played;
    age = elapsed;
    // Under prefers-reduced-motion, hold the peak displacement instead of
    // animating the ring-out. The information survives; the movement does not.
    const t = reducedMotion ? Math.min(elapsed, 1 / (4 * state.freqs[0])) : elapsed;
    fieldAtTime(drum.modes, state.strike.amps, state.freqs, state.strike.taus, t, state.fieldBuf);
    refAmp = state.strike.refAmp;
    ringing = true;
  } else {
    // At rest. Nothing is vibrating, so nothing may move or change colour: the
    // resting view is the selected mode as a still figure.
    state.fieldBuf.set(drum.modes[state.selectedMode] || drum.modes[0]);
  }
  return { refAmp, ringing, age };
}

/** A hidden page has no canvas to draw, but the Erae still needs the field. */
function advanceHidden(now) {
  if (state.drawMode || !state.drum) return;
  const { ringing } = advanceField(now);
  if (ringing && state.strike.played > state.strike.ends) endRing();
}

/** The ring-out is over: back to the resting view of the selected mode. */
function endRing() {
  state.view = 'mode';
  restoreModeView();
  showPrompt();
}
function drawFrame(now) {
  board.resize();
  board.clear();

  if (state.drawMode || state.eraeDraw) {
    // The plate is now a blank sheet, not the previous drum: draw a guide
    // showing where a stroke actually lands, so it's clear where to draw.
    board.drawDrawGuide();
    if (state.stroke.length) board.drawStroke(state.stroke, false);
    return;
  }

  if (state.drum) {
    const { refAmp, ringing, age } = advanceField(now);
    if (!els.mesh.checked) board.drawField(state.fieldBuf, refAmp);
    if (ringing && state.strike.played > state.strike.ends) endRing();

    if (els.mesh.checked) {
      // The red/blue displacement field and the mesh compete for attention, and
      // the whole point of switching the mesh on is to see the mesh. Show the
      // triangulation on the plain plate instead, in solid ink so it reads
      // clearly, rather than as faint hairlines drifting over a coloured field.
      board.drawMesh('rgba(20,18,15,0.55)', ringing ? state.fieldBuf : null, refAmp, ringing);
    }
    board.drawOutline();

    // Only a mallet has a location. A lone mode is not struck anywhere, so marking
    // a point on it would be inventing one.
    if (ringing && state.strike.kind === 'strike') {
      // Reuses the clamped age above rather than reading the clock a second time.
      board.drawStrikeMarker(state.strike.x, state.strike.y, age);
    }

    if (document.activeElement === els.board && !state.drawMode) {
      const p = board.toPixel(state.cursor.x, state.cursor.y);
      const ctx = board.ctx;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7 * board.dpr, 0, Math.PI * 2);
      ctx.strokeStyle = '#14120f';
      ctx.lineWidth = 2 * board.dpr;
      ctx.stroke();
    }
  }
}

function renderReadout() {
  if (!state.drum || !state.freqs) return;
  const f0 = state.freqs[0];
  const note = freqToNote(f0);
  const harm = harmonicity(Array.from(state.freqs));
  const ratio = state.freqs[1] / f0;
  const parts = [
    text('Lowest mode '),
    strong(`${f0.toFixed(1)} Hz`),
    text(` (${note.label}). The second sits at `),
    strong(`${ratio.toFixed(3)}×`),
    text(' the first - '),
    span('note', `${harm.verdict}.`),
  ];
  // Name the equation when there is one. The numbers above are a property of that
  // formula, and a formula is a thing you can edit by one character, which is the
  // reason for typing one instead of tracing.
  if (state.formula) parts.push(text(' '), span('tex', formulaLabel(state.formula)));
  els.readout.replaceChildren(...parts);
}

function showModeReadout(i, playing = false) {
  const f = state.freqs[i];
  const note = freqToNote(f);
  const parts = [text('Mode '), strong(String(i + 1)), text(' at '), strong(`${f.toFixed(1)} Hz`)];
  if (i === 0) {
    parts.push(text(` (${note.label}), the lowest this outline allows. `));
  } else {
    parts.push(
      text(` (${note.label}), `),
      strong(`\u00D7${(f / state.freqs[0]).toFixed(3)}`),
      text(' the lowest. '),
    );
  }
  parts.push(
    span(
      'note',
      playing
        ? 'That is this one mode by itself. No mallet can do it - a real strike always wakes many at once.'
        : 'The pale channels are nodal lines, where the surface never moves.',
    ),
  );
  els.readout.replaceChildren(...parts);
}

function showStruckReadout(amps) {
  let loud = 0;
  for (let k = 1; k < amps.length; k++) {
    if (Math.abs(amps[k]) > Math.abs(amps[loud])) loud = k;
  }
  const peak = Math.abs(amps[loud]) || 1;
  const silent = [];
  for (let k = 0; k < amps.length; k++) {
    if (Math.abs(amps[k]) / peak < 0.04) silent.push(k + 1);
  }

  els.readout.replaceChildren(
    text('Loudest: '),
    strong(`mode ${loud + 1}`),
    text(` at ${state.freqs[loud].toFixed(1)} Hz. `),
    span(
      'note',
      silent.length
        ? `${silent.length === 1 ? 'Mode' : 'Modes'} ${listNumbers(silent)} stayed silent because the strike hit a nodal line.`
        : 'Overtones are excited in proportion to surface motion at the strike point.',
    ),
  );
}

/** "1, 5 and 9", truncated so a well-placed miss cannot produce a paragraph. */
function listNumbers(ns, cap = 4) {
  const shown = ns.slice(0, cap).join(', ');
  if (ns.length > cap) return `${shown} and ${ns.length - cap} more`;
  const i = shown.lastIndexOf(', ');
  return i < 0 ? shown : `${shown.slice(0, i)} and ${shown.slice(i + 2)}`;
}

/** Back to rest: mode 1 shows the whole drum, any other shows itself. */
function restoreModeView() {
  if (!state.freqs) return;
  // The excitation rules describe a sound. Once it has died away they would be
  // describing nothing, so they go with it.
  state.drive = null;
  setDrive(els.spectrum, null);
  setSelected(els.spectrum, state.selectedMode);
  if (state.selectedMode === 0) renderReadout();
  else showModeReadout(state.selectedMode);
  refreshComb();
}

const text = (s) => document.createTextNode(s);
function strong(s) {
  const b = document.createElement('b');
  b.textContent = s;
  return b;
}
function span(cls, s) {
  const n = document.createElement('span');
  n.className = cls;
  n.textContent = s;
  return n;
}

function fmtPercent(v) {
  if (v < 1e-12) return 'exact';
  if (v < 0.0001) return '<0.01%';
  return `${(v * 100).toFixed(v < 0.01 ? 3 : 2)}%`;
}

/** Closed-form spectrum for the unit-area version of a preset, if one exists. */
function exactSpectrum(presetId, count) {
  switch (presetId) {
    case 'circle':
      // Unit area means radius 1/sqrt(pi), and lambda = (j/R)^2 = j^2 * pi.
      return diskSpectrum(count, 1 / Math.sqrt(Math.PI));
    case 'square':
      return rectangleSpectrum(count, 1, 1);
    case 'righttriangle':
      // Unit area with legs L gives L^2/2 = 1, so L = sqrt(2).
      return rightIsoscelesTriangleSpectrum(count, Math.SQRT2);
    default:
      return null;
  }
}

function renderFacts() {
  const d = state.diagnostics;
  if (!d) return;
  const rows = [];

  const exact = exactSpectrum(state.presetId, Math.min(8, state.drum.eigenvalues.length));
  let worstError = null;
  if (exact) {
    let worst = 0;
    for (let k = 0; k < exact.length; k++) {
      worst = Math.max(worst, Math.abs(state.drum.eigenvalues[k] - exact[k]) / exact[k]);
    }
    worstError = worst;
    rows.push(['error against exact answer', fmtPercent(worst), true]);
  } else {
    rows.push(['exact answer', 'no formula exists', false]);
  }

  rows.push(['unknowns solved', d.unknowns.toLocaleString(), false]);
  rows.push(['triangles', d.triangleCount.toLocaleString(), false]);
  rows.push(['smallest angle', `${d.minAngleDeg.toFixed(1)}°`, false]);
  rows.push(['outline reproduced to', fmtPercent(d.areaError), d.areaError < 1e-12]);
  rows.push(['eigen residual', d.maxResidual.toExponential(1), false]);
  rows.push(['solve time', `${d.solveMs} ms`, false]);

  if (els.ledgerSummary) {
    const headline =
      worstError !== null
        ? `${fmtPercent(worstError)} error · ${d.solveMs} ms`
        : `no exact formula · ${d.solveMs} ms`;
    els.ledgerSummary.textContent = headline;
  }

  els.facts.replaceChildren();
  for (const [label, value, flag] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    if (flag) dd.className = 'flag';
    els.facts.append(dt, dd);
  }
}

function setSolving(on) {
  els.solving.hidden = !on;
  if (on) els.solvingText.textContent = 'building the mesh';
}

function showNotice(message) {
  els.notice.textContent = message;
  els.notice.hidden = false;
}
function clearNotice() {
  els.notice.hidden = true;
  els.notice.textContent = '';
}

function showPrompt() {
  els.prompt.hidden = false;
  els.prompt.textContent = state.eraeDraw ? 'draw on the erae' : state.drawMode ? 'drag to trace' : 'tap the drum';
}

// ------------------------------------------------------------------- presets

/**
 * Draws the preset's own outline as its glyph, so the button shows the thing it
 * selects rather than a stand-in icon.
 */
function formGlyph(polygon) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  const s = 19 / Math.max(w, h);
  const ox = 12 - ((minX + maxX) / 2) * s;
  const oy = 12 + ((minY + maxY) / 2) * s;

  let d = '';
  polygon.forEach((p, i) => {
    const x = (p.x * s + ox).toFixed(2);
    const y = (oy - p.y * s).toFixed(2);
    d += `${i === 0 ? 'M' : 'L'}${x} ${y}`;
  });
  d += 'Z';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#14120f');
  path.setAttribute('data-fill', '');
  svg.append(path);
  return svg;
}

function buildPresetChips() {
  for (const preset of PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'form-chip';
    chip.dataset.id = preset.id;
    chip.title = preset.blurb;
    chip.setAttribute('aria-pressed', 'false');
    const label = document.createElement('span');
    label.textContent = preset.name.toLowerCase();
    chip.append(formGlyph(preset.polygon), label);
    chip.addEventListener('click', () => choosePreset(preset.id));
    // Draw and equation lead the row (markup order); the break element after them
    // forces a line, and every preset is inserted before it so the gallery reads
    // as the alternative rather than the default.
    els.presets.insertBefore(chip, els.formsBreak);
  }
}

/** What a preset button does, on screen or on the Erae. */
function choosePreset(id) {
  setFormulaMode(false);
  setDrawMode(false);
  solve({ kind: 'preset', id });
}

/** An Erae pad for a shape that is not a preset: a formula or an outline, solved like any other. */
function chooseShape(source) {
  setFormulaMode(false);
  setDrawMode(false);
  solve(source);
}

function updatePresetChips() {
  for (const chip of els.presets.children) {
    // Skip the draw button, which owns its own pressed state.
    if (!chip.dataset.id) continue;
    chip.setAttribute('aria-pressed', String(chip.dataset.id === state.presetId));
  }
}

function updateKac(preset) {
  if (preset && preset.pairedWith) {
    els.kac.hidden = false;
    els.kacText.textContent = preset.blurb;
    els.kacSwap.dataset.target = preset.pairedWith;
  } else {
    els.kac.hidden = true;
  }
  const stale = els.kac.querySelector('.kac-match');
  if (stale) stale.remove();
}

function selectMode(i) {
  state.selectedMode = i;
  if (state.drum && state.freqs) {
    // Picking a mode plays it. The old behaviour selected it silently, which made
    // the list look like a filter on the next strike - it is not one, and there is
    // no way to make a mallet excite a single mode.
    playModeAlone(i);
    maybeShowPromoToast();
    return;
  }
  state.view = 'mode';
  state.strike = null;
  setSelected(els.spectrum, i);
  showPrompt();
}

// ---------------------------------------------------------------------- input

/* ------------------------------------------------------------------- formulas */

/** Reads whichever notation is currently showing. */
function currentFormula() {
  if (state.formulaKind === 'polar') return { kind: 'polar', r: els.inR.value };
  return { kind: 'parametric', x: els.inX.value, y: els.inY.value };
}

function setFormulaKind(kind, focus = true) {
  state.formulaKind = kind;
  const polar = kind === 'polar';
  els.polarBtn.setAttribute('aria-pressed', String(polar));
  els.paramBtn.setAttribute('aria-pressed', String(!polar));
  els.formulaPolar.hidden = !polar;
  els.formulaParam.hidden = polar;
  if (focus) (polar ? els.inR : els.inX).focus();
}

function setFormulaMode(on) {
  // The two ways of making your own drum are alternatives, not layers. Opening one
  // closes the other, or the plate would be waiting for a stroke while the panel
  // waits for an equation.
  if (on && state.drawMode) setDrawMode(false);
  els.formula.hidden = !on;
  els.formulaBtn.setAttribute('aria-pressed', String(on));
  els.formulaBtn.setAttribute('aria-expanded', String(on));
  els.formulaLabelEl.textContent = on ? 'close the equation' : 'from an equation';
  if (on) {
    (state.formulaKind === 'polar' ? els.inR : els.inX).focus();
  } else {
    clearNotice();
  }
}

/** Loads a formula into the box and solves it, so the gallery is a starting point
 *  you can then edit rather than a fixed menu. */
function useExample(example) {
  setFormulaKind(example.formula.kind, false);
  if (example.formula.kind === 'polar') {
    els.inR.value = example.formula.r;
  } else {
    els.inX.value = example.formula.x;
    els.inY.value = example.formula.y;
  }
  els.formulaHint.textContent = example.note;
  solve({ kind: 'formula', formula: example.formula });
}

/**
 * Shows a formula in the panel without solving it. Used for anything that arrives
 * from outside - a shared link, or the address bar being edited - so an equation
 * turns up as something you can read and change rather than as an outline of
 * unexplained origin.
 */
function loadFormulaIntoPanel(formula) {
  setFormulaKind(formula.kind, false);
  if (formula.kind === 'polar') els.inR.value = formula.r;
  else {
    els.inX.value = formula.x;
    els.inY.value = formula.y;
  }
  if (state.drawMode) setDrawMode(false);
  els.formula.hidden = false;
  els.formulaBtn.setAttribute('aria-pressed', 'true');
  els.formulaBtn.setAttribute('aria-expanded', 'true');
  els.formulaLabelEl.textContent = 'close the equation';
}

function buildFormulaExamples() {
  for (const example of FORMULA_EXAMPLES) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip chip-tiny';
    chip.textContent = example.name;
    chip.title = formulaLabel(example.formula);
    chip.addEventListener('click', () => useExample(example));
    els.formulaExamples.append(chip);
  }
}

function setDrawMode(on) {
  if (on) erae.cancelDraw();
  if (on && !els.formula.hidden) setFormulaMode(false);
  state.drawMode = on;
  state.stroke = [];
  state.drawing = false;
  els.drawBtn.setAttribute('aria-pressed', String(on));
  els.drawLabel.textContent = on ? 'cancel drawing' : 'draw your own';
  els.board.style.cursor = on ? 'cell' : 'crosshair';
  // While you are tracing, every number on the right still belongs to the drum
  // that is no longer on screen. Say so rather than letting them read as current.
  els.staleNote.hidden = !on;
  // The comb describes the outgoing drum too, and unlike the lists it has no room
  // for a caveat, so it stands down while you trace.
  els.comb.hidden = on;
  if (on) {
    els.readout.replaceChildren(
      strong('Trace an outline'),
      text(' on the plate. Release to solve it. '),
      span('note', 'It has to be a single loop that does not cross itself.'),
    );
  } else if (state.drum) {
    restoreModeView();
  }
  showPrompt();
}

els.board.addEventListener('pointerdown', (e) => {
  els.board.focus();
  if (state.eraeDraw) return;
  if (state.drawMode) {
    state.drawing = true;
    state.stroke = [board.fromClientDraw(e.clientX, e.clientY)];
    els.board.setPointerCapture(e.pointerId);
    return;
  }
  const p = board.fromClient(e.clientX, e.clientY);
  if (board.containsShapePoint(p.x, p.y)) {
    state.cursor = p;
    strike(p.x, p.y);
  }
});

els.board.addEventListener('pointermove', (e) => {
  if (!state.drawing) return;
  const p = board.fromClientDraw(e.clientX, e.clientY);
  const last = state.stroke[state.stroke.length - 1];
  if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.004) state.stroke.push(p);
});

function finishStroke() {
  if (!state.drawing) return;
  state.drawing = false;
  const result = strokeToPolygon(state.stroke);
  state.stroke = [];
  if (!result.ok) {
    showNotice(result.error);
    return;
  }
  setDrawMode(false);
  solve({ kind: 'custom', polygon: result.polygon });
}

els.board.addEventListener('pointerup', finishStroke);
els.board.addEventListener('pointercancel', () => {
  state.drawing = false;
  state.stroke = [];
});

els.board.addEventListener('keydown', (e) => {
  if (state.drawMode) return;
  const step = e.shiftKey ? 0.02 : 0.06;
  let handled = true;
  switch (e.key) {
    case 'ArrowLeft':
      state.cursor.x -= step;
      break;
    case 'ArrowRight':
      state.cursor.x += step;
      break;
    case 'ArrowUp':
      state.cursor.y += step;
      break;
    case 'ArrowDown':
      state.cursor.y -= step;
      break;
    case 'Enter':
    case ' ':
      if (board.containsShapePoint(state.cursor.x, state.cursor.y)) {
        strike(state.cursor.x, state.cursor.y);
      }
      break;
    default:
      handled = false;
  }
  if (handled) e.preventDefault();
});

// ------------------------------------------------------------------ controls

els.pitch.addEventListener('input', () => {
  els.pitchOut.textContent = `${els.pitch.value} hz`;
  recomputeFrequencies();
  if (state.freqs) {
    renderSpectrum(els.spectrum, Array.from(state.freqs), state.selectedMode, selectMode);
    refreshComb();
    if (state.view !== 'struck') restoreModeView();
  }
});

els.bright.addEventListener('input', () => {
  const s = ringBase();
  els.brightOut.textContent = s < 0.8 ? 'short thud' : s > 3.5 ? 'long ring' : 'medium ring';
});

els.mallet.addEventListener('input', () => {
  const v = Number(els.mallet.value);
  els.malletOut.textContent = v < 7 ? 'hard stick' : v > 20 ? 'soft beater' : 'medium';
});

els.drawBtn.addEventListener('click', () => setDrawMode(!state.drawMode));

els.formulaBtn.addEventListener('click', () => setFormulaMode(els.formula.hidden));
els.polarBtn.addEventListener('click', () => setFormulaKind('polar'));
els.paramBtn.addEventListener('click', () => setFormulaKind('parametric'));
els.formula.addEventListener('submit', (e) => {
  e.preventDefault();
  clearNotice();
  solve({ kind: 'formula', formula: currentFormula() });
});

els.kacSwap.addEventListener('click', () => {
  const target = els.kacSwap.dataset.target;
  if (target) solve({ kind: 'preset', id: target });
});

els.iosSoundHintDismiss?.addEventListener('click', () => {
  els.iosSoundHint.hidden = true;
  try {
    sessionStorage.setItem('eigendrum-ios-hint-dismissed', '1');
  } catch {
    /* ignore */
  }
});

/* The status banner is a fact about hosting, not a fact about the drum, so it is
 * shown on load rather than gated to a strike, and it is not gated to the deployed
 * host either: whoever is running the site locally still benefits from knowing it is
 * close to a usage limit. A missing element (a future build with no banner content)
 * or a failed sessionStorage read both just mean "show it" - the safe default for a
 * message about the site possibly going down. */
if (els.statusBanner && els.statusBanner.textContent.trim()) {
  let dismissed = false;
  try {
    dismissed = sessionStorage.getItem('eigendrum-status-dismissed') === '1';
  } catch {
    /* ignore */
  }
  if (!dismissed) els.statusBanner.hidden = false;
}

els.statusBannerDismiss?.addEventListener('click', () => {
  els.statusBanner.hidden = true;
  try {
    sessionStorage.setItem('eigendrum-status-dismissed', '1');
  } catch {
    /* ignore */
  }
});

els.promoToastDismiss?.addEventListener('click', dismissPromoToast);

els.sound.addEventListener('click', () => {
  state.muted = !state.muted;
  // Pressed means sound is on, which is what the visible label says. Setting it
  // from `muted` made the two contradict each other for a screen reader.
  els.sound.setAttribute('aria-pressed', String(!state.muted));
  els.soundLabel.textContent = state.muted ? 'sound off' : 'sound on';
  els.soundCut.style.display = state.muted ? '' : 'none';
});
els.soundCut.style.display = 'none';

els.about.addEventListener('click', () => {
  els.dlgAbout.showModal();
  // Without this the dialog opens scrolled to its own close button, hiding the
  // title, the equation and the accuracy section.
  els.dlgAbout.scrollTop = 0;
  els.aboutBody.scrollTop = 0;
  els.aboutBody.focus({ preventScroll: true });
});

els.dlgAbout.addEventListener('click', (event) => {
  if (event.target === els.dlgAbout) els.dlgAbout.close();
});

els.share.addEventListener('click', async () => {
  const url = shareUrl(
    state.source.kind === 'preset'
      ? { kind: 'preset', id: state.source.id }
      : { kind: 'custom', polygon: normalizeShape(state.source.polygon).polygon },
  );
  try {
    await navigator.clipboard.writeText(url);
    els.shareStatus.textContent = 'link copied';
  } catch {
    els.shareStatus.textContent = url;
  }
});

els.wav.addEventListener('click', () => {
  if (!state.lastWav) {
    els.shareStatus.textContent = 'strike the drum first, then save its sound';
    return;
  }
  download(
    encodeWav(state.lastWav.samples, state.lastWav.sampleRate),
    `eigendrum-${state.presetId || 'custom'}.wav`,
  );
  els.shareStatus.textContent = 'sound saved';
});

els.png.addEventListener('click', () => {
  els.board.toBlob((blob) => {
    if (blob) download(blob, `eigendrum-${state.presetId || 'custom'}.png`);
    els.shareStatus.textContent = 'image saved';
  });
});

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * The numbers the /erae "save modes" buttons export (see modeexport.js), or null
 * while there is no finished solve to describe. Reads results only: nothing here
 * meshes or solves.
 */
function modeSnapshot() {
  if (!state.drum || !els.solving.hidden || !state.outline) return null;
  const source = state.solvedSource;
  const preset = source.kind === 'preset' ? PRESETS_BY_ID.get(source.id) : null;
  const formula = source.kind === 'formula' ? source.formula : null;
  const d = state.diagnostics;
  return {
    shape: {
      source: source.kind,
      id: preset ? preset.id : null,
      name: preset ? preset.name : formula ? formulaLabel(formula) : 'drawn shape',
      formula: formula ? { ...formula } : null,
      link: shareUrl(
        preset
          ? { kind: 'preset', id: preset.id }
          : formula
            ? { kind: 'formula', formula }
            : { kind: 'custom', polygon: state.outline },
      ),
      outline: state.outline.map((p) => ({ x: p.x, y: p.y })),
    },
    mesh: {
      nodes: d.nodeCount,
      interiorNodes: d.interiorCount,
      triangles: d.triangleCount,
      h: d.h,
      minAngleDeg: d.minAngleDeg,
      areaError: d.areaError,
      targetNodes: state.targetNodes,
    },
    eigenvalues: Float64Array.from(state.drum.eigenvalues),
    referenceHz: referenceHz(),
    fundamentalHz: state.freqs[0],
    strike: state.lastStrike,
  };
}

window.addEventListener('resize', () => {
  board.resize();
  positionPromoToast();
});
desktopLayoutQuery.addEventListener('change', positionPromoToast);

/**
 * Keys play modes directly, matching the row numbers shown in the index: 1
 * through 9 on either the top row or the numpad for modes 1-9, then Q W E R T Y
 * U continue the same row of the keyboard for modes 10-16. Standard detail solves
 * 16 modes, so this reaches exactly the last one; the Erae page's finer steps add
 * modes that are played from their rows, not from keys. Ignored
 * while typing into a text field (the equation box) or while tracing.
 */
const MODE_KEYCODES = [
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
  'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU',
];
const NUMPAD_KEYCODES = [
  'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9',
];

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
  if (state.drawMode || state.drawing) return;
  if (!state.drum || !state.freqs) return;

  let i = MODE_KEYCODES.indexOf(e.code);
  if (i < 0) i = NUMPAD_KEYCODES.indexOf(e.code);
  if (i < 0) return;
  if (i >= state.freqs.length) return;

  e.preventDefault();
  selectMode(i);
});

/**
 * Follow the URL when it changes under us.
 *
 * The formula format exists so that a shape is readable text you can retype and
 * edit, and the address bar is the most obvious place to edit it. Without this the
 * invitation was a lie: changing `#f=p:1+0.3cos(5t)` to `cos(7t)` and pressing
 * enter did nothing at all. `writeHash` uses `replaceState`, which does not fire
 * this event, so there is no loop.
 */
window.addEventListener('hashchange', () => {
  const next = readHash();
  if (!next) return;
  if (next.kind === 'preset' && PRESETS_BY_ID.has(next.id)) {
    if (state.presetId === next.id) return;
    setFormulaMode(false);
    setDrawMode(false);
    solve({ kind: 'preset', id: next.id });
  } else if (next.kind === 'formula') {
    loadFormulaIntoPanel(next.formula);
    solve({ kind: 'formula', formula: next.formula });
  } else if (next.kind === 'custom') {
    setFormulaMode(false);
    setDrawMode(false);
    solve({ kind: 'custom', polygon: next.polygon });
  }
});

/*
 * Links the two views of the same spectrum. Hovering a comb tick highlights the
 * matching row in the mode list, and hovering or focusing a row raises its own
 * tick the same way `.is-selected` already does - so the reader can find the
 * same mode in whichever view they were not already looking at.
 *
 * Delegated on the two containers rather than bound per-row or per-tick:
 * `renderSpectrum` and `renderComb` both replace their children wholesale on
 * every solve, which would silently drop any listener attached to a row or a
 * tick itself. `#spectrum` and `#comb-axis` are never replaced, only emptied,
 * so binding here once is what survives every re-render.
 */
function linkModeAndTick(mode, linked) {
  const tick = combEls.axis.querySelector(`.comb-tick[data-mode="${mode}"]`);
  tick?.classList.toggle('is-hover-linked', linked);
  const row = els.spectrum.querySelector(`.mode-row[data-mode="${mode}"]`);
  row?.classList.toggle('is-hover-linked', linked);
}

els.spectrum.addEventListener('pointerover', (e) => {
  const row = e.target.closest('.mode-row');
  if (row) linkModeAndTick(row.dataset.mode, true);
});
els.spectrum.addEventListener('pointerout', (e) => {
  const row = e.target.closest('.mode-row');
  if (row) linkModeAndTick(row.dataset.mode, false);
});
// Keyboard parity with the pointer version above: tabbing through the rows
// raises the same tick a mouse hover would.
els.spectrum.addEventListener('focusin', (e) => {
  const row = e.target.closest('.mode-row');
  if (row) linkModeAndTick(row.dataset.mode, true);
});
els.spectrum.addEventListener('focusout', (e) => {
  const row = e.target.closest('.mode-row');
  if (row) linkModeAndTick(row.dataset.mode, false);
});
combEls.axis.addEventListener('pointerover', (e) => {
  const tick = e.target.closest('.comb-tick');
  if (tick && tick.dataset.mode != null) linkModeAndTick(tick.dataset.mode, true);
});
combEls.axis.addEventListener('pointerout', (e) => {
  const tick = e.target.closest('.comb-tick');
  if (tick && tick.dataset.mode != null) linkModeAndTick(tick.dataset.mode, false);
});

// -------------------------------------------------------------------- startup

buildPresetChips();
buildFormulaExamples();
board.resize();
requestAnimationFrame(frame);

const fromUrl = readHash();
if (fromUrl?.kind === 'custom') solve({ kind: 'custom', polygon: fromUrl.polygon });
else if (fromUrl?.kind === 'formula') {
  // Show the shared equation in the box as well as solving it, so a link arrives as
  // something you can edit rather than as an outline of unexplained origin. If it
  // does not compile, `solve` posts the reason and the box is where you fix it.
  loadFormulaIntoPanel(fromUrl.formula);
  // A link is untrusted: if the equation does not compile, the notice says why and
  // the page still has to come up with a drum on it.
  if (!solve({ kind: 'formula', formula: fromUrl.formula })) {
    // Keep the reason on screen. Falling back to a working drum must not also erase
    // the explanation of why the link did not load.
    solve({ kind: 'preset', id: 'circle' }, { keepNotice: true });
  }
} else if (fromUrl?.kind === 'preset' && PRESETS_BY_ID.has(fromUrl.id)) {
  solve({ kind: 'preset', id: fromUrl.id });
} else {
  solve({ kind: 'preset', id: 'circle' });
}

// Last, deliberately. The first solve is the only thing a visitor is waiting for, and
// an ad script competing for the main thread while the mesher is running would show up
// as a slower drum rather than as a slower advert. `mountAds` is a no-op off-origin,
// so this line does nothing at all locally or in the test suites.
mountAds();

// The visit counter is an aggregate page-load count in Cloudflare D1. It is
// deliberately not a unique-user tracker: no cookie, IP address or browser
// identifier is stored. Shown only once a real number comes back, never as a
// placeholder, and hidden on failure rather than displaying something invented.
if (adsAllowed()) {
  const visitEl = el('visit-count');
  fetch('/api/visit', { method: 'POST', keepalive: true })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!visitEl || !data || !Number.isFinite(data.count)) return;
      visitEl.textContent = `${data.count.toLocaleString('en-US')} visits since launch`;
      visitEl.hidden = false;
    })
    .catch(() => {
      /* No number is better than a wrong one. */
    });

  mountPresence(el('online-count'));
}
