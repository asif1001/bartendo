import { describe, expect, it } from 'vitest';
import { defaultPumpConfigs, type PumpConfig } from '../types/pumps';
import {
  calibrationLabel,
  mergeAccountPump,
  parseCalibrationLabel,
  parseMachinePumps,
  saveToMachine,
  syncCalibration,
  type CalibrationChange,
  type Machine,
} from './calibration';

/** Follows PUMP:CFG, PUMP:DIR and currentStateText() in the firmware. */
class FakeMachine implements Machine {
  sent: string[] = [];
  readable = true;
  ignoreWrites = false;
  pumps = Array.from({ length: 8 }, () => ({ name: '', rate: 1, dir: 'F' }));

  async sendCommand(command: string) {
    this.sent.push(command);
    if (this.ignoreWrites) return;
    const [, kind, n, a, b] = command.toUpperCase().split(':');
    const pump = this.pumps[Number(n) - 1];
    if (kind === 'CFG') Object.assign(pump, { name: a.slice(0, 8), rate: Number(b) });
    if (kind === 'DIR') pump.dir = a;
  }

  async readStatus() {
    if (!this.readable) return null;
    const named = this.pumps.flatMap((p, i) => (p.name ? [`${i + 1}:${p.name}@${p.rate.toFixed(1)}`] : []));
    const dirs = this.pumps.map((p, i) => `${i + 1}:${p.dir}`);
    return `ON|RGB:255,0,0|BRIGHTNESS:50${named.length ? `|PUMPS:${named}` : ''}|DIR:${dirs}`;
  }
}

class Phone {
  pumps: PumpConfig[] = defaultPumpConfigs();
  set(pumpNo: number, patch: Partial<PumpConfig>) {
    this.pumps = this.pumps.map((p) => (p.pumpNo === pumpNo ? { ...p, ...patch } : p));
    return this;
  }
  connect(machine: Machine) {
    return syncCalibration(
      machine,
      () => this.pumps,
      (changes: CalibrationChange[]) => changes.forEach((c) => this.set(c.pumpNo, c.patch)),
    );
  }
}

describe('calibration label', () => {
  it('keeps the exact rate and direction within 8 characters', () => {
    for (const mlPerSec of [0.1, 1, 1.537, 12.345, 100]) {
      for (const dispenseForward of [true, false]) {
        const label = calibrationLabel({ mlPerSec, dispenseForward });
        expect(label.length).toBeLessThanOrEqual(8);
        expect(parseCalibrationLabel(label)).toEqual({ mlPerSec, dispenseForward });
      }
    }
  });

  it('ignores labels from older app versions and values out of range', () => {
    for (const label of ['PUMP1', 'RUM', '', 'F', 'F99', 'F100001']) expect(parseCalibrationLabel(label)).toBeNull();
  });
});

describe('machine status', () => {
  it('reads running pumps and later sections', () => {
    const pumps = parseMachinePumps(
      'ON|RGB:1,2,3|BRIGHTNESS:50|PUMPS:1:F1537@1.5:POUR,2:B,4:PUMP4@1.0|DIR:1:F,2:B,3:F,4:F|PULL:1:900|POUR:RUNNING',
    )!;
    expect(pumps.get(1)).toEqual({ calibration: { mlPerSec: 1.537, dispenseForward: true }, forward: true });
    expect(pumps.get(2)).toEqual({ calibration: null, forward: false });
    expect(pumps.get(4)!.calibration).toBeNull();
  });

  it('rejects a text without pump directions', () => {
    expect(parseMachinePumps('ON|RGB:1,2,3|BRIGHTNESS:50')).toBeNull();
  });
});

