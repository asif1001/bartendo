import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PourEngine, type PourItem, type PourSnapshot, type ReadPulledBackFn } from './pourEngine';
import { defaultPumpConfigs, pullBackSeconds } from '../types/pumps';

const item = (pumpNo: number, durationMs: number, backMs?: number): PourItem => ({
  pumpNo,
  ingredientId: `i${pumpNo}`,
  ml: durationMs / 100,
  durationMs,
  backMs,
});

function setup(items: PourItem[], read?: ReadPulledBackFn) {
  const sent: string[] = [];
  let last: PourSnapshot | null = null;
  const done = vi.fn();
  const engine = new PourEngine(items, async (c) => void sent.push(c), (s) => (last = s), done, read);
  return { engine, sent, done, last: () => last! };
}

describe('anti-drip pull-back', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for refill, pour and pull-back, and counts only the drink', async () => {
    const t = setup([item(1, 5000, 3000)], async () => [3000, 0, 0, 0, 0, 0, 0, 0]);
    t.engine.start();
    await vi.advanceTimersByTimeAsync(2900);
    expect(t.sent).toEqual(['POUR:1:5000:3000']);
    expect(t.last().dispensedMl).toBe(0);
    await vi.advanceTimersByTimeAsync(5600); // 8.5 s: glass is full, pump reversing
    expect(t.last().dispensedMl).toBe(50);
    expect(t.last().items[0].pullingBack).toBe(true);
    expect(t.done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000); // 11.3 s in total
    expect(t.done).toHaveBeenCalledWith('completed');
  });

  it('keeps the old command and timing on firmware without anti-drip', async () => {
    const t = setup([item(1, 5000, 3000)], async () => null);
    t.engine.start();
    await vi.advanceTimersByTimeAsync(5200);
    expect(t.sent).toEqual(['POUR:1:5000']);
    expect(t.done).toHaveBeenCalledWith('completed');
  });

  it('still asks for anti-drip when the machine did not answer', async () => {
    const t = setup([item(1, 5000, 3000)], async () => {
      throw new Error('read failed');
    });
    t.engine.start();
    await vi.advanceTimersByTimeAsync(100);
    expect(t.sent).toEqual(['POUR:1:5000:3000']);
  });

  it('resumes with the full drink when paused during the refill', async () => {
    const t = setup([item(1, 5000, 3000)], async () => [3000, 0, 0, 0, 0, 0, 0, 0]);
    t.engine.start();
    await vi.advanceTimersByTimeAsync(1000);
    t.engine.pause();
    expect(t.last().dispensedMl).toBe(0);
    t.engine.resume();
    await vi.advanceTimersByTimeAsync(200);
    expect(t.sent).toEqual(['POUR:1:5000:3000', 'POUR:ABORT', 'POUR:1:5000:3000']);
  });

  it('pulls back only after the last chunk of a long pour', async () => {
    const t = setup([item(1, 301_000, 3000)], async () => Array(8).fill(0));
    t.engine.start();
    await vi.advanceTimersByTimeAsync(305_500);
    expect(t.sent).toEqual(['POUR:1:300000:0', 'POUR:1:1000:3000']);
    expect(t.done).toHaveBeenCalledWith('completed');
  });

  it('never empties the hose: pull-back stays below the priming time', () => {
    const pump = defaultPumpConfigs()[0];
    expect(pullBackSeconds(pump)).toBe(3);
    expect(pullBackSeconds({ ...pump, primingSeconds: 3 })).toBe(2);
    expect(pullBackSeconds({ ...pump, pullBackSeconds: 0 })).toBe(0);
    expect(pullBackSeconds({ ...pump, pullBackSeconds: undefined })).toBe(3);
  });
});
