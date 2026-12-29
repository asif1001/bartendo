/**
 * Pour engine — schedules a drink across the existing ESP32 protocol.
 *
 * Existing firmware (unchanged) accepts:
 *   POUR:<n>:<ms>   -> start pump n for ms on its own hardware timer
 *   POUR:ABORT      -> stop every pump immediately
 *
 * App-side rules layered on top:
 *   - max 4 pumps concurrently (recipes with 5..8 ingredients queue)
 *   - each continuous pump run chunk is capped at 300 000 ms (5 minutes)
 *   - pause = ABORT + remember remaining ms; resume re-issues remaining ms
 *   - stop = ABORT and never auto-restart
 *   - anti-drip: each pump first refills what the last pull-back emptied, and
 *     runs backwards for PULL_BACK_MS as soon as its own ingredient is poured
 */
import { abortPour, pour } from './bluetooth/BLECommands';
import { PULL_BACK_MS, REVERSE_GAP_MS } from './bluetooth/hoses';
import type { PumpConfig } from '../types/pumps';
import type { Ingredient, Recipe } from '../types/models';
import { pumpForIngredient } from './matching';
import { scaleIngredients } from './scaling';

export const MAX_CONCURRENT_PUMPS = 4;
export const MAX_CONTINUOUS_MS = 300_000;

export interface PourItem {
  pumpNo: number;
  ingredientId: string;
  ml: number;
  durationMs: number;
}

export type PourItemStatus = 'queued' | 'running' | 'done';

export interface PourItemSnapshot {
  pumpNo: number;
  ingredientId: string;
  ml: number;
  durationMs: number;
  remainingMs: number;
  dispensedMl: number;
  status: PourItemStatus;
  /** Fully poured, now pulling the liquid back up the hose. */
  pullingBack: boolean;
}

export interface PourSnapshot {
  items: PourItemSnapshot[];
  paused: boolean;
  totalMs: number;
  remainingMs: number;
  totalMl: number;
  dispensedMl: number;
}

export type SendFn = (command: string) => Promise<void>;

/** The machine's anti-drip functions (see BluetoothManager). */
export interface HoseControl {
  pulledBackMs(pumpNo: number): number;
  pullBack(pumpNo: number, ms: number): Promise<boolean>;
}

/** Validate and build pour items for a recipe scaled to the requested serve. */
export function buildPourItems(
  recipe: Recipe,
  targetMl: number,
  pumps: PumpConfig[],
): { items: PourItem[]; missing: string[]; uncalibrated: number[]; durationMs: number } {
  const items: PourItem[] = [];
  const missing: string[] = [];
  const uncalibrated: number[] = [];
  let durationMs = 0;
  for (const ing of scaleIngredients(recipe, targetMl)) {
    const pump = pumpForIngredient(pumps, ing.ingredientId);
    if (!pump) {
      missing.push(ing.ingredientId);
      continue;
    }
    if (pump.mlPerSec === null || pump.mlPerSec <= 0) {
      uncalibrated.push(pump.pumpNo);
      continue;
    }
    const { ml } = ing;
    const ms = Math.max(100, Math.round((ml / pump.mlPerSec) * 1000));
    durationMs = Math.max(durationMs, ms);
    items.push({ pumpNo: pump.pumpNo, ingredientId: ing.ingredientId, ml, durationMs: ms });
  }
  return { items, missing, uncalibrated, durationMs };
}

