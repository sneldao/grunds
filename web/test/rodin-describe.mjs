// Offline provider-chain test for the describe path (convex/rodin.ts +
// convex/franchise.ts run inside the shared VM seam). Player words grow
// through Rodin → Meshy → Tripo; photo prompts stay on Tripo; the shared
// tripoAssets spine means status/record/streets/mirror need no changes.
// Handler behavior is exercised against stubbed ctx/fetch — no network —
// so the checks cannot silently diverge from the routing they exercise.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { convexLoader } from './helpers/convex.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const fails = [];
function check(name, cond, detail) { if (!cond) fails.push(`${name}: ${detail || 'failed'}`); else console.log('  PASS', name); }
async function checkAsync(name, p) { try { await p; console.log('  PASS', name); } catch (e) { fails.push(`${name}: ${e.message}`); } }

const load = await convexLoader({
  process: { env: { RODIN_API_KEY: 'offline-test' } },
  fetch: async () => ({ ok: true, status: 201, json: async () => ({ error: 'refused', uuid: 'unused', jobs: { subscription_key: 'unused' } }) }),
});
const R = (await load(join(ROOT, 'convex/rodin.ts'))).namespace;
const F = (await load(join(ROOT, 'convex/franchise.ts'))).namespace;

const rodin = readFileSync(join(ROOT, 'convex/rodin.ts'), 'utf8');
const convexFr = readFileSync(join(ROOT, 'convex/franchise.ts'), 'utf8');
const convexTripo = readFileSync(join(ROOT, 'convex/tripo.ts'), 'utf8');
const http = readFileSync(join(ROOT, 'convex/http.ts'), 'utf8');
const crons = readFileSync(join(ROOT, 'convex/crons.ts'), 'utf8');
const schema = readFileSync(join(ROOT, 'convex/schema.ts'), 'utf8');
const frJs = readFileSync(join(ROOT, 'web/js/franchise.js'), 'utf8');
const main = readFileSync(join(ROOT, 'web/js/main.js'), 'utf8');
const envExample = readFileSync(join(ROOT, '.env.example'), 'utf8');

// ============================================================
// 1) convex/rodin.ts — the provider module
// ============================================================
check('rodin keys are namespaced off the tripo space', rodin.includes('return `rodin:${hashKey(fingerprint)}`'));
check('spec carries the workhorse tier + Raw + face target', rodin.includes('RODIN_MODEL = "Gen-2.5-Low"') && rodin.includes('RODIN_MESH_MODE = "Raw"') && rodin.includes('RODIN_FACE_TARGET = 10000'));
check('submit posts multipart to /rodin with the proof settings', rodin.includes('`${BASE}/rodin`') && rodin.includes('new FormData()') && rodin.includes('quality_override') && rodin.includes('geometry_file_format'));
await checkAsync('a refused submit claims then refunds the daily slot', (async () => {
  const mutations = [];
  const refused = await R.generate.handler({
    runQuery: async () => null,
    runMutation: async ref => { mutations.push(ref.__ref); return 1; },
  }, { prompt: 'little green kiosk', model: R.RODIN_MODEL });
  assert.equal(refused.fallback, true);
  assert.equal(refused.error, 'refused');
  assert.deepEqual(mutations, ['apiCache.claimDaily', 'apiCache.refundDaily']);
})());
check('status polls subscription_key, download takes task_uuid', rodin.includes('"/status"') && rodin.includes('subscription_key') && rodin.includes('"/download"') && rodin.includes('task_uuid'));
check('download picks the .glb before any query string', rodin.includes('.glb(\\?|$)'));
check('429 is a retry-next-tick, not a failure', rodin.includes('status === 429'));
check('seeds mod down to the Rodin 0-65535 range', rodin.includes('% 65536'));
check('generate reuses live rows before spending', rodin.includes('existing.provider === "rodin"'));
check('missing key degrades to fallback, never throws', rodin.includes('RODIN_API_KEY') && rodin.includes('fallback: true'));
check('daily spend guard refunds unstarted tasks', rodin.includes('claimDaily') && rodin.includes('refundDaily') && rodin.includes('rodin-generate'));
check('pollTask + reaper entry points exist', rodin.includes('export const pollTask') && rodin.includes('export const reaper'));
check('reaper shares the tripo thresholds', rodin.includes('REAPER_DEAD_MS') && rodin.includes('REAPER_STUCK_MS') && rodin.includes('NUDGE_MS'));
check('rows reuse the tripoAssets spine (no new table)', rodin.includes('internal.tripo.markProcessing') && rodin.includes('internal.tripo.applyResult') && rodin.includes('internal.tripo.staleProcessing'));
check('no Rodin table in the schema', !schema.includes('rodinAssets'));

