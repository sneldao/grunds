import { action } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { v } from "convex/values";
import { api } from "./_generated/api";
import { hashKey } from "./apiCache";
import { traceLLMCall, type LlmUsage } from "./sentryEnvelope";
import { chat } from "./openai";

// Nebius Token Factory Applied AI integration for Grunds.
// Uses Token Factory's OpenAI-compatible inference endpoint (https://api.tokenfactory.nebius.com/v1)
// to power in-character prose generation for the Roaster's Letter and dynamic patron
// gossip dialogues, complete with execution latency and token metrics.
//
// Offline/Fallback safe: if NEBIUS_API_KEY is unset, falls back seamlessly to deterministic templates.

export const DEFAULT_NEBIUS_MODEL = "meta-llama/Llama-3.3-70B-Instruct";
export const NEBIUS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Cap on *uncached* inference calls per UTC day — the /ai/letter route is
// public, so unique-bodies spam would otherwise burn tokens. Over budget
// the templated letter serves instead; the game never breaks.
export const NEBIUS_DAILY_BUDGET = 2000;

export interface NebiusInferenceResult {
  fallback: boolean;
  cached: boolean;
  model: string;
  text: string;
  latencyMs: number;
  tokensUsed?: number;
}

async function nebiusChat(
  prompt: string,
  maxTokens: number,
): Promise<{ text: string; latencyMs: number; tokensUsed: number }> {
  const key = process.env.NEBIUS_API_KEY;
  if (!key) throw new Error("no key");
  const model = process.env.NEBIUS_MODEL ?? DEFAULT_NEBIUS_MODEL;

  const t0 = Date.now();
  const data = await traceLLMCall<{
    model?: string;
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  }>(
    {
      actionName: "nebius.chat",
      agentName: "District prose",
      provider: "nebius",
      model,
      maxTokens,
      temperature: 0.75,
      inputMessages: [{ role: "user", parts: [{ type: "text", content: prompt }] }],
    },
    async () => {
      const res = await fetch("https://api.tokenfactory.nebius.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          max_tokens: maxTokens,
          temperature: 0.75,
        }),
      });
      if (!res.ok) throw new Error(`nebius ${res.status}`);
      return (await res.json()) as {
        model?: string;
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
    },
    (d): LlmUsage => ({
      inputTokens: d.usage?.prompt_tokens,
      outputTokens: d.usage?.completion_tokens,
      responseModel: d.model,
    }),
    (d) => d.choices?.[0]?.message?.content?.trim(),
  );

  const latencyMs = Date.now() - t0;

  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("empty completion");

  return {
    text,
    latencyMs,
    tokensUsed: data.usage?.total_tokens ?? 0,
  };
}

async function cachedNebiusChat(
  ctx: ActionCtx,
  cacheKey: string,
  prompt: string,
  maxTokens: number,
  templated: string,
  force: boolean,
): Promise<NebiusInferenceResult> {
  const model = process.env.NEBIUS_MODEL ?? DEFAULT_NEBIUS_MODEL;
  if (!force) {
    const hit: string | null = await ctx.runQuery(api.apiCache.cacheGet, { key: cacheKey });
    if (hit) {
      return { fallback: false, cached: true, model, text: hit, latencyMs: 0 };
    }
  }

  const envBudget = Number(process.env.NEBIUS_DAILY_BUDGET);
  const budget = Number.isFinite(envBudget) && envBudget > 0 ? envBudget : NEBIUS_DAILY_BUDGET;
  const used = await ctx.runMutation(api.apiCache.claimDaily, { name: "nebius" });
  if (used > budget) {
    return { fallback: true, cached: false, model, text: templated, latencyMs: 0 };
  }

  try {
    const { text, latencyMs, tokensUsed } = await nebiusChat(prompt, maxTokens);
    await ctx.runMutation(api.apiCache.cachePut, {
      key: cacheKey,
      value: text,
      ttlMs: NEBIUS_TTL_MS,
    });
    return { fallback: false, cached: false, model, text, latencyMs, tokensUsed };
  } catch {
    return { fallback: true, cached: false, model, text: templated, latencyMs: 0 };
  }
}

