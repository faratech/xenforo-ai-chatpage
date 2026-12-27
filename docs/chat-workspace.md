# Workspace and privacy

Open the pin beside the composer or choose **Chat actions → My workspace**.
On small screens use the menu. The workspace belongs to the signed-in account.

## Choose what to include

**Devices** lets you save a Windows edition, OS build, device type and answer
style. Each field is optional. A profile must have at least one detail.
Chat does not detect your hardware or read diagnostic settings. Avoid serial
numbers, passwords, personal identifiers and private data in labels and notes.

**Projects** groups existing saved chats. Choose **All saved chats** to add
or remove them, then **In project** to search the group's titles and message
text. The search runs on account records and returns titles, up to 250 per
query. The existing limit on new account conversations still applies.
Grouping a chat, moving it between projects, or deleting a project leaves the
conversation and its draft intact. Deleting a saved chat removes its links.

**Save** keeps an item for later. **Save and use** or **Use for this question**
includes it in the next question. Review the selection above the composer and
use the × button to omit an item. A question can use one device and one project.
Changing chats clears the selection. Projects never fetch sibling messages
for the model. Branches, public snapshot links and temporary chat do not carry
the selection.

For a selected question the AI receives the chosen fields, project instructions
and pinned notes as user input, plus the question, any approved attachments or
public thread excerpts and bounded history from this chat. Automatic uses no
tools for these turns. Selecting Microsoft or Forum permits a scoped lookup,
which can send search terms to that source. [Compare Microsoft and WindowsForum](chat-options.md#compare-both-sources)
uses a separate search field you fill in for both sources. The provider request uses
`store: false` and no conversation or previous response ID. Provider safety
processing and usage accounting still apply. A subsequent ordinary turn may
rebuild context from up to 20 visible history items, each up to 4,000 bytes.

Saved user turns contain the selected IDs and revisions. Exact replays can
return the original answer. If a new attempt finds an item changed, removed or
expired, review the current item before sending again. A reply can mention what
you supplied. Deleting a profile or project cannot retract information that
already appears in a chat, downloaded copy or shared snapshot.

## Edit an answer

Choose **Edit a copy** on a completed reply. Work with Markdown, a configuration
file or PowerShell. **Use code block** extracts the first recognized snippet.
**Original answer** always shows the source. Undo, restore the original, copy
text or download a text file. The editor never runs a script or renders HTML.
Review commands and configuration before using them.

Only **Propose edit** makes an AI request. It sends the current text, format
and editing instruction without history, attached files, device or project.
The editor displays a separate proposal. **Apply edit** changes your working
copy. Stopping or losing the stream leaves it unchanged. **Save** stores a
private copy with its original and current text. Guest edits are in memory
until the editor closes. Download them before leaving.

Open **Changes from original** after typing, or review **Changes from your copy**
when an AI edit finishes. Minus and plus signs mark removed and added lines.
Numbers follow the corresponding version. The comparison preserves whitespace,
including line endings and a missing final newline. For large changes, read
the two complete texts directly. Applying an edit is optional and reversible.

## Compare alternate replies

When a chat has alternate approaches, select **Compare replies** above the
composer. Choose an approach and a completed reply on each side. **Swap replies**
reverses the order. On phones the second reply appears below the first.
The comparison reads plain text from the available chats on this device.
Opening it makes no AI request and leaves the draft and both replies intact.

## Files

Members can stage up to four files per question. [Staged files](staged-attachment-restoration.md)
explains recovery and what to do when a file expires.

Choose, paste or drop screenshots to [review images](staged-attachment-restoration.md#review-images)
in the browser. You can crop and cover private details before upload.

Selecting a PDF opens a consent screen. **Extract text** transfers the original
to the forum server for temporary processing. The worker reads text-bearing PDFs
of up to 8 MiB and 40 pages. The upload is discarded after processing. Scans,
encrypted PDFs, Office documents and OCR are outside this pilot. Reading order
and spacing may change. Check the numbered page labels and redact sensitive
details. **Upload reviewed selection** attaches only the edited text as
`.pdf.reviewed.txt`. The 128 KiB total text budget includes the labels and
all other attached text. Sending the chat is a separate action. A file shown
as supplied may have been included without being cited by the model.

## Account controls

You can save up to 24 devices, 50 projects and 50 answer copies. Limits are
measured in UTF-8 bytes. Names allow 160 bytes, instructions 4 KiB, each of 10
pinned notes 1,200 bytes and each original and working text 64 KiB. Items expire
365 days after their last save. An expired item becomes unavailable immediately
and is removed by bounded maintenance. Each record has its own revision. A
conflict keeps your current edit visible so you can copy it before reopening.

**Chat actions → Account data** exports saved items, group membership, chats and
file metadata as JSON. File bodies are excluded. **Delete all saved chat data**
removes the workspace and staged references along with other saved product data.
A content-free guard rejects stale writes for up to a year. Provider conversation
cleanup and billing records follow separate policies. Clearing messages in one
chat preserves drafts, project membership, saved copies and unsent attachments.

## Integration

The optional version 1 capability response exposes `answer_editor`, `workspace`,
`staged_files` and `pdf_review`. Account features require a valid
`workspace_generation`. Writes send `generation` and `expected_revision`.
Use zero for a new record and the exact current revision for updates and
deletes. Deletion also requires `intent: "delete_item_v1"`. Reads and writes
use the normal identity, session and CSRF protections through `ChatAPI`.

A question with account context or staging uses `chatWithOptions` version 2.
One-turn context refers to a device or project by ID and revision. Source-only
and thread-only requests retain version 1. A compatible host checks identity,
ownership, generation and revision before contacting the model. Copy revisions
use `reviseChatCopy` version 1 on an isolated route. In both paths only a
`chat.stream.completed` event confirms a complete response. Keep optional
features disabled until the corresponding host storage and routes are ready.
