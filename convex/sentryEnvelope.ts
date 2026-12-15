// Minimal Sentry agent-tracing transport for the Convex default runtime.
//
// The Sentry JS SDK needs Node APIs, so this posts transaction envelopes
// directly — the same wire format the SDK produces — using fetch, which the
// default runtime supports in actions. No-op unless SENTRY_DSN is set.
//
// Span contract follows Sentry's manual agent-monitoring instrumentation:
// a transaction carrying one child span — `gen_ai.chat` for model calls,
// `gen_ai.execute_tool` for tool calls — with gen_ai.* attributes.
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

// Parsed lazily per call — Convex isolates can stay warm across env-var
// changes, so a module-level parse would pin a stale (or missing) DSN.
function dsn(): ParsedDsn | null {
  return parseDsn(process.env.SENTRY_DSN);
}

function environment(): string {
  return process.env.SENTRY_ENVIRONMENT ?? "production";
}

export function sentryEnabled(): boolean {
  return dsn() !== null;
}

function hex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function nowSec(): number {
  return Date.now() / 1000;
}

function clipJson(value: unknown, max = 4000): string | undefined {
  if (value === undefined) return undefined;
  try {
    const s = JSON.stringify(value);
    return s.length > max ? `${s.slice(0, max)}…` : s;
  } catch {
    return undefined;
  }
}

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
  responseModel?: string;
  finishReason?: string;
}

export interface LlmTraceMeta {
  actionName: string;
  agentName: string;
  provider: string;
  model: string;
  maxTokens?: number;
  temperature?: number;
  /** Sentry-format input messages: [{role, parts:[{type:"text",content}]}] */
  inputMessages?: unknown;
}

export interface ToolTraceMeta {
  actionName: string;
  agentName: string;
  provider: string;
  toolName: string;
  toolDescription?: string;
  /** Tool call arguments — JSON-stringified onto the span (clipped). */
  arguments?: unknown;
}

type SpanAttr = string | number | boolean;

function chatSpanData(
  meta: LlmTraceMeta,
  usage: LlmUsage | undefined,
  outputText: string | undefined,
): Record<string, SpanAttr> {
  const data: Record<string, SpanAttr> = {
    "sentry.origin": "manual",
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": meta.provider,
    "gen_ai.request.model": meta.model,
    "gen_ai.agent.name": meta.agentName,
  };
  if (meta.maxTokens != null) data["gen_ai.request.max_tokens"] = meta.maxTokens;
  if (meta.temperature != null) data["gen_ai.request.temperature"] = meta.temperature;
  const input = clipJson(meta.inputMessages);
  if (input != null) data["gen_ai.input.messages"] = input;
  if (usage?.responseModel != null) data["gen_ai.response.model"] = usage.responseModel;
  if (usage?.inputTokens != null) data["gen_ai.usage.input_tokens"] = usage.inputTokens;
  if (usage?.outputTokens != null) data["gen_ai.usage.output_tokens"] = usage.outputTokens;
  if (usage?.finishReason != null)
    data["gen_ai.response.finish_reasons"] = JSON.stringify([usage.finishReason]);
  if (outputText != null) {
    data["gen_ai.output.messages"] = JSON.stringify([
      { role: "assistant", parts: [{ type: "text", content: outputText }] },
    ]);
  }
  return data;
}

function toolSpanData(
  meta: ToolTraceMeta,
  result: unknown,
): Record<string, SpanAttr> {
  const data: Record<string, SpanAttr> = {
    "sentry.origin": "manual",
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.provider.name": meta.provider,
    "gen_ai.tool.name": meta.toolName,
    "gen_ai.agent.name": meta.agentName,
  };
  if (meta.toolDescription != null) data["gen_ai.tool.description"] = meta.toolDescription;
  const args = clipJson(meta.arguments);
  if (args != null) data["gen_ai.tool.call.arguments"] = args;
  const out = clipJson(result, 2000);
  if (out != null) data["gen_ai.tool.call.result"] = out;
  return data;
}

interface SpanSpec {
  op: string;
  description: string;
  data: Record<string, SpanAttr>;
  provider: string;
}

