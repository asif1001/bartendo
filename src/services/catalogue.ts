/** Combines default, personal and community items into the lists the app shows. */
import { CATALOGUE_VERSION } from '../data/seed';
import type { Ingredient, Recipe } from '../types/models';
import type { PumpConfig } from '../types/pumps';

export function isCurrentCatalogue(doc: { catalogueVersion?: number }): boolean {
  return (doc.catalogueVersion ?? 0) >= CATALOGUE_VERSION;
}

/**
 * Personal recipes first, then defaults, then community recipes. Changing the
 * photo of a default drink stores a personal copy under the default's id; when
 * that default is retired its copy is left out here (it stays in My Recipes).
 */
export function buildRecipeList(
  personal: Recipe[],
  defaults: Recipe[],
  community: Recipe[],
  retiredIds: ReadonlySet<string>,
): Recipe[] {
  const map = new Map<string, Recipe>();
  for (const r of [...personal.filter((p) => !retiredIds.has(p.id)), ...defaults]) {
    if (!map.has(r.id)) map.set(r.id, r);
  }
  // skip the sharer's own copy, already shown as personal
  const sharedIds = new Set(personal.map((r) => r.sharedId).filter(Boolean));
  for (const r of community) {
    if (!sharedIds.has(r.id) && !map.has(r.id)) map.set(r.id, { ...r, source: 'community' });
  }
  return [...map.values()];
}

/** The shared drink that a personal copy replaces, if there is one. */
export function findOriginal(recipeId: string, defaults: Recipe[], community: Recipe[]): Recipe | undefined {
  return defaults.find((r) => r.id === recipeId) ?? community.find((r) => r.id === recipeId);
}

/** Ingredients saved before the slider had three default amounts. */
type StoredIngredient = Ingredient & { defaultMediumMl?: number };

/**
 * Personal and default ingredients, plus retired ones only while a recipe or a
 * pump still refers to them.
 */
export function buildIngredientList(
  personal: Ingredient[],
  defaults: Ingredient[],
  retired: Ingredient[],
  recipes: Recipe[],
  pumps: PumpConfig[],
): Ingredient[] {
  const referenced = new Set<string | null>([
    ...recipes.filter((r) => r.isActive).flatMap((r) => r.ingredients.map((i) => i.ingredientId)),
    ...pumps.map((p) => p.ingredientId),
  ]);
  const retiredIds = new Set(retired.map((i) => i.id));
  const map = new Map<string, Ingredient>();
  for (const i of [...personal, ...defaults, ...retired] as StoredIngredient[]) {
    if (map.has(i.id) || (retiredIds.has(i.id) && !referenced.has(i.id))) continue;
    map.set(i.id, { ...i, defaultMl: i.defaultMl ?? i.defaultMediumMl ?? 30 });
  }
  return [...map.values()].filter((i) => i.isActive);
}
