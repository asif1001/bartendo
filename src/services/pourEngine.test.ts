import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BluetoothManager } from './bluetooth/BluetoothManager';
import { PourEngine, type PourItem, type PourSnapshot } from './pourEngine';
import type { AppSettings } from '../types/settings';

/** The sketch already on the machine, with a hose full of liquid per pump. */
class Machine {
  names = Array(8).fill('');
  rates = Array(8).fill(1);
  forward = Array(8).fill(true);
  /** ms of empty hose at the outlet, and ms of liquid that reached the glass. */
  empty = Array(8).fill(0);
  poured = Array(8).fill(0);
  runs: Array<{ dir: number; until: number } | null> = Array(8).fill(null);
  log: Array<[number, string]> = [];
  connected = true;
  private at = Date.now();

  catchUp() {
    for (; this.at < Date.now(); this.at++) {
      this.runs.forEach((r, i) => {
        if (!r) return;
        if (this.at >= r.until) this.runs[i] = null;
        else if (r.dir < 0) this.empty[i]++;
        else if (this.empty[i] > 0) this.empty[i]--;
        else this.poured[i]++;
      });
    }
  }
  get moving() {
    this.catchUp();
    return this.runs.some((r) => r && r.until > Date.now());
  }
  stop() {
    this.catchUp();
    this.runs.fill(null);
  }
  async write(cmd: string) {
    if (!this.connected) throw new Error('offline');
    this.catchUp();
    this.log.push([Date.now(), cmd]);
    const f = cmd.split(':');
    if (cmd === 'POUR:ABORT') this.stop();
    else if (f[1] === 'CFG') {
      if (f[3].length > 8) throw new Error('the sketch would cut this name');
      this.names[+f[2] - 1] = f[3];
      this.rates[+f[2] - 1] = +f[4];
    } else if (f[1] === 'DIR') this.forward[+f[2] - 1] = f[3] === 'F';
    else if (f[0] === 'POUR') {
      for (const t of cmd.slice(5).split(',')) {
        const [n, ms] = t.split(':').map(Number);
        this.runs[n - 1] = { dir: this.forward[n - 1] ? 1 : -1, until: Date.now() + ms };
      }
    }
  }
  async read() {
    const pumps = this.names.flatMap((n, i) => (n ? [`${i + 1}:${n}@${this.rates[i].toFixed(1)}`] : [])).join(',');
    const dirs = this.forward.map((f, i) => `${i + 1}:${f ? 'F' : 'B'}`).join(',');
    return `ON|RGB:255,0,0|BRIGHTNESS:50${pumps ? `|PUMPS:${pumps}` : ''}|DIR:${dirs}`;
  }
  async connect() {
    this.connected = true;
  }
  async disconnect() {
    this.stop();
    this.connected = false;
  }
  isConnected() {
    return this.connected;
  }
  getConnectedName() {
    return 'bar';
  }
}

const item = (pumpNo: number, durationMs: number): PourItem => ({
  pumpNo,
  ingredientId: `i${pumpNo}`,
  ml: durationMs / 100,
  durationMs,
});

/** A phone with its own memory; only the machine is shared between phones. */
async function phone(machine: Machine) {
  const manager = new BluetoothManager(
    {
      onRememberDevice: () => undefined,
      onGetRememberedDevice: () => null,
      onGetPump: () => ({ mlPerSec: 1.537, dispenseForward: true }),
    },
    { rememberDevice: false, autoReconnect: false } as AppSettings,
  );
  await vi.advanceTimersByTimeAsync(10);
  (manager as unknown as { transport: Machine }).transport = machine;
  const connecting = manager.connect('id');
  await vi.advanceTimersByTimeAsync(500);
  await connecting;
  return manager;
}

function startPour(manager: BluetoothManager, items: PourItem[]) {
  let last: PourSnapshot | null = null;
  const done = vi.fn();
  const engine = new PourEngine(items, (c) => manager.sendCommand(c), (s) => (last = s), done, manager);
  engine.start();
  return { engine, done, last: () => last! };
}

