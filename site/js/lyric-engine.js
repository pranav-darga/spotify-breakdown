/* Shared lyric-sync demo engine.
 *
 * Renders a self-contained, looping simulation of the desktop app's core
 * mechanic: synced lines highlighting in time, auto-scrolling to keep the
 * current line centred, and AI-style context notes beside the passages
 * they annotate.
 *
 * Notes live in the scroll container rather than in a fixed rail or
 * inside a single row. Each is positioned at the vertical midpoint of the
 * whole range it covers, so it reads as belonging to that passage, and it
 * scrolls with the lyrics: a note leaves by moving out of frame, never by
 * fading. Clicking one holds the view on its lines so it can be read.
 *
 * The track is fictional and the lyrics are original — using real song
 * lyrics on a public page is a copyright problem, and a made-up track
 * also avoids implying any artist or label endorses this project.
 *
 * Deliberately a classic script rather than an ES module: the site has no
 * build step and is meant to be openable straight from disk, and Chromium
 * blocks `import` over file:// as a CORS violation. This exposes
 * window.LyricDemo instead, which works from disk and when deployed.
 */
(function () {
'use strict';

const DEMO_TRACK = {
  title: 'Neon Arterial',
  artist: 'Sable Vane',
  album: 'Small Hours',
  loopMs: 62000,
  lines: [
    { ms: 0, text: '♪' },
    { ms: 2600, text: 'Four a.m. and the city still hums' },
    { ms: 7200, text: "every window a story I won't get to read" },
    { ms: 12400, text: 'I take the long way home' },
    { ms: 15800, text: 'past the laundromat glow' },
    { ms: 20600, text: '♪' },
    { ms: 23400, text: 'Neon arterial, running red into blue' },
    { ms: 28900, text: 'carrying nobody, carrying you' },
    { ms: 34200, text: 'The signal turns for no one but me' },
    { ms: 39600, text: 'and I let it' },
    { ms: 43000, text: '♪' },
    { ms: 45800, text: "I don't need the morning" },
    { ms: 50400, text: "I've got the small hours" },
    { ms: 55200, text: 'and the small hours have me' },
  ],
  snippets: [
    {
      startLine: 4,
      endLine: 4,
      note: 'The laundromat is the only thing still lit at this hour — a mundane, specific light source standing in for the familiarity of insomnia.',
    },
    {
      startLine: 6,
      endLine: 7,
      note: 'The title phrase. The city is imagined as a body and its streets as arteries, carrying light instead of blood. "Red into blue" is both traffic signals and a cooling, emptying pulse.',
    },
    {
      startLine: 8,
      endLine: 9,
      note: 'A green light with no one waiting for it. The narrator takes the permission anyway, which is the whole posture of the song.',
    },
    {
      startLine: 12,
      endLine: 13,
      note: 'The closing couplet inverts itself. Having claimed the small hours as a possession, the narrator immediately admits the possession runs the other way.',
    },
  ],
  // Shown in the note column between notes. In the real app these would
  // come from Spotify's album-tracks and artist-top-tracks endpoints;
  // here they are part of the same fiction as the track itself.
  related: [
    { title: 'Hold the Signal', meta: 'Next on Small Hours' },
    { title: 'Quarter to Nothing', meta: 'Sable Vane · 2023' },
    { title: 'Amber Hour', meta: 'Sable Vane · 2022' },
    { title: 'Cassette Sunday', meta: 'Sable Vane · 2021' },
  ],
  summary:
    'A song about the particular clarity of being awake when no one else is. It moves through an empty city at four in the morning, treating solitude as something chosen and comforting, then quietly reverses that in the final line — the narrator is not keeping the small hours so much as being kept by them.',
};

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function currentLineIndex(lines, ms) {
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].ms <= ms) idx = i;
    else break;
  }
  return idx;
}

