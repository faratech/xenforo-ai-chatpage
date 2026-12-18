import { useCallback, useEffect, useRef, useState } from 'react';
import { APIError, ChatAPI } from '../services/api';
import { redactPost, type ForumPost } from '../services/forumDraft';
import type { Destination, ForumItem, ForumReview, Publication, WriteResult } from '../services/memberForum';
import { NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle, NativeTextField } from './NativeDialog';
import { ForumPostVerification } from './ForumPostVerification';
import { forumId, forumLink, forumNotice, useForumAssistant } from './forumCommon';
import { writeClipboardText } from './managementDialogHelpers';

interface Props {
  initial: ForumPost;
  reply?: ForumItem;
  contextIds?: number[];
  assisted?: boolean;
  mayAssist?: boolean;
  onBack: (post: ForumPost) => void;
  onClose: () => void;
  onGenerated: () => void;
}

interface Approval extends ForumReview {
  draft: Publication;
  expiry: number;
}

// Suggestions only use the available destinations. The server never substitutes a board.
export function suggestedForum(boards: Destination[], text: string): number {
  const match = /\b(wi-?fi|ethernet|dhcp|router|network|dns)\b/i.test(text) ? /network/i
    : /\b(hardware|keyboard|dock|monitor|mouse|cpu|gpu|motherboard|usb)\b/i.test(text) ? /hardware/i
    : /\b(security|defender|malware|virus)\b/i.test(text) ? /security/i : /help and support/i;
  return boards.find(b => match.test(b.title))?.id ?? boards.find(b => /help and support/i.test(b.title))?.id ?? 0;
}

const uncertain = (error: unknown) => !(error instanceof APIError)
  || !error.status || error.status >= 500 || error.code === 'forum_response';

