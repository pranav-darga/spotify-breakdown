/* This file is a verbatim copy of src/renderer/renderer.js, the desktop
 * app's actual renderer. It is copied rather than referenced by relative
 * path so the site keeps working when deployed on its own, and copied
 * rather than reimplemented so the "Demo" tab is provably the same code
 * as the app — not a second implementation that can quietly drift from
 * it the way site/js/lyric-engine.js (the previous demo) eventually did.
 * app-demo.js supplies a scripted window.lyricsApi in place of preload's
 * real one, so every line below runs completely unmodified.
 *
 * Keep this in sync by re-copying src/renderer/renderer.js verbatim
 * whenever that file changes.
 */

/* Renderer for the desktop popup.
 *
 * Mirrors the interaction model built on the site (site/js/lyric-engine.js)
 * against real IPC data instead of a fixture: notes parked at the vertical
 * midpoint of the passage they cover, one open at a time, related tracks
 * filling the column when no note is showing, and auto-scroll that the
 * reader can take over.
 */

const state = {
  trackId: null,
  lines: null,
  hasLyrics: false,
  // Genius fallback lyrics have no timings. Everything that follows
  // playback — the highlight, auto-scroll, the note that opens itself —
  // is switched off when this is false, rather than guessing a position.
  synced: true,
  currentLineIndex: -1,
  snippets: [],
  activeNoteIndex: -1,
  pinnedNoteIndex: null,
  frozenNoteIndex: -1,
  autoFollow: true,
  summaryOpen: false,
  summaryWasAuto: false,
  summaryStatus: 'idle',
  playing: true,
};

const els = {
  trackName: document.getElementById('track-name'),
  trackArtist: document.getElementById('track-artist'),
  statusMessage: document.getElementById('status-message'),
  albumArt: document.getElementById('album-art'),
  stage: document.getElementById('stage'),
  linesEl: document.getElementById('lyrics-lines'),
  relatedPanel: document.getElementById('related-panel'),
  relatedList: document.getElementById('related-list'),
  summary: document.getElementById('summary'),
  summaryToggle: document.getElementById('summary-toggle'),
  summaryName: document.getElementById('summary-name'),
  summaryBy: document.getElementById('summary-by'),
  summaryBody: document.getElementById('summary-body'),
  resumeBtn: document.getElementById('resume-btn'),
  resumePollingBtn: document.getElementById('resume-polling-btn'),
  unsyncedNote: document.getElementById('unsynced-note'),
  analysing: document.getElementById('analysing'),
  progressFill: document.getElementById('progress-fill'),
  progressTime: document.getElementById('progress-time'),
  syncOffset: document.getElementById('sync-offset'),
  connectionBanner: document.getElementById('connection-banner'),
  authOverlay: document.getElementById('auth-overlay'),
  authUrlInput: document.getElementById('auth-url-input'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  authError: document.getElementById('auth-error'),
  pinBtn: document.getElementById('pin-btn'),
  minimizeBtn: document.getElementById('minimize-btn'),
  closeBtn: document.getElementById('close-btn'),
};

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let rowEls = [];
let noteEls = [];
let spacers = { top: null, bottom: null };

// ── Playback clock ──────────────────────────────────────────────────────
// Spotify is polled once a second, which is far too coarse to drive a
// lyric highlight: on a fast track a whole line can pass between polls.
// Each poll anchors this clock and the position is extrapolated from it
// every frame, so the sync error drops from up to a second to the time
// between frames.
const clock = { progressMs: 0, durationMs: 0, at: 0, playing: false };

// Positive values move the lyrics earlier. lrclib timings are
// community-contributed and vary in accuracy from track to track, so
// this is adjustable at runtime rather than a fixed constant.
let syncOffsetMs = 0;
const SYNC_STEP_MS = 50;

function estimatedProgressMs() {
  if (!clock.at) return 0;
  const sincePoll = clock.playing ? performance.now() - clock.at : 0;
  const estimate = clock.progressMs + sincePoll + syncOffsetMs;
  return Math.max(0, Math.min(estimate, clock.durationMs || estimate));
}

function lineIndexAt(ms) {
  const lines = state.lines;
  if (!lines || !lines.length) return -1;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].ms <= ms) idx = i;
    else break;
  }
  return idx;
}

