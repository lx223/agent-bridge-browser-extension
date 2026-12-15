import type { HistoryDirection } from '../history.ts';

export const MOVE_GRACE_MS = 2_000;

const nothingToRelease = async () => {};

export async function stepFirefoxHistory(tabId: number, direction: HistoryDirection, graceMs = MOVE_GRACE_MS): Promise<() => Promise<void>> {
  let moved = false;
  let stopWaiting = () => {};
  const listener = (updatedId: number, info: { status?: string; url?: string }) => {
    if (updatedId !== tabId || (info.status === undefined && info.url === undefined)) return;
    moved = true;
    stopWaiting();
  };
  chrome.tabs.onUpdated.addListener(listener);
  try {
    if (direction === 'back') await chrome.tabs.goBack(tabId);
    else await chrome.tabs.goForward(tabId);
    if (!moved) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, graceMs);
        stopWaiting = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    if (!moved) {
      const edge = direction === 'back' ? 'first' : 'last';
      throw new Error(`Cannot go ${direction}: the tab did not move, so it is on the ${edge} page of its history.`);
    }
    return nothingToRelease;
  } finally {
    chrome.tabs.onUpdated.removeListener(listener);
  }
}
