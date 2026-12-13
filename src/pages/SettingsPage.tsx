import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeftRight,
  Check,
  FlaskConical,
  Gauge,
  Play,
  RotateCw,
  Save,
  Square,
  TimerReset,
  Wifi,
} from 'lucide-react';
import type { BluetoothManager, BluetoothState } from '../services/bluetooth/BluetoothManager';
import {
  abortPour,
  configurePump,
  pour,
  pumpOff,
  pumpOn,
  setPumpDirection,
} from '../services/bluetooth/BLECommands';
import type { PumpConfig, PumpDirection } from '../types/pumps';
import { PUMP_COUNT, perMinute } from '../types/pumps';
import { Card, CardTitle } from '../components/Card';
import { BluetoothCard } from '../components/BluetoothCard';
import { cn } from '../utils/format';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;

interface SettingsPageProps {
  manager: BluetoothManager;
  state: BluetoothState;
  lastDevice: { id: string; name: string } | null;
  notify: Notify;
  pumps: PumpConfig[];
  getPump: (pumpNo: number) => PumpConfig;
  updatePump: (pumpNo: number, patch: Partial<Omit<PumpConfig, 'pumpNo'>>) => void;
}

type ActiveRun =
  | { kind: 'calibration'; pumpNo: number; totalMs: number; endAt: number }
  | { kind: 'direction'; pumpNo: number; totalMs: number; endAt: number; direction: PumpDirection }
  | { kind: 'test'; pumpNo: number; totalMs: number; endAt: number };

const CALIBRATION_MS = 60_000;
const TEST_MS = 5_000;
const TEST_GAP_MS = 2_000;
const DIRECTION_TEST_MS = 3_000;

const PUMP_NUMBERS = Array.from({ length: PUMP_COUNT }, (_, i) => i + 1);

