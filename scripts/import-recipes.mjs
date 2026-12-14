#!/usr/bin/env node
/**
 * Smart Bartender — validated bulk import for the DEFAULT catalogue.
 *
 * Usage:
 *   npm i -D firebase-admin
 *   $env:GOOGLE_APPLICATION_CREDENTIALS="path\to\service-account.json"
 *   node scripts/import-recipes.mjs ./approved-catalogue.json [--dry-run]
 *
 * Input JSON:
 *   {
 *     "ingredients": [{ "ingredientId": "ING001", "name": "Orange Juice", "normalizedName": "orange juice",
 *                        "category": "juice", "isAlcoholic": false,
 *                        "imagePath": "public/ingredients/ING001/cover.webp" }],
 *     "recipes": [{ "recipeId": "RCP001", "name": "Tropical Sunset", "category": "mocktail",
 *                   "description": "A bright citrus blend.",
 *                   "imagePath": "public/recipes/mocktails/RCP001/cover.webp",
 *                   "ingredients": [{ "ingredientId": "ING001", "smallMl": 60, "mediumMl": 90, "largeMl": 150 }] }]
 *   }
 *
 * The utility enforces the same rules as the app: 2–8 unique ingredients,
 * positive finite quantities, glass capacities (Small 118, Medium 177,
 * Large 296 mL), valid ingredient references, no base64 images.
 * Only use approved/licensed recipe content and images.
 */
import { readFileSync } from 'node:fs';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const CAPS = { smallMl: 118, mediumMl: 177, largeMl: 296 };
const file = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

if (!file) {
  console.error('Usage: node scripts/import-recipes.mjs <catalogue.json> [--dry-run]');
  process.exit(1);
}

const data = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];

if (!Array.isArray(data.ingredients) || !Array.isArray(data.recipes)) {
  console.error('Input must contain "ingredients" and "recipes" arrays.');
  process.exit(1);
}

const ingredientIds = new Set();
for (const [i, ing] of data.ingredients.entries()) {
  const id = ing.ingredientId ?? ing.id;
  if (!id || typeof id !== 'string') errors.push(`ingredients[${i}]: missing ingredientId`);
  if (!ing.name || !ing.normalizedName) errors.push(`ingredients[${i}] (${id}): name + normalizedName required`);
  if (ing.imagePath && /^data:/.test(ing.imagePath)) errors.push(`ingredients[${i}] (${id}): base64 images are not allowed`);
  if (ingredientIds.has(id)) errors.push(`ingredients[${i}]: duplicate id ${id}`);
  ingredientIds.add(id);
}

const recipeIds = new Set();
const cleanRecipes = [];
for (const [i, r] of data.recipes.entries()) {
  const id = r.recipeId ?? r.id;
  const label = `recipes[${i}] (${id ?? '?'})`;
  if (!id) errors.push(`${label}: missing recipeId`);
  if (recipeIds.has(id)) errors.push(`${label}: duplicate id`);
  recipeIds.add(id);
  if (!r.name) errors.push(`${label}: name required`);
  if (!['cocktail', 'mocktail'].includes(r.category)) errors.push(`${label}: category must be cocktail|mocktail`);
  if (r.imagePath && /^data:/.test(r.imagePath)) errors.push(`${label}: base64 images are not allowed`);
  const items = r.ingredients ?? [];
  if (items.length < 2 || items.length > 8) errors.push(`${label}: must have 2–8 ingredients (has ${items.length})`);
  const seen = new Set();
  for (const it of items) {
    if (!ingredientIds.has(it.ingredientId)) errors.push(`${label}: unknown ingredientId ${it.ingredientId}`);
    if (seen.has(it.ingredientId)) errors.push(`${label}: duplicate ingredient ${it.ingredientId}`);
    seen.add(it.ingredientId);
    for (const key of Object.keys(CAPS)) {
      if (!Number.isFinite(it[key]) || it[key] <= 0) errors.push(`${label}: ${it.ingredientId}.${key} must be a positive number`);
    }
  }
  for (const key of Object.keys(CAPS)) {
    const total = items.reduce((s, it) => s + (Number(it[key]) || 0), 0);
    if (total > CAPS[key]) errors.push(`${label}: ${key} total ${total} exceeds ${CAPS[key]} mL`);
  }
  if (errors.length === 0) {
    cleanRecipes.push({
      ...r,
      recipeId: id,
      source: 'default',
      isActive: r.isActive ?? true,
      version: r.version ?? 1,
      totalSmallMl: items.reduce((s, it) => s + it.smallMl, 0),
      totalMediumMl: items.reduce((s, it) => s + it.mediumMl, 0),
      totalLargeMl: items.reduce((s, it) => s + it.largeMl, 0),
    });
  }
}

if (errors.length > 0) {
  console.error(`Validation failed (${errors.length}):`);
  for (const e of errors.slice(0, 50)) console.error(' -', e);
  process.exit(1);
}

console.log(`Validated ${data.ingredients.length} ingredients and ${cleanRecipes.length} recipes.`);
if (dryRun) {
  console.log('Dry run — nothing written.');
  process.exit(0);
}

initializeApp({ credential: applicationDefault() });
const db = getFirestore();
const batchSize = 400;

const chunks = (arr) => Array.from({ length: Math.ceil(arr.length / batchSize) }, (_, i) => arr.slice(i * batchSize, (i + 1) * batchSize));

for (const chunk of chunks(data.ingredients)) {
  const batch = db.batch();
  for (const ing of chunk) {
    const id = ing.ingredientId ?? ing.id;
    batch.set(db.collection('defaultIngredients').doc(id), { ...ing, ingredientId: id, source: 'default', isActive: ing.isActive ?? true }, { merge: true });
  }
  await batch.commit();
  console.log(`Imported ${chunk.length} ingredients.`);
}

for (const chunk of chunks(cleanRecipes)) {
  const batch = db.batch();
  for (const r of chunk) {
    batch.set(db.collection('defaultRecipes').doc(r.recipeId), { ...r, updatedAt: new Date().toISOString() }, { merge: true });
  }
  await batch.commit();
  console.log(`Imported ${chunk.length} recipes.`);
}
console.log('Done. Personal recipes are never touched.');