// Nebius is often down or unfunded — serve the same prose through the
// OpenAI-compatible chain (OpenAI → Venice). Returns null when every
// provider fails; callers keep their templated fallback.
async function openaiFallback(
  prompt: string,
  maxTokens: number,
  agentName: string,
): Promise<NebiusInferenceResult | null> {
  const t0 = Date.now();
  try {
    const served = await chat(prompt, maxTokens, agentName);
    return {
      fallback: false,
      cached: false,
      model: served.model,
      text: served.text,
      latencyMs: Date.now() - t0,
    };
  } catch {
    return null;
  }
}

function memoryScope(scope?: string): string {
  return scope?.trim() || "unscoped";
}

// Generate an enhanced Roaster's Letter using Nebius Token Factory inference
export const enhanceLetterNebius = action({
  args: { body: v.string(), force: v.optional(v.boolean()), scope: v.optional(v.string()) },
  handler: async (ctx, args): Promise<NebiusInferenceResult> => {
    // Idris remembers past letters (Supermemory) — he can reference whether
    // his earlier market calls landed. No-op without SUPERMEMORY_API_KEY.
    const memories = await ctx.runAction(api.supermemory.recall, {
      name: "Roaster Idris",
      query: args.body.slice(0, 300),
      limit: 3,
      scope: args.scope,
    });
    const memoryBlock = memories.length
      ? `\n\nWhat you remember writing before: ${memories.map((m) => `- ${m}`).join("; ")}.`
      : "";
    const prompt =
      `You are Idris, a London coffee roaster writing to a café owner you supply. ` +
      `Rewrite this day-note in your voice in under 120 words. Keep every number and fact intact. ` +
      `No headers, no sign-off.\n\n${args.body}${memoryBlock}`;
    let result = await cachedNebiusChat(
      ctx,
      `nebius:letter:v2:${memoryScope(args.scope)}:${hashKey(args.body)}`,
      prompt,
      220,
      args.body,
      args.force ?? false,
    );
    if (result.fallback) {
      result = (await openaiFallback(prompt, 220, "Roaster's Letter")) ?? result;
    }
    if (!result.cached && !result.fallback && result.text && result.text !== args.body) {
      await ctx.runAction(api.supermemory.remember, {
        name: "Roaster Idris",
        content: `Letter: "${result.text.slice(0, 400)}"`,
        id: `letter-${hashKey(`${args.body}|${result.text}`)}`,
        scope: args.scope,
      });
    }
    return result;
  },
});

// Generate dynamic regular reactions using Nebius Token Factory inference
export const regularGossipNebius = action({
  args: {
    name: v.string(),
    cohort: v.string(),
    context: v.string(),
    force: v.optional(v.boolean()),
    scope: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<NebiusInferenceResult> => {
    const templated = `${args.name}: ${args.context}`;
    // Patron memory (Supermemory, Build Break partner): recall what this
    // regular remembers, fold it into the prompt, and write fresh lines
    // back — a regular genuinely remembers what they've said before.
    // No-op without SUPERMEMORY_API_KEY; failures never break the line.
    const memories = await ctx.runAction(api.supermemory.recall, {
      name: args.name,
      query: args.context,
      limit: 3,
      scope: args.scope,
    });
    const memoryBlock = memories.length
      ? `\n\nThings you remember from before: ${memories.map((m) => `- ${m}`).join("; ")}.`
      : "";
    const prompt =
      `You are ${args.name}, a regular in a London specialty café (${args.cohort}). ` +
      `React to this current district situation: "${args.context}".${memoryBlock} ` +
      `Return one short, punchy sentence under 14 words. No quotes, no emoji.`;
    let result = await cachedNebiusChat(
      ctx,
      `nebius:gossip:v2:${memoryScope(args.scope)}:${hashKey(`${args.name}|${args.cohort}|${args.context}`)}`,
      prompt,
      40,
      templated,
      args.force ?? false,
    );
    // Nebius down or unfunded → serve the same line through the
    // OpenAI-compatible chain (OpenAI → Venice). Patron memory still
    // applies; the templated line remains the last resort.
    if (result.fallback) {
      result = (await openaiFallback(prompt, 40, `${args.name} (patron)`)) ?? result;
    }
    if (!result.cached && !result.fallback && result.text && result.text !== templated) {
      await ctx.runAction(api.supermemory.remember, {
        name: args.name,
        content: `${args.name} (${args.cohort}) reacting to "${args.context}": "${result.text}"`,
        id: `gossip-${hashKey(`${args.name}|${args.context}|${result.text}`)}`,
        scope: args.scope,
      });
    }
    return result;
  },
});