function inSnippetRange(track, index) {
  return track.snippets.some(s => index >= s.startLine && index <= s.endLine);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/**
 * Mount a looping lyric-sync demo into `el`.
 *
 * @param {HTMLElement} el          mount point
 * @param {object}      [opts]
 * @param {boolean}     [opts.autoplay=true]
 * @param {boolean}     [opts.transport=true]  render the play/scrub bar
 * @param {boolean}     [opts.summary=false]   render the song-summary toggle
 */
function mountLyricPlayer(el, opts = {}) {
  const { autoplay = true, transport = true, summary = false } = opts;

  const track = DEMO_TRACK;
  const uid = `lp-${Math.random().toString(36).slice(2, 8)}`;

  // ?t=25 (seconds) deep-links a moment in the demo, so a specific line
  // can be linked to or captured rather than always starting at 0:00.
  const seek = Number(new URLSearchParams(window.location.search).get('t'));
  const startMs = Number.isFinite(seek) && seek > 0
    ? (seek * 1000) % track.loopMs
    : (opts.startMs || 0);

  el.innerHTML = `
    <div class="lp">
      <div class="lp__head">
        <div class="lp__art" aria-hidden="true"></div>
        <div class="lp__meta">
          <p class="lp__title">${track.title}</p>
          <p class="lp__artist">${track.artist} · ${track.album}</p>
        </div>
        <p class="lp__badge">Sample track</p>
      </div>

      <div class="lp__stage">
        <div class="lp__lines" role="log" aria-live="polite" aria-label="Synced lyrics">
          ${track.lines.map((line, i) => `
            <div class="lp__row${inSnippetRange(track, i) ? ' is-annotated' : ''}" data-i="${i}">
              <p class="lp__line">${escapeHtml(line.text)}</p>
            </div>`).join('')}

          ${track.snippets.map((s, i) => `
            <aside class="lp__note" data-note="${i}" tabindex="0" role="button"
                   aria-label="Context note. Select to hold the lyrics here while you read.">
              <span class="lp__note-label">Context</span>
              <p class="lp__note-body">${escapeHtml(s.note)}</p>
            </aside>`).join('')}
        </div>

        <aside class="lp__idle">
          <span class="lp__note-label">Other songs like this</span>
          <ul class="lp__related">
            ${track.related.map(item => `
              <li class="lp__related-item">
                <span class="lp__related-art" aria-hidden="true"></span>
                <span class="lp__related-text">
                  <span class="lp__related-title">${escapeHtml(item.title)}</span>
                  <span class="lp__related-meta">${escapeHtml(item.meta)}</span>
                </span>
              </li>`).join('')}
          </ul>
        </aside>

      </div>

      <div class="lp__summary">
        <div class="lp__controls">
          ${
            summary
              ? `<button class="lp__summary-toggle" type="button"
                         aria-expanded="false" aria-controls="${uid}-summary">
                   <span>About this song</span>
                   <span class="lp__summary-chevron" aria-hidden="true"></span>
                 </button>`
              : ''
          }
          <button class="lp__resume" type="button" hidden>
            Resume auto-scroll
            <span class="lp__resume-arrow" aria-hidden="true"></span>
          </button>
        </div>

        ${
          summary
            ? `<div class="lp__summary-panel" id="${uid}-summary">
                 <div class="lp__summary-card">
                   <div class="lp__summary-inner">
                     <div class="lp__summary-track">
                       <p class="lp__summary-name">${escapeHtml(track.title)}</p>
                       <p class="lp__summary-by">${escapeHtml(track.artist)}</p>
                     </div>
                     <p class="lp__summary-body">${escapeHtml(track.summary)}</p>
                   </div>
                 </div>
               </div>`
            : ''
        }
      </div>

      ${
        transport
          ? `<div class="lp__transport">
               <button class="lp__play" type="button" aria-label="Pause demo">
                 <span class="lp__play-icon" aria-hidden="true"></span>
               </button>
               <div class="lp__bar"><div class="lp__fill"></div></div>
               <p class="lp__time"><span class="lp__elapsed">0:00</span></p>
             </div>`
          : ''
      }
    </div>
  `;

  const linesEl = el.querySelector('.lp__lines');
  const rowEls = [...el.querySelectorAll('.lp__row')];
  const noteEls = [...el.querySelectorAll('.lp__note')];
  const resumeBtn = el.querySelector('.lp__resume');
  const idleEl = el.querySelector('.lp__idle');
  const fillEl = el.querySelector('.lp__fill');
  const elapsedEl = el.querySelector('.lp__elapsed');
  const playBtn = el.querySelector('.lp__play');

  let elapsed = startMs;
  let last = null;
  let playing = autoplay;
  let idx = -1;
  let rafId = null;
  // Index of the one note currently open, or -1 before the song has
  // reached any annotated passage.
  let activeNoteIndex = -1;
  // Set when the reader selects a passage themselves. It overrides the
  // playback-driven choice so an earlier note can be revisited while the
  // song carries on, and is cleared by resuming auto-scroll.
  let pinnedNoteIndex = null;
  // The note showing when the reader took over scrolling; held so it can
  // scroll out of view on its own rather than vanishing under them.
  let frozenNoteIndex = -1;

  // ── Note placement ───────────────────────────────────────────────────
  // Each note is parked at the vertical midpoint of the whole range it
  // covers, measured from the rendered rows. It is a child of the scroll
  // container, so it travels with the lines it belongs to.

  // Every note sits at the exact vertical midpoint of the range it
  // covers, so opening one always puts it directly beside the middle of
  // its lines. No collision handling is needed any more: exactly one note
  // is ever open, and the rest are invisible and inert, so nothing can
  // collide with it.
  function placeNotes() {
    track.snippets.forEach((s, i) => {
      const firstRow = rowEls[s.startLine];
      const lastRow = rowEls[s.endLine];
      const noteEl = noteEls[i];
      if (!firstRow || !lastRow || !noteEl) return;
      noteEl.style.top =
        `${(firstRow.offsetTop + lastRow.offsetTop + lastRow.offsetHeight) / 2}px`;
    });
  }

  // Line wrapping changes row heights, which moves every midpoint.
  if ('ResizeObserver' in window) {
    new ResizeObserver(placeNotes).observe(linesEl);
  } else {
    window.addEventListener('resize', placeNotes);
  }

  // ── Auto-scroll with manual override ─────────────────────────────────
  // Detection listens for actual input rather than for 'scroll' events.
  // A smooth programmatic scroll emits scroll events for hundreds of
  // milliseconds after it is issued, so any flag-and-clear scheme races
  // its own animation and eventually reads one of them as the reader
  // taking over. Input events have no such ambiguity.
  let autoFollow = true;

  function setAutoFollow(next) {
    if (autoFollow === next) return;
    autoFollow = next;
    if (resumeBtn) resumeBtn.hidden = next;
  }

  // Where a smooth scroll is heading, while it is still travelling.
  // Anything asking "is this on screen?" during that window has to use
  // the destination: scrollTop still reads the old position for the whole
  // animation, which would otherwise flash the related-songs panel every
  // time a note is being scrolled into view.
  let pendingScrollTop = null;
  let pendingScrollTimer = null;

  function clearPendingScroll() {
    pendingScrollTop = null;
    if (pendingScrollTimer) {
      clearTimeout(pendingScrollTimer);
      pendingScrollTimer = null;
    }
  }

  function scrollToRow(row) {
    if (!row) return;
    const target = row.offsetTop - linesEl.clientHeight / 2 + row.offsetHeight / 2;
    pendingScrollTop = target;
    if (pendingScrollTimer) clearTimeout(pendingScrollTimer);
    pendingScrollTimer = setTimeout(clearPendingScroll, 700);
    linesEl.scrollTo({
      top: target,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }

  linesEl.addEventListener('scrollend', clearPendingScroll);

  const breakFollow = () => {
    if (!autoFollow) return;
    frozenNoteIndex = activeNoteIndex;
    // The reader's own position wins immediately over any scroll we had
    // in flight.
    clearPendingScroll();
    setAutoFollow(false);
    // Re-resolve straight away so a playback-driven note closes as the
    // reader starts scrolling, rather than lingering until the next line.
    applyNoteState();
  };
  linesEl.addEventListener('wheel', breakFollow, { passive: true });
  linesEl.addEventListener('touchmove', breakFollow, { passive: true });
  linesEl.addEventListener('pointerdown', breakFollow); // scrollbar drags
  linesEl.addEventListener('keydown', e => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) {
      breakFollow();
    }
  });

  if (resumeBtn) {
    resumeBtn.addEventListener('click', () => {
      // Resuming hands control back to playback, so any note the reader
      // picked is released along with the scroll lock.
      pinnedNoteIndex = null;
      frozenNoteIndex = -1;
      setAutoFollow(true);
      applyNoteState();
      scrollToRow(rowEls[idx]);
    });
  }

  // Selecting a passage opens its note and holds the lyrics where they
  // are, so a note from earlier in the song can be read while playback
  // carries on. The resume control is what gives the reader their place
  // back. `null` means "hold here but let playback pick the note".
  function selectNote(noteIndex) {
    pinnedNoteIndex = noteIndex;
    setAutoFollow(false);
    applyNoteState();
  }

  function bindSelect(node, noteIndex) {
    node.addEventListener('click', () => selectNote(noteIndex));
    node.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectNote(noteIndex);
      }
    });
  }

  noteEls.forEach((node, i) => bindSelect(node, i));

  rowEls.forEach((row, i) => {
    const snippetIndex = track.snippets.findIndex(s => i >= s.startLine && i <= s.endLine);
    if (snippetIndex === -1) return;
    const lineEl = row.querySelector('.lp__line');
    lineEl.tabIndex = 0;
    lineEl.setAttribute('role', 'button');
    lineEl.setAttribute('aria-label', `${track.lines[i].text} — show the note for this passage`);
    bindSelect(lineEl, snippetIndex);

    // Hovering or focusing any line in a passage lights the whole
    // passage, so it is obvious how many lines the note covers before
    // committing to a click.
    const markGroup = on => rowsInSnippet(snippetIndex)
      .forEach(r => r.classList.toggle('is-group-hover', on));
    lineEl.addEventListener('mouseenter', () => markGroup(true));
    lineEl.addEventListener('mouseleave', () => markGroup(false));
    lineEl.addEventListener('focus', () => markGroup(true));
    lineEl.addEventListener('blur', () => markGroup(false));
  });

  // ── Summary ──────────────────────────────────────────────────────────

  const summaryEl = el.querySelector('.lp__summary');
  const summaryToggle = el.querySelector('.lp__summary-toggle');
  let summaryOpen = false;
  let summaryWasAuto = false;

  function setSummary(open, auto) {
    summaryOpen = open;
    summaryWasAuto = open ? Boolean(auto) : false;
    if (!summaryEl) return;
    summaryEl.classList.toggle('is-open', open);
    if (summaryToggle) summaryToggle.setAttribute('aria-expanded', String(open));
  }

  if (summaryToggle) {
    summaryToggle.addEventListener('click', () => setSummary(!summaryOpen, false));
  }

  // ── State per line ───────────────────────────────────────────────────

  function closeAllNotes() {
    noteEls.forEach(n => n.classList.remove('is-open'));
    activeNoteIndex = -1;
    frozenNoteIndex = -1;
  }

  /** Is this note anywhere inside the scroller's visible band? */
  function noteInFrame(noteEl) {
    const height = noteEl.offsetHeight;
    if (!height) return false;
    // Measure against where the scroller is going, not where it still is.
    const viewTop = pendingScrollTop !== null ? pendingScrollTop : linesEl.scrollTop;
    // `top` holds the note's centre; it is drawn with translateY(-50%).
    const top = noteEl.offsetTop - height / 2;
    return top + height > viewTop && top < viewTop + linesEl.clientHeight;
  }

  // "Other songs like this" is strictly an alternative to a note, never a
  // companion. It fills the column whenever no note is actually on screen
  // and nothing is about to put one there: before the first passage, once
  // the closing note has scrolled away, and while playback is paused with
  // the open note out of view. In the gaps between notes the previous
  // note is still open and on screen, so the column is spoken for.
  function updateIdle() {
    if (!idleEl) return;
    const openNote = activeNoteIndex >= 0 ? noteEls[activeNoteIndex] : null;

    let show;
    if (!openNote) {
      show = true; // nothing reached yet
    } else if (noteInFrame(openNote)) {
      show = false; // a note is visibly occupying the column
    } else {
      // Open but scrolled out of frame. Fill the column if this is the
      // last note of the song, or if playback is paused and so nothing
      // will scroll a note back into view on its own.
      show = !autoFollow || activeNoteIndex === noteEls.length - 1 || !playing;
    }

    idleEl.classList.toggle('is-visible', show);
  }

  /** Which note should be open: the reader's choice, else playback's. */
  function resolveOpenNote() {
    // An explicit selection always wins, however the reader got there.
    if (pinnedNoteIndex !== null) return pinnedNoteIndex;

    // Once they scroll away they are reading the song rather than
    // following it. Whatever note was showing stays showing and scrolls
    // out of view with its own lines; playback does not open new ones
    // behind their back as they pass other annotated passages.
    if (!autoFollow) return frozenNoteIndex;

    let found = -1;
    track.snippets.forEach((s, i) => {
      if (idx >= s.startLine) found = i;
    });
    return found;
  }

  /** Rows covered by a snippet, so a whole passage can be marked at once. */
  function rowsInSnippet(snippetIndex) {
    const s = track.snippets[snippetIndex];
    if (!s) return [];
    return rowEls.slice(s.startLine, s.endLine + 1);
  }

  function applyNoteState() {
    activeNoteIndex = resolveOpenNote();
    noteEls.forEach((node, i) => node.classList.toggle('is-open', i === activeNoteIndex));

    // A note can belong to several lines, so the whole group is marked
    // rather than just the one being sung. Otherwise a two-line passage
    // shows a note next to a single underlined line, which misstates
    // which words the note is about.
    rowEls.forEach(row =>
      row.classList.remove('is-group-active', 'is-group-playing', 'is-group-selected'));
    rowsInSnippet(activeNoteIndex).forEach(row => row.classList.add('is-group-active'));

    // A passage the reader picked deliberately reads differently from one
    // playback happened to open.
    if (pinnedNoteIndex !== null) {
      rowsInSnippet(pinnedNoteIndex).forEach(row => row.classList.add('is-group-selected'));
    }

    // Distinct from the open note's passage: a note stays open after
    // playback has left the lines it covers, so marking only that would
    // keep underlining a passage no longer being sung. This marks the
    // passage the current line actually falls inside.
    const playingIndex = track.snippets.findIndex(s => idx >= s.startLine && idx <= s.endLine);
    if (playingIndex !== -1) {
      rowsInSnippet(playingIndex).forEach(row => row.classList.add('is-group-playing'));
    }

    updateIdle();
  }

  // Scrolling changes what is in frame, so the last-note case has to be
  // re-checked on scroll as well as on line changes.
  linesEl.addEventListener('scroll', updateIdle, { passive: true });

  function setCurrent(next) {
    if (next === idx) return;
    idx = next;

    rowEls.forEach((row, i) => {
      const dist = Math.abs(i - idx);
      row.classList.toggle('is-current', i === idx);
      // Only opacity signals position — size and weight stay constant, so
      // the sung line reads as lit rather than as a different heading.
      // The drop after the current line is deliberately steep (1 -> 0.5)
      // rather than gradual: a gentle ramp leaves three or four lines
      // looking equally current. It then flattens to a floor that keeps
      // unsung lines readable enough to look ahead.
      const dim = dist === 0 ? 1 : Math.max(0.4, 0.5 - (dist - 1) * 0.035);
      row.querySelector('.lp__line').style.setProperty('--lp-dim', String(dim));
    });

    // Exactly one note is open: the reader's selection if they made one,
    // otherwise the most recent passage the song has reached. It stays
    // open, travelling with its lines and leaving the frame by scrolling,
    // until the next passage opens and closes it.
    applyNoteState();

    if (autoFollow) scrollToRow(rowEls[idx]);

    // Opens once the song has cleared its last annotated passage: from
    // there on no more notes are coming, so the column is free.
    if (summaryEl && !summaryOpen && autoFollow) {
      const lastAnnotated = track.snippets.length
        ? Math.max(...track.snippets.map(s => s.endLine))
        : null;
      const past = lastAnnotated === null
        ? idx === rowEls.length - 1
        : idx > lastAnnotated;
      if (past) setSummary(true, true);
    }
  }

  // ── Playback loop ────────────────────────────────────────────────────

  function frame(now) {
    if (last === null) last = now;
    const delta = now - last;
    last = now;

    if (playing) {
      const previous = elapsed;
      elapsed = (elapsed + delta) % track.loopMs;

      if (elapsed < previous) {
        // Loop restarted: clear the notes so they open again on the next
        // pass, and put an auto-revealed summary away (leaving a
        // deliberately opened one alone).
        closeAllNotes();
        idx = -1;
        if (summaryWasAuto) setSummary(false, false);
      }

      setCurrent(currentLineIndex(track.lines, elapsed));
      if (fillEl) fillEl.style.width = `${(elapsed / track.loopMs) * 100}%`;
      if (elapsedEl) elapsedEl.textContent = fmtTime(elapsed);
    }
    rafId = requestAnimationFrame(frame);
  }

  function setPlaying(next) {
    playing = next;
    last = null;
    if (playBtn) {
      playBtn.classList.toggle('is-paused', !playing);
      playBtn.setAttribute('aria-label', playing ? 'Pause demo' : 'Play demo');
    }
    // Pausing can leave the column empty with nothing coming to fill it,
    // which is one of the cases the related-songs panel covers.
    updateIdle();
  }

  if (playBtn) playBtn.addEventListener('click', () => setPlaying(!playing));

  // Pause when scrolled out of view — no point burning frames off-screen.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting && playing) setPlaying(false);
          else if (entry.isIntersecting && !playing && autoplay) setPlaying(true);
        }
      },
      { threshold: 0.15 }
    ).observe(el);
  }

  placeNotes();
  setPlaying(autoplay);
  setCurrent(currentLineIndex(track.lines, elapsed));
  if (fillEl) fillEl.style.width = `${(elapsed / track.loopMs) * 100}%`;
  if (elapsedEl) elapsedEl.textContent = fmtTime(elapsed);
  rafId = requestAnimationFrame(frame);

  return {
    destroy() {
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}

window.LyricDemo = { mount: mountLyricPlayer, TRACK: DEMO_TRACK };

})();
