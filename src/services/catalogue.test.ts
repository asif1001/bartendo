import { describe, expect, it } from 'vitest';
import { CATALOGUE_VERSION, RETIRED_INGREDIENTS, SEED_INGREDIENTS, SEED_RECIPES } from '../data/seed';
import type { Recipe } from '../types/models';
import { defaultPumpConfigs } from '../types/pumps';
import { buildIngredientList, buildRecipeList, findOriginal, isCurrentCatalogue } from './catalogue';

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

describe('editing a shared drink', () => {
  it('shows the edited copy instead of the original, which can still be found', () => {
    const original = recipe('v01', { name: 'Original' });
    const edited = recipe('v01', { name: 'Edited', source: 'personal' });
    expect(buildRecipeList([edited], [original], [], new Set())).toEqual([edited]);
    expect(findOriginal('v01', [original], [])).toBe(original);
    expect(findOriginal('c1', [original], [recipe('c1')])?.id).toBe('c1');
    expect(findOriginal('personal-1', [original], [])).toBeUndefined();
  });
});

describe('buildIngredientList', () => {
  const build = (recipes: Recipe[], pumps = defaultPumpConfigs()) =>
    buildIngredientList([], SEED_INGREDIENTS, RETIRED_INGREDIENTS, recipes, pumps);

  it('shows only the workbook ingredients, not retired or manual-only ones', () => {
    expect(build(SEED_RECIPES)).toEqual(SEED_INGREDIENTS);
    expect(SEED_INGREDIENTS).toHaveLength(73);
    expect(ids(SEED_INGREDIENTS)).not.toContain('coconut-cream');
  });

  it('keeps a retired ingredient while a pump or recipe uses it', () => {
    const pumps = defaultPumpConfigs();
    pumps[0].ingredientId = 'aged-rum';
    expect(ids(build([], pumps))).toContain('aged-rum');
    expect(ids(build([recipe('p', { ingredients: [{ ingredientId: 'aged-rum', ml: 40 }] })]))).toContain('aged-rum');
  });

  it('converts ingredients saved with three default amounts', () => {
    const { defaultMl: _drop, ...rest } = SEED_INGREDIENTS[0];
    const stored = { ...rest, id: 'personal-x', defaultMediumMl: 45 } as unknown as (typeof SEED_INGREDIENTS)[0];
    expect(buildIngredientList([stored], [], [], [], defaultPumpConfigs())[0].defaultMl).toBe(45);
  });
});
