# Build Break — Week 1 submission copy

- **Project name:** Grunds
- **Live URL:** https://grunds.trustfall.xyz
- **Repo:** https://github.com/sneldao/grunds
- **Week:** Week 1 (closes Sun 2026-12-20 11:59 PM PT)

## Description

Grunds is a live 3D coffee-district economy game. Convex is the entire
backend — schema, indexes, crons, HTTP actions, and static hosting — and
every AI surface in the game is a traced agent:

- **Convex** — all game state and the economy sim: `/sync`, `/district`,
  `/franchise`, `/city`, `/ai/*`, `/agentmail`, `/revenuecat` HTTP actions,
  dawn crons for market shifts, and Convex static hosting as the site
  fallback (`convex/`).
- **Firecrawl** — the exchange news wire scrapes live commodity prices
  and folds them into the daily market deck (`convex/firecrawl.ts`).
- **Sentry** — every LLM attempt emits a `gen_ai.chat` span and every tool
  call a `gen_ai.execute_tool` span through a ~150-line envelope transport
  (`convex/sentryEnvelope.ts`), no SDK required in Convex's V8 isolate.
  Tracing caught a real four-provider outage in production and documents
  the fix in Sentry → Explore → Agents.
- **Supermemory** — patron long-term memory: each regular recalls and
  writes memories in an isolated namespace, so Mara literally remembers
  what she said yesterday (`convex/supermemory.ts`).

On top of that: a five-deep prose fallback chain
(Nebius → OpenAI → Venice → SandBase → OpenRouter `:free` models) keeps
the roaster's letter and patron gossip alive at $0/day, and a generative
district turns a player's stand description into a 3D model through a
Rodin → Meshy → Tripo builder chain (`convex/franchise.ts`).

Public build log: `hackathon.md` at the repo root.
Agent/partner map: `docs/agent-pipeline.md`.
