# Eigendrum on the Erae 2

Eigendrum's Erae page, `/erae` (https://eigendrum.com/erae once it is live, http://localhost:8080/erae locally), draws the live drum on the Erae's 42 x 24 LEDs. Nodal lines and colours move as the drum rings. A tap strikes the drum at that spot, and how hard you press sets how loud it is. The note name and three faders sit on the left, preset pads and a tension strip on the right. The sound still comes from the laptop. The home page loads none of this: it only links to the Erae page from its footer.

## The surface

```
 cols 0-7   8-9   cols 10-32               cols 33-41
+--------+-----+------------------------+-------------+
|  C 3   |     |                        |  [] []      |  rows 19-23: note name
|        |     |                        |  [] []      |  row 18: dark
| P  R  M|     |                        |  [] []   || |
| i  i  a| gap |          drum          |  [] []   || |
| t  n  l|     |                        |  [] []   || |
| c  g  l|     |                        |  [] []   || |
| h     e|     |                        |  []      || |
|       t|     |                        |  pen        |
+--------+-----+------------------------+-------------+
```

- Note name: the top five rows over the faders show the note the drum sounds, in the same 3 x 5 letters as before, for example `C3`. When a sharp and the octave do not both fit in 8 LEDs the octave is dropped, so `C#3` shows as `C#`. It follows the shape and the pitch fader, and is blank while drawing.

- Pitch, ring-out and mallet faders, rows 0 to 17: touch or slide up and down to set them. A fader only takes a finger that lands on it first, so a strike that slides off the drum's left edge cannot drag it. The two dark columns are there for the same reason.

- Drum: tap to strike. Pressure sets loudness. Several fingers make separate, overlapping strikes.

- Mallet cue: moving the mallet fader, or the mallet slider on screen, shows a faint ring on the drum for about half a second. Its size is the mallet's size. A soft beater is a wide, blurred ring and the hardest stick is one LED.

- Presets: thirteen 2 x 2 pads with a dark LED round each. The bright one is selected. The first eleven are the presets on the page. The last two exist only here: a polar equation, `r = 1 + 0.5cos(t*(1+t*0.666))`, and an empty pad, shown as two dim corners, waiting for a shape of your own. Taps are ignored while a shape is solving and for 2 seconds after a drawn or typed shape solves, because the Erae's sequencer replays old taps exactly like new ones.

- Tension strip: hold a finger on it and slide up to raise the pitch of everything ringing, up to 4 semitones. Let go and it springs back.

- Off-drum press: press anywhere on the drum area outside the outline, more than one LED clear of it, and the pressure bends the pitch the same way, up to the same 4 semitones. With the strip and a press both held, the bigger bend wins. Touches within one LED of the outline do nothing, so a strike that just misses the rim stays silent. The checkbox in the page's Erae console turns this off.
- Pressure: the Erae's pressure reading is mapped onto the range between a light and a hard press, for strike loudness and the off-drum bend alike. Calibrate it with `calibrate` in the page's Erae console on first use, or after changing to a different skin: press lightly and hold for 3 seconds, then hard for 3 seconds. Touches during calibration do nothing else, the result is kept only in this browser's local storage, and `reset` deletes it and goes back to the default range. The console shows the light and hard values in use.
- Detail: the console's `detail` slider gives up to 32 modes on a finer mesh. It adds a little brightness to the attack of low notes, and a solve takes longer: measured in Chrome on the circle, about 0.6 s at standard (16 modes, 2200 nodes), 2 s at fine (24 modes, 4000 nodes) and 5 to 6 s at finest (32 modes, 6000 nodes). Keys still play modes 1 to 16; the extra modes play from their rows.
- Overtones: the console's `overtones` slider sets the balance between the two damping terms, from 0, where the high modes die fast, to 1, where they last almost as long as the fundamental. The default 0.5 is the home page's sound, and the home page has no such slider.

Both bends speed the sound up rather than solving a new drum, so the ring also gets a little shorter. Pressing inside the drum to change its tension or damping where you press needs a new model and is not built.

## Drawing a shape

Tap the violet pen pad. The drum's own area becomes the canvas, framed in dim lights, so a shape plays back at the size and place it was drawn; a finger outside the frame draws on its edge. A red clear pad and an amber undo pad sit at the bottom of the left columns and a green done pad in the bottom-right. Faders, presets and the drum ignore touches until you leave. The console's `stretch drawings to fill the drum` checkbox, off by default and kept in this browser, scales a pen drawing separately in width and height so it fills the drum area before it is solved. That changes the shape, so the sound, and it never touches presets, equations, links or mouse drawings.

One finger draws at a time. The first finger on the canvas owns the stroke until it lifts, and every other finger is ignored. Lifting does not finish the outline: put a finger down again and it carries on from there, with a dim line showing how the gap will be joined. A touch only starts drawing once it has moved more than one LED, so a tap, such as one replayed by the Erae's sequencer while you draw, leaves no dot and no join.

Tap done to close the outline and solve it. If it is refused, the border flashes red, the reason shows in the console's status line, and your points stay so you can keep drawing. If the line crosses itself the border turns amber and the status text says so. Tap undo to take off the last stroke, or clear to wipe the points. Clear on an empty canvas leaves pen mode.

To draw a shape for a pad, hold the pad still for 3 seconds: it turns violet as you hold, then the canvas opens with the status reading `drawing for button N`. A tap on the empty pad opens it straight away. If the pad already has a shape of yours, it starts on the canvas. Done saves the outline to that pad, in this browser's local storage, and plays it; the pad then shows one brighter corner. Clear then done on an empty canvas gives the pad back its own shape, or leaves the empty pad empty. `reset buttons` in the console forgets every drawn pad.
The sensor jitters, so points closer than a quarter of an LED are dropped, points off the edge are pulled back to it, and the outline is smoothed a little before it is solved. A finger that goes quiet for half a second counts as lifted, because a Release can get lost.

