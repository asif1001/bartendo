import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bluetooth,
  Check,
  Heart,
  Play,
  Search,
  TriangleAlert,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { getAvailableRecipes } from '../services/matching';
import type { GlassSize, Recipe } from '../types/models';
import { GLASS_CAPACITY, GLASS_LABEL } from '../types/models';
import { buildPourItems } from '../services/pourEngine';
import { Photo, IngredientPhoto } from '../components/Photo';
import { cn } from '../utils/format';
import { PourView } from './PourView';

type CategoryFilter = 'all' | 'cocktail' | 'mocktail';
const SIZES: GlassSize[] = ['small', 'medium', 'large'];

export function MakeDrinkPage() {
  const { data, bt, notify, goTab, openSettings } = useApp();
  const connected = bt.connectionState === 'connected';

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [size, setSize] = useState<GlassSize>('medium');
  const [pour, setPour] = useState<{ recipe: Recipe; size: GlassSize } | null>(null);

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  /** Step 1-7 of the spec: only fully matchable, valid recipes. */
  const available = useMemo(
    () => getAvailableRecipes(data.allRecipes, data.pumps),
    [data.allRecipes, data.pumps],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((r) => {
      if (category !== 'all' && r.category !== category) return false;
      if (!q) return true;
      if (r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) return true;
      return r.ingredients.some((i) =>
        (ingredientMap.get(i.ingredientId)?.name ?? '').toLowerCase().includes(q),
      );
    });
  }, [available, category, query, ingredientMap]);

  const selected = selectedId ? available.find((r) => r.id === selectedId) : undefined;

  // If assignments change and the drink is no longer available, go back.
  useEffect(() => {
    if (selectedId && !selected) {
      setSelectedId(null);
      notify('info', 'Shelf assignments changed — showing only available drinks.');
    }
  }, [selectedId, selected, notify]);

  if (pour) {
    return (
      <PourView
        recipe={pour.recipe}
        size={pour.size}
        onExit={() => {
          setPour(null);
          setSelectedId(null);
        }}
      />
    );
  }

  /* ----------------------------- detail view ---------------------------- */
  if (selected) {
    const variantKind = selected.variantKind ?? 'glass';
    const sizeOptions: Array<{ key: GlassSize; label: string; ml: number }> =
      variantKind === 'strength'
        ? [
            { key: 'small', label: 'Light', ml: selected.totalSmallMl },
            { key: 'medium', label: 'Standard', ml: selected.totalMediumMl },
            { key: 'large', label: 'Hard', ml: selected.totalLargeMl },
          ]
        : variantKind === 'single'
          ? [{ key: 'medium', label: 'Standard', ml: selected.totalMediumMl }]
          : SIZES.map((s) => ({
              key: s,
              label: GLASS_LABEL[s],
              ml: s === 'small' ? selected.totalSmallMl : s === 'medium' ? selected.totalMediumMl : selected.totalLargeMl,
            }));
    const activeSize = sizeOptions.some((o) => o.key === size) ? size : 'medium';
    const total = activeSize === 'small' ? selected.totalSmallMl : activeSize === 'medium' ? selected.totalMediumMl : selected.totalLargeMl;
    const capacity = GLASS_CAPACITY[activeSize];
    const sizeHeading = variantKind === 'strength' ? 'Strength' : variantKind === 'single' ? 'Serve' : 'Glass Size';
    const isFav = data.favourites.includes(selected.id);
    const plan = buildPourItems(selected, activeSize, data.pumps);
    const requiredPumps = plan.items.map((i) => data.pumps.find((p) => p.pumpNo === i.pumpNo)!);
    const needsPriming = requiredPumps.filter((p) => p && !p.isPrimed);
    const needsCleaning = requiredPumps.filter((p) => p && p.requiresCleaning);
    // Glass capacities apply to glass-sized recipes (personal recipes and
    // classic glass recipes). Workbook strength recipes are authored for their
    // own serve sizes (light/standard/hard), so they are not capacity-clamped.
    const overCapacity = variantKind === 'glass' && total > capacity;
    const canPour =
      connected &&
      plan.missing.length === 0 &&
      plan.uncalibrated.length === 0 &&
      needsPriming.length === 0 &&
      needsCleaning.length === 0 &&
      !overCapacity &&
      plan.items.length > 0;

    const startPour = () => {
      if (!canPour) return;
      setPour({ recipe: selected, size: activeSize });
    };

    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            aria-label="Back to drinks"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="min-w-0 flex-1 truncate text-[24px] font-extrabold tracking-tight">
            {selected.name}
          </h1>
          <button
            type="button"
            onClick={() => data.toggleFavourite(selected.id)}
            aria-label={isFav ? 'Remove favourite' : 'Add favourite'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-outline bg-surface transition active:scale-95"
          >
            <Heart className={cn('h-5 w-5', isFav ? 'fill-rose-400 text-rose-400' : 'text-text-muted')} />
          </button>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-outline-soft">
          <Photo src={selected.image} alt={selected.name} className="h-56 w-full" />
          <span className="absolute top-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur">
            {selected.category === 'cocktail' ? 'Cocktail' : 'Mocktail'}
          </span>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050b12] via-[#050b12]/70 to-transparent p-4 pt-10">
            <p className="text-[12px] text-white/75">{selected.description}</p>
          </div>
        </div>

        {/* Glass size / strength / serve */}
        <div>
          <h2 className="mb-2 text-[15px] font-bold">{sizeHeading}</h2>
          <div className={cn('grid gap-2', sizeOptions.length === 1 ? 'grid-cols-1' : 'grid-cols-3')}>
            {sizeOptions.map((opt) => {
              const active = activeSize === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSize(opt.key)}
                  className={cn(
                    'flex h-[62px] flex-col items-center justify-center rounded-xl border text-[13px] font-bold transition active:scale-95',
                    active
                      ? 'border-sky-400 bg-sky-400/15 text-sky-300'
                      : 'border-outline bg-surface text-text',
                  )}
                >
                  <span>{opt.label}</span>
                  <span className={cn('text-[11px] font-semibold', active ? 'text-sky-300/80' : 'text-text-muted')}>
                    {opt.ml} mL
                  </span>
                </button>
              );
            })}
          </div>
          {variantKind === 'strength' && (
            <p className="mt-1.5 text-[11px] text-text-muted">
              Light / Standard / Hard adjusts only the spirit quantity — mixers stay the same.
            </p>
          )}
        </div>

        {/* Ingredients */}
        <div>
          <h2 className="mb-2 text-[15px] font-bold">Ingredients</h2>
          <div className="overflow-hidden rounded-2xl border border-outline-soft bg-surface">
            {selected.ingredients.map((row) => {
              const ing = ingredientMap.get(row.ingredientId);
              const ml = activeSize === 'small' ? row.smallMl : activeSize === 'medium' ? row.mediumMl : row.largeMl;
              return (
                <div
                  key={row.ingredientId}
                  className="flex items-center gap-3 border-b border-outline-soft px-3 py-2.5 last:border-b-0"
                >
                  <IngredientPhoto ingredient={ing} className="h-9 w-9 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                    {ing?.name ?? row.ingredientId}
                  </span>
                  <span className="text-[14px] font-bold text-sky-300">{ml} mL</span>
                </div>
              );
            })}
            <div className="flex items-center justify-between bg-surface-2 px-3 py-3 text-[14px] font-extrabold">
              <span>Total</span>
              <span className={cn(overCapacity && 'text-rose-400')}>
                {total} mL {overCapacity && `/ ${capacity} mL`}
              </span>
            </div>
          </div>
        </div>

        {/* Pre-pour validation */}
        {!canPour && (
          <div className="space-y-2">
            {overCapacity && (
              <IssueRow text={`Recipe volume (${total} mL) exceeds the ${GLASS_LABEL[activeSize]} glass (${capacity} mL).`} />
            )}
            {!connected && (
              <IssueRow
                text="ESP32 is not connected."
                actionLabel="Bluetooth"
                onAction={() => openSettings('bluetooth')}
              />
            )}
            {plan.missing.length > 0 && (
              <IssueRow
                text={`Ingredients no longer assigned: ${plan.missing
                  .map((id) => ingredientMap.get(id)?.name ?? id)
                  .join(', ')}.`}
                actionLabel="Go to Shelves"
                onAction={() => goTab('shelves')}
              />
            )}
            {plan.uncalibrated.length > 0 && (
              <IssueRow
                text={`Pump ${plan.uncalibrated.join(', ')} need${plan.uncalibrated.length === 1 ? 's' : ''} calibration.`}
                actionLabel="Calibration"
                onAction={() => openSettings('calibration')}
              />
            )}
            {needsPriming.length > 0 && (
              <IssueRow
                text={`Hoses need priming: pump ${needsPriming.map((p) => p.pumpNo).join(', ')}.`}
                actionLabel="Get Ready"
                onAction={() => goTab('shelves', 'ready')}
              />
            )}
            {needsCleaning.length > 0 && (
              <IssueRow
                text={`Clean Up required: pump ${needsCleaning.map((p) => p.pumpNo).join(', ')}.`}
                actionLabel="Clean Up"
                onAction={() => goTab('shelves', 'clean')}
              />
            )}
          </div>
        )}

        <p className="flex items-start gap-2 px-1 text-[12px] text-text-muted">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          Place the correct empty {variantKind === 'glass' ? `${GLASS_LABEL[activeSize]} ` : ''}glass under the dispensing outlet before pouring.
        </p>

        <button
          type="button"
          onClick={startPour}
          disabled={!canPour}
          className="btn-primary h-14 w-full text-[16px]"
        >
          <Play className="h-5 w-5" /> Start Pour
        </button>

        {plan.items.length > 0 && (
          <p className="text-center text-[11px] text-text-muted">
            Estimated time ≈ {Math.ceil(plan.durationMs / 1000)} s · max 4 pumps at once · dispensed
            volumes are estimates from calibrated flow rates
          </p>
        )}
      </div>
    );
  }

  /* ---------------------------- gallery view ---------------------------- */
  return (
    <div className="animate-rise space-y-4 pb-2">
      <div>
        <h1 className="text-[32px] leading-tight font-extrabold tracking-tight">Make Drink</h1>
        <button
          type="button"
          onClick={() => openSettings('bluetooth')}
          className="mt-1 flex items-center gap-2 text-[12px] font-semibold text-text-muted"
        >
          <span className={cn('h-2 w-2 rounded-full', connected ? 'bg-sky-400' : 'bg-rose-400')} />
          {connected ? `BLE Connected · ${bt.connectedDevice?.name ?? 'Asif_ESP32_RGB'}` : 'BLE Disconnected'}
          <Bluetooth className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search drinks..."
          aria-label="Search drinks"
          className="h-12 w-full rounded-xl border border-outline bg-surface pr-4 pl-11 text-[15px] text-text outline-none transition placeholder:text-text-muted/70 focus:border-sky-400/60"
        />
      </div>

      <div className="flex gap-2">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'cocktail', label: 'Cocktails' },
            { id: 'mocktail', label: 'Mocktails' },
          ] as const
        ).map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={cn(
              'h-10 flex-1 rounded-full border text-[13px] font-bold transition active:scale-95',
              category === c.id
                ? 'border-sky-400 bg-sky-400 text-[#04241a]'
                : 'border-outline bg-surface text-text',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {available.length === 0 ? (
        <EmptyDrinks onGoShelves={() => goTab('shelves')} hasAnyAssignment={data.pumps.some((p) => p.ingredientId)} />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-outline-soft bg-surface p-6 text-center">
          <p className="text-[14px] font-semibold">No matching drinks</p>
          <p className="mt-1 text-[12px] text-text-muted">
            Search and categories only filter drinks you can make right now.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {filtered.map((recipe) => {
            const isFav = data.favourites.includes(recipe.id);
            return (
              <div key={recipe.id} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(recipe.id);
                    setSize('medium');
                  }}
                  className="group block w-full overflow-hidden rounded-2xl border border-outline-soft bg-surface text-left transition active:scale-[0.98]"
                >
                  <div className="relative">
                    <Photo
                      src={recipe.image}
                      alt={recipe.name}
                      className="aspect-square w-full transition duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent p-2.5 pt-10">
                      <span className="font-display block truncate text-[15px] leading-tight font-bold text-white">
                        {recipe.name}
                      </span>
                      <span className="text-[10px] font-semibold tracking-wide text-white/65 uppercase">
                        {recipe.category} · {recipe.totalMediumMl} mL
                      </span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => data.toggleFavourite(recipe.id)}
                  aria-label={isFav ? `Remove ${recipe.name} from favourites` : `Add ${recipe.name} to favourites`}
                  className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 backdrop-blur transition active:scale-90"
                >
                  <Heart className={cn('h-4 w-4', isFav ? 'fill-rose-400 text-rose-400' : 'text-white')} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {available.length > 0 && (
        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-text-muted">
          <Check className="h-3.5 w-3.5 text-sky-400" />
          Showing {available.length} drink{available.length === 1 ? '' : 's'} you can make right now
        </p>
      )}
    </div>
  );
}

function IssueRow({
  text,
  actionLabel,
  onAction,
}: {
  text: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-400/5 px-3 py-2.5">
      <TriangleAlert className="h-4 w-4 shrink-0 text-amber-300" />
      <p className="min-w-0 flex-1 text-[12px] leading-snug text-amber-100/90">{text}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-lg bg-amber-400/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-200"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function EmptyDrinks({ onGoShelves, hasAnyAssignment }: { onGoShelves: () => void; hasAnyAssignment: boolean }) {
  return (
    <div className="rounded-2xl border border-dashed border-outline bg-surface/60 px-5 py-10 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-400/10 text-2xl">
        🍸
      </div>
      <p className="mt-3 text-[15px] font-bold">No drinks available yet.</p>
      <p className="mx-auto mt-1 max-w-[260px] text-[13px] leading-snug text-text-muted">
        {hasAnyAssignment
          ? 'Assign the remaining ingredients in Shelves to discover available drinks.'
          : 'Assign ingredients in Shelves to discover available drinks.'}
      </p>
      <button type="button" onClick={onGoShelves} className="btn-primary mx-auto mt-4 h-11 px-6 text-[13px]">
        Go to Shelves
      </button>
    </div>
  );
}
