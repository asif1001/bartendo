import { describe, expect, it } from 'vitest';
import { alcoholOptions, getAvailableRecipes, isRecipeValidForMatching, recipeType, sortForMenu } from './matching';
import catalogue from '../data/defaultCatalogue.json';
import type { PumpConfig } from '../types/pumps';
import { MAX_POUR_ML, type Ingredient, type Recipe } from '../types/models';

const recipes = catalogue.recipes as unknown as Recipe[];

function shelf(ids: Array<string | null>): PumpConfig[] {
  return Array.from({ length: 8 }, (_, i) => ({
    pumpNo: i + 1,
    ingredientId: ids[i] ?? null,
    mlPerSec: 2,
    dispenseForward: true,
    primingSeconds: 5,
    reverseDrainSeconds: 5,
    isPrimed: true,
    requiresCleaning: false,
    isEnabled: true,
  }));
}

const names = (list: Recipe[]) => list.map((r) => r.name).sort();

describe('default catalogue integrity', () => {
  it('contains the workbook catalogue', () => {
    expect(catalogue.ingredients).toHaveLength(73);
    expect(recipes).toHaveLength(816);
    const map = new Map((catalogue.ingredients as Ingredient[]).map((i) => [i.id, i]));
    const mocktails = recipes.filter((r) => recipeType(r, map) === 'Mocktail');
    expect(mocktails).toHaveLength(410);
    expect(mocktails.every((r) => r.category === 'mocktail')).toBe(true);
    expect(recipes.filter((r) => r.ingredients.length === 1)).toHaveLength(16);
  });

  it('keeps the ids that pumps already use for the previous ingredients', () => {
    const ids = catalogue.ingredients.map((i) => i.id);
    for (const id of ['orange-juice', 'cranberry-juice', 'apple-juice', 'lemon-juice', 'sugar-syrup', 'soda-water', 'vodka', 'whisky-bourbon']) {
      expect(ids).toContain(id);
    }
  });

  it('every recipe has 1-8 unique, existing, positive ingredients, a rating and a photo', () => {
    const ingredientIds = new Set(catalogue.ingredients.map((i) => i.id));
    expect(new Set(recipes.map((r) => r.id)).size).toBe(recipes.length);
    for (const r of recipes) {
      expect(isRecipeValidForMatching(r), `${r.name} invalid for matching`).toBe(true);
      for (const item of r.ingredients) {
        expect(ingredientIds.has(item.ingredientId), `${r.name}: unknown ${item.ingredientId}`).toBe(true);
        expect(item.ml).toBeGreaterThan(0);
      }
      expect(r.totalMl).toBe(r.ingredients.reduce((s, i) => s + i.ml, 0));
      expect(r.totalMl).toBeLessThanOrEqual(MAX_POUR_ML);
      expect([1, 2, 3, 4, 5]).toContain(r.rating);
      expect(r.image).toMatch(/^drinks\/.+\.jpg$/);
    }
  });

  it('retired items are not in the current catalogue', () => {
    const recipeIds = new Set(recipes.map((r) => r.id));
    const ingredientIds = new Set(catalogue.ingredients.map((i) => i.id));
    expect(catalogue.retired.recipeIds.some((id) => recipeIds.has(id))).toBe(false);
    expect(catalogue.retired.ingredients.some((i) => ingredientIds.has(i.id))).toBe(false);
  });
});

