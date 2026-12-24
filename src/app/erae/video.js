/**
 * The /erae video starts as a plain link with a poster served from this site, so
 * nothing is requested from YouTube until the visitor asks. A plain click (or
 * Enter) swaps it for a youtube-nocookie iframe. A modified click is left to the
 * browser, so ctrl or middle click still opens the watch page in a new tab, and
 * the next plain click still embeds.
 */
const ID = /^[A-Za-z0-9_-]{11}$/;

export function mountVideo(root = document) {
  // From file:// there is no referrer, and YouTube refuses to play an embed
  // without one, so the facade stays a link to the watch page.
  if (location.protocol === 'file:') return;
  const facade = root.querySelector('.erae-video-facade[data-video-id]');
  if (!facade) return;
  const id = facade.dataset.videoId;
  if (!ID.test(id)) return;
  facade.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
    frame.title = `${facade.dataset.videoTitle || 'Video'} (YouTube video)`;
    frame.width = '1280';
    frame.height = '720';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.className = 'erae-video-player';
    // The facade and its listener go together, so a second click cannot add a second player.
    facade.replaceWith(frame);
    frame.focus();
  });
}