function fmtSeconds(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

/** Stage 1 — pump calibration, direction configuration and individual testing. */
export function SettingsPage({
  manager,
  state,
  lastDevice,
  notify,
  pumps,
  getPump,
  updatePump,
}: SettingsPageProps) {
  const connected = state.connectionState === 'connected';

  const [calPump, setCalPump] = useState(1);
  const [dirPump, setDirPump] = useState(1);
  const [measuredMl, setMeasuredMl] = useState('');
  const [pendingCalibration, setPendingCalibration] = useState<{ pumpNo: number; seconds: number } | null>(null);
  const [active, setActive] = useState<ActiveRun | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [testingAll, setTestingAll] = useState(false);

  const cancelRef = useRef(false);
  const sleeperRef = useRef<{ wake: () => void } | null>(null);
  const connectedRef = useRef(false);

  /* ------------------------------ clock ------------------------------ */
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);

  const remainingMs = active ? Math.max(0, active.endAt - now) : 0;

  /* ---------------------- auto-finish timed runs --------------------- */
  const finishActive = () => {
    const run = active;
    setActive(null);
    if (!run) return;
    if (run.kind === 'calibration') {
      setPendingCalibration({ pumpNo: run.pumpNo, seconds: Math.round(run.totalMs / 1000) });
      notify('info', `Pump ${run.pumpNo} finished — enter the ml you collected.`);
    } else if (run.kind === 'direction') {
      void manager.sendCommand(pumpOff(run.pumpNo)).catch(() => undefined);
      notify('info', `Direction test finished on pump ${run.pumpNo}.`);
    }
  };

  useEffect(() => {
    if (!active || now < active.endAt) return;
    finishActive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, active]);

  /* ------------------- connection loss = all stopped ----------------- */
  useEffect(() => {
    const wasConnected = connectedRef.current;
    connectedRef.current = connected;
    if (wasConnected && !connected) {
      cancelRef.current = true;
      sleeperRef.current?.wake();
      sleeperRef.current = null;
      setActive(null);
      setTestingAll(false);
      notify('error', 'Connection lost — the ESP32 stopped all pumps.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* --------- push saved config to the board on every connect -------- */
  useEffect(() => {
    if (!connected) return;
    const sync = async () => {
      try {
        for (const pump of pumps) {
          // Only push a rate for pumps that actually have one — sending a
          // fallback would silently mark an uncalibrated pump as calibrated.
          if (pump.mlPerSec !== null) {
            await manager.sendCommand(
              configurePump(pump.pumpNo, `PUMP${pump.pumpNo}`, pump.mlPerSec),
            );
          }
          await manager.sendCommand(
            setPumpDirection(pump.pumpNo, pump.dispenseForward ? 'F' : 'B'),
          );
        }
        notify('info', 'Saved pump configuration restored on the ESP32.');
      } catch {
        notify('error', 'Could not restore the pump configuration on the ESP32.');
      }
    };
    void sync();
    // Only run on a fresh connection, not on every pump edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* --------------------------- helpers ------------------------------ */
  const guard = (): boolean => {
    if (!connected) {
      notify('error', 'Connect to the ESP32 first.');
      return false;
    }
    if (active || testingAll) {
      notify('error', 'Another pump is already running — stop it first.');
      return false;
    }
    return true;
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, ms);
      sleeperRef.current = {
        wake: () => {
          window.clearTimeout(timer);
          resolve();
        },
      };
    });

  /* ------------------------- calibration ---------------------------- */
  const startCalibration = async (pumpNo = calPump) => {
    if (!guard()) return;
    try {
      await manager.sendCommand(pour([{ pumpNo, ms: CALIBRATION_MS }]));
      setPendingCalibration(null);
      setMeasuredMl('');
      setActive({
        kind: 'calibration',
        pumpNo,
        totalMs: CALIBRATION_MS,
        endAt: Date.now() + CALIBRATION_MS,
      });
      notify('info', `Pump ${pumpNo} running for 60 s — collect the liquid in a measuring cup.`);
    } catch {
      notify('error', 'Could not start the calibration run.');
    }
  };

  const saveCalibration = async () => {
    if (!pendingCalibration) return;
    const ml = Number.parseFloat(measuredMl.replace(',', '.'));
    if (!Number.isFinite(ml) || ml <= 0) {
      notify('error', 'Enter the measured volume in ml (e.g. 120).');
      return;
    }
    if (ml > 6000) {
      notify('error', 'That volume looks wrong — 60 s cannot exceed 6000 ml.');
      return;
    }
    const mlPerSec = Math.min(100, Math.max(0.1, Math.round((ml / pendingCalibration.seconds) * 1000) / 1000));
    updatePump(pendingCalibration.pumpNo, {
      mlPerSec,
      calibratedAt: new Date().toISOString(),
    });
    setPendingCalibration(null);
    setMeasuredMl('');
    try {
      if (connected) {
        await manager.sendCommand(configurePump(pendingCalibration.pumpNo, `PUMP${pendingCalibration.pumpNo}`, mlPerSec));
      }
      notify(
        'success',
        `Pump ${pendingCalibration.pumpNo}: ${mlPerSec.toFixed(2)} ml/s · ${(mlPerSec * 60).toFixed(1)} ml/min saved.`,
      );
    } catch {
      notify('error', 'Saved locally, but the ESP32 rejected the flow rate.');
    }
  };

  /* --------------------------- direction ---------------------------- */
  const startDirectionTest = async (direction: PumpDirection) => {
    if (!guard()) return;
    try {
      await manager.sendCommand(pumpOn(dirPump, direction, DIRECTION_TEST_MS));
      setActive({
        kind: 'direction',
        pumpNo: dirPump,
        totalMs: DIRECTION_TEST_MS,
        endAt: Date.now() + DIRECTION_TEST_MS,
        direction,
      });
      notify('info', `Pump ${dirPump} running ${direction === 'F' ? 'forward' : 'reverse'} for 3 s.`);
    } catch {
      notify('error', 'Could not start the direction test.');
    }
  };

  const configureDirection = async (direction: PumpDirection) => {
    const forward = direction === 'F';
    updatePump(dirPump, { dispenseForward: forward });
    try {
      if (connected) {
        await manager.sendCommand(setPumpDirection(dirPump, direction));
        notify('success', `Pump ${dirPump} will dispense ${forward ? 'forward' : 'reverse'}.`);
      } else {
        notify('info', `Pump ${dirPump} direction saved locally — it will sync on connect.`);
      }
    } catch {
      notify('error', 'The ESP32 rejected the direction change.');
    }
  };

  /* ----------------------------- testing ---------------------------- */
  const startSingleTest = async (pumpNo: number) => {
    if (!guard()) return;
    try {
      await manager.sendCommand(pour([{ pumpNo, ms: TEST_MS }]));
      setActive({ kind: 'test', pumpNo, totalMs: TEST_MS, endAt: Date.now() + TEST_MS });
    } catch {
      notify('error', 'Could not start the pump test.');
    }
  };

  const testAll = async () => {
    if (!guard()) return;
    setTestingAll(true);
    cancelRef.current = false;
    try {
      for (const pumpNo of PUMP_NUMBERS) {
        if (cancelRef.current) break;
        await manager.sendCommand(pour([{ pumpNo, ms: TEST_MS }]));
        setActive({ kind: 'test', pumpNo, totalMs: TEST_MS, endAt: Date.now() + TEST_MS });
        await sleep(TEST_MS + 200);
        setActive(null);
        if (cancelRef.current) break;
        await sleep(TEST_GAP_MS);
      }
      if (!cancelRef.current) notify('success', 'Sequential test complete — all 8 pumps checked.');
    } catch {
      notify('error', 'Test All stopped: a command failed.');
    } finally {
      setTestingAll(false);
      setActive(null);
    }
  };

  const stopEverything = async (message = 'Emergency stop — all pumps halted.') => {
    cancelRef.current = true;
    sleeperRef.current?.wake();
    sleeperRef.current = null;
    setActive(null);
    setTestingAll(false);
    if (!connected) {
      notify('error', 'Not connected — switch off the 12 V supply if a pump is running.');
      return;
    }
    try {
      await manager.sendCommand(abortPour());
      notify('info', message);
    } catch {
      notify('error', 'Emergency stop could not be sent — switch off the 12 V supply.');
    }
  };

  const stopButtonLabel = active ? 'Stop pump' : 'Start 5 s test';

  const calibratedCount = useMemo(
    () => pumps.filter((p) => p.mlPerSec !== null).length,
    [pumps],
  );

  const calPumpConfig = getPump(calPump);
  const dirPumpConfig = getPump(dirPump);

  return (
    <div className="space-y-4">
      {/* ------------------------- connection ------------------------- */}
      <section id="connection" className="scroll-mt-24">
        <BluetoothCard manager={manager} state={state} lastDevice={lastDevice} notify={notify} />
      </section>

      {/* --------------------- safety / live status ------------------- */}
      <Card className="!p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[11px] font-bold tracking-widest text-text-muted uppercase">
              <Wifi className="h-3.5 w-3.5 text-sky-400" />
              Machine status
            </p>
            <p className="mt-1 truncate text-[15px] font-semibold">
              {active
                ? `Pump ${active.pumpNo} running · ${fmtSeconds(remainingMs)} left`
                : testingAll
                  ? 'Sequential test in progress…'
                  : 'All pumps idle'}
            </p>
            <p className="text-[11px] text-text-muted">
              {connected ? 'ESP32 connected · one pump runs at a time' : 'ESP32 disconnected'} ·{' '}
              {calibratedCount}/8 calibrated
            </p>
          </div>
          <span
            className={cn(
              'h-3 w-3 shrink-0 rounded-full',
              !connected ? 'bg-text-muted' : active ? 'animate-pulse bg-sky-400' : 'bg-emerald-400',
            )}
          />
        </div>

        <button
          type="button"
          onClick={() => void stopEverything()}
          className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-rose-500 to-rose-700 text-[15px] font-black text-white shadow-lg shadow-rose-900/30 transition active:scale-[0.98]"
        >
          <AlertOctagon className="h-5 w-5" />
          EMERGENCY STOP
        </button>
      </Card>

      {/* ------------------------ 1. calibration ---------------------- */}
      <Card>
        <CardTitle icon={<Gauge className="h-4 w-4 text-sky-400" />}>1 · Pump calibration</CardTitle>
        <p className="text-[13px] text-text-muted">
          Run a pump for exactly 60 seconds, weigh/measure the liquid, and the flow rate is
          calculated and saved for that pump.
        </p>

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-bold tracking-widest text-text-muted uppercase">
            Select pump
          </p>
          <div className="grid grid-cols-4 gap-2">
            {PUMP_NUMBERS.map((n) => {
              const cfg = getPump(n);
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCalPump(n)}
                  className={cn(
                    'flex h-12 flex-col items-center justify-center rounded-xl border text-[13px] font-bold transition active:scale-95',
                    calPump === n
                      ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                      : 'border-outline bg-surface-2 text-text-muted',
                  )}
                  aria-pressed={calPump === n}
                >
                  <span>Pump {n}</span>
                  <span className="text-[9px] font-semibold tracking-wide uppercase opacity-80">
                    {cfg.mlPerSec === null ? 'no data' : `${(cfg.mlPerSec * 60).toFixed(0)} ml/min`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-outline-soft bg-surface-2/60 p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[13px] font-semibold">Pump {calPump}</p>
              <p className="text-[11px] text-text-muted">
                {calPumpConfig.mlPerSec === null
                  ? 'Not calibrated yet'
                  : `Current: ${calPumpConfig.mlPerSec.toFixed(2)} ml/s · ${(calPumpConfig.mlPerSec * 60).toFixed(1)} ml/min`}
              </p>
            </div>
            <span className="rounded-full bg-surface px-2.5 py-1 font-mono text-[12px] text-text-muted">
              {active?.kind === 'calibration' && active.pumpNo === calPump
                ? fmtSeconds(remainingMs)
                : '60 s'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void startCalibration(calPump)}
            disabled={!connected || !!active || testingAll}
            className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-sky-400 to-sky-600 text-[14px] font-black text-slate-950 transition active:scale-[0.98] disabled:opacity-40"
          >
            <Play className="h-4 w-4" />
            Start calibration (60 s)
          </button>

          {active?.kind === 'calibration' && (
            <div className="mt-3 flex items-center justify-between rounded-xl bg-sky-500/10 px-3 py-2 text-[12px] text-sky-200">
              <span className="flex items-center gap-2">
                <RotateCw className="h-4 w-4 animate-spin" />
                Pump {active.pumpNo} running
              </span>
              <button
                type="button"
                onClick={() => void stopEverything('Calibration run stopped.')}
                className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1 font-bold text-rose-200"
              >
                <Square className="h-3 w-3" /> Stop
              </button>
            </div>
          )}
        </div>

        {pendingCalibration && (
          <div className="mt-4 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4">
            <p className="flex items-center gap-2 text-[13px] font-bold text-emerald-200">
              <TimerReset className="h-4 w-4" />
              Enter the measured volume for pump {pendingCalibration.pumpNo}
            </p>
            <div className="mt-3 flex gap-2">
              <input
                value={measuredMl}
                onChange={(e) => setMeasuredMl(e.target.value)}
                inputMode="decimal"
                placeholder="e.g. 120"
                aria-label="Measured millilitres"
                className="h-12 min-w-0 flex-1 rounded-xl border border-outline bg-surface px-3 text-[16px] font-semibold text-text outline-none focus:border-emerald-400/60"
              />
              <span className="flex h-12 items-center rounded-xl bg-surface px-3 text-[13px] font-bold text-text-muted">
                ml
              </span>
            </div>
            <p className="mt-2 text-[11px] text-text-muted">
              {(() => {
                const ml = Number.parseFloat(measuredMl.replace(',', '.'));
                if (!Number.isFinite(ml) || ml <= 0) return 'The flow rate is calculated automatically.';
                const perSec = ml / pendingCalibration.seconds;
                return `${perSec.toFixed(2)} ml/s · ${(perSec * 60).toFixed(1)} ml/min`;
              })()}
            </p>
            <button
              type="button"
              onClick={() => void saveCalibration()}
              className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-600 text-[14px] font-black text-slate-950 transition active:scale-[0.98]"
            >
              <Save className="h-4 w-4" />
              Save calibration
            </button>
          </div>
        )}
      </Card>

      {/* --------------------- 2. direction config -------------------- */}
      <Card>
        <CardTitle icon={<ArrowLeftRight className="h-4 w-4 text-sky-400" />}>
          2 · Pump direction
        </CardTitle>
        <p className="text-[13px] text-text-muted">
          Run the pump both ways, watch the liquid, then save the direction that dispenses
          out of the nozzle. Every future dispense uses it.
        </p>

        <div className="mt-4 grid grid-cols-4 gap-2">
          {PUMP_NUMBERS.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setDirPump(n)}
              className={cn(
                'h-11 rounded-xl border text-[12px] font-bold transition active:scale-95',
                dirPump === n
                  ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                  : 'border-outline bg-surface-2 text-text-muted',
              )}
            >
              {n}
            </button>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void startDirectionTest('F')}
            disabled={!connected || !!active || testingAll}
            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-outline bg-surface-2 text-[13px] font-bold text-text transition active:scale-[0.98] disabled:opacity-40"
          >
            <Play className="h-4 w-4 text-emerald-300" /> Forward test
          </button>
          <button
            type="button"
            onClick={() => void startDirectionTest('B')}
            disabled={!connected || !!active || testingAll}
            className="flex h-12 items-center justify-center gap-2 rounded-xl border border-outline bg-surface-2 text-[13px] font-bold text-text transition active:scale-[0.98] disabled:opacity-40"
          >
            <Play className="h-4 w-4 text-amber-300" /> Reverse test
          </button>
        </div>

        {active?.kind === 'direction' && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-sky-500/10 px-3 py-2 text-[12px] text-sky-200">
            <span>
              Pump {active.pumpNo} · {active.direction === 'F' ? 'Forward' : 'Reverse'} ·{' '}
              {fmtSeconds(remainingMs)} left
            </span>
            <button
              type="button"
              onClick={() => void stopEverything('Direction test stopped.')}
              className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1 font-bold text-rose-200"
            >
              <Square className="h-3 w-3" /> Stop
            </button>
          </div>
        )}

        <div className="mt-4">
          <p className="mb-2 text-[11px] font-bold tracking-widest text-text-muted uppercase">
            Dispensing direction for pump {dirPump}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {(['F', 'B'] as const).map((dir) => {
              const selected = (dir === 'F') === dirPumpConfig.dispenseForward;
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() => void configureDirection(dir)}
                  className={cn(
                    'flex h-12 items-center justify-center gap-2 rounded-xl border text-[13px] font-bold transition active:scale-[0.98]',
                    selected
                      ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                      : 'border-outline bg-surface-2 text-text-muted',
                  )}
                >
                  {selected && <Check className="h-4 w-4" />}
                  {dir === 'F' ? 'Forward (saved)' : 'Reverse (saved)'}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* ------------------------ 3. pump testing -------------------- */}
      <Card>
        <CardTitle icon={<FlaskConical className="h-4 w-4 text-sky-400" />}>3 · Pump testing</CardTitle>
        <p className="text-[13px] text-text-muted">
          Every pump runs for 5 seconds using its saved dispensing direction.
        </p>

        <button
          type="button"
          onClick={() => void testAll()}
          disabled={!connected || !!active || testingAll}
          className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-sky-400 to-sky-600 text-[14px] font-black text-slate-950 transition active:scale-[0.98] disabled:opacity-40"
        >
          <Play className="h-4 w-4" />
          {testingAll ? 'Sequential test running…' : 'Test all pumps'}
        </button>

        <div className="mt-4 space-y-2">
          {pumps.map((pump) => {
            const isActive = active?.pumpNo === pump.pumpNo && active?.kind === 'test';
            const rate = perMinute(pump);
            return (
              <div
                key={pump.pumpNo}
                className={cn(
                  'flex items-center gap-3 rounded-xl border p-3 transition',
                  isActive ? 'border-sky-400/60 bg-sky-500/10' : 'border-outline-soft bg-surface-2/40',
                )}
              >
                <span
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[13px] font-black',
                    isActive ? 'bg-sky-500 text-slate-950' : 'bg-surface text-text-muted',
                  )}
                >
                  {pump.pumpNo}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold">
                    {rate === null ? 'Not calibrated' : `${rate.toFixed(1)} ml/min`}
                    <span className="ml-2 text-[11px] font-normal text-text-muted">
                      {pump.dispenseForward ? 'Forward' : 'Reverse'}
                    </span>
                  </p>
                  <p className="text-[11px] text-text-muted">
                    {rate === null
                      ? 'Calibrate this pump in section 1'
                      : `${pump.mlPerSec?.toFixed(2)} ml/s${pump.calibratedAt ? ` · saved ${new Date(pump.calibratedAt).toLocaleDateString()}` : ''}`}
                  </p>
                </div>
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    isActive ? 'animate-pulse bg-sky-400' : rate === null ? 'bg-amber-400' : 'bg-emerald-400',
                  )}
                  aria-label={isActive ? 'running' : rate === null ? 'not calibrated' : 'calibrated'}
                />
                <button
                  type="button"
                  onClick={() =>
                    isActive ? void stopEverything('Test stopped.') : void startSingleTest(pump.pumpNo)
                  }
                  disabled={!connected || (!!active && !isActive) || testingAll}
                  className={cn(
                    'h-9 shrink-0 rounded-lg px-3 text-[11px] font-bold transition active:scale-95 disabled:opacity-40',
                    isActive
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'bg-surface text-text-muted border border-outline',
                  )}
                >
                  {isActive ? 'Stop' : stopButtonLabel}
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      {/* ---------------------- saved configuration ------------------ */}
      <Card>
        <CardTitle icon={<Save className="h-4 w-4 text-sky-400" />}>Saved configuration</CardTitle>
        <div className="divide-y divide-outline-soft">
          {pumps.map((pump) => (
            <div key={pump.pumpNo} className="flex items-center justify-between py-2 text-[12px]">
              <span className="font-semibold">Pump {pump.pumpNo}</span>
              <span className="text-text-muted">
                {pump.mlPerSec === null
                  ? 'uncalibrated'
                  : `${(pump.mlPerSec * 60).toFixed(1)} ml/min`}{' '}
                · {pump.dispenseForward ? 'F' : 'R'}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-text-muted">
          Stored on this device and in the ESP32's flash (NVS), so the settings survive app
          restarts and power cycles. They are re-sent automatically on every connection.
        </p>
      </Card>
    </div>
  );
}
