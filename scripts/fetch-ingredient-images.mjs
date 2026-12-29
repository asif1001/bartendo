#!/usr/bin/env node
/**
 * Fetch freely-licensed ingredient photos from Wikimedia Commons.
 *
 * Usage: node scripts/fetch-ingredient-images.mjs [--force] [--only=id1,id2]
 *
 * For every ingredient in src/data/defaultCatalogue.json it searches Commons
 * (bitmap files only), accepts only CC0 / Public Domain / CC BY / CC BY-SA
 * licensed images, downloads a 400px-wide thumbnail to public/ingredients/,
 * and writes:
 *   src/data/ingredientImages.json   id -> { image, credit }
 *   public/ingredients/credits.json  full attribution list
 *   docs/ingredient-image-credits.md human-readable credits
 *
 * Slow, polite: ~150 ms between requests, retries with backoff.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalogue = JSON.parse(readFileSync(resolve(root, 'src/data/defaultCatalogue.json'), 'utf8'));
const OUT_DIR = resolve(root, 'public/ingredients');
mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const ONLY = (args.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);

const UA = 'SmartBartenderCatalogueBot/1.0 (https://github.com/asif1001/bartendo; asif1001@users.noreply.github.com) node-fetch';

/** Custom search queries for ingredients whose plain name is ambiguous. */
const QUERIES = {
  vodka: 'Vodka bottle',
  'london-dry-gin': 'Gin bottle',
  'white-rum': 'Rum bottle',
  'dark-rum': 'Dark rum bottle',
  'aged-rum': 'Rum barrel',
  'tequila-blanco': 'Tequila bottle',
  'tequila-reposado': 'Tequila reposado',
  'whisky-bourbon': 'Bourbon whiskey bottle',
  'scotch-whisky': 'Scotch whisky bottle',
  'brandy-cognac': 'Cognac bottle',
  'triple-sec': 'Triple sec bottle',
  'cointreau-orange-liqueur': 'Cointreau bottle',
  'blue-curacao-alcoholic': 'Blue Curacao bottle',
  'coffee-liqueur': 'Kahlua bottle',
  'peach-schnapps': 'Peach schnapps',
  amaretto: 'Amaretto bottle',
  'melon-liqueur': 'Midori liqueur',
  'raspberry-liqueur': 'Raspberry liqueur bottle',
  'elderflower-liqueur': 'Elderflower liqueur bottle',
  'coconut-rum-liqueur': 'Malibu rum bottle',
  'irish-cream-liqueur': 'Baileys Irish Cream bottle',
  aperol: 'Aperol bottle',
  campari: 'Campari bottle',
  'sweet-vermouth': 'Sweet vermouth bottle',
  'dry-vermouth': 'Dry vermouth bottle',
  'orange-juice': 'Orange juice glass',
  'pineapple-juice': 'Pineapple juice glass',
  'cranberry-juice': 'Cranberry juice glass',
  'apple-juice': 'Apple juice glass',
  'grapefruit-juice': 'Grapefruit juice glass',
  'lemon-juice': 'Lemon juice glass',
  'lime-juice': 'Lime juice glass',
  'tomato-juice': 'Tomato juice glass',
  'mango-puree': 'Mango puree',
  'passion-fruit-puree': 'Passion fruit juice',
  'strawberry-puree': 'Strawberry puree',
  'raspberry-puree': 'Raspberry puree',
  'watermelon-juice': 'Watermelon juice',
  'peach-puree': 'Peach puree',
  'guava-juice': 'Guava juice',
  'pomegranate-juice': 'Pomegranate juice',
  'simple-syrup': 'Simple syrup',
  'sugar-syrup': 'Sugar syrup',
  grenadine: 'Grenadine syrup',
  'agave-syrup': 'Agave syrup',
  'honey-syrup': 'Honey syrup',
  'mint-syrup': 'Mint syrup',
  'vanilla-syrup': 'Vanilla syrup',
  'caramel-syrup': 'Caramel syrup',
  'coconut-syrup': 'Coconut syrup',
  'peach-syrup': 'Peach syrup',
  'strawberry-syrup': 'Strawberry syrup',
  'raspberry-syrup': 'Raspberry syrup',
  'blue-curacao-syrup-non-alcoholic': 'Blue Curacao syrup',
  'passion-fruit-syrup': 'Passion fruit syrup',
  'orgeat-almond-syrup': 'Orgeat syrup',
  'ginger-syrup': 'Ginger syrup',
  'elderflower-syrup': 'Elderflower cordial',
  'watermelon-syrup': 'Watermelon syrup',
  'soda-water': 'Carbonated water glass',
  'tonic-water': 'Tonic water glass',
  cola: 'Cola glass',
  'lemon-lime-soda': 'Lemon-lime soda glass',
  'ginger-beer': 'Ginger beer glass',
  'ginger-ale': 'Ginger ale glass',
  lemonade: 'Lemonade glass',
  'bitter-lemon': 'Bitter lemon bottle',
  'sparkling-water': 'Sparkling water glass',
  'iced-tea': 'Iced tea glass',
  'angostura-aromatic-bitters': 'Angostura bitters bottle',
  'orange-bitters': 'Orange bitters bottle',
  'peychauds-bitters': 'Peychaud bitters',
  'chocolate-bitters': 'Chocolate bitters bottle',
  'celery-bitters': 'Celery bitters',
  'worcestershire-sauce': 'Worcestershire sauce bottle',
  'hot-sauce': 'Hot sauce bottle',
  lemons: 'Lemons',
  limes: 'Limes',
  oranges: 'Oranges fruit',
  grapefruit: 'Grapefruit fruit',
  mint: 'Mint leaves',
  basil: 'Basil leaves',
  rosemary: 'Rosemary sprig',
  cucumber: 'Cucumber',
  'fresh-ginger': 'Ginger root',
  pineapple: 'Pineapple fruit',
  strawberries: 'Strawberries',
  raspberries: 'Raspberries',
  blueberries: 'Blueberries',
  watermelon: 'Watermelon slice',
  cherries: 'Cherries fruit',
  'cocktail-cherries': 'Maraschino cherries',
  olives: 'Olives bowl',
  'pickled-onions': 'Cocktail onions',
  'lemon-wheels': 'Lemon slice',
  'lime-wheels': 'Lime slice',
  'orange-twists': 'Orange peel twist',
  'dehydrated-citrus': 'Dried orange slices',
  salt: 'Table salt',
  'flaky-salt': 'Sea salt flakes',
  'caster-sugar': 'Caster sugar',
  'sugar-for-rims': 'Sugar bowl',
  'tajin-chilli-lime-seasoning': 'Tajin seasoning',
  cinnamon: 'Cinnamon sticks',
  nutmeg: 'Nutmeg seed',
  'coffee-beans': 'Coffee beans',
  'grated-chocolate': 'Grated chocolate',
  'desiccated-coconut': 'Desiccated coconut',
  'coconut-cream': 'Coconut cream',
  'coconut-milk': 'Coconut milk',
  'heavy-cream': 'Heavy cream',
  'half-and-half': 'Half and half cream',
  milk: 'Glass of milk',
  'condensed-milk': 'Condensed milk',
  'oat-milk': 'Oat milk',
  'almond-milk': 'Almond milk',
  'egg-white-pasteurised-egg-white': 'Egg white bowl',
  aquafaba: 'Aquafaba',
  espresso: 'Espresso shot',
  'cold-brew-coffee': 'Cold brew coffee',
  'brewed-tea': 'Tea cup',
  'still-water': 'Glass of water',
  'ice-cubes': 'Ice cubes',
  'crushed-ice': 'Crushed ice',
  'apple-liqueur': 'Apple liqueur bottle',
  'berry-syrup': 'Berry syrup',
  'cucumber-juice': 'Cucumber juice',
};

