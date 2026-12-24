/**
 * Narrow-viewport check. Dev-only.
 *
 * Confirms the layout stacks, nothing overflows horizontally, the canvas stays
 * usable, and a strike still works with touch-sized targets.
 */

import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';

const OUT = new URL('../.smoke/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const BASE = process.env.BASE || 'http://localhost:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT, { recursive: true });

const problems = [];
const warnings = [];
const browser = await puppeteer.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox'],
});

for (const [name, width, height] of [
  ['phone', 390, 844],
  ['tablet', 820, 1180],
]) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => problems.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => {
    // Resource load failures are classified by URL below, not by console text.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      problems.push(`${name} console.error: ${m.text()}`);
    }
  });
  const ownOrigin = new URL(BASE).origin;
  const requestProblem = (url, what) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch {}
    if (origin === ownOrigin) problems.push(`${name} ${what}: ${url}`);
    else warnings.push(`${name} third-party ${what}: ${url}`);
  };
  page.on('requestfailed', (r) => requestProblem(r.url(), `requestfailed (${r.failure()?.errorText})`));
  page.on('response', (r) => {
    if (r.status() >= 400) requestProblem(r.url(), `HTTP ${r.status()}`);
  });

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#facts')?.children.length > 0, {
    timeout: 30000,
  });
  await sleep(500);

  const metrics = await page.evaluate(() => {
    const board = document.querySelector('#board');
    const r = board.getBoundingClientRect();
    return {
      docWidth: document.documentElement.scrollWidth,
      viewWidth: window.innerWidth,
      boardWidth: r.width,
      boardHeight: r.height,
      panelStacked:
        getComputedStyle(document.querySelector('main')).gridTemplateColumns.split(' ').length === 1,
    };
  });
  console.log(`\n${name} (${width}x${height}):`, metrics);

  if (metrics.docWidth > metrics.viewWidth + 1) {
    problems.push(`${name}: horizontal overflow (${metrics.docWidth} > ${metrics.viewWidth})`);
  }
  if (metrics.boardWidth < 200) problems.push(`${name}: canvas too small (${metrics.boardWidth})`);

  // The support link must survive every width. Four chips do not fit beside the
  // wordmark on a phone, so the source chip is dropped there - it is still in the
  // explainer's colophon - but the support link is not reachable any other way, so it
  // has to stay, and it has to stay big enough to hit with a thumb.
  // On a phone the secondary chips sit behind the "more" button, so open it first,
  // as a visitor would.
  await page.evaluate(() => {
    const more = document.getElementById('btn-nav-more');
    if (more && more.offsetParent !== null && more.getAttribute('aria-expanded') !== 'true') {
      more.click();
    }
  });
  const support = await page.evaluate(() => {
    const a = document.getElementById('link-support');
    if (!a) return null;
    const r = a.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return {
      w: Math.round(r.width),
      h: Math.round(r.height),
      inView: r.x >= 0 && r.right <= window.innerWidth + 1,
      reachable: !!hit && (hit === a || a.contains(hit)),
    };
  });
  if (!support) problems.push(`${name}: the support link is gone`);
  else {
    if (!support.inView) problems.push(`${name}: the support link is off screen`);
    if (!support.reachable) problems.push(`${name}: the support link is not tappable`);
    // 24px is the WCAG 2.2 target-size minimum for a pointer target.
    if (support.h < 24 || support.w < 24) {
      problems.push(`${name}: the support link is ${support.w}x${support.h}, under 24px`);
    }
  }

  // Strike via touch.
  const box = await page.$eval('#board', (c) => {
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await page.mouse.click(box.x + box.w / 2, box.y + box.h / 2);
  await sleep(600);
  const struck = await page.$eval('#prompt', (n) => n.hidden);
  if (!struck) problems.push(`${name}: tapping the drum did nothing`);

  await page.screenshot({ path: `${OUT}mobile-${name}.png`, fullPage: false });
  await page.close();
}

// /erae at 360 px: the video facade fits, nothing overflows, and the save modes
// buttons are on screen when scrolled to. Nothing is clicked, so any YouTube
// request is a failure.
{
  const page = await browser.newPage();
  await page.setViewport({ width: 360, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => problems.push(`erae 360 pageerror: ${e.message}`));
  page.on('request', (r) => {
    if (/youtube|ytimg|googlevideo|doubleclick/.test(r.url())) problems.push(`erae 360 asked YouTube for ${r.url()} without a click`);
  });
  await page.goto(`${BASE}/erae`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#facts')?.children.length > 0, { timeout: 30000 });
  await sleep(800);
  const visible = (sel) =>
    page.evaluate((s) => {
      const e = document.querySelector(s);
      if (!e) return null;
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        x: Math.round(r.x),
        right: Math.round(r.right),
        w: Math.round(r.width),
        h: Math.round(r.height),
        inView: r.x >= 0 && r.right <= window.innerWidth + 1 && r.width > 0 && r.height > 0,
        reachable: !!hit && (hit === e || e.contains(hit)),
      };
    }, sel);
  const json = await visible('#erae-save-json');
  const scl = await visible('#erae-save-scl');
  await page.screenshot({ path: `${OUT}mobile-erae-save.png`, fullPage: false });
  const facade = await visible('.erae-video-facade');
  await page.screenshot({ path: `${OUT}mobile-erae-video.png`, fullPage: false });
  const widths = await page.evaluate(() => ({ docWidth: document.documentElement.scrollWidth, viewWidth: window.innerWidth }));
  console.log('\nerae (360x800):', { ...widths, facade, json, scl });
  if (widths.docWidth > widths.viewWidth + 1) {
    problems.push(`erae 360: horizontal overflow (${widths.docWidth} > ${widths.viewWidth})`);
  }
  if (!facade?.inView) problems.push(`erae 360: the video facade does not fit (${JSON.stringify(facade)})`);
  for (const [n, b] of [['json', json], ['scl', scl]]) {
    if (!b?.inView || !b.reachable) problems.push(`erae 360: the save ${n} button is not visible (${JSON.stringify(b)})`);
  }
  await page.close();
}

await browser.close();

for (const w of warnings) console.log('warning: ' + w);
if (problems.length) {
  console.log('\nFAILED:');
  for (const p of problems) console.log('  - ' + p);
  process.exitCode = 1;
} else {
  console.log('\nNarrow-viewport checks passed.');
}
