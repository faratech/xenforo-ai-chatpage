import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CaptchaRequiredError, ChatAPI } from '../services/api';
import { chatErrorText } from '../services/chatErrorPresentation';
import { useSecurityCheck } from '../services/turnstile';
import { generateTurnId } from '../utils/ids';
import { InputArea } from './InputArea';
import type { ChatMessageHistoryItem } from '../types';

type Pair = { question: string; answer: string; incomplete?: boolean };
const encoder = new TextEncoder();
const noop = () => {};

/** This screen never mounts the saved chat, uploads, sharing or speech stores. */
export function TemporaryChat({ onEnd }: { onEnd: () => void }) {
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [draft, edit] = useState('');
  const [active, setActive] = useState<Pair>();
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState<{ resume: (token: string) => void }>();
  const field = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const follow = useRef(true);
  const bytes = encoder.encode(draft).length;

  useLayoutEffect(() => {
    const end = () => {
      controller.current?.abort();
      flushSync(onEnd);
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) end(); };
    window.addEventListener('pagehide', end);
    window.addEventListener('pageshow', restored);
    window.addEventListener('wf-chat-identity-changed', end);
    return () => {
      controller.current?.abort();
      window.removeEventListener('pagehide', end);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('wf-chat-identity-changed', end);
    };
  }, [onEnd]);
  useLayoutEffect(() => {
    if (pane.current && follow.current) pane.current.scrollTop = pane.current.scrollHeight;
  }, [pairs, active, challenge]);

  useSecurityCheck(challenge, (pending, token) => {
    if (pending !== challenge) return;
    setChallenge(undefined);
    pending.resume(token);
  }, setError);

  const finish = (pair: Pair, problem = '') => {
    controller.current = null;
    setChallenge(undefined);
    setActive(undefined);
    if (pair.answer) setPairs(previous => [...previous, { ...pair, incomplete: !!problem }]);
    else if (revision.current === 0) edit(pair.question);
    setError(problem);
  };

  const send = () => {
    const question = draft.trim();
    if (!question || bytes > 4096 || controller.current) return;
    if (!navigator.onLine) { setError('Reconnect to send.'); return; }
    const abort = controller.current = new AbortController();
    const turnId = generateTurnId();
    const history: ChatMessageHistoryItem[] = [];
    for (const pair of pairs.filter(p => !p.incomplete).slice(-10)) {
      const { read } = encoder.encodeInto(pair.answer, new Uint8Array(4000));
      history.push({ role: 'user', content: pair.question }, { role: 'assistant', content: pair.answer.slice(0, read) });
    }
    follow.current = true;
    revision.current = 0;
    edit('');
    setActive({ question, answer: '' });
    const run = async (captchaToken?: string) => {
      if (abort.signal.aborted) return;
      setError('');
      let answer = '';
      let frame = 0;
      const paint = () => {
        frame = 0;
        if (!abort.signal.aborted) setActive({ question, answer });
      };
      try {
        const reply = await ChatAPI.sendMessage(question, {
          temporary: true, turnId, history, signal: abort.signal, captchaToken,
          onChunk(text) {
            const first = !answer;
            answer = text;
            if (first) paint();
            else if (!frame) frame = requestAnimationFrame(paint);
          },
        });
        if (!abort.signal.aborted) finish({ question, answer: reply.text });
      } catch (cause) {
        if (abort.signal.aborted) return;
        if (cause instanceof CaptchaRequiredError && !captchaToken) {
          setChallenge({ resume: run });
        } else {
          finish({ question, answer }, answer ? 'Reply interrupted.' : chatErrorText(cause));
        }
      } finally {
        if (frame) cancelAnimationFrame(frame);
      }
    };
    void run();
  };

  return (
    <div className="wf-chat-window" id="wf-chat-window">
      <div className="wf-chat-main wf-temporary">
        <div className="wf-chat-header">
          <div className="wf-header-title-wrap"><h2 className="wf-header-title">Temporary chat</h2></div>
          <button type="button" className="wf-btn wf-btn-sm wf-btn-outlined" onClick={onEnd}>End temporary chat</button>
        </div>
        <div ref={pane} className="chat-messages-container" role="region" aria-label="Temporary messages"
          onScroll={({ currentTarget: el }) => { follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64; }}>
          <div className="wf-msg-inner wf-private-note">
            <p>Text only. This chat stays out of history and clears when you end it, reload, leave the page or change accounts.</p>
            <p className="wf-note">Replies use up to 10 recent exchanges. WindowsForum keeps usage, billing and security records.
              OpenAI may retain content for abuse monitoring for up to 30 days, longer if needed for safety or by law.</p>
          </div>
          <div role="log" aria-live="polite">
            {(active ? [...pairs, active] : pairs).map((pair, i) => (
              <article className="wf-msg-article" key={i}>
                <div className="wf-msg-inner">
                  <div className="wf-user-row"><div className="wf-user-bubble">{pair.question}</div></div>
                  <div className="wf-assistant-bubble" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {pair.answer || (challenge ? 'Complete the security check.' : 'Thinking…')}
                  </div>
                  {pair.incomplete && <span className="wf-note">Incomplete reply</span>}
                </div>
              </article>
            ))}
          </div>
          {challenge && <div id="turnstile-container" className="wf-msg-inner" role="group" aria-label="Security check" />}
        </div>
        {error && <div className="wf-usage-panel" role="status">{error}
          {challenge && <button type="button" className="wf-btn" onClick={() => setChallenge({ ...challenge })}>Retry check</button>}
        </div>}
        <InputArea temporary input={draft} setInput={value => { revision.current++; edit(value); }}
          isLoading={!!active} isListening={false} isSpeechRecognitionSupported={false}
          isMuted voiceEnabled={false} onStartListening={noop} onStopListening={noop} onToggleMute={noop}
          textFieldRef={field} inputBytes={bytes} maxMessageBytes={4096}
          placeholder="Message in temporary chat" onSend={send} onStop={() => {
            controller.current?.abort();
            if (active) finish(active, 'Stopped.');
          }} />
      </div>
    </div>
  );
}
