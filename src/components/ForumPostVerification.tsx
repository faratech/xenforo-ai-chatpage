import { useEffect, useState } from 'react';
import { ENV } from '../config/env';
import { loadTurnstile } from '../services/turnstile';

export function ForumPostVerification({ onToken, siteKey }: { onToken: (token: string) => void; siteKey?: string }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    let consumed = false;
    let remove: (() => void) | undefined;
    const fail = () => {
      if (current && !consumed) setFailed(true);
      return true;
    };
    void loadTurnstile().then(api => {
      if (!current) return;
      const id = api.render('#wf-post-verification', {
        sitekey: siteKey ?? ENV.TURNSTILE_SITE_KEY,
        callback: (token: string) => {
          if (!current || consumed || !token) return;
          consumed = true;
          onToken(token);
        },
        'error-callback': fail,
        'expired-callback': fail,
        'timeout-callback': fail,
      });
      remove = () => api.remove(id);
    }).catch(fail);
    return () => {
      current = false;
      try { remove?.(); } catch { /* The provider may have already removed it. */ }
    };
  }, [attempt, onToken, siteKey]);
  return (
    <div className="wf-post-verification">
      <div role="status">{failed ? 'The check didn’t finish. Retry or keep editing locally.'
        : siteKey ? 'Complete the forum security check, then confirm your post.' : 'Complete the security check to write with AI.'}</div>
      <div id="wf-post-verification" role="group" aria-label="Security check" tabIndex={0} />
      <button type="button" className="wf-btn wf-btn-sm" onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
      }}>Retry check</button>
    </div>
  );
}
