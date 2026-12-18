import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BannerAlert, Spinner } from './components/StartupPrimitives';
import { APIError, ChatAPI } from './services/api';
import { installClientTelemetry } from './services/telemetry';
import { loadLazyModule, mayReloadChat, reloadDeferred } from './services/lazyImport';
import { installCompletionAttentionListeners } from './services/completionNotifications';
import { pwaUpdatePrompt } from './services/pwa';
import { ENV } from './config/env';
import type { UserData } from './types';
import { forumFeatures, type ForumFeatures } from './services/memberForum';
import type { ForumPost } from './services/forumDraft';
import './App.css';

interface ChatIdentity {
  memberForum?: ForumFeatures;
  forumSignIn?: boolean;
  userAvatar: string;
  userName: string;
  userId: string;
  identityId: string;
  initialCapabilities?: unknown;
}

const ACTIVATION_BURST_MS = 500;
export const IDENTITY_FRESHNESS_MS = 30_000;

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
 * visibility events are treated as one activation. While revalidation is in
 * flight the existing history stays mounted in a dimension-preserving shell,
 * and ChatWindow is keyed by the resolved user id so an identity change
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
  // Explicit guest handoff only. Never bridge chat history or put draft text in a URL.
  const [handoff, setHandoff] = useState<{ post: ForumPost; from: string; to?: string; expires: number }>();
  useEffect(() => {
    if (!handoff) return;
    const timeout = window.setTimeout(() => setHandoff(undefined), Math.max(0, handoff.expires - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [handoff]);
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

  const fetchIdentity = useCallback((): Promise<void> => {
    if (identityRequestRef.current) return identityRequestRef.current;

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
          memberForum: resolvedId.startsWith('guest_') ? undefined : forumFeatures(data.member_forum),
          forumSignIn: data.forum_sign_in === true,
          userAvatar: data.avatar || `${domain}/images/default-avatar.webp`,
          userName: data.name || 'Guest',
          userId: resolvedId,
          identityId,
          ...(data.capabilities !== undefined ? { initialCapabilities: data.capabilities } : {}),
        };
        ChatAPI.setExpectedIdentityId(identityId);
        setHandoff(current => {
          if (!current || current.expires <= Date.now()) return;
          if (current.to) return current.to === identityId ? current : undefined;
          if (identityId === current.from) return current;
          return nextIdentity.memberForum?.threads ? { ...current, to: identityId } : undefined;
        });
        identityRef.current = nextIdentity;
        lastIdentityVerifiedAtRef.current = Date.now();
        setIdentity(nextIdentity);
        setIdentityError('');
        setRevalidationNotice('');
        setIdentityLocked(false);
        setIdentityVerificationGeneration(value => value + 1);
      } catch (error) {
        console.error('Error fetching user data:', error);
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
    if (!force && Date.now() - lastIdentityVerifiedAtRef.current < IDENTITY_FRESHNESS_MS) return;
    if (identityRequestRef.current) {
      // A distinct activation arrived during the request. Run one more check
      // after it settles so an account switch mid-request is not missed.
      revalidationQueuedRef.current = true;
      return;
    }

    const activeElement = document.activeElement;
    focusBeforeRevalidationRef.current = activeElement instanceof HTMLElement && activeElement !== document.body
      ? activeElement
      : null;
    restoreFocusRef.current = false;
    setRevalidating(true);

    const runRevalidation = async () => {
      do {
        revalidationQueuedRef.current = false;
        await fetchIdentity();
      } while (revalidationQueuedRef.current && identityRef.current !== null);
    };

    void runRevalidation().finally(() => {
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
            memberForum={identity.memberForum}
            incomingDraft={handoff?.to === identity.identityId ? handoff.post : undefined}
            discardIncomingDraft={() => setHandoff(undefined)}
            onCarryDraft={identity.forumSignIn && identity.userId.startsWith('guest_') ? post =>
              setHandoff(post ? { post, from: identity.identityId, expires: Date.now() + 300_000 } : undefined)
              : undefined}
          />
        </Suspense>
      </div>
    </div>
  );
};

export default App;