// Artwork is painted over the placeholder gradient rather than
// replacing it, so a track without art still shows something.
function setArtwork(el, url) {
  if (url) {
    el.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`;
    el.classList.add('has-art');
  } else {
    el.style.backgroundImage = '';
    el.classList.remove('has-art');
  }
}

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ── Window controls ─────────────────────────────────────────────────────

function paintPinState(pinned) {
  els.pinBtn.classList.toggle('active', pinned);
  els.pinBtn.setAttribute('aria-pressed', String(pinned));
  els.pinBtn.title = pinned ? 'Unpin from top' : 'Keep on top';
}

els.pinBtn.addEventListener('click', async () => {
  const { pinned } = await window.lyricsApi.toggleAlwaysOnTop();
  paintPinState(pinned);
});

// The window opens pinned by default (see window.js). The markup already
// reflects that starting state, but asking main for the real value rather
// than trusting a second hardcoded guess means the button can never drift
// out of sync with the window it controls.
window.lyricsApi.getAlwaysOnTop().then(({ pinned }) => paintPinState(pinned));
els.minimizeBtn.addEventListener('click', () => window.lyricsApi.minimizeWindow());
els.closeBtn.addEventListener('click', () => window.lyricsApi.closeWindow());

// ── Auto-scroll with manual override ────────────────────────────────────
// Detection listens for real input rather than 'scroll' events: a smooth
// programmatic scroll keeps emitting those for hundreds of milliseconds
// and would otherwise be read as the reader taking over.

let pendingScrollTop = null;
let pendingScrollTimer = null;

function clearPendingScroll() {
  pendingScrollTop = null;
  if (pendingScrollTimer) {
    clearTimeout(pendingScrollTimer);
    pendingScrollTimer = null;
  }
}

// Deliberately not early-returning when the value is unchanged: that let
// state and DOM drift apart once, and the control then stayed on screen
// with nothing able to put it away again.
function setAutoFollow(next) {
  state.autoFollow = next;
  // Nothing auto-scrolls without timings, so there is nothing to resume.
  els.resumeBtn.hidden = next || !state.hasLyrics || !state.synced;
}

function scrollToRow(row) {
  if (!row) return;
  // Clamped at zero, which is what makes a song open at the top: for the
  // first lines the centring target is negative, so nothing scrolls and
  // the highlight simply walks down to the middle. Only once the target
  // goes positive does the pane start moving.
  const target = Math.max(
    0,
    row.offsetTop - els.linesEl.clientHeight / 2 + row.offsetHeight / 2
  );
  pendingScrollTop = target;
  if (pendingScrollTimer) clearTimeout(pendingScrollTimer);
  pendingScrollTimer = setTimeout(clearPendingScroll, 700);
  els.linesEl.scrollTo({ top: target, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
}

els.linesEl.addEventListener('scrollend', clearPendingScroll);

const breakFollow = () => {
  // With no lyrics the pane is an empty box covering most of the window;
  // a stray press there must not arm a control that has nothing to do.
  // Unsynced lyrics never auto-scroll in the first place, so scrolling
  // them is just reading, not taking over.
  if (!state.hasLyrics || !state.synced) return;
  if (!state.autoFollow) return;
  clearPendingScroll();
  // Hold whatever was on screen at the moment they took over.
  state.frozenNoteIndex = state.activeNoteIndex;
  setAutoFollow(false);
  applyNoteState();
};
els.linesEl.addEventListener('wheel', breakFollow, { passive: true });
els.linesEl.addEventListener('touchmove', breakFollow, { passive: true });
els.linesEl.addEventListener('pointerdown', breakFollow);
els.linesEl.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) breakFollow();
});

els.resumeBtn.addEventListener('click', () => {
  state.pinnedNoteIndex = null;
  state.frozenNoteIndex = -1;
  setAutoFollow(true);
  applyNoteState();
  scrollToRow(rowEls[state.currentLineIndex]);
});

// ── Polling halt after a long pause ─────────────────────────────────────
// Distinct from the lyric-scroll "Resume auto-scroll" above: this is
// about the network loop itself. After MAX_PAUSED_MS of Spotify reporting
// the same paused track, pollingService stops polling entirely rather
// than checking in on a song that isn't moving — nothing else brings it
// back, by design, so the button hides itself immediately on click rather
// than waiting on a round trip that won't happen until this fires again.
els.resumePollingBtn.addEventListener('click', () => {
  els.resumePollingBtn.hidden = true;
  window.lyricsApi.resumePolling();
});

window.lyricsApi.onPollingHalted(() => {
  els.resumePollingBtn.hidden = false;
});

// ── Rendering ───────────────────────────────────────────────────────────

function snippetIndexForLine(i) {
  return state.snippets.findIndex(s => i >= s.startLine && i <= s.endLine);
}

function rowsInSnippet(snippetIndex) {
  const s = state.snippets[snippetIndex];
  if (!s) return [];
  return rowEls.slice(s.startLine, s.endLine + 1);
}

function makeSpacer() {
  const s = document.createElement('div');
  s.className = 'lp__spacer';
  s.setAttribute('aria-hidden', 'true');
  return s;
}

function renderLines() {
  els.linesEl.innerHTML = '';
  rowEls = [];
  noteEls = [];
  spacers = { top: null, bottom: null };
  if (!state.lines) return;

  spacers.top = makeSpacer();
  els.linesEl.appendChild(spacers.top);

  for (const line of state.lines) {
    const row = document.createElement('div');
    row.className = 'lp__row';
    row.dataset.i = String(line.index);

    const p = document.createElement('p');
    p.className = 'lp__line';
    p.textContent = line.text || '♪';
    row.appendChild(p);

    els.linesEl.appendChild(row);
    rowEls.push(row);
  }

  spacers.bottom = makeSpacer();
  els.linesEl.appendChild(spacers.bottom);

  sizePaneSpacing();
  els.linesEl.scrollTop = 0; // a new song opens at its first line
  renderNotes();
  applyLineStyles();
}

function renderNotes() {
  noteEls.forEach(n => n.remove());
  noteEls = [];

  state.snippets.forEach((snippet, i) => {
    const note = document.createElement('aside');
    note.className = 'lp__note';
    note.tabIndex = 0;
    note.setAttribute('role', 'button');
    note.setAttribute('aria-label', 'Context note. Select to hold the lyrics here while you read.');

    const label = document.createElement('span');
    label.className = 'lp__note-label';
    label.textContent = 'Context';

    const body = document.createElement('p');
    body.className = 'lp__note-body';
    body.textContent = snippet.note;

    note.append(label, body);
    note.addEventListener('click', () => selectNote(i));
    note.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectNote(i);
      }
    });

    // Wide layout parks the note beside its passage; narrow layout leaves
    // it in flow directly beneath the line it belongs to.
    if (window.matchMedia('(min-width: 720px)').matches) {
      els.linesEl.appendChild(note);
    } else {
      rowEls[snippet.startLine]?.appendChild(note);
    }
    noteEls.push(note);
  });

  // Annotated lines become selectable, and light their whole passage.
  rowEls.forEach((row, i) => {
    const si = snippetIndexForLine(i);
    row.classList.toggle('is-annotated', si !== -1);
    if (si === -1) return;
    const lineEl = row.querySelector('.lp__line');
    lineEl.tabIndex = 0;
    lineEl.setAttribute('role', 'button');
    lineEl.addEventListener('click', () => selectNote(si));
    const markGroup = on => rowsInSnippet(si).forEach(r => r.classList.toggle('is-group-hover', on));
    lineEl.addEventListener('mouseenter', () => markGroup(true));
    lineEl.addEventListener('mouseleave', () => markGroup(false));
  });

  placeNotes();
}

// Trailing space equal to half the pane, so the closing line can still
// reach the middle. Sized from the pane's measured height because
// percentage padding would resolve against its width.
// Head and tail room, as real elements rather than padding on the pane.
// Padding was the obvious approach and did not survive contact: the
// inline values were set correctly and simply never reached layout, with
// no stylesheet rule claiming the property. Spacers behave predictably.
//
// The top spacer clears the pane's 6% mask fade, so the opening line
// arrives fully lit; the bottom one lets the closing line still reach the
// middle.
function sizePaneSpacing() {
  const height = els.linesEl.clientHeight;
  if (height <= 0 || !spacers.top) return;
  spacers.top.style.height = `${Math.round(height * 0.06) + 8}px`;
  spacers.bottom.style.height = `${Math.round(height / 2)}px`;
}

// Each note sits at the exact vertical midpoint of the range it covers.
// Only one is ever open and the rest are inert, so they cannot collide.
function placeNotes() {
  if (!window.matchMedia('(min-width: 720px)').matches) return;
  state.snippets.forEach((s, i) => {
    const first = rowEls[s.startLine];
    const last = rowEls[s.endLine];
    if (!first || !last || !noteEls[i]) return;
    noteEls[i].style.top = `${(first.offsetTop + last.offsetTop + last.offsetHeight) / 2}px`;
  });
}

if ('ResizeObserver' in window) {
  new ResizeObserver(() => {
    sizePaneSpacing();
    placeNotes();
  }).observe(els.linesEl);
}

function applyLineStyles() {
  rowEls.forEach((row, i) => {
    // Without timings there is no current line, so the distance ramp
    // would be dimming lines by nothing more than their position in the
    // file. A flat sheet at full strength is the honest reading of it.
    if (!state.synced) {
      row.classList.remove('is-current');
      row.querySelector('.lp__line').style.setProperty('--lp-dim', '1');
      return;
    }
    const dist = Math.abs(i - state.currentLineIndex);
    row.classList.toggle('is-current', i === state.currentLineIndex);
    // Only opacity signals position; the steep first step keeps a single
    // line reading as current instead of three or four at once.
    const dim = dist === 0 ? 1 : Math.max(0.4, 0.5 - (dist - 1) * 0.035);
    row.querySelector('.lp__line').style.setProperty('--lp-dim', String(dim));
  });
}

function noteInFrame(noteEl) {
  const height = noteEl.offsetHeight;
  if (!height) return false;
  const viewTop = pendingScrollTop !== null ? pendingScrollTop : els.linesEl.scrollTop;
  const top = noteEl.offsetTop - height / 2;
  return top + height > viewTop && top < viewTop + els.linesEl.clientHeight;
}

// Related tracks are an alternative to a note, never a companion.
function updateRelated() {
  const hasItems = els.relatedList.children.length > 0;
  const openNote = state.activeNoteIndex >= 0 ? noteEls[state.activeNoteIndex] : null;

  let show;
  if (!hasItems || !state.hasLyrics) show = false;
  else if (!openNote) show = true;
  else if (noteInFrame(openNote)) show = false; // never alongside a visible note
  // The note is open but off screen. While following playback that is a
  // brief gap between passages and the column stays empty; while the
  // reader is scrolling it means they have moved past the note, so the
  // column is genuinely free.
  else show = !state.autoFollow
    || state.activeNoteIndex === noteEls.length - 1
    || !state.playing;

  els.relatedPanel.classList.toggle('is-visible', show);
}

els.linesEl.addEventListener('scroll', updateRelated, { passive: true });

function resolveOpenNote() {
  // An explicit selection always wins, however the reader got there.
  if (state.pinnedNoteIndex !== null) return state.pinnedNoteIndex;

  // Once they scroll away they are reading the song, not following it.
  // Whatever note was showing stays showing and scrolls out of view with
  // its own lines; playback does not open new ones behind their back as
  // they pass other annotated passages.
  if (!state.autoFollow) return state.frozenNoteIndex;

  let found = -1;
  state.snippets.forEach((s, i) => {
    if (state.currentLineIndex >= s.startLine) found = i;
  });
  return found;
}

function applyNoteState() {
  state.activeNoteIndex = resolveOpenNote();
  noteEls.forEach((n, i) => n.classList.toggle('is-open', i === state.activeNoteIndex));
  rowEls.forEach(r => r.classList.remove('is-group-active', 'is-group-playing', 'is-group-selected'));
  rowsInSnippet(state.activeNoteIndex).forEach(r => r.classList.add('is-group-active'));

  // A passage the reader picked deliberately reads differently from one
  // playback happened to open: they chose it, so it stays unmistakable
  // for as long as they are reading its note.
  if (state.pinnedNoteIndex !== null) {
    rowsInSnippet(state.pinnedNoteIndex).forEach(r => r.classList.add('is-group-selected'));
  }

  // Distinct from the open note's passage: a note stays open after
  // playback has left the lines it covers, so marking only that would
  // keep underlining a passage you are no longer hearing. This marks the
  // passage the current line actually falls inside, so the underline
  // shows exactly what the note on screen is talking about.
  const playing = snippetIndexForLine(state.currentLineIndex);
  if (playing !== -1) {
    rowsInSnippet(playing).forEach(r => r.classList.add('is-group-playing'));
  }
  updateRelated();
}

// The summary opens itself once the song has cleared its last annotated
// passage: from that point there are no more notes to show, so the
// column is free and the summary is the useful thing to put there.
// Waiting for the final line meant it appeared only as the song ended.
function shouldAutoOpenSummary() {
  if (state.summaryStatus !== 'ready' || state.summaryOpen) return false;
  if (!state.autoFollow) return false;

  if (state.snippets.length) {
    const lastAnnotated = Math.max(...state.snippets.map(s => s.endLine));
    return state.currentLineIndex > lastAnnotated;
  }
  // Nothing annotated at all: fall back to the end of the song, rather
  // than opening on the first line because "past the last note" is
  // vacuously true.
  return state.currentLineIndex === rowEls.length - 1;
}

function selectNote(noteIndex) {
  // Unsynced lyrics have no playback to open notes on their own and no
  // "Resume auto-scroll" button to release a pinned one, so the passage
  // itself has to be the way back out: clicking the open one closes it.
  if (!state.synced && state.pinnedNoteIndex === noteIndex) {
    state.pinnedNoteIndex = null;
    applyNoteState();
    return;
  }
  state.pinnedNoteIndex = noteIndex;
  setAutoFollow(false);
  applyNoteState();
}

// ── Summary ─────────────────────────────────────────────────────────────

function setSummary(open, auto) {
  state.summaryOpen = open;
  state.summaryWasAuto = open ? Boolean(auto) : false;
  els.summary.classList.toggle('is-open', open);
  els.summaryToggle.setAttribute('aria-expanded', String(open));
}

els.summaryToggle.addEventListener('click', () => setSummary(!state.summaryOpen, false));

// ── IPC ─────────────────────────────────────────────────────────────────

window.lyricsApi.onTrackChanged(data => {
  state.trackId = data.trackId;
  state.lines = data.lines;
  state.hasLyrics = data.hasLyrics;
  // Absent on older payloads; treat that as synced so nothing regresses.
  state.synced = data.synced !== false;
  state.currentLineIndex = -1;
  state.snippets = [];
  state.pinnedNoteIndex = null;
  state.frozenNoteIndex = -1;
  state.activeNoteIndex = -1;
  setAutoFollow(true);
  setSummary(false, false);

  els.trackName.textContent = data.trackName;
  els.trackArtist.textContent = data.artist;
  setArtwork(els.albumArt, data.albumImage);
  els.summaryName.textContent = data.trackName;
  els.summaryBy.textContent = data.artist;
  els.summaryToggle.hidden = true;
  els.analysing.hidden = true;
  els.unsyncedNote.hidden = state.synced || !data.hasLyrics;

  if (data.hasLyrics) {
    els.statusMessage.classList.add('hidden');
    renderLines();
    applyNoteState();
  } else {
    els.linesEl.innerHTML = '';
    rowEls = [];
    noteEls = [];
    els.statusMessage.textContent = 'No synced lyrics found for this track.';
    els.statusMessage.classList.remove('hidden');
    els.relatedPanel.classList.remove('is-visible');
  }
});

window.lyricsApi.onProgressTick(data => {
  state.playing = data.isPlaying !== false;
  // Anchor the local clock. Between polls the position is extrapolated
  // from this, so the highlight tracks the song continuously instead of
  // stepping once a second.
  clock.progressMs = data.progressMs;
  clock.durationMs = data.durationMs;
  clock.at = performance.now();
  clock.playing = state.playing;
  updateRelated();
});

window.lyricsApi.onNothingPlaying(() => {
  state.trackId = null;
  state.lines = null;
  state.hasLyrics = false;
  state.currentLineIndex = -1;
  state.snippets = [];
  els.trackName.textContent = 'Nothing playing';
  els.trackArtist.textContent = '';
  setArtwork(els.albumArt, null);
  els.progressTime.textContent = '0:00';
  els.progressFill.style.transform = 'scaleX(0)';
  els.linesEl.innerHTML = '';
  rowEls = [];
  noteEls = [];
  els.relatedPanel.classList.remove('is-visible');
  els.summaryToggle.hidden = true;
  els.analysing.hidden = true;
  els.unsyncedNote.hidden = true;
  setSummary(false, false);
  els.statusMessage.textContent = 'Nothing is currently playing on Spotify. Start a song and this will update automatically.';
  els.statusMessage.classList.remove('hidden');
});

window.lyricsApi.onSummaryUpdate(data => {
  state.summaryStatus = data.status;
  // The indicator occupies the slot the summary button will take, so the
  // controls row never jumps as the analysis lands.
  els.analysing.hidden = data.status !== 'pending';

  if (data.status === 'ready' && data.text) {
    els.summaryBody.textContent = data.text;
    els.summaryToggle.hidden = false;
  } else {
    els.summaryToggle.hidden = true;
    setSummary(false, false);
  }
});

window.lyricsApi.onSnippetsUpdate(data => {
  state.snippets = data.status === 'ready' ? (data.ranges || []) : [];
  if (state.hasLyrics && rowEls.length) {
    renderNotes();
    applyNoteState();
  }
});

window.lyricsApi.onPaletteUpdate(data => {
  // The wash is typed via @property, so assigning these transitions
  // the window from one album's colours to the next.
  const root = document.documentElement;
  root.style.setProperty('--wash-1', data.palette.wash1);
  root.style.setProperty('--wash-2', data.palette.wash2);
  root.style.setProperty('--wash-3', data.palette.wash3);
  root.style.setProperty('--wash-base', data.palette.base);
});

window.lyricsApi.onRelatedUpdate(data => {
  els.relatedList.innerHTML = '';
  for (const item of data.related || []) {
    const li = document.createElement('li');
    li.className = 'lp__related-item';

    const art = document.createElement('span');
    art.className = 'lp__related-art';
    art.setAttribute('aria-hidden', 'true');
    setArtwork(art, item.image);

    const text = document.createElement('span');
    text.className = 'lp__related-text';

    const title = document.createElement('span');
    title.className = 'lp__related-title';
    title.textContent = item.title;

    const meta = document.createElement('span');
    meta.className = 'lp__related-meta';
    meta.textContent = item.meta;

    text.append(title, meta);
    li.append(art, text);
    els.relatedList.appendChild(li);
  }
  updateRelated();
});

// ── Frame loop ──────────────────────────────────────────────────────────
// Everything time-driven is updated here rather than on the poll, so the
// highlight, the progress bar and the clock all move continuously.

function tickFrame() {
  const ms = estimatedProgressMs();

  els.progressTime.textContent = `${fmtTime(ms)} / ${fmtTime(clock.durationMs)}`;
  const ratio = clock.durationMs ? Math.min(1, ms / clock.durationMs) : 0;
  els.progressFill.style.transform = `scaleX(${ratio})`;

  if (state.hasLyrics && state.synced) {
    const idx = lineIndexAt(ms);
    if (idx !== -1 && idx !== state.currentLineIndex) {
      state.currentLineIndex = idx;
      applyLineStyles();
      applyNoteState();
      if (state.autoFollow) scrollToRow(rowEls[idx]);
      if (shouldAutoOpenSummary()) setSummary(true, true);
    }
  }

  requestAnimationFrame(tickFrame);
}

requestAnimationFrame(tickFrame);

// ── Manual sync nudge ───────────────────────────────────────────────────
// [ and ] shift the lyrics earlier or later, \ resets. Needed because a
// track's LRC timings can be off by a fixed amount no amount of clock
// accuracy will fix.

function showOffset() {
  const sign = syncOffsetMs > 0 ? '+' : '';
  els.syncOffset.textContent = syncOffsetMs === 0
    ? 'Sync reset'
    : `Lyrics ${sign}${syncOffsetMs} ms`;
  els.syncOffset.hidden = false;
  clearTimeout(showOffset.timer);
  showOffset.timer = setTimeout(() => { els.syncOffset.hidden = true; }, 1400);
}

window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === '[') syncOffsetMs -= SYNC_STEP_MS;
  else if (e.key === ']') syncOffsetMs += SYNC_STEP_MS;
  else if (e.key === '\\') syncOffsetMs = 0;
  else return;
  e.preventDefault();
  showOffset();
});

// ── Auth + errors ───────────────────────────────────────────────────────

window.lyricsApi.onAuthPromptShow(() => {
  els.authError.classList.add('hidden');
  els.authOverlay.classList.remove('hidden');
});

window.lyricsApi.onAuthPromptHide(() => {
  els.authOverlay.classList.add('hidden');
  els.authUrlInput.value = '';
});

els.authSubmitBtn.addEventListener('click', async () => {
  const url = els.authUrlInput.value.trim();
  if (!url) return;
  const result = await window.lyricsApi.submitAuthRedirectUrl(url);
  if (!result.ok) {
    els.authError.textContent = 'No pending authentication request — try restarting the app.';
    els.authError.classList.remove('hidden');
  }
});

window.lyricsApi.onConnectionIssue(data => {
  els.connectionBanner.textContent = 'Connection issue: ' + data.message;
  els.connectionBanner.classList.remove('hidden');
});
