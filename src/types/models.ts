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
  /** Suggested per-glass amounts when used in a recipe. */
  defaultSmallMl: number;
  defaultMediumMl: number;
  defaultLargeMl: number;
  updatedAt?: string;
}

export type RecipeCategory = 'cocktail' | 'mocktail';
export type GlassSize = 'small' | 'medium' | 'large';

export interface RecipeIngredient {
  ingredientId: string;
  smallMl: number;
  mediumMl: number;
  largeMl: number;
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
  totalSmallMl: number;
  totalMediumMl: number;
  totalLargeMl: number;
  isActive: boolean;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  /**
   * How the three amount columns are presented:
   *  - undefined / 'glass' : Small / Medium / Large glass sizes (118/177/296 mL caps)
   *  - 'strength'          : Light / Standard / Hard spirit strength (default cocktails)
   *  - 'single'            : one Standard serve (default mocktails)
   */
  variantKind?: 'glass' | 'strength' | 'single';
  /** Original workbook Recipe ID (e.g. C001 / M001) for default recipes. */
  sourceRecipeId?: string;
  /** True once a personal recipe was shared to the community catalogue. */
  shared?: boolean;
  /** Id of the community recipe created when shared. */
  sharedId?: string;
  /** Author uid for community recipes. */
  ownerUid?: string;
}

/** Glass capacities from the specification (mL). */
export const GLASS_CAPACITY: Record<GlassSize, number> = {
  small: 118,
  medium: 177,
  large: 296,
};

export const GLASS_LABEL: Record<GlassSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
};

export const MIN_RECIPE_INGREDIENTS = 2;
export const MAX_RECIPE_INGREDIENTS = 8;

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function recipeTotal(recipe: Pick<Recipe, 'ingredients'>, size: GlassSize): number {
  const key = size === 'small' ? 'smallMl' : size === 'medium' ? 'mediumMl' : 'largeMl';
  return recipe.ingredients.reduce((sum, item) => sum + (Number(item[key]) || 0), 0);
}

export function withTotals<T extends Pick<Recipe, 'ingredients'>>(recipe: T): T & {
  totalSmallMl: number;
  totalMediumMl: number;
  totalLargeMl: number;
} {
  return {
    ...recipe,
    totalSmallMl: recipeTotal(recipe, 'small'),
    totalMediumMl: recipeTotal(recipe, 'medium'),
    totalLargeMl: recipeTotal(recipe, 'large'),
  };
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
  glass: GlassSize;
  totalMl: number;
  completedAt: string;
  status: 'completed' | 'stopped' | 'aborted';
}
