/**
 * The /erae video: one VideoObject that matches the facade, no YouTube request
 * built into the page, and nothing of it on the home page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { VIDEO } from '../tools/erae-page/video.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const erae = read('../erae.html');
const home = read('../index.html');

function jsonLd(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return blocks.map((m) => JSON.parse(m[1]));
}

const section = () => {
  const m = erae.match(/<section class="erae-video"[\s\S]*?<\/section>/);
  assert.ok(m, 'video section');
  return m[0];
};

test('/erae has exactly one VideoObject and it matches the video', () => {
  const videos = jsonLd(erae).filter((o) => o['@type'] === 'VideoObject');
  assert.equal(videos.length, 1);
  const [v] = videos;
  assert.equal(v.name, VIDEO.title);
  assert.equal(v.uploadDate, VIDEO.uploadDate);
  assert.equal(v.duration, VIDEO.duration);
  assert.equal(v.embedUrl, VIDEO.embedUrl);
  assert.deepEqual(v.thumbnailUrl, [VIDEO.thumbnailUrl, VIDEO.posterAbsolute]);
  assert.equal(v.actor.name, 'Henry Lowengard');
  assert.equal(v.author.name, 'Henry Lowengard');
  // Our own sentence, not the YouTube description.
  assert.doesNotMatch(v.description, /extend|Claude/);
});

test('the facade asks YouTube for nothing until it is pressed', () => {
  const s = section();
  assert.ok(!/<iframe/i.test(erae), 'no iframe in the page');
  assert.ok(!/ytimg|youtube-nocookie|googlevideo/.test(s), 'no YouTube media URL in the markup');
  assert.match(s, new RegExp(`<img src="${VIDEO.poster}"`));
  assert.match(s, new RegExp(`href="${VIDEO.watchUrl.replace(/[?.]/g, '\\$&')}"`));
  assert.match(s, /aria-label="play video: [^"]*Loads YouTube\."/);
  assert.match(s, /Henry Lowengard plays Eigendrum/);
});

test('the video section carries no contact details and no long dashes', () => {
  const s = section();
  assert.ok(!s.includes('@'), 'no @ in the video section');
  assert.ok(!/mailto:/i.test(s), 'no mailto: in the video section');
  // The page's only mail link is the masthead contact, which is not Henry's.
  assert.ok(!/lowengard[^"\s]*@|mailto:[^"]*lowengard/i.test(erae + home), 'no address of Henry anywhere');
  assert.doesNotMatch(s, /[\u2013\u2014]/);
  const ld = erae.match(/<script type="application\/ld\+json">[\s\S]*?VideoObject[\s\S]*?<\/script>/)[0];
  assert.doesNotMatch(ld, /[\u2013\u2014]/);
  assert.doesNotMatch(ld, /mailto:|"email"/i);
});

test('the home page has no video, no poster and no VideoObject', () => {
  for (const s of ['youtube-nocookie', 'ytimg', 'erae-video', 'assets/video', 'VideoObject']) {
    assert.ok(!home.includes(s), `index.html contains ${s}`);
  }
});
