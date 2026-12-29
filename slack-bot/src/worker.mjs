/**
 * Cloudflare Worker for @GC-Bot: turns Slack mentions in one allowlisted
 * channel into categorized checklist items on a single rolling GitHub Issue.
 *
 * Flow:
 *   Slack Events API (app_mention)
 *     -> verify HMAC-SHA256 signature & single-channel allowlist
 *     -> return 200 OK immediately
 *     -> ctx.waitUntil():
 *          1. redact obvious PII/tokens deterministically
 *          2. summarize + classify [ops-check] vs [code] via Gemini REST API
 *          3. redact Gemini output again before any write
 *          4. append idempotent checkbox to the rolling GitHub Issue
 *          5. react + reply in the Slack thread
 *
 * Zero runtime dependencies: Web Crypto + fetch only.
 */

const SLACK_API_BASE = 'https://slack.com/api';
const GITHUB_API_BASE = 'https://api.github.com';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_SIGNATURE_AGE_SECONDS = 300;
const MAX_ISSUE_BODY_CHARS = 60000;
const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-flash-lite-latest';
const RETRYABLE_GEMINI_STATUSES = new Set([429, 503]);

const SYSTEM_PROMPT = [
  'You triage incoming Slack requests for Global G.L.O.W. tooling (Jotform attendance forms,',
  'master enrollment Google Sheet, and Salesforce sync).',
  'Classify each request as:',
  '- "ops-check": checking a Salesforce form/account, verifying a sync/roster status, answering a question, or a one-off admin lookup.',
  '- "code": a bug fix, script change, or feature request that likely needs a repo ticket and PR.',
  'PRIVACY RULE (CRITICAL): The organization works with minors. NEVER include any student/girl name,',
  'person name, email address, phone number, or personal identifier in summary or notes.',
  'Replace any person name with "[redacted]" and set contained_pii to true.',
  'Keep summary under 120 characters (imperative, actionable) and notes under 180 characters (optional context or where to look).',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    category: { type: 'STRING', enum: ['ops-check', 'code'] },
    area: { type: 'STRING', enum: ['salesforce', 'jotform', 'sheets', 'roster', 'other'] },
    summary: { type: 'STRING' },
    notes: { type: 'STRING' },
    contained_pii: { type: 'BOOLEAN' },
  },
  required: ['category', 'area', 'summary', 'notes', 'contained_pii'],
};

const VALID_CATEGORIES = new Set(['ops-check', 'code']);
const VALID_AREAS = new Set(['salesforce', 'jotform', 'sheets', 'roster', 'other']);

function getCrypto(deps) {
  return (deps && deps.crypto) || globalThis.crypto;
}

