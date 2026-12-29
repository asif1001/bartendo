/**
 * Anti-drip bookkeeping: how far the liquid in each hose is pulled back.
 *
 * After every drink the app runs the pump backwards, so the hose end is empty
 * and the next drink must refill it first. That amount belongs to the machine,
 * not to a phone or an account. The sketch has no field for it, but it stores
 * an 8-character name per pump across power cuts, and the app only ever uses
 * "PUMP1".."PUMP8" there. So the amount goes behind the name in tenths of a
 * second: "PUMP1~30" = pulled back 3.0 s, plain "PUMP1" = hose full.
 *
 * The tracker watches every command sent, so priming, tests and aborted runs
 * are counted too.
 */
import { PUMP_COUNT } from './BLECommands';

/** Pull-back after every drink. Built in on purpose: the same for everyone. */
export const PULL_BACK_MS = 3_000;
/** Rest between pouring and reversing, to spare the motor and its driver. */
export const REVERSE_GAP_MS = 300;

export interface PumpFacts {
  mlPerSec: number | null;
  dispenseForward: boolean;
}

interface Motion {
  kind: 'out' | 'back';
  startedAt: number;
  ms: number;
}

interface Hose {
  pulledMs: number;
  motion: Motion | null;
  /** Direction stored on the machine (true = forward). */
  deviceForward: boolean;
  /** Tenths of a second currently stored on the machine. */
  storedTenths: number;
  /** Rate reported by the machine, for phones without this pump's calibration. */
  deviceRate: number | null;
}

const MANUAL_CAP_MS = 120_000;
const tenths = (ms: number) => Math.min(99, Math.max(0, Math.round(ms / 100)));

const afterMotion = (hose: Hose, ranMs: number): number => {
  if (!hose.motion) return hose.pulledMs;
  const ms = Math.min(hose.motion.ms, Math.max(0, ranMs));
  return hose.motion.kind === 'back' ? hose.pulledMs + ms : Math.max(0, hose.pulledMs - ms);
};

export class HoseTracker {
  loaded = false;
  private hoses: Hose[] = [];

  constructor(private readonly facts: (pumpNo: number) => PumpFacts | undefined) {
    this.reset();
  }

  reset(): void {
    this.loaded = false;
    this.hoses = Array.from({ length: PUMP_COUNT }, () => ({
      pulledMs: 0,
      motion: null,
      deviceForward: true,
      storedTenths: 0,
      deviceRate: null,
    }));
  }

  /** Take over what the machine remembers. False when this is no STATUS text. */
  load(status: string): boolean {
    const dirs = status.match(/\|DIR:([^|]+)/);
    if (!dirs) return false;
    this.reset();
    for (const part of dirs[1].split(',')) {
      const [n, d] = part.split(':');
      const hose = this.hoses[Number(n) - 1];
      if (hose) hose.deviceForward = d === 'F';
    }
    for (const part of status.match(/\|PUMPS:([^|]+)/)?.[1].split(',') ?? []) {
      const m = part.match(/^(\d+):([^:@]*)@([\d.]+)/);
      const hose = m && this.hoses[Number(m[1]) - 1];
      if (!hose) continue;
      hose.storedTenths = Number(m[2].match(/~(\d\d)$/)?.[1] ?? 0);
      hose.pulledMs = hose.storedTenths * 100;
      hose.deviceRate = Number(m[3]) || null;
    }
    this.loaded = true;
    return true;
  }

  /** How far this hose is pulled back right now. */
  pulledMs(pumpNo: number, now: number): number {
    const hose = this.hoses[pumpNo - 1];
    return afterMotion(hose, hose.motion ? now - hose.motion.startedAt : 0);
  }

  private settle(pumpNo: number, now: number): void {
    const hose = this.hoses[pumpNo - 1];
    hose.pulledMs = this.pulledMs(pumpNo, now);
    hose.motion = null;
  }

  /** What to store: where the hose will be once the current run has ended. */
  private targetTenths(hose: Hose): number {
    return tenths(afterMotion(hose, Infinity));
  }

