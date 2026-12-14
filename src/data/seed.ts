/**
 * Default catalogue — generated from the approved workbook
 * `data/8_Pump_Bartender_Recipe_Database.xlsx` by
 * `scripts/build-default-catalogue.mjs` (127 ingredients, 24 cocktails with
 * Light/Standard/Hard variants + 15 mocktails). Ingredient photos come from
 * `src/data/ingredientImages.json` (Wikimedia Commons, freely licensed —
 * credits in `public/ingredients/credits.json` and
 * `docs/ingredient-image-credits.md`).
 */
import catalogue from './defaultCatalogue.json';
import ingredientImages from './ingredientImages.json';
import type { Ingredient, Recipe } from '../types/models';
import { withTotals } from '../types/models';

const imageMap = ingredientImages as Record<string, { image?: string } | undefined>;

export const SEED_INGREDIENTS: Ingredient[] = (catalogue.ingredients as Ingredient[]).map(
  (ing) => {
    const image = imageMap[ing.id]?.image;
    return image ? { ...ing, image } : ing;
  },
);

export const SEED_RECIPES: Recipe[] = (catalogue.recipes as Recipe[]).map((r) => withTotals(r));

/** id → "ingredients/<file>" from the fetched image manifest. */
export const INGREDIENT_IMAGE_PATHS: Record<string, string> = Object.fromEntries(
  Object.entries(imageMap)
    .filter(([, v]) => v?.image)
    .map(([id, v]) => [id, v!.image as string]),
);
