#!/usr/bin/env node
/**
 * Publish the default catalogue + ingredient photos to Firebase (admin).
 *
 * Prerequisites:
 *   npm i --no-save firebase-admin
 *   Firebase console → Project settings → Service accounts → Generate new private key
 *   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\service-account.json"
 *
 * Usage:
 *   node scripts/upload-catalogue.mjs --dry-run
 *   node scripts/upload-catalogue.mjs
 *
 * What it does:
 *   1. Uploads public/ingredients/* to Storage at
 *      public/ingredients/{ingredientId}/cover.{ext} with long cache headers
 *   2. Makes them publicly readable (falls back to token URLs if blocked)
 *   3. Upserts defaultIngredients/{id} with metadata + imagePath + image
 *   4. Upserts defaultRecipes/{id} (no base64 — only imagePath / public URLs)
 *
 *   5. Deletes the default documents of drinks and ingredients that were retired
 *      from the workbook
 *
 * Personal recipes and user data are never touched.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');
const catalogue = JSON.parse(readFileSync(resolve(root, 'src/data/defaultCatalogue.json'), 'utf8'));
const images = JSON.parse(readFileSync(resolve(root, 'src/data/ingredientImages.json'), 'utf8'));

const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || 'moneta-99f82.firebasestorage.app';

if (!dryRun && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.error('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path first.');
  process.exit(1);
}

if (dryRun) {
  let uploaded = 0;
  let missing = 0;
  for (const ing of catalogue.ingredients) {
    const rel = images[ing.id]?.image;
    if (rel && existsSync(resolve(root, 'public', rel))) uploaded++;
    else missing++;
  }
  console.log(`[dry-run] ${uploaded} ingredient images found in public/, ${missing} missing.`);
  console.log(`[dry-run] would upsert ${catalogue.ingredients.length} defaultIngredients and ${catalogue.recipes.length} defaultRecipes into bucket ${BUCKET}.`);
  console.log(
    `[dry-run] would delete ${catalogue.retired.recipeIds.length} retired defaultRecipes and ${catalogue.retired.ingredients.length} retired defaultIngredients.`,
  );
  process.exit(0);
}

initializeApp({ credential: applicationDefault(), storageBucket: BUCKET });
const db = getFirestore();
const bucket = getStorage().bucket();
const bunches = (arr, size) => Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size));

const imageUrls = new Map();

console.log('Uploading ingredient images to Storage…');
let done = 0;
for (const ing of catalogue.ingredients) {
  const rel = images[ing.id]?.image;
  if (!rel) continue;
  const local = resolve(root, 'public', rel);
  if (!existsSync(local)) continue;
  const ext = extname(local).replace('.', '') || 'jpg';
  const dest = `public/ingredients/${ing.id}/cover.${ext}`;
  const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  try {
    await bucket.upload(local, {
      destination: dest,
      metadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' },
    });
    let url = `https://storage.googleapis.com/${BUCKET}/${dest}`;
    try {
      await bucket.file(dest).makePublic();
    } catch {
      // Uniform bucket-level access may block makePublic — use a token download URL.
      const [meta] = await bucket.file(dest).getMetadata();
      const token = meta?.metadata?.firebaseStorageDownloadTokens;
      if (token) {
        url = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(dest)}?alt=media&token=${String(token).split(',')[0]}`;
      }
    }
    imageUrls.set(ing.id, { imagePath: dest, image: url });
    done++;
    if (done % 20 === 0) console.log(`  ${done} images uploaded`);
  } catch (e) {
    console.warn(`  failed ${ing.id}: ${e.message}`);
  }
}
console.log(`Uploaded ${done} images.`);

console.log('Writing defaultIngredients…');
for (const chunk of bunches(catalogue.ingredients, 400)) {
  const batch = db.batch();
  for (const ing of chunk) {
    const img = imageUrls.get(ing.id);
    batch.set(
      db.collection('defaultIngredients').doc(ing.id),
      {
        ingredientId: ing.id,
        name: ing.name,
        normalizedName: ing.normalizedName,
        category: ing.category,
        isAlcoholic: ing.isAlcoholic,
        colour: ing.colour,
        source: 'default',
        isActive: true,
        defaultMl: ing.defaultMl,
        catalogueVersion: catalogue.catalogueVersion,
        imagePath: img?.imagePath ?? null,
        image: img?.image ?? null,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
  }
  await batch.commit();
}
console.log(`Wrote ${catalogue.ingredients.length} defaultIngredients.`);

console.log('Writing defaultRecipes…');
for (const chunk of bunches(catalogue.recipes, 400)) {
  const batch = db.batch();
  for (const r of chunk) {
    batch.set(
      db.collection('defaultRecipes').doc(r.id),
      {
        recipeId: r.id,
        name: r.name,
        category: r.category,
        description: r.description,
        source: 'default',
        imagePath: r.image ? `public/${r.image}` : null,
        image: null,
        ingredients: r.ingredients,
        totalMl: r.totalMl,
        rating: r.rating,
        base: r.base ?? null,
        sourceRecipeId: r.sourceRecipeId,
        catalogueVersion: catalogue.catalogueVersion,
        isActive: true,
        version: 1,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );
  }
  await batch.commit();
}
console.log(`Wrote ${catalogue.recipes.length} defaultRecipes.`);
console.log('Deleting retired default documents…');
const retiredRefs = [
  ...catalogue.retired.recipeIds.map((id) => db.collection('defaultRecipes').doc(id)),
  ...catalogue.retired.ingredients.map((i) => db.collection('defaultIngredients').doc(i.id)),
];
for (const chunk of bunches(retiredRefs, 400)) {
  const batch = db.batch();
  for (const ref of chunk) batch.delete(ref);
  await batch.commit();
}
console.log(`Deleted up to ${retiredRefs.length} retired documents.`);
console.log('Done. Personal recipes were not touched.');
