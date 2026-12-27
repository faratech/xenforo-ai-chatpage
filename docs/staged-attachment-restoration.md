# Restoring staged chat attachments

A staged attachment is an upload waiting for a question. To remove it, use
the × on its chip. If it was removed, used in another tab or expired, reattach
it with the paperclip or choose **Continue without missing files**. A network
failure leaves the references intact. Reconnect or choose **Retry file check**.
The default upload lifetime is seven days. Opening the chat does not extend it.

## Review images

Select, paste or drop a PNG, JPEG or WebP image. Review opens in your
browser. Drag a rectangle or enter **Left**, **Top**, **Width** and **Height**
in pixels. **Crop** keeps the selected area. **Cover area** fills it with
opaque pixels. Apply as many covers as needed. **Undo** reverses the last
change. Apply or clear any remaining selection before approving the image.

Check every image in the batch. **Cancel review** discards the entire pending
image selection without uploading it. When other files need review, finish
that step too. Only flattened PNGs with generic names leave the image editor.
The original filename and metadata stay on this device. Check the uncovered
pixels for sensitive information. Review is manual.

Each original must fit within 8 MiB and 40 megapixels. Converting to PNG can
increase the size. The reviewed PNG must fit within 8 MiB per file and 10 MiB
total for images. Crop further or choose fewer files if needed. Uploading a
reviewed image stages it for the draft. Sending remains a separate action.

## Data and recovery

- Version 1 of the separate `chat_pending_files` key contains an array of at
  most four opaque IDs per verified principal and conversation. The key uses
  escaped identity and conversation identifiers. Browser storage receives no
  file bytes, PDF previews, filenames or MIME data for the staged draft.
  The v5 history, draft clocks and sent-message attachment metadata are unchanged.
- The member-only `stageChatAttachment` operation activates the file and creates
  its staging reference atomically. Quotas still apply to reviewed derivatives.
  `uploadChatAttachment` remains available to older clients. Legacy ready files,
  fork copies and retired support-case records do not become staged retroactively.
- `validateChatStaging` takes `client_conversation_id`, `generation` and a bounded
  `attachment_ids` array. It requires CSRF, the current identity and the normal
  member session. `inventory: true` also includes outstanding references in this
  conversation so a tab can recover a committed upload after a crash or storage
  failure. The server returns only public metadata and an unavailable count.
  Unknown, removed, expired, consumed and out-of-scope handles yield no file data.
- Reopening a chat, reconnecting, another tab's storage event or an expiry
  timer triggers validation. Pending, malformed and failed results never count
  as verified files. A stale response cannot replace a newer local ID list.
  Only a verified inventory replaces the stored hints. Keep the text draft even
  if browser storage is full or the API is unavailable.

## Send and removal

The turn endpoint independently checks ownership, chat binding, expiry, state,
file path, size, MIME and hash before use. Its version 2 options carry
`file_intent: "staged"` for a new send. The server reserves all handles together
under the same locks used by removal. The durable consumed marker is written
before dispatch, so closing a tab immediately after sending cannot revive its
files. If removal wins, sending fails and the reader reviews the draft.

A sent attachment can still be needed to retry a failed question, restore
history or start an explicitly selected branch. A retry refers to the original
turn ID. Another ordinary send or a stale removal cannot claim the consumed
reference. Deleting a conversation retires its pending uploads. Deleting the
account's saved data clears the references, invalidates outstanding writes and
deletes or schedules cleanup of the files. The service worker still defers
updates during a review or while files are staged.

## Verification

`src/__tests__/staged-files.test.tsx` covers storage bounds, identity changes,
quota failures, expiry, stale responses and reconnects. `scripts/browser-workspace.mjs`
runs the PDF approval, redaction, reload, two-tab removal, reattachment and send
flow against a synthetic inventory. `scripts/browser-comparisons.mjs` checks
picker, paste, drop, batch cancellation, cropped dimensions, opaque pixels
and removal of the original filename and PNG text metadata in a real browser.
The host also needs database tests for
concurrent send and removal, withdrawal of account access, correct scoping,
retry, deletion, pruning and old clients. See [Workspace and privacy](chat-workspace.md)
for the other controls.
