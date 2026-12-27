import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CirclePlus,
  Droplet,
  Pause,
  Play,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  Wine,
  X,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { configurePump, pour, setPumpDirection } from '../services/bluetooth/BLECommands';
import type { PumpConfig } from '../types/pumps';
import { perMinute } from '../types/pumps';
import type { Ingredient } from '../types/models';
import { getAvailableRecipes } from '../services/matching';
import { BOTTLE_SIZES_ML, bottleLevel, LOW_BOTTLE_ML, MAX_BOTTLE_ML, type Dispensed } from '../services/bottles';
import { Photo, IngredientPhoto } from '../components/Photo';
import { cn } from '../utils/format';

type View = 'shelf' | 'assign' | 'edit';
type Popup = 'ready' | 'clean' | null;

const LEVELS: Array<[number, number]> = [
  [1, 2],
  [3, 4],
  [5, 6],
  [7, 8],
];

export function ShelvesPage() {
  const { data, manager, bt, notify, goTab, shelvesIntent, clearShelvesIntent } = useApp();
  const connected = bt.connectionState === 'connected';
  const [view, setView] = useState<View>('shelf');
  const [pumpNo, setPumpNo] = useState(1);
  const [popup, setPopup] = useState<Popup>(null);
  const [search, setSearch] = useState('');
  const [selectedIngredientId, setSelectedIngredientId] = useState<string | null>(null);
  const [tubeConfirmed, setTubeConfirmed] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  /** Bottle size and amount left being typed on the pump page; saved with "Save changes". */
  const [bottleSize, setBottleSize] = useState('');
  const [bottleLeft, setBottleLeft] = useState('');

  // Intent from other screens (e.g. "Get Ready" shortcut from drink details).
  useEffect(() => {
    if (shelvesIntent === 'ready' || shelvesIntent === 'clean') {
      setView('shelf');
      setPopup(shelvesIntent);
      clearShelvesIntent();
    }
  }, [shelvesIntent, clearShelvesIntent]);

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  const pump = data.pumps.find((p) => p.pumpNo === pumpNo)!;
  const availableCount = useMemo(
    () => getAvailableRecipes(data.allRecipes, data.pumps).length,
    [data.allRecipes, data.pumps],
  );
  const assignedCount = data.pumps.filter((p) => p.ingredientId !== null).length;

  const syncPump = async (p: PumpConfig) => {
    if (!connected) return;
    const rate = p.mlPerSec ?? 1;
    await manager.sendCommand(configurePump(p.pumpNo, `PUMP${p.pumpNo}`, p.mlPerSec === null ? rate : p.mlPerSec));
    await manager.sendCommand(setPumpDirection(p.pumpNo, p.dispenseForward ? 'F' : 'B'));
  };

  const saveAssignments = async () => {
    if (savingAll) return;
    setSavingAll(true);
    try {
      if (!connected) {
        notify('info', 'Assignments saved locally — connect the ESP32 to sync them.');
        return;
      }
      for (const p of data.pumps) {
        await syncPump(p);
      }
      notify('success', 'Assignments saved and synced to the ESP32.');
    } catch {
      notify('error', 'Could not sync assignments to the ESP32.');
    } finally {
      setSavingAll(false);
    }
  };

  const openAssign = (n: number) => {
    setPumpNo(n);
    setSearch('');
    setSelectedIngredientId(null);
    setTubeConfirmed(false);
    setView('assign');
  };

  const openEdit = (n: number) => {
    const level = bottleLevel(data.pumps.find((p) => p.pumpNo === n)!);
    setPumpNo(n);
    setBottleSize(level ? String(level.bottleMl) : '');
    setBottleLeft(level ? String(Math.round(level.remainingMl)) : '');
    setView('edit');
  };

  const fullBottle = (size: number) => {
    setBottleSize(String(size));
    setBottleLeft(String(size));
  };

  const saveBottle = () => {
    const level = bottleLevel(pump);
    const size = bottleSize.trim() === '' ? null : Number(bottleSize);
    const left = bottleLeft.trim() === '' ? size : Number(bottleLeft);
    if (size === null) {
      if (level) data.updatePump(pumpNo, { bottleMl: null, remainingMl: null });
    } else if (!(size > 0 && size <= MAX_BOTTLE_ML)) {
      notify('error', 'Enter the bottle size in mL, for example 750.');
      return;
    } else if (left === null || !(left >= 0 && left <= size)) {
      notify('error', `The amount left must be between 0 and ${size} mL.`);
      return;
    } else if (!level || level.bottleMl !== size || Math.round(level.remainingMl) !== left) {
      data.updatePump(pumpNo, { bottleMl: size, remainingMl: left });
      notify('success', `Pump ${pumpNo}: ${left} of ${size} mL.`);
    }
    setView('shelf');
  };

  const assignIngredient = async (ingredient: Ingredient) => {
    const current = data.pumps.find((p) => p.pumpNo === pumpNo)!;
    // Duplicate prevention (display names normalised, ids unique).
    const duplicate = data.pumps.find(
      (p) => p.pumpNo !== pumpNo && p.ingredientId === ingredient.id,
    );
    if (duplicate) {
      notify('error', `${ingredient.name} is already assigned to Pump ${duplicate.pumpNo}.`);
      return;
    }
    const patch: Partial<PumpConfig> = {
      ingredientId: ingredient.id,
      isPrimed: false, // changing ingredient invalidates priming
      // Another ingredient means another bottle, so its level is unknown.
      ...(current.ingredientId === ingredient.id ? {} : { bottleMl: null, remainingMl: null }),
    };
    const next: PumpConfig = { ...current, ...patch };
    data.updatePump(pumpNo, patch);
    if (connected) {
      try {
        await syncPump(next);
      } catch {
        notify('error', 'Assignment saved locally; device sync failed.');
      }
    }
    const drinks = getAvailableRecipes(
      data.allRecipes,
      data.pumps.map((p) => (p.pumpNo === pumpNo ? next : p)),
    ).length;
    notify(
      'success',
      `${ingredient.name} assigned to Pump ${pumpNo}. ${drinks} drink${drinks === 1 ? '' : 's'} available now.`,
    );
    setView('shelf');
  };

  const removeAssignment = () => {
    data.updatePump(pumpNo, { ingredientId: null, isPrimed: false, bottleMl: null, remainingMl: null });
    notify('info', `Pump ${pumpNo} unassigned. Cleaning requirements were kept.`);
    setView('shelf');
  };

  const changeIngredient = () => openAssign(pumpNo);

  /* ------------------------------ assign view --------------------------- */
  if (view === 'assign') {
    const q = search.trim().toLowerCase();
    const list = data.allIngredients
      .filter(
        (i) =>
          !q ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    const selected = selectedIngredientId
      ? data.allIngredients.find((i) => i.id === selectedIngredientId)
      : null;
    const duplicatePump = selected
      ? data.pumps.find((p) => p.pumpNo !== pumpNo && p.ingredientId === selected.id)
      : undefined;

    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView('shelf')}
            aria-label="Back to shelves"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Assign Pump {pumpNo}</h1>
        </div>
        <p className="text-[13px] text-text-muted">Choose an ingredient to assign to Pump {pumpNo}.</p>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ingredients..."
            aria-label="Search ingredients"
            className="h-12 w-full rounded-xl border border-outline bg-surface pr-4 pl-11 text-[15px] outline-none focus:border-sky-400/60"
          />
        </div>

        <div className="space-y-2">
          {list.map((ing) => {
            const usedBy = data.pumps.find((p) => p.pumpNo !== pumpNo && p.ingredientId === ing.id);
            const active = selectedIngredientId === ing.id;
            return (
              <button
                key={ing.id}
                type="button"
                disabled={!!usedBy}
                onClick={() => {
                  setSelectedIngredientId(ing.id);
                  setTubeConfirmed(false);
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition active:scale-[0.99] disabled:opacity-45',
                  active ? 'border-sky-400 bg-sky-400/10' : 'border-outline-soft bg-surface',
                )}
              >
                <IngredientPhoto ingredient={ing} className="h-14 w-14 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">{ing.name}</span>
                  <span className="block text-[11px] text-text-muted">
                    {ing.category}
                    {ing.source === 'personal' ? ' · personal' : ''}
                    {usedBy ? ` · already on Pump ${usedBy.pumpNo}` : ''}
                  </span>
                </span>
                {active ? (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-400 text-[#04241a]">
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                ) : (
                  <ChevronRight className="h-4 w-4 shrink-0 text-text-muted" />
                )}
              </button>
            );
          })}
          {list.length === 0 && (
            <div className="rounded-2xl border border-outline-soft bg-surface p-5 text-center text-[13px] text-text-muted">
              No ingredients match “{search}”. You can create new ingredients in the Make Recipe tab.
            </div>
          )}
        </div>

        {selected && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label={`Confirm ${selected.name} for Pump ${pumpNo}`}
          >
            <div className="animate-rise w-full max-w-md rounded-3xl border border-[color:var(--border-glass)] bg-[#0c1725] p-5 shadow-2xl">
              <div className="flex items-center gap-3">
                <IngredientPhoto ingredient={selected} className="h-14 w-14 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="eyebrow">Assign to Pump {pumpNo}</p>
                  <p className="truncate text-[19px] leading-tight font-extrabold">{selected.name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIngredientId(null);
                    setTubeConfirmed(false);
                  }}
                  aria-label="Cancel"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-outline bg-surface text-text-muted transition active:scale-90"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mt-4 flex items-start gap-2 rounded-xl border border-sky-400/25 bg-sky-400/[0.06] px-3.5 py-3 text-[13px] leading-snug text-sky-50/90">
                <Droplet className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <span>
                  Connect the <b className="text-white">{selected.name}</b> tube to <b className="text-white">Pump {pumpNo}</b>.
                </span>
              </p>

              {duplicatePump ? (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] px-3 py-2.5 text-[12px] text-amber-200">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  Already assigned to Pump {duplicatePump.pumpNo}. Remove it there first.
                </p>
              ) : (
                <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-2xl border border-outline bg-surface p-3.5 text-[13px] font-semibold transition active:scale-[0.99]">
                  <input
                    type="checkbox"
                    checked={tubeConfirmed}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setTubeConfirmed(checked);
                      // Confirming assigns immediately and returns to the shelves.
                      if (checked) void assignIngredient(selected);
                    }}
                    className="h-5 w-5 shrink-0 accent-[#4ade9b]"
                  />
                  <span>I confirm the tube is physically connected — assign to Pump {pumpNo}</span>
                </label>
              )}

              <button
                type="button"
                onClick={() => {
                  setSelectedIngredientId(null);
                  setTubeConfirmed(false);
                }}
                className="btn-secondary mt-3 h-11 w-full text-[13px]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ------------------------------- edit view ---------------------------- */
  if (view === 'edit') {
    const ing = pump.ingredientId ? ingredientMap.get(pump.ingredientId) : undefined;
    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView('shelf')}
            aria-label="Back to shelves"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Pump {pump.pumpNo}</h1>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-outline-soft bg-surface">
          <Photo src={ing?.image} alt={ing?.name ?? 'Empty'} className="h-44 w-full" tint={ing?.colour} />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050b12] via-[#050b12]/75 to-transparent p-4 pt-14">
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-400/10 px-2.5 py-1 text-[11px] font-bold text-sky-300">
              <Check className="h-3 w-3" /> Assigned
            </span>
            <h2 className="mt-2 text-[24px] leading-tight font-extrabold">{ing?.name ?? pump.ingredientId}</h2>
            <p className="text-[12px] text-text-muted">
              Pump {pump.pumpNo} · {perMinute(pump) === null ? 'not calibrated' : `${perMinute(pump)!.toFixed(1)} ml/min`} ·{' '}
              {pump.dispenseForward ? 'Forward' : 'Reverse'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
          <StatusBadge ok={pump.mlPerSec !== null} label={pump.mlPerSec !== null ? 'Calibrated' : 'Needs calibration'} />
          <StatusBadge ok={pump.isPrimed} label={pump.isPrimed ? 'Primed' : 'Needs priming'} />
          <StatusBadge ok={!pump.requiresCleaning} label={pump.requiresCleaning ? 'Needs cleaning' : 'Clean'} />
        </div>

        <div className="rounded-2xl border border-outline-soft bg-surface p-4">
          <h2 className="section-title">Bottle level</h2>
          <div className="mt-2.5 grid grid-cols-2 gap-3">
            <label className="text-[12px] font-bold text-text-muted">
              Bottle size (mL)
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={bottleSize}
                placeholder="Not set"
                onChange={(e) => setBottleSize(e.target.value)}
                className="input mt-1 px-3"
              />
            </label>
            <label className="text-[12px] font-bold text-text-muted">
              Left now (mL)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={bottleLeft}
                placeholder={bottleSize || 'Full'}
                onChange={(e) => setBottleLeft(e.target.value)}
                className="input mt-1 px-3"
              />
            </label>
          </div>
          <p className="mt-3 text-[12px] font-bold text-text-muted">New full bottle</p>
          <div className="mt-1.5 grid grid-cols-4 gap-2">
            {BOTTLE_SIZES_ML.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => fullBottle(size)}
                className="btn-secondary h-10 text-[13px]"
              >
                {size}
              </button>
            ))}
          </div>
          <p className="mt-2.5 text-[11.5px] leading-snug text-text-muted">
            Drinks and Get Ready are subtracted. Calibration and pump tests are not, so correct the amount after those.
            You get a warning under {LOW_BOTTLE_ML} mL. Leave the size empty to turn this off.
          </p>
        </div>

        <button type="button" onClick={saveBottle} className="btn-primary h-12 w-full text-[14px]">
          Save changes
        </button>
        <button type="button" onClick={changeIngredient} className="btn-secondary h-13 w-full py-3 text-[14px]">
          <RefreshCw className="h-4 w-4 text-sky-400" /> Change ingredient
        </button>
        <button type="button" onClick={removeAssignment} className="btn-danger h-13 w-full py-3 text-[14px]">
          <Trash2 className="h-4 w-4" /> Remove assignment
        </button>
      </div>
    );
  }

  /* ------------------------------ shelf view ---------------------------- */
  return (
    <div className="animate-rise space-y-4 pb-4">
      <div className="flex items-end justify-between gap-3">
        <h1 className="page-title">Shelves</h1>
        <span className="mb-1 rounded-full border border-outline bg-surface px-3 py-1.5 text-[12px] font-bold text-text-muted">
          {assignedCount} of 8 assigned
        </span>
      </div>

      <button
        type="button"
        onClick={() => goTab('make')}
        className="flex w-full items-center justify-between rounded-2xl border border-outline bg-surface px-4 py-3 text-left transition active:scale-[0.99]"
      >
        <span className="text-[14px] font-bold">
          {availableCount === 0
            ? 'No drinks available with these ingredients'
            : `${availableCount} drink${availableCount === 1 ? '' : 's'} available with these ingredients`}
        </span>
        <ArrowRight className="h-4 w-4 shrink-0 text-sky-400" />
      </button>

      {/* Wooden shelf */}
      <div className="overflow-hidden rounded-[28px] border border-amber-900/50 bg-[linear-gradient(180deg,#2b1b0f,#140c07)] shadow-[0_28px_60px_-28px_rgb(0_0_0/0.9),inset_0_0_50px_rgb(0_0_0/0.6)]">
        {LEVELS.map(([a, b], levelIdx) => (
          <div
            key={levelIdx}
            className={cn(
              'relative px-3 pt-4 pb-5',
              'before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-amber-200/10',
              'after:absolute after:inset-x-0 after:bottom-0 after:h-2.5 after:bg-[linear-gradient(180deg,#5b3418,#3a1f0d)] after:shadow-[0_6px_14px_rgb(0_0_0/0.55)]',
            )}
          >
            <div aria-hidden className="pointer-events-none absolute inset-x-5 top-0 h-9 rounded-b-[50%] bg-[radial-gradient(ellipse_at_top,rgb(255_198_130/0.20),transparent_72%)]" />
            <div className="relative grid grid-cols-2 gap-3">
              {[a, b].map((n) => {
                const p = data.pumps.find((x) => x.pumpNo === n)!;
                const ing = p.ingredientId ? ingredientMap.get(p.ingredientId) : undefined;
                const level = bottleLevel(p);
                return ing ? (
                  <button
                    key={n}
                    type="button"
                    onClick={() => openEdit(n)}
                    className="flex items-center gap-2 rounded-xl border border-amber-200/15 bg-black/25 p-2 text-left backdrop-blur transition active:scale-[0.97]"
                  >
                    <div className="relative h-14 w-10 shrink-0">
                      <IngredientPhoto ingredient={ing} className="h-full w-full rounded-xl border border-white/10 text-[15px]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-bold tracking-wide text-amber-200/70 uppercase">
                        Pump {n}
                      </p>
                      <p className="truncate text-[12px] leading-tight font-bold text-white">{ing.name}</p>
                      <p className="mt-0.5 flex items-center gap-1 text-[9px] font-semibold">
                        {p.requiresCleaning ? (
                          <span className="text-rose-300">Needs clean</span>
                        ) : p.isPrimed ? (
                          <span className="text-sky-300">Ready</span>
                        ) : (
                          <span className="text-amber-300">Needs priming</span>
                        )}
                      </p>
                      {level && (
                        <div className="mt-1">
                          <p className={cn('text-[10px] leading-none font-bold', level.low ? 'text-amber-300' : 'text-white/75')}>
                            {level.low ? 'Low: ' : ''}
                            {Math.round(level.remainingMl)} mL left
                          </p>
                          <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/15">
                            <div
                              className={cn('h-full rounded-full', level.low ? 'bg-amber-400' : 'bg-sky-400')}
                              style={{ width: `${level.percent}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </button>
                ) : (
                  <button
                    key={n}
                    type="button"
                    onClick={() => openAssign(n)}
                    className="flex min-h-[64px] flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-amber-200/30 bg-black/15 p-2 text-center transition active:scale-[0.97]"
                  >
                    <Wine className="h-5 w-5 text-amber-200/50" />
                    <span className="text-[10px] font-bold text-amber-100/70">Pump {n}</span>
                    <span className="flex items-center gap-1 text-[10px] font-bold text-sky-300">
                      <CirclePlus className="h-3 w-3" /> Assign
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => setPopup('ready')} className="btn-primary h-12 text-[14px]">
          <Sparkles className="h-4 w-4" /> Get Ready
        </button>
        <button type="button" onClick={() => setPopup('clean')} className="btn-secondary h-12 text-[14px]">
          <Droplet className="h-4 w-4 text-sky-400" /> Clean Up
        </button>
      </div>
      <button
        type="button"
        onClick={() => void saveAssignments()}
        disabled={savingAll}
        className="btn-primary h-13 w-full py-3 text-[15px]"
      >
        <Save className="h-4 w-4" /> {savingAll ? 'Saving…' : 'Save Assignments'}
      </button>
      {!connected && (
        <p className="text-center text-[11px] text-text-muted">
          ESP32 not connected — assignments are saved locally and sync when connected.
        </p>
      )}

      {popup === 'ready' && (
        <ReadyPopup pumps={data.pumps} ingredientMap={ingredientMap} onClose={() => setPopup(null)} />
      )}
      {popup === 'clean' && (
        <CleanPopup pumps={data.pumps} ingredientMap={ingredientMap} onClose={() => setPopup(null)} />
      )}
    </div>
  );
}

function StatusBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={cn(
        'rounded-full border px-2.5 py-1',
        ok
          ? 'border-sky-400/40 bg-sky-400/10 text-sky-300'
          : 'border-amber-400/40 bg-amber-400/10 text-amber-200',
      )}
    >
      {label}
    </span>
  );
}

/* ============================ Get Ready popup ============================ */

function useBatchRunner() {
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);
  const [activePumps, setActivePumps] = useState<number[]>([]);
  const cancelRef = useRef(false);
  const pauseRef = useRef(false);
  const sleeperRef = useRef<{ wake: () => void } | null>(null);

  useEffect(() => {
    return () => {
      cancelRef.current = true;
      sleeperRef.current?.wake?.();
    };
  }, []);

  type Mgr = ReturnType<typeof useApp>['manager'];

  const abortPumps = async (manager: Mgr) => {
    try {
      await manager.sendCommand('POUR:ABORT');
    } catch {
      /* ignore */
    }
  };

  const pauseableWait = () =>
    new Promise<void>((resolve) => {
      sleeperRef.current = { wake: resolve };
      window.setTimeout(resolve, 150);
    });

  /**
   * Run every listed pump SIMULTANEOUSLY — one multi-pump POUR command starts
   * them all together, each with its own firmware timer.
   *  - mode 'dispense' (Get Ready): uses each pump's configured dispensing direction.
   *  - mode 'reverse' (Clean Up): temporarily flips each pump's direction on the
   *    device to the opposite of its configured direction (PUMP:DIR), runs all
   *    pumps together with POUR, then ALWAYS restores the configured direction.
   * Supports pause / resume / stop. Resolves true if the batch completed.
   */
  const runBatch = async (
    manager: Mgr,
    items: Array<{ pumpNo: number; ms: number }>,
    options: {
      mode: 'dispense' | 'reverse';
      dispenseForward: Record<number, boolean>;
      /** Receives how long each pump really ran, also after a stop. */
      onRan?: (ran: Array<{ pumpNo: number; ms: number }>) => void;
    },
  ): Promise<boolean> => {
    if (items.length === 0) return true;
    const reverse = options.mode === 'reverse';
    const remaining = new Map<number, number>(
      items.map((i) => [i.pumpNo, Math.max(100, Math.min(600_000, Math.round(i.ms)))]),
    );
    const planned = new Map(remaining);
    setActivePumps(items.map((i) => i.pumpNo));
    setRunning(true);
    try {
      if (reverse) {
        // Flip device direction only (app pump config is not changed).
        for (const it of items) {
          const forward = options.dispenseForward[it.pumpNo] ?? true;
          await manager.sendCommand(setPumpDirection(it.pumpNo, forward ? 'B' : 'F'));
        }
      }
      while (!cancelRef.current) {
        while (pauseRef.current && !cancelRef.current) await pauseableWait();
        if (cancelRef.current) break;

        const pairs = [...remaining.entries()]
          .filter(([, ms]) => ms > 0)
          .map(([pumpNo, ms]) => ({ pumpNo, ms: Math.min(ms, 600_000) }));
        if (pairs.length === 0) break;

        const chunkMs = Math.max(...pairs.map((p) => p.ms));
        try {
          await manager.sendCommand(pour(pairs));
        } catch {
          cancelRef.current = true;
          break;
        }
        const start = Date.now();
        setRemainingMs(chunkMs);
        await new Promise<void>((resolve) => {
          const interval = window.setInterval(() => {
            const left = Math.max(0, chunkMs - (Date.now() - start));
            setRemainingMs(left);
            if (left <= 0 || cancelRef.current || pauseRef.current) {
              window.clearInterval(interval);
              resolve();
            }
          }, 100);
          sleeperRef.current = {
            wake: () => {
              window.clearInterval(interval);
              resolve();
            },
          };
        });
        const elapsed = Date.now() - start;
        if (cancelRef.current || pauseRef.current) {
          await abortPumps(manager);
          for (const p of pairs) {
            remaining.set(p.pumpNo, Math.max(0, (remaining.get(p.pumpNo) ?? 0) - Math.min(elapsed, p.ms)));
          }
          continue;
        }
        for (const p of pairs) remaining.set(p.pumpNo, Math.max(0, (remaining.get(p.pumpNo) ?? 0) - p.ms));
      }
    } finally {
      options.onRan?.([...planned].map(([pumpNo, ms]) => ({ pumpNo, ms: ms - (remaining.get(pumpNo) ?? 0) })));
      await abortPumps(manager);
      if (reverse) {
        // Always restore the configured dispensing direction after a reverse batch.
        for (const it of items) {
          const forward = options.dispenseForward[it.pumpNo] ?? true;
          try {
            await manager.sendCommand(setPumpDirection(it.pumpNo, forward ? 'F' : 'B'));
          } catch {
            /* best effort — app re-syncs directions on next connect */
          }
        }
      }
      setActivePumps([]);
      setRemainingMs(0);
      setRunning(false);
      setPaused(false);
      pauseRef.current = false;
    }
    return !cancelRef.current;
  };

  const pauseToggle = () => {
    const next = !pauseRef.current;
    pauseRef.current = next;
    setPaused(next);
    if (!next) sleeperRef.current?.wake?.();
  };

  return {
    running,
    setRunning,
    paused,
    setPaused,
    remainingMs,
    activePumps,
    cancelRef,
    pauseRef,
    sleeperRef,
    runBatch,
    abortPumps,
    pauseToggle,
    reset: () => {
      cancelRef.current = false;
      pauseRef.current = false;
      setPaused(false);
      setRunning(false);
      setActivePumps([]);
      setRemainingMs(0);
    },
  };
}

function PopupShell({
  title,
  icon,
  onClose,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center">
      <div className="animate-rise max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-outline bg-[#0c1725] p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-400">
            {icon}
          </span>
          <h2 className="flex-1 text-[20px] font-extrabold tracking-tight">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-outline bg-surface text-text-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ReadyPopup({
  pumps,
  ingredientMap,
  onClose,
}: {
  pumps: PumpConfig[];
  ingredientMap: Map<string, Ingredient>;
  onClose: () => void;
}) {
  const { manager, bt, notify, data } = useApp();
  const connected = bt.connectionState === 'connected';
  const runner = useBatchRunner();
  const assigned = pumps.filter((p) => p.ingredientId !== null);

  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(assigned.filter((p) => !p.isPrimed).map((p) => p.pumpNo)),
  );
  const [phase, setPhase] = useState<'select' | 'running' | 'confirm'>('select');
  const [completed, setCompleted] = useState<number[]>([]);
  const [confirmed, setConfirmed] = useState<Set<number>>(new Set());

  const toggle = (n: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  };

  const start = async () => {
    if (!connected) {
      notify('error', 'Connect the ESP32 first.');
      return;
    }
    const list = assigned.filter((p) => selected.has(p.pumpNo));
    if (list.length === 0) {
      notify('error', 'Select at least one assigned pump to prime.');
      return;
    }
    runner.reset();
    runner.setRunning(true);
    setPhase('running');
    setCompleted([]);
    setConfirmed(new Set());
    const items = list.map((p) => ({
      pumpNo: p.pumpNo,
      ms: Math.max(1, p.primingSeconds) * 1000,
    }));
    const dispenseForward: Record<number, boolean> = {};
    for (const p of assigned) dispenseForward[p.pumpNo] = p.dispenseForward;
    try {
      // All selected pumps run together in parallel (one multi-pump POUR command).
      const ok = await runner.runBatch(manager, items, {
        mode: 'dispense',
        dispenseForward,
        onRan: (ran) =>
          data.consumeLiquid(
            ran.map(({ pumpNo, ms }): Dispensed => ({
              pumpNo,
              ml: ((pumps.find((p) => p.pumpNo === pumpNo)?.mlPerSec ?? 0) * ms) / 1000,
            })),
          ),
      });
      if (ok) {
        const ids = list.map((p) => p.pumpNo);
        setCompleted(ids);
        // Never mark primed until the user confirms liquid reached the outlet.
        setConfirmed(new Set(ids));
      }
    } catch {
      notify('error', 'Priming failed — check the connection.');
    }
    runner.setRunning(false);
    setPhase('confirm');
  };

  const pauseToggle = () => runner.pauseToggle();

  const stopAll = async () => {
    runner.cancelRef.current = true;
    runner.sleeperRef.current?.wake?.();
    await runner.abortPumps(manager);
    runner.setRunning(false);
    setPhase('confirm');
    notify('info', 'Priming stopped — interrupted pumps are NOT marked ready.');
  };

  const finish = () => {
    const list = assigned.filter((p) => selected.has(p.pumpNo));
    let marked = 0;
    for (const p of list) {
      const yes = confirmed.has(p.pumpNo) && completed.includes(p.pumpNo);
      data.updatePump(p.pumpNo, { isPrimed: yes ? true : p.isPrimed && !selected.has(p.pumpNo) });
      if (yes) marked += 1;
    }
    notify('success', `${marked} pump${marked === 1 ? '' : 's'} marked as primed.`);
    onClose();
  };

  return (
    <PopupShell title="Get Ready" icon={<Sparkles className="h-5 w-5" />} onClose={onClose}>
      <p className="rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2.5 text-[12px] text-amber-100">
        Place a waste cup under the outlet. <b>All selected pumps run together at the same time</b> in
        their dispensing direction for their priming duration — much faster than one by one.
      </p>

      {phase === 'select' && (
        <>
          <div className="mt-3 space-y-2">
            {assigned.length === 0 && (
              <p className="rounded-xl border border-outline-soft bg-surface p-4 text-center text-[13px] text-text-muted">
                No pumps are assigned yet. Assign ingredients on the shelves first.
              </p>
            )}
            {assigned.map((p) => {
              const ing = ingredientMap.get(p.ingredientId!);
              const checked = selected.has(p.pumpNo);
              return (
                <label
                  key={p.pumpNo}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition',
                    checked ? 'border-sky-400/60 bg-sky-400/5' : 'border-outline-soft bg-surface',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(p.pumpNo)}
                    className="h-4 w-4 accent-[#4ade9b]"
                  />
                  <IngredientPhoto ingredient={ing} className="h-10 w-10 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-bold">{ing?.name ?? p.ingredientId}</span>
                    <span className="block text-[11px] text-text-muted">
                      Pump {p.pumpNo} · {p.primingSeconds} s · {p.isPrimed ? 'Ready' : 'Needs priming'}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void start()}
            disabled={!connected || assigned.length === 0 || selected.size === 0}
            className="btn-primary mt-4 h-12 w-full text-[14px]"
          >
            <Play className="h-4 w-4" /> Start Priming
          </button>
          {!connected && <p className="mt-2 text-center text-[11px] text-text-muted">Connect the ESP32 to prime.</p>}
        </>
      )}

      {(phase === 'running' || phase === 'confirm') && (
        <div className="mt-3">
          {phase === 'running' && runner.activePumps.length > 0 && (
            <div className="rounded-xl border border-sky-400/50 bg-sky-400/10 p-4 text-center">
              <p className="text-[12px] font-bold tracking-widest text-sky-300 uppercase">
                Priming · all together
              </p>
              <p className="mt-1 text-[18px] leading-tight font-extrabold">
                Pump{runner.activePumps.length > 1 ? 's' : ''} {runner.activePumps.join(', ')}
              </p>
              <p className="font-mono text-[26px] font-bold tabular-nums text-sky-300">
                {Math.ceil(runner.remainingMs / 1000)}s
              </p>
              {runner.paused && <p className="text-[11px] font-bold text-amber-300">PAUSED</p>}
            </div>
          )}
          {phase === 'running' && (
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={pauseToggle} className="btn-secondary h-11 flex-1 text-[13px]">
                {runner.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                {runner.paused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" onClick={() => void stopAll()} className="btn-danger-solid h-11 flex-1 text-[13px]">
                <Square className="h-4 w-4" /> Stop
              </button>
            </div>
          )}

          {phase === 'confirm' && (
            <div className="mt-3">
              <p className="text-[13px] font-bold">Confirm liquid reached the outlet</p>
              <div className="mt-2 space-y-2">
                {assigned
                  .filter((p) => selected.has(p.pumpNo))
                  .map((p) => {
                    const done = completed.includes(p.pumpNo);
                    const isConfirmed = confirmed.has(p.pumpNo);
                    return (
                      <label
                        key={p.pumpNo}
                        className={cn(
                          'flex items-center gap-3 rounded-xl border p-2.5 text-[13px]',
                          isConfirmed ? 'border-sky-400/50 bg-sky-400/5' : 'border-outline-soft bg-surface',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isConfirmed}
                          disabled={!done}
                          onChange={() => {
                            setConfirmed((prev) => {
                              const next = new Set(prev);
                              if (next.has(p.pumpNo)) next.delete(p.pumpNo);
                              else next.add(p.pumpNo);
                              return next;
                            });
                          }}
                          className="h-4 w-4 accent-[#4ade9b]"
                        />
                        <span className="flex-1 font-semibold">
                          Pump {p.pumpNo} · {ingredientMap.get(p.ingredientId!)?.name}
                        </span>
                        <span className={cn('text-[11px] font-bold', done ? 'text-sky-300' : 'text-amber-300')}>
                          {done ? 'Ran' : 'Incomplete'}
                        </span>
                      </label>
                    );
                  })}
              </div>
              <button type="button" onClick={finish} className="btn-primary mt-3 h-12 w-full text-[14px]">
                Save readiness
              </button>
            </div>
          )}
        </div>
      )}
    </PopupShell>
  );
}

/* ============================= Clean Up popup ============================ */

const CLEAN_STAGES = [
  { id: 1, title: 'Preparation', hint: 'Disconnect selected tubes from ingredient bottles and prepare waste containers.' },
  { id: 2, title: 'Reverse drain', hint: 'All selected pumps run TOGETHER in REVERSE (backward) direction — remaining liquid is pumped into the waste container, never back into the ingredient bottles.' },
  { id: 3, title: 'Reverse wash', hint: 'Connect the tubes to a suitable food-contact cleaning solution. All selected pumps run TOGETHER in REVERSE (backward) direction. Follow the cleaning product instructions.' },
  { id: 4, title: 'Reverse rinse', hint: 'Connect clean potable water — all selected pumps flush the hoses TOGETHER in REVERSE (backward) direction according to the cleaning product requirements.' },
  { id: 5, title: 'Sanitize & drain', hint: 'Follow the sanitizing solution manufacturer\'s instructions for concentration, contact time and final rinsing/draining.' },
] as const;

function CleanPopup({
  pumps,
  ingredientMap,
  onClose,
}: {
  pumps: PumpConfig[];
  ingredientMap: Map<string, Ingredient>;
  onClose: () => void;
}) {
  const { manager, bt, notify, data } = useApp();
  const connected = bt.connectionState === 'connected';
  const runner = useBatchRunner();

  // Include previously used pumps even if unassigned.
  const candidates = pumps.filter((p) => p.requiresCleaning || p.ingredientId !== null);
  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(pumps.filter((p) => p.requiresCleaning).map((p) => p.pumpNo)),
  );
  const [stage, setStage] = useState(0); // index into CLEAN_STAGES
  const [confirmedStage, setConfirmedStage] = useState(false);
  const [runningStage, setRunningStage] = useState(false);

  const stageDef = CLEAN_STAGES[stage];
  const selectedPumps = pumps.filter((p) => selected.has(p.pumpNo));
  const assigned = candidates;

  const toggle = (n: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  const runStagePumps = async (kind: 'drain' | 'wash' | 'rinse') => {
    if (!connected) {
      notify('error', 'Connect the ESP32 first.');
      return;
    }
    if (selectedPumps.length === 0) {
      notify('error', 'Select at least one pump.');
      return;
    }
    runner.reset();
    runner.setRunning(true);
    setRunningStage(true);
    const items = selectedPumps.map((p) => ({
      pumpNo: p.pumpNo,
      ms:
        Math.max(1, kind === 'drain' ? p.reverseDrainSeconds : p.primingSeconds) * 1000,
    }));
    const dispenseForward: Record<number, boolean> = {};
    for (const p of pumps) dispenseForward[p.pumpNo] = p.dispenseForward;
    try {
      // ALL selected pumps run together, in REVERSE (opposite to dispensing direction).
      const ok = await runner.runBatch(manager, items, { mode: 'reverse', dispenseForward });
      if (ok) {
        setConfirmedStage(true);
      } else {
        notify('info', 'Cleaning stopped — pumps still require cleaning.');
      }
    } catch {
      notify('error', 'Cleaning run failed — check the connection.');
    }
    runner.setRunning(false);
    setRunningStage(false);
  };

  const stopAll = async () => {
    runner.cancelRef.current = true;
    runner.sleeperRef.current?.wake?.();
    await runner.abortPumps(manager);
    runner.setRunning(false);
    setRunningStage(false);
  };

  const nextStage = () => {
    setConfirmedStage(false);
    if (stage < CLEAN_STAGES.length - 1) setStage(stage + 1);
    else finish();
  };

  const finish = () => {
    for (const p of selectedPumps) {
      data.updatePump(p.pumpNo, { requiresCleaning: false, isPrimed: false });
    }
    notify('success', 'Cleaning cycle completed. Run Get Ready before the next drink.');
    onClose();
  };

  return (
    <PopupShell title="Clean Up" icon={<Droplet className="h-5 w-5" />} onClose={onClose}>
      {/* Stepper */}
      <div className="mb-3 flex items-center gap-1">
        {CLEAN_STAGES.map((s, i) => (
          <div
            key={s.id}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              i < stage ? 'bg-sky-400' : i === stage ? 'bg-sky-400/60' : 'bg-[#1b2836]',
            )}
          />
        ))}
      </div>
      <p className="text-[11px] font-bold tracking-widest text-sky-400 uppercase">
        Stage {stage + 1} of {CLEAN_STAGES.length}
      </p>
      <h3 className="mt-0.5 text-[18px] font-extrabold">{stageDef.title}</h3>
      <p className="mt-1 text-[12px] leading-relaxed text-text-muted">{stageDef.hint}</p>

      {stage === 0 && (
        <>
          <div className="mt-3 space-y-2">
            {assigned.length === 0 && (
              <p className="rounded-xl border border-outline-soft bg-surface p-4 text-center text-[13px] text-text-muted">
                No pumps to clean.
              </p>
            )}
            {assigned.map((p) => {
              const ing = p.ingredientId ? ingredientMap.get(p.ingredientId) : undefined;
              const checked = selected.has(p.pumpNo);
              return (
                <label
                  key={p.pumpNo}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition',
                    checked ? 'border-sky-400/60 bg-sky-400/5' : 'border-outline-soft bg-surface',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(p.pumpNo)}
                    className="h-4 w-4 accent-[#4ade9b]"
                  />
                  {ing ? (
                    <IngredientPhoto ingredient={ing} className="h-9 w-9 shrink-0" />
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-text-muted">
                      <Wine className="h-4 w-4" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold">
                      Pump {p.pumpNo} · {ing?.name ?? 'Unassigned (previously used)'}
                    </span>
                    <span className="block text-[11px] text-text-muted">
                      Drain {p.reverseDrainSeconds} s · Wash/Rinse {p.primingSeconds} s
                      {p.requiresCleaning ? ' · needs cleaning' : ''}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <label className="mt-3 flex items-start gap-2 text-[12px] font-semibold">
            <input
              type="checkbox"
              checked={confirmedStage}
              onChange={(e) => setConfirmedStage(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#4ade9b]"
            />
            I have disconnected the selected tubes from the ingredient bottles and prepared waste
            containers.
          </label>
          <button
            type="button"
            disabled={!confirmedStage || selected.size === 0}
            onClick={() => {
              setStage(1);
              setConfirmedStage(false);
            }}
            className="btn-primary mt-3 h-12 w-full text-[14px]"
          >
            Continue
          </button>
        </>
      )}

      {stage === 1 && (
        <StageRun
          runner={runner}
          runningStage={runningStage}
          confirmed={confirmedStage}
          onRun={() => void runStagePumps('drain')}
          onStop={() => void stopAll()}
          onPauseToggle={() => runner.pauseToggle()}
          onConfirm={nextStage}
          canConfirmText="Reverse drain completed — waste containers ready for the next step."
        />
      )}

      {stage === 2 && (
        <StageRun
          runner={runner}
          runningStage={runningStage}
          confirmed={confirmedStage}
          runLabel="Run reverse wash"
          onRun={() => void runStagePumps('wash')}
          onStop={() => void stopAll()}
          onPauseToggle={() => runner.pauseToggle()}
          onConfirm={nextStage}
          canConfirmText="Reverse wash cycle completed following the cleaning product instructions."
        />
      )}

      {stage === 3 && (
        <StageRun
          runner={runner}
          runningStage={runningStage}
          confirmed={confirmedStage}
          runLabel="Run reverse rinse"
          onRun={() => void runStagePumps('rinse')}
          onStop={() => void stopAll()}
          onPauseToggle={() => runner.pauseToggle()}
          onConfirm={nextStage}
          canConfirmText="Rinsed with clean potable water."
        />
      )}

      {stage === 4 && (
        <>
          <p className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2.5 text-[12px] text-amber-100">
            Reversing or flushing a pump is not proof the hose is sanitized. Follow the sanitizer
            manufacturer's instructions for concentration, contact time and any final rinse or drain.
          </p>
          <label className="mt-3 flex items-start gap-2 text-[12px] font-semibold">
            <input
              type="checkbox"
              checked={confirmedStage}
              onChange={(e) => setConfirmedStage(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#4ade9b]"
            />
            I completed the sanitize &amp; drain step according to the manufacturer's instructions.
          </label>
          <button
            type="button"
            disabled={!confirmedStage}
            onClick={nextStage}
            className="btn-primary mt-3 h-12 w-full text-[14px]"
          >
            Complete cleaning cycle
          </button>
        </>
      )}

      <p className="mt-3 text-center text-[10px] text-text-muted">
        Clean Up is optional — you can still pour drinks at any time.
      </p>
    </PopupShell>
  );
}

function StageRun({
  runner,
  runningStage,
  confirmed,
  onRun,
  onStop,
  onPauseToggle,
  onConfirm,
  canConfirmText,
  runLabel,
}: {
  runner: ReturnType<typeof useBatchRunner>;
  runningStage: boolean;
  confirmed: boolean;
  onRun: () => void;
  onStop: () => void;
  onPauseToggle: () => void;
  onConfirm: () => void;
  canConfirmText: string;
  runLabel?: string;
}) {
  return (
    <div className="mt-3">
      {runningStage && runner.activePumps.length > 0 && (
        <div className="mb-3 rounded-xl border border-sky-400/50 bg-sky-400/10 p-4 text-center">
          <p className="text-[11px] font-bold tracking-widest text-sky-300 uppercase">
            Reverse · all together
          </p>
          <p className="text-[17px] leading-tight font-extrabold">
            Pump{runner.activePumps.length > 1 ? 's' : ''} {runner.activePumps.join(', ')}
          </p>
          <p className="font-mono text-[24px] font-bold tabular-nums text-sky-300">
            {Math.ceil(runner.remainingMs / 1000)}s
          </p>
          {runner.paused && <p className="text-[11px] font-bold text-amber-300">PAUSED</p>}
        </div>
      )}
      {!runningStage && !confirmed && (
        <button type="button" onClick={onRun} className="btn-primary h-12 w-full text-[14px]">
          <Play className="h-4 w-4" /> {runLabel ?? 'Run reverse drain'}
        </button>
      )}
      {runningStage && (
        <div className="flex gap-2">
          <button type="button" onClick={onPauseToggle} className="btn-secondary h-11 flex-1 text-[13px]">
            {runner.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            {runner.paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" onClick={onStop} className="btn-danger-solid h-11 flex-1 text-[13px]">
            <Square className="h-4 w-4" /> Stop
          </button>
        </div>
      )}
      {confirmed && (
        <>
          <label className="flex items-start gap-2 text-[12px] font-semibold">
            <input type="checkbox" checked readOnly className="mt-0.5 h-4 w-4 accent-[#4ade9b]" />
            {canConfirmText}
          </label>
          <button type="button" onClick={onConfirm} className="btn-primary mt-3 h-12 w-full text-[14px]">
            Continue
          </button>
        </>
      )}
    </div>
  );
}
