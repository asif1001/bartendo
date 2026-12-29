/**
 * BLECommands.ts
 *
 * Builders and validators for the ESP32 text protocol (Stage 1 = pumps only).
 * Everything here must match firmware/Asif_ESP32_RGB_Controller.ino exactly.
 *
 *   PUMP:CFG:<n>:<NAME>:<mlPerSec>   assign flow rate to a pump (persists in NVS)
 *   PUMP:DIR:<n>:<F|B>               dispensing direction (persists in NVS)
 *   PUMP:ON:<n>:<F|B>                manual run, stops other pumps first (120 s cap)
 *   PUMP:OFF:<n>                     stop one pump
 *   POUR:<n>:<ms>[,<n>:<ms>…]        timed run using the configured direction
 *   POUR:<n>:<ms>:<backMs>           drink pour, then pull the liquid back (anti-drip)
 *   POUR:ABORT                       stop everything now
 *   STATUS                           read live state text
 */

import { BluetoothError } from '../../types/bluetooth';

export const PUMP_COUNT = 8;

/** Pump index 1-8 validation. */
export function validatePumpNo(pumpNo: number): number {
  const n = Math.round(pumpNo);
  if (!Number.isFinite(n) || n < 1 || n > PUMP_COUNT) {
    throw new BluetoothError('write-failed', `Pump number must be 1-${PUMP_COUNT}, got ${pumpNo}`);
  }
  return n;
}

/** Pump label must be short, uppercase, BLE-grammar safe. */
export function validatePumpName(name: string): string {
  const clean = name.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (clean.length === 0) {
    throw new BluetoothError('write-failed', 'Pump label must not be empty.');
  }
  return clean;
}

/** `PUMP:CFG:<n>:<NAME>:<mlPerSec>` — rate in ml/s, 0.1–100, 0.01 resolution. */
export function configurePump(pumpNo: number, name: string, mlPerSec: number): string {
  const n = validatePumpNo(pumpNo);
  const rate = Math.round(Math.min(100, Math.max(0.1, mlPerSec)) * 100) / 100;
  return `PUMP:CFG:${n}:${validatePumpName(name)}:${rate}`;
}

/** `PUMP:DIR:<n>:<F|B>` — persist the dispensing direction. */
export function setPumpDirection(pumpNo: number, direction: 'F' | 'B'): string {
  return `PUMP:DIR:${validatePumpNo(pumpNo)}:${direction}`;
}

/** `PUMP:ON:<n>:<F|B>[:<ms>]` — manual run for direction testing.
 *  With ms, the firmware stops it on its own timer (100–120000 ms). */
export function pumpOn(pumpNo: number, direction: 'F' | 'B', durationMs?: number): string {
  const n = validatePumpNo(pumpNo);
  const suffix =
    durationMs === undefined
      ? ''
      : `:${Math.round(Math.min(120_000, Math.max(100, durationMs)))}`;
  return `PUMP:ON:${n}:${direction}${suffix}`;
}

/** `PUMP:OFF:<n>` */
export function pumpOff(pumpNo: number): string {
  return `PUMP:OFF:${validatePumpNo(pumpNo)}`;
}

/** POUR ms bounds — the firmware rejects values outside this window. */
export const POUR_MIN_MS = 100;
export const POUR_MAX_MS = 600_000;

/** Longest anti-drip pull-back, and the rest before the motor reverses. */
export const PULL_BACK_MAX_MS = 10_000;
export const REVERSE_GAP_MS = 300;

export interface PourPair {
  pumpNo: number;
  ms: number;
  /**
   * Set (0 included) for drink pours: the firmware first refills what the last
   * pull-back emptied, pours, then runs backwards for this long. Leave out for
   * priming, cleaning and tests.
   */
  backMs?: number;
}

/** `POUR:<n>:<ms>,<n>:<ms>,…` — firmware runs each timer independently. */
export function pour(pairs: PourPair[]): string {
  if (pairs.length === 0) {
    throw new BluetoothError('write-failed', 'A run needs at least one pump.');
  }
  const parts = pairs.map(({ pumpNo, ms, backMs }) => {
    const n = validatePumpNo(pumpNo);
    const duration = Math.round(Math.min(POUR_MAX_MS, Math.max(POUR_MIN_MS, ms)));
    if (backMs === undefined) return `${n}:${duration}`;
    return `${n}:${duration}:${Math.round(Math.min(PULL_BACK_MAX_MS, Math.max(0, backMs)))}`;
  });
  return `POUR:${parts.join(',')}`;
}

/** `POUR:ABORT` — emergency stop of every pump. */
export function abortPour(): string {
  return 'POUR:ABORT';
}

/** `STATUS` — firmware replies with its current state text. */
export function queryStatus(): string {
  return 'STATUS';
}

/**
 * Read `|PULL:<ms>,…` from a STATUS text: how far each hose (pump 1 first) is
 * pulled back. null = this firmware has no anti-drip step.
 */
export function parsePulledBack(status: string): number[] | null {
  const match = status.match(/\|PULL:([\d,]+)/);
  return match ? match[1].split(',').map(Number) : null;
}

/** Assert a command is only sent to a live connection. */
export function assertConnected(isConnected: boolean): void {
  if (!isConnected) {
    throw new BluetoothError('not-connected', 'Device is not connected.');
  }
}