/** Refined queries for ingredients whose first pass returned a poor photo. */
Object.assign(QUERIES, {
  'white-rum': 'rum bottle',
  'brandy-cognac': 'Cognac bottle',
  'sweet-vermouth': 'Martini Rosso vermouth',
  'peach-schnapps': 'Peachtree schnapps',
  'coconut-rum-liqueur': 'Malibu rum bottle',
  amaretto: 'Disaronno amaretto',
  'cranberry-juice': 'Cranberry juice',
  'grapefruit-juice': 'Grapefruit juice glass',
  'lemon-juice': 'Lemon juice',
  'strawberry-puree': 'Strawberry sauce',
  'peach-puree': 'Peach puree',
  'pomegranate-juice': 'Pomegranate juice',
  'simple-syrup': 'Sugar syrup',
  'honey-syrup': 'Honey syrup',
  'vanilla-syrup': 'Vanilla syrup',
  'coconut-syrup': 'Coconut syrup',
  'raspberry-syrup': 'Raspberry syrup',
  'blue-curacao-syrup-non-alcoholic': 'Blue curacao syrup',
  'ginger-syrup': 'Ginger syrup',
  'watermelon-syrup': 'Watermelon syrup',
  cola: 'Coca-Cola bottle',
  lemonade: 'Lemonade pitcher',
  'bitter-lemon': 'Schweppes bitter lemon',
  'orange-bitters': 'Orange bitters',
  'chocolate-bitters': 'Chocolate bitters',
  rosemary: 'Rosemary herb',
  cherries: 'Sweet cherries fruit',
  olives: 'Green olives',
  'lemon-wheels': 'Lemon slices',
  'lime-wheels': 'Lime slices',
  'orange-twists': 'Orange zest',
  salt: 'Salt crystals',
  'caster-sugar': 'Granulated sugar',
  'sugar-for-rims': 'White sugar',
  'grated-chocolate': 'Chocolate shavings',
  'desiccated-coconut': 'Shredded coconut',
  'coconut-cream': 'Coconut cream',
  'heavy-cream': 'Whipping cream',
  'half-and-half': 'Half and half cream',
  milk: 'Glass of milk',
  'egg-white-pasteurised-egg-white': 'Egg whites',
  'brewed-tea': 'Black tea cup',
  'ice-cubes': 'Ice cubes',
  'apple-liqueur': 'Apple schnapps',
  'berry-syrup': 'Berry syrup',
  'celery-bitters': 'Celery bitters',
  aquafaba: 'Aquafaba',
  // Second refinement pass
  'brandy-cognac': 'Hennessy cognac bottle',
  'peach-schnapps': 'Peachtree schnapps',
  'coconut-rum-liqueur': 'Malibu coconut rum',
  'grapefruit-juice': 'Pink grapefruit juice',
  'strawberry-puree': 'Strawberry compote',
  'peach-puree': 'Peach compote',
  'pomegranate-juice': 'Pomegranate juice glass',
  'honey-syrup': 'Honey jar',
  'vanilla-syrup': 'Vanilla sauce',
  'coconut-syrup': 'Coconut sauce',
  'ginger-syrup': 'Ginger cordial',
  'watermelon-syrup': 'Watermelon juice',
  'orange-bitters': 'Orange bitters bottle',
  'chocolate-bitters': 'Chocolate bitters bottle',
  'celery-bitters': 'Celery bitters bottle',
  'lemon-wheels': 'Lemon slices',
  'lime-wheels': 'Lime slices',
  'orange-twists': 'Orange peel',
  'half-and-half': 'Cream pitcher',
  milk: 'Milk glass',
  'sugar-for-rims': 'White sugar',
  'caster-sugar': 'Granulated sugar',
  salt: 'Coarse sea salt',
  'desiccated-coconut': 'Coconut flakes',
  'apple-liqueur': 'Apple liqueur',
  'berry-syrup': 'Blueberry syrup',
  'raspberry-syrup': 'Raspberry sauce',
  'blue-curacao-syrup-non-alcoholic': 'Blue curacao syrup bottle',
});

