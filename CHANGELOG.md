# Changelog

Notable changes to the WindowsForum AI chatpage — the React app at
`/chatpage` and the XenForo host templates it deploys alongside itself
(`XF_CHAT_TEMPLATES` in `deploy.sh`).

The package carries no version number, so entries are dated. Commit hashes are
from `faratech/xenforo-ai-chatpage` unless prefixed `web:`, which are from the
`faratech/windowsforum` monorepo.

Entries record *why* a change was needed where that is not recoverable from the
diff. Several of the causes below were expensive to find and are invisible in
the markup.

## 2026-12-27 — Source checks, public threads and temporary chat

- Choose Microsoft or WindowsForum for a single question. The answer distinguishes
  retrieved results from cited links and reports unavailable lookups.
- Start from a public forum thread, review the reference and edit your question.
  A changed or inaccessible discussion requires a new preview or removal.
- Start a text-only temporary conversation from Chat actions. Ending the session
  clears its text and brings back your regular draft.
- Share Turnstile handling across both chat screens and normalize live and saved
  citations through the same parser. Both HTML hosts keep their module preload hints.

## 2026-12-27 — Answer feedback and follow-ups

- Highlight part of an answer to ask a follow-up. Keyboard users can choose
  **Ask about selection** in the message menu. A quote can contain up to 1,024
  UTF-8 bytes. Its plain-text prefix counts toward the 4,096-byte question limit.
  Removing the quote keeps the draft. Switching chats or reloading drops the
  unsent quote. Sending includes it in the ordinary transcript.
- Use either thumb to rate an answer in one click. Removed the resolution
  question, follow-up prompts, comment form and history labels. Many chats
  start with a request for information or code and have no problem to solve.
- Closing Sources leaves focus in the reply box if you already moved there.
- Sources distinguish cited links from files supplied to the model. A temporary
  notice explains when earlier chat history was restored or shortened.
- Shared citation, download, form and request handling reduces JavaScript.
  The build keeps the existing size limits and CI displays deltas against
  the pre-change build.

## 2026-12-25 — Files and long chats survive a change of device

Issues #108 to #127.

