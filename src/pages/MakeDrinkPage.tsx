import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bluetooth,
  Camera,
  ChevronDown,
  Heart,
  Pencil,
  Play,
  Search,
  Sparkles,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useApp } from '../AppContext';
import { alcoholOptions, getAvailableRecipes, MOCKTAIL, recipeType, sortForMenu, type AlcoholOption } from '../services/matching';
import { pourRange, scaleIngredients } from '../services/scaling';
import type { Recipe } from '../types/models';
import { POUR_STEP_ML } from '../types/models';
import { buildPourItems } from '../services/pourEngine';
import { findShortages } from '../services/bottles';
import { Photo, IngredientPhoto } from '../components/Photo';
import { Card } from '../components/Card';
import { compressImageFile } from '../utils/image';
import { Stars } from '../components/Stars';
import { cn, formatMl } from '../utils/format';
import { PourView } from './PourView';

type Kind = 'all' | 'cocktail' | 'mocktail';
/** Star dropdown: a minimum rating, or only the user's own recipes. */
const MINE = 'mine';
const STAR_FILTERS: FilterOption[] = [
  { value: '0', label: 'All ratings' },
  { value: MINE, label: 'My recipes' },
  { value: '5', label: '5 stars' },
  { value: '4', label: '4 stars and up' },
  { value: '3', label: '3 stars and up' },
];

const toOption = (o: AlcoholOption): FilterOption => ({
  value: o.name,
  label: o.count > 0 ? `${o.name} (${o.count})` : `${o.name} (no drinks yet)`,
  disabled: o.count === 0,
});

