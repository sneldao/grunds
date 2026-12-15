import { action } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
import { hashKey } from "./apiCache";
import { traceLLMCall, type LlmUsage } from "./sentryEnvelope";

// OpenAI prose for the District — server-side only, key-gated.
// Without OPENAI_API_KEY both actions return the templated input unchanged
// ({ fallback: true }) so the floor plays identically offline. With a key,
// the Roaster's Letter gets a one-paragraph in-character rewrite and patrons
// get one-line persona bubbles. Deterministic sim first, LLM prose second.
//
// Token efficiency: prompts are tight (220/40 max tokens on gpt-4o-mini)
// and every completion is cached 7d by input hash — the deterministic sim
// replays identical letter bodies across seeds and days, so repeat prose
// costs zero tokens. Pass force: true to bypass the cache.
//
// Provider is configurable for dev: OPENAI_BASE_URL + OPENAI_MODEL can point
// at any OpenAI-compatible endpoint (e.g. Venice) — the shipped product
// defaults to api.openai.com + gpt-4o-mini, the sponsor integration.
// Fallback chain picks up when a provider is unfunded or down:
// Venice → SandBase (free DeepSeek V4.1 Flash tier) → OpenRouter (:free
// models only — the key's credit limit is a spend guard, not a budget).
// The wire's why-line degrades provider by provider, never to a blank
// product; templated prose is the last resort.

export const DEFAULT_MODEL = "gpt-4o-mini";
export const OPENAI_BASE_URL = "https://api.openai.com/v1/chat/completions";
export const OPENAI_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface Provider {
  key?: string;
  url: string;
  model?: string;
  // Reasoning models burn completion tokens on hidden reasoning before
  // emitting content — give them headroom past the caller's maxTokens.
  minTokens?: number;
}

function providers(): Provider[] {
  return [
    {
      key: process.env.OPENAI_API_KEY,
      url: process.env.OPENAI_BASE_URL ?? OPENAI_BASE_URL,
      model: process.env.OPENAI_MODEL ?? DEFAULT_MODEL,
    },
    {
      key: process.env.OPENAI_FALLBACK_API_KEY,
      url:
        process.env.OPENAI_FALLBACK_BASE_URL ??
        "https://api.venice.ai/api/v1/chat/completions",
      model: process.env.OPENAI_FALLBACK_MODEL ?? "venice-uncensored",
    },
    {
      // SandBase free tier — DeepSeek V4.1 Flash is $0/$0 with 1M context.
      // Shares SANDBASE_API_KEY with convex/city.ts city packs.
      key: process.env.SANDBASE_API_KEY,
      url: "https://api.sandbase.ai/v1/chat/completions",
      model: process.env.SANDBASE_PROSE_MODEL ?? "deepseek/deepseek-v4.1-flash",
    },
    {
      // OpenRouter — restricted to :free models so the key never spends;
      // OPENROUTER_MODEL must stay on a :free slug. Nemotron Ultra is a
      // reasoning model: at the callers' 40–220 max_tokens it spends the
      // whole budget thinking and returns empty content, so it gets 512.
      key: process.env.OPENROUTER_API_KEY,
      url: "https://openrouter.ai/api/v1/chat/completions",
      model: process.env.OPENROUTER_MODEL ?? "nvidia/nemotron-3-ultra-550b-a55b:free",
      minTokens: 512,
    },
  ];
}