const FALLBACK = {
  spirit: 'Liquor bottle',
  liqueur: 'Liqueur bottle',
  mixer: 'Soft drink glass',
  juice: 'Fruit juice glass',
  syrup: 'Syrup jar',
  other: 'Cocktail ingredient',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stripHtml = (s) => (s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

function licenseOk(meta) {
  const lic = `${meta.LicenseShortName?.value ?? ''} ${meta.License?.value ?? ''}`.trim();
  if (!lic) return false;
  if (/nc|nd/i.test(lic)) return false;
  return /(cc0|public domain|pd-|cc[ -]by|cc-by)/i.test(lic) || /^cc/i.test(lic);
}

async function api(params) {
  const url = `https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ format: 'json', ...params })}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
      const text = await res.text();
      if (!res.ok || text.startsWith('You are')) throw new Error(`HTTP ${res.status} ${text.slice(0, 40)}`);
      return JSON.parse(text);
    } catch (e) {
      if (attempt === 3) throw e;
      const wait = 4000 * (attempt + 1) * (attempt + 1);
      process.stderr.write(`  retry api (${e.message.slice(0, 60)}) in ${wait}ms\n`);
      await sleep(wait);
    }
  }
  throw new Error('unreachable');
}

async function searchImages(query) {
  const data = await api({
    action: 'query',
    generator: 'search',
    gsrsearch: `${query} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: '10',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '500',
    iiextmetadatafilter: 'LicenseShortName|License|Artist|Credit',
  });
  const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
  pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  return pages.map((p) => {
    const info = p.imageinfo?.[0];
    return info ? { title: p.title, info } : null;
  }).filter(Boolean);
}

