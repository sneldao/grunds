import { action } from "./_generated/server";
import { v } from "convex/values";
import { hashKey } from "./apiCache";
import { traceToolCall } from "./sentryEnvelope";

// Supermemory — persistent memory for the district's regulars (Build Break
// partner). Each named patron gets an isolated namespace; gossip exchanges
// are written back as memories and recalled into the next prompt, so a
// regular genuinely remembers what they've said before.
//
// Key-gated: without SUPERMEMORY_API_KEY every surface returns empty and
// the game plays identically — memory is enrichment, never a dependency.
// All upstream failures are swallowed; tracing can never break play.
//
// API: https://api.supermemory.ai — every route is scoped to one namespace
// (/ns/{namespace}/...). Auth: Bearer SUPERMEMORY_API_KEY.

const BASE = "https://api.supermemory.ai";
// "hybrid" returns chunks immediately — "memories" waits on async fact
// extraction, which lags minutes behind ingestion for short snippets.
const SEARCH_MODE = "hybrid";

function apiKey(): string | undefined {
  return process.env.SUPERMEMORY_API_KEY;
}

// One namespace per patron — strict isolation is the product's core
// guarantee, and it keeps one regular's memories out of another's prompt.
// Hash-suffixed so names with spaces/punctuation stay URL-safe.
function patronNamespace(name: string): string {
  return `grunds-patron-${hashKey(name.toLowerCase())}`;
}

interface SearchResult {
  results?: { memory?: string; content?: string; chunk?: string }[];
}

// Recall what a patron has said/experienced before. Returns short memory
// strings for prompt injection; [] on any failure or missing key.
export const recall = action({
  args: { name: v.string(), query: v.string(), limit: v.optional(v.number()) },
  handler: async (_ctx, args): Promise<string[]> => {
    const key = apiKey();
    if (!key) return [];
    try {
      const ns = patronNamespace(args.name);
      const data = await traceToolCall(
        {
          actionName: "supermemory.search",
          agentName: "Patron memory",
          provider: "supermemory",
          toolName: "supermemory.search",
          toolDescription: "Recall a regular's past memories",
          arguments: { namespace: ns, query: args.query, limit: args.limit ?? 3 },
        },
        async () => {
          const res = await fetch(`${BASE}/ns/${ns}/search`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query: args.query,
              searchMode: SEARCH_MODE,
              limit: args.limit ?? 3,
            }),
          });
          if (!res.ok) throw new Error(`supermemory search ${res.status}`);
          return (await res.json()) as SearchResult;
        },
        (d) => ({ results: (d.results ?? []).length }),
      );
      return (data.results ?? [])
        .map((r) => (r.memory ?? r.content ?? r.chunk ?? "").trim())
        .filter(Boolean)
        .slice(0, args.limit ?? 3);
    } catch {
      return [];
    }
  },
});

// Write one moment into a patron's memory. `content` should read like a
// diary line ("Mara said: 'the rain killed the morning rush'"). `id`
// dedupes — reusing an id appends to the same document.
export const remember = action({
  args: { name: v.string(), content: v.string(), id: v.optional(v.string()) },
  handler: async (_ctx, args): Promise<{ stored: boolean }> => {
    const key = apiKey();
    if (!key || !args.content.trim()) return { stored: false };
    try {
      const ns = patronNamespace(args.name);
      await traceToolCall(
        {
          actionName: "supermemory.remember",
          agentName: "Patron memory",
          provider: "supermemory",
          toolName: "supermemory.remember",
          toolDescription: "Store a regular's moment in long-term memory",
          arguments: { namespace: ns, content: args.content.slice(0, 500) },
        },
        async () => {
          const res = await fetch(`${BASE}/ns/${ns}/document`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              content: args.content.slice(0, 2000),
              ...(args.id ? { id: args.id } : {}),
            }),
          });
          if (!res.ok) throw new Error(`supermemory add ${res.status}`);
          return res.json();
        },
      );
      return { stored: true };
    } catch {
      return { stored: false };
    }
  },
});
