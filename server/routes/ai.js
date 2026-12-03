// /api/ai – Nova Live answers from an open-source LLM through any OpenAI-compatible
// chat-completions endpoint (Groq, OpenRouter, Together, Ollama, …). The API key stays on the server.
//   GET  /status    signed in: is Nova Live configured and allowed for this user?
//   POST /complete  signed in: stream an answer (NDJSON lines), or return JSON when `json` is set.
//                   `web: true` lets the model search the web (Groq gpt-oss browser_search) for live facts.
const router = require('express').Router();
const config = require('../config');
const { requireAuth } = require('../middleware/auth');
const { getPolicy } = require('../policy');
const { ah } = require('../util');

const MAX_PROMPT_CHARS = 200000;
const RATE_LIMIT = { windowMs: 60 * 1000, max: 20 }; // per user
// Reasoning models (e.g. gpt-oss) spend part of this on hidden reasoning, so keep headroom.
const MAX_TOKENS = { quick: 2048, default: 4096, complex: 8192 };

const recent = new Map();
function rateLimited(userId) {
  const now = Date.now();
  if (recent.size > 1000) {
    for (const [id, times] of recent) if (!times.some((t) => now - t < RATE_LIMIT.windowMs)) recent.delete(id);
  }
  const hits = (recent.get(userId) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  if (hits.length >= RATE_LIMIT.max) return true;
  hits.push(now);
  recent.set(userId, hits);
  return false;
}

// Local servers such as Ollama need no key; hosted providers do.
function isConfigured() {
  return !!config.AI_API_KEY || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(config.AI_BASE_URL);
}

async function liveAllowedFor(user) {
  if (!isConfigured()) return { ok: false, code: 'not_configured' };
  if (user.role !== 'admin' && !(await getPolicy()).allowLive) return { ok: false, code: 'sampling_disabled' };
  return { ok: true };
}

function upstreamCode(status) {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'not_configured';
  if (status === 400 || status === 404 || status === 422) return 'bad_request';
  return 'upstream_error';
}

// Web search runs on the provider's side. Groq offers it for its gpt-oss models; AI_WEB_SEARCH=off disables it.
function webSearchAvailable() {
  if (config.AI_WEB_SEARCH === 'off') return false;
  if (config.AI_WEB_SEARCH === 'on') return true;
  return /groq\.com/.test(config.AI_BASE_URL) && /gpt-oss/.test(config.AI_MODEL);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callModel({ prompt, tier, json, stream, signal, web }) {
  const useWeb = !!web && !json && webSearchAvailable();
  const body = {
    model: config.AI_MODEL,
    max_tokens: MAX_TOKENS[tier] || MAX_TOKENS.default,
    temperature: json ? 0 : 0.3,
    stream,
    messages: [
      {
        role: 'system',
        content: json
          ? 'You translate questions into SQLite. Reply with a single JSON object only, no prose and no code fences.'
          : useWeb
            ? 'You are Nova, an assistant for ERP migration consultants. You can search the web: always search for anything that changes over time (weather, news, prices, rates, scores, dates, schedules) instead of guessing, then answer clearly and concisely in Markdown and name the sources you used.'
            : 'You are Nova, an assistant for ERP migration consultants. Answer clearly and concisely in Markdown.',
      },
      { role: 'user', content: prompt },
    ],
    ...(json ? { response_format: { type: 'json_object' } } : {}),
    ...(useWeb ? { tools: [{ type: 'browser_search' }] } : {}),
  };
  const send = () =>
    fetch(config.AI_BASE_URL.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.AI_API_KEY ? { Authorization: 'Bearer ' + config.AI_API_KEY } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  let res = await send();
  // Free tiers have small per-minute token limits; wait briefly and retry once when told to.
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after'));
    if (Number.isFinite(wait) && wait > 0 && wait <= 12) {
      await res.text().catch(() => '');
      await sleep(wait * 1000 + 250);
      res = await send();
    }
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const error = new Error(`LLM request failed (${res.status}): ${detail.slice(0, 300)}`);
    error.code = upstreamCode(res.status);
    throw error;
  }
  return res;
}

// Reads an OpenAI-style SSE stream ("data: {...}" lines, ending with "data: [DONE]").
async function* streamDeltas(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch (e) {
        continue;
      }
      if (chunk.error) {
        const error = new Error(chunk.error.message || 'LLM stream error');
        error.code = 'upstream_error';
        throw error;
      }
      const delta = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (delta && Array.isArray(delta.executed_tools)) yield { tools: delta.executed_tools };
      if (delta && typeof delta.content === 'string' && delta.content) yield { text: delta.content };
    }
  }
}