interface InternalItem extends PourItem {
  status: PourItemStatus | 'clearing';
  /** Refill at the start of the current run; no drink comes out yet. */
  leadMs: number;
  /** Pull-back still to do, and when it may start. */
  clearMs: number;
  clearFrom: number;
  remainingMs: number;
  dispensedMl: number;
  startedAt: number | null;
  chunkMs: number;
  /** duration used to compute progress */
  fullDurationMs: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export class PourEngine {
  private items: InternalItem[];
  private paused = false;
  private stopped = false;
  private finished = false;
  private readonly totalMs: number;
  private readonly totalMl: number;

  constructor(
    items: PourItem[],
    private readonly send: SendFn,
    private readonly onChange: (snapshot: PourSnapshot) => void,
    private readonly onComplete: (result: 'completed' | 'stopped') => void,
    private readonly hoses: HoseControl,
  ) {
    this.items = items.map((item) => ({
      ...item,
      status: 'queued',
      leadMs: 0,
      clearMs: PULL_BACK_MS,
      clearFrom: 0,
      remainingMs: item.durationMs,
      dispensedMl: 0,
      startedAt: null,
      chunkMs: 0,
      fullDurationMs: item.durationMs,
    }));
    this.totalMs = Math.max(...items.map((i) => i.durationMs), 0);
    this.totalMl = items.reduce((s, i) => s + i.ml, 0);
  }

  getSnapshot(): PourSnapshot {
    const now = Date.now();
    const items = this.items.map((item) => {
      let remainingMs = item.remainingMs;
      let dispensedMl = item.dispensedMl;
      const pullingBack = item.status === 'clearing';
      let extraMs = item.status === 'done' ? 0 : item.clearMs + (pullingBack ? 0 : REVERSE_GAP_MS);
      if (pullingBack && item.startedAt !== null) extraMs = Math.max(0, item.clearMs - (now - item.startedAt));
      if (item.status === 'queued') extraMs += this.hoses.pulledBackMs(item.pumpNo);
      if (item.status === 'running' && item.startedAt !== null) {
        const ran = now - item.startedAt;
        const elapsed = Math.min(item.chunkMs, Math.max(0, ran - item.leadMs));
        extraMs += Math.max(0, item.leadMs - ran);
        remainingMs = Math.max(0, item.remainingMs - elapsed);
        const consumed = Math.min(item.ml, item.ml * (1 - remainingMs / item.fullDurationMs));
        dispensedMl = consumed;
      }
      return {
        pumpNo: item.pumpNo,
        ingredientId: item.ingredientId,
        ml: item.ml,
        durationMs: item.durationMs,
        remainingMs: remainingMs + extraMs,
        dispensedMl: item.status === 'done' || pullingBack ? item.ml : dispensedMl,
        status: item.status === 'clearing' ? ('running' as const) : item.status,
        pullingBack,
      };
    });
    const remainingMs = Math.max(...items.map((i) => i.remainingMs), 0);
    const dispensedMl = items.reduce((s, i) => s + i.dispensedMl, 0);
    return { items, paused: this.paused, totalMs: this.totalMs, remainingMs, totalMl: this.totalMl, dispensedMl };
  }

  private emit(): void {
    this.onChange(this.getSnapshot());
  }

  start(): void {
    void this.loop();
  }

  pause(): void {
    if (this.paused || this.finished || this.stopped) return;
    this.paused = true;
    this.settleRunning();
    void this.send(abortPour()).catch(() => undefined);
    this.emit();
  }

  resume(): void {
    if (!this.paused || this.finished || this.stopped) return;
    this.paused = false;
    this.emit();
  }

  stop(): void {
    if (this.finished || this.stopped) return;
    this.stopped = true;
    this.settleRunning();
    void this.send(abortPour()).catch(() => undefined);
    this.emit();
  }

  /** Fold elapsed running time into remaining time and mark pumps idle. */
  private settleRunning(): void {
    const now = Date.now();
    for (const item of this.items) {
      if (item.status === 'running' && item.startedAt !== null) {
        const elapsed = Math.min(item.chunkMs, Math.max(0, now - item.startedAt - item.leadMs));
        item.remainingMs = Math.max(0, item.remainingMs - elapsed);
        if (item.remainingMs <= 0) {
          item.status = 'clearing';
          item.clearFrom = now + REVERSE_GAP_MS;
          item.dispensedMl = item.ml;
        } else {
          item.status = 'queued';
          item.dispensedMl = item.ml * (1 - item.remainingMs / item.fullDurationMs);
        }
        item.startedAt = null;
        item.chunkMs = 0;
      } else if (item.status === 'clearing' && item.startedAt !== null) {
        item.clearMs = Math.max(0, item.clearMs - (now - item.startedAt));
        item.startedAt = null;
        item.clearFrom = now + REVERSE_GAP_MS;
      }
    }
  }

  /** Finish and start pull-backs. */
  private async clearHoses(): Promise<void> {
    for (const item of this.items) {
      if (item.status !== 'clearing') continue;
      if (item.startedAt !== null) {
        if (Date.now() - item.startedAt < item.clearMs) continue;
        item.clearMs = 0;
      }
      // After a pause part of the pull-back may already be done.
      if (item.clearMs > 0) item.clearMs = PULL_BACK_MS - this.hoses.pulledBackMs(item.pumpNo);
      if (item.clearMs < 100) {
        item.status = 'done';
        item.startedAt = null;
        continue;
      }
      if (this.paused || this.stopped || Date.now() < item.clearFrom) continue;
      try {
        const started = await this.hoses.pullBack(item.pumpNo, item.clearMs);
        if (this.paused || this.stopped) continue;
        if (started) item.startedAt = Date.now();
        else item.clearMs = 0; // stopped from another screen: stay stopped
      } catch {
        item.clearMs = 0; // the drink itself is complete
      }
    }
  }

  private async loop(): Promise<void> {
    while (!this.finished) {
      if (this.stopped) {
        this.finished = true;
        this.settleRunning();
        await this.send(abortPour()).catch(() => undefined);
        this.emit();
        this.onComplete('stopped');
        return;
      }
      if (this.paused) {
        await sleep(100);
        continue;
      }
      const now = Date.now();

      // Advance running pumps whose hardware-timed chunk has elapsed.
      for (const item of this.items) {
        if (item.status === 'running' && item.startedAt !== null) {
          const elapsed = now - item.startedAt;
          if (elapsed >= item.leadMs + item.chunkMs) {
            item.remainingMs = Math.max(0, item.remainingMs - item.chunkMs);
            item.dispensedMl = item.ml * (1 - item.remainingMs / item.fullDurationMs);
            item.startedAt = null;
            item.chunkMs = 0;
            item.status = item.remainingMs <= 0 ? 'clearing' : 'queued';
            if (item.status === 'clearing') {
              item.dispensedMl = item.ml;
              item.clearFrom = now + REVERSE_GAP_MS;
            }
          }
        }
      }

      await this.clearHoses();

      const running = this.items.filter((i) => i.status === 'running' || i.status === 'clearing').length;
      let slots = MAX_CONCURRENT_PUMPS - running;
      for (const item of this.items) {
        if (this.paused || this.stopped) break;
        if (slots <= 0) break;
        if (item.status !== 'queued') continue;
        if (item.remainingMs <= 0) {
          item.status = 'done';
          item.dispensedMl = item.ml;
          continue;
        }
        const chunkMs = Math.min(item.remainingMs, MAX_CONTINUOUS_MS);
        const leadMs = Math.round(this.hoses.pulledBackMs(item.pumpNo));
        try {
          await this.send(pour([{ pumpNo: item.pumpNo, ms: leadMs + chunkMs }]));
        } catch {
          // A failed write leaves the pump stopped; wait briefly and retry once
          await sleep(300);
          if (this.stopped || this.paused) break;
          try {
            await this.send(pour([{ pumpNo: item.pumpNo, ms: leadMs + chunkMs }]));
          } catch {
            this.stopped = true;
            break;
          }
        }
        item.status = 'running';
        item.startedAt = Date.now();
        item.chunkMs = chunkMs;
        item.leadMs = leadMs;
        slots -= 1;
      }

      if (this.items.every((i) => i.status === 'done')) {
        this.finished = true;
        this.emit();
        this.onComplete('completed');
        return;
      }
      this.emit();
      await sleep(100);
    }
  }
}

/** Human label helper for validation errors. */
export function missingIngredientNames(ids: string[], ingredients: Ingredient[]): string[] {
  return ids.map((id) => ingredients.find((i) => i.id === id)?.name ?? id);
}
