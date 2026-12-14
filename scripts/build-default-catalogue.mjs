#!/usr/bin/env node
/**
 * Builds the default catalogue (seed + Firestore import file) from the
 * approved recipe workbook:
 *   data/8_Pump_Bartender_Recipe_Database.xlsx
 *
 * Usage:  npm i --no-save xlsx  &&  node scripts/build-default-catalogue.mjs
 *
 * - Reads the Ingredient Library, Cocktail Recipes (Light/Standard/Hard),
 *   Mocktail Recipes and Drink Menu sheets.
 * - Resolves recipe-sheet short names to canonical library names and adds the
 *   three recipe-sheet ingredients that were missing from the library.
 * - Validates 2–8 unique ingredients per recipe and positive amounts.
 * - Writes src/data/defaultCatalogue.json (app seed) and
 *   docs/default-catalogue-import.json (input for scripts/import-recipes.mjs).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const XLSX_PATH = resolve(root, 'data/8_Pump_Bartender_Recipe_Database.xlsx');
const OUT_SEED = resolve(root, 'src/data/defaultCatalogue.json');
const OUT_IMPORT = resolve(root, 'docs/default-catalogue-import.json');

/* ----------------------------- normalisation ----------------------------- */

const slug = (name) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const normalizeName = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Recipe-sheet short names -> canonical Ingredient Library names. */
const ALIASES = {
  'Fresh lime juice': 'Lime juice',
  'Blue curaçao': 'Blue curaçao (alcoholic)',
  Tequila: 'Tequila blanco',
  Whiskey: 'Whisky / bourbon',
  'Egg white (optional)': 'Egg white / pasteurised egg white',
  Gin: 'London dry gin',
  'Orange curaçao': 'Cointreau / orange liqueur',
  'Orgeat syrup': 'Orgeat (almond) syrup',
};

/** Ingredients referenced by recipes but absent from the library. */
const SUPPLEMENTAL = [
  { name: 'Apple liqueur', type: 'Liqueur / aperitif', alcohol: 'Yes', category: 'Liqueurs & aperitifs', colour: '#84cc16' },
  { name: 'Berry syrup', type: 'Syrup', alcohol: 'No', category: 'Syrups & sweeteners', colour: '#be123c' },
  { name: 'Cucumber juice', type: 'Juice / puree', alcohol: 'No', category: 'Fruit juices & purees', colour: '#86efac' },
];

/** Workbook recipes -> existing project drink photos in public/drinks. */
const IMAGE_BY_RECIPE = {
  'classic-mojito': 'mojito',
  'blue-lagoon': 'blue-lagoon',
  margarita: 'margarita',
  cosmopolitan: 'cosmopolitan',
  'sex-on-the-beach': 'sex-on-the-beach',
  'pina-colada': 'pina-colada',
  daiquiri: 'daiquiri',
  'whiskey-sour': 'whiskey-sour',
  'tequila-sunrise': 'tequila-sunrise',
  screwdriver: 'screwdriver',
  'gin-fizz': 'gin-fizz',
  'tom-collins': 'tom-collins',
  'dark-n-stormy': 'dark-and-stormy',
  'cuba-libre': 'cuba-libre',
  'long-island-iced-tea': 'long-island-iced-tea',
  paloma: 'paloma',
  'mai-tai': 'mai-tai',
};

const CATEGORY_MAP = {
  Spirit: 'spirit',
  'Liqueur / aperitif': 'liqueur',
  'Juice / puree': 'juice',
  Syrup: 'syrup',
  Mixer: 'mixer',
  'Bitters / modifier': 'other',
  'Fresh garnish': 'other',
  'Garnish / finishing': 'other',
  'Dairy / creamy mixer': 'mixer',
  'Specialty / manual': 'other',
};

const PALETTE = {
  spirit: ['#d97706', '#b45309', '#a16207', '#92400e', '#ca8a04'],
  liqueur: ['#f97316', '#fb923c', '#c2410c', '#e11d48', '#7c3aed', '#0d9488'],
  juice: ['#f59e0b', '#facc15', '#fde047', '#fb7185', '#84cc16', '#fb923c'],
  syrup: ['#dc2626', '#be123c', '#7c3aed', '#0ea5e9', '#16a34a', '#eab308'],
  mixer: ['#38bdf8', '#bae6fd', '#d97706', '#f472b6', '#4ade80'],
  other: ['#94a3b8', '#64748b', '#a3b7c4'],
};

const DEFAULT_SIZES = {
  spirit: [30, 45, 60],
  liqueur: [15, 30, 45],
  juice: [20, 30, 45],
  syrup: [10, 15, 25],
  mixer: [60, 90, 120],
  other: [10, 20, 30],
};

const hash = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};

if (!existsSync(XLSX_PATH)) {
  console.error('Workbook not found:', XLSX_PATH);
  process.exit(1);
}
const wb = XLSX.readFile(XLSX_PATH);
const sheetRows = (name) =>
  XLSX.utils
    .sheet_to_json(wb.Sheets[name], { defval: '' })
    .filter((r) => String(r['Ingredient'] ?? r['Recipe ID'] ?? '').trim() !== '');

