# Diagnostics and branches

Two optional member features on top of ordinary chat: reviewed Windows text
diagnostics, and preserved conversation branches. Model selection, XenForo
identity, Turnstile approval and provider budgets are unaffected.

A third feature, guided support cases with structured check cards, was removed
on 2026-12-16. It had never been switched on and its four empty tables were
dropped. `openai_chatpage_conversation_context.support_case_id` remains and is always NULL.

## Rollout flags

Both default to `0`. PHP reads them on each request, and the capability response
fails closed until the companion tables exist.

| Setting | Capability |
| --- | --- |
| `CHATPAGE_DIAGNOSTICS_ENABLED` | Local text review/redaction, LOG/XML/NFO uploads and numbered submitted evidence |
| `CHATPAGE_BRANCHES_ENABLED` | Edit/regenerate into linked conversations, with selected destination-bound file copies |

## Installation

1. The PHP endpoint requires `scripts/chat-support-contract.php` and
   `scripts/chat-support-runtime.php` at the application path.
2. Inspect `php scripts/migrate-chat-support.php`. The default mode prints DDL
   without opening a database; `--apply` adds the companion tables and does not
   rewrite existing transcripts.
3. Run the PHP predicate/product/support suites and `npm run check`, then deploy
   from a clean commit. A frontend rollback retains the additive schema.

## Contracts and data boundaries

- `getChatCapabilities` advertises flags and authoritative attachment budgets.
  Older backends leave the features disabled.
- Turns carry integer `support_contract_version: 1` when either feature is on.
  New fingerprints include the selected evidence and normalized recovery history;
  clients that omit the version keep their original fingerprint.
- `forkConversation` takes a source revision, fork message, operation and explicit
  file selection. Each branch is a regular saved transcript with immutable lineage.
  The server copies only authorized selected files into new handles and checks quotas.
- `chat.context`, `chat.evidence` and `chat.activity` events carry bounded public
  presentation data. `chat.stream.completed` remains the application terminal;
  provider completion alone does not finish a tool chain.
- Canonical response details live separately from client-submitted transcript JSON.
  Public shares omit them. Private exports include the selected branch's details and
  lineage, never its siblings, and use JSON version 2 when those fields are present.
- Local storage uses principal-scoped v5 keys. V4 remains readable and is retained
  through quota failures. Case fields in older saved chats are ignored.

Text review accepts UTF-8 and BOM-marked UTF-16. The browser uploads an explicitly
reviewed UTF-8 derivative. Source line ranges refer to that derivative; raw originals
stay local during review. Suggestions cannot identify every secret, so the editable
preview remains the decision point. Binary dumps, EVTX, archives and PDF processing
are not supported.

## Qualification

`node scripts/evaluate-support.mjs` validates the 30-case synthetic corpus offline.
Use its captured-response options to compare baseline and candidate responses.
Lexical fixture scores aid human review; they do not establish factual correctness.

See [upstream provenance](sources/upstream-reuse.md) for pinned source references.