// Turns a provider's executed tool call into a small event for the browser.
function toolEvent(tool) {
  let args = {};
  try {
    args = JSON.parse(tool.arguments || '{}');
  } catch (e) {}
  const name = String(tool.name || tool.type || '');
  const results = (tool.search_results && tool.search_results.results) || [];
  return {
    kind: /open|find/.test(name) ? 'open' : 'search',
    query: typeof args.query === 'string' ? args.query.slice(0, 200) : null,
    sources: results
      .filter((r) => r && /^https?:\/\//.test(r.url || ''))
      .slice(0, 6)
      .map((r) => ({ title: String(r.title || r.url).slice(0, 160), url: String(r.url).slice(0, 500) })),
  };
}

// gpt-oss marks citations like 【3†L5-L9】; they mean nothing to readers, so remove them (and a half-written one).
const stripCitations = (s) => s.replace(/【[^】]*】/g, '').replace(/【[^】]*$/, '');

// Open models sometimes wrap JSON in prose or code fences; take the outermost object.
function parseJsonAnswer(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      sql: typeof parsed.sql === 'string' && parsed.sql.trim() ? parsed.sql.trim() : null,
      note: typeof parsed.note === 'string' ? parsed.note : '',
    };
  } catch (e) {
    return null;
  }
}

router.get(
  '/status',
  requireAuth,
  ah(async (req, res) => {
    const allowed = await liveAllowedFor(req.user);
    res.json({
      enabled: allowed.ok,
      reason: allowed.ok ? null : allowed.code,
      model: allowed.ok ? config.AI_MODEL : null,
      webSearch: allowed.ok && webSearchAvailable(),
    });
  }),
);

router.post(
  '/complete',
  requireAuth,
  ah(async (req, res) => {
    const { prompt, tier, json, web } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'validation', message: 'A prompt is required.' });
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      return res.status(413).json({ error: 'too_large', message: 'The question and its context are too long.' });
    }
    const allowed = await liveAllowedFor(req.user);
    if (!allowed.ok) {
      return res.status(403).json({ error: allowed.code, message: 'Nova Live isn’t available for this account.' });
    }
    if (rateLimited(req.user.id)) {
      return res.status(429).json({ error: 'rate_limited', message: 'Too many Nova Live requests. Wait a minute.' });
    }

    // Stop generating when the browser goes away (Stop button, closed tab).
    const ctl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ctl.abort();
    });

    if (json) {
      try {
        const upstream = await callModel({ prompt, tier, json: true, stream: false, signal: ctl.signal });
        const data = await upstream.json();
        const text =
          (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
        const parsed = parseJsonAnswer(text);
        if (!parsed)
          return res.status(502).json({ error: 'bad_output', message: 'Nova Live returned an unreadable answer.' });
        return res.json(parsed);
      } catch (error) {
        if (res.writableEnded || res.destroyed) return;
        const code = error.code || 'connection_error';
        console.error('[ai] json request failed:', code, error.message);
        return res.status(code === 'rate_limited' ? 429 : 502).json({ error: code, message: 'Nova Live failed.' });
      }
    }

    // Streamed answer: one JSON object per line – {"t": "<text so far>"} … then {"done": true, ...}.
    let text = '';
    let started = false;
    const send = (obj) => res.write(JSON.stringify(obj) + '\n');
    const start = () => {
      if (started) return;
      started = true;
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
    };
    try {
      const upstream = await callModel({ prompt, tier, json: false, stream: true, signal: ctl.signal, web });
      start();
      const sources = new Map();
      for await (const piece of streamDeltas(upstream)) {
        if (piece.tools) {
          for (const tool of piece.tools) {
            const event = toolEvent(tool);
            event.sources.forEach((s) => sources.size < 8 && !sources.has(s.url) && sources.set(s.url, s));
            send({ tool: event });
          }
          continue;
        }
        text += piece.text;
        send({ t: stripCitations(text) });
      }
      send({ done: true, text: stripCitations(text).trim(), sources: [...sources.values()] });
    } catch (error) {
      if (res.destroyed) return;
      const code = error.code || 'connection_error';
      console.error('[ai] stream failed:', code, error.message);
      start();
      send({ error: code, text });
    }
    res.end();
  }),
);

module.exports = router;
