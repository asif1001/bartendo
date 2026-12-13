/** Pump calibration + configuration types (Stage 1). */

export type PumpDirection = 'F' | 'B';

export interface PumpConfig {
  /** 1–8, matches firmware convention. */
  pumpNo: number;
  /** Calibrated flow in ml per second. null = never calibrated. */
  mlPerSec: number | null;
  /** Dispensing direction used by every future dispense operation. */
  dispenseForward: boolean;
  /** ISO timestamp of the last calibration (null = never). */
  calibratedAt: string | null;
}

export const PUMP_COUNT = 8;

export function defaultPumpConfigs(): PumpConfig[] {
  return Array.from({ length: PUMP_COUNT }, (_, i) => ({
    pumpNo: i + 1,
    mlPerSec: null,
    dispenseForward: true,
    calibratedAt: null,
  }));
}

/** ml/min helper (UI unit) from stored ml/s. */
export function perMinute(config: PumpConfig): number | null {
  return config.mlPerSec === null ? null : config.mlPerSec * 60;
}

/** Clamp a measured calibration result to firmware-sane bounds. */
export function mlPerSecFromMl(ml: number, seconds: number): number {
  const rate = ml / seconds;
  return Math.min(100, Math.max(0.1, Math.round(rate * 1000) / 1000));
}
