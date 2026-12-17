// Playtest fixes — the clock, the letter's tense, and the frontage.
//
// Three defects from a two-day play session, each with a unit:
//   1. pace.js — a decision on screen used to leave the day running (a 45
//      sim-minute card is nine real seconds at 5×), so players lost calls
//      they were still reading.
//   2. letter.js — the roaster could forecast a cold front and scold you for
//      ignoring the same cold front, three lines apart.
//   3. standSpec.js — the described stand decided a cohort and a pull but
//      never a look, so every stand wore the same brass-and-cream awning.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { holdsClock, isQuiet } from '../js/pace.js';
import { batchAdvice } from '../js/dayStories.js';
import { composeLetter } from '../js/letter.js';
import { archetypeFor, lookForArchetype, ARCHETYPE_LOOK } from '../js/standSpec.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const main = readFileSync(resolve(root, 'web/js/main.js'), 'utf8');

const trading = { phase: 'trading', paused: false, closed: false, modalOpen: false, cardVisible: false };

// ---- 1. the clock ------------------------------------------------------------

test('a visible card holds the clock', () => {
  assert.equal(holdsClock({ ...trading, cardVisible: true }), true);
});

test('an open modal holds the clock', () => {
  assert.equal(holdsClock({ ...trading, modalOpen: true }), true);
});

test('a hold never resurrects a paused, closed or non-trading day', () => {
  assert.equal(holdsClock({ ...trading, paused: true, cardVisible: true }), false);
  assert.equal(holdsClock({ ...trading, closed: true, cardVisible: true }), false);
  assert.equal(holdsClock({ ...trading, phase: 'planning', modalOpen: true }), false);
});

test('nothing on screen means the day runs', () => {
  assert.equal(holdsClock({ ...trading }), false);
});

test('the quiet clock and the held clock disagree — a held card is not quiet', () => {
  const s = { ...trading, dayMin: 400, settled: true, offerResolved: true, momentPending: false, incidentPending: false, cardVisible: true };
  assert.equal(isQuiet(s), false);
  assert.equal(holdsClock(s), true);
});

