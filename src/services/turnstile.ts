const TURNSTILE_LOAD_TIMEOUT_MS = 15_000;

export type TurnstileApi = NonNullable<Window['turnstile']>;
let turnstileLoader: Promise<TurnstileApi> | null = null;

/**
 * Loads the Cloudflare Turnstile script with a hard deadline. A script element
 * that failed or timed out is removed so the next attempt injects a fresh one —
 * a wedged element would otherwise never fire load again.
 */
export const loadTurnstile = (): Promise<TurnstileApi> => {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoader) return turnstileLoader;

  const loader = new Promise<TurnstileApi>((resolve, reject) => {
    let settled = false;
    let script = document.querySelector<HTMLScriptElement>('script[data-wf-turnstile]');

    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const failAndRecreate = (message: string) => settle(() => {
      script?.remove();
      reject(new Error(message));
    });
    const finish = () => settle(() => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        script?.remove();
        reject(new Error('Turnstile loaded without exposing its API.'));
      }
    });
    const timer = setTimeout(
      () => failAndRecreate('Turnstile script timed out.'),
      TURNSTILE_LOAD_TIMEOUT_MS,
    );

    if (!script) {
      script = document.createElement('script');
      script.dataset.wfTurnstile = 'true';
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', finish, { once: true });
    script.addEventListener('error', () => failAndRecreate('Turnstile failed to load.'), { once: true });
  }).catch((error: unknown) => {
    turnstileLoader = null;
    throw error;
  });

  turnstileLoader = loader;
  return loader;
};
