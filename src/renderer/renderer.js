// Phase 1: plain lyrics rendering, feature-parity with the old terminal CLI.
// Auto-scroll here is a naive scrollIntoView — replaced by the full
// auto-follow/manual-override state machine in Phase 4 (scrollController.js).
// Summary/snippet UI wiring lands in Phase 2/3; the DOM containers already
// exist so those phases only need to touch this file, not index.html.

const state = {
  lines: null,
  currentLineIndex: -1,
  hasLyrics: false,
};

const els = {
  trackName: document.getElementById('track-name'),
  trackArtist: document.getElementById('track-artist'),
  progress: document.getElementById('progress'),
  lyricsLines: document.getElementById('lyrics-lines'),
  summaryTop: document.getElementById('summary-top'),
  summaryBottom: document.getElementById('summary-bottom'),
  statusMessage: document.getElementById('status-message'),
  connectionBanner: document.getElementById('connection-banner'),
  authOverlay: document.getElementById('auth-overlay'),
  authUrlInput: document.getElementById('auth-url-input'),
  authSubmitBtn: document.getElementById('auth-submit-btn'),
  authError: document.getElementById('auth-error'),
};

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
}

function applyCurrentLineStyles() {
  for (const el of els.lyricsLines.children) {
    const i = Number(el.dataset.index);
    const dist = Math.abs(i - state.currentLineIndex);
    el.classList.toggle('current', i === state.currentLineIndex);
    el.style.opacity = String(Math.max(0.25, 1 - dist * 0.12));
  }
  const current = els.lyricsLines.children[state.currentLineIndex];
  if (current) current.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

window.lyricsApi.onTrackChanged((data) => {
  state.lines = data.lines;
  state.hasLyrics = data.hasLyrics;
  state.currentLineIndex = -1;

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

  els.trackName.textContent = 'Nothing playing';
  els.trackArtist.textContent = '';
  els.progress.textContent = '';
  els.lyricsLines.innerHTML = '';
  els.summaryTop.classList.add('hidden');
  els.summaryBottom.classList.add('hidden');
  showStatus('Nothing is currently playing on Spotify. Start a song and this will update automatically.');
});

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

window.lyricsApi.onSnippetsUpdate((_data) => {
  // Wired up to the UI (hover/click markers) in Phase 3 — the main
  // process already emits this event, nothing to consume yet.
});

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
