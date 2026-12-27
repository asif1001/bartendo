/** Serve size: scales a recipe from its default serve to the slider amount. */
import type { Recipe, RecipeIngredient } from '../types/models';
import { MAX_POUR_ML, MIN_POUR_ML } from '../types/models';

type Scalable = Pick<Recipe, 'ingredients' | 'totalMl'>;

/**
 * Slider range for a drink. A drink whose default serve is below the usual
 * minimum can still be poured at its default serve.
 */
export function pourRange(recipe: Scalable): { min: number; max: number; initial: number } {
  const min = Math.min(MIN_POUR_ML, recipe.totalMl);
  return { min, max: MAX_POUR_ML, initial: Math.min(MAX_POUR_ML, recipe.totalMl) };
}

/** Every ingredient changes by the same percentage, so the total is targetMl. */
export function scaleIngredients(recipe: Scalable, targetMl: number): RecipeIngredient[] {
  if (recipe.totalMl <= 0) return recipe.ingredients;
  return recipe.ingredients.map((row) => ({
    ...row,
    ml: (row.ml * targetMl) / recipe.totalMl,
  }));
}
