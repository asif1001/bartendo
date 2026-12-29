#!/usr/bin/env node
/**
 * Builds the default catalogue (app seed + Firestore import file) from the
 * ingredient list data/Ingredients.xlsx and the drinks in data/Drinks.xlsx.
 *
 * To add or change drinks: edit the files (or replace them with newer copies
 * that keep the same headings) and run
 *
 *   npm i --no-save xlsx && npm run catalogue:build
 *
 * Ingredients.xlsx, sheets "Ingredients" and "Already in app", one per row:
 *   Ingredient name | Type (spirit, liqueur, wine, juice, syrup, mixer, other)
 *   | Contains alcohol? (Yes / No) | Usual amount per drink (mL)
 * Drinks.xlsx, sheet "Drinks", one drink per row:
 *   Recipe ID | Drink name | Type | Alcohol base | Star rating (1-5) | Total volume (ml)
 *   | Ingredient 1 | Quantity 1 (ml) … Ingredient 8 | Quantity 8 (ml) | Description
 *   Ingredient names must match the ingredient list exactly.
 *
 * Photo of a drink, first match wins:
 *   1. public/drinks/<recipe id in lower case>.jpg, e.g. public/drinks/dr207.jpg
 *   2. IMAGE_BY_RECIPE below
 *   3. the photo the drink already has
 *   4. a photo of a similar-looking drink, chosen from its ingredients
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
const DRINKS = { file: 'data/Drinks.xlsx', sheet: 'Drinks', firstColumn: 'Recipe ID' };
const STOCK_FILE = 'data/Ingredients.xlsx';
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

const previous = existsSync(OUT_SEED) ? JSON.parse(readFileSync(OUT_SEED, 'utf8')) : {};

const normalizeName = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/* -------------------------------- workbooks ------------------------------ */

function readSheet({ file, sheet, firstColumn }) {
  const wb = XLSX.read(readFileSync(resolve(root, file)));
  if (!wb.Sheets[sheet]) throw new Error(`Sheet "${sheet}" not found in ${file}`);
  const grid = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' });
  /** Heading text without the * that marks a required column. */
  const heading = (c) => String(c).replace(/\*\s*$/, '').trim();
  const headerIndex = grid.findIndex((row) => row.some((c) => heading(c) === firstColumn));
  if (headerIndex < 0) throw new Error(`${file}: heading row with "${firstColumn}" not found`);
  const header = grid[headerIndex].map(heading);
  /** Value of a column in a row, as trimmed text. */
  const cell = (row, name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`${file}: column "${name}" not found`);
    return String(row[i] ?? '').trim();
  };
  return { rows: grid.slice(headerIndex + 1).filter((row) => cell(row, firstColumn)), cell };
}

function yesNo(value, label) {
  if (!/^(yes|no)$/i.test(value)) throw new Error(`${label}: alcohol is "${value}", not Yes or No`);
  return /^yes$/i.test(value);
}

/* ------------------------------ ingredients ------------------------------ */

/**
 * Keeps the ids that pump assignments, personal recipes and photos already use
 * for the same liquid. Other ingredients get an id from their name.
 */
const ID_BY_NAME = {
  whiskey: 'whisky-bourbon',
  gin: 'london-dry-gin',
  'blue curaçao': 'blue-curacao-alcoholic',
  'aromatic bitters': 'angostura-aromatic-bitters',
  'coca-cola': 'cola',
  sprite: 'lemon-lime-soda',
  'ginger beer (alcohol-free)': 'ginger-beer',
  'drinking water': 'still-water',
  'lemonade (ready to drink)': 'lemonade',
  'grenadine (thin)': 'grenadine',
  'chilled espresso': 'espresso',
  'unsweetened iced tea': 'iced-tea',
  'ginger syrup (thin)': 'ginger-syrup',
  'mint syrup (thin)': 'mint-syrup',
  'raspberry syrup (thin)': 'raspberry-syrup',
  'vanilla syrup (thin)': 'vanilla-syrup',
  'elderflower syrup (thin)': 'elderflower-syrup',
  'orgeat (thin)': 'orgeat-almond-syrup',
  'rose syrup (thin)': 'rose-syrup',
};

const CATEGORIES = ['spirit', 'liqueur', 'wine', 'juice', 'syrup', 'mixer', 'other'];

