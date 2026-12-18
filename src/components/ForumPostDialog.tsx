import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversation } from '../types';
import { APIError, ChatAPI } from '../services/api';
import { buildForumDraft, editedPostNotes, needsForumTopic, redactPost, type ForumPost } from '../services/forumDraft';
import { writeClipboardText } from './managementDialogHelpers';
import { ForumPostVerification } from './ForumPostVerification';
import { ForumPublisher } from './ForumPublisher';
import { forumId } from './forumCommon';
import { Spinner } from './StartupPrimitives';
import {
  NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeTextField,
} from './NativeDialog';

interface Props {
  initialPost?: ForumPost;
  manual?: boolean;
  mayPublish?: boolean;
  onCarryDraft?: (draft: ForumPost | null) => void;
  conversation: Conversation;
  draft: string;
  onClose: () => void;
  onGenerated: () => void;
}

interface Request {
  id: string;
  notes: string[];
  revision: number;
  verifying?: boolean;
  token?: string;
}

interface Editor {
  post: ForumPost;
  revision: number;
  alternative?: ForumPost;
  generated?: boolean;
  previous?: ForumPost;
}

function requestFor(notes: string[], revision: number): Request | null {
  if (!notes.length) return null;
  return { id: forumId(), notes, revision };
}

const topicPrompt = 'What should the post be about? Add a question or describe the issue below, then choose Write with AI.';

function errorNotice(error: unknown): string {
  if (error instanceof APIError) {
    if (error.code === 'post_needs_topic') return topicPrompt;
    if (error.code === 'rate_limited') return 'Please wait before requesting another AI draft.';
    if (error.code === 'draft_in_progress') return 'A draft is already being written. Try again shortly.';
    if (error.code === 'captcha_required') return 'Verification didn’t finish. Try the security check again.';
    if (error.code === 'invalid_post_notes') return 'Remove sensitive details or long logs before trying again.';
    if (error.code === 'draft_incomplete' || error.status === 502) return 'The draft didn’t pass the checks. Add a specific question or error and try again. Your text is still here.';
    if (error.code?.startsWith('csrf') || error.code?.startsWith('identity')) {
      return 'Your session needs a refresh. Copy any edits before reloading.';
    }
  }
  return 'AI writing is unavailable. You can still edit and copy your draft.';
}

/** Mounting follows an explicit Write a support post action. Never watch live
 * chat text for changes or send edits until the author requests a rewrite. */
