/**
 * Default catalogue — generated from `data/Cocktail_Recipes.xlsx` by
 * `scripts/build-default-catalogue.mjs`. Ingredient photos come from
 * `src/data/ingredientImages.json` (Wikimedia Commons, freely licensed —
 * credits in `public/ingredients/credits.json` and
 * `docs/ingredient-image-credits.md`).
 */
import catalogue from './defaultCatalogue.json';
import ingredientImages from './ingredientImages.json';
import type { Ingredient, Recipe } from '../types/models';
import { withTotals } from '../types/models';

const imageMap = ingredientImages as Record<string, { image?: string } | undefined>;

const withPhoto = (ing: Ingredient): Ingredient => {
  const image = imageMap[ing.id]?.image;
  return image ? { ...ing, image } : ing;
};

export const SEED_INGREDIENTS: Ingredient[] = (catalogue.ingredients as Ingredient[]).map(withPhoto);

/** Version of the bundled catalogue; older cached or cloud copies are ignored. */
export const CATALOGUE_VERSION: number = catalogue.catalogueVersion;

/** Earlier default items, kept so pumps and personal recipes can still name them. */
export const RETIRED_INGREDIENTS: Ingredient[] = (catalogue.retired.ingredients as Ingredient[]).map(withPhoto);
export const RETIRED_RECIPE_IDS: ReadonlySet<string> = new Set(catalogue.retired.recipeIds);

export const SEED_RECIPES: Recipe[] = (catalogue.recipes as Recipe[]).map((r) => withTotals(r));

/** id → "ingredients/<file>" from the fetched image manifest. */
export const INGREDIENT_IMAGE_PATHS: Record<string, string> = Object.fromEntries(
  Object.entries(imageMap)
    .filter(([, v]) => v?.image)
    .map(([id, v]) => [id, v!.image as string]),
);