// ============================================================
// 2) convex/franchise.ts — the builder chain: Rodin → Meshy → Tripo
// ============================================================
check('rodinSpec frames words with the same house frame', convexFr.includes('rodinSpec') && convexFr.includes('prompt: `${prompt}${FRANCHISE_FRAME}`'));
check('rodin key contract mirrors the tripo one', convexFr.includes('rodinFranchiseKey') && convexFr.includes('return rodinKey(rodinSpec(seed, lot, prompt))'));
check('describe takes the builder escape hatch', convexFr.includes('builder: v.optional(v.string())'));
{
  const text = 'little green kiosk';
  const image = 'https://example.org/kiosk.jpg';
  async function route(prompt, builder, expected) {
    const calls = [], records = [];
    const hit = expected.at(-1);
    const result = await F.describe.handler({
      runQuery: async () => ({ lots: [] }),
      runAction: async (ref, spec) => {
        if (ref.__ref === 'standSpec.expand') return null;
        const provider = ref.__ref.split('.')[0];
        calls.push(provider);
        if (prompt === image) assert.equal(spec.imageUrl, image);
        return provider === hit ? { status: 'processing' } : { fallback: true, status: 'missing' };
      },
      runMutation: async (ref, args) => { assert.equal(ref.__ref, 'franchise.record'); records.push(args.key); },
    }, { seed: 7, lot: '14', day: 3, prompt, builder });
    assert.deepEqual(calls, expected);
    assert.equal(result.status, 'processing');
    const keyFor = { rodin: F.rodinFranchiseKey, meshy: F.meshyFranchiseKey, tripo: F.franchiseKey };
    assert.deepEqual(records, [keyFor[hit](7, '14', prompt)]);
  }
  await checkAsync('words hit Rodin first', route(text, undefined, ['rodin']));
  await checkAsync('a Rodin miss falls through to Meshy', route(text, undefined, ['rodin', 'meshy']));
  await checkAsync('two builder misses still land on Tripo', route(text, undefined, ['rodin', 'meshy', 'tripo']));
  await checkAsync('builder=rodin pins the chain to Rodin then Tripo', route(text, 'rodin', ['rodin', 'tripo']));
  await checkAsync('builder=meshy pins the chain to Meshy then Tripo', route(text, 'meshy', ['meshy', 'tripo']));
  await checkAsync('builder=tripo skips the builders entirely', route(text, 'tripo', ['tripo']));
  await checkAsync('photo prompts stay on Tripo even with a builder pinned', route(image, 'rodin', ['tripo']));
}
check('a Rodin success records under the rodin key', convexFr.includes('rodinFranchiseKey(args.seed, args.lot, prompt)'));
check('image inputs skip Rodin entirely', convexFr.includes('isImageInput(prompt)'));
check('persist stores Rodin outputs on Grove too', /if \(args\.modelUrl\)[\s\S]*?internal\.tripo\.persist/.test(convexTripo));
check('nudge dispatches on the row provider', convexFr.includes('t.provider === "rodin"') && convexFr.includes('internal.rodin.pollTask') && convexFr.includes('internal.tripo.pollTask'));

// ============================================================
// 3) wiring — http, crons, client, env
// ============================================================
check('http passes builder through to describe', http.includes('p.get("builder")') && http.includes('byline, builder'));
check('hourly rodin reaper is scheduled', crons.includes('"rodin-task-reaper"') && crons.includes('internal.rodin.reaper'));
check('client sends the builder opt-out', frJs.includes('&builder=tripo'));
check('main wires ?builder=tripo through', main.includes('builder=tripo'));
check('env documents the key + daily budget', envExample.includes('RODIN_API_KEY=') && envExample.includes('RODIN_DAILY_BUDGET=10'));

console.log(fails.length ? `\nFAIL (${fails.length}):\n - ${fails.join('\n - ')}` : '\nPASS — describe chain verified offline: words → Rodin → Meshy → Tripo · photos stay Tripo · refusals claim+refund');
process.exit(fails.length ? 1 : 0);
