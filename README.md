# XenForo AI Chat Page

A React 19 and TypeScript chat interface for XenForo-based sites. It provides
a streaming AI chat page that runs standalone at `/chatpage/` and embedded in a
XenForo page, with conversation history, attachments, sharing, feedback,
text-to-speech and an editable AI forum-post writer.

Starters leave the composer intact. Windows error codes and KB numbers can
trigger optional hints in the browser. **Write a support post** opens an
editor and starts an AI request when there are usable notes. It draws from
the current draft and short messages you wrote in this chat, including the
opening issue and recent corrections. It excludes files, assistant replies
and long logs. Known sensitive patterns are masked locally. Check for private
details before choosing the action and before copying the result.

With an empty chat, describe the issue in the editor first. You can stop
generation, edit locally if the service is unavailable, compare a late
suggestion with your edits, or request a rewrite. Each generation counts
toward AI usage. Nothing is posted automatically or added to chat history.

## Forum briefing

On compatible hosts, eligible members can open **Briefing** directly under
**New chat** in the AI sidebar. The page at `/ai/briefing/` keeps chat history
and unsent chat text in place. Use **Back to chat** or browser history to
return. The forum host must serve the same AI shell at the protected URL.
Opening a bookmark or reloading shows recent highlights without spending AI
usage. Choose **Create briefing** to request a new summary there.

Questions such as “Who replied to my post about Bluetooth?” and “What did I
miss this week?” open the appropriate view locally, without adding an
assistant turn. Results and public posting approvals stay out of transcripts,
conversation sharing, exports and persistent browser storage.

Choose **Why these posts?** or ask “What are you showing me exactly?” inside
Briefing for a local explanation of the selection. In chat, “What are my
forum interests?” opens that explanation. Neither question uses a chat turn.

The forum suggests technical topics from public discussions you watch, posts
from the last 60 days and discussions marked read in the last 14 days. One read
alone is insufficient. In **Interests**, follow or mute a suggestion, or switch
automatic suggestions off. Save to apply the changes. Suggestions are
recomputed without saving an inferred profile.

TypeSafe Jev can classify a shared sample of recent public topics. Member
identities, personal selections and reading records stay out of the ranking
request. Local ranking remains available when the scorer is offline. The
initial summary uses up to three discussions and six useful posts. Direct
interactions take priority. Social sections and short reactions are omitted
from the automatic digest. Direct reply searches are still available.

On hosts with the new reader, **Windows News** and **Tutorials** start on.
**Security alerts** start off. Each has its own switch in **Interests**.
If you had a combined setting, the reader keeps your choice for all three.
Choose **Turn on news and tutorials** to add those two sources, or **Keep off**
to dismiss the offer. Changing sources does not spend another AI request.

- The reader pairs a discussion with a relevant article or guide. Open the
  byline or a supporting link to see the exact passage, date and original
  post. Older tutorials appear as references. **Compare evidence** keeps
  member reports, AI replies and published articles distinct.
- **Compare builds** checks a Windows version, build or KB you enter against
  the release catalog. A match cannot tell whether your device has the
  update installed. **Ask about this** narrows the question to one story.
  **Continue in chat** previews the public context before opening an unsent
  draft. Nothing is sent to chat until you choose to send it.
- The bookmark saves a link. **More story actions** includes following a
  discussion or issue, feedback, dismissal and fewer stories on a topic.
  **Saved** and **Following** show current public sources. The reader
  checks for changes on your next visit and collapses repeated stories.
  It keeps its own viewing history for up to 60 days. Saved links and
  follows expire after a year. Choose **Clear briefing data** in either
  view to remove them and your visit history. Topic settings stay in place.
- **Listen** plays a short recap using your speech allowance. **Research in
  depth** compares only the selected public passages and costs one AI
  request when started. Both offer a stop control. Neither runs in the
  background on a schedule.