/** What the liquid looks like, for the pour animation. */
const COLOURS = {
  '#93c5fd': ['vodka'],
  '#bfdbfe': ['gin', 'white rum', 'tequila blanco', 'mezcal', 'pisco', 'cachaça', 'triple sec', 'maraschino liqueur'],
  '#b45309': ['whiskey', 'bourbon whiskey', 'rye whiskey', 'spiced rum', 'cognac', 'amaretto'],
  '#92400e': ['dark rum', 'brandy', 'sweet vermouth', 'unsweetened iced tea'],
  '#d97706': ['scotch whisky', 'tequila reposado', 'ginger ale', 'orange curaçao'],
  '#dc2626': ['campari', 'grenadine (thin)', 'tomato juice'],
  '#f97316': ['aperol'],
  '#7f1d1d': ['aromatic bitters', 'alcohol-free bitters (0.0%)'],
  '#2563eb': ['blue curaçao'],
  '#57341f': ['coffee liqueur', 'chilled espresso', 'coca-cola'],
  '#fdba74': ['peach schnapps', 'peach juice'],
  '#fde68a': ['dry vermouth', 'prosecco', 'champagne', 'white wine', 'dry sherry', 'alcohol-free sparkling wine (0.0%)'],
  '#9f1239': ['red wine', 'crème de cassis', 'pomegranate juice'],
  '#fb923c': ['orange juice'],
  '#e11d48': ['cranberry juice', 'raspberry liqueur', 'raspberry syrup (thin)'],
  '#eab308': ['apple juice'],
  '#fde047': ['lemon juice', 'pineapple juice', 'lemonade (ready to drink)'],
  '#bef264': ['lime juice'],
  '#fbbf24': ['mango drink'],
  '#f59e0b': ['passion fruit juice', 'vanilla syrup (thin)', 'ginger syrup (thin)'],
  '#7e22ce': ['grape juice'],
  '#fb7185': ['guava juice', 'watermelon juice'],
  '#f9a8d4': ['rose syrup (thin)'],
  '#4ade80': ['mint syrup (thin)'],
  '#fcd34d': ['sugar syrup', 'ginger beer (alcohol-free)'],
  '#38bdf8': ['soda water', 'tonic water', 'sprite', 'drinking water', 'alcohol-free gin alternative (0.0%)'],
  '#e2e8f0': ['coconut water', 'elderflower liqueur', 'elderflower syrup (thin)', 'orgeat (thin)'],
};
const COLOUR_BY_NAME = Object.fromEntries(
  Object.entries(COLOURS).flatMap(([colour, names]) => names.map((name) => [name, colour])),
);

/** Ingredients by normalized name. */
const stock = new Map();
function addIngredients(sheet, firstColumn, columns) {
  const { rows, cell } = readSheet({ file: STOCK_FILE, sheet, firstColumn });
  for (const row of rows) {
    // the template's filled-in example row
    if (columns.check && /^example only/i.test(cell(row, columns.check))) continue;
    const name = cell(row, firstColumn);
    const normalizedName = normalizeName(name);
    if (stock.has(normalizedName)) throw new Error(`${STOCK_FILE}: ${name} is listed twice`);
    const category = cell(row, columns.type);
    if (!CATEGORIES.includes(category)) throw new Error(`${name}: unknown type "${category}"`);
    const defaultMl = Number(cell(row, columns.amount));
    if (!(defaultMl > 0 && defaultMl <= MAX_SERVE_ML)) throw new Error(`${name}: usual amount is missing or invalid`);
    const id = ID_BY_NAME[normalizedName] ?? slug(name);
    if ([...stock.values()].some((i) => i.id === id)) throw new Error(`${name}: id ${id} is used twice`);
    stock.set(normalizedName, {
      id,
      name,
      normalizedName,
      category,
      isAlcoholic: yesNo(cell(row, 'Contains alcohol?'), name),
      colour: COLOUR_BY_NAME[normalizedName] ?? '#94a3b8',
      source: 'default',
      isActive: true,
      defaultMl,
    });
  }
}
addIngredients('Already in app', 'Ingredient', { type: 'Type', amount: 'Usual amount (mL)' });
addIngredients('Ingredients', 'Ingredient name', { type: 'Type', amount: 'Usual amount per drink (mL)', check: 'Check' });

/* --------------------------------- photos -------------------------------- */

