import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../public/manifest.json';
import serviceWorkerSource from '../../public/service-worker.js?raw';
import {
  PWAInstallPrompt,
  PWAUpdatePrompt,
  PWA_CANONICAL_SCOPE,
  PWA_LEGACY_SCOPE,
  PWA_LEGACY_SERVICE_WORKER_URL,
  PWA_MANIFEST_URL,
  PWA_SERVICE_WORKER_URL,
  appScopeForPath,
  ensureManifestLink,
  preparePWARegistration,
  registerAfterStartupImports,
  registerPWA,
} from '../services/pwa';

const originalSecureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

afterEach(() => {
  document.querySelectorAll('link[rel="manifest"]').forEach(link => link.remove());
  window.history.replaceState({}, '', '/chatpage/');
  if (originalSecureContext) Object.defineProperty(window, 'isSecureContext', originalSecureContext);
  else Reflect.deleteProperty(window, 'isSecureContext');
  if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
  else Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.restoreAllMocks();
});

describe('canonical PWA installation', () => {
  it('maps canonical and legacy documents to narrow worker scopes', () => {
    expect(appScopeForPath('/pages/ai')).toBe(PWA_CANONICAL_SCOPE);
    expect(appScopeForPath('/pages/ai/')).toBe(PWA_CANONICAL_SCOPE);
    expect(appScopeForPath('/chatpage/')).toBe(PWA_LEGACY_SCOPE);
    expect(appScopeForPath('/forums/')).toBeNull();
  });

  it('installs or corrects the manifest link without duplicating it', () => {
    const existing = document.createElement('link');
    existing.rel = 'manifest';
    existing.href = '/old-manifest.json';
    document.head.append(existing);

    expect(ensureManifestLink()).toBe(existing);
    expect(existing.getAttribute('href')).toBe('/chatpage/manifest.json');
    expect(document.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);
  });

  it('uses the canonical worker for /pages/ai and the narrow legacy alias for /chatpage', async () => {
    const registration = { waiting: null, installing: null, addEventListener: vi.fn() };
    const register = vi.fn().mockResolvedValue(registration);
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register },
    });

    window.history.replaceState({}, '', '/pages/ai/');
    await registerPWA();
    expect(register).toHaveBeenLastCalledWith(PWA_SERVICE_WORKER_URL, {
      scope: PWA_CANONICAL_SCOPE,
      updateViaCache: 'none',
    });

    window.history.replaceState({}, '', '/chatpage/');
    await registerPWA();
    expect(register).toHaveBeenLastCalledWith(PWA_LEGACY_SERVICE_WORKER_URL, {
      scope: PWA_LEGACY_SCOPE,
      updateViaCache: 'none',
    });
  });

  it.each([true, false])('registers once after imports or the failure fallback, loaded=%s', async loaded => {
    vi.useFakeTimers();
    const register = vi.fn().mockResolvedValue({ waiting: null, installing: null, addEventListener: vi.fn() });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
    window.history.replaceState({}, '', '/pages/ai/');
    try {
      preparePWARegistration();
      expect(document.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe(PWA_MANIFEST_URL);
      await vi.advanceTimersByTimeAsync(14_999);
      expect(register).not.toHaveBeenCalled();
      if (loaded) registerAfterStartupImports();
      else await vi.advanceTimersByTimeAsync(1);
      expect(register).toHaveBeenCalledOnce();
      registerAfterStartupImports();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(register).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('captures the browser prompt and returns its one-shot outcome', async () => {
    const service = new PWAInstallPrompt();
    const availability = vi.fn();
    const unsubscribe = service.subscribe(availability);
    service.start();

    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(service.available).toBe(true);

    await expect(service.prompt()).resolves.toBe('accepted');
    expect(prompt).toHaveBeenCalledOnce();
    expect(service.available).toBe(false);

    unsubscribe();
    service.stop();
  });

  it('ignores the first chat install even when a forum worker controls the page', () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true, value: { controller: { scriptURL: '/service_worker.js' } },
    });
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    const registration = Object.assign(new EventTarget(), {
      active: null, waiting: null as EventTarget | null, installing: worker,
    });
    const service = new PWAUpdatePrompt();
    const show = vi.fn();
    service.subscribe(show);
    service.watch(registration as unknown as ServiceWorkerRegistration);
    registration.waiting = worker;
    worker.state = 'installed';
    worker.dispatchEvent(new Event('statechange'));
    expect(show).not.toHaveBeenCalledWith(true);
    expect(service.available).toBe(false);
    expect(service.activate()).toBe(false);
  });

  it('retires a waiting notice after another tab activates the update', () => {
    const worker = Object.assign(new EventTarget(), { state: 'installed', postMessage: vi.fn() });
    const registration = Object.assign(new EventTarget(), {
      active: {}, waiting: worker as EventTarget | null, installing: null,
    });
    const service = new PWAUpdatePrompt();
    const show = vi.fn();
    service.subscribe(show);
    service.watch(registration as unknown as ServiceWorkerRegistration);
    expect(service.available).toBe(true);
    registration.active = worker;
    registration.waiting = null;
    worker.state = 'activating';
    worker.dispatchEvent(new Event('statechange'));
    expect(show).toHaveBeenLastCalledWith(false);
    expect(service.available).toBe(false);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it('exposes a waiting update only through an explicit activation action', () => {
    const postMessage = vi.fn();
    const serviceWorkerListeners: Array<() => void> = [];
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        addEventListener: (_type: string, listener: () => void) => serviceWorkerListeners.push(listener),
        removeEventListener: (_type: string, listener: () => void) => {
          const index = serviceWorkerListeners.indexOf(listener);
          if (index !== -1) serviceWorkerListeners.splice(index, 1);
        },
      },
    });
    const service = new PWAUpdatePrompt();
    const availability = vi.fn();
    service.subscribe(availability);
    service.watch({
      active: {},
      waiting: Object.assign(new EventTarget(), { postMessage, state: 'installed' }),
      installing: null,
      addEventListener: vi.fn(),
    } as unknown as ServiceWorkerRegistration);

    expect(service.available).toBe(true);
    expect(service.activate()).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    // The prompt survives until the worker actually takes control: a dropped
    // SKIP_WAITING message must leave it re-triggerable, not silently gone.
    expect(service.available).toBe(true);

    serviceWorkerListeners.forEach(listener => listener());
    expect(service.available).toBe(false);
    expect(availability).toHaveBeenLastCalledWith(false);

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
  });

  it('makes activate() idempotent while activation is pending (#22)', () => {
    const postMessage = vi.fn();
    const serviceWorkerListeners: Array<() => void> = [];
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        addEventListener: (_type: string, listener: () => void) => serviceWorkerListeners.push(listener),
        removeEventListener: (_type: string, listener: () => void) => {
          const index = serviceWorkerListeners.indexOf(listener);
          if (index !== -1) serviceWorkerListeners.splice(index, 1);
        },
      },
    });
    const service = new PWAUpdatePrompt();
    service.watch({
      active: {},
      waiting: Object.assign(new EventTarget(), { postMessage, state: 'installed' }),
      installing: null,
      addEventListener: vi.fn(),
    } as unknown as ServiceWorkerRegistration);

    expect(service.activate()).toBe(true);
    expect(service.activate()).toBe(true);
    expect(postMessage).toHaveBeenCalledOnce();
    expect(serviceWorkerListeners).toHaveLength(1);

    serviceWorkerListeners.forEach(listener => listener());
    expect(service.available).toBe(false);
    expect(serviceWorkerListeners).toHaveLength(0);

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined });
  });

  it('observes an installer that already exists when registration resolves', () => {
    let stateChange: (() => void) | undefined;
    const installing = {
      state: 'installing',
      postMessage: vi.fn(),
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'statechange') stateChange = listener;
      }),
      removeEventListener: vi.fn(),
    };
    const registration = {
      active: {},
      waiting: null as typeof installing | null,
      installing,
      addEventListener: vi.fn(),
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: {} },
    });
    const service = new PWAUpdatePrompt();

    service.watch(registration as unknown as ServiceWorkerRegistration);
    expect(service.available).toBe(false);

    registration.waiting = installing;
    installing.state = 'installed';
    stateChange?.();
    expect(service.available).toBe(true);
  });

  it('declares /pages/ai as the installed identity while retaining /chatpage assets', () => {
    expect(manifest).toMatchObject({
      id: '/pages/ai/',
      start_url: '/pages/ai/',
      scope: '/pages/ai/',
    });
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192' }),
      expect.objectContaining({ sizes: '512x512' }),
    ]));
  });

  it('bounds the public asset cache while preserving the offline shell', () => {
    const limit = serviceWorkerSource.match(/const MAX_CACHE_ENTRIES = (\d+);/);
    expect(limit).not.toBeNull();
    expect(Number(limit?.[1])).toBeGreaterThanOrEqual(20);
    expect(Number(limit?.[1])).toBeLessThanOrEqual(100);
    expect(serviceWorkerSource).toContain('const keys = await cache.keys()');
    expect(serviceWorkerSource).toContain("url.search === ''");
    expect(serviceWorkerSource).toContain('PRECACHE_URLS.includes(url.pathname)');
    expect(serviceWorkerSource).toContain('evictable.slice(0, overflow)');
    // install + networkFirst; cacheFirst was removed with executable caching (#9).
    expect(serviceWorkerSource.match(/await trimCache\(cache\)/g)).toHaveLength(2);
    expect(serviceWorkerSource).toContain("event.data.type === 'SKIP_WAITING'");
  });
});
