# Chat performance checks

Build both revisions in separate directories and keep the browser executable,
CPU allocation and network profile fixed. Set `WF_CHROME_PATH` if Chrome or
Chromium is outside the standard Linux paths. After `npm run build`, the
following command compares the current `dist/` with an earlier distribution.

```sh
node scripts/measure-chat.mjs --baseline /path/to/previous/dist --runs 10 > /tmp/chat-runs.jsonl
```

Supply `--dist` to choose another candidate. Use the same directory for
`--dist` and `--baseline` to check measurement noise. Run
`--profile history --conversations 50 --sizes 5,33` for a full sidebar,
or `--profile startup --raw` for an uncompressed stress run. The lab binds to
loopback and supplies synthetic identities, conversations and responses.
The two paths use a standalone page and a simulated forum header with a
fixed root and flex sizing below the header. By default the forum path omits
module preloads on both builds. Use `--matched-preloads` with `--baseline`
to give **both** revisions the startup links produced by their own Vite
builds. Use this for release comparisons. Pass `--embed-preloads` to include the
candidate's verified startup links on this path while leaving the baseline
unchanged. The standalone page always uses its own links. Third-party
scripts, ad fill, real accounts, provider inference and real network service
times are outside the experiment.

The separate actions profile uses a fresh cold mobile page for each task.
It sends a synthetic question as soon as the composer is available, opens
the drawer, opens a file chooser without uploading a file, and opens the
chat menu. Compare elapsed times from both navigation and composer readiness.

```sh
node scripts/measure-chat.mjs --profile actions --matched-preloads --baseline /path/to/previous/dist --runs 10 > /tmp/chat-actions.jsonl
node scripts/measure-chat.mjs --profile memory --baseline /path/to/previous/dist --runs 10 > /tmp/chat-memory.jsonl
node scripts/measure-chat.mjs --profile markdown --baseline /path/to/previous/dist --runs 10 > /tmp/chat-markdown.jsonl
node scripts/measure-chat.mjs --profile restore --baseline /path/to/previous/dist --runs 10 > /tmp/chat-restore.jsonl
```

The Markdown profile appends 16, 32 or 64 heading and paragraph pairs at
40 ms intervals in a chat with 33 existing messages. Each run verifies the
final heading count and the exact saved text. The restore profile opens a
requested chat from nine remote records on an empty device. Each request
takes 80 ms except for one unrelated chat, which takes 80 or 500 ms. These
two profiles run separately from the default startup and history checks.

## Full forum replay

Use the guest page with no stored account cookies. Keep the temporary
archive outside version control in a private directory. It contains public
HTML and first-party resources, which can include short-lived host values.
Remove it when the run finishes. The capture needs a verified current
public edge address. Replay uses local HTTP/2 with an ephemeral certificate,
a disposable browser and simulated identity and chat responses.

```sh
node scripts/capture-forum.mjs "$LAB/forum.json" "$EDGE_IP"
node scripts/measure-forum.mjs --capture "$LAB/forum.json" --baseline "$BASE" --dist dist --runs 20 --profile startup
node scripts/measure-forum.mjs --capture "$LAB/forum.json" --baseline "$BASE" --dist dist --runs 20 --profile actions
node scripts/measure-chat.mjs --baseline "$BASE" --profile punctuation --runs 6
```

Use `--guest` for guest startup. The default identity is a simulated member.
`--profile send` isolates the first question. The default reload follows
readiness by 600 ms. The first action starts immediately. Use
`--settle-ms 2000` to check a fully warmed cache or a user who pauses
before sending. Report the two timings separately. The synthetic stream
uses browser timers, so heavy host work can delay generation of its chunks.
For a noise check, supply the
same release twice with `--same-build`. The replay rotates variant order,
reverses it on even rounds and reloads each cold startup for a warm sample.
If the host header policy changes, supply `--candidate-hints` with a private
JSON object containing the filtered `hints` (103) and `link` (200) strings.
The optional `--test-headers` arm adds the startup graph to the final response
only. It is an experiment. Never mirror these hints into both responses.
Validate actual edge transfers, eligibility, consent, icons, header position
and both worker scopes before promotion. The replay excludes third-party
traffic and cannot establish ad delivery or live edge behavior.

Require one identity request, one cold transfer per startup asset, at least
20% faster median cold readiness, and no repeatable regression over 5% in
warm readiness, click-to-control or Enter-to-frame latency. The mobile
median goal is 2,400 ms. For punctuation, compare equal-length comma and
parenthetical answers within a build. Check exact final text, fewer than
100 heading insertions and at most 10% added browser task time.

