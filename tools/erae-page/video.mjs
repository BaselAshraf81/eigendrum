/**
 * The one video on /erae. build.mjs makes the facade markup and the VideoObject
 * JSON-LD from this, and tests/erae-page.test.mjs checks erae.html against it, so
 * the three cannot disagree.
 */
export const VIDEO = Object.freeze({
  id: 'ZA51mWLG8yg',
  title: 'Eigendrum and Erae 2',
  watchUrl: 'https://www.youtube.com/watch?v=ZA51mWLG8yg',
  // JSON-LD only: the form search engines match to their index. Never fetched.
  embedUrl: 'https://www.youtube.com/embed/ZA51mWLG8yg',
  // What the browser loads after a click (src/app/erae/video.js builds it from the id).
  playerUrl: 'https://www.youtube-nocookie.com/embed/ZA51mWLG8yg',
  thumbnailUrl: 'https://i.ytimg.com/vi/ZA51mWLG8yg/maxresdefault.jpg',
  // A copy of the thumbnail above, served from this site so the page asks YouTube
  // for nothing before play. Give it a new name if it ever changes.
  poster: 'assets/video/erae-henry-lowengard.jpg',
  posterAbsolute: 'https://eigendrum.com/assets/video/erae-henry-lowengard.jpg',
  uploadDate: '2026-11-29',
  duration: 'PT8M43S',
  durationSeconds: 523,
  durationText: '8 min 43 s',
  performer: 'Henry Lowengard',
  description:
    'Henry Lowengard plays Eigendrum on an Embodme Erae 2, with the solved drum and its nodal lines lit on the LEDs.',
  second: Object.freeze({ title: 'a second demo', url: 'https://www.youtube.com/watch?v=ofygQqW8y9c' }),
});
