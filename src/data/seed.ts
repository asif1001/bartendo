/**
 * Default catalogue — generated from the approved workbook
 * `data/8_Pump_Bartender_Recipe_Database.xlsx` by
 * `scripts/build-default-catalogue.mjs` (127 ingredients, 24 cocktails with
 * Light/Standard/Hard variants + 15 mocktails). Used offline until Firebase
 * `defaultRecipes` / `defaultIngredients` provide an updated catalogue.
 */
import catalogue from './defaultCatalogue.json';
import type { Ingredient, Recipe } from '../types/models';
import { withTotals } from '../types/models';

export const SEED_INGREDIENTS: Ingredient[] = catalogue.ingredients as Ingredient[];
export const SEED_RECIPES: Recipe[] = (catalogue.recipes as Recipe[]).map((r) => withTotals(r));