  /** Pump settings sent by any screen must not wipe the stored amount. */
  rewrite(command: string): string {
    const m = command.match(/^PUMP:CFG:(\d):([^:~]+):(.+)$/);
    const hose = m && this.hoses[Number(m[1]) - 1];
    if (!hose) return command;
    const t = this.targetTenths(hose);
    return t === 0 ? command : `PUMP:CFG:${m[1]}:${m[2].slice(0, 5)}~${String(t).padStart(2, '0')}:${m[3]}`;
  }

  /** Update the bookkeeping after the machine accepted a command. */
  observe(command: string, now: number, isPullBack = false): void {
    const all = () => this.hoses.forEach((_, i) => this.settle(i + 1, now));
    const run = (pumpNo: number, forward: boolean, ms: number) => {
      this.settle(pumpNo, now);
      const hose = this.hoses[pumpNo - 1];
      const out = forward === (this.facts(pumpNo)?.dispenseForward ?? true);
      if (out || isPullBack) hose.motion = { kind: out ? 'out' : 'back', startedAt: now, ms };
      else hose.pulledMs = 0; // Clean Up or a direction test: priming comes next
    };

    let m: RegExpMatchArray | null;
    if (command === 'POUR:ABORT') all();
    else if ((m = command.match(/^PUMP:CFG:(\d):[^:]*?(?:~(\d\d))?:/))) {
      const hose = this.hoses[Number(m[1]) - 1];
      if (hose) hose.storedTenths = Number(m[2] ?? 0);
    } else if ((m = command.match(/^PUMP:DIR:(\d):([FB])$/))) {
      this.hoses[Number(m[1]) - 1].deviceForward = m[2] === 'F';
    } else if ((m = command.match(/^PUMP:OFF:(\d)$/))) this.settle(Number(m[1]), now);
    else if ((m = command.match(/^PUMP:ON:(\d):([FB])(?::(\d+))?$/))) {
      all();
      run(Number(m[1]), m[2] === 'F', m[3] ? Number(m[3]) : MANUAL_CAP_MS);
    } else if (command.startsWith('POUR:')) {
      for (const token of command.slice(5).split(',')) {
        const [n, ms] = token.split(':').map(Number);
        run(n, this.hoses[n - 1].deviceForward, ms);
      }
    }
  }

  /** The next command that brings the machine's stored amount up to date. */
  nextWrite(): string | null {
    if (!this.loaded) return null;
    for (let n = 1; n <= PUMP_COUNT; n++) {
      const hose = this.hoses[n - 1];
      if (this.targetTenths(hose) === hose.storedTenths) continue;
      const rate = this.facts(n)?.mlPerSec ?? hose.deviceRate ?? 1;
      // Same rounding as configurePump(), so the calibration stays as it is.
      const safeRate = Math.round(Math.min(100, Math.max(0.1, rate)) * 100) / 100;
      return this.rewrite(`PUMP:CFG:${n}:PUMP${n}:${safeRate}`);
    }
    return null;
  }

  /** Undo a direction left flipped by a link that dropped mid pull-back. */
  directionFixes(): string[] {
    if (!this.loaded) return [];
    return this.hoses.flatMap((hose, i) => {
      const forward = this.facts(i + 1)?.dispenseForward ?? hose.deviceForward;
      return forward === hose.deviceForward ? [] : [`PUMP:DIR:${i + 1}:${forward ? 'F' : 'B'}`];
    });
  }

  /** Commands that pull one hose back using the sketch's existing grammar. */
  pullBackCommands(pumpNo: number, ms: number): { flip: string; run: string; restore: string } {
    const forward = this.facts(pumpNo)?.dispenseForward ?? true;
    return {
      flip: `PUMP:DIR:${pumpNo}:${forward ? 'B' : 'F'}`,
      run: `POUR:${pumpNo}:${Math.max(100, Math.round(ms))}`,
      restore: `PUMP:DIR:${pumpNo}:${forward ? 'F' : 'B'}`,
    };
  }
}
