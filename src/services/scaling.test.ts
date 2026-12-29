import { describe, expect, it } from 'vitest';
import catalogue from '../data/defaultCatalogue.json';
import type { Recipe } from '../types/models';
import { withTotals } from '../types/models';
import { defaultPumpConfigs } from '../types/pumps';
import { buildPourItems } from './pourEngine';
import { pourRange, scaleIngredients } from './scaling';

const recipes = catalogue.recipes as Recipe[];
const byName = (name: string) => recipes.find((r) => r.name === name)!;
const amounts = (recipe: Recipe, ml: number) => scaleIngredients(recipe, ml).map((i) => i.ml);

describe('serve scaling', () => {
  it('starts at the workbook serve', () => {
    expect(pourRange(byName('Madras'))).toEqual({ min: 50, max: 250, initial: 200 });
    expect(pourRange(byName('Whiskey Sour'))).toEqual({ min: 50, max: 250, initial: 75 });
    // neat spirits are the only serves below 50 mL
    expect(pourRange(byName('Vodka Neat'))).toEqual({ min: 40, max: 250, initial: 40 });
  });

  it('changes every ingredient by the same percentage', () => {
    const madras = byName('Madras'); // vodka 40, orange 90, cranberry 70
    expect(amounts(madras, 200)).toEqual([40, 90, 70]);
    expect(amounts(madras, 100)).toEqual([20, 45, 35]);
    expect(amounts(madras, 50)).toEqual([10, 22.5, 17.5]);
    expect(amounts(madras, 250)).toEqual([50, 112.5, 87.5]);
  });

  it('always adds up to the chosen size', () => {
    for (const recipe of recipes) {
      for (let ml = 50; ml <= 250; ml += 5) {
        expect(amounts(recipe, ml).reduce((a, b) => a + b, 0)).toBeCloseTo(ml, 6);
      }
    }
  });

  it('pump run times follow the scaled amounts and each pump rate', () => {
    const pumps = defaultPumpConfigs();
    Object.assign(pumps[0], { ingredientId: 'vodka', mlPerSec: 2 });
    Object.assign(pumps[1], { ingredientId: 'orange-juice', mlPerSec: 4 });
    const plan = buildPourItems(byName('Screwdriver'), 100, pumps);
    expect(plan.items.map((i) => [i.pumpNo, i.ml, i.durationMs])).toEqual([
      [1, 20, 10_000],
      [2, 80, 20_000],
    ]);
  });
});

describe('withTotals', () => {
  it('converts recipes saved with small / medium / large amounts', () => {
    const stored = { ingredients: [{ ingredientId: 'a', smallMl: 10, mediumMl: 20, largeMl: 30 }] };
    expect(withTotals(stored)).toEqual({ ingredients: [{ ingredientId: 'a', ml: 20 }], totalMl: 20 });
  });
});
