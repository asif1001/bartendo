/**
 * Guest mode lock. It belongs to this device only and is never sent to the cloud.
 * The PIN keeps guests out of the setup screens; it is stored as a salted hash.
 */
import { loadJSON, removeKey, saveJSON } from './localStore';

const KEY = 'guest-lock';
export const PIN_LENGTH = 4;
const MAX_TRIES = 5;
const WAIT_MS = 30_000;

let wrongTries = 0;
let blockedUntil = 0;

interface GuestLock {
  salt: string;
  hash: string;
}

export const isValidPin = (pin: string) => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);

async function hashPin(pin: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isGuestLocked(): boolean {
  return loadJSON<GuestLock | null>(KEY, null) !== null;
}

export async function lockForGuests(pin: string): Promise<void> {
  if (!isValidPin(pin)) throw new Error('The PIN must have 4 digits.');
  const salt = crypto.randomUUID();
  saveJSON<GuestLock>(KEY, { salt, hash: await hashPin(pin, salt) });
}

/** 'wait' after too many wrong tries, so the PIN cannot simply be guessed. */
export type UnlockResult = 'unlocked' | 'wrong' | 'wait';

export async function unlockWithPin(pin: string): Promise<UnlockResult> {
  if (Date.now() < blockedUntil) return 'wait';
  const lock = loadJSON<GuestLock | null>(KEY, null);
  if (lock && (await hashPin(pin, lock.salt)) !== lock.hash) {
    wrongTries += 1;
    if (wrongTries < MAX_TRIES) return 'wrong';
    wrongTries = 0;
    blockedUntil = Date.now() + WAIT_MS;
    return 'wait';
  }
  wrongTries = 0;
  removeKey(KEY);
  return 'unlocked';
}

/** Signing out also ends guest mode: getting back in needs the account. */
export function clearGuestLock(): void {
  removeKey(KEY);
}
