// Entry delight regression: loading is a visible ritual, not a dead button;
// the licence is a street card rather than a bare form; the one tutorial card
// shows the rush instead of burying it in a paragraph.
// Run: node web/test/onboarding-delight.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = p => readFileSync(join(ROOT, p), 'utf8');
const html = read('web/index.html');
const main = read('web/js/main.js');
const world = read('web/js/world.js');

// ---- title + loading ---------------------------------------------------------
for (const id of ['boot-progress', 'boot-line', 'bootfill'])
  assert.ok(html.includes(`id="${id}"`), `title has #${id}`);
assert.ok(html.includes('t-postcard') && html.includes('./assets/board/first-light.webp'),
  'the entry leads with street artwork');
assert.ok(html.includes('./assets/board/unwritten-sign.webp') && html.includes('its sign still blank'),
  'the licence artwork leaves the sign blank for the player');
assert.ok(read('tools/preview-local.mjs').includes("'.webp': 'image/webp'"), 'the local preview serves the artwork');
assert.ok(html.includes('font-size: clamp(50px, 6vw, 80px)'),
  'the masthead is sized inside its column instead of sliding under the artwork');
assert.ok(html.includes('body:has(#title.show) #hud') && html.includes('body:has(#title.show) #levers'),
  'game chrome steps aside while the title is up');
assert.ok(html.includes('boot-cup') && html.includes('@keyframes steamRise'),
  'the loader has the coffee-cup steam illustration');
assert.ok(html.includes('@keyframes bootScan'), 'the pre-asset phase is visibly indeterminate');
assert.ok(html.includes('@media (prefers-reduced-motion: reduce) { .boot-cup span'),
  'loader motion respects reduced motion');
assert.ok(html.includes('id="boot-status"') && html.includes('aria-live="polite"') && main.includes('paintLoad.stage !== stage'),
  'screen readers hear stage changes rather than every asset tick');
assert.ok(main.includes('document.getElementById(\'bootfill\')') || main.includes('document.getElementById("bootfill")'),
  'paintLoad writes the progress bar');
assert.ok(main.includes('paintLoad.pct = Math.max'), 'progress never regresses when late assets join');
assert.ok(main.includes('the street is awake') && main.includes('lighting the windows') && main.includes('setting the tables'),
  'loading stages read as café rituals');
assert.ok(!main.includes('loading the street… ${done}/${total}'), 'raw asset counts are gone');
assert.ok(main.includes('paintLoad(1, 1)'), 'ready paints a full bar before enabling entry');
assert.ok(world.includes('function trackLoad(p)'), 'world asset loads share progress tracking');
const pfBlock = world.slice(world.indexOf('function placePF'), world.indexOf('W.pfNight ='));
assert.ok(pfBlock.includes('return trackLoad(p)'), 'Polyfork assets no longer stall the loading meter');
console.log('ENTRY   street art · cup steam · truthful progress');

// ---- tutorial visual ---------------------------------------------------------
assert.ok(html.includes('.tut-scene') && html.includes('.tut-queue') && html.includes('.tut-choices'),
  'tutorial visual styles exist');
assert.ok(main.includes('class="tut-scene"') && main.includes('class="tut-queue"'),
  'the tutorial paints the 14:00 queue');
assert.ok(main.includes('class="tut-choice"><b>1 · buy') && main.includes('class="tut-choice"><b>2 · sell'),
  'the two rush answers read as parallel cards');
assert.ok(main.includes('Made-to-order cups take <b>four times the bar work</b>'),
  'the lesson survives the condensation');
assert.ok(main.includes('${fmt(ECON.batchCost)}') && main.includes('${fmt(ECON.matchaDeal)}'),
  'tutorial prices still come from ECON');
assert.ok(html.includes('<div id="tbody">'), 'the tutorial body can hold structured markup');
console.log('TUTORIAL  visual rush · two choices · same economics');

// ---- soft opening ------------------------------------------------------------
assert.ok(!html.includes('softintro-dots'), 'the one-card soft opening does not promise a second step');
assert.ok(main.includes("prim.textContent = 'Open the doors'"), 'the soft opening keeps one visible decision');
assert.ok(main.includes("portraitCanvas('ruth', 'commuters', 72)"), 'Ruth is visibly present at the first opening');
console.log('OPENING  Ruth portrait · one choice · no dead progress dots');

console.log('\nPASS — onboarding delight: first paint, loading, and first lesson are visual');
