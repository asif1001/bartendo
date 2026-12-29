import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Image as ImageIcon,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../AppContext';
import type { Ingredient, Recipe, RecipeCategory, RecipeIngredient } from '../types/models';
import {
  MAX_POUR_ML,
  MAX_RECIPE_INGREDIENTS,
  MIN_RECIPE_INGREDIENTS,
  normalizeName,
  withTotals,
} from '../types/models';
import { Photo, IngredientPhoto } from '../components/Photo';
import { compressImageFile } from '../utils/image';
import { sortForMenu } from '../services/matching';
import { generateRecipeDraft } from '../services/ai';
import { isLocalPhoto } from '../services/photoSync';
import { StarInput, Stars } from '../components/Stars';
import { cn, formatMl } from '../utils/format';

type Screen = 'editor' | 'search' | 'ingredient' | 'list';

const INGREDIENT_COLOURS = ['#f97316', '#84cc16', '#eab308', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#d97706', '#14b8a6'];

function blankIngredient(): Ingredient {
  return {
    id: '',
    name: '',
    normalizedName: '',
    category: 'other',
    isAlcoholic: false,
    colour: INGREDIENT_COLOURS[Math.floor(Math.random() * INGREDIENT_COLOURS.length)],
    source: 'personal',
    isActive: true,
    defaultMl: 40,
  };
}

export function MakeRecipePage() {
  const { data, notify, goTab, recipeToEdit, clearRecipeToEdit } = useApp();
  const [screen, setScreen] = useState<Screen>('editor');
  const [editingId, setEditingId] = useState<string | null>(null);
  /** Editing was started from a drink's page, so finishing returns to Make Drink. */
  const [fromDrink, setFromDrink] = useState(false);
  const [listTab, setListTab] = useState<'all' | 'mine'>('all');
  const [listQuery, setListQuery] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<RecipeCategory>('mocktail');
  const [description, setDescription] = useState('');
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [rows, setRows] = useState<RecipeIngredient[]>([]);
  const [coverImage, setCoverImage] = useState<string | undefined>(undefined);
  const [coverDataUrl, setCoverDataUrl] = useState<string | undefined>(undefined);
  const [aiBusy, setAiBusy] = useState(false);
  const [sharePrompt, setSharePrompt] = useState<Recipe | null>(null);
  const [sharing, setSharing] = useState(false);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  // ingredient search / editor
  const [ingQuery, setIngQuery] = useState('');
  const [ingDraft, setIngDraft] = useState<Ingredient>(blankIngredient);
  /** Answer to "Is this alcohol?"; undefined = not answered yet. */
  const [ingAlcohol, setIngAlcohol] = useState<boolean | undefined>(undefined);
  const [ingImageDataUrl, setIngImageDataUrl] = useState<string | undefined>(undefined);
  const ingFileRef = useRef<HTMLInputElement | null>(null);
  const ingCameraRef = useRef<HTMLInputElement | null>(null);

  const ingredientMap = useMemo(
    () => new Map(data.allIngredients.map((i) => [i.id, i])),
    [data.allIngredients],
  );

  const resetEditor = () => {
    setEditingId(null);
    setFromDrink(false);
    setName('');
    setCategory('mocktail');
    setDescription('');
    setRating(undefined);
    setRows([]);
    setCoverImage(undefined);
    setCoverDataUrl(undefined);
  };

  const loadRecipe = (recipe: Recipe) => {
    setEditingId(recipe.id);
    setName(recipe.name);
    setCategory(recipe.category);
    setDescription(recipe.description);
    setRating(recipe.rating ?? undefined);
    setRows(recipe.ingredients.map((r) => ({ ...r })));
    setCoverImage(recipe.image);
    setCoverDataUrl(undefined);
    setScreen('editor');
  };

  useEffect(() => {
    if (!recipeToEdit) return;
    clearRecipeToEdit();
    const recipe = data.allRecipes.find((r) => r.id === recipeToEdit);
    if (!recipe) return;
    loadRecipe(recipe);
    setFromDrink(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipeToEdit]);

  // The list and each recipe open at the top; picking an ingredient keeps the place.
  const inList = screen === 'list';
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [inList, editingId]);

  /** Leave the editor for the place the drink was opened from. */
  const closeEditor = () => {
    const toDrinks = fromDrink;
    resetEditor();
    if (toDrinks) goTab('make');
    else setScreen('list');
  };

  const isEdited = (id: string) => data.personalRecipes.some((r) => r.id === id);

  /** Drops the user's copy; the shared drink shows again. Returns false if cancelled. */
  const resetToOriginal = (id: string): boolean => {
    const original = data.originalRecipe(id);
    if (!original) return false;
    if (!window.confirm(`Reset to the original ${original.name}? Your changes to this drink, including your photo, will be removed.`)) return false;
    data.deleteRecipe(id);
    notify('success', `${original.name} is back to the original recipe.`);
    return true;
  };

  const totalMl = useMemo(() => withTotals({ ingredients: rows }).totalMl, [rows]);
  const overCapacity = totalMl > MAX_POUR_ML;

  const setRow = (ingredientId: string, raw: string) => {
    const value = raw === '' ? 0 : Number(raw);
    setRows((prev) =>
      prev.map((r) =>
        r.ingredientId === ingredientId
          ? { ...r, ml: Number.isFinite(value) ? Math.max(0, value) : 0 }
          : r,
      ),
    );
  };

  const removeRow = (ingredientId: string) =>
    setRows((prev) => prev.filter((r) => r.ingredientId !== ingredientId));

  const addIngredientToRecipe = (ing: Ingredient) => {
    if (rows.length >= MAX_RECIPE_INGREDIENTS) {
      notify('error', `A recipe can have at most ${MAX_RECIPE_INGREDIENTS} ingredients.`);
      return;
    }
    if (rows.some((r) => r.ingredientId === ing.id)) {
      notify('info', `${ing.name} is already in this recipe.`);
      return;
    }
    if (ing.isAlcoholic) setCategory('cocktail');
    setRows((prev) => [
      ...prev,
      {
        ingredientId: ing.id,
        ml: ing.defaultMl,
      },
    ]);
    setScreen('editor');
    notify('success', `${ing.name} added to the recipe.`);
  };

  const validate = (): string | null => {
    if (!name.trim()) return 'Recipe name is required.';
    if (rows.length < MIN_RECIPE_INGREDIENTS)
      return `Add at least ${MIN_RECIPE_INGREDIENTS} ingredients.`;
    if (rows.length > MAX_RECIPE_INGREDIENTS)
      return `Maximum ${MAX_RECIPE_INGREDIENTS} ingredients allowed.`;
    if (new Set(rows.map((r) => r.ingredientId)).size !== rows.length)
      return 'Duplicate ingredients are not allowed.';
    for (const row of rows) {
      if (!Number.isFinite(row.ml) || row.ml <= 0) {
        return `Enter a positive amount for ${ingredientMap.get(row.ingredientId)?.name ?? 'every ingredient'}.`;
      }
    }
    const alcohol = rows.map((r) => ingredientMap.get(r.ingredientId)).find((i) => i?.isAlcoholic);
    if (category === 'mocktail' && alcohol)
      return `A mocktail has no alcohol. Choose Cocktail or remove ${alcohol.name}.`;
    if (overCapacity) return `Total exceeds the ${MAX_POUR_ML} mL maximum.`;
    return null;
  };

  const saveRecipe = async () => {
    const error = validate();
    if (error) {
      notify('error', error);
      return;
    }
    const existing = editingId ? data.personalRecipes.find((r) => r.id === editingId) : undefined;
    const original = editingId ? data.originalRecipe(editingId) : undefined;
    const id = editingId ?? `personal-${Date.now()}`;
    const record: Recipe = withTotals({
      id,
      name: name.trim().slice(0, 60),
      category,
      description: description.trim().slice(0, 160),
      source: 'personal',
      image: coverImage,
      ingredients: rows,
      isActive: true,
      version: 1,
      rating,
      sourceRecipeId: (existing ?? original)?.sourceRecipeId,
      shared: existing?.shared,
      sharedId: existing?.sharedId,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const saved = await data.saveRecipe(record, coverDataUrl);
    notify(
      'success',
      original
        ? `${record.name} updated for you.`
        : `${record.name} saved. It appears in Make Drink when all ingredients are assigned.`,
    );
    if (data.cloudEnabled && isLocalPhoto(saved.image)) {
      notify('info', 'The photo could not be uploaded, so for now it shows on this device only.');
    }
    if (editingId) {
      closeEditor();
      return;
    }
    resetEditor();
    if (data.cloudEnabled && !saved.shared) setSharePrompt(saved);
  };

  const runAiDraft = async () => {
    const ai = data.preferences.ai;
    if (!ai.createRecipes) {
      notify('info', 'AI recipe creation is turned off in Settings → AI API.');
      return;
    }
    if (!ai.apiKey.trim()) {
      notify('error', 'Add an AI API key in Settings → AI API first.');
      return;
    }
    setAiBusy(true);
    try {
      const draft = await generateRecipeDraft(ai, data.allIngredients, 'cocktail or mocktail');
      setEditingId(null);
      setFromDrink(false);
      setName(draft.name);
      setCategory(draft.category);
      setDescription(draft.description);
      setRating(undefined);
      setRows(draft.ingredients);
      setCoverImage(undefined);
      setCoverDataUrl(undefined);
      notify('info', 'AI draft loaded — review the ingredients and tap Save Recipe.');
    } catch (e) {
      notify('error', e instanceof Error ? e.message : 'AI generation failed.');
    } finally {
      setAiBusy(false);
    }
  };

  /* ============================== ingredient search ====================== */
  if (screen === 'search') {
    const q = normalizeName(ingQuery);
    const matches = data.allIngredients
      .filter((i) => !q || i.normalizedName.includes(q) || normalizeName(i.name).includes(q))
      .sort((a, b) => {
        // exact / prefix matches first
        const ap = q && a.normalizedName.startsWith(q) ? 0 : 1;
        const bp = q && b.normalizedName.startsWith(q) ? 0 : 1;
        return ap - bp || a.name.localeCompare(b.name);
      });
    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setScreen('editor')}
            aria-label="Back to recipe"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Add ingredient</h1>
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-semibold">Search ingredient name</p>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input
              value={ingQuery}
              onChange={(e) => setIngQuery(e.target.value)}
              placeholder="e.g. Lime"
              aria-label="Search ingredient name"
              className="input pr-10 pl-11"
            />
            {ingQuery && (
              <button
                type="button"
                onClick={() => setIngQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full bg-surface-2 p-1 text-text-muted"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div>
          <h2 className="mb-2 text-[15px] font-bold">Suggested matches</h2>
          <div className="space-y-2">
            {matches.map((ing) => {
              const used = rows.some((r) => r.ingredientId === ing.id);
              return (
                <div
                  key={ing.id}
                  className="flex items-center gap-2 rounded-2xl border border-outline-soft bg-surface p-2"
                >
                  <button
                    type="button"
                    disabled={used}
                    onClick={() => addIngredientToRecipe(ing)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-0.5 text-left transition active:scale-[0.99] disabled:opacity-50"
                  >
                    <IngredientPhoto ingredient={ing} className="h-14 w-14 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold">{ing.name}</span>
                      <span className="block text-[11px] text-text-muted">
                        {ing.category}
                        {ing.source === 'personal' ? ' · personal' : ''}
                        {used ? ' · already added' : ''}
                      </span>
                    </span>
                    {used ? (
                      <Check className="h-4 w-4 shrink-0 text-sky-400" />
                    ) : (
                      <Plus className="h-4 w-4 shrink-0 text-text-muted" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIngDraft({ ...ing });
                      setIngAlcohol(ing.isAlcoholic);
                      setIngImageDataUrl(undefined);
                      setScreen('ingredient');
                    }}
                    aria-label={`Edit ${ing.name} photo or amounts`}
                    title="Change photo / amounts"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface-2 text-sky-300 transition active:scale-90"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {matches.length === 0 && (
              <p className="rounded-2xl border border-outline-soft bg-surface p-4 text-center text-[13px] text-text-muted">
                No existing ingredient matches “{ingQuery}”. Create it below.
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            const draft = blankIngredient();
            if (ingQuery.trim()) draft.name = ingQuery.trim();
            setIngDraft(draft);
            setIngAlcohol(undefined);
            setIngImageDataUrl(undefined);
            setScreen('ingredient');
          }}
          className="btn-secondary h-12 w-full text-[14px]"
        >
          <Plus className="h-4 w-4 text-sky-400" />
          {ingQuery.trim() ? `Create new ingredient “${ingQuery.trim().slice(0, 24)}”` : 'Create new ingredient'}
        </button>
      </div>
    );
  }

  /* ============================== ingredient edit ======================== */
  if (screen === 'ingredient') {
    const isExisting = ingDraft.id !== '';
    // New: only a cocktail can need alcohol. Existing: own ingredients can be corrected.
    const askAlcohol = isExisting
      ? !data.defaultIngredients.some((i) => i.id === ingDraft.id)
      : category === 'cocktail';
    const preview: Ingredient = {
      ...ingDraft,
      name: ingDraft.name || 'New ingredient',
      image: ingImageDataUrl ?? ingDraft.image,
    };
    const pickIngImage = (file: File | undefined) => {
      if (!file) return;
      compressImageFile(file, 400, 0.75)
        .then((url) => setIngImageDataUrl(url))
        .catch(() => notify('error', 'Could not process that photo.'));
    };
    const saveIngredient = async () => {
      const clean = ingDraft.name.trim().replace(/\s+/g, ' ');
      if (!clean) {
        notify('error', 'Ingredient name is required.');
        return;
      }
      const normalized = normalizeName(clean);
      const duplicate = data.allIngredients.find(
        (i) => i.id !== ingDraft.id && i.normalizedName === normalized,
      );
      if (duplicate) {
        notify('error', `“${duplicate.name}” already exists — reuse it instead of creating a duplicate.`);
        return;
      }
      if (!Number.isFinite(ingDraft.defaultMl) || ingDraft.defaultMl <= 0) {
        notify('error', 'Enter a positive amount.');
        return;
      }
      if (askAlcohol && ingAlcohol === undefined) {
        notify('error', `Choose whether ${clean} is alcohol.`);
        return;
      }
      const isAlcoholic = askAlcohol ? ingAlcohol === true : ingDraft.isAlcoholic;
      const slug = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'ingredient';
      const id =
        ingDraft.id ||
        (data.allIngredients.some((i) => i.id === `personal-${slug}`)
          ? `personal-${slug}-${Date.now().toString(36)}`
          : `personal-${slug}`);
      const saved: Ingredient = {
        ...ingDraft,
        id,
        name: clean,
        normalizedName: normalized,
        isAlcoholic,
        category:
          isAlcoholic === ingDraft.isAlcoholic ? ingDraft.category : isAlcoholic ? 'spirit' : 'other',
        source: 'personal',
        isActive: true,
      };
      await data.saveIngredient(saved, ingImageDataUrl);
      notify('success', `${clean} saved to your personal ingredients.`);
      setIngDraft(blankIngredient());
      setIngImageDataUrl(undefined);
      setScreen('search');
    };
    const removeIngredient = () => {
      data.deleteIngredient(ingDraft.id);
      setRows((prev) => prev.filter((r) => r.ingredientId !== ingDraft.id));
      notify('info', `${ingDraft.name} removed from your personal ingredients.`);
      setIngDraft(blankIngredient());
      setScreen('search');
    };
    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setScreen('search')}
            aria-label="Back to ingredient search"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">
            {isExisting ? 'Edit ingredient' : 'Add ingredient'}
          </h1>
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-semibold">Ingredient name</p>
          <input
            value={ingDraft.name}
            onChange={(e) => setIngDraft((prev) => ({ ...prev, name: e.target.value.slice(0, 40) }))}
            placeholder="e.g. Lime juice"
            className="h-12 w-full rounded-xl border border-outline bg-surface px-4 text-[15px] outline-none focus:border-sky-400/60"
          />
        </div>

        {askAlcohol && (
          <div>
            <p id="is-alcohol" className="mb-1.5 text-[13px] font-semibold">Is this alcohol?</p>
            <div role="group" aria-labelledby="is-alcohol" className="flex gap-1 rounded-2xl border border-outline bg-surface p-1">
              {[true, false].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  onClick={() => setIngAlcohol(value)}
                  aria-pressed={ingAlcohol === value}
                  className={cn(
                    'segment',
                    ingAlcohol === value ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text',
                  )}
                >
                  {value ? 'Yes, alcohol' : 'No'}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-text-muted">
              Alcohol gets its own name in the Make Drink filter.
            </p>
          </div>
        )}

        <div className="flex gap-3">
          <div className="h-32 w-32 shrink-0 overflow-hidden rounded-2xl border border-outline-soft">
            <Photo src={preview.image} alt={preview.name} className="h-full w-full" tint={preview.colour} />
          </div>
          <div className="flex flex-1 flex-col justify-center gap-2">
            <button type="button" onClick={() => ingCameraRef.current?.click()} className="btn-secondary h-11 text-[12px]">
              <Camera className="h-4 w-4 text-sky-400" /> Take photo
            </button>
            <button type="button" onClick={() => ingFileRef.current?.click()} className="btn-secondary h-11 text-[12px]">
              <ImageIcon className="h-4 w-4 text-sky-400" /> Choose photo
            </button>
          </div>
        </div>
        <input
          ref={ingCameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            pickIngImage(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={ingFileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            pickIngImage(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <div>
          <h2 className="mb-2 text-[15px] font-bold">Suggested amount</h2>
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[14px] font-semibold">Added to a recipe as</span>
              <div className="flex w-40 items-center rounded-xl border border-outline bg-surface px-3">
                <input
                  type="number"
                  min={1}
                  value={ingDraft.defaultMl || ''}
                  onChange={(e) =>
                    setIngDraft((prev) => ({
                      ...prev,
                      defaultMl: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    }))
                  }
                  aria-label="Suggested amount in mL"
                  className="h-11 min-w-0 flex-1 bg-transparent text-[15px] font-bold outline-none"
                />
                <span className="text-[12px] font-bold text-text-muted">mL</span>
              </div>
            </div>
          </div>
        </div>

        <button type="button" onClick={() => void saveIngredient()} className="btn-primary h-13 w-full py-3 text-[15px]">
          <Save className="h-4 w-4" /> Save changes
        </button>
        {isExisting && ingDraft.source === 'personal' && (
          <button type="button" onClick={removeIngredient} className="btn-danger h-12 w-full text-[14px]">
            <Trash2 className="h-4 w-4" /> Remove ingredient
          </button>
        )}
        {isExisting && ingDraft.source === 'default' && (
          <p className="text-center text-[11px] leading-relaxed text-text-muted">
            Default ingredient — saving stores your changes (photo / amounts) as your personal copy;
            the shared default stays untouched.
          </p>
        )}
      </div>
    );
  }

  /* ================================ my recipes list ====================== */
  if (screen === 'list') {
    const q = normalizeName(listQuery);
    const source = listTab === 'all' ? sortForMenu(data.allRecipes, data.favourites) : data.personalRecipes;
    const shown = source.filter(
      (r) =>
        !q ||
        normalizeName(r.name).includes(q) ||
        r.ingredients.some((i) => normalizeName(ingredientMap.get(i.ingredientId)?.name ?? '').includes(q)),
    );
    return (
      <div className="animate-rise space-y-4 pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setScreen('editor')}
            aria-label="Back to Make Recipe"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-outline bg-surface transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-tight">Edit a drink</h1>
        </div>
        <div className="flex gap-1 rounded-2xl border border-outline bg-surface p-1">
          {(
            [
              ['all', `All drinks (${data.allRecipes.length})`],
              ['mine', `My recipes (${data.personalRecipes.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setListTab(id)}
              aria-pressed={listTab === id}
              className={cn('segment', listTab === id ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text')}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          value={listQuery}
          onChange={(e) => setListQuery(e.target.value)}
          type="search"
          placeholder="Search by drink or ingredient"
          aria-label="Search drinks to edit"
          className="input px-4 text-[14px]"
        />
        {listTab === 'all' && (
          <p className="px-1 text-[12px] text-text-muted">
            Tap a drink to change its recipe. Your changes are only for you.
          </p>
        )}
        {source.length > 0 && shown.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-text-muted">No drinks match “{listQuery.trim()}”.</p>
        ) : listTab === 'all' ? (
          <div className="space-y-2">
            {shown.map((recipe) => (
              <button
                key={recipe.id}
                type="button"
                onClick={() => loadRecipe(recipe)}
                aria-label={`Edit ${recipe.name}`}
                className="flex w-full items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-2.5 text-left transition active:scale-[0.99]"
              >
                <Photo src={recipe.image} alt="" className="h-12 w-12 shrink-0 rounded-xl" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-bold">{recipe.name}</span>
                  <span className="block truncate text-[11px] text-text-muted">
                    {recipe.ingredients
                      .map((i) => `${ingredientMap.get(i.ingredientId)?.name ?? i.ingredientId} ${formatMl(i.ml)}`)
                      .join(' · ')}
                  </span>
                </span>
                {isEdited(recipe.id) && (
                  <span className="shrink-0 rounded-full bg-sky-400/10 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                    {data.originalRecipe(recipe.id) ? 'Edited' : 'Mine'}
                  </span>
                )}
                <Pencil className="h-4 w-4 shrink-0 text-sky-300" />
              </button>
            ))}
          </div>
        ) : data.personalRecipes.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-outline bg-surface/60 p-8 text-center">
            <p className="text-[14px] font-bold">No personal recipes yet</p>
            <p className="mt-1 text-[12px] text-text-muted">Create one with the recipe builder, or edit any drink under All drinks.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {shown.map((recipe) => (
              <div key={recipe.id} className="flex items-center gap-3 rounded-2xl border border-outline-soft bg-surface p-2.5">
                <Photo src={recipe.image} alt={recipe.name} className="h-14 w-14 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold">{recipe.name}</p>
                  <p className="text-[11px] text-text-muted">
                    {recipe.category} · {recipe.ingredients.length} ingredients · {formatMl(recipe.totalMl)} mL
                  </p>
                  <Stars rating={recipe.rating} className="mt-0.5 text-[11px]" />
                </div>
                {recipe.shared ? (
                  <span
                    title="Shared with the community"
                    aria-label="Shared with the community"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-400/10 text-sky-300"
                  >
                    <Check className="h-4 w-4" />
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={sharing}
                    onClick={async () => {
                      setSharing(true);
                      const res = await data.shareRecipe(recipe);
                      setSharing(false);
                      if (res.ok) notify('success', `${recipe.name} shared with the community.`);
                      else notify('error', res.error ?? 'Could not share the recipe.');
                    }}
                    aria-label={`Share ${recipe.name} with the community`}
                    title="Share with the community"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-outline bg-surface-2 text-sky-300 disabled:opacity-40"
                  >
                    <Share2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => loadRecipe(recipe)}
                  aria-label={`Edit ${recipe.name}`}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-outline bg-surface-2 text-sky-300"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (data.originalRecipe(recipe.id)) {
                      resetToOriginal(recipe.id);
                      return;
                    }
                    data.deleteRecipe(recipe.id);
                    notify('info', `${recipe.name} deleted.`);
                  }}
                  aria-label={data.originalRecipe(recipe.id) ? `Reset ${recipe.name} to original` : `Delete ${recipe.name}`}
                  title={data.originalRecipe(recipe.id) ? 'Reset to original' : 'Delete'}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300"
                >
                  {data.originalRecipe(recipe.id) ? <RotateCcw className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
                </button>
              </div>
            ))}
          </div>
        )}
        {listTab === 'mine' &&
          data.personalRecipes.length > 0 &&
          (confirmDeleteAll ? (
            <div className="space-y-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4">
              <p className="text-[13px] font-semibold">
                Delete all {data.personalRecipes.length} of your recipes, including their photos and any
                copies you shared? Drinks you edited go back to the original. This can’t be undone.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={() => setConfirmDeleteAll(false)}
                  className="btn-secondary h-11 text-[13px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingAll}
                  onClick={async () => {
                    setDeletingAll(true);
                    const complete = await data.deleteAllRecipes();
                    setDeletingAll(false);
                    setConfirmDeleteAll(false);
                    resetEditor();
                    if (complete) notify('success', 'All your recipes were deleted.');
                    else notify('error', 'Your recipes were deleted, but a shared copy could not be removed.');
                  }}
                  className="btn-danger-solid h-11 text-[13px]"
                >
                  {deletingAll ? 'Deleting…' : 'Delete all'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              className="btn-danger h-12 w-full text-[14px]"
            >
              <Trash2 className="h-4 w-4" /> Delete all my recipes
            </button>
          ))}
      </div>
    );
  }

  /* ================================== editor ============================= */
  const ai = data.preferences.ai;
  return (
    <div className="animate-rise space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title">
          {editingId ? 'Edit Recipe' : 'Make Recipe'}
        </h1>
        <button
          type="button"
          onClick={() => (editingId ? closeEditor() : setScreen('list'))}
          className="flex h-10 items-center gap-1.5 rounded-xl border border-outline bg-surface px-3 text-[12px] font-bold text-text-muted transition active:scale-95"
        >
          {editingId ? (
            <>
              <X className="h-4 w-4" /> Cancel
            </>
          ) : (
            <>
              <Pencil className="h-4 w-4" /> Edit a drink
            </>
          )}
        </button>
      </div>

      {editingId && data.originalRecipe(editingId) && (
        <div className="flex items-center gap-3 rounded-2xl border border-sky-400/30 bg-sky-400/5 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-[12px] leading-snug text-text-muted">
            Your changes are only for you. Other users keep the original recipe.
          </p>
          {isEdited(editingId) && (
            <button
              type="button"
              onClick={() => {
                if (resetToOriginal(editingId)) closeEditor();
              }}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-400/10 px-3 py-1.5 text-[12px] font-bold text-sky-300 transition active:scale-95"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset to original
            </button>
          )}
        </div>
      )}

      <div>
        <label className="mb-1.5 block text-[13px] font-semibold" htmlFor="recipe-name">
          Recipe name
        </label>
        <input
          id="recipe-name"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 60))}
          placeholder="Tropical Sunset"
          className="input px-4"
        />
      </div>

      <div className="flex gap-2 rounded-2xl border border-outline bg-surface p-1">
        {(['cocktail', 'mocktail'] as const).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCategory(c)}
            className={cn(
              'segment capitalize',
              category === c ? 'bg-sky-400 text-[#04241a] shadow' : 'text-text-muted hover:text-text',
            )}
          >
            {c}
          </button>
        ))}
      </div>

      <div>
        <label className="mb-1.5 block text-[13px] font-semibold" htmlFor="recipe-desc">
          Description
        </label>
        <input
          id="recipe-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value.slice(0, 160))}
          placeholder="A bright citrus blend."
          className="input px-4 text-[14px]"
        />
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => coverInputRef.current?.click()}
          className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-dashed border-outline"
        >
          <Photo src={coverImage} alt="Recipe cover" className="h-full w-full" fallbackIcon="camera" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold">Cover photo <span className="font-normal text-text-muted">(optional)</span></p>
          <p className="text-[11px] text-text-muted">Tap to upload — compressed automatically, max 800 px.</p>
        </div>
        {coverImage && (
          <button
            type="button"
            onClick={() => {
              setCoverImage(undefined);
              setCoverDataUrl(undefined);
            }}
            className="text-[11px] font-bold text-rose-300"
          >
            Remove
          </button>
        )}
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            compressImageFile(file, 800, 0.78)
              .then((url) => {
                setCoverDataUrl(url);
                setCoverImage(url);
              })
              .catch(() => notify('error', 'Could not process that image.'));
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold">
          Star rating <span className="font-normal text-text-muted">(optional)</span>
        </span>
        <StarInput value={rating} onChange={setRating} />
      </div>

      {/* Ingredients table */}
      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-[16px] font-extrabold">Ingredients</h2>
          <span className="text-[12px] font-semibold text-text-muted">
            {rows.length} of {MAX_RECIPE_INGREDIENTS}
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-outline bg-surface/50 p-5 text-center text-[12px] text-text-muted">
            No ingredients yet — add 2 to 8 ingredients with the amount of each in the default serve.
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-outline-soft bg-surface">
            <div className="grid grid-cols-[1fr_84px_28px] gap-1 border-b border-outline-soft bg-surface-2 px-2.5 py-2 text-[10px] font-bold tracking-wide text-text-muted uppercase">
              <span>Ingredient</span>
              <span className="text-center">Amount (mL)</span>
              <span />
            </div>
            {rows.map((row) => {
              const ing = ingredientMap.get(row.ingredientId);
              return (
                <div
                  key={row.ingredientId}
                  className="grid grid-cols-[1fr_84px_28px] items-center gap-1 border-b border-outline-soft px-2.5 py-2 last:border-b-0"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <IngredientPhoto ingredient={ing} className="h-9 w-9 shrink-0" />
                    <span className="min-w-0 truncate text-[12px] font-semibold">{ing?.name ?? row.ingredientId}</span>
                  </div>
                  <input
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={row.ml || ''}
                    onChange={(e) => setRow(row.ingredientId, e.target.value)}
                    aria-label={`${ing?.name ?? row.ingredientId} mL`}
                    className="h-9 w-full rounded-lg border border-outline bg-surface-2 text-center text-[12px] font-bold outline-none focus:border-sky-400/60"
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(row.ingredientId)}
                    aria-label={`Remove ${ing?.name ?? 'ingredient'}`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            <div className="grid grid-cols-[1fr_84px_28px] gap-1 bg-surface-2 px-2.5 py-2.5 text-[12px] font-extrabold">
              <span>Total</span>
              <span className={cn('text-center', overCapacity ? 'text-rose-400' : 'text-sky-300')}>
                {formatMl(totalMl)}
              </span>
              <span />
            </div>
          </div>
        )}
        <p className={cn('mt-1.5 text-[11px]', overCapacity ? 'font-semibold text-rose-400' : 'text-text-muted')}>
          {overCapacity
            ? `Total exceeds the ${MAX_POUR_ML} mL maximum.`
            : 'The total is the default serve. The slider in Make Drink scales every ingredient from it.'}
        </p>
        <button
          type="button"
          disabled={rows.length >= MAX_RECIPE_INGREDIENTS}
          onClick={() => {
            setIngQuery('');
            setScreen('search');
          }}
          className="mt-2.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-400/5 text-[13px] font-bold text-sky-300 transition active:scale-[0.99] disabled:opacity-40"
        >
          <Plus className="h-4 w-4" /> Add ingredient
        </button>
      </div>

      <div className="space-y-2">
        <button type="button" onClick={() => void saveRecipe()} className="btn-primary h-13 w-full py-3 text-[15px]">
          <Save className="h-4 w-4" /> {editingId ? 'Save changes' : 'Save Recipe'}
        </button>
        {ai.createRecipes && !editingId && (
          <button
            type="button"
            onClick={() => void runAiDraft()}
            disabled={aiBusy}
            className="btn-secondary h-11 w-full text-[12px]"
          >
            <Sparkles className="h-4 w-4 text-sky-400" />
            {aiBusy ? 'Asking the AI…' : 'AI recipe draft (review before saving)'}
          </button>
        )}
      </div>
      <p className="text-center text-[11px] text-text-muted">
        Recipes are saved independently of pump assignments. They appear in Make Drink once every
        required ingredient is assigned in Shelves.
      </p>

      {sharePrompt && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Share recipe with the community"
        >
          <div className="animate-rise w-full max-w-md rounded-3xl border border-[color:var(--border-glass)] bg-[#0c1725] p-5 shadow-2xl">
            <div className="flex items-center gap-3">
              <Photo
                src={sharePrompt.image}
                alt={sharePrompt.name}
                className="h-14 w-14 shrink-0 rounded-xl"
              />
              <div className="min-w-0 flex-1">
                <p className="eyebrow">Community</p>
                <p className="truncate text-[18px] leading-tight font-extrabold">{sharePrompt.name}</p>
                <p className="text-[11px] text-text-muted">
                  {sharePrompt.category} · {sharePrompt.ingredients.length} ingredients · saved to your recipes
                </p>
              </div>
            </div>
            <p className="mt-4 text-[13px] leading-relaxed text-text-muted">
              Share this drink with the community? Other Smart Bartender users will be able to
              discover and pour it when their shelves match — including your photo and exact
              ingredient amounts.
            </p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={sharing}
                onClick={async () => {
                  setSharing(true);
                  const res = await data.shareRecipe(sharePrompt);
                  setSharing(false);
                  setSharePrompt(null);
                  if (res.ok) notify('success', `${sharePrompt.name} shared with the community.`);
                  else notify('error', res.error ?? 'Could not share the recipe.');
                }}
                className="btn-primary h-12 w-full text-[14px]"
              >
                <Share2 className="h-4 w-4" /> {sharing ? 'Sharing…' : 'Share to community'}
              </button>
              <button
                type="button"
                disabled={sharing}
                onClick={() => {
                  setSharePrompt(null);
                  notify('info', 'Kept private — only you can see this recipe.');
                }}
                className="btn-secondary h-11 w-full text-[13px]"
              >
                Keep private
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