- Choosing **Briefing** in the sidebar starts the first AI briefing immediately when
  there are eligible public posts. The screen shows recent highlights while
  it loads. With no personal updates it labels a selection from public
  discussions. Opening the same evidence again in that chat session reuses
  the answer after checking permissions. Ask a follow-up or choose **Focus on
  one thread** to narrow the scope. Each new generation counts toward AI usage. The model compares
  up to six public excerpts, combines related reports and cites the posts
  behind each finding. A follow-up can become a draft reply in its original
  thread. Only that discussion contributes context to the reply. You can also
  provide your own facts before asking for a draft.
- **Sources** groups posts and distinguishes quotes, mentions and other
  activity. Change the focus to **Replies to me** or **Unanswered** or select
  one discussion. Checking sources works without AI and leaves alerts unread.
- The lead shows how the discussion relates to you. The browser adds the
  greeting, author names and timestamps. Each headline belongs to its cited
  posts. Comparisons can show excerpts side by side with their authors, and
  typed follow-ups get a direct answer. When a headline is missing, the page
  can lead with the original question.
- **My interests** uses watches, members you follow and your chosen topics.
  Choose **Interests** to mute topics or select sources. If you have the full
  unfiltered selection, **Remember this catch-up** moves a separate marker.
- **Write a support post** starts with the draft editor. Choose a public discussion
  forum and prefix, or start a reply from a visible post. Review the exact
  text and account before selecting **Post thread** or **Post reply**.
  Completing a security check never submits the post. A reply from the site
  can indicate pending moderation instead of returning a public link.

Guests can still copy drafts. When offered, **Sign in to post** opens the
forum login separately. Return to the original tab within five minutes and
choose whether to continue the text under the displayed account. Guest
history is never attached. Posting uses a separate server receipt so a
connection problem can be checked without submitting the same text again.
Removing a chat does not remove a published post or reset forum preferences.

An older host can omit `member_forum` entirely. The private UI requires a
verified account and explicit boolean capabilities. The host must validate
every action against the current session and current forum permissions.

