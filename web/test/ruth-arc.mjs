// Phase 4 — Ruth's arc: hinted condition → asked cause → promised rest →
// a friend walks in. All state and UI live in main.js (condition, staffing
// row, dawn hooks); this file pins every step by shape.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { WalkinPool } from '../js/identity.js';
import { PatronSystem } from '../js/patrons.js';
import { weekMemory, crossingMemory, referredGuestMemory } from '../js/dayStories.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const main = readFileSync(resolve(root, 'web/js/main.js'), 'utf8');

// (1) Arc state + causes exist
test('Phase 4 · Ruth arc state and causes are declared', () => {
  assert.match(main, /ruthNoticed = false, ruthAsked = false, ruthRestDay = 0, ruthReturned = false/);
  assert.match(main, /RUTH_CAUSES/);
  assert.match(main, /I could still hear the queue when I got home\./);
  assert.match(main, /I close my eyes and I’m back at the counter\./);
});

// (2) Dawn hint: fading past 0.45, once, never day 1
test('Phase 4 · dawn notices Ruth fading exactly once', () => {
  assert.match(main, /!ruthNoticed && d > 1 && baristaCondition < 0\.45/);
  assert.match(main, /Ruth’s moving slow this morning — is she alright\?/);
});

// (3) Ask reveals the cause; the cause reads yesterday
test('Phase 4 · ask button reveals a cause read from yesterday’s floor', () => {
  assert.match(main, /brief-ruth-ask/);
  assert.match(main, /ask her what’s wrong/);
  assert.match(main, /lastDayStats\?\.balked \|\| 0\) > 50 \? RUTH_CAUSES\.rush : RUTH_CAUSES\.opens/);
  assert.match(main, /Ruth, quietly:/);
});

// (4) Promise locks tomorrow (never past the week); forced home honors it
test('Phase 4 · promise locks tomorrow’s staffing; rest day forces home', () => {
  assert.match(main, /brief-ruth-promise/);
  assert.match(main, /promise her tomorrow off/);
  assert.match(main, /ruthRestDay = Math\.min\(day \+ 1, CAMPAIGN\.days\)/);
  assert.match(main, /if \(ruthRestDay === d\) \{\s*\n?\s*if \(planDraft\) planDraft\.staffing = 'home'/);
  assert.match(main, /Ruth’s day off — as promised/);
});

// (5) Return: the morning after rest Ruth flags a real stranger — no
// invented history. The guest only becomes a regular by actually visiting.
test('Phase 4 · Ruth’s referral draws a real guest who must still visit', () => {
  const pool = new WalkinPool(7);
  pool.ensureDay(4);
  const guest = pool.heads.find(h => h.visits === 0);
  guest.referredByRuth = true;
  // an rng that would pick the far end of the cohort must not matter —
  // the referred guest always wins her own cohort's draw.
  const drawn = pool.draw(guest.cohort, () => 0.9999);
  assert.equal(drawn, guest);
  const ps = new PatronSystem({ add() {} }, {}, null, null, null, { random: () => 0.5, walkins: pool });
  assert.equal(ps._greetingFor({ pid: guest.pid }), `${guest.name} — Ruth sent me over.`);
  assert.equal(guest.visits, 0);
  assert.equal(guest.stage, 'visitor');
  pool.recordVisit(guest.pid, { day: 4, outcome: 'served' });
  assert.equal(guest.visits, 1);
  assert.notEqual(ps._greetingFor({ pid: guest.pid }), `${guest.name} — Ruth sent me over.`);
});

// (6) Reset rewinds the arc
test('Phase 4 · campaign reset clears Ruth’s arc', () => {
  assert.match(main, /ruthNoticed = false; ruthAsked = false; ruthRestDay = 0; ruthReturned = false;/);
});

// (7) weekMemory only remembers what actually happened
test('Phase 4 · weekMemory recounts real events only', () => {
  assert.equal(weekMemory({ standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 0, day: 5, robot: false, contracts: 0 }), '');
  // a promise for tomorrow is not yet a kept promise
  const pending = weekMemory({ standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 5, day: 4, robot: false, contracts: 0 });
  assert.equal(pending, '');
  const full = weekMemory({ standName: 'THE CORNER CUP', mugs: 2, top: { name: 'Mara', streak: 3 }, restDay: 4, day: 5, robot: false, contracts: 2 });
  assert.match(full, /2 mugs on the shelf at THE CORNER CUP\./);
  assert.match(full, /Mara came in 3 days running\./);
  assert.match(full, /You kept your promise\. Ruth took day 4 off\./);
  assert.match(full, /Idris wrote you 2 contracts\./);
  const robotWeek = weekMemory({ standName: 'THE CORNER CUP', mugs: 1, top: null, restDay: 4, day: 5, robot: true, contracts: 0 });
  assert.match(robotWeek, /The robot took the bar this week\./);
  assert.doesNotMatch(robotWeek, /Ruth took day/);
});

test('weekMemory reads losses and reconciliations from the real event order', () => {
  const roster = [
    { name: 'Mara', absence: 'lost', events: [{ day: 2, outcome: 'defected' }] },
    { name: 'Pip', absence: 'present', events: [{ day: 2, outcome: 'defected' }, { day: 2, outcome: 'served' }] },
    { name: 'Dev', absence: 'away', events: [{ day: 4, outcome: 'defected' }] },
    { name: 'Olu', absence: 'present', events: [{ day: 2, outcome: 'served' }] },
    { name: 'Esther', absence: 'lost', events: [{ day: 2, outcome: 'balked' }, { day: 3, outcome: 'balked' }] },
  ];
  assert.deepEqual(crossingMemory(roster, 5), { lost: ['Mara', 'Esther'], returned: ['Pip'], crossed: ['Dev'] });
  const summary = weekMemory({ standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 0, day: 5, robot: false, contracts: 0, ...crossingMemory(roster, 5) });
  assert.match(summary, /Mara and Esther go to Glasshouse now\./);
  assert.match(summary, /Pip crossed to Glasshouse, then came back\./);
  assert.match(summary, /Dev crossed to Glasshouse\./);
  assert.doesNotMatch(summary, /Olu/);
});

test('weekMemory only mentions Ruth’s guest after an actual serve', () => {
  const heads = [{ name: 'Ash', referredByRuth: true, events: [] }];
  assert.equal(referredGuestMemory(heads), null);
  assert.equal(weekMemory({ standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 4, day: 5, robot: false, contracts: 0, ruthGuest: null }).includes('Ash'), false);
  heads[0].events.push({ day: 5, outcome: 'balked' });
  assert.equal(referredGuestMemory(heads), null);
  heads[0].events.push({ day: 5, outcome: 'served' });
  assert.deepEqual(referredGuestMemory(heads), { name: 'Ash', visits: 1 });
  const summary = weekMemory({ standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 4, day: 5, robot: false, contracts: 0, ruthGuest: referredGuestMemory(heads) });
  assert.match(summary, /Ash came because Ruth sent them\./);
});

test('weekMemory makes the robot’s quieter room legible while it persists', () => {
  const base = { standName: 'THE CORNER CUP', mugs: 0, top: null, restDay: 0, day: 5, contracts: 0 };
  assert.doesNotMatch(weekMemory({ ...base, robot: false, quiet: 0 }), /quieter/);
  assert.match(weekMemory({ ...base, robot: true, quiet: 0.8 }), /The room is quieter for it\./);
  assert.match(weekMemory({ ...base, robot: false, quiet: 0.4 }), /The room is still quiet from the machine\./);
});
