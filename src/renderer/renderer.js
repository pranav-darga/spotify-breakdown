// Phase 1: plain lyrics rendering, feature-parity with the old terminal CLI.
// Phase 2: AI song summary, top + bottom.
// Phase 3: per-line context snippets — hover/click markers + popover (this file).
// Auto-scroll here is still a naive scrollIntoView — replaced by the full
// auto-follow/manual-override state machine in Phase 4 (scrollController.js).

const state = {
  lines: null,
  currentLineIndex: -1,
  hasLyrics: false,
  snippets: [], // [{ startLine, endLine, note }]
  pinnedLineIndex: null, // set by click; hover is ignored while a line is pinned
};

const els = {
  trackName: document.getElementById('track-name'),
  trackArtist: document.getElementById('track-artist'),
  progress: document.getElementById('progress'),
  lyricsContainer: document.getElementById('lyrics-container'),
  lyricsLines: document.getElementById('lyrics-lines'),
  snippetPopover: document.getElementById('snippet-popover'),
  jumpToLiveBtn: document.getElementById('jump-to-live-btn'),
  summaryTop: document.getElementById('summary-top'),
  summaryBottom: document.getElementById('summary-bottom'),
  statusMessage: document.getElementById('status-message'),
  connectionBanner: document.getElementById('connection-banner'),
  authOverlay: document.getElementById('auth-overlay'),
  authUrlInput: document.getElementById('auth-url-input'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  authError: document.getElementById('auth-error'),
  pinBtn: document.getElementById('pin-btn'),
  minimizeBtn: document.getElementById('minimize-btn'),
  closeBtn: document.getElementById('close-btn'),
};

els.pinBtn.addEventListener('click', async () => {
  const { pinned } = await window.lyricsApi.toggleAlwaysOnTop();
  els.pinBtn.classList.toggle('active', pinned);
  els.pinBtn.setAttribute('aria-pressed', String(pinned));
  els.pinBtn.title = pinned ? 'Unpin from top' : 'Keep on top';
});

els.minimizeBtn.addEventListener('click', () => {
  window.lyricsApi.minimizeWindow();
});

els.closeBtn.addEventListener('click', () => {
  window.lyricsApi.closeWindow();
});

const scrollController = window.createScrollController(els.lyricsContainer);
scrollController.onAutoFollowChange((following) => {
  els.jumpToLiveBtn.classList.toggle('hidden', following);
});
els.jumpToLiveBtn.addEventListener('click', () => {
  scrollController.jumpToLive(els.lyricsLines.children[state.currentLineIndex]);
});

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function showStatus(text) {
  els.statusMessage.textContent = text;
  els.statusMessage.classList.remove('hidden');
}

function hideStatus() {
  els.statusMessage.classList.add('hidden');
}

function renderLines() {
  els.lyricsLines.innerHTML = '';
  if (!state.lines) return;
  for (const line of state.lines) {
    const div = document.createElement('div');
    div.className = 'line';
    div.dataset.index = String(line.index);
    div.textContent = line.text || '♪';
    els.lyricsLines.appendChild(div);
  }
  applyCurrentLineStyles();
  applySnippetMarkers();
}

function applyCurrentLineStyles() {
  for (const el of els.lyricsLines.children) {
    const i = Number(el.dataset.index);
    const dist = Math.abs(i - state.currentLineIndex);
    el.classList.toggle('current', i === state.currentLineIndex);
    el.style.opacity = String(Math.max(0.25, 1 - dist * 0.12));
  }
  scrollController.followLine(els.lyricsLines.children[state.currentLineIndex]);
}

// ── Context snippets (hover/click markers + popover) ──────────────────────

function findSnippetForLine(index) {
  return state.snippets.find(s => index >= s.startLine && index <= s.endLine) || null;
}

function applySnippetMarkers() {
  for (const el of els.lyricsLines.children) {
    const i = Number(el.dataset.index);
    el.classList.toggle('has-snippet', !!findSnippetForLine(i));
  }
}

function hidePopover() {
  els.snippetPopover.classList.add('hidden');
}

function positionPopover(lineEl) {
  const containerRect = els.lyricsContainer.getBoundingClientRect();
  const lineRect = lineEl.getBoundingClientRect();
  const popoverHeight = els.snippetPopover.offsetHeight;
  const spaceBelow = containerRect.bottom - lineRect.bottom;

  let top;
  if (spaceBelow < popoverHeight + 16) {
    // Not enough room below the line inside the visible viewport — flip above it.
    top = lineRect.top - containerRect.top + els.lyricsContainer.scrollTop - popoverHeight - 8;
  } else {
    top = lineRect.bottom - containerRect.top + els.lyricsContainer.scrollTop + 8;
  }
  els.snippetPopover.style.top = Math.max(4, top) + 'px';
}

function showPopoverForLine(lineEl) {
  const snippet = findSnippetForLine(Number(lineEl.dataset.index));
  if (!snippet) return;
  els.snippetPopover.textContent = snippet.note;
  els.snippetPopover.classList.remove('hidden');
  positionPopover(lineEl);
}

function pinLine(lineEl) {
  state.pinnedLineIndex = Number(lineEl.dataset.index);
  for (const el of els.lyricsLines.children) {
    el.classList.toggle('pinned', Number(el.dataset.index) === state.pinnedLineIndex);
  }
  showPopoverForLine(lineEl);
}

function unpin() {
  state.pinnedLineIndex = null;
  for (const el of els.lyricsLines.children) el.classList.remove('pinned');
  hidePopover();
}

els.lyricsLines.addEventListener('mouseover', (e) => {
  if (state.pinnedLineIndex !== null) return;
  const lineEl = e.target.closest('.line.has-snippet');
  if (lineEl) showPopoverForLine(lineEl);
});

els.lyricsLines.addEventListener('mouseout', (e) => {
  if (state.pinnedLineIndex !== null) return;
  const lineEl = e.target.closest('.line.has-snippet');
  if (lineEl) hidePopover();
});

els.lyricsLines.addEventListener('click', (e) => {
  const lineEl = e.target.closest('.line.has-snippet');
  if (!lineEl) return;
  if (state.pinnedLineIndex === Number(lineEl.dataset.index)) unpin();
  else pinLine(lineEl);
});

// Clicking anywhere outside a marked line dismisses a pinned popover.
document.addEventListener('click', (e) => {
  if (state.pinnedLineIndex === null) return;
  if (e.target.closest('.line.has-snippet')) return;
  unpin();
});

// ── Track / playback events ────────────────────────────────────────────────

window.lyricsApi.onTrackChanged((data) => {
  state.lines = data.lines;
  state.hasLyrics = data.hasLyrics;
  state.currentLineIndex = -1;
  state.snippets = [];
  unpin();
  scrollController.reset();

  els.trackName.textContent = data.trackName;
  els.trackArtist.textContent = data.artist;
  els.summaryTop.classList.add('hidden');
  els.summaryBottom.classList.add('hidden');

  if (data.hasLyrics) {
    hideStatus();
    renderLines();
  } else {
    els.lyricsLines.innerHTML = '';
    showStatus('No synced lyrics found for this track.');
  }
});

window.lyricsApi.onProgressTick((data) => {
  els.progress.textContent = `${fmtTime(data.progressMs)} / ${fmtTime(data.durationMs)}`;
  if (state.hasLyrics && data.currentLineIndex !== state.currentLineIndex) {
    state.currentLineIndex = data.currentLineIndex;
    applyCurrentLineStyles();
  }
});

window.lyricsApi.onNothingPlaying(() => {
  state.lines = null;
  state.hasLyrics = false;
  state.currentLineIndex = -1;
  state.snippets = [];
  unpin();
  scrollController.reset();

  els.trackName.textContent = 'Nothing playing';
  els.trackArtist.textContent = '';
  els.progress.textContent = '';
  els.lyricsLines.innerHTML = '';
  els.summaryTop.classList.add('hidden');
  els.summaryBottom.classList.add('hidden');
  showStatus('Nothing is currently playing on Spotify. Start a song and this will update automatically.');
});

// ── AI summary + snippets ──────────────────────────────────────────────────

function renderSummary(el, data) {
  if (data.status === 'pending') {
    el.textContent = 'Generating summary…';
    el.classList.remove('hidden');
  } else if (data.status === 'ready') {
    el.textContent = data.text;
    el.classList.remove('hidden');
  } else {
    // 'idle' (no lyrics), 'unavailable' (no API key), 'error' — none of
    // these are worth cluttering the popup with; just hide the section.
    el.classList.add('hidden');
  }
}

window.lyricsApi.onSummaryUpdate((data) => {
  renderSummary(els.summaryTop, data);
  renderSummary(els.summaryBottom, data);
});

window.lyricsApi.onSnippetsUpdate((data) => {
  state.snippets = data.status === 'ready' ? data.ranges : [];
  applySnippetMarkers();
  // If the line that was pinned no longer has a snippet (e.g. snippets
  // just got cleared for a new track), drop the pin.
  if (state.pinnedLineIndex !== null && !findSnippetForLine(state.pinnedLineIndex)) unpin();
});

// ── Auth overlay ────────────────────────────────────────────────────────────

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

window.lyricsApi.onConnectionIssue((data) => {
  els.connectionBanner.textContent = 'Connection issue: ' + data.message;
  els.connectionBanner.classList.remove('hidden');
});
