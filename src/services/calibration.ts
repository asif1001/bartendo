/**
 * Calibration belongs to the machine, not to an account: every phone reads the
 * same flow rate and dispensing direction from the ESP32.
 *
 * The firmware keeps a label, a rate and a direction per pump in flash. STATUS
 * rounds the rate to 0.1 ml/s, and the direction is flipped while Clean Up runs,
 * so the label carries the exact saved values: F1537 = Forward, 1.537 ml/s.
 * Older app versions wrote PUMP1…PUMP8, so any other label means that nobody has
 * saved a shared calibration for that pump yet.
 */
import { configurePump, setPumpDirection } from './bluetooth/BLECommands';
import type { PumpConfig } from '../types/pumps';

export interface Calibration {
  mlPerSec: number;
  dispenseForward: boolean;
}

/** The part of a pump record that belongs to the machine. */
export type CalibrationPatch = Partial<
  Pick<PumpConfig, 'mlPerSec' | 'dispenseForward' | 'isPrimed' | 'calibratedAt' | 'calibrationUnsent'>
>;

export interface MachinePump {
  /** null = no calibration saved on the machine by this app version or later. */
  calibration: Calibration | null;
  /** Direction POUR uses right now; null when the machine did not report it. */
  forward: boolean | null;
}

/** The parts of BluetoothManager used here. */
export interface Machine {
  sendCommand(command: string): Promise<void>;
  readStatus(): Promise<string | null>;
}

export function calibrationLabel({ mlPerSec, dispenseForward }: Calibration): string {
  return `${dispenseForward ? 'F' : 'B'}${Math.round(mlPerSec * 1000)}`;
}

export function parseCalibrationLabel(label: string): Calibration | null {
  const match = /^([FB])(\d{3,6})$/.exec(label);
  if (!match) return null;
  const mlPerSec = Number(match[2]) / 1000;
  if (mlPerSec < 0.1 || mlPerSec > 100) return null;
  return { mlPerSec, dispenseForward: match[1] === 'F' };
}

/** Pumps listed in a STATUS text, or null when the text is not a full pump status. */
export function parseMachinePumps(status: string): Map<number, MachinePump> | null {
  const sections = status.split('|');
  const section = (name: string) => sections.find((s) => s.startsWith(`${name}:`))?.slice(name.length + 1);
  const directions = section('DIR');
  if (!directions) return null;

  const pumps = new Map<number, MachinePump>();
  for (const entry of directions.split(',')) {
    const [n, direction] = entry.split(':');
    if (direction !== 'F' && direction !== 'B') return null;
    pumps.set(Number(n), { calibration: null, forward: direction === 'F' });
  }
  for (const entry of section('PUMPS')?.split(',') ?? []) {
    const [n, config = ''] = entry.split(':');
    const pump = pumps.get(Number(n));
    if (pump) pump.calibration = parseCalibrationLabel(config.split('@')[0]);
  }
  return pumps;
}

const calibrationOf = (pump: PumpConfig): Calibration | null =>
  pump.mlPerSec === null ? null : { mlPerSec: pump.mlPerSec, dispenseForward: pump.dispenseForward };

const same = (a: Calibration, b: Calibration) => calibrationLabel(a) === calibrationLabel(b);

export interface CalibrationChange {
  pumpNo: number;
  patch: CalibrationPatch;
}

export interface SyncPlan {
  /** Values this phone takes over from the machine. */
  adopt: CalibrationChange[];
  /** Calibrations the machine does not have yet. */
  upload: Array<{ pumpNo: number; calibration: Calibration }>;
  /** Directions to put right, e.g. after a Clean Up that was cut off. */
  directions: Array<{ pumpNo: number; forward: boolean }>;
}

/**
 * The machine wins. A phone only uploads a calibration it could not send when it
 * was saved, or one from before calibration was kept on the machine.
 */
