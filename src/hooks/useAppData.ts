import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isFirebaseConfigured } from '../services/firebase';
import {
  deleteUserImage,
  fetchCollection,
  fetchDocument,
  flushQueue,
  removeCommunityRecipe,
  uploadCommunityImage,
  uploadUserImage,
  writeCloud,
} from '../services/cloud';
import { loadJSON, removeKey, saveJSON } from '../services/localStore';
import { buildIngredientList, buildRecipeList, findOriginal, isCurrentCatalogue } from '../services/catalogue';
import {
  CATALOGUE_VERSION,
  RETIRED_INGREDIENTS,
  RETIRED_RECIPE_IDS,
  SEED_INGREDIENTS,
  SEED_RECIPES,
} from '../data/seed';
import { isLocalPhoto, mergeCloudRecords, withDefaultPhotos } from '../services/photoSync';
import type { AppUser } from './useAuth';
import type {
  Ingredient,
  Preferences,
  PreparationRecord,
  Recipe,
} from '../types/models';
import { DEFAULT_PREFERENCES, withTotals } from '../types/models';
import { normalizePumps, type PumpConfig } from '../types/pumps';
import { remainingAfter, type Dispensed } from '../services/bottles';

const DEVICE_ID = 'esp32';
const DEFAULT_INGREDIENTS_KEY = `defaultIngredients:catalogue-${CATALOGUE_VERSION}`;
const DEFAULT_RECIPES_KEY = `defaultRecipes:catalogue-${CATALOGUE_VERSION}`;

export interface AppData {
  ready: boolean;
  defaultIngredients: Ingredient[];
  defaultRecipes: Recipe[];
  personalIngredients: Ingredient[];
  personalRecipes: Recipe[];
  communityRecipes: Recipe[];
  allIngredients: Ingredient[];
  allRecipes: Recipe[];
  favourites: string[];
  pumps: PumpConfig[];
  preferences: Preferences;
  history: PreparationRecord[];
  cloudEnabled: boolean;
  saveRecipe: (recipe: Recipe, imageDataUrl?: string) => Promise<Recipe>;
  originalRecipe: (recipeId: string) => Recipe | undefined;
  deleteRecipe: (recipeId: string) => void;
  /** Delete every personal recipe with its photo and shared copy; false if a shared copy remains. */
  deleteAllRecipes: () => Promise<boolean>;
  /** Share a personal recipe (with its photo) to the community catalogue. */
  shareRecipe: (recipe: Recipe) => Promise<{ ok: boolean; error?: string; sharedId?: string }>;
  toggleFavourite: (recipeId: string) => void;
  saveIngredient: (ingredient: Ingredient, imageDataUrl?: string) => Promise<Ingredient>;
  deleteIngredient: (ingredientId: string) => void;
  updatePump: (pumpNo: number, patch: Partial<Omit<PumpConfig, 'pumpNo'>>) => void;
  /** Subtract liquid that left the bottles from the tracked bottle levels. */
  consumeLiquid: (dispensed: Dispensed[]) => void;
  updatePreferences: (patch: Partial<Preferences>) => void;
  recordHistory: (record: Omit<PreparationRecord, 'id' | 'completedAt'>) => void;
}

const keys = (uid: string) => ({
  recipes: `${uid}:personalRecipes`,
  ingredients: `${uid}:personalIngredients`,
  favourites: `${uid}:favourites`,
  pumps: `${uid}:pumps`,
  prefs: `${uid}:preferences`,
  history: `${uid}:history`,
});

