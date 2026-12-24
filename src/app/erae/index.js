/**
 * Erae 2 support: shows the live drum on the controller's LEDs and turns a tap
 * on the surface into the same strike a mouse click makes. Everything else (the
 * sound, the field, the solve) stays where it was. main.js only calls
 * setupErae() once, send() every frame and drumChanged() after each solve.
 *
 * Around the drum sit faders, preset pads, a pen pad and a tension strip
 * (layout.js). A finger belongs to whatever it first touched until it lifts, so
 * a fader can be dragged across the drum without striking it, and a strike that
 * slides off the drum cannot drag a fader. The pen pad hands the surface to one
 * finger tracing a new outline inside the drum region (pen.js).
 */
import { EraeLink, ZONE, unavailableReason } from './link.js';
import { EraeRaster } from './raster.js';
import { layout, contains } from './layout.js';
import { paintControls } from './controls.js';
import { PenSession, outlineToZone, paintPen, stretchToFill } from './pen.js';
import { LedStream } from './leds.js';
import { MARGIN, PressTracker, outlineDistance } from './press.js';
import { Calibration, DEFAULT_PRESSURE, forgetPressure, loadPressure, normalisePressure, paintCalibration, savePressure } from './calibrate.js';
import { CUE_MS, paintMalletCue } from './cue.js';
import { EXTRA_SHAPES } from './shapes.js';
import { forgetPads, loadPads, savePads, storedForm } from './pads.js';
import { freqToNote } from '../../audio/notes.js';
import { startBackground, stopBackground } from './background.js';
import { mountDetail, mountOvertones } from './detail.js';
import { mountSave } from './save.js';
import { mountVideo } from './video.js';

// A page whose frame loop has been silent this long is hidden, minimised or covered, whatever document.hidden says.
const FRAME_STALE_MS = 120;
// Even a feather touch should be heard, so calibrated pressure scales loudness from this floor up to full.
const PRESSURE_FLOOR = 0.2;
const PRESSURE_SLOPE = 1 - PRESSURE_FLOOR;
// The top of the tension strip bends up this many semitones, about what pushing on a frame drum's head gives.
const MAX_BEND = 4;
// setTargetAtTime settles in about three time constants: 20 ms onto a bend, 150 ms back off it.
const BEND_SMOOTH = 0.007;
const RELEASE_SMOOTH = 0.05;
const ACTION_CLICK = 0;
const ACTION_RELEASE = 2;
// How long the border stays red after an outline is refused.
const REFUSED_MS = 700;
// The Erae's sequencer replays recorded touches exactly like live ones, so a replayed
// tap on a preset would throw away a shape that was just drawn. For this long after a
// drawn or typed shape is solved, preset pads do nothing.
const PRESET_GUARD_MS = 2000;
// Switching back from another Erae layout means pressing the device's own buttons
// along the top edge, and those presses reach us as touches on the top row.
const IDLE_MS = 1000;
const TOP_GUARD_MS = 300;
const LINE_MS = 500;
// A finger that stays this long on a shape pad, without moving more than HOLD_SLOP LEDs, opens the pen for that pad.
const HOLD_MS = 3000;
const HOLD_SLOP = 1;
// The pad only starts to light up after this much of the hold, so an ordinary tap does not flicker.
const HOLD_SHOW_MS = 300;
const STRETCH_KEY = 'eigendrum-erae-stretch';
const PEN_PROMPT = 'draw on the erae, then press the green pad';
const CROSSING_TEXT = 'the line crosses itself: undo the last stroke or clear';

const SIM_REQUESTED = /[?&]sim(=|&|$)/.test(location.search);
let simShimLoaded = false;
// The simulator docks in this page so both stay visible; see dock.js for why.
// ?nodock keeps the simulator out of the page, for opening it in its own tab.
const NODOCK = /[?&]nodock(=|&|$)/.test(location.search);
if (SIM_REQUESTED && !NODOCK) import('./dock.js').then((dock) => dock.mountDock());

/** The simulator replaces navigator.requestMIDIAccess, so it has to load before the first connect. */
function loadSimShim() {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'tools/erae-sim/midi-shim.js';
    script.onload = script.onerror = resolve;
    document.head.appendChild(script);
  });
}