Search results can open the matching message. Use **Previous** and **Next**
for other matching messages. The latest completed reply also has optional
outcome feedback under **Message actions**. Its history label belongs to the
current browser and chat identity. See [outcomes and timing](docs/chat-performance.md#problem-outcomes).

This repository contains the frontend only. It does not contain a XenForo
add-on, XenForo templates, or the production `chat.php` / `tts.php` backends.
Those live on the XenForo host; this app expects them at the endpoints
described under [XenForo backend integration](#xenforo-backend-integration).
The PHP files under `scripts/` are companion contracts, runtime helpers, and a
migration for the optional support backend — not a complete backend.

## Prerequisites

| Requirement | Evidence |
| --- | --- |
| Node.js `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` | `engines` in `package.json` |
| npm (with `package-lock.json`) | `npm ci` in CI and below |
| A backend serving `chat.php` and `tts.php` | `src/config/env.ts` (`ENV.ENDPOINTS`) |
| Modern browser with `fetch`, streams, `localStorage` | `src/services/api.ts`, `src/services/storage.ts` |

For local UI work you still need a reachable backend: in development the Vite
server proxies chat requests to the test domain (see
[Quick start](#quick-start)).

## Quick start

```bash
npm ci
cp .env.example .env
# Edit .env — see Configuration below. The shipped example values target
# windowsforum.com; point them at your own XenForo host.
npm run dev
```

Then open `http://localhost:5173/chatpage/`. The `/chatpage/` suffix comes
from `base: '/chatpage/'` in `vite.config.ts`; the site root itself is not
served by this app.

Verified in this checkout: `npm ci`, `npm run build`, and
`node scripts/verify-dist.mjs` succeed, and `npm run dev` reports
`Local: http://localhost:5173/chatpage/`.

What happens in development:

- Vite serves the app with the React plugin (`vite.config.ts`).
- Requests matching `^/(chat|tts)\.php$` are proxied to `VITE_TEST_DOMAIN`
  with `changeOrigin: true` (`server.proxy` in `vite.config.ts`), so the
  browser talks same-origin and XenForo session cookies work.
- If no backend is reachable, identity bootstrap fails and the app shows its
  retry state (`src/bootstrap.ts`); there is no mock backend in this repo.

## Configuration

Copy `.env.example` to `.env`. Every variable below is read through
`src/config/env.ts` (as `ENV`) or `vite.config.ts`; do not read
`import.meta.env` elsewhere by convention. Vite only exposes `VITE_*`
variables to the browser, so never put a server secret in `.env` — the file
is git-ignored as a precaution (see `.gitignore`).

| Variable (`.env.example`) | Default / fallback in code | Used for |
| --- | --- | --- |
| `VITE_DOMAIN` | `https://windowsforum.com` (`env.ts`) | Production origin; API base fallback and asset origin fallback. Required and must be an absolute `http(s)` URL for `npm run build` (`vite.config.ts` throws otherwise). |
| `VITE_TEST_DOMAIN` | `https://test.windowsforum.com` (`env.ts`) | Test origin. Dev proxy target for `/chat.php` and `/tts.php`. Required for `npm run build`; in dev it falls back to the default above. |
| `VITE_API_BASE` | Empty = same-origin (recommended) | Optional API base prepended to `/chat.php` and `/tts.php` in `src/services/api.ts`. May be an absolute origin or a root-relative path such as `/api-proxy`. If set for a build it must be root-relative or an absolute `http(s)` URL. |
| `VITE_ASSET_ORIGIN` | `VITE_DOMAIN`, else `https://windowsforum.com` | Origin serving built `/chatpage` assets (for example the bot avatar) for deployed embeds, including test-domain embeds that do not host the release (`src/config/brand.ts`). |
| `VITE_TURNSTILE_SITE_KEY` | Hard-coded fallback key in `env.ts` | Cloudflare Turnstile site key for the CAPTCHA widget loaded from `challenges.cloudflare.com` in `src/components/ChatWindow.tsx`. Set your own site key for your domain. |
| `VITE_ENABLE_VOICE` | Enabled unless exactly `false` | Feature flag for voice / text-to-speech (`ENV.ENABLE_VOICE`). |
| `VITE_MAX_CONVERSATIONS` | `50` (parsed with `Number.parseInt`) | Maximum locally kept conversations (`ENV.MAX_CONVERSATIONS`). |

One more build-time variable is read by `vite.config.ts` only (not in
`.env.example`): `VITE_BUILD_ID` overrides the deterministic build identifier
used for telemetry (`__WF_BUILD_ID__`); when unset, the ID is hashed from the
source tree. You normally leave it unset.

Domain selection at runtime: `ENV.getCurrentDomain()` returns
`VITE_TEST_DOMAIN` only when the hostname is exactly
`test.windowsforum.com`, otherwise `VITE_DOMAIN`. `ENV.getApiBase()` returns
`VITE_API_BASE` if set, `''` (same-origin) on localhost in dev, otherwise the
current domain.

## XenForo backend integration

### How the pieces fit together

```text
Browser
  |-- standalone page  /chatpage/            (this app, dist/)
  |-- embedded page    XenForo page node     (host templates, not in this repo)
  |       #root -> #react-chat-container     (scoped CSS, src/index.tsx)
  |
  |-- POST /chat.php   (JSON actions + streaming chat turns)
  |-- POST /tts.php    (text-to-speech audio)
  v
XenForo host (external to this repo)
  chat.php / tts.php, XenForo session + CSRF, AI provider proxy
```

There are no XenForo add-on manifests, template XML, or host templates in
this tree. Integration is by contract, in three parts:

1. **Serving.** The host serves the production build (see
   [Production build and deployment](#production-build-and-deployment)) and a
   page containing `<div id="root">`. `src/bootstrap.ts` starts one identity
   request and loads the application shell and chat code in parallel. Only
   a verified identity can mount the private chat and read its history.
2. **Host shell contract.** When embedded, the app scopes all of its CSS to
   `#react-chat-container` so XenForo styles are unaffected (enforced by
   `scripts/verify-dist.mjs`), reads the color scheme from the host's
   `data-color-scheme` attribute (`src/index.tsx`), and pins itself below the
   forum header by publishing `--wf-shell-top` from the `.p-header` bottom
   edge (`src/utils/hostShell.ts`). The canonical installed-app URL is the
   XenForo `/pages/ai/` shell (`public/manifest.json`,
   `src/services/pwa.ts`).
3. **Backend endpoints.** All data calls go through
   `src/services/api.ts` (`ChatAPI`); see the endpoint contract below.

### Authentication, identity, and CSRF

- Every request uses `credentials: 'include'`, so the XenForo session cookie
  must be sent to the API origin. Keep the app and `chat.php` same-origin, or
  set `VITE_API_BASE` to an origin that accepts those credentials.
- On load, `src/services/identityBootstrap.ts` and `ChatAPI.getUserData()`
  POST `{ "action": "getUserData" }` to `/chat.php`. The response is
  `UserData` (`src/types/index.ts`): optional `avatar`, `name`, `user_id`,
  `identity_id`, and an ephemeral `csrf_token`. The client stores the
  identity as `expected_identity_id` and sends it on later calls; a `428`
  status or an `identity_changed` / `identity_required` error code fires a
  `wf-chat-identity-changed` window event and the UI re-resolves identity.
- State-changing calls use `protectedPayload()` in `src/services/api.ts`,
  which adds `expected_identity_id` and the XenForo `_xfToken`. The token is
  resolved, in order, from a host-supplied value (`ChatAPI.setCsrfToken`),
  `window.XF.config.csrf`, an `input[name="_xfToken"]`, or a
  `meta[name="csrf-token"]`. If no token is available the call fails locally
  with code `csrf_unavailable` — the host page must expose one of those.
- Guests may be challenged with Cloudflare Turnstile: a chat error body with
  `captcha_required`, or HTTP `403` with code `captcha_required`, raises
  `CaptchaRequiredError`; the widget token is then sent as `captcha_token`
  on the chat turn, and `verifyCaptcha` (below) validates a token explicitly.

### `POST /chat.php` — JSON action API

Defined by `ENV.ENDPOINTS.CHAT` in `src/config/env.ts`. Unless noted, calls
are `POST` with `Content-Type: application/json`, a JSON body containing an
`action` field, and a 15-second deadline (`JSON_REQUEST_TIMEOUT_MS`).
Successful responses are JSON objects whose exact shapes are typed in
`src/types/index.ts`, `src/services/apiContracts.ts`, and
`src/services/supportContracts.ts`.

| Action | Purpose (client method in `src/services/api.ts`) |
| --- | --- |
| `getUserData` | Verifies identity and returns the CSRF token and optional capabilities. Older responses use a separate capabilities request. |
| `getUsage` | Returns `UsageData` (login state, tier, used/limit/remaining, reset). |
| `draftForumPost` | Separate JSON request with `notes`, `request_id`, current identity and CSRF fields, and optional `captcha_token`. Returns `{success: true, post: {title, body}}`. On `captcha_required` only, continue the pending request after verification with the same ID. |
| `getForumActivity` | Bounded member-only page with visible sources, read markers, optional cursor, partial-results indication and preference revision. |
| `saveForumPreferences` | Revision-checked interests, muted topics and independent source choices, or an explicit catch-up timestamp. |
| `verifyBriefing` | Recheck access, revisions and selected passages before reading aloud or opening a new chat draft. |
| `getBriefingLibrary` | Retrieve current public sources for saved stories or followed issues. |
| `updateBriefing` | Mark a viewed story, save, follow, dismiss, reduce a topic, remove a choice or clear the reader’s data. |
| `checkBriefingBuild` | Check a user-supplied version, build or KB against an update in a visible source. |
| `getForumDestinations` | Available public discussion forums with usable prefixes. |
| `previewForumPost` | Server-prepared review and short-lived confirmation for a specific publication request. |
| `publishForumPost` | One explicit confirmed submission of the reviewed draft, with a separate posting challenge where required. |
| `getForumPostStatus` | Check a submission ID after uncertain delivery. Never retry a publication automatically. |
| `assistForumPosts` | A metered answer or deeper comparison of selected passages, or a reply using only one thread. Every finding must cite one or more selected sources. |
| `getChatCapabilities` | Returns capability flags, modes, and attachment limits; older backends leave new features disabled (`normalizeCapabilities`). |
| `verifyCaptcha` | Body `{ action, token, expected_identity_id }`; returns `{ success }`. |
| `clientTelemetry` | Fire-and-forget client events (also sent by `src/bootstrap.ts` on load failure). |
| `clearConversation` / `deleteConversation` | Resets provider context or deletes the conversation. Context recovery preserves the account transcript. |
| `clearSavedConversation` | Confirms a member clear against the saved revision and returns the empty conversation and its clear revision. |
| `listSavedConversations` / `getSavedConversation` / `upsertSavedConversation` / `deleteSavedConversation` / `setSavedConversationState` | Saved-conversation CRUD with cursor paging and revision checks (`expected_revision`). |
| `submitChatFeedback` | Per-response rating with `response_id` and `turn_id`. |
| `uploadChatAttachment` | `multipart/form-data` upload (`file`, `_xfToken`); 60-second deadline. Not JSON. |
| `deleteChatAttachment` | Deletes an uploaded attachment by `attachment_id`. |
| `listConversationShares` / `createConversationShare` / `getConversationShare` / `revokeConversationShare` | Share-link lifecycle; `getConversationShare` takes only a `token`. |
| `forkConversation` | Conversation branching. See [Diagnostics and branches](#diagnostics-and-branches). |
| `exportSavedChatData` / `deleteAllSavedChatData` | Account data export and deletion. |

Error responses are JSON read by `readErrorResponse()`: the client looks for
`message`, `error`, or `detail` (first non-empty wins), plus optional `code`,
`retry_after` (seconds; a `Retry-After` header is also honored), and
`captcha_required`. Statuses `408`, `425`, `429`, and `5xx` except `501` are
treated as retryable.

### Streaming chat turns

Sending a message is a separate call shape on the same endpoint: `POST
/chat.php` with a JSON body and **no** `action` field. The payload
(`SendMessagePayload` in `src/services/api.ts`) is `{ message, ... }` with
optional `expected_identity_id`, `captcha_token`,
`client_conversation_id`, `clear_revision`, `reset_conversation`, `has_local_history`,
`history` (`[{ role, content }]`), `attachment_ids`, and
`support_contract_version: 1`. The request carries an `X-WF-Turn-Id` header.

The backend must reply with `Content-Type: text/event-stream`. The client
parses SSE `data:` frames as JSON (`SSEEvent` in `src/types/index.ts`) and
handles, among others:

- `response.output_text.delta` / `.done`, `response.refusal.delta` / `.done`
  — streamed answer text.
- `response.output_text.annotation.added`, `response.content_part.done` —
  citations (`url_citation`, `file_citation`, `container_file_citation`,
  `file_path`).
- `response.output_item.added` / `.done`, `response.reasoning_summary_text.*`,
  and `response.*_call.*` progress events — shown as activity steps.
- `chat.context`, `chat.evidence`, `chat.activity` — additive presentation data.
- `chat.stream.completed` — the application terminal event. An upstream
  `response.completed` alone does **not** end the turn, and a bare `[DONE]`
  frame is also accepted as terminal.
- `error`, `function_call_error`, `response.failed`, `response.incomplete` —
  surfaced as typed errors (`APIError`, `IncompleteStreamError`).

Timeouts: 180 s to first byte, 45 s between chunks, 2 MiB maximum stream
size (constants at the top of `src/services/api.ts`).

### `POST /tts.php` — text-to-speech

`ENV.ENDPOINTS.TTS`. `ChatAPI.requestTTS()` POSTs JSON
`{ text, expected_identity_id, voice?, speed? }` and expects an `audio/*`
response body, returned as a `Blob`; any other content type is an
`invalid_tts_content_type` error. Voices and chunking (4,800-byte,
sentence-bounded chunks, at most 3) are defined in
`src/services/speech.ts`. Voice is gated by `VITE_ENABLE_VOICE`.

### Drafts and history

The per-identity `chat_store:v5:<principal>` envelope contains local messages,
drafts, trim markers and explicit deletions. Draft edits have an independent
clock. A pending CAPTCHA can replay only the submitted question. A newer
follow-up remains in the composer. A local history trim never requests a
server deletion. The current conversation is protected first, followed by
local-only exports, unfinished drafts, pinned history and recency. If a peer evicts an active
chat before its draft is saved, recovery carries over text only. A second
automatic recovery waits for a local change or page-hide flush so tabs cannot
repeatedly evict each other's work. A later account detail read can retire an
older local trim, while an explicit deletion still wins.

On a member refresh the client compares the inventory with the local record,
including content and metadata revisions, sync clocks, message count and branch
details. A missing or incomplete record still needs a detail read. A valid
cache hit preserves any pending server-context reset. If the server has lost
context it can request history with `history_required` on the same turn.

Clear messages keeps the chat title, pin, archive status and unsent drafts.
It revokes the chat's share links and removes saved messages and response
details. Uploaded files retain their own expiry and other branches keep their
copies. A pending clear blocks sends until the provider cleanup succeeds.
Clients must include the latest clear revision on saves and turns, including
retries. An older offline copy can never replace the cleared transcript.

The account accepts 250 messages, up to 32,768 UTF-8 bytes per message and
220,000 bytes for the normalized message array. A hard limit or a mismatched
acknowledgement pauses sync for that version. Use **Export local copy** to
download the full transcript before continuing in a new chat. The new chat
starts with independent context. Usage results appear only in a temporary
panel and stay out of account history, shares, exports and model requests.

### What you must implement on the XenForo side

This repo evidences the client half only. A working integration needs, on
your XenForo host:

- `chat.php` and `tts.php` reachable at the API base, accepting the actions
  and streaming format above, with XenForo session authentication and CSRF
  (`_xfToken`) validation.
- A host page that loads the built assets and provides `#root`, the CSRF
  token sources listed above, and (for the embedded layout) the `.p-header`
  element and `data-color-scheme` attribute.
- For diagnostics and branches only, the companion PHP contracts and migration under
  `scripts/` applied backend-first — see the rollout guide linked below.

## Production build and deployment

```bash
npm ci
cp .env.example .env   # set production VITE_DOMAIN / VITE_TEST_DOMAIN, etc.
npm run build          # vite build -> dist/
npm run verify:dist    # node scripts/verify-dist.mjs
npm run preview        # optional: vite preview of the production build
```

Build facts from `vite.config.ts`:

- `VITE_DOMAIN` and `VITE_TEST_DOMAIN` are required for `npm run build` and
  must be absolute `http(s)` URLs; the build throws otherwise. `VITE_API_BASE`,
  if set, must be root-relative or an absolute `http(s)` URL.
- Output goes to `dist/` with `base: '/chatpage/'`, target `es2022`, no
  sourcemaps, and a single CSS bundle. The stable entrypoints are
  `static/js/main.js` and `static/css/main.css` (served with
  `?v=2` cache-busting); lazy chunks are content-hashed under `static/js/`
  and media under `static/media/`.
- The standalone page preloads the shell and composer. Both routes start
  loading code alongside identity verification. Account data and controls
  remain gated on that verification. Rich messages, menus and dialogs can
  finish loading after the composer on a new chat.
- `public/` is copied into `dist/`, including `.htaccess`, `manifest.json`,
  `service-worker.js`, `offline.html`, and the PWA icons.
- `npm run verify:dist` checks the release contract: required files exist,
  the web manifest installs the canonical `/pages/ai/` app, the service
  worker scope header is present, cache-control rules keep stable files
  revalidating and hashed files immutable, and every CSS selector is scoped
  to `#react-chat-container`. Run it before deploying any build.

Deployment itself is host-specific and is **not** shipped in this repo:
`npm run deploy` runs `./deploy.sh`, which is a private operator script —
it is listed in `.gitignore` and does not exist in a fresh clone.
[The diagnostics and branches guide](docs/diagnostics-and-branches.md) describes the expected
process: deploy from a clean commit with the existing atomic release
process, keep stable entry URLs and XenForo template contracts unchanged,
and roll back by disabling feature flags while retaining the additive
schema and saved data. Serve `dist/` under `/chatpage/` with the shipped
`.htaccess` semantics (or the equivalent on your server) so that stable
entrypoints revalidate and hashed assets are immutable.

## Commands

All commands are the `scripts` in `package.json`; there are no others.

| Command | Script | What it does |
| --- | --- | --- |
| `npm run dev` | `vite` | Development server at `http://localhost:5173/chatpage/` with the test-domain API proxy. |
| `npm run build` | `vite build` | Production build into `dist/`. |
| `npm run preview` | `vite preview` | Serve the production build locally. |
| `npm run lint` | `eslint .` | Lint with the flat config in `eslint.config.js`. |
| `npm run typecheck` | `tsc --noEmit` | Type-check without emitting. |
| `npm run test` | `vitest run` | Unit/component tests in `src/__tests__/` (Vitest + jsdom). |
| `npm run test:watch` | `vitest` | Same suite in watch mode. |
| `npm run test:browser` | Browser smoke and chat regressions | Chromium tests with synthetic API/SSE responses, including multi-tab drafts, delayed verification and restored history. |
| `npm run test:browsers` | Chat regressions across three engines | Run the same recovery cases in Chromium, Firefox and WebKit. Install the matching Playwright browser binaries first. |
| `npm run measure:chat` | `node scripts/measure-chat.mjs` | [Compare local production builds](docs/chat-performance.md) with synthetic startup, first-action, memory, typing and streaming workloads. |
| `npm run report:outcomes` | `node scripts/report-chat-outcomes.mjs` | [Aggregate optional outcomes and speed](docs/chat-performance.md#problem-outcomes) for one release using a read-only event projection. |
| `npm run test:public` | Node's test runner | Offline evaluation, outcome reporting and embedded startup tests for a public checkout. |
| `npm run test:retrieval` | `node scripts/evaluate-chat-retrieval.mjs` | [Validate the 40-case corpus or compare reviewed retrieval trials](docs/chat-retrieval.md). |
| `npm run test:ops` | `node --test scripts/__tests__/*.node.mjs` | Node tests for the ops/eval scripts. |
| `npm run test:release` | `bash scripts/run-release-tests.sh` | Failure-injection harness for the (private) `deploy.sh`. |
| `npm run test:support-eval` | `node scripts/evaluate-support.mjs` | Offline validation of the 30-case synthetic support corpus; no model or network calls. |
| `npm run verify:dist` | `node scripts/verify-dist.mjs` | Verify a built `dist/` against the release contract described above. |
| `npm run check` | lint + typecheck + test + test:ops + build + verify:dist + test:browser + test:release | Private operator gate. After the build, failures are collected across distribution, browser and release checks. Requires the untracked cache script and release-test suite. |
| `npm run check:ci` | lint + typecheck + test + test:public + build + verify:dist + test:browser | Public-checkout gate used by CI (`.github/workflows/ci.yml`, Node 24). |
| `npm run deploy` | `./deploy.sh` | Deploy via the private operator script; not present in a fresh clone (see above). |

## Project layout

```text
.
|-- index.html                  Standalone page shell (#root, /chatpage/ assets)
|-- vite.config.ts              Base path, dev proxy, build + release entry rules
|-- .env.example                Template for the VITE_* variables above
|-- public/                     Copied to dist/: .htaccess, manifest, service
|                               workers, offline page, icons, bot avatar
|-- src/
|   |-- bootstrap.ts            Identity bootstrap, PWA, mount + failure UI
|   |-- index.tsx               Theme (host color scheme), #react-chat-container
|   |-- App.tsx                 Identity resolution and app wiring
|   |-- config/
|   |   |-- env.ts              ENV: all VITE_* access, domains, ENDPOINTS
|   |   |-- brand.ts            Assistant name and avatar origin
|   |   `-- layout.ts           Layout constants
|   |-- services/
|   |   |-- api.ts              ChatAPI: every chat.php / tts.php call, SSE parser
|   |   |-- apiContracts.ts     Wire types for saved data, shares, attachments
|   |   |-- supportContracts.ts Capability/support-card normalization (fail-closed)
|   |   |-- identityBootstrap.ts  Early getUserData before the app graph loads
|   |   |-- chatPanels.ts       Deferred formatting and dialog code
|   |   |-- historyContext.ts   Bounded recovery history for a turn
|   |   |-- speech.ts           TTS chunking, voices, preferences
|   |   |-- storage.ts          Principal-scoped local conversation storage
|   |   |-- diagnosticFiles.ts  Local review/redaction of diagnostic text files
|   |   |-- conversationExport.ts, telemetry.ts, pwa.ts,
|   |   |-- completionNotifications.ts, lazyImport.ts
|   |-- components/             ChatWindow, sidebar, dialogs
|   |-- utils/                  helpers, hostShell (header offset), ids
|   |-- types/index.ts          Shared message, SSE, user, and usage types
|   `-- __tests__/              Vitest suite (mirrors the services/components)
|-- scripts/                    verify-dist, browser smoke, support eval,
|                               PHP support contracts + migration, release tests
|-- tests/fixtures/             Synthetic Windows support-eval corpus
|-- docs/
|   |-- diagnostics-and-branches.md  Optional features: rollout and contracts
|   `-- sources/upstream-reuse.md  Pinned upstream references and licenses
`-- CHANGELOG.md                Dated change history (the package is unversioned)
```

## Diagnostics and branches

Optional member features on top of ordinary chat: reviewed Windows text
diagnostics and preserved conversation branches. Both default to disabled
(`CHATPAGE_DIAGNOSTICS_ENABLED`, `CHATPAGE_BRANCHES_ENABLED`), and the frontend
leaves them off unless `getChatCapabilities` advertises them. Data boundaries,
storage migration and qualification are in
[the guide](docs/diagnostics-and-branches.md).

## Provenance and licenses

The support interaction and protocol techniques were adapted — not
copied — from pinned upstream snapshots (OpenAI ChatKit advanced samples,
OpenAI Responses starter app, Anthropic customer-support quickstart, and the
llama.cpp interface), each MIT-licensed. The full record with commit links,
copyright holders, and what was adapted is in
[the provenance record](docs/sources/upstream-reuse.md). Those upstream
licenses cover the upstream projects; they do not grant rights in this
repository (see below), and any future substantial code import must retain
the applicable copyright and permission notices as that record describes.

## License

There is no `LICENSE` file in this repository. No license is granted for
this code: reuse, copying, and redistribution are not permitted by this
repository unless you obtain permission from the copyright holder
separately. The MIT licenses listed in the provenance record apply only to
the named upstream projects.

## Stack

- Vite 8, React 19, and TypeScript (Node engines in `package.json`)
- Native controls, inline SVG icons and CSS scoped to `#react-chat-container`
- Marked and DOMPurify for safe message rendering
- Vitest, Testing Library, ESLint, and Playwright Core for tests and checks


