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

/** Drink type used by the filter: the alcohol base, or Mocktail. */
export function recipeType(recipe: Recipe, ingredients: Map<string, Ingredient>): string {
  if (recipe.base) return recipe.base;
  if (recipe.category === 'mocktail') return 'Mocktail';
  const spirits = recipe.ingredients
    .map((row) => ingredients.get(row.ingredientId))
    .filter((ing) => ing?.category === 'spirit')
    .map((ing) => ing!.name)
    .sort();
  if (spirits.length === 0) return 'Other cocktails';
  return spirits.length > 2 ? 'Mixed spirits' : spirits.join(' + ');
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