interface ChatCompletion {
  model?: string;
  choices?: { message?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

function providerName(url: string): string {
  if (url.includes("openai.com")) return "openai";
  if (url.includes("venice")) return "venice";
  if (url.includes("sandbase")) return "sandbase";
  if (url.includes("openrouter")) return "openrouter";
  if (url.includes("nebius")) return "nebius";
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
}

export async function chat(
  prompt: string,
  maxTokens: number,
  agentName = "District prose",
): Promise<{ text: string; model: string }> {
  let lastErr = "no provider";
  for (const p of providers()) {
    if (!p.key) continue;
    const model = p.model ?? DEFAULT_MODEL;
    const effMax = Math.max(maxTokens, p.minTokens ?? 0);
    try {
      const data = await traceLLMCall<ChatCompletion>(
        {
          actionName: `openai.chat.${providerName(p.url)}`,
          agentName,
          provider: providerName(p.url),
          model,
          maxTokens: effMax,
          temperature: 0.8,
          inputMessages: [{ role: "user", parts: [{ type: "text", content: prompt }] }],
        },
        async () => {
          const res = await fetch(p.url, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${p.key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model,
              messages: [{ role: "user", content: prompt }],
              max_tokens: effMax,
              temperature: 0.8,
            }),
          });
          if (!res.ok) throw new Error(`${p.url} ${res.status}`);
          return (await res.json()) as ChatCompletion;
        },
        (d): LlmUsage => ({
          inputTokens: d.usage?.prompt_tokens,
          outputTokens: d.usage?.completion_tokens,
          responseModel: d.model,
        }),
        (d) => d.choices?.[0]?.message?.content?.trim(),
      );
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return { text, model };
      lastErr = "empty completion";
    } catch (e) {
      lastErr = e instanceof Error ? e.message : "fetch failed";
    }
  }
  throw new Error(lastErr);
}

type ProseResult = { fallback: boolean; cached: boolean; model: string; text: string };

async function cachedChat(
  ctx: ActionCtx,
  cacheKey: string,
  prompt: string,
  maxTokens: number,
  templated: string,
  force: boolean,
): Promise<ProseResult> {
  const model = process.env.OPENAI_MODEL ?? DEFAULT_MODEL;
  if (!force) {
    const hit: string | null = await ctx.runQuery(api.apiCache.cacheGet, { key: cacheKey });
    if (hit) return { fallback: false, cached: true, model, text: hit };
  }
  try {
    const served = await chat(prompt, maxTokens);
    await ctx.runMutation(api.apiCache.cachePut, {
      key: cacheKey,
      value: served.text,
      ttlMs: OPENAI_TTL_MS,
    });
    return { fallback: false, cached: false, model: served.model, text: served.text };
  } catch {
    return { fallback: true, cached: false, model, text: templated };
  }
}

// Rewrite the templated Roaster's Letter body in the roaster's voice.
// Falls back to the input body when no key is configured or the call fails.
export const enhanceLetter = action({
  args: { body: v.string(), force: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<ProseResult> => {
    return await cachedChat(
      ctx,
      `openai:letter:v1:${hashKey(args.body)}`,
      `You are Idris, a warm but blunt London coffee roaster writing to a café owner you supply. Rewrite this day-note in your voice in under 120 words. Keep every number and fact exactly as written. No headers, no sign-off.\n\n${args.body}`,
      220,
      args.body,
      args.force ?? false,
    );
  },
});

// The "why this matters" line for the wire's strongest tilt — the analyst
// voice under the crawled headlines in the Morning Brief and the desk.
export const wireWhy = action({
  args: {
    eventId: v.string(),
    headlines: v.array(v.string()),
    force: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<ProseResult> => {
    return await cachedChat(
      ctx,
      `openai:wirewhy:v1:${hashKey(`${args.eventId}|${args.headlines.join("|")}`)}`,
      `You are a commodity-wire analyst for a coffee-district sim. In under 25 words, say why these headlines tilt tomorrow's "${args.eventId}" odds for a small café's bean costs. Plain desk note, no quotes, no emoji.\n\n${args.headlines.join("\n")}`,
      60,
      "",
      args.force ?? false,
    );
  },
});

// One-line speech bubble for a named regular reacting to the day.
export const personaLine = action({
  args: {
    name: v.string(),
    quirk: v.string(),
    mood: v.string(),
    force: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<ProseResult> => {
    const templated = `${args.name}: ${args.mood}`;
    return await cachedChat(
      ctx,
      `openai:persona:v1:${hashKey(`${args.name}|${args.quirk}|${args.mood}`)}`,
      `You are ${args.name}, a London café regular (${args.quirk}). React to: ${args.mood}. One short sentence, under 15 words, no quotes, no emoji.`,
      40,
      templated,
      args.force ?? false,
    );
  },
});
