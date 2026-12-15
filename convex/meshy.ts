import { action, internalAction } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { hashKey } from "./apiCache";
import { NUDGE_MS, REAPER_DEAD_MS, REAPER_STUCK_MS } from "./tripo";
import { traceToolCall } from "./sentryEnvelope";

// Meshy — the describe-path builder between Rodin and Tripo for franchise
// stands, and Grunds' named Z-Axis Awards partner. API v2 text-to-3d with
// Smart Topology (Meshy's own game-asset recommendation): meshy-t2.5 makes
// clean triangles at an exact face budget, meshy-7 textures with PBR maps
// guided by texture_prompt. GLB only — the client's GLTFLoader eats it
// directly, and applyResult's persist step mirrors the signed URL into
// Convex storage/Grove before the 3-day expiry.
//
// Same spine as rodin/tripo/mint: rows live in tripoAssets with provider
// "meshy", keyed `meshy:<hash>`, so status/record/streets and the reaper
// plumbing work unchanged. Webhooks exist in v2 but polling IS the
// completion path here — one less public endpoint to secure, same as
// Rodin/Mint. FAILED tasks refund credits upstream.
//
// Key-gated like the other builders: without MESHY_API_KEY generate returns
// the fallback flag and describe falls through to Tripo. Daily budget
// guards the public route; the account balance (~300 credits) is the real
// ceiling, so the default stays small.

const BASE = "https://api.meshy.ai";

export const MESHY_AI_MODEL = "meshy-t2.5"; // Smart Topology, sharp game assets
export const MESHY_TEXTURE_MODEL = "meshy-7"; // PBR maps + texture_prompt
export const MESHY_POLYCOUNT = 15000; // t2.5 range 100–30000; stand-sized
export const MESHY_DAILY_BUDGET = 4; // ~30 credits/task against a 300 balance

export interface MeshySpec {
  prompt: string;
  model: string; // MESHY_AI_MODEL
  polycount?: number;
  textureModel?: string;
  texturePrompt?: string;
}

// Content-address asset key. `meshy:`-namespaced so the same words grown
// here never collide with the Rodin/Tripo twins — each builder keeps its
// own cached stand.
export function meshyKey(spec: MeshySpec): string {
  const fingerprint = JSON.stringify([
    spec.prompt,
    spec.model,
    spec.polycount ?? 0,
    spec.textureModel ?? "",
    spec.texturePrompt ?? "",
  ]);
  return `meshy:${hashKey(fingerprint)}`;
}

type MeshyTask = {
  id?: string;
  status?: string;
  progress?: number;
  task_error?: { message?: string } | null;
  output?: {
    model_urls?: { glb?: string } | null;
    thumbnail_url?: string | null;
  } | null;
};

// Public entry point: get-or-create the asset for a spec. Same degradation
// contract as the other builders — never throws on upstream trouble.
export const generate = action({
  args: {
    prompt: v.string(),
    model: v.string(),
    polycount: v.optional(v.number()),
    textureModel: v.optional(v.string()),
    texturePrompt: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    key: string;
    created: boolean;
    fallback?: boolean;
    status: string;
    modelUrl?: string | null;
    error?: string;
  }> => {
    const spec: MeshySpec = {
      prompt: args.prompt,
      model: args.model,
      polycount: args.polycount,
      textureModel: args.textureModel,
      texturePrompt: args.texturePrompt,
    };
    const key = meshyKey(spec);
    const existing = await ctx.runQuery(api.tripo.byKey, { key });
    if (
      existing &&
      existing.provider === "meshy" &&
      (existing.status === "success" || existing.status === "processing")
    ) {
      return { key, created: false, status: existing.status, modelUrl: existing.modelUrl };
    }
    const apiKey = process.env.MESHY_API_KEY;
    if (!apiKey) return { key, created: false, fallback: true, status: "missing" };
    const n = await ctx.runMutation(api.apiCache.claimDaily, { name: "meshy-generate" });
    const budget = Number(process.env.MESHY_DAILY_BUDGET) || MESHY_DAILY_BUDGET;
    if (n > budget)
      return { key, created: false, fallback: true, status: "missing", error: "daily-budget" };
    try {
      const data = await traceToolCall(
        {
          actionName: "meshy.text-to-3d",
          agentName: "Generative district",
          provider: "meshy",
          toolName: "meshy.text-to-3d",
          toolDescription: "Text-to-3D model generation (describe path)",
          arguments: {
            prompt: spec.prompt.slice(0, 300),
            ai_model: spec.model,
            target_polycount: spec.polycount ?? MESHY_POLYCOUNT,
            texture_model: spec.textureModel ?? MESHY_TEXTURE_MODEL,
          },
        },
        async () => {
          const res = await fetch(`${BASE}/openapi/v2/text-to-3d`, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              prompt: spec.prompt.slice(0, 800), // API hard cap
              ai_model: spec.model,
              target_polycount: spec.polycount ?? MESHY_POLYCOUNT,
              target_formats: ["glb"],
              texture_model: spec.textureModel ?? MESHY_TEXTURE_MODEL,
              ...(spec.texturePrompt ? { texture_prompt: spec.texturePrompt.slice(0, 800) } : {}),
              enable_pbr: true,
            }),
          });
          const d = (await res.json().catch(() => ({}))) as MeshyTask & { message?: string };
          if (!res.ok || !d.id) throw new Error(d.task_error?.message ?? d.message ?? `meshy ${res.status}`);
          return d;
        },
      );
      await ctx.runMutation(internal.tripo.markProcessing, {
        provider: "meshy",
        key,
        taskId: data.id!,
        prompt: spec.prompt,
        model: spec.model,
        faceLimit: spec.polycount,
        pbr: true,
      });
      return { key, created: true, status: "processing" };
    } catch (e) {
      // Task never started — hand the budget slot back.
      await ctx.runMutation(api.apiCache.refundDaily, { name: "meshy-generate" });
      return {
        key,
        created: false,
        fallback: true,
        status: "missing",
        error: e instanceof Error ? e.message : "generate failed",
      };
    }
  },
});