export function MakeDrinkPage() {
  const { data, bt, notify, goTab, editRecipe, openSettings, guest } = useApp();
  const connected = bt.connectionState === 'connected';

  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  /** One alcohol or mix inside Cocktails; '' = all. */
  const [alcohol, setAlcohol] = useState('');
  const [starFilter, setStarFilter] = useState('0');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Serve chosen on the slider; null = the recipe's default serve. */
  const [chosenMl, setChosenMl] = useState<number | null>(null);
  const [pour, setPour] = useState<{ recipe: Recipe; targetMl: number; round: number } | null>(null);
  const drinkPhotoRef = useRef<HTMLInputElement | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const listScrollRef = useRef(0);

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  /** Step 1-7 of the spec: only fully matchable, valid recipes. */
  const available = useMemo(
    () => sortForMenu(getAvailableRecipes(data.allRecipes, data.pumps), data.favourites),
    [data.allRecipes, data.pumps, data.favourites],
  );

  const alcohols = useMemo(
    () => alcoholOptions(available, data.pumps, ingredientMap),
    [available, data.pumps, ingredientMap],
  );
  const cocktailCount = [...alcohols.single, ...alcohols.mixed].reduce((sum, o) => sum + o.count, 0);
  const kinds: Array<{ id: Kind; label: string; count: number }> = [
    { id: 'all', label: 'All', count: available.length },
    { id: 'cocktail', label: 'Cocktails', count: cocktailCount },
    { id: 'mocktail', label: 'Mocktails', count: available.length - cocktailCount },
  ];
  // A chosen filter can become empty when the shelf changes.
  const activeKind = kinds.find((k) => k.id === kind)?.count ? kind : 'all';
  const activeAlcohol =
    activeKind === 'cocktail' &&
    [...alcohols.single, ...alcohols.mixed].some((o) => o.name === alcohol && o.count > 0)
      ? alcohol
      : '';

  const onlyMine = starFilter === MINE;
  const minRating = onlyMine ? 0 : Number(starFilter);
  const myIds = useMemo(() => new Set(data.personalRecipes.map((r) => r.id)), [data.personalRecipes]);
  const noneOfMine = onlyMine && !available.some((r) => myIds.has(r.id));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((r) => {
      const type = recipeType(r, ingredientMap);
      if (activeKind !== 'all' && (type === MOCKTAIL) !== (activeKind === 'mocktail')) return false;
      if (activeAlcohol && type !== activeAlcohol) return false;
      if (onlyMine && !myIds.has(r.id)) return false;
      if ((r.rating ?? 0) < minRating) return false;
      if (!q) return true;
      if ([r.name, r.description, type].some((text) => text.toLowerCase().includes(q))) return true;
      return r.ingredients.some((i) =>
        (ingredientMap.get(i.ingredientId)?.name ?? '').toLowerCase().includes(q),
      );
    });
  }, [available, activeKind, activeAlcohol, onlyMine, myIds, minRating, query, ingredientMap]);

  const openDrink = (id: string) => {
    listScrollRef.current = window.scrollY;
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

  // A drink and its pour open at the top; going back returns to the same place in the list.
  const pouring = pour !== null;
  useLayoutEffect(() => {
    window.scrollTo(0, selectedId || pouring ? 0 : listScrollRef.current);
  }, [selectedId, pouring]);

  if (pour) {
    return (
      <PourView
        key={pour.round}
        recipe={pour.recipe}
        targetMl={pour.targetMl}
        onExit={() => {
          setPour(null);
          setSelectedId(null);
        }}
        onPourAgain={() => setPour({ ...pour, round: pour.round + 1 })}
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

    const shortages = findShortages(plan.items, data.pumps);

    const startPour = () => {
      if (!canPour) return;
      setPour({ recipe: selected, targetMl, round: 1 });
    };

    return (
      <div className="animate-rise space-y-3">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-3xl border border-[color:var(--border-glass)]">
          <Photo src={selected.image} alt={selected.name} className="h-[150px] w-full short:h-[116px]" />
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
            <div className={cn('flex items-center gap-2', guest && 'hidden')}>
              <button
                type="button"
                onClick={() => editRecipe(selected.id)}
                aria-label="Edit recipe"
                title="Edit recipe"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white backdrop-blur-md transition active:scale-90"
              >
                <Pencil className="h-5 w-5" />
              </button>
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
          <div className="pointer-events-none absolute inset-x-0 bottom-0 px-4 pb-3">
            <h1 className="line-clamp-2 text-[20px] leading-tight short:line-clamp-1 font-extrabold tracking-[-0.02em] text-white">
              {selected.name}
            </h1>
            <div className="mt-1 flex items-center gap-2 text-[11px] font-bold tracking-wide text-sky-200 uppercase">
              <Stars rating={selected.rating} className="text-[14px]" />
              {recipeType(selected, ingredientMap)}
            </div>
            <p className="mt-0.5 truncate text-[12px] text-white/70 short:hidden">{selected.description}</p>
          </div>
        </div>

        {/* Serve size */}
        <Card className="!py-3">
          <div className="flex items-center justify-between">
            <label htmlFor="serve-size" className="section-title">
              Drink size
            </label>
            <span className="text-[26px] leading-none font-extrabold tracking-tight tabular-nums">
              {formatMl(targetMl)}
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
            className="mt-1 h-8 w-full cursor-pointer accent-sky-400"
          />
          <div className="flex h-6 items-center justify-between text-[11px] font-semibold text-text-muted">
            <span>{formatMl(range.min)} mL</span>
            {targetMl === range.initial ? (
              <span>Default size</span>
            ) : (
              <button
                type="button"
                onClick={() => setChosenMl(null)}
                className="rounded-full bg-sky-400/10 px-3 py-1 font-bold text-sky-300 transition active:scale-95"
              >
                {percent}% · Reset to {formatMl(range.initial)} mL
              </button>
            )}
            <span>{range.max} mL</span>
          </div>
        </Card>

        {/* Ingredients */}
        <Card className="!py-3">
          <div className="flex items-center justify-between">
            <h2 className="section-title">Ingredients</h2>
            {alcoholMl > 0 && (
              <span className="text-[11px] font-semibold text-text-muted">
                Alcohol: {formatMl(alcoholMl)} mL
              </span>
            )}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2">
            {scaled.map((row) => {
              const ing = ingredientMap.get(row.ingredientId);
              return (
                <div key={row.ingredientId} className="flex min-w-0 items-center gap-2.5">
                  <IngredientPhoto ingredient={ing} className="h-9 w-9 shrink-0" />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-[13px] font-semibold">
                      {ing?.name ?? row.ingredientId}
                    </span>
                    <span className="block text-[13px] font-bold text-sky-300 tabular-nums">
                      {formatMl(row.ml)} mL
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Pre-pour validation */}
        {plan.missing.length > 0 && (
          <IssueRow
            text={`Ingredients no longer assigned: ${plan.missing
              .map((id) => ingredientMap.get(id)?.name ?? id)
              .join(', ')}.`}
            actionLabel="Go to Shelves"
            onAction={guest ? undefined : () => goTab('shelves')}
          />
        )}
        {shortages.length > 0 && (
          <IssueRow
            text={`Not enough left: ${shortages
              .map(
                (s) =>
                  `${ingredientMap.get(s.pump.ingredientId ?? '')?.name ?? `Pump ${s.pump.pumpNo}`} has about ${Math.round(s.remainingMl)} mL, this drink needs ${formatMl(s.neededMl)} mL`,
              )
              .join('; ')}. Choose a smaller size or change the bottle.`}
            actionLabel="Shelves"
            onAction={guest ? undefined : () => goTab('shelves')}
          />
        )}
        {plan.uncalibrated.length > 0 && (
          <IssueRow
            text={`Pump ${plan.uncalibrated.join(', ')} need${plan.uncalibrated.length === 1 ? 's' : ''} calibration.`}
            actionLabel="Calibration"
            onAction={guest ? undefined : () => openSettings('calibration')}
          />
        )}

        <div className="action-bar">
          {connected ? (
            <button
              type="button"
              onClick={startPour}
              disabled={!canPour}
              className="btn-primary h-13 w-full text-[16px]"
            >
              <Play className="h-5 w-5" fill="currentColor" />{' '}
              {shortages.length > 0 ? 'Pour anyway' : 'Start Pour'} · {formatMl(targetMl)} mL
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openSettings('bluetooth')}
              className="btn-primary h-13 w-full text-[16px]"
            >
              <Bluetooth className="h-5 w-5" /> Connect machine to pour
            </button>
          )}
          <p className="mt-1.5 text-center text-[11px] text-text-muted">
            Use an empty glass bigger than {formatMl(targetMl)} mL
            {plan.items.length > 0 && ` · about ${Math.ceil(plan.durationMs / 1000)} s`}
          </p>
        </div>
      </div>
    );
  }

  /* ---------------------------- gallery view ---------------------------- */
  const isFavourite = (r: Recipe) => data.favourites.includes(r.id);
  // The big card never puts a non-favourite above the favourites.
  const favouritesShown = filtered.some(isFavourite);
  const hero = filtered.find((r) => r.image && (!favouritesShown || isFavourite(r)));
  const rest = hero ? filtered.filter((r) => r.id !== hero.id) : filtered;

  return (
    <div className="animate-rise space-y-3 pb-2">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search drinks..."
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
        <div className="w-[146px] shrink-0">
          <FilterSelect
            label="Star rating or my recipes"
            active={starFilter !== '0'}
            value={starFilter}
            onChange={setStarFilter}
            options={STAR_FILTERS}
          />
        </div>
      </div>

      <div role="group" aria-label="Kind of drink" className="flex gap-1 rounded-2xl border border-outline bg-surface p-1">
        {kinds.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => setKind(k.id)}
            disabled={k.count === 0}
            aria-pressed={activeKind === k.id}
            className={cn(
              'segment !px-1',
              activeKind === k.id ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text',
            )}
          >
            {k.label} <span className="text-[11px] opacity-75">{k.count}</span>
          </button>
        ))}
      </div>

      {activeKind === 'cocktail' && (
        <FilterSelect
          label="Alcohol"
          active={activeAlcohol !== ''}
          value={activeAlcohol}
          onChange={setAlcohol}
          options={[{ value: '', label: 'All alcohol' }]}
          groups={[
            { label: 'One alcohol', options: alcohols.single.map(toOption) },
            { label: 'Mixed', options: alcohols.mixed.map(toOption) },
          ]}
        />
      )}

      {available.length === 0 ? (
        <EmptyDrinks onGoShelves={guest ? undefined : () => goTab('shelves')} hasAnyAssignment={data.pumps.some((p) => p.ingredientId)} />
      ) : filtered.length === 0 ? (
        <Card className="py-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] text-text-muted">
            <Search className="h-5 w-5" />
          </div>
          <p className="mt-3 text-[14px] font-bold">
            {noneOfMine
              ? myIds.size === 0
                ? 'You have no recipes yet'
                : 'None of your recipes can be poured now'
              : query.trim()
                ? `No drinks match “${query.trim()}”`
                : 'No drinks match these filters'}
          </p>
          <p className="mx-auto mt-1 max-w-[280px] text-[12px] leading-snug text-text-muted">
            {noneOfMine ? (
              myIds.size === 0 ? (
                'Recipes you create or edit in Make Recipe show here.'
              ) : (
                'A recipe shows here when all its ingredients are on your shelves.'
              )
            ) : (
              <>
                Filters and search only look inside the {available.length} drink
                {available.length === 1 ? '' : 's'} you can pour right now with the ingredients on
                your shelves.
              </>
            )}
          </p>
          {noneOfMine && !guest && (
            <button
              type="button"
              onClick={() => goTab(myIds.size === 0 ? 'recipes' : 'shelves')}
              className="btn-primary mx-auto mt-4 h-11 px-6 text-[13px]"
            >
              {myIds.size === 0 ? 'Make a recipe' : 'Go to Shelves'} <ArrowRight className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setKind('all');
              setAlcohol('');
              setStarFilter('0');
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
                  {favouritesShown ? (
                    <>
                      <Heart className="h-3 w-3 fill-current" /> Your favourite
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3 w-3" /> Ready to pour
                    </>
                  )}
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
                disabled={guest}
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
                        disabled={guest}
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

interface FilterOption {
  value: string;
  label: string;
  disabled?: boolean;
}

const renderOption = (o: FilterOption) => (
  <option key={o.value} value={o.value} disabled={o.disabled} className="bg-surface text-text">
    {o.label}
  </option>
);

/** Dropdown filter, highlighted while it narrows the list. */
function FilterSelect({
  label,
  active,
  value,
  onChange,
  options,
  groups = [],
}: {
  label: string;
  active: boolean;
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  groups?: Array<{ label: string; options: FilterOption[] }>;
}) {
  return (
    <div className="relative min-w-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className={cn(
          'h-12 w-full appearance-none truncate rounded-2xl border bg-[color:var(--input-bg)] pr-9 pl-4 text-[13px] font-bold outline-none focus:border-sky-400',
          active ? 'border-sky-400/70 text-sky-400' : 'border-outline text-text',
        )}
      >
        {options.map(renderOption)}
        {groups
          .filter((g) => g.options.length > 0)
          .map((g) => (
            <optgroup key={g.label} label={g.label} className="bg-surface text-text">
              {g.options.map(renderOption)}
            </optgroup>
          ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-text-muted"
      />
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
  /** Left out for guests, who cannot open Shelves. */
  onGoShelves?: () => void;
  hasAnyAssignment: boolean;
}) {
  return (
    <Card className="!p-7 text-center">
      <div className="relative mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-sky-400/20 to-sky-400/[0.03] ring-1 ring-sky-400/25 ring-inset">
        <Sparkles className="h-8 w-8 text-sky-400" strokeWidth={1.6} />
      </div>
      <p className="mt-4 text-[17px] font-extrabold tracking-tight">No drinks available yet</p>
      <p className="mx-auto mt-1.5 max-w-[270px] text-[13px] leading-relaxed text-text-muted">
        {!onGoShelves
          ? 'Ask the host to set up the machine.'
          : hasAnyAssignment
            ? 'Assign the remaining ingredients in Shelves to discover drinks you can make.'
            : 'Assign ingredients in Shelves to discover available drinks.'}
      </p>
      {onGoShelves && (
        <button type="button" onClick={onGoShelves} className="btn-primary mx-auto mt-5 h-11 px-6 text-[13px]">
          Go to Shelves <ArrowRight className="h-4 w-4" />
        </button>
      )}
    </Card>
  );
}
