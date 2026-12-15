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
    Nebius → OpenAI → Venice chain, Supermemory recall/remember ("Roaster Idris")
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
| SandBase | city-pack locality LLM | `convex/city.ts` |
| Meshy/Tripo/Rodin/Mint | 3D asset generation | `convex/{tripo,rodin,mint}.ts`, `web/assets/meshy/` |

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

- All prose providers can be simultaneously unfunded (seen Dec 2026: Nebius
  credits exhausted + deprecated model, Venice 402, OpenAI key 401). The sim
  degrades to deterministic templates by design; Sentry error spans make the
  outage visible rather than silent.
- `NEBIUS_MODEL` default (`meta-llama/Llama-3.3-70B-Instruct`) is deprecated in
  the Token Factory catalog; update before re-funding.