/** Drinks with a photo of the drink itself (or its closest classic). */
const IMAGE_BY_RECIPE = {
  V01: 'screwdriver',
  W19: 'whiskey-sour',
  MT12: 'w18',
  DR012: 'limeade',
  DR015: 'mississippi-planters-punch',
  DR016: 'tequila-sunrise',
  DR019: 'moscow-mule',
  DR021: 'mojito',
  DR207: 'negroni',
  DR208: 'margarita',
  DR209: 'old-fashioned',
  DR210: 'dry-martini',
  DR211: 'espresso-martini',
  DR212: 'daiquiri',
  DR213: 'aperol-spritz',
  DR215: 'manhattan',
  DR217: 'mojito',
  DR218: 'gimlet',
  DR219: 'americano',
  DR220: 'moscow-mule',
  DR221: 'boulevardier',
  DR222: 'french-75',
  DR223: 'gin-fizz',
  DR224: 'dry-martini',
  DR229: 'cuba-libre',
  DR230: 'bellini',
  DR231: 'sidecar',
  DR236: 'gin-tonic',
  DR237: 'cuba-libre',
  DR239: 'tequila-sunrise',
  DR240: 'cosmopolitan',
  DR241: 'black-russian',
  DR242: 'blue-lagoon',
  DR243: 'dark-and-stormy',
  DR248: 'mimosa',
  DR249: 'long-island-iced-tea',
  DR401: 'margarita',
  DR402: 'caipirinha',
  DR404: 'french-75',
  DR405: 'champagne-cocktail',
  DR408: 'bloody-mary',
  DR409: 'bramble',
  DR411: 'mai-tai',
  DR417: 'old-fashioned',
  DR418: 'manhattan',
  DR419: 'sidecar',
  DR420: 'boulevardier',
  DR421: 'whiskey-sour',
  DR422: 'moscow-mule',
  DR438: 'gin-tonic',
  DR440: 'moscow-mule',
  DR441: 'mimosa',
  DR442: 'bellini',
};

/** Photos in public/drinks grouped by what the drink in them looks like. */
const LOOKS = {
  cola: ['cuba-libre', 'coke-and-drops'],
  coffee: ['espresso-martini', 'black-russian'],
  blue: ['blue-lagoon'],
  tomato: ['bloody-mary'],
  tea: ['mississippi-planters-punch', 'long-island-iced-tea'],
  mint: ['mojito', 'caipirinha', 'limeade'],
  sparkling: ['french-75', 'champagne-cocktail'],
  sparklingOrange: ['mimosa'],
  sparklingPink: ['bellini'],
  orange: ['harvey-wallbanger', 'orangeade', 'screwdriver', 'amaretto-fizz', 'apello'],
  tropical: ['passion-fruit-martini', 'orangeade', 'apello', 'pegu-club', 'amaretto-fizz', 'yellow-bird'],
  red: ['sea-breeze', 'bramble', 'cosmopolitan', 'pysch-vitamin-light', 'v02'],
  pink: ['salty-dog', 'paloma', 'greyhound', 'afterglow', 'captain-kidds-punch'],
  sunset: ['sex-on-the-beach', 'afterglow', 'tequila-sunrise', 'salty-dog', 'singapore-sling'],
  apple: ['w18', 'tequila-sour', 'fruit-cooler', 'whiskey-sour'],
  ginger: ['dark-and-stormy', 'moscow-mule', 'tom-collins'],
  amber: ['tequila-sour', 'whiskey-sour', 'godfather', 'godmother'],
  strong: ['old-fashioned', 'dry-rob-roy', 'manhattan'],
  bitter: ['negroni', 'americano', 'boulevardier'],
  sour: ['daiquiri', 'gin-sour', 'kamikaze', 'white-lady', 'gimlet'],
  clear: ['gin-fizz', 'rail-splitter', 'gin-sling', 'gin-tonic', 'w41', 'brandy-sour'],
};

/** The same for drinks without alcohol: no bottles or cocktail glasses in the photo. */
const MOCKTAIL_LOOKS = {
  ...LOOKS,
  coffee: ['frapp'],
  tea: ['mississippi-planters-punch'],
  orange: ['orangeade', 'harvey-wallbanger', 'apello', 'screwdriver'],
  tropical: ['orangeade', 'apello', 'amaretto-fizz', 'harvey-wallbanger'],
  red: ['v02', 'strawberry-lemonade', 'sea-breeze', 'pysch-vitamin-light', 'bramble'],
  pink: ['greyhound', 'paloma', 'salty-dog', 'afterglow'],
  sunset: ['tequila-sunrise', 'afterglow', 'sex-on-the-beach', 'salty-dog'],
  apple: ['w18', 'fruit-cooler', 'tequila-sour'],
  ginger: ['tom-collins', 'moscow-mule', 'w18'],
  sour: ['limeade', 'rail-splitter'],
  clear: ['rail-splitter', 'gin-fizz', 'gin-tonic', 'gin-sling'],
};

