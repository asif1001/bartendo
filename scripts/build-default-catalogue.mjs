#!/usr/bin/env node
/**
 * Builds the default catalogue (app seed + Firestore import file) from the
 * recipe workbooks data/Cocktail_Recipes.xlsx and data/Mocktail_Recipes.xlsx.
 *
 * To add or change drinks: edit the "All Cocktails" or "All Mocktails" sheet (or
 * replace the file with a newer copy that keeps the same headings) and run
 *
 *   npm i --no-save xlsx && npm run catalogue:build
 *
 * Sheet format, one drink per row:
 *   Recipe ID | Cocktail name / Mocktail name | Alcohol base (None = mocktail) | <Ingredient> (ml) … | Total (ml)
 *   | Serving note | Fame rating (★★★☆☆ or 1–5)
 * Every "<name> (ml)" column except "Total (ml)" is an ingredient, so a new
 * ingredient only needs a new column. 0 or blank means "not used".
 *
 * Photo of a drink, first match wins:
 *   1. public/drinks/<recipe id in lower case>.jpg, e.g. public/drinks/v07.jpg
 *   2. IMAGE_BY_RECIPE below
 *   3. a photo of a similar-looking drink, chosen from its ingredients
 *
 * Drinks and ingredients that disappear from the workbooks move to "retired",
 * so pumps and personal recipes that still use them keep a readable name.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKBOOKS = [
  { file: 'data/Cocktail_Recipes.xlsx', sheet: 'All Cocktails', nameColumn: 'Cocktail name' },
  { file: 'data/Mocktail_Recipes.xlsx', sheet: 'All Mocktails', nameColumn: 'Mocktail name' },
];
const OUT_SEED = resolve(root, 'src/data/defaultCatalogue.json');
const OUT_IMPORT = resolve(root, 'docs/default-catalogue-import.json');

const MIN_INGREDIENTS = 2;
const MAX_INGREDIENTS = 8;
const MAX_SERVE_ML = 250;

const slug = (name) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const normalizeName = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/* ------------------------------ ingredients ------------------------------ */

/** Keeps ids that existing pump assignments already use. */
const ID_BY_NAME = { whiskey: 'whisky-bourbon' };

const KNOWN = {
  vodka: { category: 'spirit', colour: '#93c5fd' },
  whiskey: { category: 'spirit', colour: '#b45309' },
  'orange juice': { category: 'juice', colour: '#fb923c' },
  'cranberry juice': { category: 'juice', colour: '#e11d48' },
  'apple juice': { category: 'juice', colour: '#eab308' },
  'lemon juice': { category: 'juice', colour: '#fde047' },
  'sugar syrup': { category: 'syrup', colour: '#fcd34d' },
  'soda water': { category: 'mixer', colour: '#38bdf8' },
};

const DEFAULT_ML = { spirit: 40, liqueur: 30, juice: 80, syrup: 10, mixer: 80, wine: 80, other: 20 };

/** Best guess for ingredients added to the workbook later. */
function guessCategory(name) {
  if (/syrup|grenadine|honey/.test(name)) return 'syrup';
  if (/juice|puree/.test(name)) return 'juice';
  if (/vodka|whisk|bourbon|gin\b|rum\b|tequila|brandy|cognac/.test(name)) return 'spirit';
  if (/liqueur|triple sec|cura[cç]ao|aperol|campari|amaretto|vermouth/.test(name)) return 'liqueur';
  if (/wine|prosecco|champagne/.test(name)) return 'wine';
  if (/soda|water|cola|tonic|lemonade|ginger|milk|cream/.test(name)) return 'mixer';
  return 'other';
}

function makeIngredient(name) {
  const normalizedName = normalizeName(name);
  const known = KNOWN[normalizedName];
  const category = known?.category ?? guessCategory(normalizedName);
  return {
    id: ID_BY_NAME[normalizedName] ?? slug(name),
    name: name.trim(),
    normalizedName,
    category,
    isAlcoholic: ['spirit', 'liqueur', 'wine'].includes(category),
    colour: known?.colour ?? '#94a3b8',
    source: 'default',
    isActive: true,
    defaultMl: DEFAULT_ML[category],
  };
}

/* --------------------------------- photos -------------------------------- */

const IMAGE_BY_RECIPE = {
  V01: 'screwdriver',
  W19: 'whiskey-sour',
  MT12: 'w18',
};