function getFetch(deps) {
  return (deps && deps.fetch) || globalThis.fetch;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Verify Slack's X-Slack-Signature (v0=<hmac-sha256>) with constant-time
 * crypto.subtle.verify and a 5-minute replay window.
 */
export async function verifySlackSignature({
  signingSecret,
  timestamp,
  signature,
  rawBody,
  nowMs = Date.now(),
  deps,
}) {
  if (!signingSecret || !timestamp || !signature || typeof rawBody !== 'string') {
    return false;
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(nowMs / 1000) - tsNum) > MAX_SIGNATURE_AGE_SECONDS) {
    return false;
  }
  if (!signature.startsWith('v0=')) {
    return false;
  }
  const sigBytes = hexToBytes(signature.slice(3));
  if (!sigBytes) {
    return false;
  }

  const cryptoObj = getCrypto(deps);
  const enc = new TextEncoder();
  const key = await cryptoObj.subtle.importKey(
    'raw',
    enc.encode(signingSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const baseString = `v0:${timestamp}:${rawBody}`;
  return cryptoObj.subtle.verify('HMAC', key, sigBytes, enc.encode(baseString));
}

/**
 * Strip Slack bot mention tokens and normalize whitespace.
 */
export function cleanMentionText(text) {
  return String(text || '')
    .replace(/<@[A-Z0-9]+>/g, '')
    .replace(/<mailto:[^|>]+(?:\|([^>]+))?>/g, '[redacted-email]')
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '$2 ($1)')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic redaction for emails, GLOW girl IDs, phone numbers, and common API tokens.
 * Runs both before sending text to Gemini and before writing to GitHub.
 */
export function redactSensitiveText(text) {
  let out = String(text || '');
  let redacted = false;
  const sub = (rx, replacement) => {
    const next = out.replace(rx, replacement);
    if (next !== out) {
      redacted = true;
      out = next;
    }
  };

  // Emails
  sub(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
  // GLOW girl IDs (same shape as scripts/check_secrets.py)
  sub(/(?<![A-Za-z0-9_-])[A-Z0-9]{2,8}-(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,12}-[0-9]{3}(?![A-Za-z0-9_-])/g, '[redacted-id]');
  // Common API keys / tokens
  sub(/\b(?:AIza[0-9A-Za-z_-]{35}|xox[a-zA-Z]-[0-9A-Za-z-]+|gh[pousr]_[0-9A-Za-z_]{20,}|github_pat_[0-9A-Za-z_]{20,})\b/g, '[redacted-token]');
  // Phone-like sequences (10-15 digits with optional country code / separators)
  sub(/(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)/g, '[redacted-phone]');

  return { text: out, redacted };
}

function sanitizeInlineMarkdown(text, maxLen) {
  const cleaned = String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function buildMarker(channel, ts) {
  return `<!-- slack:${channel}:${ts} -->`;
}

export function formatInboxLine({ dateUtc, category, area, summary, notes, permalink, channel, ts }) {
  const safeCat = VALID_CATEGORIES.has(category) ? category : 'ops-check';
  const safeArea = VALID_AREAS.has(area) ? area : 'other';
  const safeSummary = sanitizeInlineMarkdown(summary || 'Review Slack request', 120);
  const safeNotes = sanitizeInlineMarkdown(notes || '', 180);
  const notesPart = safeNotes ? ` — ${safeNotes}` : '';
  const linkPart = permalink ? ` ([Slack](${permalink}))` : '';
  return `- [ ] ${dateUtc} **[${safeCat}]** (${safeArea}) ${safeSummary}${notesPart}${linkPart} ${buildMarker(channel, ts)}`;
}

/**
 * Insert a checklist line into the rolling issue body under `## Open` (if present),
 * or append to the end. Returns { body, duplicate, overflow }.
 */
export function insertInboxLine(currentBody, line, marker, maxChars = MAX_ISSUE_BODY_CHARS) {
  const existing = String(currentBody || '');
  if (existing.includes(marker)) {
    return { body: existing, duplicate: true, overflow: false };
  }

  let next;
  const openHeading = /^## Open\s*$/m;
  const match = openHeading.exec(existing);
  if (match) {
    const afterHeading = match.index + match[0].length;
    const rest = existing.slice(afterHeading);
    const nextHeadingMatch = /\n##\s+/.exec(rest);
    if (nextHeadingMatch) {
      const insertAt = afterHeading + nextHeadingMatch.index;
      const before = existing.slice(0, insertAt).replace(/\s+$/, '');
      const after = existing.slice(insertAt).replace(/^\n+/, '\n\n');
      next = `${before}\n${line}${after}`;
    } else {
      const trimmed = existing.replace(/\s+$/, '');
      next = `${trimmed}\n${line}\n`;
    }
  } else if (!existing.trim()) {
    next = `## Open\n\n${line}\n`;
  } else {
    next = `${existing.replace(/\s+$/, '')}\n${line}\n`;
  }

  if (next.length > maxChars) {
    return { body: existing, duplicate: false, overflow: true };
  }
  return { body: next, duplicate: false, overflow: false };
}

export function buildFallbackPermalink(workspaceUrl, channel, ts) {
  if (!workspaceUrl || !channel || !ts) return '';
  const base = workspaceUrl.replace(/\/+$/, '');
  const compactTs = String(ts).replace('.', '');
  return `${base}/archives/${channel}/p${compactTs}`;
}

async function slackApi(method, env, params, deps, { httpMethod = 'POST' } = {}) {
  const fetchFn = getFetch(deps);
  if (httpMethod === 'GET') {
    const qs = new URLSearchParams(params).toString();
    const res = await fetchFn(`${SLACK_API_BASE}/${method}?${qs}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}` },
    });
    return res.json();
  }
  const res = await fetchFn(`${SLACK_API_BASE}/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.SLACK_BOT_TOKEN}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(params),
  });
  return res.json();
}

async function fetchThreadContext(event, env, deps) {
  if (!event.thread_ts || event.thread_ts === event.ts) {
    return '';
  }
  try {
    const data = await slackApi(
      'conversations.replies',
      env,
      { channel: event.channel, ts: event.thread_ts, limit: '6' },
      deps,
      { httpMethod: 'GET' },
    );
    if (!data || !data.ok || !Array.isArray(data.messages)) {
      return '';
    }
    const prior = data.messages
      .filter((m) => m.ts !== event.ts && !m.bot_id && m.text)
      .slice(-5)
      .map((m) => cleanMentionText(m.text))
      .filter(Boolean);
    return prior.join('\n');
  } catch {
    return '';
  }
}

async function fetchPermalink(event, env, deps) {
  try {
    const data = await slackApi(
      'chat.getPermalink',
      env,
      { channel: event.channel, message_ts: event.ts },
      deps,
      { httpMethod: 'GET' },
    );
    if (data && data.ok && data.permalink) {
      return data.permalink;
    }
  } catch {
    // fall through to deterministic fallback
  }
  return buildFallbackPermalink(env.SLACK_WORKSPACE_URL, event.channel, event.ts);
}

async function callGeminiModel(model, redactedPrompt, env, deps) {
  const fetchFn = getFetch(deps);
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;

  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': env.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: redactedPrompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 200);
    const err = new Error(`Gemini API ${res.status} (${model})${errText ? `: ${errText}` : ''}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawJson) {
    throw new Error(`Gemini (${model}) returned empty content`);
  }
  const parsed = JSON.parse(rawJson);
  return {
    category: VALID_CATEGORIES.has(parsed.category) ? parsed.category : 'ops-check',
    area: VALID_AREAS.has(parsed.area) ? parsed.area : 'other',
    summary: String(parsed.summary || '').trim(),
    notes: String(parsed.notes || '').trim(),
    contained_pii: Boolean(parsed.contained_pii),
  };
}

export async function classifyWithGemini(redactedPrompt, env, deps) {
  const primary = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const fallback = env.GEMINI_FALLBACK_MODEL !== undefined
    ? env.GEMINI_FALLBACK_MODEL
    : DEFAULT_GEMINI_FALLBACK_MODEL;

  try {
    return await callGeminiModel(primary, redactedPrompt, env, deps);
  } catch (err) {
    if (fallback && fallback !== primary && RETRYABLE_GEMINI_STATUSES.has(err?.status)) {
      console.warn(`Primary Gemini model returned ${err.status}, falling back to ${fallback}`);
      return callGeminiModel(fallback, redactedPrompt, env, deps);
    }
    throw err;
  }
}

function githubHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'gc-bot-slack-inbox',
    'Content-Type': 'application/json',
  };
}

