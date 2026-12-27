/**
 * Automatic recipe matching — the core Make Drink rule.
 *
 * A recipe is available only when every required ingredient is currently
 * assigned to an enabled pump. Matching uses ingredient ids, runs locally and
 * never needs the network.
 */
import type { PumpConfig } from '../types/pumps';
import type { Ingredient, Recipe } from '../types/models';
import { MAX_RECIPE_INGREDIENTS, MIN_RECIPE_INGREDIENTS } from '../types/models';

export function availableIngredientIds(pumps: PumpConfig[]): Set<string> {
  return new Set(
    pumps
      .filter((p) => p.isEnabled && p.ingredientId !== null)
      .map((p) => p.ingredientId as string),
  );
}

export function isRecipeValidForMatching(recipe: Recipe): boolean {
  if (!recipe.isActive) return false;
  const ingredients = recipe.ingredients ?? [];
  if (ingredients.length < MIN_RECIPE_INGREDIENTS || ingredients.length > MAX_RECIPE_INGREDIENTS) {
    return false;
  }
  const ids = ingredients.map((i) => i.ingredientId);
  return new Set(ids).size === ids.length;
}

export function getAvailableRecipes(recipes: Recipe[], pumps: PumpConfig[]): Recipe[] {
  const available = availableIngredientIds(pumps);
  return recipes.filter(
    (recipe) =>
      isRecipeValidForMatching(recipe) &&
      recipe.ingredients.every((item) => available.has(item.ingredientId)),
  );
}

/** Find the pump currently dispensing an ingredient. */
export function pumpForIngredient(pumps: PumpConfig[], ingredientId: string): PumpConfig | undefined {
  return pumps.find((p) => p.isEnabled && p.ingredientId === ingredientId);
}

/** Names of the alcoholic ingredients in a drink, in alphabetical order. */
export function alcoholsIn(recipe: Recipe, ingredients: Map<string, Ingredient>): string[] {
  return recipe.ingredients
    .map((row) => ingredients.get(row.ingredientId))
    .filter((ing) => ing?.isAlcoholic)
    .map((ing) => ing!.name)
    .sort();
}

export const MOCKTAIL = 'Mocktail';

/** Drink type used by the filter: its alcohol ("Vodka"), its mix ("Vodka + Whiskey") or Mocktail. */
export function recipeType(recipe: Recipe, ingredients: Map<string, Ingredient>): string {
  const alcohols = alcoholsIn(recipe, ingredients);
  if (alcohols.length > 0) return alcohols.join(' + ');
  if (recipe.base) return recipe.base;
  return recipe.category === 'mocktail' ? MOCKTAIL : 'Other cocktails';
}

export interface AlcoholOption {
  name: string;
  count: number;
}

/**
 * Cocktail filter: one entry per alcohol and one per mix. An alcohol on the
 * shelf is listed even when no drink uses it on its own yet.
 */
export function alcoholOptions(
  available: Recipe[],
  pumps: PumpConfig[],
  ingredients: Map<string, Ingredient>,
): { single: AlcoholOption[]; mixed: AlcoholOption[] } {
  const counts = new Map<string, number>();
  for (const id of availableIngredientIds(pumps)) {
    const ing = ingredients.get(id);
    if (ing?.isAlcoholic) counts.set(ing.name, 0);
  }
  for (const recipe of available) {
    const type = recipeType(recipe, ingredients);
    if (type !== MOCKTAIL) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const options = [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    single: options.filter((o) => !o.name.includes(' + ')),
    mixed: options.filter((o) => o.name.includes(' + ')),
  };
}

/** Favourites first, then best rated, then by name. Unrated drinks come last. */
export function sortForMenu(recipes: Recipe[], favouriteIds: string[] = []): Recipe[] {
  const favourites = new Set(favouriteIds);
  return [...recipes].sort(
    (a, b) =>
      Number(favourites.has(b.id)) - Number(favourites.has(a.id)) ||
      (b.rating ?? 0) - (a.rating ?? 0) || a.name.localeCompare(b.name),
  );
}
