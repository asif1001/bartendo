/**
 * Keeps the phone's display on: a window flag in the installed app, the Screen
 * Wake Lock in the browser. Never throws, because a pour must not depend on it.
 */
import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';

let wanted = false;
let lock: WakeLockSentinel | null = null;
let queue: Promise<void> = Promise.resolve();

async function apply(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await (wanted ? KeepAwake.keepAwake() : KeepAwake.allowSleep());
    } else if (!wanted) {
      await lock?.release();
      lock = null;
    } else if ((!lock || lock.released) && document.visibilityState === 'visible') {
      lock = (await navigator.wakeLock?.request('screen')) ?? null;
    }
  } catch {
    /* refused, e.g. by battery saver: the display then turns off as usual */
  }
}

/** One at a time, so a late "on" can never win over a newer "off". */
const sync = () => (queue = queue.then(apply));

export function setScreenAwake(on: boolean): Promise<void> {
  wanted = on;
  return sync();
}

/** Browsers drop the lock when the page is hidden; take it again on return. */
export function restoreScreenAwake(): void {
  if (wanted && document.visibilityState === 'visible') void sync();
}