test('the loop gates the tick, the burst paths and the banked time on the hold', () => {
  assert.ok(/const clockHeld = !headless && holdsClock\(\{/.test(main), 'the loop must derive the hold from the shared rule');
  assert.ok(/Headless keeps its old clock/.test(main), 'headless fixtures must not freeze on a card');
  assert.ok(/if \(clockHeld\) acc = 0;/.test(main), 'banked tick debt must not spend on resume');
  assert.ok(/if \(started && !clockHeld && !closed/.test(main), 'the tick loop must obey the hold');
});

// ---- 2. the letter ------------------------------------------------------------

const base = {
  day: 3, index: 1.1, indexPrev: 1.0, cost: 1.4, sold: 80, balked: 10,
  defections: 0, reputation: 70, debt: 0, contract: null, player: 'Sam',
  mode: 'review', event: { tier: 'warn', head: 'A RUMOUR OFF THE PLATEAU', line: 'There’s talk of a cold front building. Nobody’s contracted yet. You could.' },
};
const idris = {
  contractsTaken: 0, settledCount: 0, ignoredAdvice: 0, loyal: false,
  lastHedge: 'hold', boardMoved: 0.02, houseLot: 'Colombia Huila', houseRoast: 3, houseAge: 1, topRegular: null,
};

test('the actual rumour is printed, scolding or not', () => {
  const L = composeLetter({ ...base, event: { ...base.event, id: 'rumour_frost' }, idris: { ...idris, ignoredAdvice: 1 } });
  assert.ok(/cold front building/i.test(L.body), 'the review prints the real event line');
  assert.ok(!/rode naked/.test(L.body), 'the live rumour is not scolded');
});

test('the frost memory reads on other days as memory, not certainty', () => {
  const ev = { id: 'harvest_row', tier: 'calm', head: 'QUIET BELT', line: 'quiet' };
  const L = composeLetter({ ...base, event: ev, idris: { ...idris, ignoredAdvice: 1 } });
  assert.ok(/whispered about weather before/.test(L.body), 'the scolding survives off-rumour days');
  assert.ok(!/did build/.test(L.body), 'it cannot confirm a frost it never saw');
});

test('the rumour line warns regardless of memory', () => {
  const ev = { id: 'rumour_frost', tier: 'warn', head: 'A RUMOUR', line: 'talk' };
  const seen = composeLetter({ ...base, mode: 'planning', event: ev, idris: { ...idris, ignoredAdvice: 0 } });
  const burned = composeLetter({ ...base, mode: 'planning', event: ev, idris: { ...idris, ignoredAdvice: 1 } });
  assert.ok(/hasn’t gone away/.test(seen.body), 'the first warning must be explicit');
  assert.ok(/hasn’t gone away/.test(burned.body), 'a live rumour still warns after an ignored one');
});

test('a real event head is trusted as the previous close', () => {
  const L = composeLetter({ ...base, mode: 'planning', event: { id: 'frost_minas', tier: 'cata', head: 'FROST IN MINAS', line: 'the frost line' } });
  assert.ok(/Previous close: FROST IN MINAS/.test(L.body));
  const rev = composeLetter({ ...base, event: { id: 'frost_minas', tier: 'cata', head: 'FROST IN MINAS', line: 'the frost line' } });
  assert.ok(/the frost line/.test(rev.body), 'the review prints the real event line');
});

test('the sign-off answers to the day, instead of printing the same line every night', () => {
  const clean = composeLetter({ ...base, sold: 120, balked: 0, idris });
  const rough = composeLetter({ ...base, sold: 60, balked: 30, debt: 40, idris });
  const plain = composeLetter({ ...base, idris });
  const tails = [clean, rough, plain].map(L => L.body.split('\n').pop());
  assert.equal(new Set(tails).size, 3, 'three different days, three different sign-offs');
  assert.ok(/start believing it/.test(clean.body.split('\n').pop()));
  assert.ok(/keep my mouth shut/.test(rough.body.split('\n').pop()));
});

test('the body opens with the day and then the market — not stacked by source', () => {
  const L = composeLetter({ ...base, idris });
  const day = L.body.indexOf('A workable day');
  const market = L.body.indexOf("The board's at");
  assert.ok(day > -1 && market > -1, 'both halves must be present');
  assert.ok(day < market, 'his memory of the day comes before the board report');
});

// ---- 3. the frontage ----------------------------------------------------------

test('a late-night counter and a pastry case do not wear the same awning', () => {
  const bar = lookForArchetype(archetypeFor('a candlelit basement cellar bar with vinyl records'));
  const cake = lookForArchetype(archetypeFor('a croissant and pastry counter by the station'));
  assert.notEqual(bar.a, cake.a, 'the archetype must reach the palette');
});

test('every archetype with a look is a real archetype, and unknown ids fall back', () => {
  assert.equal(lookForArchetype('nightEats'), ARCHETYPE_LOOK.nightEats);
  assert.equal(lookForArchetype('not-a-thing'), ARCHETYPE_LOOK.DEFAULT);
  for (const id of Object.keys(ARCHETYPE_LOOK)) {
    if (id === 'DEFAULT') continue;
    assert.equal(typeof archetypeFor(id), 'string');
  }
});

test('the sign and the awning are driven from main, not hardcoded', () => {
  assert.ok(/world\.setStandLook\?\.\(\{ name: standName, look \}\)/.test(main),
    'applyStandLook must pass the name and look to the world');
  assert.ok(/applyStandLook\(\);/.test(main), 'signing the licence must repaint the frontage');
});

// ---- 4. the patron speaks -----------------------------------------------------

test('"Say hello" lands the reply where the player is looking', () => {
  assert.ok(/momentSpeak\(m, castReplyLine\(m\.name/.test(main), 'the greeting must carry a line');
  assert.ok(/moment-said/.test(main), 'the line lands inside the card — a world bubble alone was missable');
  assert.ok(/const CAST_HELLO = \{/.test(main), 'each regular needs a voice');
});

test('every cast member has a greeting — an empty table is a silent patron', () => {
  const cast = readFileSync(resolve(root, 'web/js/cast.js'), 'utf8');
  const names = [...cast.matchAll(/^\s{2}(\w+):\s*\{\s*bio:/gm)].map(m => m[1]);
  assert.ok(names.length >= 8, `expected the full roster, saw ${names.join(', ')}`);
  for (const n of names) assert.ok(new RegExp(`\\b${n}:\\s*\\{?\\s*(\\{ )?`).test(main) || main.includes(`  ${n}:`), `${n} has no line in CAST_HELLO`);
});

// ---- 5. the evening card ------------------------------------------------------

test('the evening card reports the till, and tomorrow reads today', () => {
  assert.ok(/through the till · \$\{waveBalked\} walked/.test(main), 'sales and pours must not share one word');
  // tomorrow's batch advice reads the leftovers and the dry spell, real module
  assert.match(batchAdvice(23, '14:50'), /23 cups left/, 'an unsold batch must say so tomorrow');
  assert.match(batchAdvice(23, '14:50'), /waiting/, 'leftovers argue for waiting even after an earlier stockout');
  assert.match(batchAdvice(0, '14:50'), /ran dry at 14:50/, 'a dry batch names the hour it ran out');
  assert.match(batchAdvice(0, '14:50'), /top-up at 8 cups/, 'a dry batch points at the top-up line');
  assert.match(batchAdvice(8, null), /watch the line/, 'a steady batch still gets an honest nudge');
});

// ---- 6. the brief -------------------------------------------------------------

test('the day\'s new mechanic sits above the fold and is never clamped', () => {
  const html = readFileSync(resolve(root, 'web/index.html'), 'utf8');
  assert.ok(/#brief-new \{ order: -2;/.test(html), 'the new-today card must be ordered under the required call');
  assert.ok(!/<div id="brief-tools">\s*\n\s*<div id="brief-new"/.test(html), 'it can no longer be trapped at the bottom of the tools block');
  assert.ok(/sec\.id === 'brief-new'/.test(main), 'the clamp must skip it');
  assert.ok(/#brief-summary \{ white-space: normal/.test(html), 'the footer line must wrap, not ellipse mid-word');
});
