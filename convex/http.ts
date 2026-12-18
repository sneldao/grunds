import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, components, internal } from "./_generated/api";
import { registerStaticRoutes } from "@convex-dev/static-hosting";
import { readEntitlements } from "./revenuecat.js";

// HTTP surface: AgentMail webhook + a tiny sync bridge for the static floor.
// The Three.js frontend ships with no bundler and no npm client, so it talks
// to Convex over plain fetch: POST snapshots at each dawn, GET state to poll.
// All endpoints degrade loudly (4xx with JSON) rather than silently.

const json = (obj: unknown, status = 200, cache?: string): Response =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(cache ? { "Cache-Control": cache } : {}),
    },
  });

// Svix signature check — AgentMail signs every webhook HMAC-SHA256 over
// `${svix-id}.${svix-timestamp}.${body}` keyed with the whsec_ secret
// (base64 after the prefix). Verified against the `v1,<b64>` header list.
async function verifySvix(
  secret: string,
  id: string | null,
  ts: string | null,
  sig: string | null,
  body: string,
): Promise<boolean> {
  if (!id || !ts || !sig || !secret.startsWith("whsec_")) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || !Number.isInteger(tsNum) || tsNum <= 0) return false;
  if (Math.abs(Date.now() / 1000 - tsNum) > 300) return false;
  try {
    const keyBytes = Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey(
      "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const out = await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`),
    );
    const expected = btoa(String.fromCharCode(...new Uint8Array(out)));
    return sig.split(" ").some((s) => s.startsWith("v1,") && s.slice(3) === expected);
  } catch {
    return false;
  }
}

export const agentmailWebhook = httpAction(async (ctx, req) => {
  const secret = process.env.AGENTMAIL_WEBHOOK_SECRET;
  if (!secret) return json({ error: "webhook not configured" }, 503);
  const raw = await req.text();

  // Real AgentMail delivery — Svix-signed message.received event.
  if (req.headers.get("svix-id")) {
    const ok = await verifySvix(
      secret,
      req.headers.get("svix-id"),
      req.headers.get("svix-timestamp"),
      req.headers.get("svix-signature"),
      raw,
    );
    if (!ok) return json({ error: "bad signature" }, 401);
    let evt: {
      event_type?: string;
      message?: {
        thread_id?: string; from?: string; to?: string[];
        subject?: string; text?: string; preview?: string;
      };
    };
    try {
      evt = JSON.parse(raw) as typeof evt;
    } catch {
      return json({ error: "bad json" }, 400);
    }
    if (evt.event_type !== "message.received")
      return json({ ignored: evt.event_type ?? "unknown" });
    const m = evt.message ?? {};
    // Never answer ourselves — an ack landing in our own inbox must not
    // re-enter the command loop.
    const self = (process.env.AGENTMAIL_INBOX_ID ?? "").toLowerCase();
    if (self && (m.from ?? "").toLowerCase().includes(self))
      return json({ ignored: "self-delivery" });
    const body = m.text || m.preview || "";
    if (!body) return json({ error: "empty message" }, 400);
    try {
      const mapping = await ctx.runQuery(internal.agentmail.resolveThread, {
        threadId: m.thread_id ?? "",
        from: m.from ?? "",
      });
      if (!mapping) return json({ error: "no decision for this thread" }, 404);
      const result = await ctx.runMutation(internal.agentmail.handleInbound, {
        campaignId: mapping.campaignId,
        decisionId: mapping.decisionId!,
        day: mapping.day,
        subject: m.subject ?? "(no subject)",
        body,
        from: m.from,
        deliveryId: req.headers.get("svix-id") ?? undefined,
        postedPlan: mapping.postedPlan ?? undefined,
      });
      // Acknowledge by return post — Idris writes back.
      if (m.from && result.ok && !result.duplicate) {
        await ctx.runAction(internal.agentmail.sendLetter, {
          to: m.from.replace(/.*<([^>]+)>.*/, "$1"),
          subject: `RE: ${m.subject ?? "your note"}`,
          body: `Recorded — ${result.action ?? "your reply"} plays when you open the day.\n\n— Idris`,
        });
      }
      return json(result);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "failed" }, 400);
    }
  }

  // Legacy manual path — shared-secret POST for testing without Svix.
  if (req.headers.get("x-webhook-secret") !== secret)
    return json({ error: "unauthorized" }, 401);
  let payload: {
    campaignId?: string;
    decisionId?: string;
    day?: number;
    subject?: string;
    body?: string;
    from?: string;
  };
  try {
    payload = JSON.parse(raw) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!payload.campaignId || !payload.decisionId || typeof payload.day !== "number" || !payload.body)
    return json({ error: "campaignId, decisionId, day and body required" }, 400);
  try {
    const result = await ctx.runMutation(internal.agentmail.handleInbound, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      campaignId: payload.campaignId as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      decisionId: payload.decisionId as any,
      day: payload.day,
      subject: payload.subject ?? "(no subject)",
      body: payload.body,
      from: payload.from,
    });
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

