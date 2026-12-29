import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bottleLevel, findShortages, LOW_BOTTLE_ML, remainingAfter } from './bottles';
import { PourEngine, type PourSnapshot } from './pourEngine';
import { defaultPumpConfigs, type PumpConfig } from '../types/pumps';

const pump = (patch: Partial<PumpConfig>): PumpConfig => ({ ...defaultPumpConfigs()[0], ...patch });

describe('bottle levels', () => {
  it('ignores pumps without a bottle size', () => {
    const p = pump({ ingredientId: 'vodka' });
    expect(bottleLevel(p)).toBeNull();
    expect(remainingAfter(p, 50)).toBeNull();
    expect(findShortages([{ pumpNo: 1, ml: 500 }], [p])).toEqual([]);
  });

  it('subtracts pours, never goes below zero and flags a low bottle', () => {
    expect(remainingAfter(pump({ bottleMl: 750, remainingMl: 750 }), 45.25)).toBe(704.8);
    expect(remainingAfter(pump({ bottleMl: 750, remainingMl: 20 }), 45)).toBe(0);
    expect(bottleLevel(pump({ bottleMl: 750, remainingMl: LOW_BOTTLE_ML }))?.low).toBe(false);
    expect(bottleLevel(pump({ bottleMl: 750, remainingMl: LOW_BOTTLE_ML - 1 }))?.low).toBe(true);
    expect(bottleLevel(pump({ bottleMl: 750 }))?.remainingMl).toBe(750);
  });

  it('reports a shortage only when the drink needs more than is left', () => {
    const pumps = [pump({ bottleMl: 750, remainingMl: 40 })];
    expect(findShortages([{ pumpNo: 1, ml: 40 }], pumps)).toEqual([]);
    expect(findShortages([{ pumpNo: 1, ml: 41 }], pumps)).toMatchObject([{ neededMl: 41, remainingMl: 40 }]);
  });
});

describe('poured amount', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const start = () => {
    let last: PourSnapshot | null = null;
    const done = vi.fn();
    const engine = new PourEngine(
      [{ pumpNo: 1, ingredientId: 'vodka', ml: 40, durationMs: 10_000 }],
      async () => {},
      (s) => (last = s),
      done,
      { pulledBackMs: () => 0, pullBack: async () => true },
    );
    engine.start();
    return { engine, done, ml: () => last!.dispensedMl };
  };

  it('keeps what already ran when a pour is paused and stopped', async () => {
    const { engine, done, ml } = start();
    await vi.advanceTimersByTimeAsync(5_000);
    engine.pause();
    expect(ml()).toBeCloseTo(20, 0);
    await vi.advanceTimersByTimeAsync(3_000);
    engine.stop();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalledWith('stopped');
    expect(engine.getSnapshot().dispensedMl).toBeCloseTo(20, 0);
  });

  it('counts the running part when stopped directly, and all of it when finished', async () => {
    const stopped = start();
    await vi.advanceTimersByTimeAsync(2_500);
    stopped.engine.stop();
    await vi.advanceTimersByTimeAsync(200);
    expect(stopped.engine.getSnapshot().dispensedMl).toBeCloseTo(10, 0);
    const full = start();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(full.done).toHaveBeenCalledWith('completed');
    expect(full.engine.getSnapshot().dispensedMl).toBe(40);
  });
});
