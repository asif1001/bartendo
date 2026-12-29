import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  Bluetooth,
  BrainCircuit,
  Check,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  Gauge,
  ListChecks,
  LogOut,
  Pause,
  Play,
  Plug,
  RotateCw,
  Save,
  Square,
  SunMoon,
  Users,
  Timer,
  Trash2,
  TriangleAlert,
  UserRound,
  Wifi,
} from 'lucide-react';
import { useApp, type SettingsView } from '../AppContext';
import { PinInput } from '../components/PinInput';
import { isValidPin } from '../services/guestLock';
import {
  abortPour,
  configurePump,
  parsePulledBack,
  pour,
  pumpOff,
  pumpOn,
  setPumpDirection,
} from '../services/bluetooth/BLECommands';
import type { PumpConfig } from '../types/pumps';
import { PUMP_COUNT, maxPullBackSeconds, perMinute, pullBackSeconds } from '../types/pumps';
import type { AiProvider, AppearanceMode } from '../types/models';
import { fetchModels, testAiConnection } from '../services/ai';
import { Card } from '../components/Card';
import { BluetoothCard } from '../components/BluetoothCard';
import { cn } from '../utils/format';

interface SettingsPageProps {
  view: SettingsView;
  onViewChange: (view: SettingsView) => void;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  lastDevice: { id: string; name: string } | null;
}

type ActiveRun =
  | { kind: 'calibration'; pumpNo: number; totalMs: number; endAt: number; forward: boolean }
  | { kind: 'rotation'; pumpNo: number; totalMs: number; endAt: number; label: string; forward: boolean }
  | { kind: 'sequence'; pumpNo: number; totalMs: number; endAt: number };

type TileStatus = 'idle' | 'waiting' | 'running' | 'done';

const CALIBRATION_MS = 60_000;
const ROTATION_TEST_MS = 3_000;
const PUMP_NUMBERS = Array.from({ length: PUMP_COUNT }, (_, i) => i + 1);

const AI_PROVIDERS: Array<{ id: AiProvider; label: string; models: string[] }> = [
  { id: 'openai', label: 'OpenAI', models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'] },
  { id: 'openrouter', label: 'OpenRouter', models: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet', 'google/gemini-2.0-flash-001'] },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', models: [] },
];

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
      <h1 className="truncate text-[26px] leading-tight font-extrabold tracking-[-0.02em]">{title}</h1>
    </div>
  );
}

function GuestModeView({ onBack }: { onBack: () => void }) {
  const { startGuestMode, notify, user } = useApp();
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const differs = isValidPin(repeat) && pin !== repeat;

  return (
    <form
      className="animate-rise space-y-4 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        startGuestMode(pin)
          .then(() => notify('success', 'Guest mode is on. Tap Unlock to leave it.'))
          .catch(() => notify('error', 'Guest mode could not start in this browser.'));
      }}
    >
      <ScreenHeader title="Guest mode" onBack={onBack} />
      <p className="-mt-1 px-1 text-[13px] leading-relaxed text-text-muted">
        Guests can choose a drink, connect the machine and pour. Shelves, Make Recipe, Settings and drink editing are
        closed until you enter your PIN. This works on this device only.
      </p>
      <Card className="space-y-3">
        <PinInput id="guest-pin" label="Choose a 4 digit PIN" value={pin} onChange={setPin} />
        <PinInput id="guest-pin-repeat" label="Enter the PIN again" value={repeat} onChange={setRepeat} />
        {differs && (
          <p role="alert" className="text-[12.5px] font-semibold text-rose-400">
            The two PINs are different.
          </p>
        )}
        <p className="text-[12px] text-text-muted">
          {user?.isLocal
            ? 'Write the PIN down. It cannot be reset on this device.'
            : 'If you forget the PIN, sign out and sign in again.'}
        </p>
      </Card>
      <button type="submit" disabled={!isValidPin(pin) || pin !== repeat} className="btn-primary h-13 w-full text-[15px]">
        Turn on guest mode
      </button>
    </form>
  );
}