function buildEnvelope(
  actionName: string,
  ids: { traceId: string; spanId: string; childSpanId: string; eventId: string },
  start: number,
  end: number,
  ok: boolean,
  errorType: string | undefined,
  span: SpanSpec,
): string {
  const transaction = {
    event_id: ids.eventId,
    sent_at: new Date().toISOString(),
    type: "transaction",
    transaction: actionName,
    transaction_info: { source: "task" },
    platform: "javascript",
    start_timestamp: start,
    timestamp: end,
    level: ok ? "info" : "error",
    environment: environment(),
    tags: { environment: environment(), "gen_ai.provider.name": span.provider },
    sdk: { name: "sentry.javascript.convex", version: "1.0.0" },
    contexts: {
      trace: {
        trace_id: ids.traceId,
        span_id: ids.spanId,
        parent_span_id: "",
        op: "queue.task",
        description: actionName,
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
        op: span.op,
        description: span.description,
        origin: "manual",
        status: ok ? "ok" : "internal_error",
        start_timestamp: start,
        timestamp: end,
        data: span.data,
        tags: {
          "gen_ai.operation.name": span.op === "gen_ai.chat" ? "chat" : "execute_tool",
          "gen_ai.provider.name": span.provider,
        },
      },
    ],
    ...(errorType ? { exception: { values: [{ type: errorType }] } } : {}),
  };

  const payload = JSON.stringify(transaction);
  const header = JSON.stringify({ event_id: ids.eventId, sent_at: new Date().toISOString() });
  // Envelope item length is in BYTES — payload.length counts UTF-16 units
  // and under-counts non-ASCII (em-dashes, LLM curly quotes), which makes
  // the relay report "missing newline after header or payload".
  const byteLen = new TextEncoder().encode(payload).length;
  const itemHeader = JSON.stringify({ type: "transaction", length: byteLen });
  return `${header}\n${itemHeader}\n${payload}\n`;
}

async function sendEnvelope(body: string): Promise<void> {
  const d = dsn();
  if (!d) return;
  const url = `https://${d.host}/api/${d.projectId}/envelope/`;
  await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=grunds-convex/1.0, sentry_key=${d.key}`,
    },
    body,
  });
}

interface TraceCore<T> {
  actionName: string;
  span: (result: T | undefined) => SpanSpec;
  spanForError: () => SpanSpec;
  fn: () => Promise<T>;
}

async function traceCore<T>(core: TraceCore<T>): Promise<T> {
  if (!dsn()) return core.fn();

  const ids = {
    traceId: hex(16),
    spanId: hex(8),
    childSpanId: hex(8),
    eventId: hex(16),
  };
  const start = nowSec();

  const report = async (ok: boolean, result: T | undefined, errorType?: string) => {
    const end = nowSec();
    const body = buildEnvelope(
      core.actionName,
      ids,
      start,
      end,
      ok,
      errorType,
      ok ? core.span(result) : core.spanForError(),
    );
    try {
      await Promise.race([sendEnvelope(body), new Promise((r) => setTimeout(r, 2000))]);
    } catch {
      // tracing must never break the game
    }
  };

  try {
    const result = await core.fn();
    await report(true, result);
    return result;
  } catch (e) {
    await report(false, undefined, e instanceof Error ? e.name : "Error");
    throw e;
  }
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
  return traceCore<T>({
    actionName: meta.actionName,
    fn,
    span: (result) => ({
      op: "gen_ai.chat",
      description: `chat ${meta.model}`,
      data: chatSpanData(meta, result !== undefined ? usageOf?.(result) : undefined, result !== undefined ? textOf?.(result) : undefined),
      provider: meta.provider,
    }),
    spanForError: () => ({
      op: "gen_ai.chat",
      description: `chat ${meta.model}`,
      data: chatSpanData(meta, undefined, undefined),
      provider: meta.provider,
    }),
  });
}

/**
 * Run one tool call (search, generation, API fetch) and report it to Sentry
 * as a `gen_ai.execute_tool` span. `resultOf` shapes what lands on
 * `gen_ai.tool.call.result` — keep it small; it's clipped at 2KB.
 */
export async function traceToolCall<T>(
  meta: ToolTraceMeta,
  fn: () => Promise<T>,
  resultOf?: (result: T) => unknown,
): Promise<T> {
  return traceCore<T>({
    actionName: meta.actionName,
    fn,
    span: (result) => ({
      op: "gen_ai.execute_tool",
      description: `execute_tool ${meta.toolName}`,
      data: toolSpanData(meta, result !== undefined ? resultOf?.(result) ?? result : undefined),
      provider: meta.provider,
    }),
    spanForError: () => ({
      op: "gen_ai.execute_tool",
      description: `execute_tool ${meta.toolName}`,
      data: toolSpanData(meta, undefined),
      provider: meta.provider,
    }),
  });
}
