/* Shared lyric-sync demo engine.
 *
 * Renders a self-contained, looping simulation of the desktop app's core
 * mechanic: synced lines highlighting in time, auto-scrolling to keep the
 * current line centred, and AI-style context notes surfacing on the lines
 * they annotate.
 *
 * Every direction (a/b/c) mounts the same engine and styles the same
 * .lp__* classes differently, so the behaviour stays identical while the
 * visual language changes.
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
      note: 'The laundromat is the only thing still lit at this hour — a mundane, specific light source standing in for the familiarity of insomnia. The narrator knows this route well enough to navigate by it.',
    },
    {
      startLine: 6,
      endLine: 7,
      note: 'The title phrase. The city is imagined as a body and its streets as arteries, carrying light instead of blood — "red into blue" is both traffic signals and a cooling, emptying pulse.',
    },
    {
      startLine: 13,
      endLine: 13,
      note: 'The line inverts the one before it. Having claimed the small hours as a possession, the narrator immediately admits the possession runs the other way — solitude as something that holds you, not something you hold.',
    },
  ],
  summary:
    'A song about the particular clarity of being awake when no one else is. It moves through an empty city at four in the morning, treating solitude as something chosen and comforting, then quietly reverses that in the final line — the narrator is not keeping the small hours so much as being kept by them.',
};

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function findSnippet(track, index) {
  return track.snippets.find(s => index >= s.startLine && index <= s.endLine) || null;
}

function currentLineIndex(lines, ms) {
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].ms <= ms) idx = i;
    else break;
  }
  return idx;
}

/**
 * Mount a looping lyric-sync demo into `el`.
 *
 * @param {HTMLElement} el          mount point
 * @param {object}      [opts]
 * @param {boolean}     [opts.autoplay=true]
 * @param {boolean}     [opts.showNotes=true]   surface context notes automatically
 * @param {boolean}     [opts.transport=true]   render the play/scrub bar
 * @param {number}      [opts.context=3]        lines of context kept either side
 * @param {boolean}     [opts.summary=false]    render the song-summary toggle
 * @param {string}      [opts.noteIdle]         placeholder shown in the note
 *                                              area when no line is annotated;
 *                                              only useful where the note has
 *                                              reserved space (a side rail)
 */
function mountLyricPlayer(el, opts = {}) {
  const {
    autoplay = true,
    showNotes = true,
    transport = true,
    context = 3,
    summary = false,
    noteIdle = '',
  } = opts;

  const uid = `lp-${Math.random().toString(36).slice(2, 8)}`;

  const track = DEMO_TRACK;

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

      <div class="lp__lines" role="log" aria-live="polite" aria-label="Synced lyrics">
        ${track.lines
          .map(
            (line, i) =>
              `<p class="lp__line${findSnippet(track, i) ? ' is-annotated' : ''}" data-i="${i}">
                 <span class="lp__line-text">${line.text}</span>
               </p>`
          )
          .join('')}
      </div>

      ${
        showNotes
          ? `<div class="lp__note"${noteIdle ? '' : ' hidden'}>
               <span class="lp__note-label">Context</span>
               <p class="lp__note-body">${noteIdle}</p>
             </div>`
          : ''
      }

      ${
        summary
          ? `<div class="lp__summary">
               <button class="lp__summary-toggle" type="button"
                       aria-expanded="false" aria-controls="${uid}-summary">
                 <span>What this song is about</span>
                 <span class="lp__summary-chevron" aria-hidden="true"></span>
               </button>
               <div class="lp__summary-panel" id="${uid}-summary">
                 <p class="lp__summary-body">${track.summary}</p>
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
  const lineEls = [...el.querySelectorAll('.lp__line')];
  const noteEl = el.querySelector('.lp__note');
  const noteBody = el.querySelector('.lp__note-body');
  const fillEl = el.querySelector('.lp__fill');
  const elapsedEl = el.querySelector('.lp__elapsed');
  const playBtn = el.querySelector('.lp__play');

  let elapsed = startMs;
  let last = null;
  let playing = autoplay;
  let idx = -1;
  let rafId = null;
  let pinnedNote = null;

  const summaryEl = el.querySelector('.lp__summary');
  const summaryToggle = el.querySelector('.lp__summary-toggle');
  let summaryOpen = false;
  let summaryWasAuto = false; // opened by the song ending, not by the user

  function setSummary(open, auto) {
    summaryOpen = open;
    summaryWasAuto = open ? Boolean(auto) : false;
    if (!summaryEl) return;
    summaryEl.classList.toggle('is-open', open);
    if (summaryToggle) summaryToggle.setAttribute('aria-expanded', String(open));
  }

  if (summaryToggle) {
    // Available at any point in the track, not just at the end.
    summaryToggle.addEventListener('click', () => setSummary(!summaryOpen, false));
  }

  function renderNote(index) {
    if (!noteEl) return;
    const snippet = pinnedNote !== null ? findSnippet(track, pinnedNote) : findSnippet(track, index);
    if (snippet) {
      noteBody.textContent = snippet.note;
      noteEl.classList.remove('is-idle');
      noteEl.hidden = false;
    } else if (noteIdle) {
      // The note has reserved space (a side rail), so keep the slot filled
      // and explain what will appear there rather than leaving a hole.
      noteBody.textContent = noteIdle;
      noteEl.classList.add('is-idle');
      noteEl.hidden = false;
    } else {
      noteEl.hidden = true;
    }
  }

  function setCurrent(next) {
    if (next === idx) return;
    idx = next;

    lineEls.forEach((node, i) => {
      const dist = Math.abs(i - idx);
      node.classList.toggle('is-current', i === idx);
      node.classList.toggle('is-near', dist > 0 && dist <= context);
      // Contrast floor: never fade past a legible value. The app's own
      // renderer dips to ~2.4:1 at distance; this stays readable so a
      // visitor can read ahead.
      node.style.setProperty('--lp-dim', dist === 0 ? '1' : String(Math.max(0.45, 1 - dist * 0.14)));
    });

    const current = lineEls[idx];
    if (current) {
      const target = current.offsetTop - linesEl.clientHeight / 2 + current.offsetHeight / 2;
      linesEl.scrollTo({ top: target, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }

    if (pinnedNote === null) renderNote(idx);

    // Reaching the final line counts as the song ending: reveal the summary
    // on its own, so it lands even if the listener never presses the button.
    if (summaryEl && idx === lineEls.length - 1 && !summaryOpen) {
      setSummary(true, true);
    }
  }

  function frame(now) {
    if (last === null) last = now;
    const delta = now - last;
    last = now;

    if (playing) {
      const previous = elapsed;
      elapsed = (elapsed + delta) % track.loopMs;

      // Loop restarted. Put an auto-revealed summary away again so the
      // reveal is visible on the next pass, but leave one the listener
      // opened deliberately alone.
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

  if (playBtn) {
    playBtn.addEventListener('click', () => setPlaying(!playing));
  }

  // Click an annotated line to pin its note; click it again to release.
  lineEls.forEach((node, i) => {
    if (!findSnippet(track, i)) return;
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', `${track.lines[i].text} — show context note`);
    const toggle = () => {
      pinnedNote = pinnedNote === i ? null : i;
      lineEls.forEach((n, j) => n.classList.toggle('is-pinned', pinnedNote === j));
      renderNote(idx);
    };
    node.addEventListener('click', toggle);
    node.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  });

  // Pause when scrolled out of view — no point burning frames off-screen.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting && playing) setPlaying(false);
          else if (entry.isIntersecting && !playing && autoplay && pinnedNote === null) setPlaying(true);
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