## Saving modes

The console's `save modes` group works with or without an Erae. `json` saves the last strike on the current drum as `eigendrum-<shape>-modes.json`: each mode's eigenvalue, frequency, ratio and cents above mode 1, decay time and Q, plus three honestly named levels: the signed geometric projection, the signed audible modal amplitude, and the level relative to the loudest mode of that strike (with its dB, relative only). A mode more than 100 dB down, such as one whose nodal line runs under the mallet, exports as an exact 0 with `silent: true` and dB `null`. The file also records the shape and a link back to it, the mesh, the strike position, the mallet and the sliders that made it, and a legend for every level. There is no absolute dB anywhere, because the model has no calibrated sound level.

`scala .scl` saves `eigendrum-<shape>.scl`, a Scala tuning with every mode from 2 up as cents above mode 1, so another synth can play the partials as notes. It needs no strike. The ratios come from P1 finite element eigenvalues, which are upper bounds on the exact ones, so they shift a little with the mesh and with the `detail` setting. The file says so in its comments. The code is `src/app/modeexport.js` and `src/app/erae/save.js`, tested in `tests/export.test.mjs`.

## Video

Below the setup section is a video of Henry Lowengard playing Eigendrum on his Erae 2. Until it is pressed it is a link with a poster served from this site, so the page asks YouTube for nothing. A plain click or Enter swaps in the player from youtube-nocookie.com; a ctrl or middle click opens the YouTube page instead. From `file://` it stays a link, because YouTube refuses to play an embed without a referrer. The markup and the VideoObject structured data are both built from `tools/erae-page/video.mjs`.

## Try it without an Erae

You need Node 20 or newer and Chrome or Opera.

1. `git clone https://github.com/BaselAshraf81/eigendrum.git`, then `cd eigendrum` and `git checkout feature/erae-midi`.

2. Run `npm run erae`. It starts a local server and opens http://localhost:8080/erae?sim, the Erae page with a small `simulated erae` panel docked in the corner. Any Erae page link with `?sim` docks it, and the console's `try it with the simulator` link does the same. Leave the terminal open and press Ctrl+C there to stop.

3. Click "connect erae", then use the mouse in the panel in place of your fingers. The panel's pressure slider stands in for the Erae's pressure sensor: it sets how hard a strike hits, and how far an off-drum press bends. With the mouse held down, the scroll wheel moves it too.

`hide` folds the panel to its title bar and `open in own window` moves it to its own tab.

## Try it with your Erae 2

1. In Erae Lab, add one API Zone at index 0 that covers the whole surface, send the layout to the Erae, and plug it in over USB.

2. Open https://eigendrum.com/erae in Chrome or Opera, or run `npm run erae -- --no-open` and open `http://localhost:8080/erae`. It needs https or localhost, so not file://, and not Safari or Firefox, which have no Web MIDI with SysEx. On a phone the page says so and plays like the home page.

3. Click "connect erae" and allow the MIDI permission.

When it works, the console's line beside the button reads `erae 2 connected, 42 x 24, led 22 fps, eigendrum.com`, with the LED frame rate live. The donation banner at the top of the page stays hidden for the rest of the visit. Otherwise the status says `erae not found` (check the cable and the layout), `no api zone: add one in erae lab`, `erae did not answer` (the Erae is not running the API), `midi access was blocked` (reset the permission), or that the address or browser cannot use Web MIDI. A zone narrower than 34 LEDs gets the drum alone.

After more than a second with no touches, the top row ignores new touches for 300 ms, since switching back from another Erae layout means pressing the buttons along that edge.

## LED traffic

Web MIDI gives no sign of when a message has gone out, so there is nothing to throttle against. A fast two-handed roll on a real Erae blanked the whole grid for about a second and a half when every frame was a full 42 x 24 image. Now the drum, the left faders and the right column are sent as separate images, each only when its pixels changed. The drum goes at most every 40 ms, or every 66 ms with four or more voices ringing. A full image every 2 seconds repairs anything lost. In the simulator a sustained roll went from about 45 kB/s to 23 kB/s.

## What is tested

The simulator speaks the same SysEx bytes as the real device. The byte code is checked against Embodme's Python reference and the vendor example in `tools/erae-sim/vendor/`. The earlier version of this branch ran on a real Erae 2. The changes above have only run in the simulator.

Checks: `npm test`, `node tools/erae-sim/check-codec.mjs`, and `http://localhost:8080/tools/erae-sim/check.html?sim` then "Run checks" (close any other simulator tab first). The LEDs keep updating when the window is hidden, because a small worker drives them then.

## Where the code is

`erae.html` is generated from `index.html` by `tools/erae-page/build.mjs` (`npm run erae-page`), with the console and setup markup in `tools/erae-page/` and the Erae-only styles in `styles/erae.css`. `npm test` fails when `erae.html` is stale. `src/app/main.js` imports `src/app/erae/` only on a page marked `data-page="erae"`. `src/app/erae/` holds finger routing (`index.js`), layout and controls (`layout.js`, `controls.js`), drawing (`pen.js`), the off-drum press (`press.js`), the mallet cue (`cue.js`), the two extra pads (`shapes.js`), the pads you draw for (`pads.js`), LED pacing (`leds.js`), Web MIDI and SysEx (`link.js`, `codec.js`) and the drum's LED image (`raster.js`). `tools/erae-sim/` is the simulator and its checks.