/**
 * state: main's app state (read only here). els: { button, label, status, line,
 * lineText, press, stretch, banner, calibrate, calibrateReset, padsReset, pressure, simLink }: the connect
 * button, its label, the status text, the slim line shown while connected, its
 * text, the off-drum press toggle, the stretch to fill toggle, the page's top banner, hidden while an Erae is
 * in use, the calibrate and reset buttons, the text naming the pressure range, and
 * the console's link to the simulator, detail and detailOut: the detail slider
 * and its readout, wired to setDetail({ modes, nodes }) from main, and overtones
 * and overtonesOut: the overtones slider and its readout, wired to
 * setOvertones(balance) from main.
 * strike(x, y, vel) is the mouse strike path, containsPoint tells whether a drum
 * coordinate lies inside the outline, ensureAudio unlocks sound on a click.
 * sliders: { pitch, bright, mallet } range inputs. presetIds lists the presets in
 * button order and selectPreset(id) is what an on-screen preset button does;
 * selectShape(source) solves one of the extra shapes in shapes.js.
 * isSolving() is true while a solve runs. setBend(factor, smoothing) retunes
 * everything ringing. advance(now) steps the strike clock and field without drawing,
 * for frames built while the page is hidden.
 * drawing is how the page takes part in tracing an outline: enter() and leave()
 * bracket the mode, preview(points) shows the stroke so far on the canvas, and
 * submit(points) runs the same conversion and solve as a mouse stroke and returns
 * { ok, error }. Points are in the stroke space of the on-screen draw mode.
 * modes: { snapshot, download } for the save modes buttons (els.saveJson,
 * els.saveScl, els.saveStatus); see save.js.
 */