export function ForumPostDialog({ conversation, draft, onClose, onGenerated, mayPublish, initialPost, manual, onCarryDraft }: Props) {
  const [source] = useState(() => initialPost
    ? { ...initialPost, notes: [], omitted: false, needsTopic: false } : buildForumDraft(conversation, draft));
  const [publishing, setPublishing] = useState(false);
  const [carrying, setCarrying] = useState(false);
  const [editor, setEditor] = useState<Editor>(() => ({
    post: { title: source.title, body: manual ? source.notes.join('\n\n') : source.body }, revision: 0,
  }));
  const [job, setJob] = useState(() => manual ? null : requestFor(source.notes, 0));
  const [lastNotes, setLastNotes] = useState(source.notes);
  const [notice, setNotice] = useState('');
  const [copying, setCopying] = useState(false);
  const active = useRef<AbortController | null>(null);
  const { post, previous, alternative } = editor;
  const title = redactPost(post.title);
  const body = redactPost(post.body);
  const needsReview = title !== post.title || body !== post.body;
  const resume = useCallback((token: string) => {
    setJob(current => current?.verifying ? { ...current, verifying: false, token } : current);
  }, []);

  useEffect(() => {
    if (!job || job.verifying) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    // Defer dispatch until mount cleanup has run in development Strict Mode.
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      try {
        const result = await ChatAPI.draftForumPost(job.notes, job.id, { signal, captchaToken: job.token });
        if (signal.aborted) return;
        setEditor(current => current.revision !== job.revision
          ? { ...current, alternative: result }
          : { post: result, previous: current.post, revision: current.revision, generated: true });
        setJob(null);
        onGenerated();
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof APIError && error.code === 'captcha_required' && !job.token) {
          setJob({ ...job, verifying: true });
        } else {
          setJob(null);
          setNotice(errorNotice(error));
        }
      }
    });
    return () => controller.abort();
  }, [job, onGenerated]);

  const edit = (next: ForumPost) => {
    if (carrying) { onCarryDraft?.(null); setCarrying(false); }
    setNotice('');
    setEditor(current => ({ ...current, post: next, revision: current.revision + 1, generated: false }));
  };
  const stop = () => {
    active.current?.abort();
    setJob(null);
    setNotice('Your text is ready for local editing.');
  };
  const close = () => {
    active.current?.abort();
    if (carrying) onCarryDraft?.(null);
    onClose();
  };
  const write = () => {
    if (job || needsReview) return;
    const notes = editor.revision === 0 && source.notes.length ? source.notes : editedPostNotes(post);
    if (!notes.length) {
      setNotice(needsForumTopic(body) ? topicPrompt :
        'Use up to 8 short lines including the title, each at most 650 characters. Leave out links, logs and private details.');
      return;
    }
    setNotice('');
    setLastNotes(notes);
    setJob(requestFor(notes, editor.revision));
  };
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
  if (publishing && mayPublish) {
    return <ForumPublisher initial={post} onGenerated={onGenerated} onClose={onClose}
      onBack={value => { edit(value); setPublishing(false); }} />;
  }
  return (
    <NativeDialog open fullWidth onClose={close} className="wf-post-dialog"
      aria-labelledby="wf-post-title" aria-describedby="wf-post-review">
      <NativeDialogTitle id="wf-post-title">Forum post draft</NativeDialogTitle>
      <NativeDialogContent className="wf-forum-draft" dividers>
        {job?.verifying && <ForumPostVerification onToken={resume} />}
        <div className="wf-writing-status" role="status" tabIndex={-1}
          data-autofocus={source.notes.length ? 'true' : undefined}>
          {job && !job.verifying ? (
            <><Spinner size={16} aria-hidden /> Writing with AI… You can edit while you wait.</>
          ) : needsReview ? 'Remove possible private details before copying or rewriting.'
            : alternative ? 'Your edits are intact. An AI version is ready to compare.'
              : notice || (editor.generated ? 'AI draft ready. Check the facts before sharing.'
                : initialPost ? 'Your draft is here. Review the text before posting.'
                : !job && !source.notes.length ? source.needsTopic ? topicPrompt
                  : 'Describe your issue below, then choose Write with AI.' : '')}
        </div>
        {alternative && (
          <details className="wf-post-alternative">
            <summary>Compare AI version</summary>
            <strong>{alternative.title}</strong>
            <p>{alternative.body}</p>
            <button type="button" className="wf-btn wf-btn-outlined" onClick={() => {
              setEditor({ post: alternative, previous: post, revision: editor.revision, generated: true });
              setNotice('');
            }}>Use AI version</button>
            <button type="button" className="wf-btn" onClick={() => {
              setEditor({ ...editor, alternative: undefined });
              setNotice('Kept your edits.');
            }}>Keep my edits</button>
          </details>
        )}
        <NativeTextField label="Post title" maxLength={150} multiline minRows={2} value={post.title}
          placeholder="A short, searchable title" onChange={e => {
            edit({ ...post, title: e.target.value.replace(/[\r\n]+/g, ' ') });
          }} />
        <NativeTextField label="Post preview" multiline minRows={9} maxLength={8000} value={post.body}
          autoFocus={!source.notes.length} placeholder="What happened? Include any error code and what you tried."
          onChange={e => edit({ ...post, body: e.target.value })} />
        {needsReview && <button type="button" className="wf-btn wf-btn-outlined" onClick={() => {
          edit({ title, body });
          setNotice('Suggested redactions applied. Check the text before sharing.');
        }}>Redact sensitive details</button>}
        {previous && !job && !alternative && (
          <button type="button" className="wf-btn wf-btn-sm" onClick={() => {
            setEditor({ post: previous, revision: editor.revision + 1, alternative: post });
            setNotice('');
          }}>Restore previous text</button>
        )}
        <p id="wf-post-review">
          Each AI draft counts toward your usage. Files and assistant replies are excluded.
          Check for private details before sharing. Nothing is posted automatically.
        </p>
        {lastNotes.length > 0 && (
          <details className="wf-post-notes">
            <summary>Text used for this draft</summary>
            <ol>{lastNotes.map((note, index) => <li key={index}>{note}</li>)}</ol>
          </details>
        )}
        {source.omitted && <p>Some notes were left out. Add any missing details in your own words.</p>}
        {onCarryDraft && !job && !alternative && title.trim() && body.trim() && !needsReview && (
          <div className="wf-forum-handoff">
            <a href="/login/" target="_blank" rel="noopener noreferrer" onClick={() => {
              onCarryDraft({ title, body });
              setCarrying(true);
            }}>Sign in to post on WindowsForum</a>
            {carrying && <>
              <p>Return to this tab within five minutes to choose whether to keep this draft.</p>
              <button type="button" className="wf-btn" onClick={() =>
                window.dispatchEvent(new Event('wf-chat-identity-changed'))}>Check sign-in</button>
            </>}
          </div>
        )}
      </NativeDialogContent>
      <NativeDialogActions>
        <button type="button" className="wf-btn" onClick={close}>Close</button>
        {job ? (
          <button type="button" className="wf-btn wf-btn-outlined" onClick={stop}>
            {job.verifying ? 'Skip AI' : 'Stop'}
          </button>
        ) : !alternative && (
          <button type="button" className="wf-btn wf-btn-outlined"
            disabled={needsReview || !body.trim() || copying} onClick={write}>
            {editor.generated || (editor.revision > 0 && source.notes.length > 0) ? 'Rewrite with AI' : 'Write with AI'}
          </button>
        )}
        <button type="button" className={mayPublish ? 'wf-btn' : 'wf-btn wf-btn-contained'}
          disabled={!!job || needsReview || copying || !title.trim() || !body.trim()} onClick={copy}>Copy draft</button>
        {mayPublish && !job && !alternative && (
          <button type="button" className="wf-btn wf-btn-contained" disabled={needsReview || !body.trim() || !title.trim()}
            onClick={() => setPublishing(true)}>Choose forum</button>
        )}
      </NativeDialogActions>
    </NativeDialog>
  );
}