/** Photos in public/drinks grouped by what the drink in them looks like. */
const LOOKS = {
  orange: ['harvey-wallbanger', 'orangeade', 'screwdriver', 'apello', 'mimosa'],
  red: ['sea-breeze', 'bramble', 'cosmopolitan', 'pysch-vitamin-light'],
  sunset: ['sex-on-the-beach', 'afterglow', 'tequila-sunrise', 'paloma', 'salty-dog', 'greyhound'],
  apple: ['fruit-cooler', 'pegu-club', 'yellow-bird'],
  clear: ['gin-fizz', 'rail-splitter', 'kamikaze', 'gimlet', 'french-75'],
  amber: ['godfather', 'tequila-sour', 'whiskey-sour', 'dark-and-stormy', 'godmother'],
  whiskey: ['old-fashioned', 'dry-rob-roy', 'boulevardier', 'manhattan'],
};

/** The same for drinks without alcohol: no bottles or cocktail glasses in the photo. */
const MOCKTAIL_LOOKS = {
  orange: ['orangeade', 'harvey-wallbanger', 'apello', 'screwdriver'],
  red: ['v02', 'strawberry-lemonade', 'sea-breeze', 'pysch-vitamin-light', 'bramble'],
  sunset: ['tequila-sunrise', 'afterglow', 'sex-on-the-beach', 'greyhound', 'salty-dog', 'paloma'],
  apple: ['w18', 'fruit-cooler', 'tequila-sour'],
  clear: ['rail-splitter', 'gin-fizz', 'w41'],
};

function lookOf(amounts) {
  const ml = (name) => amounts.get(name) ?? 0;
  if (ml('cranberry juice') > 0) {
    return ml('orange juice') > 0 || ml('apple juice') > 0 ? 'sunset' : 'red';
  }
  if (ml('orange juice') > 0) return 'orange';
  if (ml('apple juice') > 0) return 'apple';
  if (ml('whiskey') === 0) return 'clear';
  return ml('soda water') > 0 || ml('lemon juice') > 0 ? 'amber' : 'whiskey';
}

const lookCounter = {};
function photoFor(recipeId, amounts, alcoholic) {
  const own = `drinks/${recipeId.toLowerCase()}.jpg`;
  if (existsSync(resolve(root, 'public', own))) return own;
  let photo = IMAGE_BY_RECIPE[recipeId];
  if (!photo) {
    const look = lookOf(amounts);
    const photos = (alcoholic ? LOOKS : MOCKTAIL_LOOKS)[look];
    const counter = `${alcoholic}:${look}`;
    lookCounter[counter] = (lookCounter[counter] ?? -1) + 1;
    photo = photos[lookCounter[counter] % photos.length];
  }
  const path = `drinks/${photo}.jpg`;
  if (!existsSync(resolve(root, 'public', path))) throw new Error(`${recipeId}: missing photo ${path}`);
  return path;
}

/* -------------------------------- workbook ------------------------------- */

function readSheet({ file, sheet, nameColumn }) {
  const wb = XLSX.read(readFileSync(resolve(root, file)));
  if (!wb.Sheets[sheet]) throw new Error(`Sheet "${sheet}" not found in ${file}`);
  const grid = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' });
  const headerIndex = grid.findIndex((row) => row.some((c) => String(c).trim() === 'Recipe ID'));
  if (headerIndex < 0) throw new Error(`${file}: heading row with "Recipe ID" not found`);
  const header = grid[headerIndex].map((c) => String(c).trim());
  const column = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`${file}: column "${name}" not found`);
    return i;
  };
  return {
    rows: grid.slice(headerIndex + 1),
    COL: {
      id: column('Recipe ID'),
      name: column(nameColumn),
      base: column('Alcohol base'),
      note: column('Serving note'),
      rating: column('Fame rating'),
    },
    ingredientColumns: header
      .map((title, index) => ({ index, name: title.match(/^(.+?)\s*\(ml\)$/i)?.[1] }))
      .filter((c) => c.name && c.name.toLowerCase() !== 'total')
      .map((c) => ({ index: c.index, ingredient: makeIngredient(c.name) })),
  };
}

function parseRating(value, label) {
  const text = String(value).trim();
  const rating = /★/.test(text) ? (text.match(/★/g) ?? []).length : Number(text);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error(`${label}: rating "${text}" is not 1-5 stars`);
  }
  return rating;
}