`node scripts/verify-live-page.mjs https://windowsforum.com --dist dist --all`
checks a matching installed release in fresh guest contexts. The optional
`--first-party` mode restricts requests and suppresses telemetry for a
diagnostic check. Interception changes caching and timings. Test member
history, authenticated streaming, stop, retry, citations and files separately
with an approved test account.

## Reading the results

Each line is one JSON observation. The runner alternates build order between
rounds. Check counts, errors and the exact final answer before comparing
medians and p95 within each profile. A change to history length, build mode,
browser, hardware, compression or backend makes a new baseline necessary.

| Measurement | Interpretation |
| --- | --- |
| `ready` | Milliseconds from navigation start through the frame following composer insertion. Mobile checks require an editable field inside the viewport below any host header. Startup checks also type into the field. |
| `cache`, `jsBytes`, `waterfall` | Cold and warm mobile loads, transferred JS body bytes and script start/end times. The default uses gzip, 4× CPU slowdown, 100 ms latency, 200,000 B/s down and 75,000 B/s up. |
| `identity`, `usage`, `duplicateScripts`, `appErrors` | Requests for identity and quota at startup, repeated script transfers and reported startup errors. A narrow member view should make one identity request and no automatic quota request. |
| `shifts`, `lcp`, `fcp` | Unexpected initial layout shifts and browser paint observations before typing. Do not treat the sum of all page shifts as field CLS. |
| `keys`, `keyTask` | Twelve keydown-to-frame timer samples and total main-thread task time during typing, in milliseconds. This is a lab proxy for responsiveness. |
| `streamTask`, `long` | Main-thread work and long-task durations in milliseconds from Enter to 210 ms after the final text appears. |
| `first`, `done`, `updates` | First streaming DOM update, final DOM update and count of visible text changes. The source schedules 32 deltas at 40 ms intervals. Slow rendering can delay these timers and the browser can combine updates. |
| `headingInsertions` | Heading nodes added inside an already mounted streaming article. Excludes the first article mount and the final rich answer. Counts repeated insertions of a heading each time it is replaced. |
| `selected`, `display`, `afterDetail`, `lastDetail` | Restore timings in milliseconds. The selected response, first appearance of its text in the transcript and last detail response are relative to the first request. `afterDetail` is the interval between the selected response and its display. `peak` counts concurrent detail requests. |
| `action`, `at`, `afterReady` | Cold first action, time since navigation and time since composer readiness in milliseconds. These include automation and browser scheduling. A visible menu item or search field, a file chooser, or a frame with answer text completes an action. |
| `click`, `afterClick` | Time of the first click and the remaining wait in milliseconds. The file picker must be available before it can be clicked. |
| `dispatch`, `afterEnter`, `sends` | Milliseconds from Enter to mocked fetch and to the frame following first text, with one send and an exact final answer required. This measures browser work with a synthetic stream. |
| `count`, `usedSize`, `nodes`, `jsEventListeners` | Memory profile only. After 10, 40, 80 and 120 switches between 3 and 33 messages, collect garbage and record JS heap bytes and DOM counters on the 33-message view. The default is ten conversations. |

The initial graph includes the verified chat session and real composer.
New conversations accept input while formatted messages and dialogs load.
The standalone page starts the history and menu downloads when the core
modules resolve. Vite lists those two hashed modules in inert metadata
for XenForo. The forum loads them early. Both hints must match the stable
entry's import map and files on disk. No account can mount before verification.
Fresh visits and reloads that only have a saved greeting leave Markdown out
of the initial transfer. Typing, receiving a transcript or requesting a reply
starts the formatter. On a busy forum page it can wait for the host load
event or 500 ms, whichever comes first. The composer and escaped plain-text
streaming remain available. Restored transcripts, message targets and
shared conversations skip the wait.
The manifest and install prompt are available at startup. The service worker
registers once the required startup imports have loaded. An empty chat
can install its worker before the user starts typing. A 15-second
fallback also covers failed bootstraps. The forum can still activate its own
worker while the renderer loads. Bundling Markdown with the lazy renderer
prevents WebKit from fetching the parser twice across that handoff. The
browser test holds a restoring renderer download open, lets a root worker
take control, then checks the chat worker's scope and counts script requests.
The test also covers an empty chat, reload and first edit in each scope.
Navigation and rich messages load independently. Rendering the new code
can yield to ongoing typing. Only the active viewport owns a history list.
On phones the edge swipe target is ready before the drawer contents mount.
The browser checks cover a cancelled opening during download, a keyboard
search across a resize and a Chromium edge swipe with a pending draft.
Saved history waits for the formatter so scroll restoration uses the final
rows. The browser regressions hold a download open to test first send,
verification, focus and edits from another tab. They also fail a download
mid-stream to check that the active turn can finish before a safe reload.
The file picker loads separately from the review dialog. A valid capability
response is required before the picker or branch-changing actions become
available. On failure, Retry options repeats the check while ordinary text
chat remains available. A server that explicitly disables the optional
features retains the existing basic chat behavior.

