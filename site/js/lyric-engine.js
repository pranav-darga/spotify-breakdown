/* Shared lyric-sync demo engine.
 *
 * Renders a self-contained, looping simulation of the desktop app's core
 * mechanic: synced lines highlighting in time, auto-scrolling to keep the
 * current line centred, and AI-style context notes sitting beside the
 * lines they annotate.
 *
 * Notes are rendered inside the scroll container, on the same grid row as
 * their line, so they travel with it and fade as it leaves the focus zone.
 * That is deliberate: a fixed side rail cannot express which line a note
 * belongs to, and JS-positioned notes would fight the scroller.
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
      startLine: 13,
      endLine: 13,
      note: 'The line inverts the one before it. Having claimed the small hours as a possession, the narrator immediately admits the possession runs the other way.',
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

/** Snippet whose range starts on this line (notes anchor to their first line). */
function snippetStartingAt(track, index) {
  return track.snippets.find(s => s.startLine === index) || null;
}

/** Is this line anywhere inside an annotated range? */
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
 * @param {number}      [opts.focus=2]         rows either side of the current
 *                                             one that stay fully in focus
 */
function mountLyricPlayer(el, opts = {}) {
  const {
    autoplay = true,
    transport = true,
    summary = false,
    focus = 2,
  } = opts;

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
          ${track.lines.map((line, i) => {
            const snippet = snippetStartingAt(track, i);
            return `
              <div class="lp__row${inSnippetRange(track, i) ? ' is-annotated' : ''}" data-i="${i}">
                <p class="lp__line">${escapeHtml(line.text)}</p>
                ${
                  snippet
                    ? `<aside class="lp__note">
                         <span class="lp__note-label">Context</span>
                         <p class="lp__note-body">${escapeHtml(snippet.note)}</p>
                       </aside>`
                    : '<span class="lp__note-spacer" aria-hidden="true"></span>'
                }
              </div>`;
          }).join('')}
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

        <button class="lp__resume" type="button" hidden>
          <span class="lp__resume-arrow" aria-hidden="true"></span>
          Resume auto-scroll
        </button>
      </div>

      ${
        summary
          ? `<div class="lp__summary">
               <button class="lp__summary-toggle" type="button"
                       aria-expanded="false" aria-controls="${uid}-summary">
                 <span>About this song</span>
                 <span class="lp__summary-chevron" aria-hidden="true"></span>
               </button>
               <div class="lp__summary-panel" id="${uid}-summary">
                 <p class="lp__summary-body">${escapeHtml(track.summary)}</p>
               </div>
             </div>`
          : ''
      }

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

  function scrollToRow(row) {
    if (!row) return;
    linesEl.scrollTo({
      top: row.offsetTop - linesEl.clientHeight / 2 + row.offsetHeight / 2,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }

  const breakFollow = () => setAutoFollow(false);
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
      setAutoFollow(true);
      scrollToRow(rowEls[idx]);
    });
  }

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

  // ── Focus falloff ────────────────────────────────────────────────────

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
      row.style.setProperty('--lp-dim', String(dim));
    });

    // Exactly one note is shown: the one whose range covers the line being
    // sung. Notes are taller than the lines they sit beside, so showing
    // neighbours at partial opacity would stack them on top of each other.
    // The CSS transition carries the crossfade as one range hands to the next.
    const active = track.snippets.find(s => idx >= s.startLine && idx <= s.endLine) || null;
    rowEls.forEach((row, i) => {
      const isActiveNote = Boolean(active) && active.startLine === i;
      row.style.setProperty('--lp-note-dim', isActiveNote ? '1' : '0');
      row.classList.toggle('is-note-visible', isActiveNote);
    });

    // Between notes the column shows related listening rather than sitting
    // empty, which would read as something failing to load.
    if (idleEl) idleEl.classList.toggle('is-visible', !active);

    if (autoFollow) scrollToRow(rowEls[idx]);

    if (summaryEl && idx === rowEls.length - 1 && !summaryOpen) {
      setSummary(true, true);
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

      // Loop restarted: put an auto-revealed summary away again so the
      // reveal repeats, but leave a deliberately opened one alone.
      if (elapsed < previous && summaryWasAuto) setSummary(false, false);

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
  }

  if (playBtn) playBtn.addEventListener('click', () => setPlaying(!playing));

  // Clicking an annotated line jumps to it, so a note that has drifted
  // out of focus can be brought back without waiting for the loop.
  rowEls.forEach((row, i) => {
    if (!inSnippetRange(track, i)) return;
    const lineEl = row.querySelector('.lp__line');
    lineEl.tabIndex = 0;
    lineEl.setAttribute('role', 'button');
    lineEl.setAttribute('aria-label', `${track.lines[i].text} — jump to this line`);
    const jump = () => {
      elapsed = track.lines[i].ms;
      setAutoFollow(true);
      setCurrent(i);
      if (fillEl) fillEl.style.width = `${(elapsed / track.loopMs) * 100}%`;
      if (elapsedEl) elapsedEl.textContent = fmtTime(elapsed);
    };
    lineEl.addEventListener('click', jump);
    lineEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        jump();
      }
    });
  });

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
