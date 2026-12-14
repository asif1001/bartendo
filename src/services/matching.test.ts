import { describe, expect, it } from 'vitest';
import { getAvailableRecipes, isRecipeValidForMatching } from './matching';
import catalogue from '../data/defaultCatalogue.json';
import type { PumpConfig } from '../types/pumps';
import type { Recipe } from '../types/models';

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
  it('contains the approved workbook catalogue', () => {
    expect(catalogue.ingredients.length).toBe(127);
    expect(catalogue.recipes.length).toBe(39);
    expect(recipes.filter((r) => r.category === 'cocktail')).toHaveLength(24);
    expect(recipes.filter((r) => r.category === 'mocktail')).toHaveLength(15);
  });

  it('every recipe has 2-8 unique, existing, positive ingredients', () => {
    const ingredientIds = new Set(catalogue.ingredients.map((i) => i.id));
    const recipeIds = new Set<string>();
    for (const r of recipes) {
      expect(recipeIds.has(r.id), `duplicate recipe id ${r.id}`).toBe(false);
      recipeIds.add(r.id);
      expect(isRecipeValidForMatching(r), `${r.name} invalid for matching`).toBe(true);
      expect(r.ingredients.length).toBeGreaterThanOrEqual(2);
      expect(r.ingredients.length).toBeLessThanOrEqual(8);
      const ids = r.ingredients.map((i) => i.ingredientId);
      expect(new Set(ids).size, `${r.name} duplicate ingredients`).toBe(ids.length);
      for (const item of r.ingredients) {
        expect(ingredientIds.has(item.ingredientId), `${r.name}: unknown ${item.ingredientId}`).toBe(true);
        expect(item.smallMl).toBeGreaterThan(0);
        expect(item.mediumMl).toBeGreaterThan(0);
        expect(item.largeMl).toBeGreaterThan(0);
      }
      expect(r.totalMediumMl).toBe(r.ingredients.reduce((s, i) => s + i.mediumMl, 0));
    }
  });
});

describe('getAvailableRecipes — shelf matching', () => {
  it('shows no drinks when nothing is assigned', () => {
    expect(getAvailableRecipes(recipes, shelf([]))).toHaveLength(0);
  });

  it('shows no drinks with a single ingredient', () => {
    expect(getAvailableRecipes(recipes, shelf(['white-rum']))).toHaveLength(0);
  });

  it('shows only fully-matching drinks for a mojito shelf (both categories)', () => {
    const result = getAvailableRecipes(
      recipes,
      shelf(['white-rum', 'lime-juice', 'mint-syrup', 'soda-water']),
    );
    expect(names(result)).toEqual(['Classic Mojito', 'Virgin Mojito']);
    expect(result.map((r) => r.category).sort()).toEqual(['cocktail', 'mocktail']);
  });

  it('unassigned pump slots and unrelated ingredients do not hide matching drinks', () => {
    const result = getAvailableRecipes(
      recipes,
      shelf(['vodka', 'orange-juice', null, null, null, null, null, null]),
    );
    expect(names(result)).toEqual(['Screwdriver']);
  });

  it('disabled pumps do not count their ingredient as available', () => {
    const pumps = shelf(['white-rum', 'lime-juice', 'mint-syrup', 'soda-water']);
    pumps[3].isEnabled = false; // soda water disabled
    const result = getAvailableRecipes(recipes, pumps);
    expect(names(result)).toEqual([]);
  });

  it('shows matching drinks from both categories for an 8-bottle shelf', () => {
    const result = getAvailableRecipes(
      recipes,
      shelf([
        'white-rum',
        'lime-juice',
        'mint-syrup',
        'soda-water',
        'vodka',
        'orange-juice',
        'cranberry-juice',
        'lemon-juice',
      ]),
    );
    expect(names(result)).toEqual([
      'Classic Mojito',
      'Cranberry Spritzer',
      'Screwdriver',
      'Virgin Mojito',
    ]);
  });

  it('removing an ingredient hides the affected drinks immediately', () => {
    const full = shelf(['white-rum', 'lime-juice', 'mint-syrup', 'soda-water']);
    expect(getAvailableRecipes(recipes, full)).toHaveLength(2);
    full[0].ingredientId = null; // remove white rum
    expect(names(getAvailableRecipes(recipes, full))).toEqual(['Virgin Mojito']);
    full[1].ingredientId = null; // remove lime juice
    expect(names(getAvailableRecipes(recipes, full))).toEqual([]);
  });

  it('reassigning an ingredient brings matching drinks back', () => {
    const pumps = shelf([]);
    expect(getAvailableRecipes(recipes, pumps)).toHaveLength(0);
    pumps[4].ingredientId = 'vodka';
    pumps[5].ingredientId = 'orange-juice';
    expect(names(getAvailableRecipes(recipes, pumps))).toEqual(['Screwdriver']);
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