const DARK_SPIRITS = [
  'whiskey', 'bourbon whiskey', 'rye whiskey', 'scotch whisky', 'brandy', 'cognac', 'dark rum', 'spiced rum',
  'tequila reposado', 'amaretto', 'orange curaçao', 'dry sherry',
];

function lookOf(amounts, totalMl) {
  const ml = (...names) => names.reduce((sum, name) => sum + (amounts.get(name) ?? 0), 0);
  if (ml('coca-cola') > 0) return 'cola';
  if (ml('chilled espresso', 'coffee liqueur') > 0) return 'coffee';
  if (ml('blue curaçao') > 0) return 'blue';
  if (ml('tomato juice') > 0) return 'tomato';

  const red =
    ml('cranberry juice', 'pomegranate juice', 'grape juice', 'red wine') +
    // a little of these colours the whole glass
    3 * ml('grenadine (thin)', 'raspberry syrup (thin)', 'crème de cassis', 'raspberry liqueur');
  const pink = ml('guava juice', 'watermelon juice') + 3 * ml('rose syrup (thin)');
  const orange = ml('orange juice');
  const tropical = ml('mango drink', 'passion fruit juice', 'pineapple juice');
  const apple = ml('apple juice', 'peach juice');
  const yellow = orange + tropical + apple;

  if (ml('prosecco', 'champagne', 'alcohol-free sparkling wine (0.0%)') > 0) {
    if (red + pink + ml('peach juice') > orange + tropical) return 'sparklingPink';
    return yellow > 0 ? 'sparklingOrange' : 'sparkling';
  }
  if (ml('campari', 'aperol') > 0) return 'bitter';
  if (ml('unsweetened iced tea') > 0 && red + yellow + pink < 40) return 'tea';
  if (red >= 15 && yellow + pink >= 25) return 'sunset';
  if (red >= 15) return 'red';
  if (pink >= 15) return yellow > pink ? 'sunset' : 'pink';
  if (yellow > 0) {
    if (orange >= Math.max(tropical, apple)) return 'orange';
    return tropical >= apple ? 'tropical' : 'apple';
  }
  if (ml('unsweetened iced tea') > 0) return 'tea';
  if (ml('mint syrup (thin)') > 0) return 'mint';
  if (ml('ginger ale', 'ginger beer (alcohol-free)') > 0) return 'ginger';
  const citrus = ml('lemon juice', 'lime juice') > 0;
  if (ml(...DARK_SPIRITS) > 0) return citrus || totalMl > 100 ? 'amber' : 'strong';
  return citrus && totalMl <= 100 ? 'sour' : 'clear';
}

const lookCounter = {};
function photoFor(recipeId, amounts, totalMl, alcoholic) {
  const own = `drinks/${recipeId.toLowerCase()}.jpg`;
  if (existsSync(resolve(root, 'public', own))) return own;
  let photo = IMAGE_BY_RECIPE[recipeId];
  const current = previous.recipes?.find((r) => r.sourceRecipeId === recipeId)?.image;
  if (!photo && current && existsSync(resolve(root, 'public', current))) return current;
  if (!photo) {
    const look = lookOf(amounts, totalMl);
    const photos = (alcoholic ? LOOKS : MOCKTAIL_LOOKS)[look];
    const counter = `${alcoholic}:${look}`;
    lookCounter[counter] = (lookCounter[counter] ?? -1) + 1;
    photo = photos[lookCounter[counter] % photos.length];
  }
  const path = `drinks/${photo}.jpg`;
  if (!existsSync(resolve(root, 'public', path))) throw new Error(`${recipeId}: missing photo ${path}`);
  return path;
}

/* --------------------------------- drinks -------------------------------- */

const PROPER_NAMES = /^(Campari|Aperol|Prosecco|Champagne|Cognac|Coca-Cola|Sprite|Scotch)/;
/** Descriptions that only repeat the size, which the app shows anyway. */
const SIZE_NOTES = /^(200 ml machine serve|Short(-| or alternate-size)? serve)\.\s*/i;

