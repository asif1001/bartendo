import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isGuestLocked, lockForGuests, unlockWithPin } from './guestLock';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('locks with a PIN, never stores it as typed, and opens only with that PIN', async () => {
  await expect(lockForGuests('12')).rejects.toThrow();
  await lockForGuests('4821');
  expect(isGuestLocked()).toBe(true);
  expect([...store.values()].join()).not.toContain('"4821"');
  expect(await unlockWithPin('0000')).toBe('wrong');
  expect(isGuestLocked()).toBe(true);
  expect(await unlockWithPin('4821')).toBe('unlocked');
  expect(isGuestLocked()).toBe(false);
});

it('makes the guest wait after five wrong tries', async () => {
  vi.useFakeTimers();
  await lockForGuests('4821');
  for (let i = 0; i < 4; i++) expect(await unlockWithPin('0000')).toBe('wrong');
  expect(await unlockWithPin('0000')).toBe('wait');
  expect(await unlockWithPin('4821')).toBe('wait');
  vi.advanceTimersByTime(30_001);
  expect(await unlockWithPin('4821')).toBe('unlocked');
});