export async function appendToGithubIssue({ env, line, marker, deps }) {
  const fetchFn = getFetch(deps);
  const issueUrl = `${GITHUB_API_BASE}/repos/${env.GITHUB_REPO}/issues/${env.GITHUB_ISSUE_NUMBER}`;

  const getRes = await fetchFn(issueUrl, {
    method: 'GET',
    headers: githubHeaders(env),
  });
  if (!getRes.ok) {
    throw new Error(`GitHub GET issue ${getRes.status}`);
  }
  const issue = await getRes.json();
  const result = insertInboxLine(issue.body || '', line, marker);
  if (result.duplicate) {
    return { htmlUrl: issue.html_url, duplicate: true, mode: 'noop' };
  }

  if (result.overflow) {
    const commentRes = await fetchFn(`${issueUrl}/comments`, {
      method: 'POST',
      headers: githubHeaders(env),
      body: JSON.stringify({ body: line }),
    });
    if (!commentRes.ok) {
      throw new Error(`GitHub POST comment ${commentRes.status}`);
    }
    const comment = await commentRes.json();
    return { htmlUrl: comment.html_url || issue.html_url, duplicate: false, mode: 'comment' };
  }

  const patchRes = await fetchFn(issueUrl, {
    method: 'PATCH',
    headers: githubHeaders(env),
    body: JSON.stringify({ body: result.body }),
  });
  if (!patchRes.ok) {
    throw new Error(`GitHub PATCH issue ${patchRes.status}`);
  }
  const updated = await patchRes.json();
  return { htmlUrl: updated.html_url || issue.html_url, duplicate: false, mode: 'body' };
}