describe('anti-drip on the sketch already on the machine', () => {
  let machine: Machine;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    machine = new Machine();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const near = (value: number, want: number, by = 20) => expect(Math.abs(value - want)).toBeLessThanOrEqual(by);
  /** Wait, and let the machine catch up with the clock. */
  const tick = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    machine.catchUp();
  };

  it('pulls every hose back, and restores the direction', async () => {
    const p = startPour(await phone(machine), [1, 2, 3, 4, 5, 6].map((n) => item(n, n * 1000)));
    await tick(25_000);
    expect(p.done).toHaveBeenCalledWith('completed');
    for (let i = 0; i < 6; i++) {
      near(machine.poured[i], (i + 1) * 1000);
      near(machine.empty[i], 3000);
    }
    expect(machine.forward).toEqual(Array(8).fill(true));
    expect(machine.names.slice(0, 7)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `PUMP${n}~30`).concat(''));
  });

  it('gives a full drink on another phone that never saw the first one', async () => {
    const a = await phone(machine);
    startPour(a, [item(1, 5000), item(2, 2000)]);
    await tick(15_000);
    const leaving = a.disconnect();
    await tick(100);
    await leaving;
    machine.poured.fill(0);
    startPour(await phone(machine), [item(1, 5000), item(2, 2000)]);
    await tick(15_000);
    near(machine.poured[0], 5000);
    near(machine.poured[1], 2000);
    near(machine.empty[0], 3000);
  });

  it('counts only drink, not the refill or the pull-back', async () => {
    const m = await phone(machine);
    startPour(m, [item(1, 5000)]);
    await tick(12_000);
    const p = startPour(m, [item(1, 5000)]);
    await tick(2800);
    expect(p.last().dispensedMl).toBe(0);
    await tick(7000);
    expect(p.last().dispensedMl).toBe(50);
    expect(p.last().items[0].pullingBack).toBe(true);
    expect(p.done).not.toHaveBeenCalled();
  });

  it('keeps the drink size when paused in any phase', async () => {
    const m = await phone(machine);
    startPour(m, [item(1, 5000)]);
    await tick(12_000);
    for (const at of [1000, 4000, 8400, 10_000]) {
      machine.poured.fill(0);
      const p = startPour(m, [item(1, 5000)]);
      await tick(at);
      p.engine.pause();
      await tick(700);
      expect(machine.moving).toBe(false);
      await tick(2000);
      p.engine.resume();
      await tick(20_000);
      expect(p.done).toHaveBeenCalledWith('completed');
      near(machine.poured[0], 5000, 60);
      near(machine.empty[0], 3000, 120);
      expect(machine.forward[0]).toBe(true);
    }
  });

  it('a stop at any moment keeps every pump off and the direction right', async () => {
    const m = await phone(machine);
    for (let at = 100; at < 9000; at += 130) {
      const p = startPour(m, [item(1, 2000), item(2, 2100)]);
      await tick(at);
      p.engine.stop();
      await tick(700);
      expect(machine.moving).toBe(false);
      await tick(5000);
      expect(machine.moving).toBe(false);
      expect(machine.forward).toEqual(Array(8).fill(true));
      // What the machine remembers is what the hose really looks like.
      near(Number(machine.names[0].split('~')[1] ?? 0) * 100, machine.empty[0], 160);
    }
  }, 30_000);

  it('priming clears the note, and pump settings from any screen keep it and the rate', async () => {
    const m = await phone(machine);
    startPour(m, [item(1, 3000)]);
    await tick(10_000);
    void m.sendCommand('PUMP:CFG:1:PUMP1:1.54');
    await tick(1000);
    expect([machine.names[0], machine.rates[0]]).toEqual(['PUMP1~30', 1.54]);
    void m.sendCommand('POUR:1:5000');
    await tick(6000);
    expect([machine.names[0], machine.rates[0]]).toEqual(['PUMP1', 1.54]);
  });

  it('corrects a direction left flipped by a dropped link before anyone can pour', async () => {
    machine.forward[2] = false;
    await phone(machine);
    expect(machine.forward[2]).toBe(true);
  });

  it('refills after a disconnect in the middle of a pull-back', async () => {
    const m = await phone(machine);
    const p = startPour(m, [item(1, 3000)]);
    await tick(5500);
    const leaving = m.disconnect();
    p.engine.stop();
    await tick(1000);
    await leaving;
    expect(machine.moving).toBe(false);
    expect(machine.forward[0]).toBe(true);
    near(machine.empty[0], Number(machine.names[0].split('~')[1] ?? 0) * 100, 3000);
  });
});
