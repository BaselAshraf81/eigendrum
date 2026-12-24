/**
 * Browser smoke test. Dev-only - puppeteer is a devDependency and the shipped
 * app still has zero runtime dependencies.
 *
 * Loads the real page against the real dev server and exercises the paths that
 * unit tests cannot reach: the worker handshake, canvas rendering, the audio
 * graph, drawing input, and preset switching. Any console error or unhandled
 * rejection fails the run.
 *
 * Usage: node tools/serve.mjs &  then  node tools/smoke.mjs
 */

import puppeteer from 'puppeteer';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { sep } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:8080';
const OUT = new URL('../.smoke/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const problems = [];
const warnings = [];
let step = 0;

async function shot(page, name) {
  step += 1;
  const path = `${OUT}${String(step).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path });
  return path;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  mkdirSync(OUT, { recursive: true });

  const browser = await puppeteer.launch({
    headless: true,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--no-sandbox',
      '--use-gl=swiftshader',
    ],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950, deviceScaleFactor: 1 });

  page.on('console', (m) => {
    // Resource load failures are classified by URL below, not by console text.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      problems.push(`console.error: ${m.text()}`);
    }
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const ownOrigin = new URL(BASE).origin;
  const requestProblem = (url, what) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch {}
    if (origin === ownOrigin) problems.push(`${what}: ${url}`);
    else warnings.push(`third-party ${what}: ${url}`);
  };
  page.on('requestfailed', (r) => requestProblem(r.url(), `requestfailed (${r.failure()?.errorText})`));
  page.on('response', (r) => {
    if (r.status() >= 400) requestProblem(r.url(), `HTTP ${r.status()}`);
  });

  console.log(`Loading ${BASE} …`);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });

  // The worker must deliver a solution and the facts table must fill in.
  await page.waitForFunction(() => document.querySelector('#facts')?.children.length > 0, {
    timeout: 30000,
  });
  await sleep(400);

  // Erae support lives on /erae. The home page must not fetch any of it.
  const eraeLoads = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\/src\/app\/erae\/|\/tools\/erae-sim\/|\/styles\/erae\.css|\/src\/app\/modeexport\.js|\/assets\/video\/|youtube|ytimg|googlevideo/.test(u)),
  );
  if (eraeLoads.length) problems.push(`home page loaded Erae or video files: ${eraeLoads.join(', ')}`);
  console.log('home page Erae, export or YouTube fetches:', eraeLoads.length);

  const first = await page.evaluate(() => ({
    readout: document.querySelector('#readout').textContent.trim(),
    modeRows: document.querySelectorAll('#spectrum .mode-row').length,
    facts: [...document.querySelectorAll('#facts dt')].map((dt, i) => [
      dt.textContent,
      document.querySelectorAll('#facts dd')[i].textContent,
    ]),
    busyHidden: document.querySelector('#solving').hidden,
  }));
  console.log('\n-- initial load (circle) --');
  console.log('readout :', first.readout);
  console.log('modes   :', first.modeRows);
  console.log('busy hidden:', first.busyHidden);
  for (const [k, v] of first.facts) console.log(`  ${k}: ${v}`);
  await shot(page, 'circle');

  if (first.modeRows === 0) problems.push('no modes were listed after solving');
  if (!/Lowest mode/.test(first.readout)) problems.push('readout did not describe the drum');

  // The masthead links. Both were plain underlined text and did not look pressable,
  // so they are chips now. Hit-tested rather than counted: a link that exists in the
  // DOM but has something painted over it is not a link anybody can use.
  const links = await page.evaluate(() => {
    const probe = (id) => {
      const a = document.getElementById(id);
      if (!a) return { present: false };
      const r = a.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        present: true,
        href: a.getAttribute('href'),
        rel: a.getAttribute('rel'),
        label: a.textContent.replace(/\s+/g, ' ').trim(),
        keyline: getComputedStyle(a).borderTopWidth,
        reachable: !!hit && (hit === a || a.contains(hit)),
        width: Math.round(r.width),
      };
    };
    return { source: probe('link-source'), support: probe('link-support') };
  });
  console.log('source  :', links.source.label, `-> ${links.source.href}`);
  console.log('support :', links.support.label, `-> ${links.support.href}`);

  for (const [name, a, href] of [
    ['source', links.source, 'https://github.com/BaselAshraf81/eigendrum'],
    ['support', links.support, 'https://ko-fi.com/baselashraf'],
  ]) {
    if (!a.present) problems.push(`the ${name} link is missing from the masthead`);
    else {
      if (a.href !== href) problems.push(`the ${name} link points at ${a.href}`);
      if (!/noopener/.test(a.rel || '')) problems.push(`the ${name} link has no rel=noopener`);
      if (!a.reachable) problems.push(`the ${name} link is not clickable where it is drawn`);
      // A chip's keyline is what makes it read as pressable rather than as prose.
      if (a.keyline === '0px') problems.push(`the ${name} link has no keyline, so it reads as text`);
      if (a.width < 40) problems.push(`the ${name} link is too small to hit (${a.width}px)`);
    }
  }

  // Every listed mode has to be pressable, because pressing one plays it. The
  // ledger used to be sticky over the foot of this column, which left the last five
  // rows painted over: elementFromPoint on mode 16 returned a ledger term, so the
  // app offered sixteen modes and let you reach eleven. Counting rows in the DOM
  // does not catch that; hit-testing does.
  const reach = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#spectrum .mode-row')];
    const led = document.querySelector('.ledger').getBoundingClientRect();
    const unclickable = [];
    rows.forEach((row, i) => {
      row.scrollIntoView({ block: 'nearest' });
      const b = row.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + 8, b.top + b.height / 2);
      if (!hit || hit.closest('.mode-row') !== row) unclickable.push(i + 1);
    });
    return {
      unclickable,
      ledgerVisible: led.top >= 0 && led.bottom <= window.innerHeight + 0.5,
    };
  });
  console.log('unreachable mode rows:', reach.unclickable.length ? reach.unclickable : 'none');
  if (reach.unclickable.length) {
    problems.push(`mode rows not pressable: ${reach.unclickable.join(', ')}`);
  }
  if (!reach.ledgerVisible) problems.push('the measurements panel is off screen');

  // Check the canvas actually has ink on it, not just an empty element.
  const painted = await page.evaluate(() => {
    const c = document.querySelector('#board');
    const ctx = c.getContext('2d');
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    let lit = 0;
    for (let i = 3; i < data.length; i += 4 * 97) if (data[i] > 8) lit++;
    return { lit, total: Math.ceil(data.length / (4 * 97)), w: c.width, h: c.height };
  });
  console.log('painted pixels sampled:', painted);
  if (painted.lit < painted.total * 0.1) problems.push('canvas looks blank after solving');

  // Clicking a control can scroll the page, which moves the canvas out from under
  // any coordinates captured earlier. Always re-derive the box with the drum
  // scrolled into view before aiming at it.
  const boardBox = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(60);
    return page.$eval('#board', (c) => {
      const r = c.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
  };

  // At rest the drum must be completely still. Nothing is vibrating, so nothing
  // may move or change colour until it is struck. (Earlier the idle view
  // oscillated the selected mode, which flipped the whole shape between blue and
  // amber forever and displaced the mesh with no hit behind it.)
  const restSample = () =>
    page.evaluate(() => {
      const c = document.querySelector('#board');
      const s = 160;
      return c
        .getContext('2d')
        .getImageData((c.width - s) / 2, (c.height - s) / 2, s, s)
        .data.join();
    });
  const rest1 = await restSample();
  await sleep(400);
  const rest2 = await restSample();
  console.log('\n-- at rest --');
  console.log('canvas identical across 400ms:', rest1 === rest2);
  if (rest1 !== rest2) {
    problems.push('the drum animates at rest, with nothing struck');
  }

  // Strike it.
  let box = await boardBox();
  await page.mouse.click(box.x + box.w * 0.42, box.y + box.h * 0.45);
  await sleep(700);
  const struck = await page.evaluate(() => ({
    hintHidden: document.querySelector('#prompt').hidden,
  }));
  console.log('\n-- after strike --');
  console.log('hint hidden (means struck):', struck.hintHidden);
  if (!struck.hintHidden) problems.push('striking the drum had no visible effect');

  // A strike has to show its mixture. This is the one thing that connects the mode
  // list to the drum - a strike is not one row, it is all of them at once in these
  // proportions - so if every rule came out the same length the interface would
  // have stopped explaining the physics.
  const mix = await page.evaluate(() => ({
    drives: [...document.querySelectorAll('#spectrum .mode-drive')].map((b) => b.style.transform),
    mutes: document.querySelectorAll('#spectrum .mode-row.is-mute').length,
    readout: document.querySelector('#readout').textContent.trim(),
  }));
  const distinct = new Set(mix.drives).size;
  console.log(`excitation: ${distinct} distinct of ${mix.drives.length}, silent modes: ${mix.mutes}`);
  console.log('readout:', mix.readout);
  if (distinct < 4) problems.push('a strike did not show a per-mode mixture');
  if (mix.drives.some((t) => !/^scaleX\(/.test(t))) {
    problems.push('an excitation rule was not scaled');
  }
  // The words and the marks must agree: the longest rule has to be the mode the
  // readout calls loudest, or one of the two is lying about the same strike.
  const scaleOf = (t) => {
    const m = /scaleX\(([-\d.eE+]+)\)/.exec(t);
    return m ? parseFloat(m[1]) : NaN;
  };
  const mixScales = mix.drives.map(scaleOf);
  let argmax = 0;
  for (let i = 1; i < mixScales.length; i++) if (mixScales[i] > mixScales[argmax]) argmax = i;
  const named = Number(/Loudest:\s*mode\s*(\d+)/i.exec(mix.readout)?.[1] || 0);
  console.log(`loudest: readout says mode ${named}, longest rule is mode ${argmax + 1}`);
  if (named !== argmax + 1) {
    problems.push(`readout names mode ${named} loudest but the longest rule is mode ${argmax + 1}`);
  }
  if (!/Loudest:\s*mode\s*\d+/i.test(mix.readout)) {
    problems.push('the strike readout did not name the loudest mode');
  }
  await shot(page, 'struck');

  // Selecting a higher mode should redraw and update the readout.
  await page.evaluate(() => document.querySelectorAll('#spectrum .mode-row')[4].click());
  await sleep(500);
  const modeText = await page.$eval('#readout', (n) => n.textContent.trim());
  console.log('\n-- mode 5 selected --\nreadout:', modeText);
  if (!/Mode\s*5/.test(modeText)) problems.push('selecting a mode did not update the readout');

  // Picking a mode sounds that mode alone - something no mallet can do, and the
  // only way to hear what one eigenvalue is. Exactly one rule at full length, the
  // rest at the zero stub.
  const alone = await page.evaluate(() => ({
    drives: [...document.querySelectorAll('#spectrum .mode-drive')].map((b) => b.style.transform),
    mutes: document.querySelectorAll('#spectrum .mode-row.is-mute').length,
    readout: document.querySelector('#readout').textContent,
  }));
  // Read the scale numerically: the CSSOM serialises scaleX(1.0000) back as scaleX(1).
  const scales = alone.drives.map((t) => {
    const m = /scaleX\(([-\d.eE+]+)\)/.exec(t);
    return m ? parseFloat(m[1]) : NaN;
  });
  const full = scales.filter((s) => s > 0.999).length;
  console.log(`mode alone -> ${full} full rule(s), ${alone.mutes} silent of ${scales.length}`);
  if (full !== 1) problems.push('selecting a mode did not sound it on its own');
  if (alone.mutes !== scales.length - 1) problems.push('a lone mode did not silence the others');
  if (!/by itself/.test(alone.readout)) {
    problems.push('the readout did not say that one mode alone is not something a strike can do');
  }
  await shot(page, 'mode5');

  // The isospectral pair: switch to Kac drum I, record its spectrum, switch to
  // II, and compare in the browser.
  await page.evaluate(() => {
    [...document.querySelectorAll('#presets .form-chip')].find((c) => c.dataset.id === 'gww-a').click();
  });
  // The partner drum is solved in the background, so wait for the measured match
  // line rather than for the main solve alone.
  await page.waitForFunction(
    () =>
      document.querySelector('#solving').hidden &&
      !document.querySelector('#kac').hidden &&
      document.querySelector('#kac .kac-match'),
    { timeout: 40000 },
  );
  await sleep(300);
  const specA = await page.$$eval('#spectrum .mode-hz', (n) => n.map((x) => x.textContent));

  const kacProof = await page.evaluate(() => ({
    match: document.querySelector('#kac .kac-match')?.textContent || '',
    ownTicks: document.querySelectorAll('#comb-axis .comb-tick:not(.is-partner)').length,
    partnerTicks: document.querySelectorAll('#comb-axis .comb-tick.is-partner').length,
    caption: document.querySelector('#comb-caption').textContent,
  }));
  console.log('\n-- isospectral proof shown in the UI --');
  console.log('match line   :', kacProof.match);
  console.log('comb ticks   :', kacProof.ownTicks, 'own +', kacProof.partnerTicks, 'partner');
  if (!/agree/.test(kacProof.match)) {
    problems.push('the Kac callout did not state a measured agreement');
  }
  if (kacProof.partnerTicks !== kacProof.ownTicks) {
    problems.push(
      `comb should overlay the partner spectrum: ${kacProof.ownTicks} own vs ${kacProof.partnerTicks} partner`,
    );
  }
  await shot(page, 'kac-a');

  await page.click('#btn-kac-swap');
  await page.waitForFunction(() => document.querySelector('#solving').hidden, { timeout: 30000 });
  await sleep(500);
  const specB = await page.$$eval('#spectrum .mode-hz', (n) => n.map((x) => x.textContent));
  await shot(page, 'kac-b');

  console.log('\n-- isospectral pair, as displayed in the browser --');
  console.log('drum I :', specA.slice(0, 6).join('  '));
  console.log('drum II:', specB.slice(0, 6).join('  '));
  if (specA.join('|') !== specB.join('|')) {
    problems.push('the two Kac drums displayed different spectra in the UI');
  }

  // Draw a custom shape: enable drawing and drag a rough three-lobed outline.
  await page.click('#btn-draw');
  box = await boardBox();
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const r = Math.min(box.w, box.h) * 0.3;
  // Use the same radius formula for the initial press as for every move -
  // otherwise the synthetic stroke really does contain a spike at its start, and
  // the app is right to reproduce it.
  const lobe = (a) => r * (1 + 0.16 * Math.cos(3 * a));
  await page.mouse.move(cx + lobe(0), cy);
  await page.mouse.down();
  for (let i = 1; i <= 72; i++) {
    const a = (2 * Math.PI * i) / 72;
    await page.mouse.move(cx + lobe(a) * Math.cos(a), cy + lobe(a) * Math.sin(a));
  }
  await page.mouse.up();
  await page.waitForFunction(
    () => document.querySelector('#facts')?.children.length > 0 && document.querySelector('#solving').hidden,
    { timeout: 30000 },
  );
  await sleep(500);
  const custom = await page.evaluate(() => ({
    readout: document.querySelector('#readout').textContent.trim(),
    hash: location.hash.slice(0, 40),
    facts: [...document.querySelectorAll('#facts dt')].map((dt, i) => [
      dt.textContent,
      document.querySelectorAll('#facts dd')[i].textContent,
    ]),
  }));
  console.log('\n-- custom drawn shape --');
  console.log('readout:', custom.readout);
  console.log('url    :', custom.hash + '…');
  for (const [k, v] of custom.facts) console.log(`  ${k}: ${v}`);
  await shot(page, 'custom');

  if (!/Lowest mode/.test(custom.readout)) problems.push('drawn shape did not solve');
  if (!custom.hash.startsWith('#s=')) problems.push('drawn shape was not encoded into the URL');

  // ------------------------------------------------------------- from an equation

  await page.click('#btn-formula');
  await page.waitForFunction(() => !document.querySelector('#formula').hidden, { timeout: 5000 });

  // Opening the equation panel must close drawing. They are alternatives, and if
  // both were live the plate would be waiting for a stroke that can never be
  // meaningful while the panel waits for text.
  const exclusive = await page.evaluate(
    () => document.querySelector('#btn-draw').getAttribute('aria-pressed') === 'false',
  );
  if (!exclusive) problems.push('opening the equation panel left drawing mode on');

  const typeAndSolve = async (selector, source) => {
    await page.click(selector, { count: 3 });
    await page.type(selector, source);
    await page.click('#btn-solve-formula');
  };

  // A shape only an equation can reach: eleven lobes is not something a hand traces.
  await typeAndSolve('#in-r', '1 + 0.22cos(11t)');
  await page.waitForFunction(
    () =>
      document.querySelector('#solving').hidden &&
      location.hash.startsWith('#f=') &&
      document.querySelector('#facts')?.children.length > 0,
    { timeout: 30000 },
  );
  await sleep(400);
  const formula = await page.evaluate(() => ({
    readout: document.querySelector('#readout').textContent.trim(),
    hash: decodeURIComponent(location.hash),
    tex: document.querySelector('#readout .tex')?.textContent || '',
    hz: [...document.querySelectorAll('.mode-hz')].slice(0, 4).map((n) => n.textContent.trim()),
  }));
  console.log('\n-- from an equation --');
  console.log('readout:', formula.readout);
  console.log('url    :', formula.hash);
  console.log('lowest :', formula.hz.join('  '));
  await shot(page, 'formula');

  if (!/Lowest mode/.test(formula.readout)) problems.push('the equation did not solve');
  // The share link must carry the recipe as readable text, not a sampled polygon.
  // That is the whole reason a formula is stored as a formula.
  if (formula.hash !== '#f=p:1 + 0.22cos(11t)') {
    problems.push(`the equation was not in the URL as text (got ${formula.hash})`);
  }
  if (!formula.tex.includes('0.22cos(11t)')) {
    problems.push('the readout did not name the equation it solved');
  }

  // A bad equation must fail into an explanation and leave the drum it had. The
  // notice is the ink field, which is the right voice for a failure.
  const priorReadout = await page.evaluate(() =>
    document.querySelector('#readout').textContent.trim(),
  );
  await typeAndSolve('#in-r', 'cos(2t)'); // goes negative, so it would overlap itself
  await sleep(300);
  const rejected = await page.evaluate(() => ({
    notice: document.querySelector('#notice').textContent.trim(),
    noticeShown: !document.querySelector('#notice').hidden,
    readout: document.querySelector('#readout').textContent.trim(),
    solving: !document.querySelector('#solving').hidden,
  }));
  console.log('refused:', rejected.notice);
  if (!rejected.noticeShown || !/negative/.test(rejected.notice)) {
    problems.push('a negative radius was not refused with a reason');
  }
  if (rejected.readout !== priorReadout) {
    problems.push('a refused equation disturbed the current drum');
  }
  if (rejected.solving) problems.push('a refused equation left the solving overlay up');

  // An expression is untrusted input arriving from somebody else's link. It must
  // never be executed, and the page must still come up with a drum on it.
  await page.evaluate(() => {
    window.__pwned = false;
  });
  await page.goto(
    `${BASE}#f=p:${encodeURIComponent('globalThis.__pwned=true')}`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForFunction(
    () => document.querySelector('#solving').hidden && document.querySelector('#facts')?.children.length > 0,
    { timeout: 30000 },
  );
  const hostile = await page.evaluate(() => ({
    pwned: window.__pwned === true,
    notice: document.querySelector('#notice').textContent.trim(),
    noticeShown: !document.querySelector('#notice').hidden,
    readout: document.querySelector('#readout').textContent.trim(),
  }));
  console.log('hostile link refused:', hostile.notice || '(nothing)');
  if (hostile.pwned) problems.push('an expression from a URL was executed');
  if (!hostile.noticeShown) problems.push('a hostile link failed silently');
  if (!/Lowest mode/.test(hostile.readout)) {
    problems.push('a hostile link left the page without a drum');
  }

  // A good link must arrive already loaded into the box, so it is editable rather
  // than an outline of unexplained origin.
  await page.goto(`${BASE}#f=q:${encodeURIComponent('cos(t)~sin(t)(1 + 0.35cos(t))')}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(
    () => document.querySelector('#solving').hidden && document.querySelector('#facts')?.children.length > 0,
    { timeout: 30000 },
  );
  const shared = await page.evaluate(() => ({
    open: !document.querySelector('#formula').hidden,
    kind: document.querySelector('#btn-param').getAttribute('aria-pressed'),
    x: document.querySelector('#in-x').value,
    y: document.querySelector('#in-y').value,
    readout: document.querySelector('#readout').textContent.trim(),
  }));
  console.log('shared link:', `x = ${shared.x}, y = ${shared.y}`);
  if (!shared.open) problems.push('a shared equation did not open the panel');
  if (shared.kind !== 'true') problems.push('a shared parametric link did not select parametric');
  if (shared.x !== 'cos(t)' || shared.y !== 'sin(t)(1 + 0.35cos(t))') {
    problems.push('a shared equation was not loaded into the inputs');
  }
  if (!/Lowest mode/.test(shared.readout)) problems.push('a shared equation did not solve');
  await shot(page, 'formula-shared');

  // Back to a preset, so the stress test below runs against the same drum it always
  // did rather than against whatever the last link happened to contain.
  await page.click('.form-chip[data-id="circle"]');
  await page.waitForFunction(
    () => document.querySelector('#solving').hidden && document.querySelector('#facts')?.children.length > 0,
    { timeout: 30000 },
  );
  await sleep(300);

  // Rapid strikes must not stall the animation. This is a regression test: the
  // synthesiser used to render each strike with per-sample Math.sin/Math.exp on
  // the main thread, so a fast series of hits blocked requestAnimationFrame and
  // the drum froze while the already-buffered audio kept playing.
  await page.evaluate(() => {
    window.__frames = 0;
    const tick = () => {
      window.__frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // Sample a patch at the centre of the canvas: the corners are empty background
  // in every frame, so comparing those would prove nothing.
  const samplePatch = () =>
    page.evaluate(() => {
      const c = document.querySelector('#board');
      const s = 140;
      return c
        .getContext('2d')
        .getImageData((c.width - s) / 2, (c.height - s) / 2, s, s)
        .data.join();
    });

  const before = await samplePatch();

  box = await boardBox();
  const t0 = Date.now();
  for (let i = 0; i < 14; i++) {
    const a = (2 * Math.PI * i) / 14;
    await page.mouse.click(
      box.x + box.w / 2 + Math.cos(a) * box.w * 0.12,
      box.y + box.h / 2 + Math.sin(a) * box.h * 0.12,
    );
  }
  const clickMs = Date.now() - t0;
  await sleep(1000);

  const frames = await page.evaluate(() => window.__frames);
  const after = await samplePatch();
  console.log(`\n-- rapid strike stress (14 hits in ${clickMs} ms) --`);
  console.log('frames rendered in the following second:', frames);
  if (frames < 30) {
    problems.push(`animation stalled under rapid strikes: only ${frames} frames in 1s`);
  }
  if (after === before) problems.push('canvas stopped changing under rapid strikes');

  // And the drum must still be moving frame to frame, not stuck on one image.
  const a = await samplePatch();
  await sleep(120);
  const b = await samplePatch();
  if (a === b) problems.push('the drum is not animating between frames');
  await shot(page, 'stress');

  // The finite element mesh overlay must ride the displacement field rather than
  // sit at rest positions, so it visibly flexes while the drum rings.
  await page.evaluate(() => document.querySelector('#ctl-mesh').click());
  box = await boardBox();
  await page.mouse.click(box.x + box.w * 0.38, box.y + box.h * 0.4);
  await sleep(90);
  const mesh1 = await samplePatch();
  await sleep(130);
  const mesh2 = await samplePatch();
  if (mesh1 === mesh2) problems.push('the mesh overlay is static while the drum rings');
  await shot(page, 'mesh-flexing');
  console.log('\n-- mesh overlay --');
  console.log('mesh moves between frames:', mesh1 !== mesh2);

  // Keyboard path.
  await page.focus('#board');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await sleep(400);
  await shot(page, 'keyboard-strike');

  await eraeVideoAndSave(browser);

  await browser.close();

  console.log('\n----------------------------------------');
  for (const w of warnings) console.log('warning: ' + w);
  if (problems.length) {
    console.log(`FAILED with ${problems.length} problem(s):`);
    for (const p of problems) console.log('  - ' + p);
    process.exitCode = 1;
  } else {
    console.log('All browser checks passed.');
    console.log(`Screenshots in ${OUT}`);
  }
}

/**
 * /erae: the video facade must ask YouTube for nothing until it is pressed, a
 * modified click must leave it in place, a plain click must embed the no-cookie
 * player and focus it, and the save modes buttons must save real files. YouTube
 * hosts are aborted, so the run sends Google nothing and is the same offline.
 */
async function eraeVideoAndSave(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950, deviceScaleFactor: 1 });
  const ownOrigin = new URL(BASE).origin;
  const fromOwnOrigin = (m) => {
    try {
      return new URL(m.location()?.url || '').origin === ownOrigin;
    } catch {
      return true;
    }
  };
  page.on('console', (m) => {
    if (m.type() !== 'error' || m.text().startsWith('Failed to load resource')) return;
    // The player frame, or its aborted load, is YouTube's business.
    if (fromOwnOrigin(m)) problems.push(`/erae console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`/erae pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(ownOrigin)) problems.push(`/erae HTTP ${r.status()}: ${r.url()}`);
  });
  // Watched from the start, but only intercepted just before play: interception
  // from page load stalls the solver worker's module imports on a cold cache.
  const youtube = [];
  const blocked = /youtube|ytimg|googlevideo|doubleclick/;
  page.on('request', (r) => {
    if (blocked.test(r.url())) youtube.push(r.url());
  });
  const downloads = `${OUT}downloads`;
  rmSync(downloads, { recursive: true, force: true });
  mkdirSync(downloads, { recursive: true });
  try {
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads.replace(/\//g, sep) });
  } catch (err) {
    warnings.push(`could not route downloads: ${err.message}`);
  }

  console.log(`\n-- /erae video and save modes --`);
  await page.goto(`${BASE}/erae`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#facts')?.children.length > 0, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#solving')?.hidden, { timeout: 30000 });
  // The Erae module (which mounts the facade and the buttons) loads after the page.
  await page.waitForFunction(() => window.performance.getEntriesByType('resource').some((e) => e.name.includes('/src/app/erae/video.js')), { timeout: 15000 });
  await sleep(300);
  await page.evaluate(() => document.querySelector('.erae-video').scrollIntoView());
  await sleep(500);
  if (youtube.length) problems.push(`/erae asked YouTube for something before play: ${youtube.join(', ')}`);
  console.log('YouTube requests before play:', youtube.length);
  await shot(page, 'erae-video-facade');

  // A ctrl click is the browser's (new tab), not ours: no player, and the facade stays.
  const ctrl = await page.evaluate(() => {
    const a = document.querySelector('.erae-video-facade');
    // Stand in for the new tab without opening one. Added after video.js's listener.
    const stop = (e) => e.preventDefault();
    a.addEventListener('click', stop);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
    a.removeEventListener('click', stop);
    return { iframes: document.querySelectorAll('iframe').length, facade: !!document.querySelector('.erae-video-facade') };
  });
  if (ctrl.iframes !== 0 || !ctrl.facade) problems.push(`a ctrl click changed the facade: ${JSON.stringify(ctrl)}`);

  if (youtube.length) problems.push(`a ctrl click asked YouTube for something: ${youtube.join(', ')}`);

  // From here on YouTube hosts are aborted, so the player frame sends Google nothing.
  await page.setRequestInterception(true);
  page.on('request', (r) => (blocked.test(r.url()) ? r.abort() : r.continue()));
  await page.focus('.erae-video-facade');
  await page.keyboard.press('Enter');
  await sleep(300);
  const played = await page.evaluate(() => {
    const frames = [...document.querySelectorAll('iframe.erae-video-player')];
    return {
      count: frames.length,
      src: frames[0]?.src || '',
      focused: document.activeElement === frames[0],
      title: frames[0]?.title || '',
    };
  });
  console.log('player after Enter:', played.count, played.src, 'focused:', played.focused);
  if (played.count !== 1 || !played.src.startsWith('https://www.youtube-nocookie.com/embed/ZA51mWLG8yg')) {
    problems.push(`Enter on the facade did not embed the no-cookie player: ${JSON.stringify(played)}`);
  }
  if (!played.focused) problems.push('the video player did not take focus after play');
  await shot(page, 'erae-video-player');

  // Save modes: json needs a strike first; .scl does not.
  const status = () => page.$eval('#erae-save-status', (e) => e.textContent.trim());
  await page.click('#erae-save-json');
  const before = await status();
  if (before !== 'strike the drum first, then save its modes') problems.push(`json before a strike said "${before}"`);
  await page.click('#erae-save-scl');
  const scl = await status();
  await page.evaluate(() => document.querySelector('#board').scrollIntoView());
  const box = await page.$eval('#board', (c) => {
    const r = c.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5);
  await sleep(300);
  await page.click('#erae-save-json');
  const json = await status();
  console.log('save status:', [before, scl, json].join(' | '));
  if (scl !== 'saved eigendrum-circle.scl') problems.push(`.scl save said "${scl}"`);
  if (json !== 'saved eigendrum-circle-modes.json') problems.push(`json save said "${json}"`);
  await page.evaluate(() => document.querySelector('.console').scrollIntoView());
  await shot(page, 'erae-save-modes');

  // The saved files themselves. Downloads in headless Chrome can lag, so wait a little.
  let files = [];
  for (let i = 0; i < 20 && files.length < 2; i++) {
    await sleep(200);
    files = readdirSync(downloads).filter((f) => !f.endsWith('.crdownload'));
  }
  const jsonFile = files.find((f) => f.endsWith('-modes.json'));
  const sclFile = files.find((f) => f.endsWith('.scl'));
  if (!jsonFile || !sclFile) {
    warnings.push(`/erae downloads not seen (${files.join(', ') || 'none'}); the status text was checked instead`);
  } else {
    const data = JSON.parse(readFileSync(`${downloads}/${jsonFile}`, 'utf8'));
    const text = readFileSync(`${downloads}/${sclFile}`, 'utf8');
    const body = text.split('\n').filter((l) => l && !l.startsWith('!'));
    console.log(`saved: ${jsonFile} (${data.modes.length} modes, format ${data.format} v${data.version}), ${sclFile} (${body.length - 2} pitches)`);
    if (data.format !== 'eigendrum-modes' || data.modes.length !== 16) problems.push('saved json is not a 16-mode eigendrum-modes file');
    if (Number(body[1]) !== 15 || body.length !== 17) problems.push('saved .scl does not list 15 pitches');
  }
  await page.close();
}

main().catch((err) => {
  console.error('smoke test crashed:', err);
  process.exitCode = 1;
});
