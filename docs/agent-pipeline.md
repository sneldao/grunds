# Grunds agent pipeline

One district, many agents. Every LLM call and tool call in the sim is a named
agent emitting Sentry `gen_ai.*` spans; patron and roaster prose is grounded in
Supermemory long-term memory; the market deck is built from live web research.

## The loop

```
dawn crons (Convex)
  → Firecrawl + Linkup research        "Exchange news wire" / "research desk"
  → market deck shifts (commodity prices, news why-lines)
       ↓
  Roaster's Letter (/ai/letter)        "Roaster's Letter" agent
    Nebius → OpenAI → Venice → SandBase → OpenRouter chain,
    Supermemory recall/remember ("Roaster Idris")
       ↓
  patron gossip (/ai/gossip)           "<name> (patron)" agent
    same provider chain, Supermemory recall/remember per patron namespace
       ↓
  world/stand generation               "Generative district" agent
    mint.generate / tripo.* / rodin.generate (3D)
       ↓
  city packs (?city=)                  "City remix" agent
    SandBase MiniMax M3.1 flash (OpenAI-compatible)
       ↓
  stand spec                           openai.chat → "District prose"
```

## Partner map

| Partner | Role | Where |
| --- | --- | --- |
| Convex | entire backend, crons, cache, env | `convex/` |
| Firecrawl | commodity/news research for the market deck | `convex/firecrawl.ts` |
| Linkup | second research source (why-lines) | `convex/linkup.ts` |
| Sentry | agent tracing — `gen_ai.chat` + `gen_ai.execute_tool` spans | `convex/sentryEnvelope.ts` |
| Supermemory | per-actor long-term memory (patrons + Idris) | `convex/supermemory.ts` |
| SandBase | city-pack locality LLM + prose fallback leg (DeepSeek V4.1 Flash) | `convex/city.ts`, `convex/openai.ts` |
| OpenRouter | last-resort prose fallback, `:free` models only | `convex/openai.ts` |
| Meshy | 3D generation — runtime describe-path builder (text-to-3d, Smart Topology + PBR) AND offline vendored street assets | `convex/meshy.ts`, `tools/vendor-meshy.mjs`, `web/assets/meshy/` |

## Tracing contract

`convex/sentryEnvelope.ts` posts Sentry transaction envelopes directly over
`fetch` — no Node SDK, works in Convex's default runtime, no-op without
`SENTRY_DSN`. Envelope item `length` is UTF-8 **bytes**, not string length.

- `traceLLMCall` → `gen_ai.chat` spans: provider, model, token usage, cost.
- `traceToolCall` → `gen_ai.execute_tool` spans: tool name, args, result.
- Traced per provider *attempt*, so fallback chains show error spans for the
  failed primary and success for the fallback — that contrast is the demo.

## Memory contract

`convex/supermemory.ts` — Supermemory v5, one namespace per actor
(`grunds-patron-<hash(name)>`). `searchMode:"hybrid"` is required; `"memories"`
mode lags minutes behind ingestion. No-op without `SUPERMEMORY_API_KEY`.

## Known gaps / honest state

- Provider resilience (Dec 16): the prose chain is now five deep —
  Nebius → OpenAI → Venice → SandBase → OpenRouter. On Dec 16 all paid
  legs were dead at once (Nebius credits + deprecated model, Venice 402,
  OpenAI 401, SandBase -$0.02 credit) and live prose was restored by the
  OpenRouter `:free` leg (`nvidia/nemotron-3-ultra-550b-a55b:free`,
  $0 spend, ~17–38s latency due to hidden reasoning — `minTokens:512`
  headroom required). SandBase activates fully after any small top-up.