- A chat opened on another device started over on the server from its last 20
  messages, without their files. If its last answer is complete, the server's
  conversation matches the transcript, so the chat now simply goes on there. If
  the server no longer has it, the existing `history_required` answer makes the
  page send the history (#108).
- After a stopped or failed answer the chat still has to start over. The history
  now names the files of every message, also of those before the last 20, and the
  server sends the ones that still exist again (#108).
- A pasted vertical tab, form feed or terminal colour code kept a chat from being
  saved to the account from then on. Such characters are now cleaned out when the
  text is sent and in every message on its way to the account, so chats that were
  stuck are saved again (#109).
- A resend that carries the history always starts the server's conversation over.
  Before, an automatic second attempt left out the flag, and with it the files.
- Printing from the forum page gave an empty sheet. The forum hides everything
  whose class contains `google-anno` on paper, and the chat's root has such a
  class to keep ad scripts out. Its wrappers also cut the page at the height of
  the window (#110). Long commands wrap on paper (#111).
- The forum's focus rule, which is `!important`, drew a square frame inside the
  message box and the chat search (#112). The browser fixture now carries both
  forum rules, whose absence hid these faults.
- The chat and message menus close in one place and give the focus back to their
  button, so dialogs return there too. "Branch to new chat" left the menu open,
  and closing a dialog lost the focus (#113, #114). The message menu follows the
  arrow keys (#115).
- A wait that the server names and that exceeds the 30 seconds for automatic
  retries is reported at once instead of showing "Thinking…" for all of it. This
  is a precaution: the server has not been seen to name such a wait (#116).
- Sending the text of a failed last question again replaces it (#117).
- File labels no longer touch the upper border of the message box (#118).
- A question that could not be sent on one device disappeared when another device
  continued the chat, if it was older than that device's last saved copy. It is now
  dropped only when its text has been sent again (#119).
- With reduced motion, the jump to a new question counted as the reader scrolling
  down, and the page followed the end of the answer (#120). In Firefox a frame of
  the answer could undo PageUp, which now stops following at once, as the wheel
  does (#121).
- `main.js` takes over an identity request that the forum page may have sent from its
  head, before the stylesheets hold up the parser (#122). The head script follows in a
  release of its own: next to an older `main.js`, which sends its own request, a new
  guest would get two identities.
- With a chat open in two tabs, a save could remove messages that another device had
  added. `mergeStores` gave the transcript of one copy the newer account revision of
  the other, so the account took a save that lacked them. A transcript now keeps the
  revision it was built on; the save is refused and both copies are combined. In the
  same way, the reply to a save no longer counts for a copy that another tab wrote
  while the save was on its way and that was built on an older revision (#123).
- Taking back a retry, edit or regenerated answer takes back that turn alone. It used
  to restore the whole earlier list, without what another tab had asked since (#124).
- An answer keeps one id from its first word until it is stored, whether it is
  finished, stopped or cut off. The reading place and the open list of steps are kept
  under that id, so both survive (#125, #126).
- The question no longer drops when the list of steps folds. The space below it is
  measured in the same frame, before the browser moves the pane (#126).
- The security check no longer replaces a name the reader gave the chat, and a link
  in a question ends before a closing backtick, bracket, curly quote or `[/url]` (#127).
- The menu keys, which the message menu now uses too, are bundled with the chat
  window. In the Message chunk they made every empty chat download the rich text
  renderer; the startup limit in `verify-dist.mjs` refuses such a build.
- Removed the technical context record of a reply (`chat.context`). It was read,
  stored and exported, but nothing ever showed it.

## 2026-12-25 — Two open tabs come to rest

Issues #103 to #107.

- After a question, two tabs of one browser saved the history to each other
  without end, 300 to 1,000 times a second, with up to 45% of the main thread in
  each. The tab that asked kept `needsServerResync: false`, the other read that
  as "not set", and the guard against needless writes compares text. When
  neither copy is newer, a tab now takes over the stored one, so two tabs always
  end up with the same text (#103).
- Voice input: an unfinished phrase that arrives in several parts counts as one,
  and nothing is added until a phrase that was typed over is finished (#104).
- Leaving a chat ends its turn. Keeping the end of a finished answer in view
  then ran in the chat that was just opened and replaced its saved place (#105).
- The first question only replaces the default name of a chat. A branch made by
  editing the first question is still named after it (#106).
- A branch made by Edit or Regenerate counted as a finished chat being opened,
  so the page followed the end of its answer. Its question now stays at the top
  (#107).
- Forum page: the first paint waits for `#root` (`<link rel="expect">` in
  `_page_node.313`). The styles that turn the page into the chat are far down in
  the body, so on a slow connection the plain forum page could show first.

## 2026-12-24 — Read aloud, steady layout, edits and sources

Issues #84 to #102, plus the source links of `89bf35d`.

**Read aloud**

- Safari, and Chrome when it is strict, only play a sound later if `load()` was
  called on that same audio element during a tap. A new element per clip was
  refused after every answer (29 of 121 starts). One element is now loaded in
  the tap (Send, Edit, Retry, Regenerate, Read aloud, the switch) and reused
  for every clip (#89).
- The speech service needs about 1 second per 100 characters and sends a clip
  only when it is complete, so a long clip ran into the time limit. Clips are
  at most 1,200 bytes, the first one 400, up to 12 of them, and the next one is
  fetched while one plays. The limit is 40 seconds because `tts.php` answers
  within 35 (#91).
- The service ignores the requested speed, so the player sets it (#90).
- Reading one answer no longer switches on reading for all (#92), and New chat
  stops the voice (#93).

**Layout**

- Guests: the space for the ad is held while the forum's gate is undecided
  (`__wfAdGate.load === "none"`). Before, the message box jumped 60 px about a
  second after it was ready (#101).
- The question above the newest answer stays rendered. Skipping it for one
  frame, a side effect of #65, counted as a layout shift of 0.1 or more on a
  phone. The hidden time under a growing answer counted too (#102).
- A chat that grows past 12 messages keeps its place (#84), and the reading
  place survives the end of an answer, whose row gets a new id (#85).

**Text that got lost**

- An edit that cannot be sent keeps the rewritten text (#96). Dictated words
  after a typed correction are kept (#88).
- Spreadsheet cells are pasted as text. Excel adds a picture of them. Firefox
  adds the address to a copied picture, so text without a space or line break
  does not count (#97).
- A chat keeps its new name when an older window saves it (#86), and a failed
  question that was sent again elsewhere no longer comes back (#87).

**Other**

- "Open AI chat" on a shared chat links to `/pages/ai/?`. Chromium keeps the
  history state, and the share token in it, for a link to the same address (#95).
- Read aloud and feedback name the security check when that is the reason (#94).
- Collapsing the chat list ends a search or selection (#98). Enter that confirms
  a Japanese or Chinese word does nothing else. Safari reports it only as key
  code 229 (#99).
- `【(1)】` is shown as a normal source number, and marks that contain addresses
  keep them (#100).

## 2026-12-24 — Lost messages, steady scrolling, phones

Issues #48 to #83. An installed app shows one "new version" prompt, because
the service worker changed.

**Messages that disappeared**

- Retry on an old failed message keeps everything after it (#48).
- A save from a window that has not refreshed merges the messages of both
  devices by position and revision. The timestamps it compared before come from
  two clocks, so a stale window or a wrong clock could erase saved messages
  (#52, #53).
- A turn cut off by closing the page is stored as interrupted (#50). Drafts
  survive a quick tab switch (#55), and dictation keeps typed text (#49).
- Delete all also removes the v4 history, and the migration drops it once its
  content is stored (#54).

**Scrolling**

- The newest row is never drawn at its estimated height. For one frame it
  counted as 240px, the transcript collapsed and the browser threw the reader
  to the top or the end whenever a long answer finished (#65).
- Unformatted text is set out in blocks with the spacing they will have. Drawing
  the blank lines made the answer shrink at every paragraph, and the browser's
  correction looked like the reader returning to the end (#81).
- A reading position is a message and an offset. Pixels point to another message
  once rows are estimated again; stored pixel positions are dropped (#80).
- A long chat opens around the message to show, also when it was opened before:
  60 long messages take 0.36 s instead of 1.4 s at 6x CPU slowdown (#79).
  Firefox no longer applies the added height twice (#82).

**Phones and accessibility**

- The forum page body is lifted above the phone theme's header and tab bar while
  a chat panel is open. It is a stacking layer of its own, so no z-index inside
  the chat could do this (#66).
- Short windows keep room for the conversation, and menus scroll (#67, #69).
- Text direction follows the text (#60). Focus stays in dialogs (#74), contrast
  themes mark the current chat (#75), and Enter that accepts a word in Safari
  does not send (#83).

**Sending and returning**

- When the server names a wait, the app waits and sends the same turn again, for
  up to 30 s and a little longer each time. Without one it still resends once
  (#77, #78).
- Coming back to the page checks the session without hiding the chat, unless the
  check takes over a second or another account is likely (#68). A sign-out in
  another tab changes the forum's `xf_csrf` cookie, which hides it at once.
- Small files that load together are one file: 13 scripts instead of 18, and the
  total stays within the 200 KiB limit.
- Dragged text reaches the message box (#51).

**Text**

- A question is shown as typed: line breaks, backslashes and wildcards stay
  (#56, #57). Only links and closed code blocks are formatted.
- A message that cannot be formatted is shown as plain text instead of closing
  the chat (#58, #61). `www.` addresses stay readable (#64).
- Copied code has no final line break, which ran it in some consoles (#63).
- Read aloud keeps stop codes and comparisons (#62). Suggested redaction covers
  JSON, XML and compound names, and stops at the end of a user name (#59).

**Notifications and figures**

- Notifications work on Android (#70), and a dismissed prompt is described
  correctly (#76).
- Guest sends are counted once the server has answered (#71), only the first
  view of a page reports a load time (#72), and formatting a block no longer
  counts as a layout shift (#73).

## 2026-12-19 — Deleting the active chat

- Return to the most recent unarchived chat and its draft after deletion.
  Deleting the last chat leaves history empty across tabs and reloads.
- Avoid a second reload in Firefox when navigating during the first draft’s
  formatting download.

## 2026-12-19 — Chat-only client

- Removed the separate Briefing page, post drafting, and publishing tools.
  Typed requests stay in chat. Forum search and citations remain available.
- Trimmed startup JavaScript and CSS and removed three on-demand bundles.
  The build now checks both initial and total compressed script size.

## 2026-12-18 — Briefing with several stories

Needs the matching `WindowsForum/ChatForum` backend (contract version 4).
The backend answered version 3 during the release and now rejects it.

- Carry up to three unrelated stories in one briefing, still written by one
  AI request. A later story that fails verification is left out instead of
  discarding the whole response. The multi-story prompt caps each paragraph
  at 45 words: longer ones kept tripping the copied-passage check.
- List key facts under each story from the cited articles without AI, and
  link a catalog-confirmed update to its build page and Microsoft article.
- Say why each story was chosen and let the reader ask for more or less of
  its topic, mute it, or follow its update. A choice changes the selection,
  so the page keeps the text, pauses follow-ups and offers Undo or a new
  briefing. Only that last button can spend an AI request.
- List other recent articles under the briefing and on days with nothing
  new to write.
- Name each settings group with a hidden legend and a visible title. Safari
  drew the floated legend across the top edge of its card. Found on the
  first WebKit run of the browser checks.

## 2026-12-18 — Briefing reading layout

- Show the cited articles without a click, in a rail beside the text when
  there is room. Mark which article supports each paragraph and set error
  codes and KB numbers apart for scanning.
- Keep earlier follow-up answers on the page and offer three starting
  questions. A click on one is a deliberate request and uses one AI turn.
- Keep the verified edition on screen while it is rechecked. Returning to
  the tab used to blank the page and drop the reader's place.
- Give quiet, caught-up and source-off days a next step: settings, or the
  public news and tutorial sections. None of them offers a paid action.
- Edit topics as chips that accept only what the server accepts. The
  region's script-focus ring is gone; it drew a border around the page.

## 2026-12-18 — Editorial Briefing

- Lead with one AI-written update and cited public articles. Let readers
  ask a question at the end or listen to the finished text.
- Keep replies and watched discussions in XenForo. Reject activity payloads
  and leave member conversations out of the reading and writing paths.
- Move interests and earlier saved-data controls to Settings. Recheck an
  edition before showing it again and avoid paid retries on reload.

## 2026-12-18 — Connected stories in Briefing

- Connect discussions to relevant news and dated tutorial passages. Keep
  previous choices and give news, tutorials and alerts separate switches.
- Surface changes since a story was viewed. Compare sources, check update
  applicability or ask about one story without losing a draft.
- Save stories, follow issues and tune recommendations. Preview context
  before carrying it to chat. Start in-depth research or listen on demand.
- Load the reader and its advanced tools separately from ordinary chat.

## 2026-12-18 — Forum briefing

- Estimate technical interests from public activity and recent reads. Show why
  each discussion was selected and let members follow or mute a suggested
  topic. Keep articles optional and skip social filler in the automatic digest.
- Lead with a personal update, a short headline and a direct link to the
  discussion. Keep contrasting experiences in each member’s own words.
- Open **Briefing** below **New chat** in the sidebar. Read highlights right
  away while the AI compares recent posts. Bookmarks and browser history
  work without automatically spending more AI usage.
- Answer questions across selected public discussions, surface agreement
  and conflicting evidence, and link each finding to its sources. The
  private briefing stays separate from conversation history.
- Review a new public thread or reply before a separate confirmation. Check
  the existing submission receipt if a connection drops.
- Let members choose topics, mute unwanted updates and summarize recent
  public posts or a single discussion on request.

## 2026-12-18 — Guest draft recovery

- Ask for a topic before spending AI usage on greetings or test messages.
  Keep short symptoms and error codes eligible.

## 2026-12-17 — AI forum drafts

- Start an isolated AI writing request when the author chooses **Write a support post** with usable notes. Leave the composer and chat history alone.
- Preserve local editing during delays and failures. Offer a comparison when
  the author edits while waiting and keep publication under their control.

## 2026-12-17 — chat usability and outcome measurement

- Keep draft text and selection across starters. Recognize Windows update
  identifiers and error codes locally. Prepare an editable forum draft only
  when requested. Keep its contents out of chat submissions and telemetry.
- Check the active chat registration before prompting for an update. Keep
  notices and transcript controls clear of the toolbar and message content.
- Open matched messages in history, handle row resizing, and keep mobile
  keyboard focus inside the open Sources panel.
- Offer optional outcomes separately from answer ratings, show a device
  label for the latest answer and compare first-visible and completion times
  with explicit votes. Keep missing feedback unclassified.

## 2026-12-17 — pending release

- Preserve unsent drafts during a clear. For members, clear the saved copy,
  revoke its share links and prevent stale saves or replays on other devices.
  This release needs the updated account schema and compatible handlers first.
- Keep usage responses out of chat history. Check transcript bytes and the
  accepted revision before showing sync success. Offer a local export when
  the saved copy cannot represent the full conversation.
- Load the forum module after its root becomes available and warm common
  controls. Show the first text immediately and reuse safe Markdown blocks.
  Fetch branch metadata once per page of saved chats.
- Add a full forum replay, first-frame telemetry and an offline comparison
  for retrieval settings. The existing search settings remain the default.
- Defer service worker registration until startup imports finish. If the
  optional attachment control fails to load, keep typing and streaming
  available and provide a guarded reload for file recovery.
- Refresh compatible transitive npm packages and pin the current Checkout
  and Setup Node releases in both CI jobs.

## 2026-12-16 — guided support removed, one icon set

- Guided troubleshooting (support cases, check cards, the "Did this fix it?"
  prompt) is gone. It was never switched on and its tables held no rows. Branches
  and diagnostic review shared its files and stay. Saved chats that carry the old
  fields still open; the fields are ignored. The
  PHP contracts lost the case, progress and card paths; a tab opened before the
  change gets a 410 instead of an answer without its case. The four empty
  tables were dropped and the migration and retention scripts no longer name them.
- Every remaining filled icon uses the outline set in `icons.tsx`.
- Chat settings and account data lost their boxes, rules and heading icons. The
  provider-mapping notice moved into the delete section it qualifies.
- The ad below the chat is one leaderboard (728px) wide and centred under the
  composer instead of spanning the column.
- On phones the greeting wraps evenly and the note under the composer fits one line.

## 2026-12-16 — releases that check the real page

The redesign passed every gate and still shipped solid-blob icons and preload
links to deleted files, because nothing looked at `/pages/ai` itself.

- The deploy rewrites the forum templates' `modulepreload` hints from the
  build it is staging, so a rollback also restores matching hints.
- The browser fixture restates the forum rules that reach into the app, and
  `verify-live-page.mjs` opens the released page as a guest. It only warns: it
  depends on the public network.
- A deploy stops if HEAD moves underneath it, and the hourly npm updater skips
  this repo while one is running.
- Telemetry names the chunk and position of our own errors and marks everyone
  else's `host.*`. Message text is never sent. Before this, most recorded
  errors were AdSense's and ours could not be located.

## 2026-12-15 — quieter interface, theme switch and a sources panel

The chat now reads as one calm page: flat light and dark themes, a single blue
accent, answers as plain text and no bot avatar. Things worth knowing that the
diff does not say:

- **The theme button drives the forum's own style variation** when the chat is
  embedded, so the header above it changes too and the choice is remembered by
  XenForo. Only the standalone page keeps its own `wf_chat_color_mode`.
- **The canned greeting is still message one** in every stored chat. It is
  hidden visually, not removed, because history sync and context depend on it.
- **Sources open in a side panel** rendered by the answer that owns them. An
  inline copy stays in the document for print; shared snapshots keep the
  inline list because they have no panel host.
- Pinned, archived and bulk actions moved behind the filter button beside
  search. Support posts and guided troubleshooting moved into the chat menu.
- The rail shows the logo only on the standalone page; on `/pages/ai` the forum
  header right above it already does.
- The `_page_node.313` boot shell was resized to match, so the first paint
  does not jump.

## 2026-08-01 (follow-up) — the last capture tool, and a tripwire

`windows_screenshot` was kept on the chat page earlier today on the theory that
one capture fits inside a turn. Measured on the same question it does not earn
its place — **19s with it against 9s without**, for a picture the answer did not
need — and it was the last thing on the interactive path depending on a single
physical Windows box being free. Denied. Replayed after: **11–12s**.

Two supporting changes, both scoped to this surface:

- `ai/botstatus.py` gains `check_chat_tool_health()` on the existing 5-minute
  cron, alerting on sustained stale-conversation 400s, capture-gate waits over
  45s, and tool-call volume spikes. Run against the real journal it fires on
  waits of **61.8s** and **82.7s** — every fault today was found by a human, not
  by an alert.
- The pure predicates moved out of `chat.php` into
  `public_html/wf_chat_predicates.php` with 28 tests in
  `/web/tests/test_chat_predicates.php`. `chat.php` boots XenForo and serves a
  request on include, so nothing in it could be tested; this morning's recovery
  fix was verified with a throwaway script that proved it worked once and
  guarded nothing.

> The test file first landed at `public_html/tests/` and answered **HTTP 200**,
> running the whole suite for anyone who asked and printing internal error
> strings and a real call id. Moved outside the docroot, plus a CLI-only guard
> and an `.htaccess` deny for the include. Anything under `public_html/` is
> served.

### Known gaps, deliberately not closed

Scoped out on purpose — recorded so they are a decision, not an oversight. None
affect the chat page; all three protect *other* surfaces:

- **The capture gate is unbounded.** No `fizz_gate()` call site passes
  `max_wait`, so all seven inherit the 180s default. Chat no longer touches the
  box, but the forum answerbot, Discord and Google Chat still queue behind it.
- **The fan-out cap is chat-only.** `parallel_tool_calls` is set by exactly one
  caller. The other three surfaces can still fire a 15-way fan-out.
- **Stale-conversation recovery is chat-only.** `answerbot.py`,
  `discordbot_router.py`, `google_chat_router.py` and `webhooks_router.py` all
  persist conversation/response ids with no recovery, so one interrupted tool
  chain kills that thread or channel permanently.
- **Citation-token stripping is client-side.** It protects chat only. The forum
  answerbot writes model output into `xf_post`, where a token would be
  permanent. Currently unrealized: 0 occurrences across 60 days of posts.

## 2026-08-01 (later still) — "cite" in the middle of a sentence

**Fixed.** Answers were reaching readers with the bare word `cite` followed by a
raw URL mid-sentence. Recovered from the chat answer cache, the stored text is:

```
…around for **about 20 years**. U+E200 cite U+E202 https://windowsforum.com/… U+E201
```

Inline citations do not always arrive as markdown. They also arrive as a token
delimited by private-use-area codepoints — `U+E200 <kind> U+E202 <payload>
U+E201` — and a browser renders `U+E2xx` as nothing at all. Strip the invisible
delimiters and what survives on screen is the word `cite` and the URL.

`normalizeAssistantMarkup()` now converts these into the markdown the renderer
already understands, so a token collapses into the same numbered superscript and
Sources entry as a citation the model wrote as a link. Kinds other than `cite`
are internal markup that was never meant to be displayed and are dropped rather
than guessed at, and any delimiter that survives the rules is removed.

It runs on both render paths. The streaming path matters as much as the
committed one: the unfinished tail of an answer renders as escaped plain text,
so a token still arriving would reach the reader verbatim. Mid-stream an
unterminated token is held back until its closing delimiter lands, rather than
letting `cite` flash on screen before the URL catches up.

The delimiters are written as `\uE200`-style escapes in both the source and the
tests. Pasted literally they are indistinguishable from nothing at all — the
first cut of this fix silently lost every one of them in an editor round-trip,
and the tests still passed.

## 2026-08-01 (later) — a question that bricked the conversation

**Fixed.** "How can I secure my Windows computer?" — one of the page's own
example prompts — returned *The AI service is temporarily unavailable* and
stayed broken on every retry. The INFO tool-call audit added earlier the same
day is what made it findable:

```
14:05:09  local tool call: windows_walkthrough
14:05:09  local tool call: windows_screenshot     ← ×11 more, 15 calls in 50ms
14:05:46  w365 fizz-gate acquired source=walkthrough waited=36.8s depth=3
14:06:12  w365 fizz-gate acquired source=walkthrough waited=61.8s depth=2
```

Three separate defects, compounding:

- **`windows_walkthrough` and `windows_console_demo` cannot fit this surface.**
  They drive live Windows VM captures behind a global semaphore with 300s and
  120s upstream timeouts, against chat's 120s streaming deadline. Denied on the
  chat page. `windows_screenshot` stays — one capture, and with the fan-out gone
  the queue it waits on is short. It still costs ~10s on a turn that takes ~9s
  without it.
- **Nothing capped concurrent tool calls.** `max_tool_calls` governs built-in
  tools only, so 15 function calls went out at once, each another slot in that
  queue. `parallel_tool_calls: false` on the chat page bounds the worst case.
- **The failure was permanent, not transient.** An abandoned tool chain leaves
  the stored OpenAI conversation holding a `function_call` with no output, and
  every later message against it 400s identically.
  `conversationErrorRequiresReset()` never matched it — the message names the
  call id, never the conversation, and the function returned early unless the
  text said "conversation" or "conv_". So the conversation was kept and the
  "retry" the error invites could never clear it. Now recognised, so one failure
  drops the dead conversation and the next message starts clean.

The already-poisoned row for the affected guest was deleted by hand; the fix
only covers conversations that fail *after* it shipped.

Replayed after the fix: 1 tool call instead of 15, full answer in 19s.

## 2026-08-01 — off-scope tools, and a wait that stops looking finished

### The assistant kept calling the weather tool

**Fixed.** `chat.php` sends no tool configuration, so the backend handed the chat
page the entire shared `/responses` catalog — the one Discord, Google Chat and
the moderation pipeline also read. After `build_tools()` dropped the functions
the WindowsForum MCP server duplicates, what was left included
`assistant_get_weather`, the `generateImage` function **and** the hosted
`image_generation` tool (`IMAGE_GENERATION_ENABLED_DEFAULT=1`): three
capabilities flatly outside the Windows/IT scope the page's own instructions
declare. At this surface's model tier — `gpt-5.6-luna` at `reasoning_effort:
low` — an off-scope tool sitting in the list gets picked on ordinary questions,
and each spurious call costs a whole extra round trip to OpenAI before the
member sees a word.

- `web:` `responses_router.py` gains `exclude_tools`, a per-caller deny-list
  matching a function `name`, a hosted tool `type`, or an MCP `server_label`.
  It is applied **last** in `build_tools()`, so it also covers `tools_override`
  and `extra_tools` — a surface that says it does not want a tool must not get
  it back through another door.
- `web:` `chat.php` denies all three. Denied there rather than in `get_tools()`
  so no other consumer is affected.
- `web:` executed local tool names now log at INFO. The equivalent lines were
  DEBUG while the service runs at INFO, which is why the journal held no
  evidence of the weather calls at all. This is what verifies the fix.

`$staticInstructions` also gained a line on tool scope. It is hashed into
`chatAnswerCacheKey()` and is the explicit prompt-cache prefix, so editing it
deliberately invalidates both — answers cached from weather-tainted turns are
dropped, at the cost of one cold-cache turn per member.

### The wait looked finished while it was still working

**Fixed.** Every step in the progress strip flipped to a green check on
`response.output_item.done`, and the strip only rendered before the first text
delta. So between steps — reasoning closed but the message item not yet open,
or a local tool running between the two upstream calls — the panel was a
motionless list of ticks with no spinner anywhere, which reads as
finished-but-broken. Then the whole strip vanished on the first delta, taking
the record of what was searched with it.

- A turn in flight now always has exactly one live row: when no step is active,
  a spinner plus `Preparing the answer…` closes the gap.
- Past ~8s the live row shows its own clock, so a long turn looks measured
  rather than hung. The interval exists only while a turn runs.
- Once the answer starts streaming the steps collapse to one line above it
  (`Worked for 6s · 3 steps`), expandable to the full list, and stay with the
  answer for the session. Held in memory only: `Message` is validated
  field-by-field by the storage sanitizer inside a versioned envelope, and a
  schema migration is not worth it for a display aid. The trail is lost on
  reload.

No reasoning narration was enabled — `reasoning_summary` stays unset and no
model reasoning text is shown to users. The client has parsed those events since
the progress strip landed, so turning it on later remains a one-field change in
`chat.php`.

## 2026-07-29 — the chat stops moving the page

`https://windowsforum.com/pages/ai/` behaved like a document with a chat in it
rather than an application. Two separate problems, fixed in that order.

### The chat was scrolling the forum page

**Fixed.** During a streamed answer the page lurched continuously; a Turnstile
challenge threw it around further.

- The auto-follow effect ran `window.scrollTo(0, document.documentElement.scrollHeight)`
  with `streamingState` in its dependencies. That state is a fresh object every
  animation frame, so this ran ~60×/s for the length of every answer. On the
  page node the document measured 1886px against a 900px viewport — 986px of
  chrome the chat does not own, 451px above it and 535px below — so the target
  was the bottom of the **forum footer**, not the end of the conversation. Each
  frame dragged the reader past the chat, composer un-stuck and answer
  off-screen.
- `pageScrollBottomGap()` measured to the same wrong place, so sitting at the
  end of the conversation read as a 535px gap: auto-follow switched itself off,
  "Jump to latest" appeared unprompted, and pressing it pinned the reader in the
  footer.
- Turnstile added four layout shifts per challenge — the user's message was
  pulled from the transcript, the composer refilled, an error line appeared, and
  the iframe arrived ~65px late — three of which re-fired the scroll.

The transcript is now the app's only scroll container (`overscroll-behavior:
contain`) and **nothing in the app calls `window.scrollTo`**. Chasing the tail is
replaced by anchoring: one scroll per turn puts the question at the top of the
pane and the answer streams into stationary space held by a spacer that
collapses as it fills. Turnstile moved into a dialog with a reserved 300×65
slot. The two `position: sticky` hacks that existed only to compensate for the
page-scroll model are gone.

`eca785b`

Also fixed here: `minHeight: ['100vh', '100dvh']` was an MUI *breakpoint array*,
not a fallback pair, so phones got exactly the `100vh` that `dvh` exists to
avoid. All viewport units moved to `dvh` (`web:efc75717f`).

### `deploy.sh` had never verified a changed template

**Fixed.** The rendered-markup check passed for its whole existence only because
the asserted string never changed. `x-litespeed-purge: tag=public` does not
evict `/pages/ai/` — `pagecache.php` emits `X-LiteSpeed-Tag` only on the PREBHIT
path, so the page-node entry is stored untagged and a tag purge matches nothing.
Measured: three consecutive purges each returned `204` while `age` climbed
3066 → 3068 → 3182; only `*` produced a miss. httpjet has exactly two purge
forms (`peer_purge.rs`: `Purge::All`, `Purge::Tags`) and no URL-targeted purge.

The consequence was a stale shell served for the full `--xf-capsule-stale-secs`
window (3600s live) — the same failure class as the 2026-07-13 stale-content
incident that `scripts/cache_capsule_purge_test.sh` guards. The first deploy to
actually change the markup failed verification against a 50-minute-old page and
rolled itself back. **That was the check working.**

`a295856`

### The page still scrolled, because the forum chrome did

**Fixed.** The chat no longer moved the page, but the page was still a document:
1886px against a 900px viewport, the app starting 451px down. On a phone 508px
of the first 844px screen — 60% — was chrome before the conversation began.

`/pages/ai` is now a locked app shell: `html`/`body` pinned to the viewport, the
chrome that no longer fits hidden (ad, page title, share buttons, breadcrumbs,
footer), and the forum header kept as the way back out since the bottom
breadcrumb is gone.

`a0a83ae`, `web:5f65344ba`

#### Google Auto Ads was dismantling the layout — three ways

This is the part worth reading before touching the shell again. Each behaviour
broke a working layout and was only found after shipping a fix for the previous
one.

1. **Ablation.** Auto Ads writes `height: auto !important` as an *inline style*
   onto `.p-pageWrapper` — its term for neutralising an ancestor that would clip
   an ad, and a viewport-height box with `overflow: hidden` is exactly the shape
   it targets. An inline `!important` outranks any author stylesheet, so every
   height the shell set was correct and every one was silently overwritten.
2. **In-flow injection.** Moving the column onto `<body>` so the wrapper could
   grow survived the ablation, then lost to a 300px `.google-auto-placed` div
   injected directly into `<body>`, which became a flex sibling and took the
   same 300px back.
3. **Scroll-lock defeat.** With injected content present the page scrolled 258px
   despite `body { overflow: hidden }` — the usual overflow-propagation rule did
   not hold. `html` is now locked too.

`#root` is therefore `position: fixed`, offset by `--wf-shell-top`, and measures
nothing through document flow. Verified immune with all three applied at once:
ablation plus 848px of injected content → still unscrollable, zero header
overlap, chat 843px, composer flush.

`4bb57b9`

> **Recommendation, not yet done:** exclude `/pages/ai` from Auto Ads in the
> AdSense console. Everything above is a workaround for a script actively
> fighting a full-viewport layout, and it will keep finding new ways in.

#### A percentage height chain that looked correct and was not

`.p-body-content` is sized by its flex parent *stretching* it, and a
stretch-derived height is not "definite" — a `height: 100%` child resolves to
`auto` against it and falls back to content height. Identical in devtools; only
the used value gives it away. Measured `.p-body-content` 843px,
`.p-body-pageContent` 553px, through a rule that was the winning declaration.

Everything below is now `flex: 1 1 auto` with `min-height: 0`, which has no
definiteness requirement. `.p-body-content` keeps its percentage — removing it
too left the chain with nothing to size against and it grew to the transcript's
full 99340px. `App.tsx`'s wrappers are named `.wf-app` / `.wf-app-view` so the
shell can size them; `.wf-app-center` is the transient loading/error state.

`c284007`

#### Header offset

The shell offset used the header's *height*. Those match only when the header is
the first thing on the page — a staff bar or notice above it (members get these,
guests do not) moves it down without resizing it, and the chat rode over the
logo by exactly that much. Reproduced with a 44px bar: header bottom 101px,
shell top 57px, 44px overlap.

Now measures `getBoundingClientRect().bottom`. Watching covers the header, its
wrapper *and its siblings*: a sibling resizing changes no observed element's
size (found by growing the test bar 44→96px and getting 52px of overlap back),
and insertion changes no size at all, only position, so a `MutationObserver`
handles that separately.

`3009376`, `50ef907`, `src/utils/hostShell.ts`

### The forum's 280px ad moved into the chat

The breadcrumb AdSense unit (`ca-pub-7455498979488414`, slot `6778196821`) sat
above the chat at 280px, 390px on phones. Inside a viewport that no longer
scrolls that comes straight out of the conversation, so it is **relocated, not
dropped**: `AdSlot` renders the same slot as the last row of the shell in a
fixed 90px band (60px on phones), and removes the forum's copy from the DOM.

Both gates mirror the host rather than restating its policy — `isGuest`
reproduces the macro's `isMemberOf([1])` (members have never seen this unit and
must not start), and the presence of the AdSense loader stands in for being
embedded at all, so the standalone route renders nothing.

An unfilled band is handed back to the conversation, and **the decision is
final**: measured on production, the band collapsed as unfilled and filled ~20s
later, resizing the transcript 90px mid-conversation — the same class of shift
this whole change exists to remove. Unfilled now unmounts the slot rather than
hiding it, which also puts it beyond the site-wide `collapse.js`; an attribute
either script can toggle is not a decision.

`940b358`, `f483855`

### Verification

Measured on production, 625 samples at 40ms: `window.scrollY` `[0]`, document
height `[900]` (equal to the viewport, so no scroll range at all), transcript
`[671]`, composer gap `[0]`, header overlap `[0]` — every one a single constant.
Earlier, through an 8288px streamed answer, 1024 samples held the same way.
Checked at 1440×900, 900×700 and 390×844, the last two covering the ≤900px
branch where `app_body.less` puts `overflow: hidden` on an ancestor of `#root`.

Chrome before the conversation on mobile: **508px → the forum header alone**
(52px in the harness at 390×844; 57–60px in production depending on the host).

### Known gaps

- **Not verified while logged in.** Two changes in this round were correct for
  guests and wrong for members. The header-overlap fix was validated by
  *simulating* member chrome (insert/grow/shrink/remove, zero overlap
  throughout), not by observing a real member session.
- **Auto Ads remain enabled** on this page; see the recommendation above.
- A local harness reproducing the host box model
  (`body { overflow-y: scroll }`, the 280px ad, the ≤900px `overflow: hidden`
  branch) passed while production failed, three deploys running — it has no
  AdSense, so it cannot reproduce any of the ablation behaviour. **For an embed,
  the host page is the only real test environment.**
