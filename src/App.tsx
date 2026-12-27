import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BannerAlert, Spinner } from './components/StartupPrimitives';
import { APIError, ChatAPI } from './services/api';
import { installClientTelemetry } from './services/telemetry';
import { loadLazyModule, mayReloadChat, reloadDeferred } from './services/lazyImport';
import { installCompletionAttentionListeners } from './services/completionNotifications';
import { pwaUpdatePrompt } from './services/pwa';
import { ENV } from './config/env';
import type { UserData } from './types';
import './App.css';

interface ChatIdentity {
  userAvatar: string;
  userName: string;
  userId: string;
  identityId: string;
  initialCapabilities?: unknown;
}

const ACTIVATION_BURST_MS = 500;
export const IDENTITY_FRESHNESS_MS = 30_000;
/** The forum clears this cookie at sign-out, so another account has another value. */
const sessionMark = (): string => /(?:^|;\s*)xf_csrf=([^;]*)/.exec(document.cookie)?.[1] ?? '';
/** How long an ordinary recheck may run before the chat is hidden for it. */
export const QUIET_RECHECK_MS = 1_000;

export interface AppProps {
  initialIdentityPromise?: Promise<UserData> | null;
  initialChatWindow?: typeof import('./components/ChatWindow').ChatWindow;
}

const LazyChatWindow = lazy(() => loadLazyModule(async () => {
  const module = await import('./components/ChatWindow');
  return { default: module.ChatWindow };
}));

/**
 * Main App Component — resolves the XenForo identity and initializes chat.
 *
 * The identity is revalidated when a cached page is restored or the page is
 * reactivated after the last verification has gone stale. Correlated focus and
 * visibility events are treated as one activation. Coming back to the page
 * leaves the chat usable while the check runs, because hiding it swallowed the
 * first words typed; every request still names the expected identity, so a
 * changed session is refused. The chat is hidden, still mounted and at the same
 * size, when the check is slow or when there is reason to expect another
 * account. ChatWindow is keyed by the resolved user id so an identity change
 * remounts it onto that user's own store.
 *
 * A revalidation that only fails transiently (network/timeout/5xx) keeps the
 * established session mounted; only an authoritative signal — a successful
 * response for a different user, or a non-retryable error — tears it down.
 */
