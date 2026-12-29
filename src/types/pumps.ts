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
  /** Ready after a confirmed priming cycle (never auto-assumed). */
  isPrimed: boolean;
  /** Used since last clean-up — needs cleaning before next drink. */
  requiresCleaning: boolean;
  /** Whether this pump participates in matching / dispensing. */
  isEnabled: boolean;
  /** ISO timestamp of last calibration. */
  calibratedAt?: string | null;
  /** Saved on this phone but not yet confirmed by the machine. Never stored in the account. */
  calibrationUnsent?: boolean;
  /** Size of the connected bottle in mL. null = its level is not tracked. */
  bottleMl?: number | null;
  /** Estimated mL left in that bottle. */
  remainingMl?: number | null;
}

export const PUMP_COUNT = 8;

export const DEFAULT_PRIMING_SECONDS = 5;
export const DEFAULT_DRAIN_SECONDS = 5;

export function defaultPumpConfigs(): PumpConfig[] {
  return Array.from({ length: PUMP_COUNT }, (_, i) => ({
    pumpNo: i + 1,
    ingredientId: null,
    mlPerSec: null,
    dispenseForward: true,
    primingSeconds: DEFAULT_PRIMING_SECONDS,
    reverseDrainSeconds: DEFAULT_DRAIN_SECONDS,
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

/** ml/min helper (UI unit) from stored ml/s. */
export function perMinute(config: PumpConfig): number | null {
  return config.mlPerSec === null ? null : config.mlPerSec * 60;
}