/* ------------------------------ ingredients ------------------------------ */

const libraryRows = sheetRows('Ingredient Library');
const ingredients = [];
const byName = new Map();
const usedIds = new Set();

function makeIngredient({ name, type, alcohol, colour }) {
  const category = CATEGORY_MAP[type] ?? 'other';
  const idBase = slug(name) || `ingredient-${ingredients.length + 1}`;
  let id = idBase;
  let n = 2;
  while (usedIds.has(id)) id = `${idBase}-${n++}`;
  usedIds.add(id);
  const [Sm, Md, Lg] = DEFAULT_SIZES[category] ?? DEFAULT_SIZES.other;
  const palette = PALETTE[category] ?? PALETTE.other;
  return {
    id,
    name: name.trim(),
    normalizedName: normalizeName(name),
    category,
    isAlcoholic: alcohol === 'Yes',
    colour: colour ?? palette[hash(name) % palette.length],
    source: 'default',
    isActive: true,
    defaultSmallMl: Sm,
    defaultMediumMl: Md,
    defaultLargeMl: Lg,
  };
}

for (const row of libraryRows) {
  const name = String(row['Ingredient']).trim();
  if (byName.has(name)) continue;
  const ing = makeIngredient({
    name,
    type: String(row['Ingredient Type']).trim(),
    alcohol: String(row['Contains Alcohol?']).trim(),
  });
  byName.set(name, ing);
  ingredients.push(ing);
}
for (const s of SUPPLEMENTAL) {
  if (byName.has(s.name)) continue;
  const ing = makeIngredient({ name: s.name, type: s.type, alcohol: s.alcohol, colour: s.colour });
  byName.set(s.name, ing);
  ingredients.push(ing);
}

function resolveIngredient(name) {
  const canonical = ALIASES[name] ?? name;
  const ing = byName.get(canonical) ?? byName.get(name);
  if (!ing) throw new Error(`Unknown ingredient in recipe: "${name}"`);
  return ing;
}

/* -------------------------------- recipes -------------------------------- */

const menuRows = sheetRows('Drink Menu');
const serviceNote = new Map(menuRows.map((r) => [r['Recipe ID'], String(r['Service note'] ?? '').trim()]));
const manualGarnish = new Map(menuRows.map((r) => [r['Recipe ID'], String(r['Garnish / manual items'] ?? '').trim()]));
const drinkType = new Map(menuRows.map((r) => [r['Recipe ID'], String(r['Type'] ?? '').trim().toLowerCase()]));

const cocktailsRaw = sheetRows('Cocktail Recipes');
const mocktailsRaw = sheetRows('Mocktail Recipes');

const recipes = [];
const recipeIdSet = new Set();

function nextRecipeId(name) {
  const base = slug(name) || `recipe-${recipes.length + 1}`;
  let id = base;
  let n = 2;
  while (recipeIdSet.has(id)) id = `${base}-${n++}`;
  recipeIdSet.add(id);
  return id;
}

const cleanDescription = (text) => {
  const s = text
    .replace(/,?\s*garnish as listed on drink menu\.?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/[;,.\s]+$/g, '')
    .trim()
    .slice(0, 149);
  return s ? `${s}${/[.!?]$/.test(s) ? '' : '.'}` : '';
};

