const Anthropic = require('@anthropic-ai/sdk');
const { ANTHROPIC_API_KEY } = require('./config.js');

const MODEL = 'claude-sonnet-5';
const MAX_TOKENS = 1536;
const TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 2; // one retry on malformed output, mirrors market-research-desk's checked_create_structured

let warnedMissingKey = false;
const client = ANTHROPIC_API_KEY ? new Anthropic({ apiKey: ANTHROPIC_API_KEY }) : null;

// Single choke-point for every Claude call the app makes — mirrors
// market-research-desk/src/research_desk/llm_guardrails.py's role
// (retry-once-on-malformed-JSON, explicit-check-then-degrade), scoped down
// since spend-cap/cost-log/Postgres tracking isn't needed here.
function isLlmAvailable() {
  return client !== null;
}

const SYSTEM_PROMPT = `You are a music analyst. Given a song's lyrics as numbered lines, respond with ONLY strict JSON (no markdown fences, no commentary, no leading/trailing text) matching this exact shape:

{
  "summary": "2-4 sentence explanation of the song's overall meaning. If the song is part of an album, consider any re themes, and any relevant album/artist context.",
  "snippets": [
    { "startLine": <int>, "endLine": <int>, "note": "1-2 sentence explanation of what this line or lines refer to or mean." }
  ]
}

Pick 3-8 of the most interesting or non-obvious line ranges for "snippets" — references, metaphors, wordplay, cultural/historical allusions, or emotionally significant moments. Line numbers must be valid indices from the provided lyrics (startLine <= endLine). Skip line ranges that are just a repeated chorus unless the repetition itself is meaningful in context.

"summary" and "note" must be plain prose: no HTML tags, no markdown, no line breaks. They are rendered as text, so any markup shows up literally to the reader.

Respond with ONLY the JSON object, nothing else.`;

function buildUserPrompt({ trackName, artist, album, lines }) {
  const numbered = lines.map(l => `${l.index}: ${l.text}`).join('\n');
  return `Track: "${trackName}" by ${artist}${album ? ` (album: ${album})` : ''}\n\nLyrics (numbered lines):\n${numbered}`;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('LLM call timed out')), ms)),
  ]);
}

function extractText(res) {
  const block = res.content?.find(b => b.type === 'text');
  return block?.text ?? '';
}

// The prompt asks for a bare JSON object and the model mostly complies,
// but it has come back wrapped in a ```json fence, which fails a plain
// JSON.parse and burned both attempts. Parse defensively instead: try as
// given, then unwrap a fence, then fall back to the outermost braces so a
// stray preamble or sign-off cannot cost a whole generation.
function parseJsonLoose(text) {
  const trimmed = String(text).trim();

  try {
    return JSON.parse(trimmed);
  } catch { /* fall through */ }

  const unfenced = trimmed
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    return JSON.parse(unfenced);
  } catch { /* fall through */ }

  const first = unfenced.indexOf('{');
  const last = unfenced.lastIndexOf('}');
  if (first !== -1 && last > first) {
    return JSON.parse(unfenced.slice(first, last + 1));
  }

  throw new SyntaxError('No JSON object found in model response');
}

// The prompt asks for plain prose, but a model can still slip markup into
// a string — a real run came back with a literal "</br>" mid-sentence.
// These strings are rendered with textContent, so anything like that
// shows up verbatim to the reader. Strip tags and collapse whitespace
// rather than trusting the instruction to hold every time.
function toPlainText(str) {
  return str
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Valid JSON isn't the same as *usable* JSON — a model can hallucinate
// out-of-range line indices even when the shape is otherwise correct, so
// this clips/drops anything that doesn't map onto real lyric lines.
function validateShape(parsed, lineCount) {
  if (!parsed || typeof parsed.summary !== 'string' || !parsed.summary.trim()) return null;
  const rawSnippets = Array.isArray(parsed.snippets) ? parsed.snippets : [];
  const snippets = rawSnippets
    .filter(s =>
      s &&
      Number.isInteger(s.startLine) &&
      Number.isInteger(s.endLine) &&
      typeof s.note === 'string' && s.note.trim() &&
      s.startLine >= 0 &&
      s.endLine < lineCount &&
      s.startLine <= s.endLine
    )
    .map(s => ({ ...s, note: toPlainText(s.note) }))
    .filter(s => s.note);

  const summary = toPlainText(parsed.summary);
  if (!summary) return null;

  return { summary, snippets };
}

// Returns { summary, snippets } or null. null covers both "no API key" and
// "call failed after retry" — callers distinguish those cases up front via
// isLlmAvailable(), not by inspecting this return value.
async function generateSongInsights({ trackName, artist, album, lines }) {
  if (!client) {
    if (!warnedMissingKey) {
      console.log('[llm] ANTHROPIC_API_KEY not set — AI summary/snippets disabled, lyrics still work fine.');
      warnedMissingKey = true;
    }
    return null;
  }
  if (!lines || lines.length === 0) return null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await withTimeout(client.messages.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserPrompt({ trackName, artist, album, lines }) }],
      }), TIMEOUT_MS);

      const parsed = parseJsonLoose(extractText(res));
      const shaped = validateShape(parsed, lines.length);
      if (shaped) return shaped;
      throw new Error('Response JSON did not match the expected shape');
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        console.error('[llm] generateSongInsights failed after', MAX_ATTEMPTS, 'attempt(s):', err.message);
      }
    }
  }
  return null;
}

module.exports = { generateSongInsights, isLlmAvailable };