const App: React.FC<AppProps> = ({
  initialIdentityPromise = null,
  initialChatWindow: ChatWindow = LazyChatWindow,
}) => {
  const domain = ENV.getCurrentDomain();
  const [identity, setIdentity] = useState<ChatIdentity | null>(null);
  const [identityError, setIdentityError] = useState('');
  const [revalidating, setRevalidating] = useState(false);
  const [revalidationNotice, setRevalidationNotice] = useState('');
  const [identityLocked, setIdentityLocked] = useState(false);
  const [identityVerificationGeneration, setIdentityVerificationGeneration] = useState(0);
  const [updateAvailable, setUpdateAvailable] = useState(pwaUpdatePrompt.available);
  const [needsReload, setNeedsReload] = useState(reloadDeferred);
  const identityRequestRef = useRef<Promise<void> | null>(null);
  const initialIdentityRequestRef = useRef(initialIdentityPromise);
  const identityRef = useRef<ChatIdentity | null>(null);
  const lastIdentityVerifiedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const lastActivationAtRef = useRef(Number.NEGATIVE_INFINITY);
  const revalidationQueuedRef = useRef(false);
  const focusBeforeRevalidationRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(false);
  const hideDuringCheckRef = useRef<(() => void) | null>(null);
  const sessionMarkRef = useRef('');

  const fetchIdentity = useCallback((): Promise<void> => {
    if (identityRequestRef.current) return identityRequestRef.current;
    // Read before asking: a sign-out during the request must not look verified.
    const mark = sessionMark();

    const request = (async () => {
      try {
        const bootstrapRequest = initialIdentityRequestRef.current;
        initialIdentityRequestRef.current = null;
        const data = await (bootstrapRequest ?? ChatAPI.getUserData());
        if (typeof data.csrf_token === 'string' && data.csrf_token.trim()) {
          ChatAPI.setCsrfToken(data.csrf_token);
        }
        const resolvedId = data.user_id === undefined || data.user_id === null
          ? ''
          : String(data.user_id);
        if (!resolvedId || resolvedId === '0') {
          // An authoritative "no valid identity" answer, not a transient blip.
          throw new APIError('The server did not return a stable chat identity.', {
            code: 'unstable_identity',
            retryable: false,
          });
        }
        const identityId = typeof data.identity_id === 'string' ? data.identity_id : '';
        if (!/^[a-f0-9]{64}$/.test(identityId)) {
          throw new APIError('The server did not return a stable identity marker.', {
            code: 'unstable_identity',
            retryable: false,
          });
        }
        const nextIdentity: ChatIdentity = {
          userAvatar: data.avatar || `${domain}/images/default-avatar.webp`,
          userName: data.name || 'Guest',
          userId: resolvedId,
          identityId,
          ...(data.capabilities !== undefined ? { initialCapabilities: data.capabilities } : {}),
        };
        ChatAPI.setExpectedIdentityId(identityId);
        identityRef.current = nextIdentity;
        lastIdentityVerifiedAtRef.current = Date.now();
        sessionMarkRef.current = mark;
        setIdentity(nextIdentity);
        setIdentityError('');
        setRevalidationNotice('');
        setIdentityLocked(false);
        setIdentityVerificationGeneration(value => value + 1);
      } catch (error) {
        if (import.meta.env.DEV) console.error('Error fetching user data:', error);
        const established = identityRef.current;
        const authoritative = error instanceof APIError && !error.retryable;
        if (established && !authoritative) {
          // Transient revalidation failure (network/timeout/5xx): keep the
          // working chat and any in-flight response mounted; the next focus
          // revalidates again.
          setRevalidationNotice('Chat is locked until your WindowsForum session can be verified again.');
          setIdentityLocked(true);
        } else {
          ChatAPI.setExpectedIdentityId('');
          ChatAPI.setCsrfToken('');
          identityRef.current = null;
          setIdentity(null);
          setIdentityError('Chat could not verify your WindowsForum session. No local history was loaded.');
        }
      } finally {
        identityRequestRef.current = null;
      }
    })();

    identityRequestRef.current = request;
    return request;
  }, [domain]);

  const revalidateIdentity = useCallback((force = false) => {
    const established = identityRef.current;
    if (!established) return; // Initial load path owns this state.
    // Someone signed out or in elsewhere: do not show this account's chats.
    force ||= sessionMark() !== sessionMarkRef.current;
    if (!force && Date.now() - lastIdentityVerifiedAtRef.current < IDENTITY_FRESHNESS_MS) return;
    if (identityRequestRef.current) {
      // A distinct activation arrived during the request. Run one more check
      // after it settles so an account switch mid-request is not missed.
      revalidationQueuedRef.current = true;
      if (force) hideDuringCheckRef.current?.();
      return;
    }

    let hidden = false;
    const hide = () => {
      window.clearTimeout(quietTimer);
      if (hidden) return;
      hidden = true;
      const activeElement = document.activeElement;
      focusBeforeRevalidationRef.current = activeElement instanceof HTMLElement && activeElement !== document.body
        ? activeElement
        : null;
      restoreFocusRef.current = false;
      setRevalidating(true);
    };
    const quietTimer = window.setTimeout(hide, QUIET_RECHECK_MS);
    hideDuringCheckRef.current = hide;
    if (force) hide();

    const runRevalidation = async () => {
      do {
        revalidationQueuedRef.current = false;
        await fetchIdentity();
      } while (revalidationQueuedRef.current && identityRef.current !== null);
    };

    void runRevalidation().finally(() => {
      window.clearTimeout(quietTimer);
      hideDuringCheckRef.current = null;
      if (!hidden) return;
      const identityUnchanged = identityRef.current?.userId === established.userId;
      const currentFocus = document.activeElement;
      const focusWasNotMovedElsewhere = currentFocus === focusBeforeRevalidationRef.current
        || currentFocus === document.body
        || currentFocus === document.documentElement
        || currentFocus === null;
      restoreFocusRef.current = identityUnchanged && focusWasNotMovedElsewhere;
      if (!identityUnchanged) focusBeforeRevalidationRef.current = null;
      setRevalidating(false);
    });
  }, [fetchIdentity]);

  useEffect(() => {
    if (revalidating || !restoreFocusRef.current) return;

    restoreFocusRef.current = false;
    const element = focusBeforeRevalidationRef.current;
    focusBeforeRevalidationRef.current = null;
    if (element?.isConnected) element.focus({ preventScroll: true });
  }, [revalidating]);

  const retryIdentity = useCallback(() => {
    setIdentityError('');
    void fetchIdentity();
  }, [fetchIdentity]);

  useEffect(() => {
    void fetchIdentity();
  }, [fetchIdentity]);

  useEffect(() => installClientTelemetry(), []);
  useEffect(() => installCompletionAttentionListeners(), []);
  useEffect(() => pwaUpdatePrompt.subscribe(setUpdateAvailable), []);
  useEffect(() => {
    const notify = () => setNeedsReload(true);
    window.addEventListener('wf-chat-reload-deferred', notify);
    return () => window.removeEventListener('wf-chat-reload-deferred', notify);
  }, []);

  const activateUpdate = useCallback(() => {
    if (!('serviceWorker' in navigator)) return;
    // Active turns veto the reload synchronously. The waiting worker stays
    // available so the user can retry after the response finishes or stops.
    if (!mayReloadChat()) return;
    let reloaded = false;
    const reload = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
    if (!pwaUpdatePrompt.activate()) {
      navigator.serviceWorker.removeEventListener('controllerchange', reload);
      return;
    }
    window.setTimeout(reload, 2_000);
  }, []);

  useEffect(() => {
    const onActivation = () => {
      const now = Date.now();
      const timeSinceActivation = now - lastActivationAtRef.current;
      if (timeSinceActivation >= 0 && timeSinceActivation <= ACTIVATION_BURST_MS) return;
      lastActivationAtRef.current = now;
      revalidateIdentity();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) revalidateIdentity(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onActivation();
    };
    const onReconnect = () => revalidateIdentity(true);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onActivation);
    window.addEventListener('online', onReconnect);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onActivation);
      window.removeEventListener('online', onReconnect);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [revalidateIdentity]);

  useEffect(() => {
    const handleIdentityChanged = () => {
      setIdentityLocked(true);
      setRevalidationNotice('Your WindowsForum session changed. Rechecking before chat can continue.');
      revalidateIdentity(true);
    };
    window.addEventListener('wf-chat-identity-changed', handleIdentityChanged);
    return () => window.removeEventListener('wf-chat-identity-changed', handleIdentityChanged);
  }, [revalidateIdentity]);

  if (identityError) {
    return (
      <div className="wf-app-center">
        <BannerAlert
          severity="error"
          action={<button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={retryIdentity}>Retry</button>}
        >
          {identityError}
        </BannerAlert>
      </div>
    );
  }

  if (!identity) {
    return (
      <div className="wf-app-center">
        <Spinner size={28} aria-label="Loading chat identity" />
      </div>
    );
  }

  return (
    <div className="wf-app" aria-busy={revalidating || identityLocked}>
      {(needsReload || updateAvailable) && (
        <BannerAlert
          severity={needsReload ? 'warning' : 'info'}
          role="status"
          className="wf-update-banner"
          action={needsReload ? (
            <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => { if (mayReloadChat()) window.location.reload(); }}>
              Reload chat
            </button>
          ) : (
            <>
              <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={() => setUpdateAvailable(false)}>Later</button>
              <button type="button" className="wf-btn wf-btn-inherit wf-btn-sm" onClick={activateUpdate}>Reload update</button>
            </>
          )}
        >
          {needsReload ? 'Some chat controls could not load. Finish your current action, then reload.' : 'A new chat version is ready.'}
        </BannerAlert>
      )}
      {(revalidating || identityLocked) && (
        <div
          aria-label="Rechecking chat identity"
          aria-live="polite"
          role="status"
          className="wf-revalidating-overlay"
        >
          <div className="wf-revalidating-card">
            {revalidating && <Spinner size={28} aria-hidden="true" />}
            <span>
              {revalidating ? 'Rechecking your session…' : 'Chat is locked until your session is verified.'}
            </span>
            {!revalidating && (
              <button type="button" className="wf-btn wf-btn-contained wf-btn-sm" onClick={() => revalidateIdentity(true)}>Retry verification</button>
            )}
          </div>
        </div>
      )}
      {revalidationNotice && !revalidating && !identityLocked && (
        <div className="wf-revalidation-notice">
          <BannerAlert severity="warning" onClose={() => setRevalidationNotice('')}>
            {revalidationNotice}
          </BannerAlert>
        </div>
      )}
      {/* Visually hidden, not collapsed or unmounted: revalidation must not
          shift the XenForo page or kill an in-flight response. */}
      <div
        className={revalidating || identityLocked ? 'wf-app-view is-hidden' : 'wf-app-view'}
        style={{ visibility: revalidating || identityLocked ? 'hidden' : 'visible' }}
        aria-hidden={revalidating || identityLocked || undefined}
      >
        <Suspense fallback={(
          <div className="wf-app-center">
            <Spinner size={28} aria-label="Loading chat interface" />
          </div>
        )}>
          <ChatWindow
            key={identity.userId}
            userAvatar={identity.userAvatar}
            userName={identity.userName}
            userId={identity.userId}
            identityVerificationGeneration={identityVerificationGeneration}
            initialCapabilities={identity.initialCapabilities}
          />
        </Suspense>
      </div>
    </div>
  );
};

export default App;