// One live re-query of a Meshy task: PENDING/IN_PROGRESS → null (retry next
// tick), SUCCEEDED → signed GLB + thumbnail URLs, FAILED/CANCELED → error
// (credits already refunded upstream).
async function checkMeshyTask(
  apiKey: string,
  taskId: string,
): Promise<{ ok: true; modelUrl?: string; previewUrl?: string } | { ok: false; error: string } | null> {
  try {
    const res = await fetch(`${BASE}/openapi/v2/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 429) return null; // honor Retry-After — next tick
    if (!res.ok) return null; // transient — retry next tick
    const t = (await res.json()) as MeshyTask;
    if (t.status === "SUCCEEDED") {
      const glb = t.output?.model_urls?.glb;
      if (!glb) return { ok: false, error: "meshy: success without glb url" };
      return { ok: true, modelUrl: glb, previewUrl: t.output?.thumbnail_url ?? undefined };
    }
    if (t.status === "FAILED" || t.status === "CANCELED")
      return { ok: false, error: `meshy: ${t.task_error?.message ?? t.status}` };
    return null; // PENDING / IN_PROGRESS
  } catch {
    return null;
  }
}

// Live nudge for the statusLive path — same contract as rodin.pollTask.
export const pollTask = internalAction({
  args: { taskId: v.string() },
  handler: async (ctx, args): Promise<{ done: boolean }> => {
    const apiKey = process.env.MESHY_API_KEY;
    if (!apiKey) return { done: false };
    const row = (await ctx.runQuery(internal.tripo.staleProcessing, {}))
      .find((r) => r.taskId === args.taskId && r.provider === "meshy");
    if (!row) return { done: true }; // already terminal
    const age = Date.now() - row.createdAt;
    if (age < NUDGE_MS) return { done: false };
    const r = age > REAPER_DEAD_MS
      ? ({ ok: false, error: "reaper: timed out" } as const)
      : await checkMeshyTask(apiKey, args.taskId);
    if (!r) return { done: false };
    await ctx.runMutation(internal.tripo.applyResult, {
      taskId: args.taskId,
      ok: r.ok,
      modelUrl: r.ok ? r.modelUrl : undefined,
      previewUrl: r.ok ? r.previewUrl : undefined,
      error: r.ok ? undefined : r.error,
    });
    return { done: true };
  },
});

// Reaper backstop (hourly cron "meshy-task-reaper" — same thresholds).
export const reaper = internalAction({
  args: {},
  handler: async (ctx): Promise<{ checked: number; resolved: number; failed: number }> => {
    const apiKey = process.env.MESHY_API_KEY;
    if (!apiKey) return { checked: 0, resolved: 0, failed: 0 };
    const rows = (await ctx.runQuery(internal.tripo.staleProcessing, {}))
      .filter((r) => r.provider === "meshy");
    let resolved = 0;
    let failed = 0;
    const now = Date.now();
    for (const row of rows.slice(0, 25)) {
      if (now - row.createdAt > REAPER_DEAD_MS) {
        await ctx.runMutation(internal.tripo.applyResult, {
          taskId: row.taskId,
          ok: false,
          error: "reaper: timed out",
        });
        failed++;
        continue;
      }
      if (now - row.createdAt < REAPER_STUCK_MS) continue;
      try {
        const r = await checkMeshyTask(apiKey, row.taskId);
        if (!r) continue;
        await ctx.runMutation(internal.tripo.applyResult, {
          taskId: row.taskId,
          ok: r.ok,
          modelUrl: r.ok ? r.modelUrl : undefined,
          previewUrl: r.ok ? r.previewUrl : undefined,
          error: r.ok ? undefined : r.error,
        });
        if (r.ok) resolved++; else failed++;
      } catch {
        // network blip — leave processing, next tick retries
      }
    }
    return { checked: rows.length, resolved, failed };
  },
});
