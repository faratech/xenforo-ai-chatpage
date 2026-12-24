import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface ObserverRecord {
  type?: string;
  disconnected: boolean;
  emit: (entries: PerformanceEntry[]) => void;
}

let observerRecords: ObserverRecord[] = [];

class MockPerformanceObserver {
  private readonly callback: PerformanceObserverCallback;
  private readonly record: ObserverRecord;

  constructor(callback: PerformanceObserverCallback) {
    this.callback = callback;
    this.record = {
      disconnected: false,
      emit: entries => this.callback({ getEntries: () => entries } as PerformanceObserverEntryList, this as unknown as PerformanceObserver),
    };
    observerRecords.push(this.record);
  }

  observe(options: PerformanceObserverInit): void {
    this.record.type = options.type;
  }

  disconnect(): void {
    this.record.disconnected = true;
  }
}

beforeEach(() => {
  observerRecords = [];
  vi.resetModules();
  vi.stubEnv('MODE', 'production');
  vi.stubGlobal('PerformanceObserver', MockPerformanceObserver);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('client telemetry lifecycle', () => {
  it('separates layout sessions and reports only the slowest measured interaction without its target', async () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ domContentLoadedEventEnd: 430 } as PerformanceNavigationTiming]);
    const { installClientTelemetry } = await import('../services/telemetry');
    const cleanup = installClientTelemetry();
    const shift = observerRecords.find(record => record.type === 'layout-shift');
    const interaction = observerRecords.find(record => record.type === 'event');
    expect(shift).toBeDefined();
    expect(interaction).toBeDefined();
    shift!.emit([
      { startTime: 100, value: 0.09 }, { startTime: 200, value: 0.5, hadRecentInput: true },
      { startTime: 1100, value: 0.06 }, { startTime: 1700, value: 0.07 },
    ] as unknown as PerformanceEntry[]);
    shift!.emit(Array.from({ length: 7 }, (_, i) => ({ startTime: 4500 + i * 900, value: 0.02 })) as unknown as PerformanceEntry[]);
    interaction!.emit([
      { interactionId: 0, duration: 500 }, { interactionId: 5, duration: 180, target: 'private draft' },
      { interactionId: 6, duration: 48 },
    ] as unknown as PerformanceEntry[]);
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    const events = vi.mocked(fetch).mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
    expect(events).toEqual([
      expect.objectContaining({ event: 'layout_shift', outcome: 'window_v1', value: 0.13 }),
      expect.objectContaining({ event: 'navigation', outcome: 'interaction_max_s_v1', duration_ms: 430, value: 0.18 }),
    ]);
    expect(JSON.stringify(events)).not.toContain('private draft');
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    shift!.emit([{ startTime: 12_000, value: 0.01 }] as unknown as PerformanceEntry[]);
    window.dispatchEvent(new Event('pagehide'));
    const restored = vi.mocked(fetch).mock.calls.slice(2).map(([, options]) => JSON.parse(String(options?.body)));
    expect(restored).toHaveLength(2);
    expect(restored[0]).toMatchObject({ event: 'layout_shift', value: 0.01 });
    expect(restored[1]).toMatchObject({ event: 'navigation', outcome: 'restored_interaction_max_s_v1' });
    expect(restored[1]).not.toHaveProperty('duration_ms');
    expect(restored[1]).not.toHaveProperty('value');
    cleanup();
    expect(interaction!.disconnected).toBe(true);
  });

  it('reports an uncaught error but not the browser note about a delayed resize', async () => {
    const { installClientTelemetry } = await import('../services/telemetry');
    const cleanup = installClientTelemetry();
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Uncaught TypeError: x', error: new TypeError('x') }));
    await Promise.resolve();
    const events = vi.mocked(fetch).mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { event: string }).event);
    expect(events.filter(event => event === 'app_error')).toHaveLength(1);
    cleanup();
  });

  it('reports the final LCP once with one stable build and surface, then cleans up listeners', async () => {
    const { installClientTelemetry } = await import('../services/telemetry');
    const cleanup = installClientTelemetry();
    const lcp = observerRecords.find(record => record.type === 'largest-contentful-paint');
    expect(lcp).toBeDefined();

    lcp?.emit([
      { startTime: 120 } as PerformanceEntry,
      { startTime: 240 } as PerformanceEntry,
    ]);
    expect(fetch).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pointerdown'));
    await Promise.resolve();
    lcp?.emit([{ startTime: 360 } as PerformanceEntry]);
    window.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();

    const payloads = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    const lcpPayloads = payloads.filter(payload => payload.event === 'largest_contentful_paint');
    expect(lcpPayloads).toHaveLength(1);
    expect(lcpPayloads[0]).toMatchObject({
      duration_ms: 240,
      release: 'development',
      surface: 'chatpage',
    });
    expect(lcp?.disconnected).toBe(true);

    const callsBeforeCleanup = vi.mocked(fetch).mock.calls.length;
    cleanup();
    window.dispatchEvent(new Event('error'));
    window.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(callsBeforeCleanup);
  });

  it('emits only bounded, low-cardinality chat/source/export metadata', async () => {
    const {
      reportChatLifecycle,
      reportClientEvent,
      reportConversationExport,
      reportSourceOpened,
    } = await import('../services/telemetry');

    reportChatLifecycle('chat_failed', {
      eventId: 'turn:abc/unsafe',
      errorCode: 'UPSTREAM TIMEOUT!',
      durationMs: -50,
      outcome: 'Retry / offered',
    });
    reportSourceOpened('url', 3, 'turn:abc');
    reportConversationExport('markdown', 'web-share-file', 5_000, 'export:one');
    reportConversationExport('text', 'clipboard', 7, 'export:two');
    reportClientEvent('history_search', { outcome: 'no_results', value: 0 });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(5));

    const payloads = vi.mocked(fetch).mock.calls.map(([, init]) => (
      JSON.parse(String(init?.body)) as Record<string, unknown>
    ));
    expect(payloads[0]).toMatchObject({
      action: 'clientTelemetry',
      event: 'chat_failed',
      event_id: 'turn:abc_unsafe',
      error_code: 'upstream_timeout_',
      duration_ms: 0,
      outcome: 'retry___offered',
    });
    expect(payloads[1]).toMatchObject({
      event: 'source_opened',
      outcome: 'url',
      value: 3,
    });
    expect(payloads[2]).toMatchObject({
      event: 'conversation_exported',
      outcome: 'markdown_web-share-file',
      value: 1_000,
    });
    expect(payloads[3]).toMatchObject({
      event: 'conversation_exported',
      outcome: 'text_clipboard',
      value: 7,
    });
    expect(payloads[4]).toMatchObject({
      event: 'history_search',
      outcome: 'no_results',
      value: 0,
    });
    for (const payload of payloads) {
      expect(payload).not.toHaveProperty('message');
      expect(payload).not.toHaveProperty('url');
      expect(payload).not.toHaveProperty('title');
      expect(payload).not.toHaveProperty('conversation_id');
    }
  });

  it('locates our own errors and sets other scripts apart without quoting messages', async () => {
    const { installClientTelemetry } = await import('../services/telemetry');
    const cleanup = installClientTelemetry();
    const origin = 'https://windowsforum.com';
    const fail = (name: string, filename: string, lineno = 0, colno = 0) => {
      const error = new Error('private draft');
      error.name = name;
      window.dispatchEvent(new ErrorEvent('error', { error, filename, lineno, colno, message: 'private draft' }));
    };
    fail('TypeError', origin + '/chatpage/static/js/ChatWindow-D7x9meYl.chunk.js', 1, 3420);
    fail('TagError', 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=x', 2, 5);
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    const reason = new TypeError('private draft');
    reason.stack = 'TypeError: private draft\n    at f (' + origin + '/chatpage/static/js/app-DHIoPKlN.chunk.js:4:88)';
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    cleanup();

    const payloads = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(payloads.map(payload => payload.error_code)).toEqual([
      'typeerror.chatwindow.1-3420', 'host.tagerror', 'host.window_error', 'typeerror.app.4-88',
    ]);
    expect(JSON.stringify(payloads)).not.toContain('private draft');
  });
});
