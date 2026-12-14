/**
 * Automatic recipe matching — the core Make Drink rule.
 *
 * A recipe is available only when every required ingredient is currently
 * assigned to an enabled pump. Matching uses ingredient ids, runs locally and
 * never needs the network.
 */
import type { PumpConfig } from '../types/pumps';
import type { Recipe } from '../types/models';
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
