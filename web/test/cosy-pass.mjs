// The cosy pass — the cupping counter, Ruth's account, tomorrow's face, the mugs.
//
// The second half of a playtest write-up: the first PR fixed what was broken,
// this one adds the warmth the game was reaching for and never landed. Every
// unit here guards a beat that only works if it is actually wired to the state.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const main = read('web/js/main.js');
const world = read('web/js/world.js');
const camera = read('web/js/camera.js');
const html = read('web/index.html');

// ---- the cupping counter -----------------------------------------------------

test('the cupping runs before the door opens, from day two, once a day', () => {
  assert.ok(/if \(d >= 2 && !softDay && !momentsTest\)\s*\n\s*momentEnqueue\('cup'/.test(main),
    'the ritual must be gated off the soft opening, off day one, and off the moments harness');
  assert.ok(/`cup:\$\{d\}`/.test(main), 'one cupping per day, keyed by the day');
});

test('you can be wrong about the coffee, and being wrong costs you', () => {
  const good = main.match(/const CUP_VOICE_GOOD = (-?[\d.]+);/);
  const bad = main.match(/const CUP_VOICE_BAD = (-?[\d.]+);/);
  assert.ok(good && bad, 'both readings must have a price');
  assert.ok(Number(good[1]) > 0, 'a true read must pay');
  assert.ok(Number(bad[1]) < 0, 'a flattering read must cost');
  assert.ok(/cupQuality\(lotState\.age\(id, day\), entryRoastQuality\(id\), !!e\.scorched\) \* \(1 \+ cupVoiceBonus\)/.test(main),
    'the reading has to reach the cup the room drinks');
});

test('three sips, and the right one comes from the roast not the dice', () => {
  const sips = [...main.matchAll(/\{ key: '(\w+)', label:/g)].map(m => m[1]);
  for (const k of ['flat', 'soft', 'bright']) assert.ok(sips.includes(k), `missing the ${k} sip`);
  assert.ok(/const rq = entryRoastQuality\(lotState\.house\);/.test(main), 'the band must be read off the roast quality');
  assert.ok(/return rq >= 0\.68 \? 'bright' : rq >= 0\.42 \? 'soft' : 'flat';/.test(main));
});

test('the cupping card does not close on the first sip', () => {
  assert.ok(/\} else if \(m\.type === 'cup'\) \{/.test(main));
  assert.ok(/chooseCupReading\(m, sip\.key\)/.test(main), 'a sip must resolve the card, not dismiss it');
  assert.ok(/momentSpeak\(m, right/.test(main), 'Ruth answers the reading');
});

test('the reading lands on the receipt and resets every dawn', () => {
  assert.ok(/cupVoiceLine\(\)/.test(main), 'the receipt must say how you read the lot');
  assert.ok(/cupVoice = null; cupVoiceBonus = 0;/.test(main), 'a bad read cannot carry into tomorrow');
});

// ---- Ruth, and tomorrow's face ----------------------------------------------

test('Ruth gets an account of the day, not a status line', () => {
  assert.ok(/function ruthCloseLine\(\)/.test(main));
  assert.ok(/She says it like a warning/.test(main), 'she has a voice');
  assert.ok(/const rl = ruthCloseLine\(\); if \(rl\) lessons\.push\(rl\);/.test(main), 'and the receipt prints it');
  assert.ok(/baristaCrisis\) return 'Ruth worked a shift she shouldn’t have/.test(main), 'a broken Ruth is not a cheerful line');
});

test('the evening card ends on a person, not just a forecast', () => {
  assert.ok(/function tomorrowFace\(\)/.test(main));
  assert.ok(/const face = tomorrowFace\(\);/.test(main), 'the face must reach the evening card');
  assert.ok(/days straight/.test(main), 'a streak is a reason to open tomorrow');
  assert.ok(/if \(day >= CAMPAIGN\.days\) return null;/.test(main), 'a streak is meaningless after the last day');
});

// ---- the mugs ----------------------------------------------------------------

test('the mug shelf exists, fills from regulars, and stays bounded', () => {
  assert.ok(/W\.setRegularMugs = \(n\) =>/.test(world), 'the world must offer a mug count');
  assert.ok(/const want = Math\.max\(0, Math\.min\(14, Math\.round\(n\) \|\| 0\)\);/.test(world), 'a shelf is finite');
  assert.ok(/mugRow\.clear\(\)/.test(world), 're-rendering must not stack mugs forever');
  assert.ok(/world\.setRegularMugs\?\.\(\(regulars\.regulars \|\| \[\]\)\.filter\(r => r && \(r\.visits \|\| 0\) > 0\)\.length\)/.test(main),
    'the count must be regulars who actually came back');
});

// ---- the rest of the correctness pass ---------------------------------------

test('the receipt says which counter it is counting', () => {
  assert.ok(/cups pulled from the sack/.test(main), 'the sack and the till are different measures');
  assert.ok(/through the till\` : ''/.test(main) || /const tillBit = served > 0 && pouredN > served/.test(main));
});

test('a held card freezes the camera too', () => {
  assert.ok(/holdStill\(\)/.test(camera), 'the rig needs a hold');
  assert.ok(/if \(clockHeld\) \{ try \{ rig\.holdStill\?\.\(\); \} catch \{\} \}/.test(main), 'and the loop must call it');
});

test('the smallest text is not 11px', () => {
  const fs1 = html.match(/--fs-1: (\d+(?:\.\d+)?)px/);
  assert.ok(fs1 && Number(fs1[1]) >= 12, `--fs-1 is ${fs1 && fs1[1]}px; the receipt body was unreadable at 960p`);
});

test('the fold and the card buttons are real hit targets', () => {
  assert.ok(/#moment-actions button \{[^}]*min-height: 34px/.test(html), 'card buttons need a thumb, not a cursor tip');
  assert.ok(/\.brief-more \{[^}]*min-height: 26px/.test(html), 'the "more" fold is not a 11px underline');
});

test('the deploy smoke check exists and refuses a page that is not the game', () => {
  const sh = read('tools/smoke-site.sh');
  assert.ok(/id="brief"/.test(sh), 'a 200 without the brief is not the game');
  assert.ok(/exit 1/.test(sh), 'it must fail loudly');
  const mode = statSync(resolve(root, 'tools/smoke-site.sh')).mode;
  assert.ok(mode & 0o111, 'the script must be executable');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts['smoke:site'], 'and reachable as npm run smoke:site');
});
