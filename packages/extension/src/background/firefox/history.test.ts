import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stepFirefoxHistory } from './history.ts';

type Listener = (tabId: number, info: { status?: string; url?: string; title?: string }) => void;

function fakeTabs({ whenStepping }: { whenStepping?: (emit: Listener) => void } = {}) {
  const listeners = new Set<Listener>();
  const emit: Listener = (tabId, info) => [...listeners].forEach((listener) => listener(tabId, info));
  const tabs = {
    goBack: vi.fn(async (_tabId: number) => whenStepping?.(emit)),
    goForward: vi.fn(async (_tabId: number) => whenStepping?.(emit)),
    onUpdated: {
      addListener: (listener: Listener) => void listeners.add(listener),
      removeListener: (listener: Listener) => void listeners.delete(listener),
    },
  };
  vi.stubGlobal('chrome', { tabs });
  return { tabs, emit, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('stepFirefoxHistory', () => {
  it('goes back once the tab starts loading', async () => {
    const { tabs, listeners } = fakeTabs({ whenStepping: (emit) => emit(7, { status: 'loading' }) });
    const release = await stepFirefoxHistory(7, 'back');
    expect(tabs.goBack).toHaveBeenCalledWith(7);
    expect(tabs.goForward).not.toHaveBeenCalled();
    await expect(release()).resolves.toBeUndefined();
    expect(listeners.size).toBe(0);
  });

  it('goes forward when the page only changes its address', async () => {
    const { tabs, emit } = fakeTabs();
    const stepping = stepFirefoxHistory(7, 'forward');
    await vi.advanceTimersByTimeAsync(500);
    emit(7, { url: 'https://example.com/#section' });
    await expect(stepping).resolves.toBeTypeOf('function');
    expect(tabs.goForward).toHaveBeenCalledWith(7);
  });

  it('fails when Firefox accepts the step but the tab has nowhere to go', async () => {
    const { listeners } = fakeTabs();
    const stepping = stepFirefoxHistory(7, 'back');
    const failed = expect(stepping).rejects.toThrow('Cannot go back: the tab did not move, so it is on the first page of its history.');
    await vi.advanceTimersByTimeAsync(2_000);
    await failed;
    expect(listeners.size).toBe(0);
  });

  it('names the last page when going forward fails', async () => {
    fakeTabs();
    const failed = expect(stepFirefoxHistory(7, 'forward', 50)).rejects.toThrow('Cannot go forward: the tab did not move, so it is on the last page of its history.');
    await vi.advanceTimersByTimeAsync(50);
    await failed;
  });

  it('ignores other tabs and changes that are not a navigation', async () => {
    const { emit } = fakeTabs();
    const stepping = stepFirefoxHistory(7, 'back', 100);
    const failed = expect(stepping).rejects.toThrow(/Cannot go back/);
    emit(8, { status: 'loading' });
    emit(7, { title: 'New title' });
    await vi.advanceTimersByTimeAsync(100);
    await failed;
  });

  it('waits no longer than it has to', async () => {
    const { emit } = fakeTabs();
    let settled = false;
    const stepping = stepFirefoxHistory(7, 'back', 60_000).then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).toBe(false);
    emit(7, { status: 'loading' });
    await stepping;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes on an error from Firefox and stops listening', async () => {
    const { tabs, listeners } = fakeTabs();
    tabs.goBack.mockRejectedValueOnce(new Error('Invalid tab ID: 7'));
    await expect(stepFirefoxHistory(7, 'back')).rejects.toThrow('Invalid tab ID: 7');
    expect(listeners.size).toBe(0);
  });
});
