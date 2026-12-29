/**
 * Tells when any pump is running, by watching the commands the machine accepted.
 * Every screen sends through the same manager, so this covers pouring, Get Ready,
 * Clean Up, calibration and tests without any of them having to report it.
 */
import type { BluetoothState } from './bluetooth/BluetoothManager';

/** The firmware stops a manual run without a duration after two minutes. */
const MANUAL_CAP_MS = 120_000;
/** Stay "running" across the short gaps between two runs of the same job. */
export const LINGER_MS = 5_000;

interface StateSource {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Pick<BluetoothState, 'connectionState' | 'lastCommand' | 'lastCommandAt' | 'busyWrites'>;
}

/** When each pump stops, after `command` was accepted at `now`. */
export function pumpEndsAfter(ends: Map<number, number>, command: string, now: number): Map<number, number> {
  if (command === 'POUR:ABORT') return new Map();
  let m = command.match(/^PUMP:ON:(\d):[FB](?::(\d+))?$/);
  // A manual run stops every other pump.
  if (m) return new Map([[Number(m[1]), now + (m[2] ? Number(m[2]) : MANUAL_CAP_MS)]]);
  const next = new Map(ends);
  m = command.match(/^PUMP:OFF:(\d)$/);
  if (m) next.delete(Number(m[1]));
  else if (command.startsWith('POUR:')) {
    for (const pair of command.slice(5).split(',')) {
      const [pumpNo, ms] = pair.split(':').map(Number);
      next.set(pumpNo, now + ms);
    }
  }
  return next;
}

/** Calls `onChange` when the first pump starts and shortly after the last one stops. */
export function watchPumps(source: StateSource, onChange: (running: boolean) => void): () => void {
  let ends = new Map<number, number>();
  let seenAt = source.getSnapshot().lastCommandAt;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (next: boolean) => {
    if (next === running) return;
    running = next;
    onChange(next);
  };

  const update = () => {
    const { connectionState, lastCommand, lastCommandAt, busyWrites } = source.getSnapshot();
    if (connectionState !== 'connected') {
      // The machine stops every pump when the link drops.
      ends = new Map();
      seenAt = null;
    } else {
      // `lastCommand` also changes when a command is only queued; `lastCommandAt`
      // changes only once the machine has accepted it.
      if (busyWrites || lastCommandAt === seenAt) return;
      seenAt = lastCommandAt;
      if (!lastCommand || !lastCommandAt) return;
      ends = pumpEndsAfter(ends, lastCommand, Date.now());
    }
    const left = Math.max(0, ...ends.values()) - Date.now();
    if (left > 0) set(true);
    if (!running) return;
    clearTimeout(timer);
    timer = setTimeout(() => set(false), Math.max(0, left) + LINGER_MS);
  };

  const unsubscribe = source.subscribe(update);
  return () => {
    unsubscribe();
    clearTimeout(timer);
    set(false);
  };
}
