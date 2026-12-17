import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForForumLoad } from '../services/chatPanels';

describe('startup formatter scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('never holds a resumed conversation, deep link, standalone view, or widget', () => {
    expect(waitForForumLoad(true, '/pages/ai/')).toBeUndefined();
    expect(waitForForumLoad(false, '/chatpage/')).toBeUndefined();
    expect(waitForForumLoad(false, '/threads/')).toBeUndefined();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    expect(waitForForumLoad(false, '/pages/ai/')).toBeUndefined();
  });

  it('releases an empty chat formatter on load and removes the fallback timer', async () => {
    const done = vi.fn();
    const task = waitForForumLoad(false, '/pages/ai/')!.then(done);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    await task;
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a slow host cannot hold the formatter past 500 ms', async () => {
    const done = vi.fn();
    const remove = vi.spyOn(window, 'removeEventListener');
    const task = waitForForumLoad(false, '/pages/ai')!.then(done);
    await vi.advanceTimersByTimeAsync(499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await task;
    expect(remove).toHaveBeenCalledWith('load', expect.any(Function));
    expect(done).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('load'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