// Tripo webhook — task.completed / task.failed / balance.low.
// Tripo signs HMAC-SHA256 over `${t}.${rawBody}` with the whsec_ signing
// secret; header format `t=<unix>,v1=<hex>`. Same verification discipline as
// verifySvix: verify before acting, 5-minute replay window, idempotent apply.
async function verifyTripo(
  secret: string,
  sig: string | null,
  body: string,
): Promise<boolean> {
  if (!sig) return false;
  const parts: Record<string, string> = {};
  for (const p of sig.split(",")) {
    const i = p.indexOf("=");
    if (i > 0) parts[p.slice(0, i)] = p.slice(i + 1);
  }
  const t = parts["t"];
  const v1 = parts["v1"];
  if (!t || !v1) return false;
  const tNum = Number(t);
  if (!Number.isFinite(tNum) || !Number.isInteger(tNum) || tNum <= 0) return false;
  if (Math.abs(Date.now() / 1000 - tNum) > 300) return false; // replay guard
  try {
    const keyHex = secret.startsWith("whsec_") ? secret.slice(6) : secret;
    const keyBytes = Uint8Array.from(
      keyHex.match(/.{1,2}/g) ?? [],
      (b) => parseInt(b, 16),
    );
    if (keyBytes.length === 0) return false;
    const key = await crypto.subtle.importKey(
      "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const out = await crypto.subtle.sign(
      "HMAC", key, new TextEncoder().encode(`${t}.${body}`),
    );
    const hex = Array.from(new Uint8Array(out))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return hex === v1.toLowerCase();
  } catch {
    return false;
  }
}