const BAD_TITLE = /\b(fungus|fungi|mushroom|mushrooms|tree|trees|blossom|blossoms|astronom\w*|observatory|telescope|nebula|galaxy|painting|still life|illustration|drawing|engraving|etching|woodcut|stamp|coat of arms|diagram|chart|map|locator|logo|book|page \d+|manuscript|poster|festival|concert|church|cathedral|station|street|building|fish|fillet|tart|pie|custard|pancake|pancakes|cake|cheesecake|sandwich|burger|pizza|pasta|salad|soup|dessert|panna cotta|liquor store|display in liquor|ice cream van|dock|osage|pans|fields|museum|antique|line of)\b/i;
const STOP = new Set(['the', 'and', 'with', 'glass', 'bottle', 'bottles', 'cup', 'bowl', 'fresh', 'slice', 'slices', 'sliced', 'dried', 'bunch', 'sprig', 'leaves', 'leaf', 'root', 'beans', 'bean', 'seed', 'seeds', 'ground', 'powder', 'non', 'alcoholic', 'liqueur', 'syrup', 'juice', 'puree', 'drink', 'drinks', 'cocktail', 'cocktails', 'old', 'fashioned', 'tray', 'jar', 'jug', 'pitcher', 'block', 'stick', 'sticks', 'flake', 'flakes', 'shredded', 'grated', 'plain', 'raw', 'glassware']);

const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tokens = (s) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

