// PR-2 — Showfloor autoplay (?demo=1).
//
// `?demo=1` runs the floor unattended: bypasses the licence + tutorial,
// and resolves every modal (brief / evening / letter / desk / paywall)
// plus the in-world ask card (accepted after the same 1.5s grace) — by
// clicking the same button the player would. A single keypress returns
// control to the player.
//
// Test scope:
//   1. demoMode flag flips on when ?demo=1 is in the URL
//   2. licence + tutorial are bypassed under demoMode
//   3. autoplayTick is registered (called from the main loop)
//   4. the modal→button map covers every modal that pauses the floor
//   5. the keydown listener flips _demoDisabled off autoplay
//   6. demoMoments (the real handler) resolves every card kind after the
//      same 1.5s grace — asks accepted, everything else dismissed
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demoMoments } from '../js/pace.js';

const root = new URL('../', import.meta.url);
const mainSrc = readFileSync(new URL('js/main.js', root), 'utf8');

// ---- 1. demoMode flag defined + read in the right places ------------
assert.ok(/const demoMode\s*=\s*!headless && urlParams\.has\('demo'\)/.test(mainSrc),
  'demoMode must be defined as !headless && urlParams.has("demo")');
assert.ok(/wantTutorial\s*=[^;]*!demoMode[^;]*!urlParams\.has\('skipTutorial'\)/.test(mainSrc),
  'demoMode must disable wantTutorial');
assert.ok(/const skipLicence\s*=[^;]*demoMode[^;]*urlParams\.has\('skipLicence'\)/.test(mainSrc),
  'demoMode must force skipLicence');

// ---- 2. autoplayTick wired into the main loop ----------------------
assert.ok(/autoplayTick\(now\)/.test(mainSrc),
  'autoplayTick(now) must be called from the main loop');
assert.ok(/function\s+autoplayTick\(now\)/.test(mainSrc),
  'autoplayTick must be a named function (not just an inline call)');

// ---- 3. Modal→button map --------------------------------------------
const modalToButton = {
  brief:    "btn = $('brief-open')",
  evening:  "btn = $('evening-hold')",
  letter:   "btn = $('letter-close')",
  paywall:  "btn = $('pw-close')",
  desk:     "btn = $('desk-close')",
  licence:  "btn = $('lic-sign')",
};
for (const [modal, expr] of Object.entries(modalToButton)) {
  assert.ok(mainSrc.includes(expr), `autoplayTick must handle #${modal} via ${expr}`);
}

// ---- 3b. the moment card resolves itself after the grace -------------------
assert.ok(/playDemoMoment\(now, top \? null : momentActive\)/.test(mainSrc),
  'autoplayTick must hand the live card to demoMoments');
assert.ok(/demoMoments\(\(\) => resolveOffer\(true\), momentAct\)/.test(mainSrc),
  'the demo accepts asks and dismisses every other card');
assert.ok(!/btn = \$\('offer-no'\)/.test(mainSrc), 'the old offer modal path is gone');

// ---- 4. Photo + keypress disable ------------------------------------
assert.ok(/doPhoto\(\)/.test(mainSrc) && /dayMin\s*>=\s*1080/.test(mainSrc),
  'autoplay must auto-fire doPhoto() at golden hour (dayMin >= 1080)');
assert.ok(/_demoDisabled\s*=\s*true/.test(mainSrc),
  'autoplay must listen for a keydown to disable itself');

// ---- 5. demoMoments: the real handler, exercised over a frame clock -------
{
  const accepted = [], dismissed = [];
  const play = demoMoments(() => accepted.push('ask'), (card) => dismissed.push(card.type));
  let now = 0;
  // every card kind the floor throws: only the ask is accepted, and only
  // after the grace — skipping the cupping is the demo's job, not a bonus
  for (const type of ['ask', 'plan', 'returning', 'counter', 'line', 'sam', 'ruth', 'cup']) {
    const card = { type };
    const before = accepted.length + dismissed.length;
    play(now, card);          // first sight — the grace starts
    play(now + 1499, card);   // inside the grace — nothing yet
    assert.equal(accepted.length + dismissed.length, before,
      `${type} resolved inside the 1500ms grace`);
    play(now + 1500, card);   // at the grace — resolves exactly once
    now += 5000;
  }
  assert.deepEqual(accepted, ['ask'], 'only the ask is accepted');
  assert.deepEqual(dismissed, ['plan', 'returning', 'counter', 'line', 'sam', 'ruth', 'cup'],
    'every other card is dismissed, not answered');

  // an overlapping new card restarts the grace — the second card does not
  // inherit the first card's clock
  {
    const res = [];
    const p = demoMoments(() => res.push('ask'), (c) => res.push(c.type));
    const card = { type: 'cup', n: 2 };
    p(0, { type: 'cup' });
    p(1400, card);   // a new card lands inside the grace
    p(2899, card);
    assert.equal(res.length, 0, 'a new card restarts the grace');
    p(2900, card);
    assert.deepEqual(res, ['cup']);
  }

  // a modal on top passes null — the card's grace resets rather than firing
  // blind underneath it
  {
    const res = [];
    const p = demoMoments(() => res.push('ask'), (c) => res.push(c.type));
    const card = { type: 'line' };
    p(0, card);
    p(1000, null);   // a modal covers the floor
    p(2000, card);   // card again — fresh grace, not 2s spent
    p(3499, card);
    assert.equal(res.length, 0, 'a covered card does not resolve');
    p(3500, card);
    assert.deepEqual(res, ['line']);
  }
}

// ---- 6. keydown listener flips _demoDisabled -----------------------------
assert.ok(/window\.addEventListener\('keydown'/.test(mainSrc) && /_demoDisabled = true/.test(mainSrc),
  'autoplay must listen for a keydown to disable itself');

console.log(JSON.stringify({
  passed: true,
  tests: 6 + Object.keys(modalToButton).length,
  modalsCovered: Object.keys(modalToButton),
}));

