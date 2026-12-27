import { describe, expect, it } from 'vitest';
import { CATALOGUE_VERSION, RETIRED_INGREDIENTS, SEED_INGREDIENTS, SEED_RECIPES } from '../data/seed';
import type { Recipe } from '../types/models';
import { defaultPumpConfigs } from '../types/pumps';
import { buildIngredientList, buildRecipeList, isCurrentCatalogue } from './catalogue';

const recipe = (id: string, patch: Partial<Recipe> = {}): Recipe => ({ ...SEED_RECIPES[0], id, ...patch });
const ids = (list: Array<{ id: string }>) => list.map((i) => i.id);

describe('isCurrentCatalogue', () => {
  it('rejects documents left over from an older catalogue', () => {
    expect(isCurrentCatalogue({})).toBe(false);
    expect(isCurrentCatalogue({ catalogueVersion: CATALOGUE_VERSION - 1 })).toBe(false);
    expect(isCurrentCatalogue({ catalogueVersion: CATALOGUE_VERSION })).toBe(true);
  });
});

describe('buildRecipeList', () => {
  it('leaves out personal copies of retired drinks', () => {
    const list = buildRecipeList(
      [recipe('mojito'), recipe('personal-1')],
      [recipe('v01')],
      [],
      new Set(['mojito']),
    );
    expect(ids(list)).toEqual(['personal-1', 'v01']);
  });

  it('shows a shared recipe once', () => {
    const list = buildRecipeList([recipe('personal-1', { sharedId: 'c1' })], [], [recipe('c1'), recipe('c2')], new Set());
    expect(ids(list)).toEqual(['personal-1', 'c2']);
  });
});

describe('buildIngredientList', () => {
  const build = (recipes: Recipe[], pumps = defaultPumpConfigs()) =>
    buildIngredientList([], SEED_INGREDIENTS, RETIRED_INGREDIENTS, recipes, pumps);

  it('shows only the eight workbook ingredients', () => {
    expect(build(SEED_RECIPES)).toHaveLength(8);
  });

  it('keeps a retired ingredient while a pump or recipe uses it', () => {
    const pumps = defaultPumpConfigs();
    pumps[0].ingredientId = 'white-rum';
    expect(ids(build([], pumps))).toContain('white-rum');
    expect(ids(build([recipe('p', { ingredients: [{ ingredientId: 'white-rum', ml: 40 }] })]))).toContain('white-rum');
  });

  it('converts ingredients saved with three default amounts', () => {
    const { defaultMl: _drop, ...rest } = SEED_INGREDIENTS[0];
    const stored = { ...rest, id: 'personal-x', defaultMediumMl: 45 } as unknown as (typeof SEED_INGREDIENTS)[0];
    expect(buildIngredientList([stored], [], [], [], defaultPumpConfigs())[0].defaultMl).toBe(45);
  });
});
