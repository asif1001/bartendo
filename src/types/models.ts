/** Shared domain models for recipes, ingredients, preferences and history. */

export type IngredientCategory =
  | 'spirit'
  | 'liqueur'
  | 'mixer'
  | 'juice'
  | 'syrup'
  | 'wine'
  | 'other';

export type DataSource = 'default' | 'personal' | 'community';

export interface Ingredient {
  id: string;
  name: string;
  /** Trimmed, lower-cased, single-spaced name used for duplicate detection. */
  normalizedName: string;
  category: IngredientCategory;
  isAlcoholic: boolean;
  /** Placeholder tint for thumbnails / bottle colour. */
  colour: string;
  /** Site path, storage-download URL or local data URL. */
  image?: string;
  source: DataSource;
  isActive: boolean;
  /** Suggested amount when the ingredient is added to a recipe. */
  defaultMl: number;
  updatedAt?: string;
}

export type RecipeCategory = 'cocktail' | 'mocktail';

export interface RecipeIngredient {
  ingredientId: string;
  /** Amount in the default serve (the recipe's totalMl). */
  ml: number;
}

export interface Recipe {
  id: string;
  name: string;
  category: RecipeCategory;
  description: string;
  source: DataSource;
  /** Site path, storage-download URL or local data URL. */
  image?: string;
  ingredients: RecipeIngredient[];
  /** Default serve; the pour slider scales every ingredient from here. */
  totalMl: number;
  /** Fame rating, 1-5 stars. */
  rating?: number;
  /** Alcohol base from the workbook, e.g. "Vodka"; recipeType prefers the ingredients. */
  base?: string;
  isActive: boolean;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  /** Original workbook Recipe ID (e.g. V01) for default recipes. */
  sourceRecipeId?: string;
  /** True once a personal recipe was shared to the community catalogue. */
  shared?: boolean;
  /** Id of the community recipe created when shared. */
  sharedId?: string;
  /** Author uid for community recipes. */
  ownerUid?: string;
}

/** Range of the pour slider (mL). */
export const MIN_POUR_ML = 50;
export const MAX_POUR_ML = 250;
export const POUR_STEP_ML = 5;

/** One is a single pour, such as a glass of juice. */
export const MIN_RECIPE_INGREDIENTS = 1;
/** The community collection in Firestore takes mixed drinks only (firestore.rules). */
export const MIN_SHARED_INGREDIENTS = 2;
export const MAX_RECIPE_INGREDIENTS = 8;

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Ingredient row as stored; records saved before the slider had three sizes. */
export type StoredRecipeIngredient = { ingredientId: string; ml?: number; mediumMl?: number };

/** Total serve, also converting rows saved with small / medium / large amounts. */
export function withTotals<T extends { ingredients: StoredRecipeIngredient[] }>(
  recipe: T,
): T & { ingredients: RecipeIngredient[]; totalMl: number } {
  const ingredients = (recipe.ingredients ?? []).map((row) => ({
    ingredientId: row.ingredientId,
    ml: Number(row.ml ?? row.mediumMl) || 0,
  }));
  return { ...recipe, ingredients, totalMl: ingredients.reduce((sum, row) => sum + row.ml, 0) };
}

/* ------------------------------- preferences ------------------------------ */

export type AppearanceMode = 'light' | 'dark' | 'auto';

export type AiProvider = 'openai' | 'openrouter' | 'custom';

export interface AiSettings {
  provider: AiProvider;
  model: string;
  apiKey: string;
  /** Custom OpenAI-compatible base URL (provider = custom). */
  baseUrl: string;
  suggestDrinks: boolean;
  createRecipes: boolean;
}

export interface Preferences {
  appearance: AppearanceMode;
  ai: AiSettings;
  autoReconnect: boolean;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'openai',
  model: 'gpt-4o-mini',
  apiKey: '',
  baseUrl: '',
  suggestDrinks: true,
  createRecipes: true,
};

export const DEFAULT_PREFERENCES: Preferences = {
  appearance: 'dark',
  ai: DEFAULT_AI_SETTINGS,
  autoReconnect: true,
};

/* --------------------------------- history -------------------------------- */

export interface PreparationRecord {
  id: string;
  recipeId: string;
  recipeName: string;
  totalMl: number;
  completedAt: string;
  status: 'completed' | 'stopped' | 'aborted';
}
