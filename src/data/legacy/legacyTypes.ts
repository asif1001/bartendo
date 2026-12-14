/** Types for the legacy Bartendo catalogue restored as seed data. */
export interface LegacyIngredient {
  id: string;
  name: string;
  category: 'spirit' | 'liqueur' | 'mixer' | 'juice' | 'syrup' | 'wine';
  colour: string;
}

export interface LegacyDrink {
  id: string;
  name: string;
  type: 'cocktail' | 'mocktail';
  blurb: string;
  recipe: Array<{ ingredientId: string; ml: number }>;
  tags: string[];
  image?: string;
}