function CountdownRing({
  remainingMs,
  totalMs,
  caption,
  compact,
}: {
  remainingMs: number;
  totalMs: number;
  caption?: string;
  compact?: boolean;
}) {
  const secs = Math.max(0, Math.ceil(remainingMs / 1000));
  const frac = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const R = 52;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center">
      <div className={cn('relative', compact ? 'h-32 w-32' : 'h-44 w-44')}>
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
          <span className={cn(compact ? 'text-[34px]' : 'text-[46px]', 'leading-none font-extrabold tracking-tight tabular-nums')}>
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
  disabled,
}: {
  selected: number;
  onSelect: (n: number) => void;
  pumps: PumpConfig[];
  disabled: boolean;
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
            disabled={disabled && !active}
            className={cn(
              'flex h-12 flex-col items-center justify-center rounded-xl border text-[13px] leading-tight font-bold transition active:scale-95 disabled:opacity-40',
              active
                ? 'border-sky-400 bg-sky-400 text-[#04241a]'
                : 'border-outline bg-surface-2 text-text',
            )}
          >
            <span>Pump {n}</span>
            <span className={cn('text-[10px] font-semibold', active ? 'text-[#04241a]/75' : 'text-text-muted')}>
              {cfg?.mlPerSec == null
                ? 'Not set'
                : `${(cfg.mlPerSec * 60).toFixed(0)} · ${cfg.dispenseForward ? 'Fwd' : 'Rev'}`}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------- screen -------------------------------- */

export function SettingsPage({ view, onViewChange, onSignOut, onDeleteAccount, lastDevice }: SettingsPageProps) {
  const { data, manager, bt, notify, user } = useApp();
  const connected = bt.connectionState === 'connected';
  const pumps = data.pumps;

  const [selectedPump, setSelectedPump] = useState(1);
  const [measuredMl, setMeasuredMl] = useState('');
  // Direction being tried out on the calibration screen. It is only written to
  // the pump by "Save calibration & direction"; leaving or switching pump drops it.
  const [draftForward, setDraftForward] = useState<boolean | null>(null);
  const [pendingCalibration, setPendingCalibration] = useState<{ pumpNo: number; seconds: number; forward: boolean } | null>(null);
  const [active, setActive] = useState<ActiveRun | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // sequence testing
  const [sequenceSec, setSequenceSec] = useState(5);
  const [tiles, setTiles] = useState<TileStatus[]>(idleTiles);
  const [seqRunning, setSeqRunning] = useState(false);
  const [seqPaused, setSeqPaused] = useState(false);
  const [seqRemainingMs, setSeqRemainingMs] = useState(0);
  const [seqPump, setSeqPump] = useState<number | null>(null);
  const seqCancelRef = useRef(false);
  const seqPauseRef = useRef(false);

  // AI form
  const ai = data.preferences.ai;
  const [aiProvider, setAiProvider] = useState<AiProvider>(ai.provider);
  const [aiModel, setAiModel] = useState(ai.model);
  const [aiKey, setAiKey] = useState(ai.apiKey);
  const [aiBaseUrl, setAiBaseUrl] = useState(ai.baseUrl);
  const [aiSuggest, setAiSuggest] = useState(ai.suggestDrinks);
  const [aiCreate, setAiCreate] = useState(ai.createRecipes);
  const [showKey, setShowKey] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiModels, setAiModels] = useState<string[]>([]);

  const connectedRef = useRef(false);
  const wasBusyRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setDraftForward(null);
  }, [selectedPump, view]);

  const selectedConfig = pumps.find((p) => p.pumpNo === selectedPump) ?? pumps[0];
  const savedForward = selectedConfig?.dispenseForward ?? true;
  const pendingForSelected = pendingCalibration?.pumpNo === selectedPump ? pendingCalibration : null;
  // A finished test fixes the direction its measurement belongs to.
  const testForward = pendingForSelected?.forward ?? draftForward ?? savedForward;

  const remainingMs = active ? Math.max(0, active.endAt - now) : 0;
  const busy = !!active || seqRunning;

  useEffect(() => {
    wasBusyRef.current = busy;
  }, [busy]);

  /* ---------------------- auto-finish timed runs --------------------- */
  useEffect(() => {
    if (!active || now < active.endAt) return;
    const run = active;
    setActive(null);
    if (run.kind === 'calibration') {
      // The 60 s test runs as a manual forward/backward run — stop it on time.
      void manager.sendCommand(abortPour()).catch(() => undefined);
      setPendingCalibration({ pumpNo: run.pumpNo, seconds: CALIBRATION_MS / 1000, forward: run.forward });
      notify('info', `Pump ${run.pumpNo} finished (${run.forward ? 'Forward' : 'Reverse'}) — enter the ml you collected.`);
    } else if (run.kind === 'rotation') {
      void manager.sendCommand(abortPour()).catch(() => undefined);
      notify('info', `${run.label} finished on pump ${run.pumpNo}.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, active]);

  /* ------------------- connection loss = all stopped ----------------- */
  useEffect(() => {
    const wasConnected = connectedRef.current;
    connectedRef.current = connected;
    if (wasConnected && !connected) {
      seqCancelRef.current = true;
      setActive(null);
      setSeqRunning(false);
      setSeqPaused(false);
      setTiles(idleTiles());
      notify('error', 'Connection lost — the ESP32 stopped all pumps.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* --------- push saved config to the board on every connect -------- */
  const pumpsRef = useRef(pumps);
  pumpsRef.current = pumps;
  useEffect(() => {
    if (!connected) return;
    const sync = async () => {
      try {
        for (const pump of pumpsRef.current) {
          if (pump.mlPerSec !== null) {
            await manager.sendCommand(configurePump(pump.pumpNo, `PUMP${pump.pumpNo}`, pump.mlPerSec));
          }
          await manager.sendCommand(setPumpDirection(pump.pumpNo, pump.dispenseForward ? 'F' : 'B'));
        }
        notify('info', 'Saved pump calibration restored on the ESP32.');
        // Explicit reconciliation: show what the machine reports, never overwrite silently.
        const status = await manager.readStatus();
        if (status) {
          const dirMatch = status.match(/\|DIR:([^|]+)/);
          if (dirMatch) {
            const deviceDirs = new Map<number, boolean>();
            for (const part of dirMatch[1].split(',')) {
              const [n, d] = part.split(':');
              if (n && d) deviceDirs.set(Number(n), d === 'F');
            }
            const mismatch = pumpsRef.current.filter((p) => {
              const dev = deviceDirs.get(p.pumpNo);
              return dev !== undefined && dev !== p.dispenseForward;
            });
            if (mismatch.length > 0) {
              notify('info', `Device direction differs for pump ${mismatch.map((p) => p.pumpNo).join(', ')} — re-saved from this device.`);
              for (const p of mismatch) {
                await manager.sendCommand(setPumpDirection(p.pumpNo, p.dispenseForward ? 'F' : 'B'));
              }
            }
          }
        }
      } catch {
        notify('error', 'Could not restore the pump configuration on the ESP32.');
      }
    };
    void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  /* --------------------------- helpers ------------------------------ */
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

  const stopEverything = async (message = 'Emergency stop — all pumps halted.') => {
    seqCancelRef.current = true;
    setActive(null);
    setSeqRunning(false);
    setSeqPaused(false);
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

  /* ------------------------- calibration ---------------------------- */
  const startCalibration = async () => {
    if (!guard()) return;
    const pumpNo = selectedPump;
    const forward = testForward;
    try {
      // Prefer the explicit-direction manual command (PUMP:ON:<n>:F|B) so the
      // motor ALWAYS runs in the chosen direction — even on older firmware
      // whose POUR ignores the saved direction. The app timer stops it at 60 s.
      // PUMP:DIR is not sent here: the saved direction changes only on save.
      // After a drink the hose is partly pulled back; run that much longer so
      // the cup still collects a full 60 s of liquid.
      const status = forward === savedForward ? await manager.readStatus() : null;
      const refillMs = (status && parsePulledBack(status)?.[pumpNo - 1]) || 0;
      const totalMs = CALIBRATION_MS + refillMs;
      await manager.sendCommand(pumpOn(pumpNo, forward ? 'F' : 'B'));
      setPendingCalibration(null);
      setMeasuredMl('');
      setActive({ kind: 'calibration', pumpNo, totalMs, endAt: Date.now() + totalMs, forward });
    } catch {
      notify('error', 'Could not start the calibration run.');
    }
  };

  const runRotation = async (label: string, ms: number) => {
    if (!guard()) return;
    const pumpNo = selectedPump;
    const forward = testForward;
    try {
      // Explicit direction (works with every firmware revision).
      await manager.sendCommand(pumpOn(pumpNo, forward ? 'F' : 'B'));
      setActive({ kind: 'rotation', pumpNo, totalMs: ms, endAt: Date.now() + ms, label, forward });
    } catch {
      notify('error', 'Could not start the pump test.');
    }
  };

  const stopActive = async () => {
    if (!connected) return;
    try {
      await manager.sendCommand(abortPour());
      if (active?.kind === 'rotation') await manager.sendCommand(pumpOff(active.pumpNo));
    } catch {
      /* ignore */
    }
    setActive(null);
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
    // Save the calibration AND the direction used for this test together.
    const forward = pendingCalibration.forward;
    data.updatePump(pendingCalibration.pumpNo, {
      mlPerSec,
      dispenseForward: forward,
      isPrimed: false,
      calibratedAt: new Date().toISOString(),
    });
    setPendingCalibration(null);
    setDraftForward(null);
    setMeasuredMl('');
    try {
      if (connected) {
        await manager.sendCommand(configurePump(pendingCalibration.pumpNo, `PUMP${pendingCalibration.pumpNo}`, mlPerSec));
        await manager.sendCommand(setPumpDirection(pendingCalibration.pumpNo, forward ? 'F' : 'B'));
      }
      notify(
        'success',
        `Pump ${pendingCalibration.pumpNo}: ${(mlPerSec * 60).toFixed(1)} ml/min · ${forward ? 'Forward' : 'Reverse'} direction saved${connected ? '' : ' in the app. The ESP32 gets it on connect'}.`,
      );
    } catch {
      notify('error', 'Saved locally, but the ESP32 rejected the calibration.');
    }
  };

  const discardCalibration = () => {
    setPendingCalibration(null);
    setDraftForward(null);
    setMeasuredMl('');
  };

  const setPumpTiming = (key: 'primingSeconds' | 'reverseDrainSeconds' | 'pullBackSeconds', raw: string) => {
    const [min, max] = key === 'pullBackSeconds' ? [0, maxPullBackSeconds(selectedConfig)] : [1, 120];
    const v = Math.max(min, Math.min(max, Math.round(Number(raw) || 0)));
    data.updatePump(selectedPump, { [key]: v });
  };

  /* ------------------------- sequence runner ------------------------ */
  const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

  const runSequence = async (pumpList: number[], durationMs: number) => {
    if (!guard()) return;
    seqCancelRef.current = false;
    seqPauseRef.current = false;
    setSeqPaused(false);
    setSeqRunning(true);
    const init = idleTiles();
    for (const n of pumpList) init[n - 1] = 'waiting';
    setTiles(init);
    const totalStart = durationMs;
    try {
      for (const pumpNo of pumpList) {
        if (seqCancelRef.current) break;
        let remaining = durationMs;
        let started = false;
        while (remaining > 0 && !seqCancelRef.current) {
          // wait while paused before starting a chunk
          while (seqPauseRef.current && !seqCancelRef.current) {
            await sleep(100);
          }
          const chunk = Math.min(remaining, 300_000);
          try {
            await manager.sendCommand(pour([{ pumpNo, ms: chunk }]));
          } catch {
            break;
          }
          if (!started) {
            setTiles((prev) => prev.map((s, i) => (i === pumpNo - 1 ? 'running' : s)));
            setSeqPump(pumpNo);
            started = true;
          }
          const start = Date.now();
          let pausedHere = false;
          while (!seqCancelRef.current) {
            const elapsed = Date.now() - start;
            const left = Math.max(0, chunk - elapsed);
            setSeqRemainingMs(left);
            if (left <= 0) break;
            if (seqPauseRef.current) {
              pausedHere = true;
              break;
            }
            await sleep(100);
          }
          if (seqCancelRef.current) {
            await manager.sendCommand(abortPour()).catch(() => undefined);
            break;
          }
          if (pausedHere) {
            const elapsed = Date.now() - start;
            await manager.sendCommand(abortPour()).catch(() => undefined);
            remaining = Math.max(0, chunk - elapsed);
            setSeqPauseRefFalseAfterStop();
            // wait here while paused
            while (seqPauseRef.current && !seqCancelRef.current) await sleep(100);
            continue;
          }
          remaining -= chunk;
        }
        if (seqCancelRef.current) break;
        setTiles((prev) => prev.map((s, i) => (i === pumpNo - 1 ? 'done' : s)));
        setSeqPump(null);
        // 2-second transition gap (skippable on cancel)
        const gapStart = Date.now();
        while (Date.now() - gapStart < 2000 && !seqCancelRef.current) {
          await sleep(100);
          if (seqPauseRef.current) {
            while (seqPauseRef.current && !seqCancelRef.current) await sleep(100);
          }
        }
      }
      if (!seqCancelRef.current) notify('success', 'Sequence complete.');
    } finally {
      setSeqRunning(false);
      setSeqPaused(false);
      setSeqPump(null);
      setSeqRemainingMs(0);
      void totalStart;
    }
  };

  const setSeqPauseRefFalseAfterStop = () => {
    /* pause flag intentionally stays true until the user resumes */
  };

  const toggleSeqPause = () => {
    const next = !seqPauseRef.current;
    seqPauseRef.current = next;
    setSeqPaused(next);
    if (next) void manager.sendCommand(abortPour()).catch(() => undefined);
  };

  const stopSequence = async () => {
    seqCancelRef.current = true;
    seqPauseRef.current = false;
    setSeqPaused(false);
    try {
      if (connected) await manager.sendCommand(abortPour());
    } catch {
      /* ignore */
    }
    setSeqPump(null);
    setSeqRemainingMs(0);
  };

  /* --------------------------- AI handlers --------------------------- */
  const saveAi = () => {
    data.updatePreferences({
      ai: {
        provider: aiProvider,
        model: aiModel.trim(),
        apiKey: aiKey.trim(),
        baseUrl: aiBaseUrl.trim(),
        suggestDrinks: aiSuggest,
        createRecipes: aiCreate,
      },
    });
    notify('success', 'AI settings saved on this device (API key never synced to Firestore).');
  };

  const runAiTest = async () => {
    setAiTesting(true);
    const res = await testAiConnection({
      provider: aiProvider,
      model: aiModel,
      apiKey: aiKey,
      baseUrl: aiBaseUrl,
      suggestDrinks: aiSuggest,
      createRecipes: aiCreate,
    });
    setAiTesting(false);
    notify(res.ok ? 'success' : 'error', res.message);
  };

  const loadModels = async () => {
    try {
      const models = await fetchModels({
        provider: aiProvider,
        model: aiModel,
        apiKey: aiKey,
        baseUrl: aiBaseUrl,
        suggestDrinks: aiSuggest,
        createRecipes: aiCreate,
      });
      setAiModels(models);
      notify(models.length > 0 ? 'info' : 'error', models.length > 0 ? `${models.length} models loaded.` : 'No models returned.');
    } catch {
      notify('error', 'Could not load models — keep the model name as text.');
    }
  };

  const calibratedCount = useMemo(() => pumps.filter((p) => p.mlPerSec !== null).length, [pumps]);
  const providerModels = aiModels.length > 0 ? aiModels : AI_PROVIDERS.find((p) => p.id === aiProvider)?.models ?? [];

  /* ================================ HOME ============================== */
  if (view === 'home') {
    return (
      <div className="animate-rise space-y-4 pb-2">
        <h1 className="page-title">Settings</h1>

        <button
          type="button"
          onClick={() => onViewChange('bluetooth')}
          className="flex w-full items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-4 text-left transition active:scale-[0.99]"
        >
          <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', connected ? 'bg-sky-400/15 text-sky-400' : 'bg-surface-2 text-text-muted')}>
            <Cpu className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold">{connected ? 'ESP32 Connected' : 'ESP32 Disconnected'}</span>
            <span className="block truncate text-[12px] text-text-muted">
              {connected ? `${bt.connectedDevice?.name ?? 'Asif_ESP32_RGB'} · ${calibratedCount} of 8 pumps calibrated` : 'Tap to scan and connect to Asif_ESP32_RGB'}
            </span>
          </span>
          {connected ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-400 text-[#04241a]"><Check className="h-4 w-4" strokeWidth={3} /></span>
          ) : (
            <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" />
          )}
        </button>

        {/* Appearance */}
        <Card>
          <p className="mb-2 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
            <SunMoon className="h-4 w-4 text-sky-400" /> Appearance
          </p>
          <div className="flex gap-1 rounded-2xl border border-outline bg-surface-2 p-1">
            {(['light', 'dark', 'auto'] as AppearanceMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => data.updatePreferences({ appearance: mode })}
                className={cn(
                  'segment capitalize',
                  data.preferences.appearance === mode ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text',
                )}
              >
                {mode}
              </button>
            ))}
          </div>
        </Card>

        <button type="button" onClick={() => void stopEverything()} className="btn-danger h-12 w-full text-[14px]">
          <AlertOctagon className="h-5 w-5" /> EMERGENCY STOP
        </button>

        <div className="grid grid-cols-2 gap-3">
          <HubTile icon={<Gauge className="h-7 w-7 text-sky-400" />} title="Calibration" subtitle={`${calibratedCount} of 8 saved`} onClick={() => onViewChange('calibration')} />
          <HubTile icon={<BrainCircuit className="h-7 w-7 text-sky-400" />} title="AI API" subtitle={ai.apiKey ? `${ai.provider} · ${ai.model || 'model'}` : 'Optional — not configured'} onClick={() => onViewChange('ai')} />
          <HubTile icon={<Bluetooth className="h-7 w-7 text-sky-400" />} title="Bluetooth Scan" subtitle={connected ? 'Connected' : 'Scan & connect'} onClick={() => onViewChange('bluetooth')} />
          <HubTile icon={<ListChecks className="h-7 w-7 text-sky-400" />} title="Test Pumps" subtitle={seqRunning ? 'Sequence running…' : '5 s each, in sequence'} onClick={() => onViewChange('sequence')} highlight={seqRunning} />
        </div>

        <button
          type="button"
          onClick={() => onViewChange('account')}
          className="flex w-full items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-4 text-left transition active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-sky-400">
            <UserRound className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-bold">Account</span>
            <span className="block truncate text-[12px] text-text-muted">
              {user?.isLocal ? 'Local mode (Firebase not configured)' : user?.email ?? 'Signed in'}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" />
        </button>

        <button
          type="button"
          onClick={() => onViewChange('guest')}
          className="flex w-full items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-4 text-left transition active:scale-[0.99]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-sky-400">
            <Users className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-bold">Guest mode</span>
            <span className="block truncate text-[12px] text-text-muted">Guests can only choose and pour drinks</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-text-muted" />
        </button>

        <Card>
          <p className="mb-2 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
            <Save className="h-4 w-4 text-sky-400" /> Saved pump configuration
          </p>
          <div className="divide-y divide-outline-soft">
            {pumps.map((pump) => (
              <div key={pump.pumpNo} className="flex items-center justify-between py-2 text-[12px]">
                <span className="flex items-center gap-2 font-semibold">
                  <span className={cn('h-2 w-2 rounded-full', pump.mlPerSec === null ? 'bg-amber-400' : 'bg-sky-400')} />
                  Pump {pump.pumpNo}
                </span>
                <span className="text-text-muted">
                  {perMinute(pump) === null ? 'not calibrated' : `${perMinute(pump)!.toFixed(1)} ml/min`} · {pump.dispenseForward ? 'Forward' : 'Reverse'}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-text-muted">
            Stored on this device, in the ESP32 flash (NVS) and — when signed in with Firebase — in your private device profile.
          </p>
        </Card>
      </div>
    );
  }

  /* ============================= BLUETOOTH ============================ */
  if (view === 'bluetooth') {
    return (
      <div className="animate-rise space-y-4 pb-4">
        <ScreenHeader title="Bluetooth Scan" onBack={() => onViewChange('home')} />
        <p className="-mt-1 px-1 text-[13px] text-text-muted">Find and connect to your Bartendo device (ESP32).</p>
        <BluetoothCard manager={manager} state={bt} lastDevice={lastDevice} notify={notify} />
      </div>
    );
  }

  if (view === 'guest') {
    return <GuestModeView onBack={() => onViewChange('home')} />;
  }

  /* ============================== ACCOUNT ============================= */
  if (view === 'account') {
    return (
      <div className="animate-rise space-y-4 pb-4">
        <ScreenHeader title="Account" onBack={() => onViewChange('home')} />
        <Card>
          <p className="text-[15px] font-bold">{user?.displayName ?? (user?.isLocal ? 'Local mode' : 'Your account')}</p>
          <p className="mt-0.5 text-[13px] text-text-muted">
            {user?.isLocal ? 'Firebase is not configured. All data is stored locally on this device.' : user?.email ?? '—'}
          </p>
          {user && !user.isLocal && (
            <p className="mt-2 text-[11px] text-text-muted">UID: <span className="font-mono">{user.uid}</span></p>
          )}
        </Card>
        {user && !user.isLocal && (
          <>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="btn-secondary h-12 w-full text-[14px]"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Delete your account and all private cloud data (recipes, ingredients, photos, device profiles)? This cannot be undone.')) {
                  void onDeleteAccount();
                }
              }}
              className="btn-danger h-12 w-full text-[14px]"
            >
              <Trash2 className="h-4 w-4" /> Delete account & private data
            </button>
          </>
        )}
      </div>
    );
  }

  /* =============================== AI API ============================= */
  if (view === 'ai') {
    return (
      <div className="animate-rise space-y-4 pb-4">
        <ScreenHeader title="AI API" onBack={() => onViewChange('home')} />
        <p className="-mt-1 px-1 text-[13px] text-text-muted">
          Configure the optional AI provider for recipe drafts. AI never activates pumps and never
          saves recipes without your review.
        </p>

        <Card>
          <p className="mb-1.5 text-[13px] font-semibold">Provider</p>
          <select
            value={aiProvider}
            onChange={(e) => {
              const next = e.target.value as AiProvider;
              setAiProvider(next);
              setAiModels([]);
              const def = AI_PROVIDERS.find((p) => p.id === next);
              if (def && def.models.length > 0 && !def.models.includes(aiModel)) setAiModel(def.models[0]);
            }}
            className="h-12 w-full rounded-xl border border-outline bg-surface-2 px-3 text-[14px] font-semibold outline-none focus:border-sky-400/60"
          >
            {AI_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>

          {aiProvider === 'custom' && (
            <>
              <p className="mt-3 mb-1.5 text-[13px] font-semibold">Base URL</p>
              <input
                value={aiBaseUrl}
                onChange={(e) => setAiBaseUrl(e.target.value)}
                placeholder="https://api.example.com/v1"
                className="h-12 w-full rounded-xl border border-outline bg-surface-2 px-3 text-[14px] outline-none focus:border-sky-400/60"
              />
            </>
          )}

          <p className="mt-3 mb-1.5 text-[13px] font-semibold">Model</p>
          <div className="flex gap-2">
            <input
              value={aiModel}
              onChange={(e) => setAiModel(e.target.value)}
              list="ai-models"
              placeholder="gpt-4o-mini"
              className="h-12 min-w-0 flex-1 rounded-xl border border-outline bg-surface-2 px-3 text-[14px] outline-none focus:border-sky-400/60"
            />
            <datalist id="ai-models">
              {providerModels.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <button type="button" onClick={() => void loadModels()} className="btn-secondary h-12 px-3 text-[12px]">
              Load models
            </button>
          </div>

          <p className="mt-3 mb-1.5 text-[13px] font-semibold">API key</p>
          <div className="flex items-center gap-2 rounded-xl border border-outline bg-surface-2 px-3">
            <input
              type={showKey ? 'text' : 'password'}
              value={aiKey}
              onChange={(e) => setAiKey(e.target.value)}
              placeholder="sk-…"
              autoComplete="off"
              className="h-12 min-w-0 flex-1 bg-transparent text-[14px] outline-none"
            />
            <button type="button" onClick={() => setShowKey((v) => !v)} aria-label={showKey ? 'Hide API key' : 'Show API key'} className="p-1 text-text-muted">
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-text-muted">
            Stored only on this device. Never written to Firestore or shared.
          </p>

          <button
            type="button"
            onClick={() => void runAiTest()}
            disabled={aiTesting || !aiKey.trim()}
            className="btn-secondary mt-3 h-12 w-full text-[13px]"
          >
            <Plug className="h-4 w-4 text-sky-400" /> {aiTesting ? 'Testing…' : 'Test connection'}
          </button>
        </Card>

        <Card>
          <ToggleRow
            title="Suggest drinks"
            subtitle="AI can suggest drinks from assigned ingredients in Make Recipe."
            checked={aiSuggest}
            onChange={setAiSuggest}
          />
          <div className="h-px bg-outline-soft" />
          <ToggleRow
            title="Create recipes"
            subtitle="Generate recipe drafts for your review."
            checked={aiCreate}
            onChange={setAiCreate}
          />
        </Card>

        <button type="button" onClick={saveAi} className="btn-primary h-13 w-full py-3 text-[15px]">
          <Check className="h-4 w-4" /> Save settings
        </button>
      </div>
    );
  }

  /* ============================ CALIBRATION =========================== */
  if (view === 'calibration') {
    const directionName = (forward: boolean) => (forward ? 'Forward' : 'Reverse');
    const ml = Number.parseFloat(measuredMl.replace(',', '.'));
    const calibrated = selectedConfig?.mlPerSec != null;
    const primeSec = Math.max(1, selectedConfig?.primingSeconds ?? 5);
    return (
      <div className="animate-rise space-y-3">
        <ScreenHeader title="Calibration" onBack={() => onViewChange('home')} />

        <PumpChips selected={selectedPump} onSelect={setSelectedPump} pumps={pumps} disabled={busy} />

        <Card>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[16px] font-bold">Pump {selectedPump}</p>
            <p className="text-[12px] font-semibold text-text-muted">
              {calibrated
                ? `Saved: ${(selectedConfig.mlPerSec! * 60).toFixed(1)} mL/min · ${directionName(savedForward)}`
                : 'Not calibrated yet'}
            </p>
          </div>

          {active && active.kind !== 'sequence' ? (
            <div className="mt-2 flex flex-col items-center">
              <CountdownRing
                compact
                remainingMs={remainingMs}
                totalMs={active.totalMs}
                caption={
                  active.kind === 'calibration'
                    ? `${directionName(active.forward)} · keep the measuring cup in place`
                    : `${active.label} · ${directionName(active.forward)}`
                }
              />
              <button
                type="button"
                onClick={() => void (active.kind === 'calibration' ? stopEverything('Calibration run stopped.') : stopActive())}
                className="btn-danger-solid mt-3 h-12 w-full text-[14px]"
              >
                <Square className="h-4 w-4" /> Stop test
              </button>
            </div>
          ) : pendingForSelected ? (
            <>
              <p className="mt-3 text-[13px] font-semibold">
                Test finished in {directionName(testForward)}. How much liquid did you collect?
              </p>
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-outline bg-surface-2 px-4">
                <input
                  value={measuredMl}
                  onChange={(e) => setMeasuredMl(e.target.value)}
                  inputMode="decimal"
                  placeholder="0.0"
                  aria-label="Measured millilitres"
                  className="h-12 min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-text outline-none placeholder:text-text-muted/50"
                />
                <span className="text-[13px] font-bold text-text-muted">
                  mL{ml > 0 && ` = ${((ml / pendingForSelected.seconds) * 60).toFixed(1)} mL/min`}
                </span>
              </div>
              <button type="button" onClick={() => void saveCalibration()} className="btn-primary mt-3 h-12 w-full text-[14px]">
                <Save className="h-4 w-4" /> Save calibration &amp; direction ({directionName(testForward)})
              </button>
              <button type="button" onClick={discardCalibration} className="mt-1 h-10 w-full text-[13px] font-semibold text-text-muted">
                Discard this test
              </button>
            </>
          ) : (
            <>
              <div role="group" aria-label="Test direction" className="mt-3 flex gap-1 rounded-2xl border border-outline bg-surface-2 p-1">
                {[true, false].map((forward) => (
                  <button
                    key={String(forward)}
                    type="button"
                    onClick={() => setDraftForward(forward)}
                    disabled={busy}
                    aria-pressed={testForward === forward}
                    className={cn(
                      'segment',
                      testForward === forward ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text',
                    )}
                  >
                    {directionName(forward)}
                  </button>
                ))}
              </div>
              <p
                role="status"
                className={cn('mt-2 text-[12px] leading-snug', testForward !== savedForward ? 'text-amber-300' : 'text-text-muted')}
              >
                {testForward !== savedForward
                  ? `Trying ${directionName(testForward)}. Not saved: drinks still use ${directionName(savedForward)} until you finish the 60 s test and save.`
                  : 'Choose Reverse if the hose is connected the other way round. The direction is saved only with the calibration.'}
              </p>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => void runRotation('Test rotation', ROTATION_TEST_MS)} disabled={!connected || busy} className="btn-secondary h-11 text-[13px]">
                  <RotateCw className="h-4 w-4 text-sky-400" /> Try {ROTATION_TEST_MS / 1000} s
                </button>
                <button type="button" onClick={() => void runRotation('Prime', primeSec * 1000)} disabled={!connected || busy} className="btn-secondary h-11 text-[13px]">
                  <RotateCw className="h-4 w-4 text-amber-300" /> Prime {primeSec} s
                </button>
              </div>

              {connected ? (
                <button type="button" onClick={() => void startCalibration()} disabled={busy} className="btn-primary mt-2 h-12 w-full text-[14px]">
                  <Play className="h-4 w-4" /> Start 60 s test ({directionName(testForward)})
                </button>
              ) : (
                <button type="button" onClick={() => onViewChange('bluetooth')} className="btn-primary mt-2 h-12 w-full text-[14px]">
                  <Bluetooth className="h-4 w-4" /> Connect machine to calibrate
                </button>
              )}
              <p className="mt-2 text-center text-[11px] text-text-muted">
                {pendingCalibration
                  ? `Pump ${pendingCalibration.pumpNo} has a finished test waiting to be saved.`
                  : 'Put a measuring cup under the outlet. You enter the mL and save after the test.'}
              </p>
            </>
          )}
        </Card>

        <Card className="!py-3">
          <div className="grid grid-cols-3 gap-3">
            {(
              [
                ['primingSeconds', 'Priming'],
                ['reverseDrainSeconds', 'Drain'],
                ['pullBackSeconds', 'Anti-drip'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1.5 text-[12px] font-semibold text-text-muted">
                {label}
                <span className="flex min-w-0 items-center rounded-xl border border-outline bg-surface-2 px-3">
                  <input
                    type="number"
                    min={key === 'pullBackSeconds' ? 0 : 1}
                    max={key === 'pullBackSeconds' ? maxPullBackSeconds(selectedConfig) : 120}
                    value={key === 'pullBackSeconds' ? pullBackSeconds(selectedConfig) : (selectedConfig?.[key] ?? 5)}
                    onChange={(e) => setPumpTiming(key, e.target.value)}
                    className="h-10 w-full min-w-0 bg-transparent text-[15px] font-bold text-text outline-none"
                  />
                  s
                </span>
              </label>
            ))}
          </div>
          <p className="mt-2.5 text-[11px] leading-snug text-text-muted">
            Anti-drip runs the pump backwards after each drink, and the next drink refills the hose first. 0 turns it
            off; it always stays below the priming time. Keep the hose ends above the drink.
          </p>
        </Card>
      </div>
    );
  }

  /* ============================= SEQUENCE ============================= */
  const totalSec = sequenceSec * PUMP_COUNT + 2 * (PUMP_COUNT - 1);
  return (
    <div className="animate-rise space-y-4 pb-4">
      <ScreenHeader title="Pump Sequence" onBack={() => onViewChange('home')} />

      <Card className="!p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[12px] font-bold tracking-widest text-text-muted uppercase">Sequence status</p>
            <p className="mt-0.5 text-[15px] font-bold">{seqRunning ? (seqPaused ? 'Paused' : 'Running') : 'Idle'}</p>
          </div>
          <span
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold',
              seqRunning ? 'border-sky-400/50 bg-sky-400/10 text-sky-300' : 'border-outline bg-surface-2 text-text-muted',
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', seqRunning ? 'animate-pulse bg-sky-400' : 'bg-text-muted')} />
            {seqRunning ? (seqPaused ? 'Paused' : 'Active') : 'Idle'}
          </span>
        </div>

        {seqRunning && seqPump !== null ? (
          <div className="mt-4 flex flex-col items-center">
            <p className="text-[12px] font-bold tracking-widest text-sky-400 uppercase">Active test</p>
            <p className="mt-1 mb-2 text-[22px] font-extrabold">Pump {seqPump} {seqPaused ? 'paused' : 'running'}</p>
            <CountdownRing remainingMs={seqRemainingMs} totalMs={sequenceSec * 1000} caption={`${sequenceSec} seconds per pump`} />
            <div className="mt-4 grid w-full grid-cols-2 gap-3">
              <button type="button" onClick={toggleSeqPause} className="btn-secondary h-13 py-3 text-[14px]">
                {seqPaused ? <Play className="h-4 w-4 text-sky-400" /> : <Pause className="h-4 w-4 text-sky-400" />}
                {seqPaused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" onClick={() => void stopSequence()} className="btn-danger-solid h-13 py-3 text-[14px]">
                <Square className="h-4 w-4" /> Stop test
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="mt-4 mb-2 text-[14px] font-bold">Pumps (run in order)</p>
            <div className="grid grid-cols-4 gap-2">
              {pumps.map((pump) => {
                const status = tiles[pump.pumpNo - 1] ?? 'idle';
                const running = seqRunning && seqPump === pump.pumpNo;
                const waiting = seqRunning && status === 'waiting';
                return (
                  <div
                    key={pump.pumpNo}
                    className={cn(
                      'flex h-[56px] flex-col items-center justify-center rounded-xl border text-[12px] font-bold',
                      running
                        ? 'border-sky-400 bg-sky-400/15 text-sky-300'
                        : status === 'done'
                          ? 'border-sky-400/30 bg-sky-400/5 text-sky-300'
                          : waiting
                            ? 'border-outline bg-surface-2 text-text-muted'
                            : 'border-outline bg-surface-2 text-text',
                    )}
                  >
                    <span>Pump {pump.pumpNo}</span>
                    <span className="text-[10px] font-semibold opacity-80">
                      {running ? 'Running' : status === 'done' ? 'Done' : waiting ? 'Waiting' : 'Idle'}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl border border-outline bg-surface-2 px-4 py-3">
              <span className="text-[13px] font-semibold text-text-muted">Seconds per pump</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease seconds"
                  onClick={() => setSequenceSec((v) => Math.max(1, v - 1))}
                  disabled={seqRunning}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-outline bg-surface text-[16px] font-bold"
                >
                  −
                </button>
                <span className="w-12 text-center font-mono text-[14px] font-bold">{sequenceSec} s</span>
                <button
                  type="button"
                  aria-label="Increase seconds"
                  onClick={() => setSequenceSec((v) => Math.min(60, v + 1))}
                  disabled={seqRunning}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-outline bg-surface text-[16px] font-bold"
                >
                  +
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-sky-400/30 bg-sky-400/5 px-3 py-2.5 text-[12px] text-sky-200">
              <Timer className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
              <span>
                <b>Total time: {totalSec} seconds</b>
                <br />
                <span className="text-text-muted">
                  {PUMP_COUNT} pumps × {sequenceSec} s each + 2 s gaps (transition delays)
                </span>
              </span>
            </div>

            {seqRunning && seqPump === null && (
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={toggleSeqPause} className="btn-secondary h-11 flex-1 text-[13px]">
                  {seqPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  {seqPaused ? 'Resume' : 'Pause'}
                </button>
                <button type="button" onClick={() => void stopSequence()} className="btn-danger-solid h-11 flex-1 text-[13px]">
                  <Square className="h-4 w-4" /> Stop test
                </button>
              </div>
            )}

            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2.5 text-[12px] text-amber-200">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              Place a waste container under the outlet. Only one pump runs at a time.
            </div>

            <button
              type="button"
              onClick={() => void runSequence(PUMP_NUMBERS, sequenceSec * 1000)}
              disabled={!connected || busy}
              className="btn-primary mt-4 h-12 w-full text-[14px]"
            >
              <Play className="h-4 w-4" /> Start sequence
            </button>
            {!connected && <p className="mt-2 text-center text-[11px] text-text-muted">Connect the ESP32 to run tests.</p>}
          </>
        )}
      </Card>

      <Card>
        <p className="mb-2 flex items-center gap-2 text-[12px] font-bold tracking-[0.12em] text-text-muted uppercase">
          <Wifi className="h-4 w-4 text-sky-400" /> Pump status
        </p>
        <div className="divide-y divide-outline-soft">
          {pumps.map((pump) => (
            <div key={pump.pumpNo} className="flex items-center gap-3 py-2 text-[12px]">
              <span className="font-bold">Pump {pump.pumpNo}</span>
              <span className="min-w-0 flex-1 text-text-muted">
                {perMinute(pump) === null ? 'Not calibrated' : `${perMinute(pump)!.toFixed(1)} ml/min`} ·{' '}
                {pump.dispenseForward ? 'Forward' : 'Reverse'}
              </span>
              <span
                className={cn(
                  'font-semibold',
                  tiles[pump.pumpNo - 1] === 'done'
                    ? 'text-sky-300'
                    : tiles[pump.pumpNo - 1] === 'running'
                      ? 'text-sky-300'
                      : 'text-text-muted',
                )}
              >
                {tiles[pump.pumpNo - 1] === 'done' ? 'Done' : tiles[pump.pumpNo - 1] === 'running' ? 'Running' : tiles[pump.pumpNo - 1] === 'waiting' ? 'Waiting' : 'Idle'}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/* ------------------------------- parts ---------------------------------- */

function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">{title}</span>
        <span className="block text-[11px] leading-snug text-text-muted">{subtitle}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 accent-[#4ade9b]"
      />
    </label>
  );
}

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
        'pressable relative flex min-h-[138px] flex-col items-center justify-center gap-1.5 overflow-hidden rounded-3xl border p-4 text-center',
        'bg-[linear-gradient(180deg,var(--card-top),var(--card-bottom))]',
        'shadow-[0_20px_44px_-28px_rgb(0_0_0/0.85),inset_0_1px_0_rgb(255_255_255/0.045)]',
        highlight ? 'border-sky-400/60' : 'border-[color:var(--border-glass)]',
      )}
    >
      {highlight && (
        <span aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgb(74_222_155/0.18),transparent_70%)]" />
      )}
      <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-400/[0.12] text-sky-400 ring-1 ring-sky-400/20 ring-inset">
        {icon}
      </span>
      <span className="relative mt-1 text-[14px] leading-tight font-bold tracking-[-0.01em]">{title}</span>
      <span className="relative text-[11px] leading-snug text-text-muted">{subtitle}</span>
    </button>
  );
}