describe('connecting to the machine', () => {
  it('uploads an existing calibration once, then shares it with a new phone', async () => {
    const machine = new FakeMachine();
    Object.assign(machine.pumps[0], { name: 'PUMP1', rate: 1.54 });
    const owner = new Phone().set(1, { mlPerSec: 1.537 }).set(2, { mlPerSec: 2.25, dispenseForward: false });
    expect(await owner.connect(machine)).toEqual({ loaded: 0, uploaded: 2, failed: 0 });

    machine.sent = [];
    expect(await owner.connect(machine)).toEqual({ loaded: 0, uploaded: 0, failed: 0 });
    expect(machine.sent).toEqual([]);

    const guest = new Phone();
    expect(await guest.connect(machine)).toEqual({ loaded: 2, uploaded: 0, failed: 0 });
    expect(guest.pumps[0]).toMatchObject({ mlPerSec: 1.537, dispenseForward: true });
    expect(guest.pumps[1]).toMatchObject({ mlPerSec: 2.25, dispenseForward: false });
    expect(machine.sent).toEqual([]);
  });

  it('replaces a different calibration on the phone and keeps its other settings', async () => {
    const machine = new FakeMachine();
    await saveToMachine(machine, [{ pumpNo: 1, calibration: { mlPerSec: 3, dispenseForward: false } }]);
    const phone = new Phone().set(1, { mlPerSec: 1, ingredientId: 'vodka', remainingMl: 400, isPrimed: true });
    await phone.connect(machine);
    expect(phone.pumps[0]).toMatchObject({
      mlPerSec: 3, dispenseForward: false, ingredientId: 'vodka', remainingMl: 400, isPrimed: false,
    });
  });

  it('sends a calibration that was saved while the machine was unreachable', async () => {
    const machine = new FakeMachine();
    await saveToMachine(machine, [{ pumpNo: 1, calibration: { mlPerSec: 3, dispenseForward: true } }]);
    const phone = new Phone().set(1, { mlPerSec: 2, calibrationUnsent: true });
    expect(await phone.connect(machine)).toMatchObject({ uploaded: 1 });
    expect(machine.pumps[0].name).toBe('F2000');
    expect(phone.pumps[0].calibrationUnsent).toBe(false);
  });

  it('restores directions after an interrupted Clean Up, from any phone', async () => {
    const machine = new FakeMachine();
    await saveToMachine(machine, [{ pumpNo: 1, calibration: { mlPerSec: 3, dispenseForward: true } }]);
    machine.pumps[0].dir = 'B';
    machine.pumps[4].dir = 'B'; // never calibrated
    const phone = new Phone();
    await phone.connect(machine);
    expect(machine.pumps[0].dir).toBe('F');
    expect(machine.pumps[4].dir).toBe('F');
    expect(phone.pumps[0].dispenseForward).toBe(true);
  });

  it('changes nothing when the machine cannot be read', async () => {
    const machine = new FakeMachine();
    machine.readable = false;
    const phone = new Phone().set(1, { mlPerSec: 2 });
    expect(await phone.connect(machine)).toBe('unreadable');
    expect(machine.sent).toEqual([]);
    expect(phone.pumps[0].mlPerSec).toBe(2);
  });

  it('keeps a calibration waiting when the machine does not confirm it', async () => {
    const machine = new FakeMachine();
    machine.ignoreWrites = true;
    const phone = new Phone().set(1, { mlPerSec: 2, calibrationUnsent: true });
    expect(await phone.connect(machine)).toMatchObject({ uploaded: 0, failed: 1 });
    expect(phone.pumps[0].calibrationUnsent).toBe(true);
  });
});

describe('account copy', () => {
  const [base] = defaultPumpConfigs();
  const account = { ...base, mlPerSec: 1, ingredientId: 'gin' };

  it('does not replace what was read from the machine or is waiting to be sent', () => {
    const local = { ...base, mlPerSec: 2, dispenseForward: false };
    expect(mergeAccountPump(account, local, true)).toMatchObject({ mlPerSec: 2, dispenseForward: false, ingredientId: 'gin' });
    expect(mergeAccountPump(account, { ...local, calibrationUnsent: true }, false)).toMatchObject({ mlPerSec: 2, calibrationUnsent: true });
  });

  it('is used until the machine has been read, or when the phone has nothing', () => {
    expect(mergeAccountPump(account, { ...base, mlPerSec: 2 }, false).mlPerSec).toBe(1);
    expect(mergeAccountPump(account, base, true).mlPerSec).toBe(1);
  });
});