describe('getAvailableRecipes — shelf matching', () => {
  it('shows no drinks when nothing is assigned', () => {
    expect(getAvailableRecipes(recipes, shelf([]))).toHaveLength(0);
  });

  it('shows only the single pour when one ingredient is assigned', () => {
    expect(names(getAvailableRecipes(recipes, shelf(['vodka'])))).toEqual(['Vodka Neat']);
  });

  it('shows the matching drinks for eight assigned ingredients', () => {
    const result = getAvailableRecipes(recipes, shelf([
      'orange-juice', 'cranberry-juice', 'apple-juice', 'lemon-juice', 'sugar-syrup', 'soda-water', 'vodka', 'whisky-bourbon',
    ]));
    expect(result).toHaveLength(33);
    expect(names(result)).toEqual(expect.arrayContaining(['Whiskey Sour', 'Vodka Collins', 'Madras']));
  });

  it('unassigned pump slots and unrelated ingredients do not hide matching drinks', () => {
    const result = getAvailableRecipes(
      recipes,
      shelf(['vodka', 'orange-juice', null, null, null, null, null, null]),
    );
    expect(names(result)).toEqual(['Orange Juice', 'Screwdriver', 'Vodka Neat']);
  });

  it('disabled pumps do not count their ingredient as available', () => {
    const pumps = shelf(['vodka', 'orange-juice']);
    pumps[1].isEnabled = false;
    expect(names(getAvailableRecipes(recipes, pumps))).toEqual(['Vodka Neat']);
  });

  it('removing an ingredient hides its drinks and reassigning brings them back', () => {
    const pumps = shelf(['vodka', 'orange-juice', 'cranberry-juice']);
    const without = ['Orange Juice', 'Screwdriver', 'Vodka Neat'];
    const before = ['Cranberry Juice', 'Cranberry Sunrise', 'Madras', ...without, 'Vodka Cranberry'].sort();
    expect(names(getAvailableRecipes(recipes, pumps))).toEqual(before);
    pumps[2].ingredientId = null;
    expect(names(getAvailableRecipes(recipes, pumps))).toEqual(without);
    pumps[7].ingredientId = 'cranberry-juice';
    expect(names(getAvailableRecipes(recipes, pumps))).toEqual(before);
  });

  it('no result ever misses an ingredient, and no valid recipe is wrongly hidden', () => {
    // Deterministic pseudo-random shelves across the whole catalogue.
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const ingredientIds = catalogue.ingredients.map((i) => i.id);
    for (let t = 0; t < 300; t++) {
      const shuffled = [...ingredientIds].sort(() => rnd() - 0.5);
      const picked = shuffled.slice(0, 1 + Math.floor(rnd() * 8));
      const pumps = shelf(picked);
      const shelfIds = new Set(picked);
      const result = getAvailableRecipes(recipes, pumps);
      const resultIds = new Set(result.map((r) => r.id));
      for (const r of result) {
        expect(r.ingredients.every((i) => shelfIds.has(i.ingredientId)), `${r.name} shown with missing ingredient`).toBe(true);
      }
      for (const r of recipes) {
        const allOnShelf = r.ingredients.every((i) => shelfIds.has(i.ingredientId));
        expect(resultIds.has(r.id), `${r.name} availability mismatch`).toBe(allOnShelf);
      }
    }
  });
});

describe('type and rating', () => {
  const byId = new Map(catalogue.ingredients.map((i) => [i.id, i as Ingredient]));
  const personal = (category: Recipe['category'], ids: string[]): Recipe => ({
    ...recipes[0],
    base: undefined,
    category,
    ingredients: ids.map((ingredientId) => ({ ingredientId, ml: 50 })),
  });

  it('names the alcohol or the mix, or says Mocktail', () => {
    expect(recipeType(recipes.find((r) => r.name === 'Screwdriver')!, byId)).toBe('Vodka');
    expect(recipeType(personal('cocktail', ['whisky-bourbon', 'vodka', 'soda-water']), byId)).toBe(
      'Vodka + Whiskey',
    );
    expect(recipeType(personal('mocktail', ['orange-juice', 'soda-water']), byId)).toBe('Mocktail');
  });

  it('groups cocktails by alcohol and by mix, and follows the shelf', () => {
    const options = (ids: string[], map = byId) => {
      const pumps = shelf(ids);
      return alcoholOptions(getAvailableRecipes(recipes, pumps), pumps, map);
    };
    expect(options(['vodka', 'whisky-bourbon', 'orange-juice'])).toEqual({
      single: [{ name: 'Vodka', count: 2 }, { name: 'Whiskey', count: 2 }],
      mixed: [],
    });
    expect(options(['london-dry-gin', 'campari', 'sweet-vermouth', 'soda-water'])).toEqual({
      single: [
        { name: 'Campari', count: 1 },
        { name: 'Gin', count: 2 },
        { name: 'Sweet vermouth', count: 0 },
      ],
      mixed: [
        { name: 'Campari + Gin + Sweet vermouth', count: 1 },
        { name: 'Campari + Sweet vermouth', count: 2 },
      ],
    });

    const gin: Ingredient = { ...byId.get('vodka')!, id: 'personal-gin', name: 'Gin' };
    const withGin = new Map(byId).set(gin.id, gin);
    expect(options(['personal-gin', 'soda-water'], withGin).single).toEqual([{ name: 'Gin', count: 0 }]);
    expect(recipeType(personal('cocktail', ['personal-gin', 'vodka']), withGin)).toBe('Gin + Vodka');
  });

  it('lists the best rated drinks first', () => {
    const top = sortForMenu(recipes);
    expect(top.slice(0, 3).map((r) => r.name)).toEqual(['Amaretto Sour', 'Americano', 'Aperol Spritz']);
    expect(top.slice(0, 35).every((r) => r.rating === 5)).toBe(true);
    expect(top[35].rating).toBe(4);
  });

  it('puts favourites above better rated drinks, best rated favourite first', () => {
    const byRating = sortForMenu(recipes);
    const worst = byRating[byRating.length - 1];
    const middle = byRating.find((r) => r.rating === 4)!;
    const sorted = sortForMenu(recipes, [worst.id, middle.id]);
    expect(sorted.slice(0, 3)).toEqual([middle, worst, byRating[0]]);
    expect(sorted).toHaveLength(recipes.length);
  });
});
