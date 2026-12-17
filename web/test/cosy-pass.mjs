// The cosy pass — the cupping counter, Ruth's account, tomorrow's face, the mugs.
//
// The second half of a playtest write-up: the first PR fixed what was broken,
// this one adds the warmth the game was reaching for and never landed. The
// gameplay checks run the real modules (lots, regulars, dayStories); only the
// wiring and the CSS stay as source assertions.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

import { cupBand, ROAST_IDEAL } from '../js/lots.js';
import { Regulars, regularReturns } from '../js/regulars.js';
import { ruthCloseLine, waveCall } from '../js/dayStories.js';

const execFileP = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const html = read('web/index.html');

// ---- the cupping counter -----------------------------------------------------

test('the band reads the roast against the week target — real module', () => {
  const huila = ROAST_IDEAL.huila;
  assert.equal(huila, 3, 'the fixture assumes Huila is a 3');
  assert.equal(cupBand('huila', null, 3), 'flat', 'an unprogrammed drum pours flat');
  assert.equal(cupBand('huila', 1, 3), 'bright', 'under-roasted reads bright');
  assert.equal(cupBand('huila', 3, 3), 'soft', 'on target reads soft');
  assert.equal(cupBand('huila', 5, 3), 'flat', 'over-roasted reads flat');
  // a shifted ideal (heat week pulls the drum light): the same roast re-bands
  assert.equal(cupBand('huila', 3, 4), 'bright', 'a 3 under a 4-target is bright');
  assert.equal(cupBand('huila', 4, 4), 'soft', 'a 4 on a 4-target is soft');
  assert.equal(cupBand('huila', 3, 3, { stale: true }), 'flat', 'a tired sack is flat whatever the drum said');
  assert.equal(cupBand('huila', 3, 3, { scorched: true }), 'flat', 'a burned sack is flat whatever the drum said');
});

// ---- Ruth, and tomorrow's face ----------------------------------------------

test('Ruth gets an account of the day, not a status line', () => {
  assert.equal(ruthCloseLine({ robotShift: true }), null, 'the robot writes no line for Ruth');
  assert.equal(ruthCloseLine({ ruthWasHome: true }), 'Ruth took the day off. The bar was yours.');
  assert.equal(ruthCloseLine({ hiredApprentice: true }), 'The apprentice took the bar. Ruth got a breather.');
  assert.match(ruthCloseLine({ crisis: true }), /worked a shift she shouldn’t have/, 'a broken Ruth is not a cheerful line');
  assert.match(ruthCloseLine({ stance: 'craft' }), /kept the pour steady/, 'she has a voice');
  assert.equal(ruthCloseLine({}), 'Ruth was on the bar today.', 'a plain worked day says so plainly');
});

test('the wave call answers whether anyone actually walked', () => {
  assert.equal(waveCall({ day: 2, lever: 'deal', ratio: 0, waveBalked: 0 }), 'Cheap cups, and nobody walked.');
  assert.equal(waveCall({ day: 2, lever: 'deal', ratio: 1 / 20, waveBalked: 1 }), 'Cheap cups, and most stayed.');
  assert.equal(waveCall({ day: 2, lever: 'prep', ratio: 0, waveBalked: 0 }), 'Nobody left the queue.');
  assert.equal(waveCall({ day: 2, lever: 'prep', ratio: 1 / 20, waveBalked: 1 }), 'Most stayed in the queue.');
  assert.equal(waveCall({ day: 4, lever: 'prep', ratio: 0.4, waveBalked: 20, waveStockoutAt: 0 }), 'The queue outpaced the bar.');
  assert.equal(waveCall({ day: 4, lever: 'prep', ratio: 0.4, waveBalked: 20, waveStockoutAt: 900 }), 'The batch ran out and the line noticed.');
});

// ---- the mugs ----------------------------------------------------------------

