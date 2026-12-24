/**
 * Builds erae.html, the Erae 2 page, from index.html: `npm run erae-page`.
 * `node tools/erae-page/build.mjs --check` exits 1 when erae.html is stale, and
 * `npm test` runs it, so the two pages cannot drift apart.
 *
 * The Erae page is the whole instrument plus a console for the controller, and the
 * instrument markup is long and changes often. Generating the page means there is
 * one copy of it to maintain, and main.js stays one script: it imports
 * src/app/erae/ only when the body says data-page="erae", so the home page never
 * loads that code at all.
 *
 * Every edit below is a literal anchor that must match exactly once. When index.html
 * changes under an anchor the build stops and names it, rather than writing a page
 * with a piece missing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { layout } from '../../src/app/erae/layout.js';
import { paintControls } from '../../src/app/erae/controls.js';
import { colour, EDGES, RIM } from '../../src/app/erae/raster.js';
import { EXTRA_SHAPES } from '../../src/app/erae/shapes.js';
import { PRESETS } from '../../src/app/presets.js';
import { freqToNote } from '../../src/audio/notes.js';
import { besselJ1, besselJZero } from '../../src/math/bessel.js';
import { VIDEO } from './video.mjs';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const ROOT = at('../../');
const OUT = at('../../erae.html');
// Git may check text out with CRLF on Windows; the page is built and compared in LF.
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');

const URL_ = 'https://eigendrum.com/erae';
const TITLE = 'Eigendrum on the Erae 2 - play a solved drum by hand';
const SHORT_TITLE = 'Eigendrum on the Erae 2';
const DESCRIPTION =
  'Play Eigendrum from an Embodme Erae 2. The solved drum rings on its LEDs, a tap strikes it and pressure sets how hard. Chrome or Opera, over USB.';

let html = read(ROOT + 'index.html');

if (!/^[A-Za-z0-9_-]{11}$/.test(VIDEO.id)) {
  console.error(`erae page: the video id "${VIDEO.id}" in tools/erae-page/video.mjs is not a YouTube id.`);
  process.exit(1);
}
/** The same rule as edit(), for the placeholders in setup.html. */
function fill(text, placeholder, value) {
  const hits = text.split(placeholder).length - 1;
  if (hits !== 1) {
    console.error(`erae page: the placeholder "${placeholder.trim()}" matched ${hits} times in setup.html, expected once.`);
    process.exit(1);
  }
  return text.replace(placeholder, () => value);
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function edit(name, pattern, replacement) {
  const hits = typeof pattern === 'string' ? html.split(pattern).length - 1 : (html.match(new RegExp(pattern.source, 'g')) || []).length;
  if (hits !== 1) {
    console.error(`erae page: the anchor "${name}" matched ${hits} times in index.html, expected once.`);
    process.exit(1);
  }
  html = html.replace(pattern, typeof replacement === 'function' ? replacement : () => replacement);
}

// ------------------------------------------------------------------ head
edit('doctype', '<!doctype html>\n', '<!doctype html>\n<!-- Built by tools/erae-page/build.mjs from index.html. Edit those, then run npm run erae-page. -->\n');
edit('title', /<title>[^<]*<\/title>/, `<title>${TITLE}</title>`);
edit('description', /<meta name="description"\s+content="[^"]*" \/>/, `<meta name="description"\n    content="${DESCRIPTION}" />`);
edit('canonical', '<link rel="canonical" href="https://eigendrum.com/" />', `<link rel="canonical" href="${URL_}" />`);
edit('og:url', '<meta property="og:url" content="https://eigendrum.com/" />', `<meta property="og:url" content="${URL_}" />`);
edit('og:title', /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${SHORT_TITLE}" />`);
edit('og:description', /<meta property="og:description"\s+content="[^"]*" \/>/, `<meta property="og:description"\n    content="${DESCRIPTION}" />`);
edit('twitter:title', /<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${SHORT_TITLE}" />`);
edit('twitter:description', /<meta name="twitter:description"\s+content="[^"]*" \/>/, `<meta name="twitter:description"\n    content="${DESCRIPTION}" />`);
// The structured data answers questions about the home page, so it stays there.
edit('json-ld', /\n *<!-- Machine-readable summary[\s\S]*?<script type="application\/ld\+json">[\s\S]*?<\/script>\n/, '\n');
edit('stylesheet', /<link rel="stylesheet" href="styles\/app\.css[^"]*" \/>\n/, (m) => m + '  <link rel="stylesheet" href="styles/erae.css" />\n');
// The video on this page, in its own block: the home page has no video.
edit('video json-ld', '</head>\n', videoJsonLd() + '</head>\n');

// ------------------------------------------------------------------ body
edit('body', '<body>\n', '<body data-page="erae">\n');
edit('masthead end', '</header>\n', '</header>\n' + read(at('console.html')));
let setup = read(at('setup.html'));
setup = fill(setup, '<!-- surface -->\n', surface());
setup = fill(setup, '<!-- video -->\n', video());
edit('press band', / *<!-- -+ press band[\s\S]*?<section class="press"[\s\S]*?<\/section>\n/, setup);
edit('footer link', '<a href="/erae">Play it on an Erae 2</a>', '<a href="/">Eigendrum without an Erae</a>');

/**
 * The video below the setup section: a link to the watch page with a poster from
 * this site, so nothing is fetched from YouTube until src/app/erae/video.js turns a
 * click into the player. The accessible name starts with the visible "play video".
 */
function video() {
  const v = VIDEO;
  const who = `${v.title}, played by ${v.performer}`;
  return [
    '  <section class="erae-video" id="erae-video" aria-labelledby="erae-video-h">',
    '    <h2 id="erae-video-h">played on an erae 2</h2>',
    '    <figure>',
    `      <a class="erae-video-facade" href="${esc(v.watchUrl)}" data-video-id="${esc(v.id)}"`,
    `         data-video-title="${esc(who)}"`,
    `         aria-label="${esc(`play video: ${who}, ${v.durationText}. Loads YouTube.`)}">`,
    `        <img src="${esc(v.poster)}" width="1280" height="720" alt="" loading="lazy" decoding="async" />`,
    '        <span class="erae-video-play" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>',
    '        <span class="erae-video-label" aria-hidden="true">play video <small>loads YouTube</small></span>',
    '      </a>',
    '      <figcaption>',
    `        ${esc(v.performer)} plays Eigendrum on his Erae 2, ${esc(v.durationText)}. Video by ${esc(v.performer)}`,
    `        on YouTube. There is also <a href="${esc(v.second.url)}">${esc(v.second.title)}</a>.`,
    '      </figcaption>',
    '    </figure>',
    '  </section>',
    '',
  ].join('\n');
}

/** VideoObject structured data for the same video, from the same constant. */
function videoJsonLd() {
  const v = VIDEO;
  const person = { '@type': 'Person', name: v.performer };
  const data = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: v.title,
    description: v.description,
    thumbnailUrl: [v.thumbnailUrl, v.posterAbsolute],
    uploadDate: v.uploadDate,
    duration: v.duration,
    embedUrl: v.embedUrl,
    url: v.watchUrl,
    inLanguage: 'en',
    author: person,
    actor: person,
    about: {
      '@type': 'SoftwareApplication',
      name: 'Eigendrum',
      url: URL_,
      applicationCategory: 'MultimediaApplication',
    },
  };
  // Escaped so no value can close the script element.
  const json = JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
  const body = json.split('\n').map((line) => `  ${line}`).join('\n');
  return `  <script type="application/ld+json">\n${body}\n  </script>\n`;
}

/**
 * The 42 x 24 surface as an SVG, lit by the same layout and paint code as the
 * device: a circle at the default sliders, ringing in its (1, 1) mode, which is
 * the Bessel function J1 times cos(theta). LEDs are emissive and dim on screen,
 * so lit values are lifted with a gamma before they are drawn on the dark ground.
 */
function surface() {
  const W = 42;
  const H = 24;
  const ui = layout(W, H, PRESETS.length + EXTRA_SHAPES.length);
  const rgb = new Uint8Array(W * H * 3);
  const d = ui.drum;
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  const R = Math.min(d.w, d.h) / 2 - 0.5;
  const j11 = besselJZero(1, 1);
  // J1 peaks near 0.5819 at x = 1.8412; dividing by it puts the antinodes at full colour.
  const peak = besselJ1(1.8412);
  const inside = (i, j) => Math.hypot(i + 0.5 - cx, j + 0.5 - cy) <= R;
  for (let j = 0; j < H; j++) {
    for (let i = d.x; i < d.x + d.w; i++) {
      if (!inside(i, j)) continue;
      const x = i + 0.5 - cx;
      const y = j + 0.5 - cy;
      const r = Math.hypot(x, y) / R;
      const v = (besselJ1(j11 * r) / peak) * (r > 0 ? x / Math.hypot(x, y) : 0);
      let c = colour(v);
      const edge = !inside(i - 1, j) || !inside(i + 1, j) || !inside(i, j - 1) || !inside(i, j + 1);
      if (edge && Math.abs(v) < EDGES[1]) c = RIM;
      rgb.set(c, (j * W + i) * 3);
    }
  }
  const fraction = (v, lo, hi) => (v - lo) / (hi - lo);
  const note = freqToNote(130);
  paintControls(rgb, W, ui, {
    faders: { pitch: fraction(130, 60, 330), bright: 0.5, mallet: fraction(9, 2, 30) },
    note: note.name + note.octave,
    selected: 0,
    tension: -1,
    custom: new Set(),
    // The empty pad shows as it does on a fresh device.
    empty: new Set(EXTRA_SHAPES.flatMap((s, k) => (s.source ? [] : [PRESETS.length + k]))),
    holding: null,
  });
  // One path per colour keeps the page small: about 550 lit LEDs, a few dozen colours.
  const lift = (v) => Math.round(255 * (v / 255) ** 0.6);
  const paths = new Map();
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const o = (j * W + i) * 3;
      if (!rgb[o] && !rgb[o + 1] && !rgb[o + 2]) continue;
      const fill = '#' + [rgb[o], rgb[o + 1], rgb[o + 2]].map((v) => lift(v).toString(16).padStart(2, '0')).join('');
      // Row 0 is the bottom on the Erae and the top in SVG.
      const step = `M${i + 0.6} ${H - j - 0.4}h.8v.8h-.8z`;
      paths.set(fill, (paths.get(fill) || '') + step);
    }
  }
  const lit = [...paths].sort(([a], [b]) => (a < b ? -1 : 1)).map(([fill, dd]) => `        <path fill="${fill}" d="${dd}" />`).join('\n');
  const label =
    `The Erae 2 surface, 42 by 24 LEDs. On the left the note name, ${note.name}${note.octave}, over three faders ` +
    'for pitch, ring-out and mallet. In the middle the drum, a circle ringing with one nodal line down its centre. ' +
    'On the right two columns of shape pads, the pen pad below them, and the bend strip along the edge.';
  return [
    `      <svg class="erae-surface-map" viewBox="0 0 ${W + 1} ${H + 1}" role="img" aria-label="${label}">`,
    '        <defs>',
    '          <pattern id="erae-led" width="1" height="1" patternUnits="userSpaceOnUse" x="0.5" y="0.5">',
    '            <rect x="0.1" y="0.1" width="0.8" height="0.8" fill="#2a2620" />',
    '          </pattern>',
    '        </defs>',
    `        <rect width="${W + 1}" height="${H + 1}" fill="#14120f" />`,
    `        <rect x="0.5" y="0.5" width="${W}" height="${H}" fill="url(#erae-led)" />`,
    lit,
    '      </svg>',
    '',
  ].join('\n');
}

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = read(OUT);
  } catch {}
  if (current !== html) {
    console.error('erae.html is out of date with index.html or tools/erae-page/. Run npm run erae-page and commit the result.');
    process.exit(1);
  }
  console.log('erae.html matches index.html and tools/erae-page/.');
} else {
  writeFileSync(OUT, html);
  console.log(`Wrote erae.html (${html.length} bytes).`);
}