function pick(candidates, query) {
  const usable = candidates.filter(({ info }) => {
    const md = info.extmetadata ?? {};
    return (
      /^image\/(jpeg|png|webp)$/.test(info.mime ?? '') &&
      info.width >= 300 &&
      info.height >= 300 &&
      licenseOk(md) &&
      info.thumburl
    );
  });
  const toks = tokens(query);
  const scored = usable
    .map((c, i) => {
      const t = norm(c.title.replace(/^File:/, ''));
      const bad = BAD_TITLE.test(t);
      const score = bad ? -1 : toks.filter((tok) => t.includes(tok)).length;
      return { c, i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  return scored[0]?.c ?? null;
}

const manifestPath = resolve(root, 'src/data/ingredientImages.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
const credits = [];
const report = [];

for (const ing of catalogue.ingredients) {
  if (ONLY.length > 0 && !ONLY.includes(ing.id)) continue;
  if (!FORCE && manifest[ing.id]?.image && existsSync(resolve(root, 'public', manifest[ing.id].image))) {
    credits.push({ id: ing.id, name: ing.name, ...manifest[ing.id].credit });
    continue;
  }
  const queries = [QUERIES[ing.id] ?? ing.name, ing.name.replace(/\(.*?\)/g, '').split(/[/,]/)[0].trim(), FALLBACK[ing.category] ?? 'Ingredient'].filter(Boolean);
  let chosen = null;
  let usedQuery = '';
  for (const q of queries) {
    try {
      const candidates = await searchImages(q);
      chosen = pick(candidates, q);
      usedQuery = q;
      if (chosen) break;
    } catch (e) {
      // try next query
    }
    await sleep(900);
    if (chosen) break;
  }
  if (!chosen) {
    report.push(`MISS ${ing.id} (${ing.name})`);
    continue;
  }
  const { title, info } = chosen;
  const mime = info.mime;
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const file = `${ing.id}.${ext}`;
  try {
    let buf = null;
    for (let attempt = 0; attempt < 3 && !buf; attempt++) {
      try {
        const res = await fetch(info.thumburl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !type.startsWith('image/')) throw new Error(`download HTTP ${res.status} ${type}`);
        const b = Buffer.from(await res.arrayBuffer());
        if (b.length < 1200) throw new Error('download too small');
        buf = b;
      } catch (e) {
        if (attempt === 2) throw e;
        await sleep(2500 * (attempt + 1));
      }
    }
    writeFileSync(resolve(OUT_DIR, file), buf);
    const md = info.extmetadata ?? {};
    const credit = {
      title,
      author: stripHtml(md.Artist?.value ?? md.Credit?.value ?? 'Unknown') || 'Unknown',
      license: stripHtml(md.LicenseShortName?.value ?? ''),
      source: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title.replace(/^File:/, '').replace(/ /g, '_'))}`,
      query: usedQuery,
    };
    manifest[ing.id] = { image: `ingredients/${file}`, credit };
    credits.push({ id: ing.id, name: ing.name, ...credit });
    report.push(`OK   ${ing.id} ← ${title} [${credit.license}]`);
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  } catch (e) {
    report.push(`FAIL ${ing.id}: ${e.message}`);
  }
  await sleep(900);
}

/* Curated reuse: niche items without a good free photo reuse the closest
 * verified image we already downloaded (no fabricated content). */
const REUSE = {
  'coconut-syrup': 'coconut-milk',
  'ginger-syrup': 'fresh-ginger',
  'chocolate-bitters': 'angostura-aromatic-bitters',
  'celery-bitters': 'angostura-aromatic-bitters',
  'half-and-half': 'heavy-cream',
  milk: 'heavy-cream',
  'orange-twists': 'dehydrated-citrus',
  'lemon-wheels': 'lemons',
  'strawberry-puree': 'strawberries',
  'raspberry-syrup': 'raspberry-puree',
  'berry-syrup': 'raspberry-puree',
  'blue-curacao-syrup-non-alcoholic': 'blue-curacao-alcoholic',
  'peach-schnapps': 'peach-syrup',
  'vanilla-syrup': 'caramel-syrup',
};
for (const [target, source] of Object.entries(REUSE)) {
  const src = manifest[source];
  if (src?.image) {
    manifest[target] = {
      image: src.image,
      credit: { ...src.credit, note: `reused for ${target} (closest verified image)` },
    };
  }
}

// Retired ingredients keep their photo while a pump or recipe uses them.
const finalCredits = [...catalogue.ingredients, ...catalogue.retired.ingredients]
  .filter((ing) => manifest[ing.id]?.image)
  .map((ing) => ({ id: ing.id, name: ing.name, ...manifest[ing.id].credit }));

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(resolve(OUT_DIR, 'credits.json'), JSON.stringify(finalCredits, null, 2) + '\n');

// prune files that are no longer referenced
const { readdirSync, unlinkSync } = await import('node:fs');
const used = new Set(Object.values(manifest).map((m) => basename(m.image)));
for (const f of readdirSync(OUT_DIR)) {
  if (f === 'credits.json') continue;
  if (!used.has(f)) unlinkSync(resolve(OUT_DIR, f));
}

const mdLines = [
  '# Ingredient image credits',
  '',
  'Images are sourced from Wikimedia Commons. Each file keeps its original license;',
  'attribution is listed below (required for CC BY / CC BY-SA). Some niche items reuse',
  'the closest verified image (marked in the note column).',
  '',
  '| Ingredient | File | Author | License | Source |',
  '|---|---|---|---|---|',
  ...finalCredits.map((c) => `| ${c.name} | ${c.title.replace(/^File:/, '')}${c.note ? ` _(${c.note})_` : ''} | ${c.author} | ${c.license} | [Commons](${c.source}) |`),
];
writeFileSync(resolve(root, 'docs/ingredient-image-credits.md'), mdLines.join('\n') + '\n');

console.log(report.join('\n'));
console.log(`\nTotal images: ${Object.keys(manifest).length} / ${catalogue.ingredients.length}`);
