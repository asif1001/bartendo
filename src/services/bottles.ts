/**
 * Bottle levels: how much each bottle still holds, estimated from what the app poured.
 * Tracking is optional per pump. A pump without a bottle size is never low and never short.
 */
import type { PumpConfig } from '../types/pumps';

/** A bottle under this amount shows a low warning. */
export const LOW_BOTTLE_ML = 100;

export const BOTTLE_SIZES_ML = [500, 700, 750, 1000];
export const MAX_BOTTLE_ML = 20_000;

export interface Dispensed {
  pumpNo: number;
  ml: number;
}

export interface BottleLevel {
  bottleMl: number;
  remainingMl: number;
  percent: number;
  low: boolean;
}

/** Current level, or null when this pump's bottle is not tracked. */
export function bottleLevel(pump: PumpConfig): BottleLevel | null {
  const { bottleMl } = pump;
  if (!bottleMl || bottleMl <= 0) return null;
  const remainingMl = Math.min(bottleMl, Math.max(0, pump.remainingMl ?? bottleMl));
  return {
    bottleMl,
    remainingMl,
    percent: Math.round((remainingMl / bottleMl) * 100),
    low: remainingMl < LOW_BOTTLE_ML,
  };
}

/** What a tracked bottle holds after `ml` left it; null when nothing changes. */
export function remainingAfter(pump: PumpConfig, ml: number): number | null {
  const level = bottleLevel(pump);
  if (!level || !(ml > 0)) return null;
  return Math.max(0, Math.round((level.remainingMl - ml) * 10) / 10);
}

export interface Shortage {
  pump: PumpConfig;
  neededMl: number;
  remainingMl: number;
}

/** Tracked bottles that hold less than the planned drink needs. */
export function findShortages(items: Dispensed[], pumps: PumpConfig[]): Shortage[] {
  return items.flatMap(({ pumpNo, ml }) => {
    const pump = pumps.find((p) => p.pumpNo === pumpNo);
    const level = pump && bottleLevel(pump);
    return pump && level && level.remainingMl < ml
      ? [{ pump, neededMl: ml, remainingMl: level.remainingMl }]
      : [];
  });
}