export const tripoWebhook = httpAction(async (ctx, req) => {
  const secret = process.env.TRIPO_WEBHOOK_SECRET;
  if (!secret) return json({ error: "webhook not configured" }, 503);
  const raw = await req.text();
  if (!(await verifyTripo(secret, req.headers.get("tripo-webhook-signature"), raw)))
    return json({ error: "bad signature" }, 401);
  let evt: {
    type?: string;
    data?: {
      task_id?: string;
      status?: string;
      output?: { model_url?: string; rendered_image_url?: string };
    };
  };
  try {
    evt = JSON.parse(raw) as typeof evt;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const type = evt.type;
  if (type === "balance.low") return json({ noted: "balance.low" });
  if (type !== "task.completed" && type !== "task.failed")
    return json({ ignored: type ?? "unknown" });
  const d = evt.data ?? {};
  if (!d.task_id) return json({ error: "missing task_id" }, 400);
  // Idempotent + fast: applyResult patches at most one row and drops unknown
  // task ids (Tripo retries non-2xx, so we always answer 2xx once verified).
  await ctx.runMutation(internal.tripo.applyResult, {
    taskId: d.task_id,
    ok: type === "task.completed",
    modelUrl: d.output?.model_url,
    previewUrl: d.output?.rendered_image_url,
    error: type === "task.failed" ? `webhook: ${d.status ?? "failed"}` : undefined,
  });
  return json({ ok: true });
});

// The Generative District — read the kit for a seed (floor polls this),
// or grow it: get-or-create the missing slots (budget-guarded in
// mint.generate; the first player on a seed pays, the rest load the cache).
// Read-only + idempotent, so no auth — same posture as /sync/*.
export const districtKit = httpAction(async (ctx, req) => {
  const p = new URL(req.url).searchParams;
  const seed = Number(p.get("seed") ?? 7);
  if (!Number.isFinite(seed) || seed < 0) return json({ error: "bad seed" }, 400);
  return json(await ctx.runQuery(api.district.kit, { seed, city: p.get("city") ?? undefined }));
});

export const districtEnsure = httpAction(async (ctx, req) => {
  const seed = Number(new URL(req.url).searchParams.get("seed") ?? 7);
  if (!Number.isFinite(seed) || seed < 0) return json({ error: "bad seed" }, 400);
  const city = new URL(req.url).searchParams.get("city") ?? undefined;
  return json(await ctx.runAction(api.district.ensure, { seed, city }));
});

// City Remix: /city/pack returns the cached locality pack for a city name —
// get-or-create inside city.pack (SandBase M3.1 flash, budget-guarded,
// 30-day cache). Read-mostly and idempotent; same no-auth posture as
// /district/kit.
export const cityPack = httpAction(async (ctx, req) => {
  const city = (new URL(req.url).searchParams.get("city") ?? "").trim();
  if (!city || city.length > 60) return json({ error: "bad city" }, 400);
  return json(await ctx.runAction(api.city.pack, { city }));
});

// The lit map — cities that have minted a pack, oldest claim first.
export const cityList = httpAction(async (ctx) => {
  return json(await ctx.runQuery(api.city.list, {}), 200, "public, max-age=60");
});

// The Franchise — the player's words become a stand on The Row. The brief
// reads /franchise/status to decide whether to show the describe line, and
// the floor polls it for the reveal; /franchise/describe grows the stand
// through rodin.generate for words (Tripo fallback; Tripo for pasted image
// prompts — budget-guarded inside). Same no-auth posture as
// /district/* — idempotent and content-keyed.
export const franchiseStatus = httpAction(async (ctx, req) => {
  const seed = Number(new URL(req.url).searchParams.get("seed") ?? 7);
  if (!Number.isFinite(seed) || seed < 0) return json({ error: "bad seed" }, 400);
  // statusLive nudges mature processing tasks itself — a described stand
  // can land mid-session instead of waiting on the hourly reaper.
  return json(await ctx.runAction(api.franchise.statusLive, { seed }), 200, "no-store");
});

export const franchiseDescribe = httpAction(async (ctx, req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const p = new URL(req.url).searchParams;
  const seed = Number(p.get("seed") ?? 7);
  const day = Number(p.get("day") ?? 3);
  const lot = p.get("lot") ?? "14";
  const prompt = p.get("prompt") ?? "";
  const purpose = p.get("purpose") ?? undefined;
  const byline = p.get("byline") ?? undefined;
  const builder = p.get("builder") ?? undefined;
  const remodel = p.get("remodel") === "1" || p.get("remodel") === "true" ? true : undefined;
  if (!Number.isFinite(seed) || seed < 0) return json({ error: "bad seed" }, 400);
  return json(await ctx.runAction(api.franchise.describe, { seed, lot, prompt, day, purpose, byline, builder, remodel }));
});

// The Streets gallery: every seed with stands on its Row — the deeds,
// not the geometry. Client merges this with the curated district seeds.
export const franchiseStreets = httpAction(async (ctx) => {
  return json(await ctx.runQuery(api.franchise.streets, {}), 200, "public, max-age=30");
});

// Post the letter to a real inbox — the client sends the composed letter
// plus a recipient; replies resolve back to this campaign via the thread
// mapping recorded in agentmail.sendLetter.
export const mailLetter = httpAction(async (ctx, req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let payload: { to?: string; token?: string; decisionId?: string } | null;
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return json({ error: "bad json" }, 400);
  if (typeof payload.to !== "string" || !payload.to.includes("@") || typeof payload.decisionId !== "string")
    return json({ error: "to and decisionId required" }, 400);
  if (typeof payload.token !== "string" || !/^[a-f0-9]{64}$/.test(payload.token))
    return json({ error: "bad token" }, 400);
  try {
    const result = await ctx.runAction(internal.agentmail.sendPlanMail, {
      tokenHash: await sha256hex(payload.token),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      decisionId: payload.decisionId as any,
      to: payload.to.slice(0, 200),
    });
    return json(result, result.ok ? 200 : 503);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const syncPlan = httpAction(async (ctx, req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let payload: {
    op?: string;
    token?: string;
    seed?: number;
    day?: number;
    snapshot?: Record<string, unknown>;
    plan?: Record<string, unknown>;
    state?: Record<string, unknown>;
    ownerName?: string;
  } | null;
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return json({ error: "bad json" }, 400);
  if (typeof payload.token !== "string" || !/^[a-f0-9]{64}$/.test(payload.token))
    return json({ error: "bad token" }, 400);
  const tokenHash = await sha256hex(payload.token);
  try {
    switch (payload.op) {
      case "begin":
        return json(
          await ctx.runMutation(internal.decisions.begin, {
            tokenHash,
            seed: typeof payload.seed === "number" ? payload.seed : undefined,
          }),
        );
      case "prepare": {
        if (!payload.snapshot || !payload.plan)
          return json({ error: "snapshot and plan required" }, 400);
        return json(
          await ctx.runMutation(internal.decisions.prepare, {
            tokenHash,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            snapshot: payload.snapshot as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            plan: payload.plan as any,
          }),
        );
      }
      case "stage": {
        if (typeof payload.day !== "number" || !payload.plan)
          return json({ error: "day and plan required" }, 400);
        return json(
          await ctx.runMutation(internal.decisions.stage, {
            tokenHash,
            day: payload.day,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            plan: payload.plan as any,
          }),
        );
      }
      case "commit": {
        if (typeof payload.day !== "number" || !payload.plan)
          return json({ error: "day and plan required" }, 400);
        return json(
          await ctx.runMutation(internal.decisions.commit, {
            tokenHash,
            day: payload.day,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            plan: payload.plan as any,
          }),
        );
      }
      case "finish": {
        if (typeof payload.day !== "number" || !payload.state)
          return json({ error: "day and state required" }, 400);
        return json(
          await ctx.runMutation(internal.decisions.finish, {
            tokenHash,
            day: payload.day,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            state: payload.state as any,
            ownerName: typeof payload.ownerName === "string"
              ? payload.ownerName.trim().slice(0, 40) || undefined
              : undefined,
          }),
        );
      }
      case "abandon":
        return json(await ctx.runMutation(internal.decisions.abandon, { tokenHash }));
      default:
        return json({ error: "bad op" }, 400);
    }
  } catch {
    return json({ error: "request failed" }, 400);
  }
});

// The client's window into the inbox: GET the newest inbound reply after a
// cursor, so the floor can play the letter-arrival beat. Read-only — the
// mechanical action was already applied by handleInbound; this mirror never
// re-applies it. Same no-auth posture as /sync/state and /district/kit.
export const agentmailInbox = httpAction(async (ctx, req) => {
  const p = new URL(req.url).searchParams;
  const id = p.get("campaignId");
  if (!id) return json({ error: "campaignId required" }, 400);
  const after = Number(p.get("after") ?? 0);
  try {
    const letter = await ctx.runQuery(api.agentmail.latestInbox, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      campaignId: id as any,
      after: Number.isFinite(after) && after > 0 ? after : 0,
    });
    return json({ letter });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const syncState = httpAction(async (ctx, req) => {
  const id = new URL(req.url).searchParams.get("campaignId");
  if (!id) return json({ error: "campaignId required" }, 400);
  try {
    const campaign = await ctx.runQuery(api.exchange.getCampaign, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      campaignId: id as any,
    });
    if (!campaign) return json({ error: "not found" }, 404);
    return json({ campaign });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const syncSnapshot = httpAction(async (ctx, req) => {
  let payload: {
    campaignId?: string;
    seed?: number;
    day?: number;
    beanIndex?: number;
    matchaPrice?: number;
    till?: number;
    reputation?: number;
    debt?: number;
    owner?: string;
  };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const asId = (id: string): any => id;
    let campaignId = payload.campaignId;
    if (campaignId) {
      const campaign = await ctx.runQuery(api.exchange.getCampaign, {
        campaignId: asId(campaignId),
      });
      if (!campaign) return json({ error: "not found" }, 404);
    } else {
      campaignId = await ctx.runMutation(api.exchange.createCampaign, {
        seed: payload.seed ?? 7,
      });
    }
    await ctx.runMutation(api.exchange.mirrorState, {
      campaignId: asId(campaignId),
      day: payload.day,
      beanIndex: payload.beanIndex,
      matchaPrice: payload.matchaPrice,
      till: payload.till,
      reputation: payload.reputation,
      debt: payload.debt,
    });
    if (payload.till !== undefined || payload.reputation !== undefined) {
      await ctx.runMutation(api.stands.recordStand, {
        campaignId: asId(campaignId),
        ownerName: (payload.owner ?? "house-stand").slice(0, 40),
        till: payload.till ?? 0,
        reputation: payload.reputation ?? 62,
      });
    }
    return json({ campaignId, mirrored: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const syncStands = httpAction(async (ctx, req) => {
  const id = new URL(req.url).searchParams.get("campaignId");
  if (!id) return json({ error: "campaignId required" }, 400);
  try {
    const stands = await ctx.runQuery(api.stands.topStands, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      campaignId: id as any,
      limit: 8,
    });
    return json({ stands });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

// Async rivals — seed-scoped ghost weeks. GET picks the opponent ledger for
// a new run; POST is the fire-and-forget per-day publish from closeDay.
// Same no-auth posture as the rest of /sync/* — self-reported tallies.
export const syncRival = httpAction(async (ctx, req) => {
  const p = new URL(req.url).searchParams;
  const seed = Number(p.get("seed"));
  const owner = p.get("owner") ?? "";
  if (!Number.isFinite(seed)) return json({ error: "seed required" }, 400);
  try {
    const rival = await ctx.runQuery(api.rivals.rivalFor, { seed, owner });
    return json({ rival });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const syncRivalDay = httpAction(async (ctx, req) => {
  let payload: {
    seed?: number;
    owner?: string;
    standName?: string;
    playerName?: string;
    day?: { day?: number; served?: number; till?: number; rep?: number };
    status?: string;
    netWorth?: number;
    reputation?: number;
  };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const d = payload.day;
  if (!Number.isFinite(payload.seed) || !payload.owner || !d || !Number.isFinite(d.day)) {
    return json({ error: "seed, owner, day.day required" }, 400);
  }
  try {
    await ctx.runMutation(api.rivals.publishRivalDay, {
      seed: payload.seed as number,
      owner: payload.owner,
      standName: payload.standName ?? "",
      playerName: payload.playerName ?? "",
      day: {
        day: Number(d.day),
        served: Number(d.served) || 0,
        till: Number(d.till) || 0,
        rep: Number(d.rep) || 0,
      },
      status: payload.status === "done" ? "done" : "open",
      netWorth: payload.netWorth,
      reputation: payload.reputation,
    });
    return json({ ok: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

// PR-4e — RevenueCat webhook. Saves the active entitlement state on every
// event the dashboard broadcasts (PURCHASE / RENEWAL / EXPIRATION).
// Idempotent by event id — re-delivery is a no-op.
export const revenuecatWebhook = httpAction(async (ctx, req) => {
  const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
  if (!secret) return json({ error: "webhook not configured" }, 503);
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (bearer !== secret) return json({ error: "unauthorized" }, 401);
  const raw = await req.text();
  let evt: {
    event?: {
      type?: string;
      id?: string;
      date?: string;
      app_user_id?: string;
      entitlements?: Record<string, { expires_date_ms?: number } | undefined>;
    };
  };
  try {
    evt = JSON.parse(raw) as typeof evt;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const event = evt.event ?? {};
  const userId = event.app_user_id;
  if (!userId) return json({ error: "app_user_id required" }, 400);
  const flag = readEntitlements(event);
  const occurred = event.date ? Date.parse(event.date) : Number.NaN;
  try {
    const result = await ctx.runMutation(internal.revenuecat.applyEntitlements, {
      appUserId: userId,
      insider: flag.insider,
      founder: flag.founder,
      source: "webhook",
      eventId: event.id,
      occurredAt: Number.isFinite(occurred) ? occurred : undefined,
    });
    return json({ received: event.type ?? "unknown", result });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

// PR-4e — client polls this on boot to reconcile state across devices.
// Reads the entitlements row (or returns all-false defaults for a fresh id).
export const syncEntitlements = httpAction(async (ctx, req) => {
  const appUserId = new URL(req.url).searchParams.get("appUserId");
  if (!appUserId) return json({ error: "appUserId required" }, 400);
  try {
    const e = await ctx.runQuery(api.revenuecat.getEntitlements, { appUserId });
    return json({ entitlements: e });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "failed" }, 400);
  }
});

// PR-4e — manual upsert. Used when the Web Test Store's local state needs
// to propagate to Convex (e.g. a purchase made off-line). Self-granting by
// design, so it closes itself: once REVENUECAT_WEBHOOK_SECRET is configured
// (real billing), the webhook is the only writer and this returns 403.
export const syncSetEntitlement = httpAction(async (ctx, req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (process.env.REVENUECAT_WEBHOOK_SECRET)
    return json({ error: "manual grants disabled while webhooks are configured" }, 403);
  let payload: { appUserId?: string; insider?: boolean; founder?: boolean };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (typeof payload.appUserId !== "string" || !payload.appUserId)
    return json({ error: "appUserId required" }, 400);
  try {
    const result = await ctx.runMutation(api.revenuecat.setEntitlement, {
      appUserId: payload.appUserId.slice(0, 120),
      insider: !!payload.insider,
      founder: !!payload.founder,
    });
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const aiLetter = httpAction(async (ctx, req) => {
  let payload: { body?: string; scope?: string };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!payload.body) return json({ error: "body required" }, 400);
  try {
    const result = await ctx.runAction(api.nebius.enhanceLetterNebius, {
      body: payload.body.slice(0, 4000),
      scope: typeof payload.scope === "string" ? payload.scope.slice(0, 160) : undefined,
    });
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const aiGossip = httpAction(async (ctx, req) => {
  let payload: { name?: string; cohort?: string; context?: string; scope?: string };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!payload.name || !payload.context)
    return json({ error: "name and context required" }, 400);
  try {
    const result = await ctx.runAction(api.nebius.regularGossipNebius, {
      name: payload.name.slice(0, 40),
      cohort: (payload.cohort ?? "regular").slice(0, 40),
      context: payload.context.slice(0, 600),
      scope: typeof payload.scope === "string" ? payload.scope.slice(0, 160) : undefined,
    });
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

// The described street — `?world=` words become the district's character.
// Same snapshot posture as the market/weather anchors: the client resolves
// synchronously from cache or its seeded classifier; this call is the
// background LLM pass whose validated card serves the NEXT campaign.
export const aiWorldSpec = httpAction(async (ctx, req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let payload: { prompt?: string };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (typeof payload.prompt !== "string" || !payload.prompt.trim())
    return json({ error: "prompt required" }, 400);
  try {
    const result = await ctx.runAction(api.worldSpec.expand, {
      prompt: payload.prompt.slice(0, 200),
    });
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

export const aiResearch = httpAction(async (ctx) => {
  try {
    // the merged wire: Linkup + Firecrawl pipes, OpenAI "why this matters"
    const result = await ctx.runAction(api.research.wireResearch, {});
    return json(result);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "failed" }, 400);
  }
});

const http = httpRouter();
http.route({ path: "/agentmail/webhook", method: "POST", handler: agentmailWebhook });
http.route({ path: "/agentmail/letter", method: "POST", handler: mailLetter });
http.route({ path: "/agentmail/inbox", method: "GET", handler: agentmailInbox });
http.route({ path: "/sync/state", method: "GET", handler: syncState });
http.route({ path: "/sync/snapshot", method: "POST", handler: syncSnapshot });
http.route({ path: "/sync/plan", method: "POST", handler: syncPlan });
http.route({ path: "/sync/stands", method: "GET", handler: syncStands });
http.route({ path: "/sync/rival", method: "GET", handler: syncRival });
http.route({ path: "/sync/rivalDay", method: "POST", handler: syncRivalDay });
http.route({ path: "/sync/entitlements", method: "GET", handler: syncEntitlements });
http.route({ path: "/sync/setEntitlement", method: "POST", handler: syncSetEntitlement });
http.route({ path: "/revenuecat/webhook", method: "POST", handler: revenuecatWebhook });
http.route({ path: "/ai/letter", method: "POST", handler: aiLetter });
http.route({ path: "/ai/gossip", method: "POST", handler: aiGossip });
http.route({ path: "/ai/research", method: "GET", handler: aiResearch });
http.route({ path: "/ai/worldspec", method: "POST", handler: aiWorldSpec });
http.route({ path: "/district/kit", method: "GET", handler: districtKit });
http.route({ path: "/district/ensure", method: "POST", handler: districtEnsure });
http.route({ path: "/city/pack", method: "GET", handler: cityPack });
http.route({ path: "/city/list", method: "GET", handler: cityList });
http.route({ path: "/franchise/status", method: "GET", handler: franchiseStatus });
http.route({ path: "/franchise/describe", method: "POST", handler: franchiseDescribe });
http.route({ path: "/franchise/streets", method: "GET", handler: franchiseStreets });

// Static floor (uploaded dist/): exact routes above win, everything else
// falls back to index.html. App URLs stay at root — no /api prefix move.
registerStaticRoutes(http, components.staticHosting);

export default http;