export async function handleMention(payload, env, deps = {}) {
  const event = payload.event;
  const threadTs = event.thread_ts || event.ts;
  const nowDate = (deps.now ? new Date(deps.now()) : new Date()).toISOString().slice(0, 10);

  const rawText = cleanMentionText(event.text);
  if (!rawText) {
    await slackApi('chat.postMessage', env, {
      channel: event.channel,
      thread_ts: threadTs,
      text: 'Mention me with a short description of what to check or update (club/region only, no student names).',
    }, deps);
    return { status: 'empty' };
  }

  const [threadContext, permalink] = await Promise.all([
    fetchThreadContext(event, env, deps),
    fetchPermalink(event, env, deps),
  ]);

  const combinedInput = threadContext
    ? `Thread context:\n${threadContext}\n\nLatest mention:\n${rawText}`
    : rawText;
  const preRedacted = redactSensitiveText(combinedInput);

  let triage;
  try {
    triage = await classifyWithGemini(preRedacted.text, env, deps);
  } catch (err) {
    console.error('Gemini triage failed, using fallback:', err?.message || err);
    triage = {
      category: 'ops-check',
      area: 'other',
      summary: sanitizeInlineMarkdown(redactSensitiveText(rawText).text, 120),
      notes: 'Auto-logged without Gemini summary',
      contained_pii: false,
    };
  }

  // Second deterministic redaction pass on model output before writing to GitHub
  const summaryRedacted = redactSensitiveText(triage.summary || rawText);
  const notesRedacted = redactSensitiveText(triage.notes || '');
  const piiDetected = preRedacted.redacted || summaryRedacted.redacted || notesRedacted.redacted || triage.contained_pii;

  const marker = buildMarker(event.channel, event.ts);
  const line = formatInboxLine({
    dateUtc: nowDate,
    category: triage.category,
    area: triage.area,
    summary: summaryRedacted.text,
    notes: notesRedacted.text,
    permalink,
    channel: event.channel,
    ts: event.ts,
  });

  try {
    const ghResult = await appendToGithubIssue({ env, line, marker, deps });
    if (ghResult.duplicate) {
      return { status: 'duplicate' };
    }

    const replyLines = [
      `Logged as *[${triage.category}]* (${triage.area}): ${sanitizeInlineMarkdown(summaryRedacted.text, 120)}`,
      ghResult.htmlUrl ? `<${ghResult.htmlUrl}|View Slack Inbox>` : '',
      piiDetected
        ? '_Note: I scrubbed what looked like a name or personal contact info — please use club + region only in this channel._'
        : '',
    ].filter(Boolean);

    await Promise.allSettled([
      slackApi('reactions.add', env, {
        channel: event.channel,
        timestamp: event.ts,
        name: 'white_check_mark',
      }, deps),
      slackApi('chat.postMessage', env, {
        channel: event.channel,
        thread_ts: threadTs,
        text: replyLines.join('\n'),
        unfurl_links: false,
        unfurl_media: false,
      }, deps),
    ]);

    return { status: 'logged', category: triage.category, area: triage.area, mode: ghResult.mode };
  } catch (err) {
    console.error('Failed to update GitHub issue:', err?.message || err);
    await slackApi('chat.postMessage', env, {
      channel: event.channel,
      thread_ts: threadTs,
      text: 'Could not log that request to the GitHub inbox right now — please flag Ryan directly.',
    }, deps).catch(() => {});
    return { status: 'error' };
  }
}

export function createWorker(deps = {}) {
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/health') {
        return new Response('ok', { status: 200 });
      }
      if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405 });
      }

      const rawBody = await request.text();
      const valid = await verifySlackSignature({
        signingSecret: env.SLACK_SIGNING_SECRET,
        timestamp: request.headers.get('X-Slack-Request-Timestamp'),
        signature: request.headers.get('X-Slack-Signature'),
        rawBody,
        nowMs: deps.now ? deps.now() : Date.now(),
        deps,
      });
      if (!valid) {
        return new Response('Invalid signature', { status: 401 });
      }

      // Slack retries if an earlier ack was slow; ignore retries to avoid duplicate calls.
      if (request.headers.get('X-Slack-Retry-Num')) {
        return new Response('ok', { status: 200 });
      }

      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return new Response('Invalid JSON', { status: 400 });
      }

      if (payload.type === 'url_verification') {
        return new Response(JSON.stringify({ challenge: payload.challenge }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (payload.type !== 'event_callback') {
        return new Response('ok', { status: 200 });
      }

      const event = payload.event;
      if (
        !event ||
        event.type !== 'app_mention' ||
        event.bot_id ||
        event.subtype === 'bot_message' ||
        !env.ALLOWED_CHANNEL_ID ||
        event.channel !== env.ALLOWED_CHANNEL_ID
      ) {
        return new Response('ok', { status: 200 });
      }

      if (!env.GITHUB_REPO || !env.GITHUB_ISSUE_NUMBER) {
        console.error('Worker misconfigured: GITHUB_REPO or GITHUB_ISSUE_NUMBER is empty');
        return new Response('ok', { status: 200 });
      }

      const work = handleMention(payload, env, deps);
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(work);
      } else {
        await work;
      }
      return new Response('ok', { status: 200 });
    },
  };
}

export default createWorker();
