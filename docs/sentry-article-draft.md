# Four providers died in one afternoon. Only the dashboard noticed.

Tags: #sentrychallenge #ai #llm #observability #webdev #gamedev

My coffee game has a small society of AI agents. There's an exchange news
wire that reads commodity prices off the live web, a research desk that
writes the "why this matters" lines, a roaster who writes a letter every
morning, regulars who gossip about whatever the market did, and a generative
district that turns player descriptions into 3D stands. Every one of them is
an LLM call. Every one of them can fail.

Last week they all failed at once.

## The outage nobody paged for

Grunds is a Convex-backed browser game — the whole backend lives in Convex
actions, which run in a V8 isolate, not Node. There is no `@sentry/node`
here. So I wrote the smallest possible thing that still counts as tracing:
a ~150-line module that posts Sentry transaction envelopes directly over
`fetch`, emitting `gen_ai.chat` spans for every LLM attempt and
`gen_ai.execute_tool` spans for every tool call. No SDK, no Node APIs, no
cost when `SENTRY_DSN` is unset.

It worked well enough that I kept shipping it. Then Tuesday happened.

I was testing the gossip endpoint and got the templated fallback — the
deterministic string that plays when the LLM is unavailable. Fine, that's
the design. But when I checked Sentry → Explore → Agents, the dashboard was
showing me a murder board:

- **Nebius** — `credit_balance_exhausted`, and the model I'd pinned
  (`Llama-3.3-70B`) had been deprecated out of the catalog entirely.
- **Venice** — `402 Insufficient USD or Diem balance`.
- **OpenAI** — `401 Incorrect API key`.
- **SandBase** — account sitting at **-$0.02 credits**, which somehow
  blocks even the models advertised as *free*.

Four providers, four different failure modes, all inside the same hour.
Without the spans this would have been a shrug and a templated string.
With the spans it was a checklist — and the checklist is what let me rebuild
the prose path as a five-deep fallback chain in an afternoon:

```
Nebius → OpenAI → Venice → SandBase → OpenRouter(:free only)
```

![Sentry LLM Calls table — every provider attempt is its own traced call, with model, tokens, latency and cost](article-shots/zoom/sentry-llm-table.png)

The last leg costs literally $0 — `nvidia/nemotron-3-ultra-550b-a55b:free`
on OpenRouter — and it's a reasoning model, which introduced a bug I'd
never have found without watching token counts: at the callers' 40–220
`max_tokens` it spends the entire budget thinking and returns *empty
content*. The fix was a per-provider `minTokens` floor of 512. Live prose
restored, zero dollars spent, and every attempt still emits its own span —
so the dashboard now shows the whole degradation ladder in public.

That's the thing Sentry Agent Tracing actually bought me: not the happy
path. The happy path was never in doubt. It's the *shape of the failure* —
which provider, which error, how long each attempt took, what it cost when
it worked.

## The bug that only non-ASCII characters could find

Tracing immediately caught a second, smaller ghost. Chat completions with
em-dashes or curly quotes were being rejected by the envelope relay with
`400: missing newline after header or payload`. ASCII-only prompts sailed
through; anything with a typographic flourish died.

The cause: Sentry envelope item `length` is measured in **UTF-8 bytes**,
and I was sending JavaScript string length — UTF-16 code units. One em-dash
is one unit to JS and three bytes to the wire. The relay was right to
complain; my length was a lie. Tool calls with JSON arguments happened to
be ASCII-clean, which is why they worked while chat spans silently 400'd.

Forty minutes of guessing, two lines of `TextEncoder`. This is the kind of
bug that lives forever in an untraced system — it doesn't crash, it just
*doesn't report*.

## What the agents dashboard actually shows

For anyone who hasn't seen it: each LLM call becomes a `gen_ai.chat` span
with provider, model, input/output token counts, latency, and estimated
cost. Tool calls become `gen_ai.execute_tool` spans with the tool name,
arguments, and result. Grouped by agent name, the district reads like an
org chart — "Exchange news wire", "Exchange research desk", "Generative
district", "City remix", and one agent per patron regular.

![Sentry Agents dashboard — Estimated Cost, Tool Calls and Agent Runs widgets across the whole district](article-shots/zoom/sentry-widgets.png)

The numbers that surprised me:

- Venice served a gossip line for **~$0.000066** — two hundredths of a cent.
  At that price the daily-budget guardrail matters more than the invoice.
- The OpenAI→Venice fallback shows up as an *error transaction followed by
  a success transaction* in the LLM Calls table — the exact "what broke, how
  it healed" story the challenge asks for, generated for free.
- Firecrawl and Linkup searches surface as tool spans with their real
  arguments and scraped results, so a bad market-deck line is traceable to
  the exact query that fed it.

![Sentry Traces table — tripo.generate, rodin.generate and the other agent runs, with error, LLM-call, tool-call and cost columns](article-shots/zoom/sentry-traces-table.png)

And a single tool call expands into its full argument list — this one is
the generative district turning a player's stand description into a 3D
model request:

![Sentry trace detail — a gen_ai.execute_tool span showing the rodin.generate prompt arguments and duration](article-shots/zoom/sentry-tool-trace.png)

## The honest costs

Tracing is not free in the way that matters: every span is an extra
`fetch` inside an action that players are waiting on, so it's awaited with
a 2-second cap and fully no-ops without a DSN. The envelope transport is
~150 lines I now own — when Sentry changes the wire format, that's my
problem, not a dependency's. And the agents dashboard only shows what you
instrument: I traced the LLM and tool calls, not the sim ticks, so "the
economy crashed" would still be invisible.

Would I do it again? Yes — but I'd have instrumented *first*. I added
tracing after the providers were already dying, which meant the first
week of spans was basically an incident report. The dashboard paid for
itself the day the fallback chain went live, but the earlier I trace, the
earlier it pays.

## See it fail (gracefully)

The game is live at https://grunds.trustfall.xyz. You sign a pitch licence,
describe a stand, and the generative district builds it while the traced
agents keep the street alive:

![Grunds pitch licence — "ONE WEEK, ONE STAND" onboarding card](article-shots/zoom/game-pitch-card.png)

![Soft opening — the generated stand "THE CORNER CUP" with Ruth running the bar](article-shots/zoom/game-softopen-card.png)

![Gameplay — the morning brief, till running, regulars filing in](article-shots/zoom/game-street.png)

Repo: https://github.com/sneldao/grunds (`convex/sentryEnvelope.ts` is the
whole transport; `convex/openai.ts` is the five-deep chain).

This is my entry for the Sentry Agent Tracing Challenge — the tracing
surfaced a real multi-provider outage, the spans documented the fix, and
the fallback chain it inspired is still serving prose at $0/day.

#sentrychallenge
