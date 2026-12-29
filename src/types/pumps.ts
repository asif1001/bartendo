/** Device pump configuration (per physical ESP32 profile). */

export type PumpDirection = 'F' | 'B';

export interface PumpConfig {
  /** 1–8, matches firmware convention. */
  pumpNo: number;
  /** Assigned ingredient id (null = unassigned). */
  ingredientId: string | null;
  /** Calibrated flow in ml per second. null = never calibrated. */
  mlPerSec: number | null;
  /** Dispensing direction used by every future dispense operation. */
  dispenseForward: boolean;
  /** Seconds to prime the hose (Get Ready). */
  primingSeconds: number;
  /** Seconds to reverse-drain the hose (Clean Up). */
  reverseDrainSeconds: number;
  /** Seconds to pull the liquid back up after a pour so nothing drips. 0 = off. */
  pullBackSeconds?: number;
  /** Ready after a confirmed priming cycle (never auto-assumed). */
  isPrimed: boolean;
  /** Used since last clean-up — needs cleaning before next drink. */
  requiresCleaning: boolean;
  /** Whether this pump participates in matching / dispensing. */
  isEnabled: boolean;
  /** ISO timestamp of last calibration. */
  calibratedAt?: string | null;
  /** Size of the connected bottle in mL. null = its level is not tracked. */
  bottleMl?: number | null;
  /** Estimated mL left in that bottle. */
  remainingMl?: number | null;
}

export const PUMP_COUNT = 8;

export const DEFAULT_PRIMING_SECONDS = 5;
export const DEFAULT_DRAIN_SECONDS = 5;
export const DEFAULT_PULL_BACK_SECONDS = 3;
export const MAX_PULL_BACK_SECONDS = 10;

export function defaultPumpConfigs(): PumpConfig[] {
  return Array.from({ length: PUMP_COUNT }, (_, i) => ({
    pumpNo: i + 1,
    ingredientId: null,
    mlPerSec: null,
    dispenseForward: true,
    primingSeconds: DEFAULT_PRIMING_SECONDS,
    reverseDrainSeconds: DEFAULT_DRAIN_SECONDS,
    pullBackSeconds: DEFAULT_PULL_BACK_SECONDS,
    isPrimed: false,
    requiresCleaning: false,
    isEnabled: true,
    calibratedAt: null,
    bottleMl: null,
    remainingMl: null,
  }));
}

/** Merge stored pump records with current defaults (forward-compatible). */
export function normalizePumps(stored: Partial<PumpConfig>[] | null | undefined): PumpConfig[] {
  const base = defaultPumpConfigs();
  if (!Array.isArray(stored)) return base;
  return base.map((def) => {
    const found = stored.find((p) => p && p.pumpNo === def.pumpNo);
    return found ? { ...def, ...found, pumpNo: def.pumpNo } : def;
  });
}

/**
 * Longest pull-back that still leaves liquid in the hose. Priming time is what
 * a whole empty hose takes, so stay a second below it: emptying the hose would
 * push air into the bottle and make the next pour too large.
 */
export function maxPullBackSeconds(config: PumpConfig): number {
  return Math.max(0, Math.min(MAX_PULL_BACK_SECONDS, config.primingSeconds - 1));
}

/** Pull-back used after a drink, in seconds. */
export function pullBackSeconds(config: PumpConfig): number {
  return Math.max(0, Math.min(config.pullBackSeconds ?? DEFAULT_PULL_BACK_SECONDS, maxPullBackSeconds(config)));
}

/** ml/min helper (UI unit) from stored ml/s. */
export function perMinute(config: PumpConfig): number | null {
  return config.mlPerSec === null ? null : config.mlPerSec * 60;
}
