/** Optional AI assistance (OpenAI-compatible chat completions). */
import type { AiSettings, GlassSize, Ingredient, RecipeIngredient } from '../types/models';
import { GLASS_CAPACITY } from '../types/models';

export interface AiRecipeDraft {
  name: string;
  category: 'cocktail' | 'mocktail';
  description: string;
  ingredients: RecipeIngredient[];
}

function endpoint(ai: AiSettings): string {
  if (ai.provider === 'openrouter') return 'https://openrouter.ai/api/v1/chat/completions';
  if (ai.provider === 'custom' && ai.baseUrl.trim()) {
    return `${ai.baseUrl.trim().replace(/\/+$/, '')}/chat/completions`;
  }
  return 'https://api.openai.com/v1/chat/completions';
}

async function chat(ai: AiSettings, messages: Array<{ role: string; content: string }>, maxTokens = 600): Promise<string> {
  if (!ai.apiKey.trim()) throw new Error('No API key configured. Add one in Settings → AI API.');
  const res = await fetch(endpoint(ai), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ai.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: ai.model.trim() || 'gpt-4o-mini',
      messages,
      temperature: 0.7,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`AI request failed (${res.status}) ${body.slice(0, 140)}`);
  }
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const text = json.choices?.[0]?.message?.content ?? '';
  if (!text) throw new Error('The AI returned an empty response.');
  return text;
}

export async function testAiConnection(ai: AiSettings): Promise<{ ok: boolean; message: string }> {
  try {
    const text = await chat(ai, [{ role: 'user', content: 'Reply with the single word: OK' }], 10);
    return { ok: true, message: `Connected — model replied “${text.trim().slice(0, 20)}”.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Connection failed.' };
  }
}

/** Fetch available model ids from the provider (falls back to caller's list). */
export async function fetchModels(ai: AiSettings): Promise<string[]> {
  if (!ai.apiKey.trim()) return [];
  const base = endpoint(ai).replace(/\/chat\/completions$/, '');
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${ai.apiKey.trim()}` },
  });
  if (!res.ok) throw new Error(`Model list failed (${res.status})`);
  const json = (await res.json()) as { data?: Array<{ id: string }> };
  return (json.data ?? []).map((m) => m.id).filter(Boolean).slice(0, 60);
}

/** Ask the AI for one recipe using only known ingredients; never saves automatically. */
export async function generateRecipeDraft(
  ai: AiSettings,
  ingredients: Ingredient[],
  hint: string,
): Promise<AiRecipeDraft> {
  const names = ingredients.map((i) => `${i.name} (id: ${i.id})`).join('; ');
  const text = await chat(
    ai,
    [
      {
        role: 'system',
        content:
          'You are a bartender assistant. Reply ONLY with strict JSON: {"name":string,"category":"cocktail"|"mocktail","description":string,"ingredients":[{"ingredientId":string,"smallMl":number,"mediumMl":number,"largeMl":number}]}. Use only the ingredient ids provided. 2 to 8 ingredients. small totals <= 118, medium <= 177, large <= 296.',
      },
      {
        role: 'user',
        content: `Ingredients: ${names}. Create a ${hint || 'drink'} recipe.`,
      },
    ],
    700,
  );
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('The AI response was not valid JSON.');
  const raw = JSON.parse(match[0]) as {
    name?: string;
    category?: string;
    description?: string;
    ingredients?: Array<Record<string, unknown>>;
  };
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const rows: RecipeIngredient[] = (raw.ingredients ?? [])
    .map((r) => {
      const id = String(r.ingredientId ?? '');
      const ing = byId.get(id);
      const clamp = (v: unknown) => Math.max(1, Math.round(Number(v)));
      return ing
        ? { ingredientId: id, smallMl: clamp(r.smallMl), mediumMl: clamp(r.mediumMl), largeMl: clamp(r.largeMl) }
        : null;
    })
    .filter((r): r is RecipeIngredient => r !== null);
  const seen = new Set<string>();
  const unique = rows.filter((r) => (seen.has(r.ingredientId) ? false : (seen.add(r.ingredientId), true)));
  if (unique.length < 2 || unique.length > 8) throw new Error('AI draft had an invalid number of ingredients.');
  const totals: Record<GlassSize, number> = {
    small: unique.reduce((s, r) => s + r.smallMl, 0),
    medium: unique.reduce((s, r) => s + r.mediumMl, 0),
    large: unique.reduce((s, r) => s + r.largeMl, 0),
  };
  for (const size of ['small', 'medium', 'large'] as GlassSize[]) {
    if (totals[size] > GLASS_CAPACITY[size]) {
      throw new Error(`AI draft exceeded the ${size} glass capacity — please tweak it or try again.`);
    }
  }
  return {
    name: (raw.name ?? 'AI Recipe').slice(0, 60),
    category: raw.category === 'cocktail' ? 'cocktail' : 'mocktail',
    description: (raw.description ?? '').slice(0, 140),
    ingredients: unique,
  };
}