export function setupErae({ state, els, strike, containsPoint, ensureAudio, sliders, presetIds, selectPreset, selectShape, isSolving, setDetail, setOvertones, setBend, advance, drawing, modes }) {
  // The video, the detail and overtones sliders and the save buttons work with or without an Erae connected.
  mountVideo();
  mountDetail(els.detail, els.detailOut, setDetail);
  mountOvertones(els.overtones, els.overtonesOut, setOvertones);
  mountSave({ json: els.saveJson, scl: els.saveScl, status: els.saveStatus }, modes);
  const raster = new EraeRaster();
  const leds = new LedStream((x, y, w, h, rgb) => link.send(x, y, w, h, rgb));
  const press = new PressTracker();
  const padCount = presetIds.length + EXTRA_SHAPES.length;
  let lastFrame = 0;
  let busy = false;
  let ui = null;
  let uiKey = '';
  // finger id -> the rectangle it landed on, until it lifts
  const owners = new Map();
  let tension = -1;
  // Whether a bend is applied, and its factor, so an unchanged bend is not re-sent every frame.
  let bent = false;
  let bentFactor = 1;
  let pressOn = true;
  // Stretch to fill, off unless the player turned it on in this browser.
  let stretchOn = false;
  try {
    stretchOn = localStorage.getItem(STRETCH_KEY) === '1';
  } catch {
    // storage refused, so it stays off
  }
  let pen = null;
  // The red border timer and the mallet cue timer: -1 off, 0 waiting for the first frame to stamp it.
  let refusedUntil = -1;
  let cueUntil = -1;
  let lastStatus = '';
  let penImage = null;
  // Whether the status text is showing the crossing warning.
  let crossingShown = false;
  // The pressure range every reading is mapped through, and the calibration under way, if any.
  let pressure = loadPressure() ?? DEFAULT_PRESSURE;
  let calibration = null;
  let calibrationText = '';
  let calibrationImage = null;
  let presetGuardUntil = 0;
  // The player's own outlines, pad index to { polygon, source }. The source is what
  // solve() was given, so the selected pad can be found by identity, as for EXTRA_SHAPES.
  const custom = Object.create(null);
  const stored = loadPads(padCount);
  for (const key of Object.keys(stored)) custom[key] = { polygon: stored[key], source: { kind: 'custom', polygon: stored[key] } };
  // The pad the pen is drawing for, or -1 for the pen pad's own drawing.
  let penPad = -1;
  // The source of the last shape drawn with the pen, so its solve still starts the preset guard.
  let drawnSource = null;
  let lastTouch = -Infinity;
  let topGuardUntil = 0;
  let lineAt = -Infinity;

  function layoutFor(width, height) {
    const key = width + 'x' + height;
    if (key !== uiKey) {
      uiKey = key;
      ui = layout(width, height, padCount);
    }
    return ui;
  }

  function setSlider(input, y, r) {
    const v = Math.min(1, Math.max(0, (y - r.y) / r.h));
    const min = Number(input.min);
    const max = Number(input.max);
    const next = String(min + v * (max - min));
    input.value = next;
    // The slider snaps to its step; only tell the app when the snapped value moved.
    if (input.value === input.dataset.eraeLast) return;
    input.dataset.eraeLast = input.value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /**
   * The strip and the off-drum press each ask for a bend; the larger wins. When
   * neither is held the pitch springs back. Called on every finger message and
   * every frame, because the press is smoothed over time.
   */
  function applyBend(now) {
    const pressed = press.active ? normalisePressure(press.value(now), pressure) : 0;
    if (tension < 0 && !press.active) {
      if (!bent) return;
      bent = false;
      bentFactor = 1;
      setBend(1, RELEASE_SMOOTH);
      return;
    }
    const factor = 2 ** ((MAX_BEND * Math.max(tension, pressed, 0)) / 12);
    if (bent && Math.abs(factor - bentFactor) < 1e-4) return;
    bent = true;
    bentFactor = factor;
    setBend(factor, BEND_SMOOTH);
  }

  function releaseAll() {
    owners.clear();
    press.clear();
    tension = -1;
    applyBend(performance.now());
  }

  /** The prompt while drawing: the pen pad's own, or which button the drawing is for. */
  const penPrompt = () => (penPad >= 0 ? `drawing for button ${penPad + 1}, then press the green pad` : PEN_PROMPT);

  /** pad: the shape pad to draw for, or -1 from the pen pad. A pad's own outline, if any, starts on the canvas. */
  function enterPen(pad = -1) {
    // Fingers already holding a fader, the strip or a press lose their claim, so nothing keeps moving under the pen.
    releaseAll();
    // The canvas is the drum region, so a drawing plays back at the size and place it was drawn.
    const { width, height } = link.zone;
    pen = new PenSession(width, height, layoutFor(width, height).drum);
    penPad = pad;
    if (pad >= 0 && custom[pad]) pen.load(outlineToZone(custom[pad].polygon, pen.region));
    refusedUntil = -1;
    crossingShown = pen.crossing;
    drawing.enter();
    drawing.preview(pen.preview());
    els.status.textContent = crossingShown ? CROSSING_TEXT : penPrompt();
  }

  function leavePen() {
    pen = null;
    penPad = -1;
    drawing.leave();
    els.status.textContent = lastStatus;
  }

  function submitPen() {
    const pad = penPad;
    // The outline loaded for this pad, untouched: nothing to redraw, so the pad's shape is simply chosen.
    if (pad >= 0 && pen.loaded) {
      leavePen();
      selectShape(custom[pad].source);
      els.status.textContent = `button ${pad + 1} kept its shape`;
      return;
    }
    // Done on an empty canvas gives a pad back its own shape, or leaves an empty pad empty.
    if (pad >= 0 && !pen.points.length) {
      restorePad(pad);
      return;
    }
    // Stretch to fill applies to an Erae pen drawing only, never to presets, formulas, links or mouse strokes.
    const result = drawing.submit(stretchOn ? stretchToFill(pen.stroke(), pen.region) : pen.stroke());
    if (result.ok) {
      drawnSource = state.source;
      leavePen();
      if (pad >= 0) savePad(pad, result.polygon, state.source);
      return;
    }
    // Refused: stay in pen mode with the points kept, say why, and flash the border.
    refusedUntil = 0;
    els.status.textContent = result.error;
  }

  /** Writes every custom outline back, in the stored form. */
  function persistPads() {
    const out = Object.create(null);
    for (const key of Object.keys(custom)) out[key] = custom[key].polygon;
    savePads(out);
  }

  function savePad(pad, polygon, source) {
    custom[pad] = { polygon: storedForm(polygon), source };
    persistPads();
    els.status.textContent = `saved to button ${pad + 1}`;
  }

  function restorePad(pad) {
    delete custom[pad];
    persistPads();
    leavePen();
    const own = padSource(pad);
    if (own === null) {
      els.status.textContent = `button ${pad + 1} left empty`;
      return;
    }
    if (pad < presetIds.length) selectPreset(own);
    else selectShape(own);
    els.status.textContent = `button ${pad + 1} back to its own shape`;
  }

  /** What a pad holds before any drawing: a preset id, an extra shape's source, or null for an empty pad. */
  function padSource(index) {
    if (index < presetIds.length) return presetIds[index];
    return EXTRA_SHAPES[index - presetIds.length].source;
  }

  /**
   * The canvas owns every touch. 'done' submits, 'undo' takes off the last stroke,
   * 'clear' wipes, and 'clear' on an empty canvas leaves.
   */
  function onPenFinger(f, now) {
    const pad = pen.touch(f, now);
    if (pad === 'done') {
      submitPen();
      if (!pen) return;
    } else if (pad === 'undo') {
      if (pen.undo()) refusedUntil = -1;
    } else if (pad === 'clear') {
      if (!pen.points.length) {
        leavePen();
        return;
      }
      pen.clear();
      refusedUntil = -1;
      els.status.textContent = penPrompt();
    }
    showCrossing();
    drawing.preview(pen.preview());
  }
  /** Says so while the outline crosses itself, and goes back to the prompt once it does not. */
  function showCrossing() {
    if (pen.crossing === crossingShown) return;
    crossingShown = pen.crossing;
    els.status.textContent = crossingShown ? CROSSING_TEXT : penPrompt();
  }

  function onFinger(f) {
    if (!link.zone) return;
    // A Release can arrive under another zone id, and a calibration must not keep a lifted finger.
    if (calibration && (f.zone === ZONE || f.action === ACTION_RELEASE)) {
      calibration.touch(f);
      return;
    }
    // A Release under another zone id would leave a pad finger holding forever, and a hold opens the pen.
    if (f.zone !== ZONE && f.action === ACTION_RELEASE && owners.get(f.id)?.kind === 'preset') {
      onPadRelease(f.id, performance.now());
      return;
    }
    if (f.zone !== ZONE) return;
    const now = performance.now();
    if (now - lastTouch > IDLE_MS) topGuardUntil = now + TOP_GUARD_MS;
    lastTouch = now;
    // A new touch on the top row just after a quiet spell is most likely the Erae's own layout buttons.
    if (f.action === ACTION_CLICK && now < topGuardUntil && f.y >= link.zone.height - 1) return;
    const u = layoutFor(link.zone.width, link.zone.height);
    if (pen) {
      onPenFinger(f, now);
      return;
    }
    if (f.action === ACTION_CLICK) {
      const t = target(u, f, now);
      if (t) owners.set(f.id, t);
      if (t && t.kind === 'preset' && isEmptyPad(t.rect.index)) {
        // An empty pad has nothing to select, so a touch on it goes straight to drawing.
        enterPen(t.rect.index);
        return;
      }
    }
    const own = owners.get(f.id);
    if (own && own.kind === 'preset') {
      if (f.action === ACTION_RELEASE) onPadRelease(f.id, now);
      else if (Math.hypot(f.x - own.x, f.y - own.y) > HOLD_SLOP) own.moved = true;
      return;
    }
    if (f.action === ACTION_RELEASE) {
      owners.delete(f.id);
      press.drop(f.id);
      if (own && own.kind === 'tension' && ![...owners.values()].some((o) => o.kind === 'tension')) tension = -1;
      applyBend(now);
      return;
    }
    if (!own) return;
    // The strip is a spring-loaded ribbon: the finger's height sets the bend, so pressure is left to the strike.
    if (own.kind === 'fader') {
      setSlider(sliders[own.rect.name], f.y, own.rect);
    } else if (own.kind === 'tension') {
      tension = Math.min(1, Math.max(0, (f.y - own.rect.y) / own.rect.h));
      applyBend(now);
    } else if (own.kind === 'press') {
      if (!pressOn) return;
      press.set(f.id, f.z);
      applyBend(now);
    } else if (f.action === ACTION_CLICK && own.kind === 'draw') {
      enterPen();
    }
  }

  const isEmptyPad = (index) => padSource(index) === null && !custom[index];

  /** A pad finger lifted. Unless its hold already opened the pen, that was a tap, which selects the pad's shape. */
  function onPadRelease(id, now) {
    const own = owners.get(id);
    owners.delete(id);
    if (own && !pen) choosePad(own.rect.index, now);
  }

  /**
   * Opens the pen for the first pad held still for HOLD_MS. Fingers send nothing
   * while they rest, so this runs every frame. enterPen() drops every finger's
   * claim, so the held one cannot also select its shape when it lifts.
   */
  function checkHolds(now) {
    for (const own of owners.values()) {
      if (own.kind !== 'preset' || own.moved || now - own.at < HOLD_MS) continue;
      enterPen(own.rect.index);
      return;
    }
  }

  /** The pad being held and how far through the hold, for the LEDs. A quick tap shows nothing. */
  function holding(now) {
    for (const own of owners.values()) {
      if (own.kind !== 'preset' || own.moved) continue;
      const progress = (now - own.at - HOLD_SHOW_MS) / (HOLD_MS - HOLD_SHOW_MS);
      if (progress > 0) return { index: own.rect.index, progress: Math.min(1, progress) };
    }
    return null;
  }

  function choosePad(index, now) {
    if (isSolving() || now < presetGuardUntil) return;
    if (custom[index]) selectShape(custom[index].source);
    else if (index < presetIds.length) selectPreset(presetIds[index]);
    else if (padSource(index)) selectShape(padSource(index));
  }

  function target(u, f, now) {
    const r = u.faders.find((q) => contains(q, f.x, f.y));
    if (r) return { kind: 'fader', rect: r };
    const p = u.presets.find((q) => contains(q, f.x, f.y));
    // Replayed sequencer touches land on pads too, so the guard after a drawn shape covers holds as well as taps.
    if (p) return now < presetGuardUntil ? null : { kind: 'preset', rect: p, x: f.x, y: f.y, at: now, moved: false };
    if (u.draw && contains(u.draw, f.x, f.y)) return { kind: 'draw', rect: u.draw };
    if (u.tension && contains(u.tension, f.x, f.y)) return { kind: 'tension', rect: u.tension };
    if (contains(u.drum, f.x, f.y)) return onDrum(f, u.drum);
    return null;
  }

  /**
   * A touch on the drum region strikes when it is inside the outline. Clear of the
   * outline by more than MARGIN it is a hand pressing the head taut; nearer than
   * that it does nothing, so a strike that just misses the rim does not bend.
   */
  function onDrum(f, rect) {
    if (state.drawMode || !state.drum || !raster.ready) return null;
    const p = raster.toDrum(f.x, f.y);
    if (containsPoint(p.x, p.y)) {
      strike(p.x, p.y, PRESSURE_FLOOR + PRESSURE_SLOPE * normalisePressure(f.z, pressure));
      return { kind: 'drum', rect };
    }
    const away = outlineDistance(state.drum.mesh.polygon, p.x, p.y) * raster.fit.scale;
    if (away <= MARGIN) return null;
    return { kind: 'press', rect };
  }

  const fraction = (input) => (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));

  function selectedPad() {
    // A pad's own outline wins over the preset under it, which is no longer what it plays.
    for (const key of Object.keys(custom)) {
      if (custom[key].source === state.source) return Number(key);
    }
    const k = presetIds.indexOf(state.presetId);
    if (k >= 0 && !custom[k]) return k;
    const e = EXTRA_SHAPES.findIndex((s) => s.source && s.source === state.source);
    return e >= 0 && !custom[presetIds.length + e] ? presetIds.length + e : -1;
  }

  function paint(rgb, width, now) {
    const note = state.drum && state.freqs && !state.drawMode ? freqToNote(state.freqs[0]) : null;
    const empty = new Set();
    for (let k = 0; k < padCount; k++) {
      if (isEmptyPad(k)) empty.add(k);
    }
    paintControls(rgb, width, ui, {
      faders: { pitch: fraction(sliders.pitch), bright: fraction(sliders.bright), mallet: fraction(sliders.mallet) },
      note: note ? note.name + note.octave : '',
      selected: selectedPad(),
      tension,
      custom: new Set(Object.keys(custom).map(Number)),
      empty,
      holding: holding(now),
    });
  }

  /** The mallet's size as a faint ring on the drum, for CUE_MS after the mallet moves. */
  function paintCue(rgb, width, u, now) {
    if (cueUntil === 0) cueUntil = now + CUE_MS;
    if (cueUntil < 0) return;
    if (now > cueUntil) {
      cueUntil = -1;
      return;
    }
    const { scale, mx, my } = raster.fit;
    const radius = (Number(sliders.mallet.value) / 100) * scale;
    paintMalletCue(rgb, width, u.drum, mx, my, radius, fraction(sliders.mallet), (cueUntil - now) / CUE_MS);
  }

  sliders.mallet.addEventListener('input', () => {
    if (link.connected) cueUntil = 0;
  });

  els.press.addEventListener('change', () => {
    pressOn = els.press.checked;
    if (pressOn) return;
    press.clear();
    applyBend(performance.now());
  });

  if (els.stretch) {
    els.stretch.checked = stretchOn;
    els.stretch.addEventListener('change', () => {
      stretchOn = els.stretch.checked;
      try {
        localStorage.setItem(STRETCH_KEY, stretchOn ? '1' : '0');
      } catch {
        // kept for this visit only
      }
    });
  }

  function showPressure() {
    els.pressure.textContent = `light ${pressure.light.toFixed(2)}, hard ${pressure.hard.toFixed(2)}`;
  }
  function stopCalibration(text) {
    calibration = null;
    calibrationText = '';
    els.calibrate.textContent = 'calibrate';
    els.status.textContent = text;
  }
  /** Two timed presses. Until both are done every touch goes to the calibration and does nothing else. */
  function startCalibration() {
    releaseAll();
    calibration = new Calibration();
    els.calibrate.textContent = 'cancel calibration';
    showCalibration(performance.now());
  }
  function showCalibration(now) {
    const left = calibration.remaining(now);
    const text = left === null ? calibration.prompt : `${calibration.prompt}, ${left} s`;
    if (text === calibrationText) return;
    calibrationText = text;
    els.status.textContent = text;
  }
  function finishCalibration(result) {
    if (result.error) {
      stopCalibration(result.error);
      return;
    }
    pressure = result.pressure;
    savePressure(pressure);
    showPressure();
    stopCalibration('pressure calibrated');
  }
  els.calibrate.addEventListener('click', () => {
    if (calibration) stopCalibration('calibration cancelled');
    else if (link.connected) startCalibration();
    else els.status.textContent = 'connect the erae first, then calibrate';
  });
  els.calibrateReset.addEventListener('click', () => {
    forgetPressure();
    pressure = DEFAULT_PRESSURE;
    showPressure();
    if (calibration) stopCalibration('pressure reset to the default');
    else els.status.textContent = 'pressure reset to the default';
  });
  els.padsReset.addEventListener('click', () => {
    if (!confirm('Forget the shapes drawn for the erae buttons and give every button its own shape back?')) return;
    for (const key of Object.keys(custom)) delete custom[key];
    forgetPads();
    els.status.textContent = 'buttons reset to their own shapes';
  });
  showPressure();
  // With the simulator docked, the console's simulator link leads back out of it.
  if (SIM_REQUESTED && els.simLink) {
    els.simLink.href = '/erae';
    els.simLink.textContent = 'leave the simulator';
  }
  function showLine(on) {
    els.line.hidden = !on;
    // The banner is about the website, not the instrument; once an Erae is in use it stays out of the way.
    if (on && els.banner) els.banner.hidden = true;
  }

  const link = new EraeLink({
    onStatus: (text) => {
      // While connected the slim line says it, so the status text is kept for news.
      lastStatus = link.connected ? '' : text;
      if (pen && !link.connected) leavePen();
      if (calibration && !link.connected) stopCalibration('');
      els.status.textContent = lastStatus;
      els.label.textContent = link.connected ? 'disconnect erae' : 'connect erae';
      showLine(link.connected);
      if (link.connected) startBackground(hiddenFrame);
      else stopBackground();
    },
    // The device forgot what it showed, so the next frame sends the whole zone.
    onRejoin: () => leds.reset(),
    onFinger,
  });

  els.button.addEventListener('click', async () => {
    if (busy) return;
    if (link.connected) {
      link.disconnect();
      releaseAll();
      return;
    }
    // Erae touches are not user gestures, so audio is unlocked by this click.
    if (!state.muted) ensureAudio();
    busy = true;
    try {
      if (SIM_REQUESTED && !simShimLoaded) {
        simShimLoaded = true;
        await loadSimShim();
      }
      const why = unavailableReason();
      if (why) {
        els.status.textContent = why;
        return;
      }
      raster.reset();
      leds.reset();
      await link.connect();
    } catch (err) {
      console.error('erae connect failed', err);
      els.status.textContent = 'could not connect to erae';
    } finally {
      busy = false;
    }
  });

  /** One frame for a page the frame loop is not serving: the same steps, minus the canvas. */
  function hiddenFrame(now) {
    if (!document.hidden && now - lastFrame < FRAME_STALE_MS) return;
    try {
      advance(now);
      sendImage(now);
    } catch (err) {
      console.error('hidden erae frame failed', err);
    }
  }

  /** The regions sent separately while playing: the drum is paced, the side controls go when they change. */
  function playPlan(u, width, height) {
    if (!u.left) return { key: 'play', regions: [{ name: 'drum', rect: { x: 0, y: 0, w: width, h: height }, paced: true }] };
    return {
      key: 'play',
      regions: [
        { name: 'drum', rect: u.drum, paced: true },
        { name: 'left', rect: u.left, paced: false },
        { name: 'right', rect: u.right, paced: false },
      ],
    };
  }

  function sendImage(now) {
    if (!link.connected) return;
    const { width, height } = link.zone;
    const u = layoutFor(width, height);
    applyBend(now);
    let rgb;
    let plan;
    const result = calibration ? calibration.tick(now) : null;
    if (result) finishCalibration(result);
    // A pad held long enough opens the pen, which this same frame then draws.
    if (!calibration && !pen) checkHolds(now);
    if (calibration) {
      showCalibration(now);
      if (!calibrationImage || calibrationImage.length !== width * height * 3) calibrationImage = new Uint8Array(width * height * 3);
      rgb = calibrationImage;
      paintCalibration(rgb, width, height, calibration);
      plan = { key: 'calibrate', regions: [{ name: 'zone', rect: { x: 0, y: 0, w: width, h: height }, paced: true }] };
    } else if (pen) {
      pen.expire(now);
      // The red border is timed from the first frame that shows it, like the strike clock in main.js.
      if (refusedUntil === 0) refusedUntil = now + REFUSED_MS;
      if (refusedUntil > 0 && now > refusedUntil) refusedUntil = -1;
      if (!penImage || penImage.length !== width * height * 3) penImage = new Uint8Array(width * height * 3);
      rgb = penImage;
      paintPen(rgb, width, height, pen, refusedUntil >= 0);
      plan = { key: 'pen', regions: [{ name: 'zone', rect: { x: 0, y: 0, w: width, h: height }, paced: true }] };
    } else {
      if (state.drawMode || !state.drum) {
        if (!raster.ready) return;
        rgb = raster.blank();
      } else {
        raster.prepare(state.drum, width, height, u.drum);
        const struck = state.view === 'struck' && state.strike;
        rgb = raster.render(state.fieldBuf, struck ? state.strike.refAmp : 1);
        paintCue(rgb, width, u, now);
      }
      paint(rgb, width, now);
      plan = playPlan(u, width, height);
    }
    leds.frame(now, rgb, width, height, plan, state.voices.length);
    if (now - lineAt >= LINE_MS) {
      lineAt = now;
      els.lineText.textContent = `erae 2 connected, ${width} x ${height}, led ${leds.fps(now)} fps, eigendrum.com`;
    }
  }

  return {
    /** Called each frame after the canvas is drawn. */
    send(now) {
      lastFrame = now;
      sendImage(now);
    },
    /** The page started its own draw mode, which takes the surface back from the pen. */
    cancelDraw() {
      if (pen) leavePen();
    },
    /** A new drum was solved: the old fit no longer describes it. */
    drumChanged() {
      raster.reset();
      const src = state.source;
      // A shape chosen from a pad is not new, but one just drawn for a pad is.
      const fromPad = EXTRA_SHAPES.some((s) => s.source === src) || Object.keys(custom).some((k) => custom[k].source === src);
      const drawn = src && (src === drawnSource || ((src.kind === 'custom' || src.kind === 'formula') && !fromPad));
      drawnSource = null;
      if (drawn) presetGuardUntil = performance.now() + PRESET_GUARD_MS;
      if (link.connected) raster.prepare(state.drum, link.zone.width, link.zone.height, layoutFor(link.zone.width, link.zone.height).drum);
    },
  };
}
