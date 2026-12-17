import { useState } from 'react';
import type { Conversation } from '../types';
import { buildForumDraft, redactPost } from '../services/forumDraft';
import { writeClipboardText } from './managementDialogHelpers';
import {
  NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeTextField,
} from './NativeDialog';

interface Props {
  conversation: Conversation;
  draft: string;
  onClose: () => void;
}

/** A local snapshot. Updates to the chat cannot overwrite edits to the preview. */
export function ForumPostDialog({ conversation, draft, onClose }: Props) {
  const [post, setPost] = useState(() => buildForumDraft(conversation, draft));
  const [notice, setNotice] = useState('');
  const [copying, setCopying] = useState(false);
  const title = redactPost(post.title);
  const body = redactPost(post.body);
  const needsReview = title !== post.title || body !== post.body;
  const copy = async () => {
    if (needsReview || copying || !title.trim() || !body.trim()) return;
    setCopying(true);
    try {
      await writeClipboardText(`${title.trim()}\n\n${body.trim()}`);
      setNotice('Draft copied. Nothing has been posted.');
    } catch {
      setNotice('Clipboard permission unavailable. Select and copy the draft manually.');
    } finally { setCopying(false); }
  };
  return (
    <NativeDialog open fullWidth onClose={onClose} aria-labelledby="wf-post-title" aria-describedby="wf-post-review">
      <NativeDialogTitle id="wf-post-title">Forum post draft</NativeDialogTitle>
      <NativeDialogContent className="wf-forum-draft" dividers>
        <p id="wf-post-review">
          Only your text is used. Files and assistant replies are excluded.
          Review for personal details and replace any placeholders before sharing.
        </p>
        {post.omitted && <p>Some messages were left out. Add any important details below.</p>}
        <NativeTextField label="Post title" maxLength={150} multiline minRows={2} autoFocus value={post.title}
          placeholder="Summarize the issue" onChange={e => {
            setNotice('');
            setPost({ ...post, title: e.target.value.replace(/[\r\n]+/g, ' ') });
          }} />
        <NativeTextField label="Post preview" multiline minRows={10} maxLength={8000} value={post.body}
          onChange={e => {
            setNotice('');
            setPost({ ...post, body: e.target.value });
          }} />
        {needsReview && <button type="button" className="wf-btn wf-btn-outlined" onClick={() => {
          setPost({ ...post, title, body });
          setNotice('Suggested redactions applied. Check the text before sharing.');
        }}>Redact sensitive details</button>}
        <div role="status">{needsReview ? 'Remove possible personal or secret information before copying.' : notice}</div>
      </NativeDialogContent>
      <NativeDialogActions>
        <button type="button" className="wf-btn" onClick={onClose}>Close</button>
        <button type="button" className="wf-btn wf-btn-contained"
          disabled={needsReview || copying || !title.trim() || !body.trim()} onClick={copy}>Copy draft</button>
      </NativeDialogActions>
    </NativeDialog>
  );
}
