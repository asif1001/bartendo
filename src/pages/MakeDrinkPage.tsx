import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bluetooth,
  Camera,
  Heart,
  Play,
  Search,
  Sparkles,
  Star,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { getAvailableRecipes, recipeType, sortByRating } from '../services/matching';
import { pourRange, scaleIngredients } from '../services/scaling';
import type { Recipe } from '../types/models';
import { POUR_STEP_ML } from '../types/models';
import { buildPourItems } from '../services/pourEngine';
import { Photo, IngredientPhoto } from '../components/Photo';
import { Card } from '../components/Card';
import { compressImageFile } from '../utils/image';
import { Stars } from '../components/Stars';
import { cn, formatMl } from '../utils/format';
import { PourView } from './PourView';

const ALL_TYPES = 'All';
const RATING_FILTERS = [
  { min: 0, label: 'Any rating' },
  { min: 5, label: '5' },
  { min: 4, label: '4+' },
  { min: 3, label: '3+' },
];

export function MakeDrinkPage() {
  const { data, bt, notify, goTab, openSettings } = useApp();
  const connected = bt.connectionState === 'connected';

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState(ALL_TYPES);
  const [minRating, setMinRating] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Serve chosen on the slider; null = the recipe's default serve. */
  const [chosenMl, setChosenMl] = useState<number | null>(null);
  const [pour, setPour] = useState<{ recipe: Recipe; targetMl: number } | null>(null);
  const drinkPhotoRef = useRef<HTMLInputElement | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  /** Step 1-7 of the spec: only fully matchable, valid recipes. */
  const available = useMemo(
    () => sortByRating(getAvailableRecipes(data.allRecipes, data.pumps)),
    [data.allRecipes, data.pumps],
  );

  const types = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of available) {
      const type = recipeType(r, ingredientMap);
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }
    return [
      { name: ALL_TYPES, count: available.length },
      ...[...counts].map(([name, count]) => ({ name, count })).sort(
        (a, b) => a.name.split('+').length - b.name.split('+').length || a.name.localeCompare(b.name),
      ),
    ];
  }, [available, ingredientMap]);
  // The chosen type can disappear when the shelf changes.
  const activeType = types.some((t) => t.name === typeFilter) ? typeFilter : ALL_TYPES;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((r) => {
      const type = recipeType(r, ingredientMap);
      if (activeType !== ALL_TYPES && type !== activeType) return false;
      if ((r.rating ?? 0) < minRating) return false;
      if (!q) return true;
      if ([r.name, r.description, type].some((text) => text.toLowerCase().includes(q))) return true;
      return r.ingredients.some((i) =>
        (ingredientMap.get(i.ingredientId)?.name ?? '').toLowerCase().includes(q),
      );
    });
  }, [available, activeType, minRating, query, ingredientMap]);

  const openDrink = (id: string) => {
    setSelectedId(id);
    setChosenMl(null);
  };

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
        targetMl={pour.targetMl}
        onExit={() => {
          setPour(null);
          setSelectedId(null);
        }}
      />
    );
  }

  /* ----------------------------- detail view ---------------------------- */
  if (selected) {
    const range = pourRange(selected);
    const targetMl = chosenMl ?? range.initial;
    const percent = Math.round((targetMl / selected.totalMl) * 100);
    const scaled = scaleIngredients(selected, targetMl);
    const alcoholMl = scaled
      .filter((row) => ingredientMap.get(row.ingredientId)?.isAlcoholic)
      .reduce((sum, row) => sum + row.ml, 0);
    const isFav = data.favourites.includes(selected.id);
    const plan = buildPourItems(selected, targetMl, data.pumps);
    // Get Ready (priming) and Clean Up are OPTIONAL helpers — they never block a pour.
    const canPour =
      connected &&
      plan.missing.length === 0 &&
      plan.uncalibrated.length === 0 &&
      plan.items.length > 0;

    const startPour = () => {
      if (!canPour) return;
      setPour({ recipe: selected, targetMl });
    };

    return (
      <div className="animate-rise space-y-4 pb-4">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-[28px] border border-[color:var(--border-glass)] shadow-[0_28px_60px_-28px_rgb(0_0_0/0.9)]">
          <Photo src={selected.image} alt={selected.name} className="h-[260px] w-full" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#050b14] via-[#050b14]/55 to-black/10" />
          <div className="absolute top-3 right-3 left-3 z-10 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Back to drinks"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition active:scale-90"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => drinkPhotoRef.current?.click()}
                disabled={photoBusy}
                aria-label="Change drink photo"
                title="Change drink photo"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition active:scale-90 disabled:opacity-50"
              >
                <Camera className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => data.toggleFavourite(selected.id)}
                aria-label={isFav ? 'Remove favourite' : 'Add favourite'}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 backdrop-blur-md transition active:scale-90"
              >
                <Heart className={cn('h-5 w-5', isFav ? 'fill-rose-400 text-rose-400' : 'text-white')} />
              </button>
            </div>
          </div>
          <input
            ref={drinkPhotoRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setPhotoBusy(true);
              compressImageFile(file, 800, 0.8)
                .then(async (url) => {
                  await data.saveRecipe(
                    {
                      ...selected,
                      source: 'personal',
                      image: url,
                      updatedAt: new Date().toISOString(),
                    },
                    url,
                  );
                  notify('success', `${selected.name} photo updated.`);
                })
                .catch(() => notify('error', 'Could not process that image.'))
                .finally(() => setPhotoBusy(false));
            }}
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4 pt-14">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/15 px-2.5 py-1 text-[10.5px] font-bold tracking-wide text-sky-200 uppercase backdrop-blur">
              {recipeType(selected, ingredientMap)}
            </span>
            <h1 className="mt-2 text-[26px] leading-tight font-extrabold tracking-[-0.02em] text-white">
              {selected.name}
            </h1>
            <Stars rating={selected.rating} className="mt-1.5 text-[16px]" />
            <p className="mt-1 max-w-[92%] text-[12.5px] leading-snug text-white/70">{selected.description}</p>
          </div>
        </div>

        {/* Serve size */}
        <Card>
          <div className="flex items-end justify-between">
            <label htmlFor="serve-size" className="section-title">
              Drink size
            </label>
            <span className="text-right">
              <span className="text-[30px] leading-none font-extrabold tracking-tight tabular-nums">
                {formatMl(targetMl)}
              </span>
              <span className="ml-1 text-[14px] font-bold text-text-muted">mL</span>
            </span>
          </div>
          <input
            id="serve-size"
            type="range"
            min={range.min}
            max={range.max}
            step={POUR_STEP_ML}
            value={targetMl}
            onChange={(e) => setChosenMl(Number(e.target.value))}
            aria-valuetext={`${formatMl(targetMl)} mL`}
            className="mt-3 h-8 w-full cursor-pointer accent-sky-400"
          />
          <div className="flex justify-between text-[11px] font-semibold text-text-muted">
            <span>{formatMl(range.min)} mL</span>
            <span>{range.max} mL</span>
          </div>
          <div className="mt-2 flex h-8 items-center justify-between text-[12px] text-text-muted">
            <span>
              {targetMl === range.initial ? 'Default recipe size' : `${percent}% of every ingredient`}
            </span>
            {targetMl !== range.initial && (
              <button
                type="button"
                onClick={() => setChosenMl(null)}
                className="shrink-0 rounded-full bg-sky-400/10 px-3 py-1.5 font-bold text-sky-300 transition active:scale-95"
              >
                Reset to {formatMl(range.initial)} mL
              </button>
            )}
          </div>
        </Card>

        {/* Ingredients */}
        <Card className="!p-0">
          <div className="flex items-center justify-between px-4 pt-4 pb-2">
            <h2 className="section-title">Ingredients</h2>
            <span className="pill">{selected.ingredients.length} items</span>
          </div>
          <div className="px-2">
            {scaled.map((row) => {
              const ing = ingredientMap.get(row.ingredientId);
              return (
                <div
                  key={row.ingredientId}
                  className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition hover:bg-white/[0.02]"
                >
                  <IngredientPhoto ingredient={ing} className="h-10 w-10 shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                    {ing?.name ?? row.ingredientId}
                  </span>
                  <span className="text-[14px] font-bold text-sky-300 tabular-nums">{formatMl(row.ml)} mL</span>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between rounded-b-3xl border-t border-[color:var(--border-glass)] bg-white/[0.025] px-4 py-3.5">
            <span className="text-[13px] font-bold tracking-wide text-text-muted uppercase">Total</span>
            <span className="text-right">
              <span className="block text-[17px] font-extrabold tabular-nums">{formatMl(targetMl)} mL</span>
              {alcoholMl > 0 && (
                <span className="block text-[11px] font-semibold text-text-muted">
                  of which alcohol: {formatMl(alcoholMl)} mL
                </span>
              )}
            </span>
          </div>
        </Card>

        {/* Pre-pour validation */}
        {!canPour && (
          <div className="space-y-2">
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
          </div>
        )}

        <p className="flex items-start gap-2 px-1 text-[12px] leading-snug text-text-muted">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          Place an empty glass that holds more than {formatMl(targetMl)} mL under the dispensing outlet
          before pouring.
        </p>

        <button type="button" onClick={startPour} disabled={!canPour} className="btn-primary h-14 w-full text-[16px]">
          <Play className="h-5 w-5" fill="currentColor" /> Start Pour
        </button>

        {plan.items.length > 0 && (
          <p className="text-center text-[11px] leading-relaxed text-text-muted">
            Estimated time ≈ {Math.ceil(plan.durationMs / 1000)} s · up to 4 pumps at once
            <br />
            Dispensed volumes are estimates based on calibrated flow rates.
          </p>
        )}
      </div>
    );
  }

  /* ---------------------------- gallery view ---------------------------- */
  const hero = filtered.find((r) => r.image);
  const rest = hero ? filtered.filter((r) => r.id !== hero.id) : filtered;

  return (
    <div className="animate-rise space-y-3 pb-2">
      {/* Compact status row — the header already names the tab */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => openSettings('bluetooth')}
          className="flex h-9 min-w-0 items-center gap-2 rounded-full border border-[color:var(--border-glass)] bg-white/[0.04] px-3 text-[11.5px] font-semibold text-text-muted transition active:scale-95"
        >
          <span
            className={cn(
              'h-2 w-2 shrink-0 rounded-full',
              connected ? 'bg-sky-400 shadow-[0_0_8px_rgb(74_222_155/0.9)]' : 'bg-rose-400',
            )}
          />
          <span className="truncate">
            {connected ? `Connected · ${bt.connectedDevice?.name ?? 'Asif_ESP32_RGB'}` : 'Tap to connect ESP32'}
          </span>
          <Bluetooth className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
        </button>
        {available.length > 0 && (
          <span className="ml-auto inline-flex h-9 shrink-0 items-center rounded-full border border-sky-400/25 bg-sky-400/10 px-3 text-[11.5px] font-bold text-sky-300">
            {available.length} ready
          </span>
        )}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search drinks you can make..."
          aria-label="Search drinks"
          className="input h-11 pr-11 pl-11 text-[14px]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-white/[0.06] p-1.5 text-text-muted transition active:scale-90"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <FilterRow label="Drink type">
        {types.map((t) => (
          <FilterChip key={t.name} active={activeType === t.name} onClick={() => setTypeFilter(t.name)}>
            {t.name} <span className="opacity-65">{t.count}</span>
          </FilterChip>
        ))}
      </FilterRow>
      <FilterRow label="Star rating">
        {RATING_FILTERS.map((f) => (
          <FilterChip key={f.min} active={minRating === f.min} onClick={() => setMinRating(f.min)}>
            {f.label}
            {f.min > 0 && <Star role="img" aria-label="stars" className="h-3.5 w-3.5" fill="currentColor" />}
          </FilterChip>
        ))}
      </FilterRow>

      {available.length === 0 ? (
        <EmptyDrinks onGoShelves={() => goTab('shelves')} hasAnyAssignment={data.pumps.some((p) => p.ingredientId)} />
      ) : filtered.length === 0 ? (
        <Card className="py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] text-text-muted">
            <Search className="h-5 w-5" />
          </div>
          <p className="mt-3 text-[14px] font-bold">
            {query.trim() ? `No drinks match “${query.trim()}”` : 'No drinks match these filters'}
          </p>
          <p className="mx-auto mt-1 max-w-[280px] text-[12px] leading-snug text-text-muted">
            Filters and search only look inside the {available.length} drink
            {available.length === 1 ? '' : 's'} you can pour right now with the ingredients on
            your shelves.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setTypeFilter(ALL_TYPES);
              setMinRating(0);
            }}
            className="mt-3 rounded-full bg-sky-400/10 px-4 py-2 text-[12px] font-bold text-sky-300 transition active:scale-95"
          >
            Show all {available.length} available
          </button>
        </Card>
      ) : (
        <>
          {hero && (
            <div className="relative overflow-hidden rounded-[28px] border border-[color:var(--border-glass)] shadow-[0_30px_60px_-28px_rgb(0_0_0/0.9)]">
              <button
                type="button"
                onClick={() => openDrink(hero.id)}
                className="group relative block w-full text-left"
              >
                <Photo
                  src={hero.image}
                  alt={hero.name}
                  className="h-[204px] w-full transition duration-700 group-hover:scale-[1.04]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#040a13] via-[#040a13]/45 to-black/5" />
                <div className="absolute top-3 left-3 flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/15 px-2.5 py-1 text-[10px] font-bold tracking-[0.12em] text-sky-200 uppercase backdrop-blur">
                  <Sparkles className="h-3 w-3" /> Ready to pour
                </div>
                <div className="absolute inset-x-0 bottom-0 p-4 pt-16">
                  <p className="text-[24px] leading-tight font-extrabold tracking-[-0.02em] text-white">{hero.name}</p>
                  <Stars rating={hero.rating} className="mt-1 text-[14px]" />
                  <p className="mt-1 text-[11.5px] font-semibold tracking-wide text-white/70 uppercase">
                    {recipeType(hero, ingredientMap)} · {formatMl(hero.totalMl)} mL · {hero.ingredients.length} ingredients
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/[0.12] px-3 py-1.5 text-[12px] font-bold text-white backdrop-blur">
                    View drink <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => data.toggleFavourite(hero.id)}
                aria-label={
                  data.favourites.includes(hero.id) ? `Remove ${hero.name} from favourites` : `Add ${hero.name} to favourites`
                }
                className="absolute top-3 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/40 backdrop-blur-md transition active:scale-90"
              >
                <Heart
                  className={cn(
                    'h-4 w-4',
                    data.favourites.includes(hero.id) ? 'fill-rose-400 text-rose-400' : 'text-white',
                  )}
                />
              </button>
            </div>
          )}

          {rest.length > 0 && (
            <div>
              <div className="mb-3 flex items-baseline justify-between px-1">
                <h2 className="section-title">{hero ? 'More to pour' : 'Ready to pour'}</h2>
                <span className="text-[11px] font-medium text-text-muted">
                  {rest.length} {rest.length === 1 ? 'drink' : 'drinks'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {rest.map((recipe) => {
                  const isFav = data.favourites.includes(recipe.id);
                  return (
                    <div key={recipe.id} className="relative">
                      <button
                        type="button"
                        onClick={() => openDrink(recipe.id)}
                        className="group block w-full overflow-hidden rounded-3xl border border-[color:var(--border-glass)] bg-[color:var(--card-bottom)] text-left shadow-[0_18px_36px_-24px_rgb(0_0_0/0.85)] transition active:scale-[0.98]"
                      >
                        <div className="relative overflow-hidden">
                          <Photo
                            src={recipe.image}
                            alt={recipe.name}
                            className="aspect-[4/5] w-full transition duration-700 group-hover:scale-[1.05]"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent p-3 pt-14">
                            <Stars rating={recipe.rating} className="mb-1 text-[12px]" />
                            <span className="font-display line-clamp-2 text-[15px] leading-tight font-bold text-white">
                              {recipe.name}
                            </span>
                            <span className="mt-0.5 block text-[10px] font-semibold tracking-[0.08em] text-white/65 uppercase">
                              {recipeType(recipe, ingredientMap)} · {formatMl(recipe.totalMl)} mL
                            </span>
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => data.toggleFavourite(recipe.id)}
                        aria-label={
                          isFav ? `Remove ${recipe.name} from favourites` : `Add ${recipe.name} to favourites`
                        }
                        className="absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-black/40 backdrop-blur-md transition active:scale-90"
                      >
                        <Heart className={cn('h-4 w-4', isFav ? 'fill-rose-400 text-rose-400' : 'text-white')} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </>
      )}
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {children}
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-bold whitespace-nowrap transition active:scale-95',
        active
          ? 'border-transparent bg-gradient-to-b from-[#63edb1] to-[#34d399] text-[#03241a]'
          : 'border-[color:var(--border-glass)] bg-white/[0.03] text-text-muted hover:text-text',
      )}
    >
      {children}
    </button>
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
    <div className="flex items-center gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
        <TriangleAlert className="h-4 w-4" />
      </span>
      <p className="min-w-0 flex-1 text-[12px] leading-snug text-amber-50/90">{text}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-full bg-amber-400/15 px-3 py-1.5 text-[11px] font-bold text-amber-200 transition active:scale-95"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function EmptyDrinks({
  onGoShelves,
  hasAnyAssignment,
}: {
  onGoShelves: () => void;
  hasAnyAssignment: boolean;
}) {
  return (
    <Card className="!p-7 text-center">
      <div className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-sky-400/20 to-sky-400/[0.03] ring-1 ring-sky-400/25 ring-inset">
        <Sparkles className="h-8 w-8 text-sky-400" strokeWidth={1.6} />
      </div>
      <p className="mt-4 text-[17px] font-extrabold tracking-tight">No drinks available yet</p>
      <p className="mx-auto mt-1.5 max-w-[270px] text-[13px] leading-relaxed text-text-muted">
        {hasAnyAssignment
          ? 'Assign the remaining ingredients in Shelves to discover drinks you can make.'
          : 'Assign ingredients in Shelves to discover available drinks.'}
      </p>
      <button type="button" onClick={onGoShelves} className="btn-primary mx-auto mt-5 h-11 px-6 text-[13px]">
        Go to Shelves <ArrowRight className="h-4 w-4" />
      </button>
    </Card>
  );
}
