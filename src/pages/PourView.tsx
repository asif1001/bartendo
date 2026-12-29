import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pause, Play, RotateCcw, Square, TriangleAlert } from 'lucide-react';
import { useApp } from '../AppContext';
import { PourEngine, buildPourItems, type PourSnapshot } from '../services/pourEngine';
import { parsePulledBack } from '../services/bluetooth/BLECommands';
import { bottleLevel, findShortages } from '../services/bottles';
import type { Recipe } from '../types/models';
import { IngredientPhoto } from '../components/Photo';
import { cn, formatMl } from '../utils/format';

interface PourViewProps {
  recipe: Recipe;
  /** Requested serve in mL. */
  targetMl: number;
  onExit: () => void;
  /** Pour the same drink and size again. */
  onPourAgain: () => void;
}

/** Live drink preparation — estimated progress from calibrated flow rates. */
export function PourView({ recipe, targetMl, onExit, onPourAgain }: PourViewProps) {
  const { data, manager, bt, notify } = useApp();
  const [snapshot, setSnapshot] = useState<PourSnapshot | null>(null);
  const [result, setResult] = useState<'completed' | 'stopped' | null>(null);
  const engineRef = useRef<PourEngine | null>(null);
  const startedRef = useRef(false);
  const planRef = useRef(buildPourItems(recipe, targetMl, data.pumps));

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const plan = planRef.current;
    if (bt.connectionState !== 'connected' || plan.items.length === 0) {
      notify('error', 'Cannot start pouring — machine not connected or recipe unavailable.');
      onExit();
      return;
    }
    const engine = new PourEngine(
      plan.items,
      (cmd) => manager.sendCommand(cmd),
      (snap) => setSnapshot(snap),
      (res) => {
        setResult(res);
        // A stopped pour also used liquid, so count what really ran.
        data.consumeLiquid(engine.getSnapshot().items.map((i) => ({ pumpNo: i.pumpNo, ml: i.dispensedMl })));
        if (res === 'completed') {
          data.recordHistory({
            recipeId: recipe.id,
            recipeName: recipe.name,
            totalMl: targetMl,
            status: 'completed',
          });
        } else {
          data.recordHistory({
            recipeId: recipe.id,
            recipeName: recipe.name,
            totalMl: targetMl,
            status: 'stopped',
          });
        }
      },
      async () => {
        const status = await manager.readStatus();
        return status ? parsePulledBack(status) : undefined;
      },
    );
    engineRef.current = engine;
    engine.start();
    return () => {
      // Leaving the screen must never leave a pump running.
      engineRef.current?.stop();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Connection loss → hardware aborts; make sure the UI stops too.
  useEffect(() => {
    if (bt.connectionState !== 'connected' && engineRef.current && !result) {
      engineRef.current.stop();
    }
  }, [bt.connectionState, result]);

  const snap = snapshot ?? {
    items: planRef.current.items.map((i) => ({
      pumpNo: i.pumpNo,
      ingredientId: i.ingredientId,
      ml: i.ml,
      durationMs: i.durationMs,
      remainingMs: i.durationMs,
      dispensedMl: 0,
      status: 'queued' as const,
      pullingBack: false,
    })),
    paused: false,
    totalMs: planRef.current.durationMs,
    remainingMs: planRef.current.durationMs,
    totalMl: targetMl,
    dispensedMl: 0,
  };

  const percent = targetMl > 0 ? Math.min(100, Math.round((snap.dispensedMl / targetMl) * 100)) : 0;
  const paused = snap.paused;
  const clearing = !paused && percent >= 100 && snap.items.some((i) => i.pullingBack);

  if (result === 'completed') {
    const connected = bt.connectionState === 'connected';
    const poured = planRef.current.items;
    const nameOf = (id: string | null) => (id && ingredientMap.get(id)?.name) || 'This bottle';
    const short = findShortages(poured, data.pumps);
    const low = data.pumps.filter(
      (p) => poured.some((i) => i.pumpNo === p.pumpNo) && bottleLevel(p)?.low && !short.some((s) => s.pump === p),
    );
    return (
      <div className="animate-rise flex min-h-[60vh] flex-col items-center justify-center text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-sky-400 text-[#04241a] shadow-[0_0_40px_rgb(74_222_155/0.45)]">
          <Check className="h-10 w-10" strokeWidth={3} />
        </div>
        <h1 className="mt-5 text-[28px] font-extrabold tracking-tight">Your drink is ready!</h1>
        <p className="mt-1 text-[14px] text-text-muted">
          {recipe.name} · {formatMl(targetMl)} mL
        </p>

        {(short.length > 0 || low.length > 0) && (
          <div className="mt-4 w-full max-w-sm space-y-1 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-3 text-left text-[12.5px] leading-snug text-amber-200">
            {short.map((s) => (
              <p key={s.pump.pumpNo} className="flex gap-2">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Not enough {nameOf(s.pump.ingredientId)} for another one: about {Math.round(s.remainingMl)} mL left.
              </p>
            ))}
            {low.map((p) => (
              <p key={p.pumpNo} className="flex gap-2">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {nameOf(p.ingredientId)} is low: about {Math.round(bottleLevel(p)!.remainingMl)} mL left.
              </p>
            ))}
          </div>
        )}

        <div className="mt-6 w-full max-w-sm space-y-2.5">
          <button type="button" onClick={onExit} className="btn-primary h-13 w-full text-[16px]">
            Done
          </button>
          <button
            type="button"
            onClick={onPourAgain}
            disabled={!connected}
            className="btn-secondary h-13 w-full text-[15px]"
          >
            <RotateCcw className="h-4 w-4 text-sky-400" />
            {short.length > 0 ? 'Pour another anyway' : 'Pour another'} · {formatMl(targetMl)} mL
          </button>
          <p className="text-[12px] text-text-muted">
            {connected
              ? 'Take this drink away and put an empty glass in place first.'
              : 'The machine is not connected.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-rise space-y-4 pb-4">
      <div className="text-center">
        <p className="text-[11px] font-bold tracking-[0.18em] text-sky-400 uppercase">Pouring</p>
        <h1 className="mt-0.5 text-[24px] leading-tight font-extrabold tracking-tight">{recipe.name}</h1>
        <p className="text-[12px] text-text-muted">
          {targetMl} mL · volumes are estimates from calibrated flow rates
        </p>
      </div>

      {/* Animated glass */}
      <div className="relative flex h-60 items-center justify-center overflow-hidden rounded-[28px] border border-[color:var(--border-glass)] bg-[radial-gradient(circle_at_50%_24%,#1c3950,#0a1524_74%)]">
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/40 to-transparent" />
        <div className="pointer-events-none absolute bottom-5 left-1/2 h-6 w-40 -translate-x-1/2 rounded-full bg-amber-300/20 blur-2xl" />
        <div className="relative mt-2 h-[184px] w-[136px]">
          <div className="absolute inset-0 top-1 overflow-hidden rounded-t-2xl rounded-b-[38px] border border-white/20 bg-gradient-to-b from-white/[0.08] to-white/[0.02] shadow-[inset_0_0_30px_rgb(255_255_255/0.06)]">
            <div
              className="absolute inset-x-0 bottom-0 overflow-hidden transition-[height] duration-300 ease-linear"
              style={{ height: `${Math.max(5, percent)}%` }}
            >
              <div className="absolute inset-0 bg-gradient-to-t from-orange-600 via-amber-400 to-rose-400" />
              <div className="absolute inset-x-0 top-0 h-2 bg-gradient-to-b from-rose-200/70 to-transparent" />
            </div>
            <div className="absolute top-4 left-4 h-20 w-1.5 rounded-full bg-white/25 blur-[1px]" />
            <div className="absolute top-7 right-4 h-10 w-1 rounded-full bg-white/10" />
          </div>
          {/* glass rim */}
          <div className="absolute -top-[1px] left-0 h-2.5 w-full rounded-[50%] border border-white/25 bg-white/[0.08]" />
        </div>
      </div>

      {/* Overall progress */}
      <div className="rounded-3xl border border-[color:var(--border-glass)] bg-[linear-gradient(180deg,var(--card-top),var(--card-bottom))] p-4 shadow-[0_20px_44px_-28px_rgb(0_0_0/0.85)]">
        <div className="flex items-end justify-between">
          <span className="text-[38px] leading-none font-extrabold tracking-tight tabular-nums">
            {percent}%
          </span>
          <span className="pb-1 text-right text-[13px] font-semibold text-text-muted">
            Estimated {snap.dispensedMl.toFixed(0)} of {targetMl} mL
            <br />
            <span className="text-[11px]">
              {clearing ? 'Clearing the hoses, keep the glass there' : snap.remainingMs > 0 ? `≈ ${Math.ceil(snap.remainingMs / 1000)} s remaining` : 'Finishing…'}
              {paused ? ' · PAUSED' : ''}
            </span>
          </span>
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#1b2836]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-sky-400 to-sky-300 transition-[width] duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      {/* Ingredients progress */}
      <div>
        <h2 className="section-title mb-2">Ingredients</h2>
        <div className="overflow-hidden rounded-3xl border border-[color:var(--border-glass)] bg-[linear-gradient(180deg,var(--card-top),var(--card-bottom))]">
          {snap.items.map((item) => {
            const ing = ingredientMap.get(item.ingredientId);
            const itemPct = item.ml > 0 ? Math.min(100, Math.round((item.dispensedMl / item.ml) * 100)) : 0;
            return (
              <div key={item.pumpNo} className="flex items-center gap-3 border-b border-outline-soft px-3 py-3 last:border-b-0">
                <IngredientPhoto ingredient={ing} className="h-10 w-10 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[13px] font-bold">{ing?.name ?? item.ingredientId}</span>
                    <span className="shrink-0 text-[12px] font-semibold text-text-muted">
                      {item.dispensedMl.toFixed(0)} of {formatMl(item.ml)} mL
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1b2836]">
                    <div
                      className={cn(
                        'h-full rounded-full transition-[width] duration-200',
                        item.status === 'done' ? 'bg-sky-400' : 'bg-gradient-to-r from-sky-500 to-sky-300',
                      )}
                      style={{ width: `${item.status === 'done' ? 100 : itemPct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-text-muted">
                    Pump {item.pumpNo} · {item.pullingBack ? 'clearing the hose' : item.status === 'running' ? 'running' : item.status === 'done' ? 'done' : item.status === 'queued' ? 'waiting for a free pump slot' : 'stopped'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {result === 'stopped' ? (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-center">
          <p className="text-[15px] font-bold text-rose-200">Pour stopped</p>
          <p className="mt-1 text-[12px] text-text-muted">All pumps were commanded to stop.</p>
          <button type="button" onClick={onExit} className="btn-secondary mt-3 h-11 w-full text-[13px]">
            Return to Make Drink
          </button>
        </div>
      ) : (
        <div className="action-bar grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => (paused ? engineRef.current?.resume() : engineRef.current?.pause())}
            className="btn-secondary h-14 text-[15px]"
          >
            {paused ? <Play className="h-5 w-5 text-sky-400" /> : <Pause className="h-5 w-5 text-sky-400" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => {
              engineRef.current?.stop();
              // Require ESP32 confirmation: read STATUS after the abort settles.
              window.setTimeout(() => {
                void manager.readStatus().then((st) => {
                  if (st && st.includes('POUR:RUNNING')) {
                    notify('error', 'ESP32 still reports a running pump — press Emergency Stop!');
                  }
                });
              }, 300);
            }}
            className="btn-danger-solid h-14 text-[15px]"
          >
            <Square className="h-5 w-5" /> Stop Pour
          </button>
        </div>
      )}
    </div>
  );
}
