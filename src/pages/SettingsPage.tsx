import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowLeftRight,
  Bluetooth,
  Check,
  ChevronRight,
  Cpu,
  Gauge,
  ListChecks,
  Play,
  Save,
  Square,
  Timer,
  TriangleAlert,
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
import { Card } from '../components/Card';
import { BluetoothCard } from '../components/BluetoothCard';
import { cn } from '../utils/format';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;

export type SettingsView = 'home' | 'calibration' | 'direction' | 'sequence' | 'bluetooth';

interface SettingsPageProps {
  manager: BluetoothManager;
  state: BluetoothState;
  lastDevice: { id: string; name: string } | null;
  notify: Notify;
  pumps: PumpConfig[];
  getPump: (pumpNo: number) => PumpConfig;
  updatePump: (pumpNo: number, patch: Partial<Omit<PumpConfig, 'pumpNo'>>) => void;
  view: SettingsView;
  onViewChange: (view: SettingsView) => void;
}

type ActiveRun =
  | { kind: 'calibration'; pumpNo: number; totalMs: number; endAt: number }
  | { kind: 'direction'; pumpNo: number; totalMs: number; endAt: number; direction: PumpDirection }
  | { kind: 'test'; pumpNo: number; totalMs: number; endAt: number };

type TileStatus = 'idle' | 'waiting' | 'running' | 'done';

const CALIBRATION_MS = 60_000;
const TEST_MS = 5_000;
const TEST_GAP_MS = 2_000;
const DIRECTION_TEST_MS = 3_000;

const PUMP_NUMBERS = Array.from({ length: PUMP_COUNT }, (_, i) => i + 1);

function idleTiles(): TileStatus[] {
  return Array.from({ length: PUMP_COUNT }, () => 'idle');
}

/* ------------------------------ small parts ------------------------------ */

function ScreenHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-3 pb-1">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface text-text transition active:scale-95"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>
      <h1 className="truncate text-[26px] leading-tight font-extrabold tracking-tight">{title}</h1>
    </div>
  );
}

function CountdownRing({
  remainingMs,
  totalMs,
  caption,
}: {
  remainingMs: number;
  totalMs: number;
  caption?: string;
}) {
  const secs = Math.max(0, Math.ceil(remainingMs / 1000));
  const frac = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const R = 52;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center">
      <div className="relative h-44 w-44">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle cx="60" cy="60" r={R} className="fill-none stroke-[#1b2836]" strokeWidth="9" />
          <circle
            cx="60"
            cy="60"
            r={R}
            className="fill-none stroke-sky-400 transition-[stroke-dashoffset] duration-200 ease-linear"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - frac)}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-[46px] leading-none font-extrabold tracking-tight tabular-nums">
            {String(secs).padStart(2, '0')}
            <span className="ml-1 text-[20px] font-bold text-text-muted">s</span>
          </span>
        </div>
      </div>
      {caption && <p className="mt-2 text-[13px] text-text-muted">{caption}</p>}
    </div>
  );
}