/* Cocktails: Light -> small, Standard -> medium, Hard -> large */
{
  const groups = new Map();
  for (const r of cocktailsRaw) {
    const key = `${r['Recipe ID']}|${r['Drink Name']}`;
    if (!groups.has(key)) groups.set(key, { id: r['Recipe ID'], name: r['Drink Name'], Light: [], Standard: [], Hard: [] });
    const amount = Number(r['Amount (ml)']);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid amount for ${key} ${r['Ingredient']}`);
    const rec = groups.get(key);
    if (!rec[r['Strength']]) throw new Error(`Unknown strength "${r['Strength']}" in ${key}`);
    rec[r['Strength']].push({ name: String(r['Ingredient']).trim(), ml: amount, note: String(r['Method / service note'] ?? '').trim() });
  }
  for (const rec of groups.values()) {
    const light = new Map(rec.Light.map((i) => [i.name, i.ml]));
    const std = new Map(rec.Standard.map((i) => [i.name, i.ml]));
    const hard = new Map(rec.Hard.map((i) => [i.name, i.ml]));
    const order = rec.Standard.map((i) => i.name);
    if (order.length < 2 || order.length > 8) throw new Error(`${rec.name}: ingredient count ${order.length} outside 2-8`);
    if (new Set(order).size !== order.length) throw new Error(`${rec.name}: duplicate ingredient`);
    for (const n of order) {
      if (!light.has(n) || !hard.has(n)) throw new Error(`${rec.name}: "${n}" missing in Light/Hard variants`);
    }
    if (light.size !== order.length || hard.size !== order.length) throw new Error(`${rec.name}: variant ingredients differ`);
    const rows = order.map((n) => ({
      ingredient: resolveIngredient(n),
      smallMl: light.get(n),
      mediumMl: std.get(n),
      largeMl: hard.get(n),
    }));
    const id = nextRecipeId(rec.name);
    const total = (k) => rows.reduce((s, r) => s + r[k], 0);
    const method = rec.Standard[0]?.note || '';
    recipes.push({
      id,
      name: rec.name.trim(),
      category: 'cocktail',
      description: cleanDescription(method),
      source: 'default',
      image: IMAGE_BY_RECIPE[id] ? `drinks/${IMAGE_BY_RECIPE[id]}.jpg` : undefined,
      ingredients: rows.map((r) => ({
        ingredientId: r.ingredient.id,
        smallMl: r.smallMl,
        mediumMl: r.mediumMl,
        largeMl: r.largeMl,
      })),
      totalSmallMl: total('smallMl'),
      totalMediumMl: total('mediumMl'),
      totalLargeMl: total('largeMl'),
      isActive: true,
      version: 1,
      variantKind: 'strength',
      sourceRecipeId: rec.id,
    });
  }
}

/* Mocktails: single amount -> stored identically in all three columns,
 * variantKind "single" so the UI shows one "Standard" serve. */
{
  const groups = new Map();
  for (const r of mocktailsRaw) {
    const key = `${r['Recipe ID']}|${r['Drink Name']}`;
    if (!groups.has(key)) groups.set(key, { id: r['Recipe ID'], name: r['Drink Name'], rows: [], note: '' });
    const amount = Number(r['Amount (ml)']);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid amount for ${key} ${r['Ingredient']}`);
    const rec = groups.get(key);
    rec.rows.push({ name: String(r['Ingredient']).trim(), ml: amount });
    rec.note = rec.note || String(r['Method / service note'] ?? '').trim();
  }
  for (const rec of groups.values()) {
    const order = rec.rows.map((i) => i.name);
    if (order.length < 2 || order.length > 8) throw new Error(`${rec.name}: ingredient count ${order.length} outside 2-8`);
    if (new Set(order).size !== order.length) throw new Error(`${rec.name}: duplicate ingredient`);
    const rows = rec.rows.map((i) => ({ ingredient: resolveIngredient(i.name), ml: i.ml }));
    const id = nextRecipeId(rec.name);
    const total = rows.reduce((s, r) => s + r.ml, 0);
    recipes.push({
      id,
      name: rec.name.trim(),
      category: 'mocktail',
      description: cleanDescription(rec.note),
      source: 'default',
      image: IMAGE_BY_RECIPE[id] ? `drinks/${IMAGE_BY_RECIPE[id]}.jpg` : undefined,
      ingredients: rows.map((r) => ({
        ingredientId: r.ingredient.id,
        smallMl: r.ml,
        mediumMl: r.ml,
        largeMl: r.ml,
      })),
      totalSmallMl: total,
      totalMediumMl: total,
      totalLargeMl: total,
      isActive: true,
      version: 1,
      variantKind: 'single',
      sourceRecipeId: rec.id,
    });
  }
}

/* -------------------------------- outputs -------------------------------- */

const catalogue = {
  generatedFrom: 'data/8_Pump_Bartender_Recipe_Database.xlsx',
  generatedAt: new Date().toISOString().slice(0, 10),
  ingredients,
  recipes,
};
writeFileSync(OUT_SEED, JSON.stringify(catalogue, null, 2) + '\n');

/* Firestore import format (scripts/import-recipes.mjs) */
const importFile = {
  ingredients: ingredients.map((i) => ({
    ingredientId: i.id,
    name: i.name,
    normalizedName: i.normalizedName,
    category: i.category,
    isAlcoholic: i.isAlcoholic,
    imagePath: null,
    source: 'default',
    isActive: true,
  })),
  recipes: recipes.map((r) => ({
    recipeId: r.id,
    name: r.name,
    category: r.category,
    description: r.description,
    imagePath: r.image ?? null,
    ingredients: r.ingredients,
    totalSmallMl: r.totalSmallMl,
    totalMediumMl: r.totalMediumMl,
    totalLargeMl: r.totalLargeMl,
    variantKind: r.variantKind,
    isActive: true,
    version: 1,
  })),
};
writeFileSync(OUT_IMPORT, JSON.stringify(importFile, null, 2) + '\n');

const cocktails = recipes.filter((r) => r.category === 'cocktail');
const mocktails = recipes.filter((r) => r.category === 'mocktail');
console.log(`Ingredients: ${ingredients.length} (library ${libraryRows.length} + supplemental ${SUPPLEMENTAL.length})`);
console.log(`Recipes: ${recipes.length} (cocktails ${cocktails.length}, mocktails ${mocktails.length})`);
console.log(`Written: ${OUT_SEED}`);
console.log(`Written: ${OUT_IMPORT}`);
