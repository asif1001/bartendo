/**
 * Pour engine — schedules a drink across the existing ESP32 protocol.
 *
 * Firmware commands used:
 *   POUR:<n>:<ms>[:<backMs>] -> start pump n for ms on its own hardware timer,
 *                               then pull the liquid back for backMs
 *   POUR:ABORT               -> stop every pump immediately
 *
 * App-side rules layered on top:
 *   - max 4 pumps concurrently (recipes with 5..8 ingredients queue)
 *   - each continuous pump run chunk is capped at 300 000 ms (5 minutes)
 *   - pause = ABORT + remember remaining ms; resume re-issues remaining ms
 *   - firmware with anti-drip first refills the hose, so a run lasts
 *     refill + pour + gap + pull-back; only the middle part is drink
 *   - stop = ABORT and never auto-restart
 */
import { REVERSE_GAP_MS, abortPour, pour } from './bluetooth/BLECommands';
import { pullBackSeconds, type PumpConfig } from '../types/pumps';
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
  /** Anti-drip pull-back after this ingredient. */
  backMs?: number;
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

/**
 * Asks the machine how many ms each hose (pump 1 first) is pulled back.
 * null = old firmware without anti-drip; undefined = the machine did not answer.
 */
export type ReadPulledBackFn = () => Promise<number[] | null | undefined>;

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
    items.push({ pumpNo: pump.pumpNo, ingredientId: ing.ingredientId, ml, durationMs: ms, backMs: pullBackSeconds(pump) * 1000 });
  }
  return { items, missing, uncalibrated, durationMs };
}

interface InternalItem extends PourItem {
  status: PourItemStatus;
  remainingMs: number;
  dispensedMl: number;
  startedAt: number | null;
  chunkMs: number;
  /** Refill still needed before drink comes out. */
  leadMs: number;
  /** Gap + pull-back after the running chunk (0 unless it is the last one). */
  tailMs: number;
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
    private readonly readPulledBack: ReadPulledBackFn = async () => null,
  ) {
    this.items = items.map((item) => ({
      ...item,
      status: 'queued',
      remainingMs: item.durationMs,
      dispensedMl: 0,
      startedAt: null,
      chunkMs: 0,
      leadMs: 0,
      tailMs: 0,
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
      let waitMs = item.leadMs + (item.status === 'done' ? 0 : this.tailFor(item));
      let pullingBack = false;
      if (item.status === 'running' && item.startedAt !== null) {
        const ran = now - item.startedAt;
        const elapsed = Math.min(item.chunkMs, Math.max(0, ran - item.leadMs));
        remainingMs = Math.max(0, item.remainingMs - elapsed);
        const tailLeft = Math.min(item.tailMs, Math.max(0, item.leadMs + item.chunkMs + item.tailMs - ran));
        waitMs = Math.max(0, item.leadMs - ran) + tailLeft;
        pullingBack = remainingMs <= 0 && tailLeft > 0;
        const consumed = Math.min(item.ml, item.ml * (1 - remainingMs / item.fullDurationMs));
        dispensedMl = consumed;
      }
      return {
        pumpNo: item.pumpNo,
        ingredientId: item.ingredientId,
        ml: item.ml,
        durationMs: item.durationMs,
        remainingMs: remainingMs + waitMs,
        dispensedMl: item.status === 'done' ? item.ml : dispensedMl,
        status: item.status,
        pullingBack,
      };
    });
    const remainingMs = Math.max(...items.map((i) => i.remainingMs), 0);
    const dispensedMl = items.reduce((s, i) => s + i.dispensedMl, 0);
    return { items, paused: this.paused, totalMs: this.totalMs, remainingMs, totalMl: this.totalMl, dispensedMl };
  }

  /** Gap + pull-back that follow the last chunk of an item. */
  private tailFor(item: InternalItem): number {
    return item.backMs ? REVERSE_GAP_MS + item.backMs : 0;
  }

  private emit(): void {
    this.onChange(this.getSnapshot());
  }

  start(): void {
    void this.run();
  }

  private async run(): Promise<void> {
    const pulled = await this.readPulledBack().catch(() => undefined);
    for (const item of this.items) {
      if (pulled === null) item.backMs = undefined;
      else item.leadMs = pulled?.[item.pumpNo - 1] ?? 0;
    }
    await this.loop();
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
        const ran = now - item.startedAt;
        const elapsed = Math.min(item.chunkMs, Math.max(0, ran - item.leadMs));
        item.leadMs = Math.max(0, item.leadMs - ran);
        item.remainingMs = Math.max(0, item.remainingMs - elapsed);
        if (item.remainingMs <= 0) {
          item.status = 'done';
          item.dispensedMl = item.ml;
        } else {
          item.status = 'queued';
          item.dispensedMl = item.ml * (1 - item.remainingMs / item.fullDurationMs);
        }
        item.startedAt = null;
        item.chunkMs = 0;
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
          if (elapsed >= item.leadMs + item.chunkMs + item.tailMs) {
            item.leadMs = 0;
            item.remainingMs = Math.max(0, item.remainingMs - item.chunkMs);
            item.dispensedMl = item.ml * (1 - item.remainingMs / item.fullDurationMs);
            item.startedAt = null;
            item.chunkMs = 0;
            item.status = item.remainingMs <= 0 ? 'done' : 'queued';
            if (item.status === 'done') item.dispensedMl = item.ml;
          }
        }
      }

      const running = this.items.filter((i) => i.status === 'running').length;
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
        const lastChunk = chunkMs >= item.remainingMs;
        const command = pour([
          { pumpNo: item.pumpNo, ms: chunkMs, backMs: item.backMs === undefined ? undefined : lastChunk ? item.backMs : 0 },
        ]);
        try {
          await this.send(command);
        } catch {
          // A failed write leaves the pump stopped; wait briefly and retry once
          await sleep(300);
          if (this.stopped || this.paused) break;
          try {
            await this.send(command);
          } catch {
            this.stopped = true;
            break;
          }
        }
        item.status = 'running';
        item.startedAt = Date.now();
        item.chunkMs = chunkMs;
        item.tailMs = lastChunk ? this.tailFor(item) : 0;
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
