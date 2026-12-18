// Long-term patron memory must belong to the campaign that created it.
// The helper is behavioral; the backend/client wiring is pinned structurally
// because invoking Convex actions would hit paid memory/LLM services.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { memoryScopeFor } from '../js/memoryScope.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const main = readFileSync(resolve(root, 'web/js/main.js'), 'utf8');
const http = readFileSync(resolve(root, 'convex/http.ts'), 'utf8');
const nebius = readFileSync(resolve(root, 'convex/nebius.ts'), 'utf8');
const supermemory = readFileSync(resolve(root, 'convex/supermemory.ts'), 'utf8');

test('memory scope is stable for one campaign and distinct across campaigns', () => {
  const base = { seed: 7, owner: 'stand-abc', runId: 'run-1' };
  assert.equal(memoryScopeFor(base), memoryScopeFor({ ...base }));
  assert.notEqual(memoryScopeFor(base), memoryScopeFor({ ...base, runId: 'run-2' }));
  assert.notEqual(memoryScopeFor(base), memoryScopeFor({ ...base, seed: 8 }));
  assert.notEqual(memoryScopeFor(base), memoryScopeFor({ ...base, owner: 'stand-def' }));
});

test('memory scope tolerates missing identity without collapsing distinct runs', () => {
  assert.equal(memoryScopeFor({}), memoryScopeFor({ seed: 7 }));
  assert.notEqual(memoryScopeFor({ runId: 'a' }), memoryScopeFor({ runId: 'b' }));
});

test('campaign memory id is saved, restored, and rewound on reset', () => {
  assert.match(main, /memoryRunId: ensureMemoryRunId\(\)/);
  assert.match(main, /memoryRunId = save\.memoryRunId \|\| null/);
  assert.match(main, /if \(coreOnly !== true\) memoryRunId = null;/);
});

test('client sends the campaign memory scope to both prose surfaces', () => {
  assert.match(main, /body: JSON\.stringify\(\{ body: L\.body, scope: memoryScope\(\) \}\)/);
  assert.match(main, /body: JSON\.stringify\(\{ name: reg\.name, cohort: reg\.coh, context, scope: memoryScope\(\) \}\)/);
});

test('backend carries scope into patron namespaces and prose cache keys', () => {
  assert.match(http, /scope: typeof payload\.scope === "string" \? payload\.scope\.slice\(0, 160\) : undefined/);
  assert.match(nebius, /scope: v\.optional\(v\.string\(\)\)/);
  assert.match(nebius, /memoryScope\(args\.scope\)/);
  assert.match(nebius, /nebius:letter:v2/);
  assert.match(nebius, /nebius:gossip:v2/);
  assert.doesNotMatch(nebius, /nebius:(letter|gossip):v1/);
  assert.match(supermemory, /patronNamespace\(args\.name, args\.scope\)/);
});