export function planCalibrationSync(pumps: PumpConfig[], machine: Map<number, MachinePump>): SyncPlan {
  const plan: SyncPlan = { adopt: [], upload: [], directions: [] };
  for (const pump of pumps) {
    const onMachine = machine.get(pump.pumpNo);
    if (!onMachine) continue;
    const { pumpNo } = pump;
    const local = calibrationOf(pump);
    const saved = onMachine.calibration;

    if (local && (!saved || (pump.calibrationUnsent && !same(local, saved)))) {
      plan.upload.push({ pumpNo, calibration: local });
      continue;
    }
    if (saved && !(local && same(local, saved))) {
      plan.adopt.push({
        pumpNo,
        patch: {
          ...saved,
          calibratedAt: null,
          calibrationUnsent: false,
          // Liquid primed one way is not primed the other way.
          ...(saved.dispenseForward === pump.dispenseForward ? {} : { isPrimed: false }),
        },
      });
    } else if (pump.calibrationUnsent) {
      plan.adopt.push({ pumpNo, patch: { calibrationUnsent: false } });
    }
    const forward = saved?.dispenseForward ?? pump.dispenseForward;
    if (onMachine.forward !== forward) plan.directions.push({ pumpNo, forward });
  }
  return plan;
}

/** Writes calibrations and reads them back; returns the pumps the machine confirmed. */
export async function saveToMachine(
  machine: Machine,
  entries: SyncPlan['upload'],
): Promise<Set<number>> {
  for (const { pumpNo, calibration } of entries) {
    await machine.sendCommand(configurePump(pumpNo, calibrationLabel(calibration), calibration.mlPerSec));
    await machine.sendCommand(setPumpDirection(pumpNo, calibration.dispenseForward ? 'F' : 'B'));
  }
  const status = await machine.readStatus();
  const stored = status === null ? null : parseMachinePumps(status);
  return new Set(
    entries
      .filter(({ pumpNo, calibration }) => {
        const pump = stored?.get(pumpNo);
        return (
          pump?.calibration && same(pump.calibration, calibration) && pump.forward === calibration.dispenseForward
        );
      })
      .map((e) => e.pumpNo),
  );
}

export type SyncResult = 'unreadable' | 'cancelled' | { loaded: number; uploaded: number; failed: number };

/** Runs on every connect. `apply` changes this phone's copy; it is also called when nothing differs. */
export async function syncCalibration(
  machine: Machine,
  getPumps: () => PumpConfig[],
  apply: (changes: CalibrationChange[]) => void,
  isCancelled: () => boolean = () => false,
): Promise<SyncResult> {
  let onMachine: Map<number, MachinePump> | null = null;
  for (let attempt = 0; attempt < 3 && !onMachine; attempt++) {
    const status = await machine.readStatus();
    if (isCancelled()) return 'cancelled';
    onMachine = status === null ? null : parseMachinePumps(status);
  }
  if (!onMachine) return 'unreadable';

  const plan = planCalibrationSync(getPumps(), onMachine);
  apply(plan.adopt);
  for (const { pumpNo, forward } of plan.directions) {
    if (isCancelled()) return 'cancelled';
    await machine.sendCommand(setPumpDirection(pumpNo, forward ? 'F' : 'B'));
  }

  const loaded = plan.adopt.filter((a) => a.patch.mlPerSec !== undefined).length;
  if (plan.upload.length === 0) return { loaded, uploaded: 0, failed: 0 };
  if (isCancelled()) return 'cancelled';
  const confirmed = await saveToMachine(machine, plan.upload);
  if (isCancelled()) return 'cancelled';
  apply([...confirmed].map((pumpNo) => ({ pumpNo, patch: { calibrationUnsent: false } })));
  return { loaded, uploaded: confirmed.size, failed: plan.upload.length - confirmed.size };
}

/**
 * Account data arrives after the phone's own copy. It must not replace a
 * calibration read from the machine, or one still waiting to be sent to it.
 */
export function mergeAccountPump(account: PumpConfig, local: PumpConfig | undefined, machineRead: boolean): PumpConfig {
  if (!local || local.mlPerSec === null) return account;
  if (account.mlPerSec === null) return local;
  if (!machineRead && !local.calibrationUnsent) return account;
  const { mlPerSec, dispenseForward, calibratedAt, calibrationUnsent } = local;
  return { ...account, mlPerSec, dispenseForward, calibratedAt, calibrationUnsent };
}