test('the mug shelf reads real return visits, not the visit counter', () => {
  const reg = new Regulars();
  const idx = 0;   // Mara
  // day 0 doesn't count (soft-opening bookkeeping), duplicates don't count twice
  reg.noteVisit(idx, { day: 0 });
  reg.noteVisit(idx, { day: 1 });
  reg.noteVisit(idx, { day: 1 });
  assert.deepEqual(regularReturns(reg.regulars, 1), { mugs: 0, top: null }, 'one served day is not yet a return');
  reg.noteVisit(idx, { day: 2 });
  let r = regularReturns(reg.regulars, 2);
  assert.equal(r.mugs, 1, 'two served days earns a mug');
  assert.deepEqual(r.top, { name: 'Mara', streak: 2 });
  // a gap day breaks the streak but keeps the mug
  r = regularReturns(reg.regulars, 3);
  assert.equal(r.mugs, 1);
  assert.equal(r.top, null, 'a gap day ends the live streak');
  // a later single return is not yet a streak
  reg.noteVisit(2, { day: 4 });
  r = regularReturns(reg.regulars, 4);
  assert.equal(r.mugs, 1);
  assert.equal(r.top, null);
  // the walkout does not count as a day served
  reg.noteWalkout(1, { day: 3, outcome: 'balked' });
  r = regularReturns(reg.regulars, 3);
  assert.equal(r.mugs, 1, 'a balked day is not a day served');
  // simultaneous longest streak inside the campaign: the earlier roster slot wins
  reg.noteVisit(idx, { day: 4 }); reg.noteVisit(idx, { day: 5 });
  reg.noteVisit(1, { day: 4 }); reg.noteVisit(1, { day: 5 });
  r = regularReturns(reg.regulars, 5);
  assert.equal(r.mugs, 2);
  assert.equal(r.top.streak, 2);
  assert.equal(r.top.name, 'Mara', 'tie goes to the first roster slot');
  // the read survives a save/load roundtrip
  const round = JSON.parse(JSON.stringify(reg.regulars));
  assert.deepEqual(regularReturns(round, 5), r);
});

test('the smallest text is not 11px', () => {
  const fs1 = html.match(/--fs-1: (\d+(?:\.\d+)?)px/);
  assert.ok(fs1 && Number(fs1[1]) >= 12, `--fs-1 is ${fs1 && fs1[1]}px; the receipt body was unreadable at 960p`);
});

test('the fold and the card buttons are real hit targets', () => {
  assert.ok(/#moment-actions button \{[^}]*min-height: 34px/.test(html), 'card buttons need a thumb, not a cursor tip');
  assert.ok(/\.brief-more \{[^}]*min-height: 26px/.test(html), 'the "more" fold is not a 11px underline');
});

test('the spoken reply has a style in the card', () => {
  assert.ok(/#moment \.moment-said \{[^}]*font-style: italic/.test(html));
  assert.ok(/#moment \.moment-said \{[^}]*border-left: 2px solid var\(--brass\)/.test(html));
});

// ---- the deploy smoke check, run for real ------------------------------------

const runSmoke = async (status, body) => {
  const server = createServer((req, res) => { res.writeHead(status); res.end(body); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const { stdout } = await execFileP('sh', [resolve(root, 'tools/smoke-site.sh'), url]);
    return { code: 0, out: stdout };
  } catch (e) {
    return { code: e.code, out: `${e.stdout || ''}${e.stderr || ''}` };
  } finally {
    server.close();
  }
};

test('the deploy smoke check fails on a down or wrong site and passes on the game', async () => {
  const down = await runSmoke(404, 'not found');
  assert.ok(down.code === 1, `a 404 must fail (got exit ${down.code}: ${down.out})`);
  assert.ok(/HTTP 404/.test(down.out));
  const wrong = await runSmoke(200, '<html><body>hello world</body></html>');
  assert.ok(wrong.code === 1, `a 200 that is not the game must fail (got exit ${wrong.code}: ${wrong.out})`);
  assert.ok(/not the game/.test(wrong.out));
  const game = await runSmoke(200, '<html><body><div id="brief"></div> grunds</body></html>');
  assert.equal(game.code, 0, `the game must pass (${game.out})`);
  assert.ok(/ok\s+http/.test(game.out));

  const mode = statSync(resolve(root, 'tools/smoke-site.sh')).mode;
  assert.ok(mode & 0o111, 'the script must be executable');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts['smoke:site'], 'and reachable as npm run smoke:site');
});