export function ForumPublisher({ initial, reply, contextIds, assisted, mayAssist, onBack, onClose, onGenerated }: Props) {
  const { title } = initial;
  const [body, setBody] = useState(initial.body);
  const [watch, setWatch] = useState(false);
  const [quote, setQuote] = useState(false);
  const [boards, setBoards] = useState<Destination[]>();
  const [needsVerification, setNeedsVerification] = useState(false);
  const [destination, setDestination] = useState(0);
  const [prefix, setPrefix] = useState(0);
  const [load, setLoad] = useState(0);
  const [review, setReview] = useState<Approval>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'review' | 'publish' | 'lookup'>();
  const [lookup, setLookup] = useState('');
  const [receipt, setReceipt] = useState<WriteResult>();
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const focus = useRef<HTMLDivElement>(null);
  const board = boards?.find(b => b.id === destination);
  const safe = redactPost(body);
  const sensitive = safe !== body;
  const ai = useForumAssistant(onGenerated);
  const { start, stop } = ai;
  const candidate = ai.result && 'body' in ai.result ? ai.result.body : '';
  const [suggestion, setSuggestion] = useState('');
  const basis = useRef('');
  const postText = initial.title + ' ' + initial.body;
  const canReview = !!body.trim() && !sensitive && !ai.busy && !ai.challenge
    && (reply || (title.trim() && board && (!board.required || prefix)));
  const nativeUrl = forumLink(reply?.latest ?? reply?.url ?? board?.url ?? '/forums/');
  const submitting = busy === 'publish' || busy === 'lookup';

  useEffect(() => {
    const prevent = (e: Event) => e.preventDefault();
    window.addEventListener('wf-chat-save-before-update', prevent);
    return () => {
      active.current?.abort();
      window.removeEventListener('wf-chat-save-before-update', prevent);
    };
  }, []);

  useEffect(() => {
    if (reply) return;
    const ctrl = new AbortController();
    void ChatAPI.memberForum('getForumDestinations', {}, ctrl.signal).then(data => {
      if (ctrl.signal.aborted) return;
      setBoards(data.forums);
      setNeedsVerification(!!data.needsVerification);
      setDestination(suggestedForum(data.forums, postText));
      if (!data.forums.length) setNotice('There are no available public discussion forums for this account.');
    }).catch(error => {
      if (!ctrl.signal.aborted) { setBoards([]); setNotice(forumNotice(error)); }
    });
    return () => ctrl.abort();
  }, [load, reply, postText]);

  useEffect(() => {
    if (!reply || !assisted || !mayAssist) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) start({ mode: 'reply', ids: contextIds ?? [reply.id] });
    });
    return () => { cancelled = true; };
  }, [assisted, mayAssist, contextIds, reply, start]);

  useEffect(() => {
    if (!candidate) return;
    if (!body.trim() && body === basis.current) setBody(candidate);
    else setSuggestion(candidate);
    stop();
  }, [body, candidate, stop]);

  const invalidate = useCallback(() => {
    setToken('');
    setReview(undefined);
  }, []);
  useEffect(() => {
    if (!review || submitting) return;
    const timer = window.setTimeout(() => {
      invalidate();
      setNotice('Review expired. Your text is still here.');
    }, Math.max(0, review.expiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [review, submitting, invalidate]);
  useEffect(() => {
    focus.current?.focus({ preventScroll: true });
  }, [review, receipt, lookup]);

  const recover = async (id: string, ctl: AbortController) => {
    setBusy('lookup');
    setLookup(id);
    invalidate();
    try {
      const state = await ChatAPI.memberForum('getForumPostStatus', { request_id: id }, ctl.signal);
      if (ctl.signal.aborted) return;
      if (state.state === 'pending') {
        setNotice('Delivery pending. Check status again shortly.');
      } else {
        setReceipt(state);
        setLookup('');
        setNotice('');
      }
    } catch (error) {
      if (ctl.signal.aborted) return;
      if (error instanceof APIError && error.code === 'review_expired') {
        setLookup('');
        setNotice('The confirmation has expired. Check the forum before requesting another review.');
      } else setNotice('Delivery uncertain. Check status before posting again.');
    }
  };
  const act = async (action: 'review' | 'publish' | 'lookup') => {
    if (active.current || busy || receipt) return;
    if (!navigator.onLine) {
      setNotice('You’re offline. Your text is still here. Nothing is queued.');
      return;
    }
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(action);
    setNotice('');
    try {
      if (action === 'lookup') {
        await recover(lookup, ctl);
      } else if (action === 'review') {
        if (!canReview) return;
        const draft: Publication = reply
          ? { kind: 'reply', source: reply.id, revision: reply.revision, body: body.trim(), watch, quote }
          : { kind: 'thread', forum: destination, prefix, title: title.trim(), body: body.trim(), watch };
        const id = forumId();
        const data = await ChatAPI.memberForum('previewForumPost', { request_id: id, draft }, ctl.signal);
        if (ctl.signal.aborted) return;
        if (data.request_id !== id || !/^[a-f0-9]{64}$/.test(data.confirmation)
          || data.review?.kind !== draft.kind || data.review.body !== draft.body || !data.review.author
          || !data.review.title || !data.review.forum || !Number.isFinite(data.validFor)) {
          throw new APIError('Invalid preview');
        }
        setSuggestion('');
        setReview({ ...data, draft, expiry: Date.now() + Math.min(data.validFor, 120) * 1000 });
      } else if (review && (!review.siteKey || token)) {
        if (Date.now() >= review.expiry) {
          invalidate();
          setNotice('Review expired. Review your text again.');
          return;
        }
        const response = await ChatAPI.memberForum('publishForumPost', {
          request_id: review.request_id, draft: review.draft, confirmed: true,
          confirmation: review.confirmation, ...(token ? { captcha_token: token } : {}),
        }, ctl.signal);
        if (ctl.signal.aborted) return;
        if (!['posted', 'moderated', 'unavailable'].includes(response.state)) {
          await recover(review.request_id, ctl);
        } else {
          setReceipt(response);
          invalidate();
        }
      }
    } catch (error) {
      if (ctl.signal.aborted) return;
      if (action === 'publish' && review && uncertain(error)) {
        await recover(review.request_id, ctl);
      } else {
        if (action === 'publish') {
          if (error instanceof APIError && error.code === 'posting_challenge') setToken('');
          else invalidate();
        }
        setNotice(forumNotice(error));
      }
    } finally {
      active.current = null;
      if (!ctl.signal.aborted) setBusy(undefined);
    }
  };

  const leave = () => {
    if (submitting) return;
    if (receipt || lookup) { onClose(); return; }
    if (review && reply) { invalidate(); return; }
    onBack({ title, body });
  };
  const sendLabel = reply ? 'Post reply' : 'Post thread';
  const preview = review?.review;
  const heading = receipt ? 'Submission status' : lookup ? 'Check delivery'
    : preview ? 'Confirm public post' : reply ? 'Reply in thread' : 'Post to WindowsForum';
  const authoring = !preview && !receipt && !lookup;
  const copy = () => {
    void writeClipboardText(reply ? body : title + '\n\n' + body)
      .then(() => setNotice('Text copied.'), () => setNotice('Select the text and copy it manually.'));
  };
  return (
    <NativeDialog open fullWidth onClose={leave} className="wf-post-dialog wf-member" aria-labelledby="wf-public-title">
      <NativeDialogTitle id="wf-public-title">{heading}</NativeDialogTitle>
      <NativeDialogContent className="wf-forum-draft" dividers>
        <div ref={focus} role="status" tabIndex={-1} className="wf-forum-status">
          {busy === 'publish' ? 'Posting…' : busy === 'lookup' ? 'Checking the forum…' : notice}
        </div>
        {receipt && (receipt.state === 'posted' ? <>
          <h3>{reply ? 'Reply posted' : 'Thread posted'}</h3>
          <a href={forumLink(receipt.url)} target="_blank" rel="noopener noreferrer">Open your post</a>
        </> : receipt.state === 'moderated'
          ? <p>Awaiting moderation. Your post is pending approval and is not public yet.</p>
          : <p>Submission received. The post is no longer available.</p>)}
        {preview && <>
          <div className="wf-forum-audience">Public · Posting as <strong>{preview.author}</strong> in <strong>{preview.forum}</strong></div>
          <h3>{preview.prefix && <span>{preview.prefix} · </span>}{preview.title}</h3>
          {preview.quoted && <blockquote><strong>{preview.quoted.author}</strong><p>{preview.quoted.text}</p></blockquote>}
          <p className="wf-forum-text">{preview.body}</p>
          <p className="wf-forum-secondary">
            {preview.watch ? 'Watch this discussion. Existing email settings stay unchanged.' : 'Your forum watch preferences apply.'}
            {' '}Your chat and files stay private. Check names and personal details before publishing.
          </p>
          {review?.siteKey && !token && <ForumPostVerification siteKey={review.siteKey} onToken={setToken} />}
        </>}
        {authoring && <>
          {reply ? <>
            <div><strong>{reply.title}</strong><p className="wf-forum-secondary">{reply.author} · {reply.forum}</p></div>
            {reply.excerpt && <blockquote>{reply.excerpt}</blockquote>}
            {reply.canQuote && <label><input type="checkbox" checked={quote} disabled={!!busy}
              onChange={e => setQuote(e.target.checked)} /> Include this member’s verified quote</label>}
          </> : <>
            {needsVerification && <a href="/account/security" target="_blank" rel="noopener noreferrer">Set up two-step verification or a passkey to post</a>}
            <label className="wf-forum-field">Forum
              <select disabled={!!busy || !boards?.length} value={destination} onChange={e => {
                setDestination(Number(e.target.value)); setPrefix(0); setNotice('');
              }}>
                <option value={0}>{boards ? 'Choose a forum' : 'Loading forums…'}</option>
                {boards?.map(b => <option value={b.id} key={b.id}>{b.title}</option>)}
              </select>
            </label>
            {boards?.length === 0 && <button className="wf-btn" type="button" onClick={() => {
              setBoards(undefined); setLoad(n => n + 1); setNotice('');
            }}>Retry forums</button>}
            {!!board?.prefixes.length && <label className="wf-forum-field">Prefix{board.required && ' (required)'}
              <select value={prefix} disabled={!!busy} onChange={e => setPrefix(Number(e.target.value))}>
                <option value={0}>{board.required ? 'Choose a prefix' : 'No prefix'}</option>
                {board.prefixes.map(p => <option value={p.id} key={p.id}>{p.title}</option>)}
              </select>
            </label>}
            <strong>{title}</strong>
          </>}
          {reply && <NativeTextField label="Your reply" value={body} multiline minRows={6} maxLength={8000}
            disabled={!!busy} onChange={e => { setBody(e.target.value); setNotice(''); }} />}
          {reply && sensitive && <button type="button" className="wf-btn" onClick={() =>
            setBody(safe)}>Redact sensitive details</button>}
          {ai.challenge && <ForumPostVerification onToken={ai.verify} />}
          {ai.error && <p role="status">{ai.error}</p>}
          {ai.busy && <p role="status">Drafting a reply… Your edits will be preserved.</p>}
          {suggestion && <div className="wf-post-alternative"><p>{suggestion}</p>
            <button type="button" className="wf-btn" onClick={() => { setBody(suggestion); setSuggestion(''); }}>Use AI reply</button>
            <button type="button" className="wf-btn" onClick={() => setSuggestion('')}>Keep my edits</button>
          </div>}
          {reply && mayAssist && (ai.busy || ai.challenge ?
            <button className="wf-btn" type="button" onClick={stop}>Stop AI</button>
            : <div>
              <button className="wf-btn" type="button" disabled={!!busy || sensitive || body.length > 650}
                onClick={() => { basis.current = body; start({ mode: 'reply', ids: contextIds ?? [reply.id], notes: body }); }}>Draft with AI</button>
              <p className="wf-forum-secondary">Uses up to four public posts in this discussion and 650 characters of your reply. Counts toward AI usage.</p>
            </div>)}
          <label><input type="checkbox" checked={watch} disabled={!!busy}
            onChange={e => setWatch(e.target.checked)} /> Watch this thread without adding email alerts</label>
        </>}
        {(authoring || lookup) && <div className="wf-forum-links">
          <button type="button" className="wf-btn wf-btn-sm" disabled={!body.trim() || sensitive} onClick={copy}>Copy text</button>
          <a href={nativeUrl} target="_blank" rel="noopener noreferrer">{reply ? 'Review latest replies' : 'Open forum editor'}</a>
        </div>}
      </NativeDialogContent>
      <NativeDialogActions>
        {preview && <button type="button" className="wf-btn" disabled={submitting} onClick={onClose}>Cancel</button>}
        <button type="button" className="wf-btn" disabled={submitting} onClick={leave}>
          {receipt || lookup ? 'Close' : preview ? 'Edit' : reply ? 'Back' : 'Edit draft'}
        </button>
        {authoring && <button type="button" className="wf-btn wf-btn-contained" disabled={!canReview || !!busy}
          onClick={() => void act('review')}>{busy ? 'Checking…' : 'Review public post'}</button>}
        {review && <button type="button" className="wf-btn wf-btn-contained" disabled={!!busy || (!!review.siteKey && !token)}
          onClick={() => void act('publish')}>{sendLabel}</button>}
        {lookup && <button type="button" className="wf-btn wf-btn-contained" disabled={!!busy}
          onClick={() => void act('lookup')}>Check status</button>}
      </NativeDialogActions>
    </NativeDialog>
  );
}