function PumpChips({
  selected,
  onSelect,
  pumps,
}: {
  selected: number;
  onSelect: (n: number) => void;
  pumps: PumpConfig[];
}) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {PUMP_NUMBERS.map((n) => {
        const cfg = pumps.find((p) => p.pumpNo === n);
        const active = selected === n;
        return (
          <button
            key={n}
            type="button"
            onClick={() => onSelect(n)}
            aria-pressed={active}
            className={cn(
              'flex h-[54px] flex-col items-center justify-center rounded-xl border text-[13px] font-bold transition active:scale-95',
              active
                ? 'border-sky-400 bg-sky-400 text-[#04241a]'
                : 'border-outline bg-surface-2 text-text',
            )}
          >
            <span>Pump {n}</span>
            <span
              className={cn(
                'text-[10px] font-semibold',
                active ? 'text-[#04241a]/75' : 'text-text-muted',
              )}
            >
              {cfg?.mlPerSec == null ? 'no data' : `${(cfg.mlPerSec * 60).toFixed(0)} ml/m`}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------- screen -------------------------------- */

/** Stage 1 — Settings hub: calibration, direction, sequence testing, Bluetooth. */
export function SettingsPage({
  manager,
  state,
  lastDevice,
  notify,
  pumps,
  getPump,
  updatePump,
  view,
  onViewChange,
}: SettingsPageProps) {
  const connected = state.connectionState === 'connected';

  const [selectedPump, setSelectedPump] = useState(1);
  const [measuredMl, setMeasuredMl] = useState('');
  const [pendingCalibration, setPendingCalibration] = useState<{ pumpNo: number; seconds: number } | null>(null);
  const [active, setActive] = useState<ActiveRun | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [testingAll, setTestingAll] = useState(false);
  const [tiles, setTiles] = useState<TileStatus[]>(idleTiles);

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
    } else if (run.kind === 'test' && !testingAll) {
      setTiles((prev) => prev.map((s, i) => (i === run.pumpNo - 1 ? 'done' : s)));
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
      setTiles(idleTiles());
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* --------------------------- helpers ------------------------------ */
  const busy = !!active || testingAll;

  const guard = (): boolean => {
    if (!connected) {
      notify('error', 'Connect to the ESP32 first.');
      return false;
    }
    if (busy) {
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
  const startCalibration = async () => {
    if (!guard()) return;
    const pumpNo = selectedPump;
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
    if (!pendingCalibration) {
      notify('error', 'Run the 60-second test first, then enter the measured volume.');
      return;
    }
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
        await manager.sendCommand(
          configurePump(pendingCalibration.pumpNo, `PUMP${pendingCalibration.pumpNo}`, mlPerSec),
        );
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
    const pumpNo = selectedPump;
    try {
      await manager.sendCommand(pumpOn(pumpNo, direction, DIRECTION_TEST_MS));
      setActive({
        kind: 'direction',
        pumpNo,
        totalMs: DIRECTION_TEST_MS,
        endAt: Date.now() + DIRECTION_TEST_MS,
        direction,
      });
      notify('info', `Pump ${pumpNo} running ${direction === 'F' ? 'forward' : 'reverse'} for 3 s.`);
    } catch {
      notify('error', 'Could not start the direction test.');
    }
  };

  const configureDirection = async (direction: PumpDirection) => {
    const forward = direction === 'F';
    updatePump(selectedPump, { dispenseForward: forward });
    try {
      if (connected) {
        await manager.sendCommand(setPumpDirection(selectedPump, direction));
        notify('success', `Pump ${selectedPump} will dispense ${forward ? 'forward' : 'reverse'}.`);
      } else {
        notify('info', `Pump ${selectedPump} direction saved locally — it will sync on connect.`);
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
      setTiles(idleTiles().map((_, i) => (i === pumpNo - 1 ? 'running' : 'idle')));
      setActive({ kind: 'test', pumpNo, totalMs: TEST_MS, endAt: Date.now() + TEST_MS });
    } catch {
      notify('error', 'Could not start the pump test.');
    }
  };

  const testAll = async () => {
    if (!guard()) return;
    setTestingAll(true);
    setTiles(Array.from({ length: PUMP_COUNT }, () => 'waiting'));
    cancelRef.current = false;
    try {
      for (const pumpNo of PUMP_NUMBERS) {
        if (cancelRef.current) break;
        await manager.sendCommand(pour([{ pumpNo, ms: TEST_MS }]));
        setTiles((prev) => prev.map((s, i) => (i === pumpNo - 1 ? 'running' : s)));
        setActive({ kind: 'test', pumpNo, totalMs: TEST_MS, endAt: Date.now() + TEST_MS });
        await sleep(TEST_MS + 300);
        setTiles((prev) => prev.map((s, i) => (i === pumpNo - 1 ? 'done' : s)));
        setActive(null);
        if (cancelRef.current) break;
        await sleep(TEST_GAP_MS);
      }
      if (!cancelRef.current) notify('success', 'Sequence complete — all 8 pumps checked.');
    } catch {
      notify('error', 'Sequence stopped: a command failed.');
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
    setTiles(idleTiles());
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

  /* --------------------------- derived ------------------------------ */
  const calibratedCount = useMemo(
    () => pumps.filter((p) => p.mlPerSec !== null).length,
    [pumps],
  );
  const selectedConfig = getPump(selectedPump);
  const calPendingForSelected = pendingCalibration?.pumpNo === selectedPump;
  const liveRun = active;

  /* ================================ HOME ============================== */
  if (view === 'home') {
    return (
      <div className="animate-rise space-y-4">
        <h1 className="text-[32px] leading-tight font-extrabold tracking-tight">Settings</h1>

        {/* Connection status */}
        <button
          type="button"
          onClick={() => onViewChange('bluetooth')}
          className="flex w-full items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-4 text-left transition active:scale-[0.99]"
        >
          <span
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
              connected ? 'bg-sky-400/15 text-sky-400' : 'bg-surface-2 text-text-muted',
            )}
          >
            <Cpu className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold">
              {connected ? 'ESP32 Connected' : 'ESP32 Disconnected'}
            </span>
            <span className="block truncate text-[12px] text-text-muted">
              {connected
                ? `${state.connectedDevice?.name ?? 'Asif_ESP32_RGB'} · ${calibratedCount} of 8 pumps calibrated`
                : 'Tap to scan and connect to Asif_ESP32_RGB'}
            </span>
          </span>
          {connected ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-400 text-[#04241a]">
              <Check className="h-4 w-4" strokeWidth={3} />
            </span>
          ) : (
            <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" />
          )}
        </button>

        {/* Emergency stop — always available */}
        <button
          type="button"
          onClick={() => void stopEverything()}
          className="btn-danger h-12 w-full text-[14px]"
        >
          <AlertOctagon className="h-5 w-5" />
          EMERGENCY STOP
        </button>

        {/* Hub tiles */}
        <div className="grid grid-cols-2 gap-3">
          <HubTile
            icon={<Gauge className="h-7 w-7 text-sky-400" />}
            title="Calibration"
            subtitle={`${calibratedCount} of 8 saved`}
            onClick={() => onViewChange('calibration')}
          />
          <HubTile
            icon={<ArrowLeftRight className="h-7 w-7 text-sky-400" />}
            title="Pump Direction"
            subtitle="Set forward / reverse"
            onClick={() => onViewChange('direction')}
          />
          <HubTile
            icon={<ListChecks className="h-7 w-7 text-sky-400" />}
            title="Test Pumps"
            subtitle={busy && liveRun ? `Pump ${liveRun.pumpNo} running…` : '5 s each, in sequence'}
            onClick={() => onViewChange('sequence')}
            highlight={!!liveRun || testingAll}
          />
          <HubTile
            icon={<Bluetooth className="h-7 w-7 text-sky-400" />}
            title="Bluetooth Scan"
            subtitle={connected ? 'Connected' : 'Scan & connect'}
            onClick={() => onViewChange('bluetooth')}
          />
        </div>

        {/* Saved configuration */}
        <Card>
          <p className="mb-2 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
            <Save className="h-4 w-4 text-sky-400" />
            Saved configuration
          </p>
          <div className="divide-y divide-outline-soft">
            {pumps.map((pump) => (
              <div key={pump.pumpNo} className="flex items-center justify-between py-2 text-[13px]">
                <span className="flex items-center gap-2 font-semibold">
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      pump.mlPerSec === null ? 'bg-amber-400' : 'bg-sky-400',
                    )}
                  />
                  Pump {pump.pumpNo}
                </span>
                <span className="text-text-muted">
                  {pump.mlPerSec === null
                    ? 'not calibrated'
                    : `${(pump.mlPerSec * 60).toFixed(1)} ml/min`}{' '}
                  · {pump.dispenseForward ? 'Forward' : 'Reverse'}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-text-muted">
            Stored on this device and in the ESP32's flash (NVS). Settings survive app restarts and
            power cycles and re-sync automatically on every connection.
          </p>
        </Card>
      </div>
    );
  }

  /* ============================= BLUETOOTH ============================ */
  if (view === 'bluetooth') {
    return (
      <div className="animate-rise space-y-4">
        <ScreenHeader title="Bluetooth Scan" onBack={() => onViewChange('home')} />
        <p className="-mt-1 px-1 text-[13px] text-text-muted">
          Find and connect to your Bartendo device (ESP32).
        </p>
        <BluetoothCard manager={manager} state={state} lastDevice={lastDevice} notify={notify} />
      </div>
    );
  }

  /* ============================ CALIBRATION =========================== */
  if (view === 'calibration') {
    return (
      <div className="animate-rise space-y-4">
        <ScreenHeader title="Calibration" onBack={() => onViewChange('home')} />

        <Card>
          <p className="mb-3 text-[14px] font-bold">Select pump to calibrate</p>
          <PumpChips selected={selectedPump} onSelect={setSelectedPump} pumps={pumps} />
        </Card>

        <Card className="!p-5">
          {liveRun?.kind === 'calibration' ? (
            <div className="flex flex-col items-center">
              <p className="text-[12px] font-bold tracking-widest text-sky-400 uppercase">
                Active test
              </p>
              <p className="mt-1 mb-3 text-[22px] font-extrabold">Pump {liveRun.pumpNo} running</p>
              <CountdownRing
                remainingMs={remainingMs}
                totalMs={liveRun.totalMs}
                caption="60 seconds · do not remove the measuring cup"
              />
              <button
                type="button"
                onClick={() => void stopEverything('Calibration run stopped.')}
                className="btn-danger-solid mt-4 h-12 w-full text-[14px]"
              >
                <Square className="h-4 w-4" /> Stop test
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[15px] font-bold">Pump {selectedPump}</p>
                  <p className="text-[12px] text-text-muted">
                    {selectedConfig.mlPerSec === null
                      ? 'Not calibrated yet'
                      : `Saved: ${selectedConfig.mlPerSec.toFixed(2)} ml/s · ${(selectedConfig.mlPerSec * 60).toFixed(1)} ml/min`}
                  </p>
                </div>
                <span className="rounded-full border border-outline bg-surface-2 px-3 py-1 text-[11px] font-semibold text-text-muted">
                  {selectedConfig.dispenseForward ? 'Forward' : 'Reverse'}
                </span>
              </div>

              <div className="mt-4 flex items-center justify-between rounded-xl border border-outline bg-surface-2 px-4 py-3">
                <span className="flex items-center gap-2 text-[13px] font-semibold text-text-muted">
                  <Timer className="h-4 w-4 text-sky-400" /> 60-second test
                </span>
                <span className="font-mono text-[15px] font-bold text-text">01:00</span>
              </div>

              <button
                type="button"
                onClick={() => void startCalibration()}
                disabled={!connected || busy}
                className="btn-primary mt-3 h-12 w-full text-[14px]"
              >
                <Play className="h-4 w-4" /> Start 60-second test
              </button>
              {!connected && (
                <p className="mt-2 text-center text-[11px] text-text-muted">
                  Connect the ESP32 from Settings → Bluetooth to enable tests.
                </p>
              )}
            </>
          )}
        </Card>

        <Card>
          <p className="mb-2 text-[14px] font-bold">Measured volume</p>
          <div className="flex items-center gap-2 rounded-xl border border-outline bg-surface-2 px-4">
            <input
              value={measuredMl}
              onChange={(e) => setMeasuredMl(e.target.value)}
              inputMode="decimal"
              placeholder="0.0"
              aria-label="Measured millilitres"
              disabled={!calPendingForSelected}
              className="h-12 min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-text outline-none placeholder:text-text-muted/50 disabled:opacity-50"
            />
            <span className="text-[13px] font-bold text-text-muted">mL</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-text-muted">
            {calPendingForSelected ? (
              (() => {
                const ml = Number.parseFloat(measuredMl.replace(',', '.'));
                if (!Number.isFinite(ml) || ml <= 0)
                  return 'Enter the volume you collected during the 60-second test.';
                const perSec = ml / 60;
                return `Calculated: ${perSec.toFixed(2)} ml/s · ${(perSec * 60).toFixed(1)} ml/min`;
              })()
            ) : pendingCalibration ? (
              `A measurement for Pump ${pendingCalibration.pumpNo} is waiting — select Pump ${pendingCalibration.pumpNo} to save it.`
            ) : (
              'Run the 60-second test above, then enter the collected volume.'
            )}
          </p>
          <button
            type="button"
            onClick={() => void saveCalibration()}
            disabled={!calPendingForSelected}
            className="btn-secondary mt-3 h-12 w-full text-[14px]"
          >
            <Save className="h-4 w-4" /> Save calibration
          </button>
        </Card>
      </div>
    );
  }

  /* ============================= DIRECTION ============================ */
  if (view === 'direction') {
    return (
      <div className="animate-rise space-y-4">
        <ScreenHeader title="Pump Direction" onBack={() => onViewChange('home')} />

        <Card>
          <p className="mb-3 text-[14px] font-bold">Select pump</p>
          <PumpChips selected={selectedPump} onSelect={setSelectedPump} pumps={pumps} />
        </Card>

        <Card>
          <p className="mb-3 text-[14px] font-bold">Dispensing direction · Pump {selectedPump}</p>
          <div className="flex gap-2 rounded-2xl border border-outline bg-surface-2 p-1">
            {(['F', 'B'] as const).map((dir) => {
              const selected = (dir === 'F') === selectedConfig.dispenseForward;
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() => void configureDirection(dir)}
                  className={cn(
                    'segment',
                    selected
                      ? 'bg-sky-400 text-[#04241a] shadow'
                      : 'text-text-muted hover:text-text',
                  )}
                >
                  {dir === 'F' ? 'Forward' : 'Reverse'}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-text-muted">
            Every future timed run uses this direction. Saved to the app and the ESP32's flash.
          </p>
        </Card>

        <Card>
          <p className="mb-3 text-[14px] font-bold">Test rotation</p>
          {liveRun?.kind === 'direction' ? (
            <div className="flex flex-col items-center">
              <p className="text-[12px] font-bold tracking-widest text-sky-400 uppercase">
                Active test
              </p>
              <p className="mt-1 mb-3 text-[20px] font-extrabold">
                Pump {liveRun.pumpNo} · {liveRun.direction === 'F' ? 'Forward' : 'Reverse'}
              </p>
              <CountdownRing remainingMs={remainingMs} totalMs={liveRun.totalMs} />
              <button
                type="button"
                onClick={() => void stopEverything('Direction test stopped.')}
                className="btn-danger-solid mt-4 h-12 w-full text-[14px]"
              >
                <Square className="h-4 w-4" /> Stop test
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void startDirectionTest('F')}
                  disabled={!connected || busy}
                  className="btn-secondary h-12 text-[13px]"
                >
                  <Play className="h-4 w-4 text-sky-400" /> Forward test
                </button>
                <button
                  type="button"
                  onClick={() => void startDirectionTest('B')}
                  disabled={!connected || busy}
                  className="btn-secondary h-12 text-[13px]"
                >
                  <Play className="h-4 w-4 text-amber-300" /> Reverse test
                </button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-text-muted">
                Each test runs Pump {selectedPump} for 3 seconds and stops by firmware timer. Watch
                which way the liquid moves, then select that direction above.
              </p>
              {!connected && (
                <p className="mt-2 text-center text-[11px] text-text-muted">
                  Connect the ESP32 to run tests.
                </p>
              )}
            </>
          )}
        </Card>
      </div>
    );
  }

  /* ============================= SEQUENCE ============================= */
  const tileLabel = (s: TileStatus, n: number): string => {
    if (active?.pumpNo === n && active.kind === 'test') return 'Running';
    if (s === 'waiting') return 'Waiting';
    if (s === 'done') return 'Done';
    if (s === 'running') return 'Running';
    return 'Idle';
  };

  return (
    <div className="animate-rise space-y-4">
      <ScreenHeader title="Pump Sequence" onBack={() => onViewChange('home')} />

      <Card className="!p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[12px] font-bold tracking-widest text-text-muted uppercase">
              Sequence status
            </p>
            <p className="mt-0.5 text-[15px] font-bold">{testingAll || active ? 'Running' : 'Idle'}</p>
          </div>
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold',
              testingAll || active
                ? 'border-sky-400/50 bg-sky-400/10 text-sky-300'
                : 'border-outline bg-surface-2 text-text-muted',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                testingAll || active ? 'animate-pulse bg-sky-400' : 'bg-text-muted',
              )}
            />
            {testingAll || active ? 'Active' : 'Idle'}
          </span>
        </div>

        {/* Active countdown */}
        {active?.kind === 'test' ? (
          <div className="mt-4 flex flex-col items-center">
            <p className="text-[12px] font-bold tracking-widest text-sky-400 uppercase">Active test</p>
            <p className="mt-1 mb-2 text-[22px] font-extrabold">Pump {active.pumpNo} running</p>
            <CountdownRing remainingMs={remainingMs} totalMs={active.totalMs} caption="5 seconds per pump" />
            <button
              type="button"
              onClick={() => void stopEverything('Test stopped.')}
              className="btn-danger-solid mt-4 h-12 w-full text-[14px]"
            >
              <Square className="h-4 w-4" /> Stop test
            </button>
          </div>
        ) : (
          <>
            <p className="mt-4 mb-2 text-[14px] font-bold">Pumps (run in order)</p>
            <div className="grid grid-cols-4 gap-2">
              {pumps.map((pump) => {
                const status = tileLabel(tiles[pump.pumpNo - 1] ?? 'idle', pump.pumpNo);
                const selected = selectedPump === pump.pumpNo;
                const running = status === 'Running';
                const done = status === 'Done';
                return (
                  <button
                    key={pump.pumpNo}
                    type="button"
                    disabled={busy}
                    onClick={() => setSelectedPump(pump.pumpNo)}
                    className={cn(
                      'flex h-[70px] flex-col items-center justify-center rounded-xl border px-1 transition active:scale-95 disabled:opacity-90',
                      running
                        ? 'border-sky-400 bg-sky-400/15'
                        : done
                          ? 'border-sky-400/30 bg-sky-400/5'
                          : selected
                            ? 'border-sky-400/70 bg-surface-2'
                            : 'border-outline bg-surface-2',
                    )}
                  >
                    <span className="text-[14px] font-extrabold">Pump {pump.pumpNo}</span>
                    <span
                      className={cn(
                        'mt-0.5 text-[10px] font-semibold',
                        running || done ? 'text-sky-400' : 'text-text-muted',
                      )}
                    >
                      {status}
                    </span>
                    <span className="text-[9px] text-text-muted">
                      {perMinute(pump) === null ? 'uncalibrated' : `${perMinute(pump)!.toFixed(0)} ml/m`} ·{' '}
                      {pump.dispenseForward ? 'F' : 'R'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl border border-outline bg-surface-2 px-4 py-3">
              <span className="text-[13px] font-semibold text-text-muted">
                Seconds per pump
              </span>
              <span className="rounded-lg bg-surface px-3 py-1 font-mono text-[13px] font-bold">
                5 s
              </span>
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-sky-400/30 bg-sky-400/5 px-3 py-2.5 text-[12px] text-sky-200">
              <Timer className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <span>
                <b>Total time: 40 seconds</b>
                <br />
                <span className="text-text-muted">8 pumps × 5 seconds each (2 s gap between pumps)</span>
              </span>
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2.5 text-[12px] text-amber-200">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              Place a container under the outlet before starting.
            </div>

            <button
              type="button"
              onClick={() => void testAll()}
              disabled={!connected || busy}
              className="btn-primary mt-4 h-12 w-full text-[14px]"
            >
              <Play className="h-4 w-4" /> Start sequence
            </button>

            <button
              type="button"
              onClick={() => void startSingleTest(selectedPump)}
              disabled={!connected || busy}
              className="btn-secondary mt-2 h-12 w-full text-[14px]"
            >
              <Play className="h-4 w-4 text-sky-400" /> Test Pump {selectedPump} alone (5 s)
            </button>
            {!connected && (
              <p className="mt-2 text-center text-[11px] text-text-muted">
                Connect the ESP32 to run tests.
              </p>
            )}
          </>
        )}
      </Card>

      {/* Individual pump status list (rate, direction, calibration) */}
      <Card>
        <p className="mb-2 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
          <Wifi className="h-4 w-4 text-sky-400" />
          Pump overview
        </p>
        <div className="divide-y divide-outline-soft">
          {pumps.map((pump) => {
            const status = tileLabel(tiles[pump.pumpNo - 1] ?? 'idle', pump.pumpNo);
            const running = status === 'Running';
            const rate = perMinute(pump);
            return (
              <div key={pump.pumpNo} className="flex items-center gap-3 py-2.5">
                <span
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[12px] font-extrabold',
                    running ? 'bg-sky-400 text-[#04241a]' : 'bg-surface-2 text-text-muted',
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
                  <p className="text-[11px] text-text-muted">{status}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    running ? void stopEverything('Test stopped.') : void startSingleTest(pump.pumpNo)
                  }
                  disabled={!connected || (busy && !running)}
                  className={cn(
                    'h-9 shrink-0 rounded-lg px-3 text-[11px] font-bold transition active:scale-95 disabled:opacity-40',
                    running
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'border border-outline bg-surface-2 text-text',
                  )}
                >
                  {running ? 'Stop' : 'Start 5 s'}
                </button>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------- hub tile -------------------------------- */

function HubTile({
  icon,
  title,
  subtitle,
  onClick,
  highlight,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
  highlight?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-[128px] flex-col items-center justify-center gap-2 rounded-2xl border bg-surface p-4 text-center transition active:scale-[0.97]',
        highlight ? 'border-sky-400/70 bg-sky-400/5' : 'border-outline-soft',
      )}
    >
      {icon}
      <span className="text-[15px] leading-tight font-bold">{title}</span>
      <span className="text-[11px] leading-snug text-text-muted">{subtitle}</span>
    </button>
  );
}
