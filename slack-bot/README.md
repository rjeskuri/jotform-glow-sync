# `@GC-Bot` Slack Inbox Worker

A zero-dependency Cloudflare Worker (free tier) that listens for `@GC-Bot` mentions in **one** allowlisted Slack channel, uses Gemini to split/classify requests (`[ops-check]` vs `[code]`) and scrub PII, posts the full redacted request details as a comment on a single rolling **Slack Inbox** GitHub Issue, and appends one checkbox per item under `## Open` linking to that comment.

## Privacy note

- While the target repository is public, anything written to a GitHub Issue is public. Pin a channel rule: **club and region only, no student names**.
- The Worker runs deterministic redaction (emails, GLOW girl IDs, phone numbers, tokens) both before calling Gemini and before writing to GitHub, and instructs Gemini to replace any person's name with `[redacted]`.
- Use a **paid** Gemini API key (Google AI Studio paid tier or Vertex AI) so prompts are not used for model training.
- When you are ready to move the inbox to a private repo (or flip `jotform-glow-sync` private), update `GITHUB_REPO` and `GITHUB_ISSUE_NUMBER` in `wrangler.toml` and redeploy.

## 1. Create the rolling GitHub Issue

Create one issue in your target repo with **no `status:*` label** (so the harness work loop ignores it), e.g.:

- Title: `Slack Inbox (@GC-Bot)`
- Body:
  ```markdown
  Incoming requests from `@GC-Bot`. Check off quick ops lookups here; promote code changes to a real ticket when needed.

  ## Open
  ```

Note the issue number (e.g. `302`).

## 2. Create a fine-grained GitHub token

In GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**:
- Repository access: **Only select repositories** → `jotform-glow-sync` (or your private inbox repo)
- Permissions: **Issues: Read and write** (nothing else)

## 3. Create the Slack App (`GC-Bot`)

1. Go to `https://api.slack.com/apps` → **Create New App** → **From scratch**.
2. **OAuth & Permissions → Bot Token Scopes:**
   - Required: `app_mentions:read`, `chat:write`, `reactions:write`
   - Optional (recommended): `channels:history` (or `groups:history` for a private channel) so mentions inside a thread include recent thread context, and `channels:read` / `groups:read` for `chat.getPermalink`
3. Install the app to your workspace and copy:
   - **Bot User OAuth Token** (`xoxb-...`)
   - **Signing Secret** (under **Basic Information → App Credentials**)
4. Invite `@GC-Bot` to the **one** target channel (`/invite @GC-Bot`) and copy that channel's ID (click channel name → bottom of modal, starts with `C`).

## 4. Configure and deploy the Cloudflare Worker

Edit `slack-bot/wrangler.toml` and set `GITHUB_ISSUE_NUMBER` and `ALLOWED_CHANNEL_ID` (and optionally `SLACK_WORKSPACE_URL`).

Then from `slack-bot/`:

```bash
npx wrangler login
npx wrangler secret put SLACK_SIGNING_SECRET
npx wrangler secret put SLACK_BOT_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GITHUB_TOKEN
npx wrangler deploy
```

Copy the deployed `https://gc-bot-slack-inbox.<subdomain>.workers.dev` URL.

## 5. Enable Slack Event Subscriptions

Back in `api.slack.com/apps` → **Event Subscriptions**:
1. Toggle **Enable Events** on.
2. Set **Request URL** to your Worker URL (`https://gc-bot-slack-inbox.<subdomain>.workers.dev`). Slack will send a `url_verification` challenge and show **Verified**.
3. Under **Subscribe to bot events**, add `app_mention`.
4. Click **Save Changes**.

Test by posting `@GC-Bot please check the Africa Salesforce form` in the allowlisted channel.