export function useAppData(user: AppUser | null): AppData {
  const uid = user?.uid ?? '';
  const cloudEnabled = Boolean(user && !user.isLocal && isFirebaseConfigured);
  const k = useMemo(() => keys(uid), [uid]);

  const [ready, setReady] = useState(false);
  const [defaultIngredients, setDefaultIngredients] = useState<Ingredient[]>(() =>
    loadJSON(DEFAULT_INGREDIENTS_KEY, SEED_INGREDIENTS),
  );
  const [defaultRecipes, setDefaultRecipes] = useState<Recipe[]>(() =>
    loadJSON(DEFAULT_RECIPES_KEY, SEED_RECIPES),
  );
  const [personalIngredients, setPersonalIngredients] = useState<Ingredient[]>([]);
  const [personalRecipes, setPersonalRecipes] = useState<Recipe[]>([]);
  const [communityRecipes, setCommunityRecipes] = useState<Recipe[]>(() =>
    loadJSON<Recipe[]>('communityRecipes:v1', []).map(withTotals),
  );
  const [favourites, setFavourites] = useState<string[]>([]);
  const [pumps, setPumps] = useState<PumpConfig[]>(() => normalizePumps(null));
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [history, setHistory] = useState<PreparationRecord[]>([]);

  /** Records found in the cloud when this account was merged in this session. */
  const [synced, setSynced] = useState<{
    uid: string;
    recipeIds: Set<string>;
    ingredientIds: Set<string>;
  } | null>(null);
  const personalRecipesRef = useRef(personalRecipes);
  personalRecipesRef.current = personalRecipes;
  const personalIngredientsRef = useRef(personalIngredients);
  personalIngredientsRef.current = personalIngredients;

  const uidRef = useRef(uid);
  uidRef.current = uid;

  /* ---------------------- load local cache / cloud ---------------------- */
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    removeKey('defaultIngredients:v3');
    removeKey('defaultRecipes:v3');
    if (!uid) {
      setReady(true);
      return;
    }
    // 1) instant local cache for this account
    setPersonalIngredients(loadJSON<Ingredient[]>(k.ingredients, []));
    setPersonalRecipes(loadJSON<Recipe[]>(k.recipes, []).map(withTotals));
    setFavourites(loadJSON<string[]>(k.favourites, []));
    setPumps(normalizePumps(loadJSON<Partial<PumpConfig>[]>(k.pumps, [])));
    setPreferences({ ...DEFAULT_PREFERENCES, ...loadJSON<Partial<Preferences>>(k.prefs, {}) });
    setHistory(loadJSON<PreparationRecord[]>(k.history, []));
    setReady(true);

    // 2) offline queue flush + cloud sync in the background
    if (!cloudEnabled) return;
    void (async () => {
      await flushQueue();
      const [cloudIng, cloudRec, cloudFav, cloudPumps, cloudPrefs, cloudHistory, cloudDefaultsIng, cloudDefaultsRec, cloudCommunity] =
        await Promise.all([
          fetchCollection<Ingredient & { ingredientId?: string }>(`users/${uid}/ingredients`),
          fetchCollection<Recipe & { recipeId?: string }>(`users/${uid}/recipes`),
          fetchCollection<{ id: string }>(`users/${uid}/favourites`),
          fetchCollection<PumpConfig & { pumpNumber?: number }>(`users/${uid}/devices/${DEVICE_ID}/pumps`),
          fetchDocument<Partial<Preferences>>(`users/${uid}/preferences/main`),
          fetchCollection<PreparationRecord>(`users/${uid}/history`),
          fetchCollection<Ingredient & { ingredientId?: string; catalogueVersion?: number }>('defaultIngredients'),
          fetchCollection<Recipe & { recipeId?: string; catalogueVersion?: number }>('defaultRecipes'),
          fetchCollection<Recipe & { recipeId?: string }>('communityRecipes'),
        ]);
      if (cancelled || uidRef.current !== uid) return;

      if (cloudCommunity.ok && cloudCommunity.data) {
        const mapped = cloudCommunity.data.map((d) =>
          withTotals({ ...d, id: d.recipeId ?? d.id, source: 'community' as const }),
        );
        setCommunityRecipes(mapped);
        saveJSON('communityRecipes:v1', mapped);
      }

      // Documents from an older catalogue may still be in Firestore; skip them.
      const currentIngredients = (cloudDefaultsIng.data ?? []).filter(isCurrentCatalogue);
      const currentRecipes = (cloudDefaultsRec.data ?? []).filter(isCurrentCatalogue);
      if (currentIngredients.length > 0) {
        const mapped = currentIngredients.map((d) => {
          const id = d.id ?? d.ingredientId ?? '';
          const seeded = SEED_INGREDIENTS.find((s) => s.id === id);
          return { ...d, id, image: d.image ?? seeded?.image };
        });
        setDefaultIngredients(mapped);
        saveJSON(DEFAULT_INGREDIENTS_KEY, mapped);
      }
      if (currentRecipes.length > 0) {
        const mapped = currentRecipes.map((d) => {
          const id = d.id ?? d.recipeId ?? '';
          const seeded = SEED_RECIPES.find((s) => s.id === id);
          return withTotals({ ...d, id, image: d.image ?? seeded?.image });
        });
        setDefaultRecipes(mapped);
        saveJSON(DEFAULT_RECIPES_KEY, mapped);
      }

      if (cloudIng.ok && cloudIng.data) {
        // Cloud is authoritative after login; local-only items are merged in.
        setPersonalIngredients((local) => {
          const cloud = cloudIng.data!.map((i) => ({ ...i, id: i.ingredientId ?? i.id }));
          const merged = mergeCloudRecords<Ingredient>(cloud, local);
          saveJSON(k.ingredients, merged);
          return merged;
        });
      }
      if (cloudRec.ok && cloudRec.data) {
        setPersonalRecipes((local) => {
          const cloud = cloudRec.data!.map((r) => withTotals({ ...r, id: r.recipeId ?? r.id }));
          const merged = mergeCloudRecords<Recipe>(cloud, local);
          saveJSON(k.recipes, merged);
          return merged;
        });
      }
      if (cloudFav.ok && cloudFav.data) {
        setFavourites((local) => {
          const merged = new Set([...local, ...cloudFav.data!.map((f) => f.id)]);
          saveJSON(k.favourites, [...merged]);
          return [...merged];
        });
      }
      if (cloudPumps.ok && cloudPumps.data && cloudPumps.data.length > 0) {
        setPumps((local) => {
          const cloud = normalizePumps(
            cloudPumps.data!.map((p) => ({ ...p, pumpNo: p.pumpNo ?? p.pumpNumber })),
          );
          const merged = cloud.map((c) => {
            const l = local.find((x) => x.pumpNo === c.pumpNo);
            // Prefer local offline calibration if the user calibrated offline.
            if (l && l.mlPerSec !== null && c.mlPerSec === null) return l;
            return c;
          });
          saveJSON(k.pumps, merged);
          return merged;
        });
      }
      if (cloudPrefs.ok && cloudPrefs.data) {
        setPreferences((local) => ({ ...local, ...cloudPrefs.data }));
      }
      if (cloudHistory.ok && cloudHistory.data) {
        setHistory((local) => {
          const map = new Map<string, PreparationRecord>();
          for (const h of cloudHistory.data!) map.set(h.id, h);
          for (const h of local) if (!map.has(h.id)) map.set(h.id, h);
          const list = [...map.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 100);
          saveJSON(k.history, list);
          return list;
        });
      }
      // profile document (ownership / metadata)
      writeCloud('users', uid, {
        email: user?.email ?? null,
        displayName: user?.displayName ?? null,
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
      });
      setSynced({
        uid,
        recipeIds: new Set(cloudRec.data?.map((r) => r.recipeId ?? r.id)),
        ingredientIds: new Set(cloudIng.data?.map((i) => i.ingredientId ?? i.id)),
      });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, cloudEnabled]);

  /* ----------- retry photos whose upload failed in an earlier session ----
   * Only for records the cloud still has, so that an item deleted here or on
   * another device is not brought back. */
  useEffect(() => {
    if (!cloudEnabled || !uid || synced?.uid !== uid) return;
    let cancelled = false;
    void (async () => {
      for (const { id, image } of personalRecipes) {
        const exists = () => personalRecipesRef.current.some((x) => x.id === id);
        if (!isLocalPhoto(image) || !synced.recipeIds.has(id) || !exists()) continue;
        const path = `users/${uid}/recipes/${id}/cover.jpg`;
        const url = await uploadUserImage(path, image);
        if (!url || cancelled) return; // Storage unavailable: try again next session
        if (!exists()) {
          void deleteUserImage(path); // deleted during the upload
          continue;
        }
        setPersonalRecipes((prev) => {
          const current = prev.find((r) => r.id === id);
          if (current?.image !== image) return prev; // edited meanwhile
          const next = { ...current, image: url };
          const updated = prev.map((r) => (r.id === id ? next : r));
          saveJSON(k.recipes, updated);
          const docId = id.startsWith('personal-') ? id : `personal-${id}`;
          writeCloud(`users/${uid}/recipes`, docId, {
            ...next,
            recipeId: id,
            ownerUid: uid,
          } as unknown as Record<string, unknown>);
          return updated;
        });
      }
      for (const { id, image } of personalIngredients) {
        const exists = () => personalIngredientsRef.current.some((x) => x.id === id);
        if (!isLocalPhoto(image) || !synced.ingredientIds.has(id) || !exists()) continue;
        const path = `users/${uid}/ingredients/${id}/cover.jpg`;
        const url = await uploadUserImage(path, image);
        if (!url || cancelled) return;
        if (!exists()) {
          void deleteUserImage(path); // deleted during the upload
          continue;
        }
        setPersonalIngredients((prev) => {
          const current = prev.find((i) => i.id === id);
          if (current?.image !== image) return prev;
          const next = { ...current, image: url };
          const updated = prev.map((i) => (i.id === id ? next : i));
          saveJSON(k.ingredients, updated);
          writeCloud(`users/${uid}/ingredients`, id, {
            ...next,
            ingredientId: id,
            ownerUid: uid,
          } as unknown as Record<string, unknown>);
          return updated;
        });
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per sign-in, after the cloud merge above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, uid, cloudEnabled]);

  /* ------------------------------- recipes ------------------------------ */
  const saveRecipe = useCallback(
    async (recipe: Recipe, imageDataUrl?: string): Promise<Recipe> => {
      let next: Recipe = withTotals({ ...recipe, source: 'personal', updatedAt: new Date().toISOString() });
      if (imageDataUrl) {
        if (cloudEnabled && uid) {
          const url = await uploadUserImage(`users/${uid}/recipes/${recipe.id}/cover.jpg`, imageDataUrl);
          next = { ...next, image: url ?? imageDataUrl };
        } else {
          next = { ...next, image: imageDataUrl };
        }
      }
      const isLocalOnlyImage = next.image?.startsWith('data:') ?? false;
      setPersonalRecipes((prev) => {
        const exists = prev.some((r) => r.id === recipe.id);
        const updated = exists ? prev.map((r) => (r.id === recipe.id ? next : r)) : [next, ...prev];
        saveJSON(k.recipes, updated);
        return updated;
      });
      if (cloudEnabled) {
        const docId = next.id.startsWith('personal-') ? next.id : `personal-${next.id}`;
        const { ingredientId: _ignore, ...rest } = next as Recipe & { ingredientId?: string };
        void _ignore;
        writeCloud(`users/${uid}/recipes`, docId, {
          ...rest,
          recipeId: next.id,
          // null clears a value the merged document may still hold
          rating: next.rating ?? null,
          base: next.base ?? null,
          image: isLocalOnlyImage ? null : next.image ?? null,
          ownerUid: uid,
          updatedAt: next.updatedAt,
        } as unknown as Record<string, unknown>);
      }
      return next;
    },
    [cloudEnabled, uid, k.recipes],
  );

  /** The built-in or community drink behind a personal copy (undefined for own recipes). */
  const originalRecipe = useCallback(
    (recipeId: string) => findOriginal(recipeId, defaultRecipes, communityRecipes),
    [defaultRecipes, communityRecipes],
  );

  const deleteRecipe = useCallback(
    (recipeId: string) => {
      setPersonalRecipes((prev) => {
        const updated = prev.filter((r) => r.id !== recipeId);
        saveJSON(k.recipes, updated);
        return updated;
      });
      // Removing an edited copy brings the original back, so it stays a favourite.
      if (!originalRecipe(recipeId)) {
        setFavourites((prev) => {
          const updated = prev.filter((f) => f !== recipeId);
          saveJSON(k.favourites, updated);
          return updated;
        });
      }
      if (cloudEnabled) {
        const docId = recipeId.startsWith('personal-') ? recipeId : `personal-${recipeId}`;
        writeCloud(`users/${uid}/recipes`, docId, null);
      }
    },
    [cloudEnabled, uid, k.recipes, k.favourites, originalRecipe],
  );

  const deleteAllRecipes = useCallback(async (): Promise<boolean> => {
    for (const { id } of personalRecipes) {
      deleteRecipe(id);
      if (cloudEnabled) void deleteUserImage(`users/${uid}/recipes/${id}/cover.jpg`);
    }
    const shared = cloudEnabled ? communityRecipes.filter((r) => r.ownerUid === uid) : [];
    const results = await Promise.all(shared.map((r) => removeCommunityRecipe(uid, r.id)));
    const removed = new Set(shared.filter((_, i) => results[i]).map((r) => r.id));
    setCommunityRecipes((prev) => {
      const updated = prev.filter((r) => !removed.has(r.id));
      saveJSON('communityRecipes:v1', updated);
      return updated;
    });
    return removed.size === shared.length;
  }, [cloudEnabled, uid, personalRecipes, communityRecipes, deleteRecipe]);

  const shareRecipe = useCallback(
    async (recipe: Recipe): Promise<{ ok: boolean; error?: string; sharedId?: string }> => {
      if (!cloudEnabled || !uid) {
        return { ok: false, error: 'Sign in with an internet connection to share recipes with the community.' };
      }
      const sharedId = `community-${uid.slice(0, 6)}-${Date.now().toString(36)}`;
      let imageUrl: string | null = null;
      if (recipe.image) {
        const source =
          recipe.image.startsWith('data:') || recipe.image.startsWith('http')
            ? recipe.image
            : `${import.meta.env.BASE_URL}${recipe.image}`;
        imageUrl = await uploadCommunityImage(uid, sharedId, source);
      }
      const shared: Recipe = withTotals({
        ...recipe,
        id: sharedId,
        source: 'community',
        image: imageUrl ?? undefined,
        ownerUid: uid,
        shared: true,
        sharedId,
        updatedAt: new Date().toISOString(),
      });
      writeCloud('communityRecipes', sharedId, {
        recipeId: sharedId,
        name: shared.name,
        category: shared.category,
        description: shared.description,
        source: 'community',
        ownerUid: uid,
        image: imageUrl,
        ingredients: shared.ingredients,
        totalMl: shared.totalMl,
        ...(shared.rating ? { rating: shared.rating } : {}),
        isActive: true,
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: shared.updatedAt,
      } as unknown as Record<string, unknown>);
      setCommunityRecipes((prev) => {
        const updated = [shared, ...prev.filter((r) => r.id !== sharedId)];
        saveJSON('communityRecipes:v1', updated);
        return updated;
      });
      setPersonalRecipes((prev) => {
        const updated = prev.map((r) =>
          r.id === recipe.id ? { ...r, shared: true, sharedId } : r,
        );
        saveJSON(k.recipes, updated);
        const updatedRecipe = updated.find((r) => r.id === recipe.id);
        if (updatedRecipe) {
          const docId = updatedRecipe.id.startsWith('personal-')
            ? updatedRecipe.id
            : `personal-${updatedRecipe.id}`;
          const { ingredientId: _ignore, ...rest } = updatedRecipe as Recipe & { ingredientId?: string };
          void _ignore;
          writeCloud(`users/${uid}/recipes`, docId, {
            ...rest,
            recipeId: updatedRecipe.id,
            ownerUid: uid,
            image: updatedRecipe.image?.startsWith('data:') ? null : updatedRecipe.image ?? null,
          } as unknown as Record<string, unknown>);
        }
        return updated;
      });
      return { ok: true, sharedId };
    },
    [cloudEnabled, uid, k.recipes],
  );

  const toggleFavourite = useCallback(
    (recipeId: string) => {
      setFavourites((prev) => {
        const has = prev.includes(recipeId);
        const updated = has ? prev.filter((f) => f !== recipeId) : [...prev, recipeId];
        saveJSON(k.favourites, updated);
        if (cloudEnabled) {
          writeCloud(`users/${uid}/favourites`, recipeId, has ? null : { recipeId, createdAt: new Date().toISOString() });
        }
        return updated;
      });
    },
    [cloudEnabled, uid, k.favourites],
  );

  /* ----------------------------- ingredients ---------------------------- */
  const saveIngredient = useCallback(
    async (ingredient: Ingredient, imageDataUrl?: string): Promise<Ingredient> => {
      let next: Ingredient = { ...ingredient, source: 'personal', updatedAt: new Date().toISOString() };
      if (imageDataUrl) {
        if (cloudEnabled && uid) {
          const url = await uploadUserImage(
            `users/${uid}/ingredients/${ingredient.id}/cover.jpg`,
            imageDataUrl,
          );
          next = { ...next, image: url ?? imageDataUrl };
        } else {
          next = { ...next, image: imageDataUrl };
        }
      }
      const isLocalOnlyImage = next.image?.startsWith('data:') ?? false;
      setPersonalIngredients((prev) => {
        const exists = prev.some((i) => i.id === ingredient.id);
        const updated = exists ? prev.map((i) => (i.id === ingredient.id ? next : i)) : [next, ...prev];
        saveJSON(k.ingredients, updated);
        return updated;
      });
      if (cloudEnabled) {
        writeCloud(`users/${uid}/ingredients`, next.id, {
          ...next,
          ingredientId: next.id,
          image: isLocalOnlyImage ? null : next.image ?? null,
          ownerUid: uid,
        } as unknown as Record<string, unknown>);
      }
      return next;
    },
    [cloudEnabled, uid, k.ingredients],
  );

  const deleteIngredient = useCallback(
    (ingredientId: string) => {
      setPersonalIngredients((prev) => {
        const updated = prev.filter((i) => i.id !== ingredientId);
        saveJSON(k.ingredients, updated);
        return updated;
      });
      if (cloudEnabled) writeCloud(`users/${uid}/ingredients`, ingredientId, null);
    },
    [cloudEnabled, uid, k.ingredients],
  );

  /* -------------------------------- pumps ------------------------------- */
  /** Applies a change to every pump; returning the same object leaves that pump alone. */
  const changePumps = useCallback(
    (change: (pump: PumpConfig) => PumpConfig) => {
      setPumps((prev) => {
        const updated = prev.map(change);
        const changed = updated.filter((pump, i) => pump !== prev[i]);
        if (changed.length === 0) return prev;
        saveJSON(k.pumps, updated);
        if (cloudEnabled) {
          for (const pump of changed) {
            writeCloud(`users/${uid}/devices/${DEVICE_ID}/pumps`, String(pump.pumpNo), {
              ...pump,
              pumpNumber: pump.pumpNo,
              deviceId: DEVICE_ID,
              updatedAt: new Date().toISOString(),
            } as unknown as Record<string, unknown>);
          }
        }
        return updated;
      });
    },
    [cloudEnabled, uid, k.pumps],
  );

  const updatePump = useCallback(
    (pumpNo: number, patch: Partial<Omit<PumpConfig, 'pumpNo'>>) =>
      changePumps((p) => (p.pumpNo === pumpNo ? { ...p, ...patch } : p)),
    [changePumps],
  );

  const consumeLiquid = useCallback(
    (dispensed: Dispensed[]) =>
      changePumps((p) => {
        const ml = dispensed.reduce((sum, d) => (d.pumpNo === p.pumpNo ? sum + d.ml : sum), 0);
        const remainingMl = remainingAfter(p, ml);
        return remainingMl === null ? p : { ...p, remainingMl };
      }),
    [changePumps],
  );

  /* ----------------------------- preferences ---------------------------- */
  const updatePreferences = useCallback(
    (patch: Partial<Preferences>) => {
      setPreferences((prev) => {
        const updated = { ...prev, ...patch };
        saveJSON(k.prefs, updated);
        if (cloudEnabled) {
          // Never store raw AI API keys in Firestore (see spec 15.3).
          const { ai, ...safe } = updated;
          const { apiKey: _apiKey, ...safeAi } = ai;
          void _apiKey;
          writeCloud(`users/${uid}/preferences`, 'main', {
            ...safe,
            ai: safeAi,
            updatedAt: new Date().toISOString(),
          } as unknown as Record<string, unknown>);
        }
        return updated;
      });
    },
    [cloudEnabled, uid, k.prefs],
  );

  /* -------------------------------- history ----------------------------- */
  const recordHistory = useCallback(
    (record: Omit<PreparationRecord, 'id' | 'completedAt'>) => {
      const full: PreparationRecord = {
        ...record,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        completedAt: new Date().toISOString(),
      };
      setHistory((prev) => {
        const updated = [full, ...prev].slice(0, 100);
        saveJSON(k.history, updated);
        return updated;
      });
      if (cloudEnabled) {
        writeCloud(`users/${uid}/history`, full.id, full as unknown as Record<string, unknown>);
      }
    },
    [cloudEnabled, uid, k.history],
  );

  const allRecipes = useMemo(
    () =>
      buildRecipeList(
        withDefaultPhotos(personalRecipes, defaultRecipes),
        defaultRecipes,
        communityRecipes,
        RETIRED_RECIPE_IDS,
      ),
    [personalRecipes, defaultRecipes, communityRecipes],
  );

  const allIngredients = useMemo(
    () =>
      buildIngredientList(
        withDefaultPhotos(personalIngredients, defaultIngredients),
        defaultIngredients,
        RETIRED_INGREDIENTS,
        [...allRecipes, ...personalRecipes],
        pumps,
      ),
    [personalIngredients, defaultIngredients, allRecipes, personalRecipes, pumps],
  );

  return {
    ready,
    defaultIngredients,
    defaultRecipes,
    personalIngredients,
    personalRecipes,
    communityRecipes,
    allIngredients,
    allRecipes,
    favourites,
    pumps,
    preferences,
    history,
    cloudEnabled,
    originalRecipe,
    saveRecipe,
    deleteRecipe,
    deleteAllRecipes,
    shareRecipe,
    toggleFavourite,
    saveIngredient,
    deleteIngredient,
    updatePump,
    consumeLiquid,
    updatePreferences,
    recordHistory,
  };
}
