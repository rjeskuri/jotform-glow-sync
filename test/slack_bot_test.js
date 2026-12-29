#!/usr/bin/env node
/**
 * Offline tests for slack-bot/src/worker.mjs (@GC-Bot Cloudflare Worker).
 * Exercises signature verification, channel allowlisting, PII redaction,
 * multi-item splitting, full detail comments, checklist updates, idempotency,
 * 503 model failover, overflow handling, and fallback behavior using mocked fetch().
 */
const nodeCrypto = require('node:crypto');
const { check, finish } = require('./helpers/js/check');

const webCrypto = globalThis.crypto && globalThis.crypto.subtle
  ? globalThis.crypto
  : nodeCrypto.webcrypto;

function signSlack(secret, timestamp, rawBody) {
  const hmac = nodeCrypto
    .createHmac('sha256', secret)
    .update(`v0:${timestamp}:${rawBody}`)
    .digest('hex');
  return `v0=${hmac}`;
}

function makeRequest(url, bodyObj, { secret, timestamp, retryNum, method = 'POST' } = {}) {
  const rawBody = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  const headers = { 'Content-Type': 'application/json' };
  if (timestamp !== undefined) headers['X-Slack-Request-Timestamp'] = String(timestamp);
  if (secret && timestamp !== undefined) {
    headers['X-Slack-Signature'] = signSlack(secret, timestamp, rawBody);
  }
  if (retryNum !== undefined) headers['X-Slack-Retry-Num'] = String(retryNum);
  return new Request(url, { method, headers, body: method === 'GET' ? undefined : rawBody });
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

(async () => {
  const mod = await import('../slack-bot/src/worker.mjs');
  const NOW_MS = Date.UTC(2026, 11, 29, 13, 0, 0);
  const NOW_SEC = Math.floor(NOW_MS / 1000);
  const SIGNING_KEY = 'fixture-hmac-key-01';

  const baseEnv = {
    SLACK_SIGNING_SECRET: SIGNING_KEY,
    SLACK_BOT_TOKEN: 'fixture-bot-token',
    GEMINI_API_KEY: 'fixture-gemini-key',
    GEMINI_MODEL: 'gemini-flash-lite-latest',
    GEMINI_FALLBACK_MODEL: 'gemini-flash-latest',
    GITHUB_TOKEN: 'fixture-gh-token',
    GITHUB_REPO: 'example-org/jotform-glow-sync',
    GITHUB_ISSUE_NUMBER: '304',
    ALLOWED_CHANNEL_ID: 'C0ALLOWED01',
    SLACK_WORKSPACE_URL: 'https://example-team.slack.com',
  };

  // 1. Signature verification
  const bodyStr = JSON.stringify({ type: 'url_verification', challenge: 'abc123' });
  const goodSig = signSlack(SIGNING_KEY, NOW_SEC, bodyStr);
  check('valid Slack signature passes', await mod.verifySlackSignature({
    signingSecret: SIGNING_KEY,
    timestamp: String(NOW_SEC),
    signature: goodSig,
    rawBody: bodyStr,
    nowMs: NOW_MS,
    deps: { crypto: webCrypto },
  }));
  check('tampered body fails signature check', !(await mod.verifySlackSignature({
    signingSecret: SIGNING_KEY,
    timestamp: String(NOW_SEC),
    signature: goodSig,
    rawBody: bodyStr + ' ',
    nowMs: NOW_MS,
    deps: { crypto: webCrypto },
  })));
  check('stale timestamp (>5 min) fails replay guard', !(await mod.verifySlackSignature({
    signingSecret: SIGNING_KEY,
    timestamp: String(NOW_SEC - 301),
    signature: signSlack(SIGNING_KEY, NOW_SEC - 301, bodyStr),
    rawBody: bodyStr,
    nowMs: NOW_MS,
    deps: { crypto: webCrypto },
  })));

  // 2. Mention cleanup & PII redaction
  check('cleanMentionText strips bot mention and slack links',
        mod.cleanMentionText('<@U0BOT123>  check <https://example.org/f|the form>  now') ===
        'check the form (https://example.org/f) now');
  check('cleanMentionText preserves line breaks when requested',
        mod.cleanMentionText('<@U0BOT123> Line 1\n\nLine 2', { preserveNewlines: true }) === 'Line 1\n\nLine 2');

  const fakeGoogleKey = 'AIza' + 'A'.repeat(35);
  const samplePii = `Check DEMOCLUB-SAMPLE-001 and staff@example.org or 555-234-5678 with ${fakeGoogleKey}`;
  const red = mod.redactSensitiveText(samplePii);
  check('redactSensitiveText flags and removes girl ID, email, phone, and API key',
        red.redacted === true &&
        !red.text.includes('DEMOCLUB-SAMPLE-001') &&
        !red.text.includes('staff@example.org') &&
        !red.text.includes('555-234-5678') &&
        !red.text.includes(fakeGoogleKey) &&
        red.text.includes('[redacted-id]') &&
        red.text.includes('[redacted-email]') &&
        red.text.includes('[redacted-phone]') &&
        red.text.includes('[redacted-token]'),
        red.text);

  // 3. Issue body insertion, deduplication, overflow
  const marker1 = mod.buildMarker('C0ALLOWED01', '1735477200.000100');
  const line1 = mod.formatInboxLine({
    dateUtc: '2026-12-29',
    category: 'ops-check',
    area: 'salesforce',
    summary: 'Check Africa Salesforce form mapping',
    commentUrl: 'https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-10',
    permalink: 'https://example-team.slack.com/archives/C0ALLOWED01/p1735477200000100',
    channel: 'C0ALLOWED01',
    ts: '1735477200.000100',
  });
  const bodyWithSections = 'Intro text\n\n## Open\n\n- [ ] existing item\n\n## Done\n\n- [x] old item\n';
  const inserted = mod.insertInboxLine(bodyWithSections, line1, marker1);
  check('insertInboxLine inserts under ## Open above ## Done with details + Slack links',
        !inserted.duplicate && !inserted.overflow &&
        inserted.body.includes('([details](https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-10) · [Slack](https://example-team.slack.com/archives/C0ALLOWED01/p1735477200000100))') &&
        inserted.body.indexOf(line1) > inserted.body.indexOf('## Open') &&
        inserted.body.indexOf(line1) < inserted.body.indexOf('## Done'),
        inserted.body);
  const dup = mod.insertInboxLine(inserted.body, line1, marker1);
  check('insertInboxLine detects duplicate marker', dup.duplicate === true && dup.body === inserted.body);
  const overflow = mod.insertInboxLine('## Open\n\n' + 'x'.repeat(60000), line1, marker1, 60000);
  check('insertInboxLine signals overflow when over max size', overflow.overflow === true);

  // 4. Worker HTTP routing, challenge, retries, and channel allowlist
  const calls = [];
  const noopWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      return jsonResponse({ ok: true });
    },
  });

  const healthRes = await noopWorker.fetch(new Request('https://worker.example.org/health', { method: 'GET' }), baseEnv);
  check('GET /health returns 200', healthRes.status === 200);

  const badMethod = await noopWorker.fetch(new Request('https://worker.example.org/', { method: 'PUT' }), baseEnv);
  check('non-POST returns 405', badMethod.status === 405);

  const unsignedChallenge = await noopWorker.fetch(
    makeRequest('https://worker.example.org/', { type: 'url_verification', challenge: 'xyz' }),
    baseEnv,
  );
  check('unsigned url_verification returns 401', unsignedChallenge.status === 401);

  const signedChallenge = await noopWorker.fetch(
    makeRequest('https://worker.example.org/', { type: 'url_verification', challenge: 'xyz' }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('signed url_verification returns challenge JSON',
        signedChallenge.status === 200 && (await signedChallenge.json()).challenge === 'xyz');

  const retryRes = await noopWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1.1', text: '<@U1> hi' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC, retryNum: 1 }),
    baseEnv,
  );
  check('Slack retry header returns 200 without invoking external APIs',
        retryRes.status === 200 && calls.length === 0);

  const wrongChannelRes = await noopWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0OTHER9999', ts: '1.2', text: '<@U1> hi' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('other channel is ignored', wrongChannelRes.status === 200 && calls.length === 0);

  const emptyAllowRes = await noopWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1.3', text: '<@U1> hi' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    { ...baseEnv, ALLOWED_CHANNEL_ID: '' },
  );
  check('empty ALLOWED_CHANNEL_ID fails closed', emptyAllowRes.status === 200 && calls.length === 0);

  // 5. Full end-to-end multi-item mention flow:
  //    thread context -> Gemini (2 items + redacted_full_text) -> GitHub detail comment -> GitHub PATCH -> Slack reply + reaction
  const e2eCalls = [];
  let issueBody = '## Open\n\n- [ ] earlier item\n';
  let postedCommentBody = '';
  const e2eWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts = {}) => {
      e2eCalls.push({ url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
      if (url.includes('conversations.replies')) {
        return jsonResponse({
          ok: true,
          messages: [
            { ts: '1735477100.000010', text: 'Seeing a mismatch on the Kenya Salesforce form for staff@example.org' },
            { ts: '1735477200.000200', text: '<@U0BOT123> 1) check Kenya SF form\n2) add validation for blank regions' },
          ],
        });
      }
      if (url.includes('chat.getPermalink')) {
        return jsonResponse({ ok: true, permalink: 'https://example-team.slack.com/archives/C0ALLOWED01/p1735477200000200' });
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return jsonResponse({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  items: [
                    {
                      category: 'ops-check',
                      area: 'salesforce',
                      summary: 'Check Kenya Salesforce form mismatch',
                      details: 'Inspect field mapping for the Kenya form and verify November submissions.',
                    },
                    {
                      category: 'code',
                      area: 'roster',
                      summary: 'Add validation for blank regions',
                      details: 'Flag blank regions early before sync runs.',
                    },
                  ],
                  redacted_full_text: 'Thread context:\nSeeing a mismatch on the Kenya Salesforce form for [redacted-email]\n\nLatest mention:\n1) check Kenya SF form\n2) add validation for blank regions',
                  contained_pii: true,
                }),
              }],
            },
          }],
        });
      }
      if (url.endsWith('/issues/304') && (opts.method || 'GET') === 'GET') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: issueBody });
      }
      if (url.endsWith('/issues/304/comments') && opts.method === 'POST') {
        postedCommentBody = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-42' });
      }
      if (url.endsWith('/issues/304') && opts.method === 'PATCH') {
        issueBody = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: issueBody });
      }
      return jsonResponse({ ok: true });
    },
  });

  const waitPromises = [];
  const mentionRes = await e2eWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: {
        type: 'app_mention',
        channel: 'C0ALLOWED01',
        ts: '1735477200.000200',
        thread_ts: '1735477100.000010',
        text: '<@U0BOT123> 1) check Kenya SF form\n2) add validation for blank regions',
      },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
    { waitUntil: (p) => waitPromises.push(p) },
  );
  check('mention returns immediate 200 and schedules waitUntil work',
        mentionRes.status === 200 && waitPromises.length === 1);
  await Promise.all(waitPromises);

  const geminiCall = e2eCalls.find((c) => c.url.includes('generativelanguage.googleapis.com'));
  check('Gemini receives API key via header, never query string',
        Boolean(geminiCall) &&
        !geminiCall.url.includes('key=') &&
        geminiCall.headers['x-goog-api-key'] === 'fixture-gemini-key');
  check('email from thread context was redacted before reaching Gemini',
        Boolean(geminiCall) &&
        !geminiCall.body.includes('staff@example.org') &&
        geminiCall.body.includes('[redacted-email]'));

  check('detail comment includes structured items and collapsible full redacted text',
        postedCommentBody.includes('**[ops-check]** (salesforce) Check Kenya Salesforce form mismatch') &&
        postedCommentBody.includes('**[code]** (roster) Add validation for blank regions') &&
        postedCommentBody.includes('<summary>Full redacted Slack text</summary>') &&
        postedCommentBody.includes('> 1) check Kenya SF form') &&
        !postedCommentBody.includes('staff@example.org'),
        postedCommentBody);

  check('GitHub issue body splits multi-item mention into 2 checkboxes linked to detail comment',
        issueBody.includes('- [ ] 2026-12-29 **[ops-check]** (salesforce) Check Kenya Salesforce form mismatch ([details](https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-42) · [Slack](https://example-team.slack.com/archives/C0ALLOWED01/p1735477200000200)) <!-- slack:C0ALLOWED01:1735477200.000200 -->') &&
        issueBody.includes('- [ ] 2026-12-29 **[code]** (roster) Add validation for blank regions ([details](https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-42) · [Slack](https://example-team.slack.com/archives/C0ALLOWED01/p1735477200000200)) <!-- slack:C0ALLOWED01:1735477200.000200:2 -->'),
        issueBody);

  const slackReply = e2eCalls.find((c) => c.url.includes('chat.postMessage'));
  const slackReact = e2eCalls.find((c) => c.url.includes('reactions.add'));
  check('Slack receives checkmark reaction and multi-item reply linking to detail comment',
        Boolean(slackReact) &&
        Boolean(slackReply) &&
        JSON.parse(slackReply.body).thread_ts === '1735477100.000010' &&
        JSON.parse(slackReply.body).text.includes('Logged 2 items:') &&
        JSON.parse(slackReply.body).text.includes('issues/304#issuecomment-42') &&
        JSON.parse(slackReply.body).text.includes('club + region only'));

  // 6. Duplicate mention does not post a second comment or PATCH
  const dupCalls = [];
  const dupWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts = {}) => {
      dupCalls.push({ url, method: opts.method || 'GET' });
      if (url.includes('chat.getPermalink')) return jsonResponse({ ok: true, permalink: 'https://example-team.slack.com/archives/C0ALLOWED01/p1' });
      if (url.includes('generativelanguage.googleapis.com')) {
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [{ category: 'ops-check', area: 'other', summary: 'Dup', details: '' }], redacted_full_text: 'Dup', contained_pii: false }) }] } }],
        });
      }
      if (url.endsWith('/issues/304') && (opts.method || 'GET') === 'GET') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: issueBody });
      }
      return jsonResponse({ ok: true });
    },
  });
  await dupWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1735477200.000200', text: '<@U0BOT123> dup' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('duplicate marker skips posting a comment and skips PATCH',
        !dupCalls.some((c) => c.url.endsWith('/comments')) &&
        !dupCalls.some((c) => c.method === 'PATCH'));

  // 7. Gemini failure falls back to deterministic [ops-check] + redacted full text comment
  let fallbackBody = '## Open\n';
  let fallbackComment = '';
  const fallbackWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts = {}) => {
      if (url.includes('chat.getPermalink')) return jsonResponse({ ok: false, error: 'missing_scope' });
      if (url.includes('generativelanguage.googleapis.com')) return new Response('err', { status: 500 });
      if (url.endsWith('/issues/304') && (opts.method || 'GET') === 'GET') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: fallbackBody });
      }
      if (url.endsWith('/issues/304/comments') && opts.method === 'POST') {
        fallbackComment = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-50' });
      }
      if (url.endsWith('/issues/304') && opts.method === 'PATCH') {
        fallbackBody = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: fallbackBody });
      }
      return jsonResponse({ ok: true });
    },
  });
  await fallbackWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1735477300.000300', text: '<@U0BOT123> Look at DEMOCLUB-SAMPLE-001 form\nSecond line with details' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('Gemini 500 falls back to redacted ops-check item and preserves full redacted text in comment',
        fallbackBody.includes('**[ops-check]** (other) Look at (redacted-id) form Second line with details') &&
        !fallbackBody.includes('DEMOCLUB-SAMPLE-001') &&
        fallbackComment.includes('> Look at [redacted-id] form') &&
        fallbackComment.includes('> Second line with details') &&
        fallbackComment.includes('Gemini triage was unavailable'),
        fallbackComment);

  // 8. Gemini 503 automatically falls back to GEMINI_FALLBACK_MODEL
  const modelUrls = [];
  let retryBody = '## Open\n';
  const retryWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts = {}) => {
      if (url.includes('chat.getPermalink')) return jsonResponse({ ok: true, permalink: 'https://example-team.slack.com/archives/C0ALLOWED01/p2' });
      if (url.includes('generativelanguage.googleapis.com')) {
        modelUrls.push(url);
        if (url.includes('gemini-flash-lite-latest:')) {
          return new Response('high demand', { status: 503 });
        }
        return jsonResponse({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  items: [{
                    category: 'ops-check',
                    area: 'salesforce',
                    summary: 'Review November Salesforce attendance totals',
                    details: 'Check monthly totals report.',
                  }],
                  redacted_full_text: 'review november salesforce attendance',
                  contained_pii: false,
                }),
              }],
            },
          }],
        });
      }
      if (url.endsWith('/issues/304') && (opts.method || 'GET') === 'GET') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: retryBody });
      }
      if (url.endsWith('/issues/304/comments') && opts.method === 'POST') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-51' });
      }
      if (url.endsWith('/issues/304') && opts.method === 'PATCH') {
        retryBody = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: retryBody });
      }
      return jsonResponse({ ok: true });
    },
  });
  await retryWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1735477350.000350', text: '<@U0BOT123> review november salesforce attendance' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('Gemini 503 retries against GEMINI_FALLBACK_MODEL and summarizes cleanly',
        modelUrls.length === 2 &&
        modelUrls[0].includes('gemini-flash-lite-latest:') &&
        modelUrls[1].includes('gemini-flash-latest:') &&
        retryBody.includes('**[ops-check]** (salesforce) Review November Salesforce attendance totals'),
        retryBody);

  // 9. Overflow still keeps the posted detail comment without PATCHing the oversized body
  let overflowComment = '';
  let overflowPatched = false;
  const overflowWorker = mod.createWorker({
    crypto: webCrypto,
    now: () => NOW_MS,
    fetch: async (url, opts = {}) => {
      if (url.includes('chat.getPermalink')) return jsonResponse({ ok: true, permalink: 'https://example-team.slack.com/archives/C0ALLOWED01/p1' });
      if (url.includes('generativelanguage.googleapis.com')) {
        return jsonResponse({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  items: [{
                    category: 'code',
                    area: 'jotform',
                    summary: 'Fix translation merge edge case',
                    details: 'Preserve base and en keys.',
                  }],
                  redacted_full_text: 'fix translation merge',
                  contained_pii: false,
                }),
              }],
            },
          }],
        });
      }
      if (url.endsWith('/issues/304') && (opts.method || 'GET') === 'GET') {
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304', body: '## Open\n\n' + 'a'.repeat(60000) });
      }
      if (url.endsWith('/issues/304/comments') && opts.method === 'POST') {
        overflowComment = JSON.parse(opts.body).body;
        return jsonResponse({ html_url: 'https://github.com/example-org/jotform-glow-sync/issues/304#issuecomment-99' });
      }
      if (url.endsWith('/issues/304') && opts.method === 'PATCH') {
        overflowPatched = true;
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: true });
    },
  });
  await overflowWorker.fetch(
    makeRequest('https://worker.example.org/', {
      type: 'event_callback',
      event: { type: 'app_mention', channel: 'C0ALLOWED01', ts: '1735477400.000400', text: '<@U0BOT123> fix translation merge' },
    }, { secret: SIGNING_KEY, timestamp: NOW_SEC }),
    baseEnv,
  );
  check('oversized issue body keeps detail comment and skips body PATCH',
        !overflowPatched &&
        overflowComment.includes('**[code]** (jotform) Fix translation merge edge case'),
        overflowComment);

  finish();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
