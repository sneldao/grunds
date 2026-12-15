// Minimal Sentry agent-tracing transport for the Convex default runtime.
//
// The Sentry JS SDK needs Node APIs, so this posts transaction envelopes
// directly — the same wire format the SDK produces — using fetch, which the
// default runtime supports in actions. No-op unless SENTRY_DSN is set.
//
// Span contract follows Sentry's manual agent-monitoring instrumentation:
// a transaction carrying one child span with op "gen_ai.chat" and
// gen_ai.* attributes (operation.name, provider.name, request/response
// model, usage tokens, messages as JSON strings).
//
// Convex env: SENTRY_DSN (required to enable), SENTRY_ENVIRONMENT (optional).

interface ParsedDsn {
  key: string;
  host: string;
  projectId: string;
}

function parseDsn(dsn: string | undefined): ParsedDsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\//, "").split("/")[0];
    if (!u.username || !projectId) return null;
    return { key: u.username, host: u.host, projectId };
  } catch {
    return null;
  }
}

const dsn = parseDsn(process.env.SENTRY_DSN);
const ENVIRONMENT = process.env.SENTRY_ENVIRONMENT ?? "production";

export function sentryEnabled(): boolean {
  return dsn !== null;
}

function hex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function nowSec(): number {
  return Date.now() / 1000;
}

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  responseModel?: string;
  finishReason?: string;
}

export interface LlmTraceMeta {
  /** Span name suffix — the span is named `chat {model}` regardless. */
  actionName: string;
  agentName: string;
  provider: string;
  model: string;
  maxTokens?: number;
  temperature?: number;
  /** Sentry-format input messages: [{role, parts:[{type:"text",content}]}] */
  inputMessages?: unknown;
}

function buildEnvelope(
  meta: LlmTraceMeta,
  ids: { traceId: string; spanId: string; childSpanId: string; eventId: string },
  start: number,
  end: number,
  ok: boolean,
  errorType: string | undefined,
  usage: LlmUsage | undefined,
  outputText: string | undefined,
): string {
  const spanData: Record<string, string | number | boolean> = {
    "sentry.origin": "manual",
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": meta.provider,
    "gen_ai.request.model": meta.model,
    "gen_ai.agent.name": meta.agentName,
  };
  if (meta.maxTokens != null) spanData["gen_ai.request.max_tokens"] = meta.maxTokens;
  if (meta.temperature != null) spanData["gen_ai.request.temperature"] = meta.temperature;
  if (meta.inputMessages != null)
    spanData["gen_ai.input.messages"] = JSON.stringify(meta.inputMessages);
  if (usage?.responseModel != null) spanData["gen_ai.response.model"] = usage.responseModel;
  if (usage?.inputTokens != null) spanData["gen_ai.usage.input_tokens"] = usage.inputTokens;
  if (usage?.outputTokens != null) spanData["gen_ai.usage.output_tokens"] = usage.outputTokens;
  if (usage?.finishReason != null)
    spanData["gen_ai.response.finish_reasons"] = JSON.stringify([usage.finishReason]);
  if (outputText != null)
    spanData["gen_ai.output.messages"] = JSON.stringify([
      { role: "assistant", parts: [{ type: "text", content: outputText }] },
    ]);

  const transaction = {
    event_id: ids.eventId,
    sent_at: new Date().toISOString(),
    type: "transaction",
    transaction: meta.actionName,
    transaction_info: { source: "task" },
    platform: "javascript",
    start_timestamp: start,
    timestamp: end,
    level: ok ? "info" : "error",
    environment: ENVIRONMENT,
    tags: { environment: ENVIRONMENT, "gen_ai.provider.name": meta.provider },
    sdk: { name: "sentry.javascript.convex", version: "1.0.0" },
    contexts: {
      trace: {
        trace_id: ids.traceId,
        span_id: ids.spanId,
        parent_span_id: "",
        op: "queue.task",
        description: meta.actionName,
        origin: "auto.function.convex",
        status: ok ? "ok" : "internal_error",
        data: { "sentry.origin": "auto.function.convex" },
        tags: {},
      },
    },
    spans: [
      {
        trace_id: ids.traceId,
        span_id: ids.childSpanId,
        parent_span_id: ids.spanId,
        op: "gen_ai.chat",
        description: `chat ${meta.model}`,
        origin: "manual",
        status: ok ? "ok" : "internal_error",
        start_timestamp: start,
        timestamp: end,
        data: spanData,
        tags: {
          "gen_ai.operation.name": "chat",
          "gen_ai.provider.name": meta.provider,
        },
      },
    ],
    ...(errorType ? { exception: { values: [{ type: errorType }] } } : {}),
  };

  const payload = JSON.stringify(transaction);
  const header = JSON.stringify({ event_id: ids.eventId, sent_at: new Date().toISOString() });
  const itemHeader = JSON.stringify({ type: "transaction", length: payload.length });
  return `${header}\n${itemHeader}\n${payload}\n`;
}

async function sendEnvelope(body: string): Promise<void> {
  if (!dsn) return;
  const url = `https://${dsn.host}/api/${dsn.projectId}/envelope/`;
  await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=grunds-convex/1.0, sentry_key=${dsn.key}`,
    },
    body,
  });
}

/**
 * Run one LLM chat call and report it to Sentry as a `gen_ai.chat` span.
 * `usageOf` extracts token/model data from the result; `textOf` extracts the
 * assistant text for `gen_ai.output.messages`. Both are optional — the span
 * still records latency and status without them.
 *
 * The envelope POST is awaited with a 2s cap so Sentry latency can never
 * stall the action meaningfully; failures are swallowed.
 */
export async function traceLLMCall<T>(
  meta: LlmTraceMeta,
  fn: () => Promise<T>,
  usageOf?: (result: T) => LlmUsage | undefined,
  textOf?: (result: T) => string | undefined,
): Promise<T> {
  if (!dsn) return fn();

  const ids = {
    traceId: hex(16),
    spanId: hex(8),
    childSpanId: hex(8),
    eventId: hex(16),
  };
  const start = nowSec();

  const report = async (ok: boolean, result?: T, errorType?: string) => {
    const end = nowSec();
    const body = buildEnvelope(
      meta,
      ids,
      start,
      end,
      ok,
      errorType,
      result !== undefined ? usageOf?.(result) : undefined,
      result !== undefined ? textOf?.(result) : undefined,
    );
    try {
      await Promise.race([sendEnvelope(body), new Promise((r) => setTimeout(r, 2000))]);
    } catch {
      // tracing must never break the game
    }
  };

  try {
    const result = await fn();
    await report(true, result);
    return result;
  } catch (e) {
    await report(false, undefined, e instanceof Error ? e.name : "Error");
    throw e;
  }
}