/** Names the ingredients first, unless the sheet's description already does. */
function describe(used, description) {
  const names = [...used]
    .sort((a, b) => b.ingredient.isAlcoholic - a.ingredient.isAlcoholic)
    .map(({ ingredient: { name } }) => name.replace(/\s*\(.*\)$/, ''))
    .map((name) => (PROPER_NAMES.test(name) ? name : name.toLowerCase()));
  const joined = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}.`;
  if (description.toLowerCase().startsWith(joined.toLowerCase())) return description;
  return `${joined[0].toUpperCase()}${joined.slice(1)} ${description.replace(SIZE_NOTES, '')}`.trim();
}

const recipes = [];
const seenIds = new Set();
/** Names and ingredient amounts already added, to refuse the same drink twice. */
const seenDrinks = new Map();
function refuseDuplicate(key, label) {
  if (seenDrinks.has(key)) throw new Error(`${label}: same drink as ${seenDrinks.get(key)}`);
  seenDrinks.set(key, label);
}
const { rows: drinkRows, cell } = readSheet(DRINKS);
for (const row of drinkRows) {
  const sourceId = cell(row, 'Recipe ID');
  const name = cell(row, 'Drink name');
  const label = `${sourceId} ${name}`;
  const id = slug(sourceId);
  if (!name) throw new Error(`${sourceId}: name is missing`);
  if (seenIds.has(id)) throw new Error(`${label}: duplicate Recipe ID`);
  seenIds.add(id);

  const used = [];
  for (let n = 1; n <= MAX_INGREDIENTS; n++) {
    const ingredientName = cell(row, `Ingredient ${n}`);
    const quantity = cell(row, `Quantity ${n} (ml)`);
    if (!ingredientName && !quantity) continue;
    const ingredient = stock.get(normalizeName(ingredientName));
    if (!ingredient) throw new Error(`${label}: "${ingredientName}" is not in ${STOCK_FILE}`);
    const ml = Number(quantity);
    if (!Number.isFinite(ml) || ml <= 0) throw new Error(`${label}: invalid ${ingredientName} amount`);
    if (used.some((u) => u.ingredient === ingredient)) throw new Error(`${label}: ${ingredientName} is listed twice`);
    used.push({ ingredient, ml });
  }
  if (used.length < MIN_INGREDIENTS) throw new Error(`${label}: fewer than ${MIN_INGREDIENTS} ingredients`);
  const totalMl = used.reduce((sum, u) => sum + u.ml, 0);
  refuseDuplicate(normalizeName(name), label);
  refuseDuplicate(used.map((u) => `${u.ingredient.id}:${(u.ml / totalMl).toFixed(3)}`).sort().join(), label);
  if (totalMl > MAX_SERVE_ML) throw new Error(`${label}: total ${totalMl} ml is over ${MAX_SERVE_ML} ml`);
  const statedMl = Number(cell(row, 'Total volume (ml)'));
  if (totalMl !== statedMl) throw new Error(`${label}: amounts add up to ${totalMl} ml, not ${statedMl} ml`);

  const alcoholic = used.some((u) => u.ingredient.isAlcoholic);
  const type = cell(row, 'Type').toLowerCase();
  if (type !== (alcoholic ? 'cocktail' : 'mocktail')) {
    throw new Error(`${label}: Type is "${type}", which does not match its ingredients`);
  }
  const rating = Number(cell(row, 'Star rating (1-5)'));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error(`${label}: star rating is not 1-5`);
  const base = cell(row, 'Alcohol base');
  recipes.push({
    id,
    name,
    category: type,
    base: /^(none)?$/i.test(base) ? undefined : base,
    rating,
    description: describe(used, cell(row, 'Description')),
    source: 'default',
    image: photoFor(sourceId, new Map(used.map((u) => [u.ingredient.normalizedName, u.ml])), totalMl, alcoholic),
    ingredients: used.map((u) => ({ ingredientId: u.ingredient.id, ml: u.ml })),
    totalMl,
    isActive: true,
    version: 1,
    sourceRecipeId: sourceId,
  });
}

const ingredients = [...stock.values()];
const currentIngredientIds = new Set(ingredients.map((i) => i.id));

/* ---------------------- retired items and version ------------------------ */

const retiredIngredients = new Map(
  [...(previous.retired?.ingredients ?? []), ...(previous.ingredients ?? [])]
    .filter((i) => !currentIngredientIds.has(i.id))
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
  `${JSON.stringify({ generatedFrom: [STOCK_FILE, DRINKS.file], catalogueVersion, ingredients, recipes, retired }, null, 2)}\n`,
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
