#!/usr/bin/env node
/**
 * Smart Bartender — validated bulk import for the DEFAULT catalogue.
 *
 * Usage:
 *   npm i -D firebase-admin
 *   $env:GOOGLE_APPLICATION_CREDENTIALS="path\to\service-account.json"
 *   node scripts/import-recipes.mjs ./approved-catalogue.json [--dry-run]
 *
 * Input JSON (catalogueVersion must be at least the app's, or the app ignores it):
 *   {
 *     "catalogueVersion": 2,
 *     "ingredients": [{ "ingredientId": "ING001", "name": "Orange Juice", "normalizedName": "orange juice",
 *                        "category": "juice", "isAlcoholic": false,
 *                        "imagePath": "public/ingredients/ING001/cover.webp" }],
 *     "recipes": [{ "recipeId": "RCP001", "name": "Tropical Sunset", "category": "mocktail",
 *                   "description": "A bright citrus blend.",
 *                   "imagePath": "public/recipes/mocktails/RCP001/cover.webp",
 *                   "rating": 4, "base": "Vodka",
 *                   "ingredients": [{ "ingredientId": "ING001", "ml": 90 }] }]
 *   }
 *
 * The utility enforces the same rules as the app: 1–8 unique ingredients,
 * positive finite quantities, a total of at most 250 mL, ratings of 1-5, valid ingredient references, no base64 images.
 * Only use approved/licensed recipe content and images.
 */
import { readFileSync } from 'node:fs';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const MAX_TOTAL_ML = 250;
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

if (!Number.isInteger(data.catalogueVersion)) errors.push('catalogueVersion (whole number) is required');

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
  if (items.length < 1 || items.length > 8) errors.push(`${label}: must have 1–8 ingredients (has ${items.length})`);
  const seen = new Set();
  for (const it of items) {
    if (!ingredientIds.has(it.ingredientId)) errors.push(`${label}: unknown ingredientId ${it.ingredientId}`);
    if (seen.has(it.ingredientId)) errors.push(`${label}: duplicate ingredient ${it.ingredientId}`);
    seen.add(it.ingredientId);
    if (!Number.isFinite(it.ml) || it.ml <= 0) errors.push(`${label}: ${it.ingredientId}.ml must be a positive number`);
  }
  const totalMl = items.reduce((s, it) => s + (Number(it.ml) || 0), 0);
  if (totalMl > MAX_TOTAL_ML) errors.push(`${label}: total ${totalMl} exceeds ${MAX_TOTAL_ML} mL`);
  if (r.rating != null && ![1, 2, 3, 4, 5].includes(r.rating)) errors.push(`${label}: rating must be 1-5`);
  if (errors.length === 0) {
    cleanRecipes.push({
      ...r,
      recipeId: id,
      source: 'default',
      isActive: r.isActive ?? true,
      version: r.version ?? 1,
      totalMl,
      catalogueVersion: data.catalogueVersion,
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
    batch.set(db.collection('defaultIngredients').doc(id), { ...ing, catalogueVersion: data.catalogueVersion, ingredientId: id, source: 'default', isActive: ing.isActive ?? true }, { merge: true });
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
