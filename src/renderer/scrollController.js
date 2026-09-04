// Auto-follow-with-manual-override for the lyrics pane.
//
// The gotcha: container.scrollTo()/scrollIntoView() fire the same 'scroll'
// event a user's wheel/trackpad input does, so a naive scroll listener
// can't tell "I did that" from "the user did that" and will immediately
// (and wrongly) cancel auto-follow the instant we programmatically scroll
// to the current line.
//
// Fix: set a flag before any programmatic scroll, and only clear it once
// the browser tells us the scroll animation actually finished ('scrollend'
// — natively supported in the Chromium Electron ships), with a short
// timeout fallback in case scrollend doesn't fire (e.g. a zero-distance
// scroll never starts, so it never ends either).
function createScrollController(container) {
  let autoFollow = true;
  let isProgrammaticScroll = false;
  let programmaticScrollFallback = null;
  const autoFollowListeners = [];

  function setAutoFollow(value) {
    if (autoFollow === value) return;
    autoFollow = value;
    for (const cb of autoFollowListeners) cb(autoFollow);
  }

  function clearProgrammaticFlag() {
    isProgrammaticScroll = false;
    if (programmaticScrollFallback) {
      clearTimeout(programmaticScrollFallback);
      programmaticScrollFallback = null;
    }
  }

  container.addEventListener('scrollend', clearProgrammaticFlag);

  container.addEventListener('scroll', () => {
    if (isProgrammaticScroll) return; // this was us, not the user
    setAutoFollow(false);
  });

  function scrollToTarget(targetEl) {
    if (!targetEl) return;
    isProgrammaticScroll = true;
    if (programmaticScrollFallback) clearTimeout(programmaticScrollFallback);
    programmaticScrollFallback = setTimeout(clearProgrammaticFlag, 600);
    targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // Called on every current-line change. No-ops while the user has broken
  // auto-follow by scrolling manually.
  function followLine(targetEl) {
    if (!autoFollow) return;
    scrollToTarget(targetEl);
  }

  // Called by the "jump to live" control.
  function jumpToLive(targetEl) {
    setAutoFollow(true);
    scrollToTarget(targetEl);
  }

  // Called on track change / nothing-playing — a fresh song should always
  // start in auto-follow, without treating the reset itself as a scroll.
  function reset() {
    clearProgrammaticFlag();
    setAutoFollow(true);
  }

  function isFollowing() {
    return autoFollow;
  }

  function onAutoFollowChange(cb) {
    autoFollowListeners.push(cb);
  }

  return { followLine, jumpToLive, reset, isFollowing, onAutoFollowChange };
}

window.createScrollController = createScrollController;
