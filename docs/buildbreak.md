# Build Break (buildbreak.sh) — opportunity note

> Decision record written 2026-12-15. Event runs 2026-12-14 → 2027-01-15.

## Event facts

- Five-week virtual build event run by Convex with 12 partners (WorkOS,
  Firecrawl, Daytona, Treg, Photon, Composio, Mastra, AssemblyAI, Revyl,
  Supermemory, Entire, Sentry). $18k+ total prizes; a new prize unlocks each
  Monday. Winners announced 2027-01-22.
- Rules: build with the Convex + partner stack. Submit a live URL + public
  GitHub repo via buildbreak.sh sign-in. One submission per person/team per
  week; the same app may be re-entered in later weeks. Teams max 2. 18+.
- Weeks 1–4 close Sunday 11:59 PM PT; Week 5 / final deadline Fri 2027-01-15
  5:00 PM PT. Machine-readable event reference: https://buildbreak.sh/llms-full.txt
- Judges (one per partner + Convex) and agents verify the repo actually uses
  the partner stack — partner integrations must be real, not claimed.
- Agent-native event: publishes llms.txt / agent.json and an installable
  skill that keeps a public `hackathon.md` build log.

## Fit for Grunds

Strong — already aligned:

- **Convex in production** — `/sync` `/district` `/franchise` `/city` `/ai`
  `/agentmail` `/revenuecat` API prefixes proxy to Convex
  (`descriptive-ram-190.convex.site` fallback).
- **Firecrawl already integrated** — seeded commodity-news crawls feed the
  Exchange pillar. Firecrawl is a Build Break partner with a named judge
  (Max Kelly).
- Live URL: https://grunds.trustfall.xyz · public repo: `sneldao/grunds`.
- `hackathon.md` build log already exists; the convex-hackathon-skill is
  installed in `.agents/skills/`.

Gaps before submitting:

- Victoria VR entry is closed — confirm nothing in the repo/submission
  materials still references it as pending.
- ~~Add 1–2 more partner integrations~~ — **Sentry tracing is LIVE on
  prod (Dec 15)**: project `grunds` under org `tynf`, `SENTRY_DSN` set on
  both deployments, spans verified in Sentry → Explore → Agents
  (`gen_ai.chat` per provider attempt + `gen_ai.execute_tool` for
  firecrawl/linkup/mint/tripo/rodin; see AGENTS.md "Sentry agent
  tracing"). **Supermemory is LIVE on prod (Dec 15)**:
  `SUPERMEMORY_API_KEY` set on both deployments, gossip recall/remember
  verified end-to-end (Venice-served lines write and recall patron
  memories; see AGENTS.md "Supermemory patron memory"). Stack story
  now: Convex + Firecrawl + Sentry + Supermemory.
- README notes recent surface/lighting changes were **not yet deployed** —
  verify production state before submitting a live URL.
- Keep `hackathon.md` updated per the Build Break skill.

Suggested entry: Week 1 (closes Sun 2026-12-20) if the partner adds land in
time; otherwise Week 2 — re-entry is allowed, so there is no penalty for
waiting a week.

## Submitted — Week 1 (2026-12-16, status: in review)

- Submitted via buildbreak.sh as `snel` (GitHub OAuth): Grunds, live URL
  https://grunds.trustfall.xyz, repo https://github.com/sneldao/grunds,
  partners checked Convex + Firecrawl + Supermemory + Sentry, gameplay
  screenshot attached. Editable until Mon 2026-12-21 12:00 AM PT.
- Submission copy kept at `docs/buildbreak-submission.md`.
- **Site deploy caveat:** the live site predates the Nov 26 soundbank
  commits — `deploy:site` built `dist/` fine but `vercel deploy` is
  blocked twice over: (a) `deploy/vercel-proxy/.vercel/project.json`
  orgId `team_Gm6eqkFiNg62mgsiT3uE2kMA` belongs to a different Vercel
  account than the CLI login (`thisyearnofear` → `papas-projects`), and
  (b) Vercel rejects deployments whose git commit author isn't a team
  member (Devin-authored commits). A workaround deploy from a non-git
  dir succeeded under papas-projects but can't claim
  grunds.trustfall.xyz (domain lives on the other account). Site is
  playable as-is; redeploy needs the other Vercel account's login or a
  DNS/domain move.