The member fixture seeds nine synchronized conversations, verifies a
single inventory request, then simulates lost provider context. The
second attempt must carry the original turn ID and exact history. Only
the recovered request can start the synthetic answer.

The layout checks exercise native textarea sizing and the autosizing
fallback under a changing header. The field must grow to six lines, shrink
again and keep the composer on screen. Screen-reader announcements must
not produce horizontal scroll. Chat dialogs must stay in the application
container so their controls and update veto remain active.

## Client telemetry

Compare like releases. No message
contents, URLs, filenames, DOM targets or account identifiers belong in these
measurements.

| Event | Fields |
| --- | --- |
| `surface_ready` | `duration_ms` measures time from navigation start to the chat mount effect. |
| `chat_send_started` | `duration_ms` measures local preparation through the first fetch dispatch. `value` is attachment count. |
| `chat_first_token` | `duration_ms` measures elapsed time to the first nonblank text callback, including any retry. |
| `chat_first_frame` | `duration_ms` measures the first frame callback with a visible, committed answer, including a reply that completed before its first streaming render. This is a paint estimate. |
| `chat_completed` | `duration_ms` records stream completion. When present, `value` is seconds to the first visible streaming frame after React commits the row. It is absent when no intermediate frame was observed. |
| `layout_shift` | `outcome=window_v1` identifies the maximum [layout shift session](https://web.dev/articles/cls) score in `value`. |
| `navigation` | `duration_ms` records DOMContentLoaded. `interaction_max_s_v1` marks the slowest observed nonzero-interaction Event Timing duration in seconds in `value`. A restored page uses `restored_interaction_max_s_v1` and omits the old navigation duration. This maximum is not INP. |

Use server-side stage timings to investigate a slow first response. Compare
turns with similar context recovery, tool use, attachments and model. Some
guest events may be excluded before approval and some events may be rate
limited. Compare related stages for the same turn where possible. Subtracting
percentiles from different populations cannot establish a bottleneck.

## Problem outcomes

The last answer completed in the current session offers **Solved my problem**
and **Still unresolved** directly below the reply. A selection records one
`message_feedback` event with outcome `resolved` or `unresolved`. Its event
key starts with `resolution.` before the server hashes it, so rating the
answer up or down remains independent. The browser reuses the answer's
completion duration in milliseconds and the first visible frame in seconds
when available. Time spent reading or deciding does not contribute to either
measurement. A missing frame is unknown.

The per-chat history label is stored locally with the final answer. A
replacement, clear or deletion removes it. Reporting an outcome never
submits a new question. The report uses existing events and makes no model request.

The report uses the existing PHP event and outcome validation. Count only
`resolved` and `unresolved` as votes. The same `message_feedback` family carries
ratings (`up`, `down`), a first visible prompt (`prompt_shown`, key prefix
`shown.`) and the first follow-up choice (`describe` or `branch`, prefix
`next.`). The observer runs only for the eligible answer and ignores hidden tabs.
New follow-up counters in `chat_send_started` distinguish an explicit
`quoted_send` from a `described_send` made while the follow-up hint is active.
A quote takes precedence when both apply. These events contain no quoted
passage, diagnostic name, conversation ID, or error text.

`votes_per_shown_prompt` compares independent counts for the selected build
and window. It is null without recorded exposures and can exceed one if
prompts were unobserved, rate-limited or shown before the window. A click
on an option and a send are separate counts. The report does not join them
or treat them as completed or resolved turns.

Use a read-only MariaDB connection to the chat database and the original
deduplicated event table. Set `BUILD` to one generated release ID of the
form `chatpage-` followed by 20 lowercase hexadecimal digits. The script
emits the four-column query when given `--sql` and otherwise accepts
tab-separated results on standard input. For example, in Bash with a
configured MariaDB client and `CHAT_DATABASE` set to the database name,

```bash
set -o pipefail
report=(node scripts/report-chat-outcomes.mjs --release "$BUILD" --days 7)
"${report[@]}" --sql | mariadb --batch --skip-column-names "$CHAT_DATABASE" | "${report[@]}"
```

Compare the two reported outcomes, their first visible frame and completion
percentiles, and the counts of stopped and failed turns. The resolution
share uses only explicit votes. Reports are voluntary, can be rate limited,
and can arrive after the original turn. The difference between completions
and votes is a volume check and can even be negative at a window boundary.
Do not classify missing votes as failures or use these counts to estimate
the success rate of everyone who visited.