function describe(used, note) {
  const spiritsFirst = [...used].sort((a, b) => b.ingredient.isAlcoholic - a.ingredient.isAlcoholic);
  const names = spiritsFirst.map(({ ingredient }) =>
    ingredient.category === 'spirit' ? ingredient.name : ingredient.name.toLowerCase(),
  );
  const joined = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`;
  const list = joined[0].toUpperCase() + joined.slice(1);
  return /^proposed/i.test(note) || !note ? list : `${list} ${note}.`;
}

const recipes = [];
const seenIds = new Set();
const allIngredients = new Map();
const sheetRows = WORKBOOKS.map(readSheet).flatMap(({ rows, ...sheet }) => {
  for (const { ingredient } of sheet.ingredientColumns) allIngredients.set(ingredient.id, ingredient);
  return rows.map((row) => ({ row, ...sheet }));
});
for (const { row, COL, ingredientColumns } of sheetRows) {
  const sourceId = String(row[COL.id]).trim();
  if (!sourceId) continue;
  const name = String(row[COL.name]).trim();
  const label = `${sourceId} ${name}`;
  const id = slug(sourceId);
  if (!name) throw new Error(`${sourceId}: name is missing`);
  if (seenIds.has(id)) throw new Error(`${label}: duplicate Recipe ID`);
  seenIds.add(id);

  const used = [];
  for (const { index, ingredient } of ingredientColumns) {
    const ml = row[index] === '' ? 0 : Number(row[index]);
    if (!Number.isFinite(ml) || ml < 0) throw new Error(`${label}: invalid ${ingredient.name} amount`);
    if (ml > 0) used.push({ ingredient, ml });
  }
  if (used.length < MIN_INGREDIENTS || used.length > MAX_INGREDIENTS) {
    throw new Error(`${label}: ${used.length} ingredients (allowed ${MIN_INGREDIENTS}-${MAX_INGREDIENTS})`);
  }
  const totalMl = used.reduce((sum, u) => sum + u.ml, 0);
  if (totalMl > MAX_SERVE_ML) throw new Error(`${label}: total ${totalMl} ml is over ${MAX_SERVE_ML} ml`);

  const alcoholic = used.some((u) => u.ingredient.isAlcoholic);
  const base = String(row[COL.base]).trim();
  recipes.push({
    id,
    name,
    category: alcoholic ? 'cocktail' : 'mocktail',
    base: /^(none)?$/i.test(base) ? undefined : base,
    rating: parseRating(row[COL.rating], label),
    description: describe(used, String(row[COL.note]).trim()),
    source: 'default',
    image: photoFor(sourceId, new Map(used.map((u) => [u.ingredient.normalizedName, u.ml])), alcoholic),
    ingredients: used.map((u) => ({ ingredientId: u.ingredient.id, ml: u.ml })),
    totalMl,
    isActive: true,
    version: 1,
    sourceRecipeId: sourceId,
  });
}

const usedIngredientIds = new Set(recipes.flatMap((r) => r.ingredients.map((i) => i.ingredientId)));
const ingredients = [...allIngredients.values()].filter((i) => usedIngredientIds.has(i.id));

/* ---------------------- retired items and version ------------------------ */

const previous = existsSync(OUT_SEED) ? JSON.parse(readFileSync(OUT_SEED, 'utf8')) : {};
const retiredIngredients = new Map(
  [...(previous.retired?.ingredients ?? []), ...(previous.ingredients ?? [])]
    .filter((i) => !usedIngredientIds.has(i.id))
    .map((i) => [
      i.id,
      {
        id: i.id,
        name: i.name,
        normalizedName: i.normalizedName,
        category: i.category,
        isAlcoholic: i.isAlcoholic,
        colour: i.colour,
        source: 'default',
        isActive: true,
        defaultMl: i.defaultMl ?? i.defaultMediumMl,
      },
    ]),
);
const retired = {
  ingredients: [...retiredIngredients.values()],
  recipeIds: [
    ...new Set([
      ...(previous.retired?.recipeIds ?? []),
      ...(previous.recipes ?? []).map((r) => r.id),
    ]),
  ].filter((id) => !seenIds.has(id)),
};

const content = JSON.stringify({ ingredients, recipes, retired });
const previousContent = JSON.stringify({
  ingredients: previous.ingredients,
  recipes: previous.recipes,
  retired: previous.retired,
});
const previousVersion = previous.catalogueVersion ?? 1;
/** Goes up on every change; the app ignores older copies cached or in Firestore. */
const catalogueVersion = content === previousContent ? previousVersion : previousVersion + 1;

/* -------------------------------- outputs -------------------------------- */

writeFileSync(
  OUT_SEED,
  `${JSON.stringify({ generatedFrom: WORKBOOKS.map((w) => w.file), catalogueVersion, ingredients, recipes, retired }, null, 2)}\n`,
);

/* Firestore import format (scripts/import-recipes.mjs) */
writeFileSync(
  OUT_IMPORT,
  `${JSON.stringify(
    {
      catalogueVersion,
      ingredients: ingredients.map(({ id, ...i }) => ({ ingredientId: id, ...i, imagePath: null })),
      recipes: recipes.map(({ id, image, ...r }) => ({ recipeId: id, ...r, imagePath: image })),
    },
    null,
    2,
  )}\n`,
);

console.log(`Catalogue version ${catalogueVersion}: ${recipes.length} drinks, ${ingredients.length} ingredients`);
console.log(`Retired: ${retired.recipeIds.length} drinks, ${retired.ingredients.length} ingredients`);
