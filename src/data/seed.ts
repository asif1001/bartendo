/**
 * Seed catalogue: default ingredients + recipes derived from the project's
 * previously curated Bartendo catalogue (TheCocktailDB-derived recipes and
 * photos restored from git history). Used offline until Firebase provides an
 * updated default catalogue.
 */
import { INGREDIENTS as LEGACY_INGREDIENTS } from './legacy/ingredients';
import { DRINKS as LEGACY_DRINKS } from './legacy/drinks';
import type {
  GlassSize,
  Ingredient,
  IngredientCategory,
  Recipe,
  RecipeIngredient,
} from '../types/models';
import { GLASS_CAPACITY, normalizeName, withTotals } from '../types/models';

const ALCOHOLIC: ReadonlySet<string> = new Set(['spirit', 'liqueur', 'wine']);

export const SEED_INGREDIENTS: Ingredient[] = LEGACY_INGREDIENTS.map((ing) => {
  const strong = ALCOHOLIC.has(ing.category);
  return {
    id: ing.id,
    name: ing.name,
    normalizedName: normalizeName(ing.name),
    category: ing.category as IngredientCategory,
    isAlcoholic: strong,
    colour: ing.colour,
    source: 'default',
    isActive: true,
    defaultSmallMl: strong ? 30 : 60,
    defaultMediumMl: strong ? 45 : 90,
    defaultLargeMl: strong ? 60 : 120,
  };
});

function fitSize(
  rows: Array<{ ingredientId: string; smallMl: number; mediumMl: number; largeMl: number }>,
  size: GlassSize,
): RecipeIngredient[] {
  const key = size === 'small' ? 'smallMl' : size === 'medium' ? 'mediumMl' : 'largeMl';
  const cap = GLASS_CAPACITY[size];
  const total = rows.reduce((sum, r) => sum + r[key], 0);
  const factor = total > cap ? cap / total : 1;
  return rows.map((r) => ({
    ingredientId: r.ingredientId,
    smallMl: Math.max(1, Math.round(r.smallMl * (size === 'small' ? factor : 1))),
    mediumMl: Math.max(1, Math.round(r.mediumMl * (size === 'medium' ? factor : 1))),
    largeMl: Math.max(1, Math.round(r.largeMl * (size === 'large' ? factor : 1))),
  }));
}

export const SEED_RECIPES: Recipe[] = LEGACY_DRINKS.flatMap((drink): Recipe[] => {
  const ids = drink.recipe.map((r) => r.ingredientId);
  if (ids.length < 2 || ids.length > 8) return [];
  if (new Set(ids).size !== ids.length) return [];
  if (!drink.recipe.every((r) => Number.isFinite(r.ml) && r.ml > 0)) return [];

  const base = drink.recipe.map((r) => ({
    ingredientId: r.ingredientId,
    smallMl: r.ml * 0.75,
    mediumMl: r.ml,
    largeMl: r.ml * 1.5,
  }));
  const small = fitSize(base, 'small');
  const medium = fitSize(base, 'medium');
  const large = fitSize(base, 'large');
  const ingredients = medium.map((row, i) => ({
    ingredientId: row.ingredientId,
    smallMl: small[i].smallMl,
    mediumMl: row.mediumMl,
    largeMl: large[i].largeMl,
  }));
  return [
    withTotals({
      id: drink.id,
      name: drink.name,
      category: drink.type,
      description: drink.blurb,
      source: 'default',
      image: drink.image,
      ingredients,
      isActive: true,
      version: 1,
    }),
  ];
});
