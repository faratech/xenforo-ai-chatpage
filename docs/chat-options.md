# Source checks, thread references and temporary chat

All three features are optional. A version 1 capability response can include
`source_check`, `public_threads` and `temporary` under `features`. Only a literal
`true` enables a control. Ordinary chat continues to use the original message
payload, streaming terminal event, conversation and replay lifecycle. Servers
must reject unknown actions before inspecting message text.

When a member also selects a device, project or staged file, the combined
request uses `options_version=2`. [Workspace and privacy](chat-workspace.md)
describes the one-question behavior and the separate answer editor.

## Check a claim

Choose a source in the composer, optionally after highlighting a passage and
choosing **Ask about selection**. Add or edit the question and press Send.
The choice returns to **Automatic** after a successful send. Automatic adds
no source check.

- **Check Microsoft** allows Microsoft Learn documentation and code samples
  and the Microsoft support article lookup and search operations.
- **Find similar forum threads** allows public WindowsForum thread and post
  searches and reads. It excludes the KB operations hosted on the same server.

The client sends `action=chatWithOptions`, `options_version=1` and a
`source_scope` of `microsoft` or `forum`. Tool names come from the server.
The server restricts the allowed operations after applying other permissions.
The selected tools must keep independent catalog identities across a conversation.
An unavailable selected source is never a request to do a wider search.

An expandable list distinguishes results the lookup **found** from pages
the final answer **cited**. Only safe result links from completed, allowed
lookups belong here. **Could not verify** means no usable result was returned.
A citation indicates a link match and does not assess the truth of a claim.

## Ask about a public thread

A link ending in `/pages/ai/#thread=151` supplies only a numeric thread ID.
The app opens a new draft, clears the fragment and requests
`previewChatThread` with `thread_id`. The preview contains `id`, `title`,
`url`, `count` and `revision`. Nothing is sent to the model until Send.

The selected material is limited to public text excerpts from the opening
post and up to three recent replies. Quotes, attachments and embedded media
are omitted. Sending uses `chatWithOptions` with `public_thread` containing
only `id` and `revision`. The server reads the thread again as the current
visitor and as a guest before looking up a replay. Changes to the selected
posts, visibility, title, forum or latest post require a fresh preview.
Remove the reference to continue without it. The chat never posts to the forum.

A single request can include a thread and a source choice. The selected
excerpts are context, separate from the requested lookup. The turn fingerprint
binds the source, reference, question, history, reset and attachments. CAPTCHA
and automatic retries keep the captured selection and turn ID. Older requests
without these options retain their original fingerprint.

## Temporary chat

Choose **Chat actions → Temporary chat**. End it to resume the saved chat.
The normal draft must be safe to leave first. A temporary screen has no file
picker, external lookups, read-aloud, dictation, feedback, sharing, history,
export or completion notifications. It displays plain text. Reload, page exit,
back/forward restoration, account change and explicit End clear the screen.

The temporary request uses `action=temporaryChat`, `temporary_version=1`,
`text` and a bounded, alternating text `history` with at most ten complete
exchanges. Long earlier answers are clipped to 4,000 UTF-8 bytes. Interrupted
exchanges stay visible but do not become context for later requests. The server
checks the current identity, browser approval, block lists and usage limits.
It refuses ordinary conversation IDs, attachment handles and tool options.

WindowsForum keeps operational records for security, rate limiting, usage and
billing. Duplicate protection uses expiring opaque keys with a constant value.
The temporary route does not create a saved transcript, a provider conversation
or a replay copy. It requests a foreground response with `store=false`, no
previous response ID, no tools, and explicit prompt caching with no breakpoints.
It passes no message text to the usage tracker. It refuses to fall back to
ordinary chat when the temporary service is unavailable.

OpenAI can retain content for abuse monitoring for up to 30 days by default,
and longer when needed for safety or legal reasons. See
[OpenAI's data controls](https://developers.openai.com/api/docs/guides/your-data)
and [prompt caching policy](https://developers.openai.com/api/docs/guides/prompt-caching).
Temporary chat does not promise zero provider retention.
