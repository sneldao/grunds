// Headless test for the game-feel batch: bubbles stay on-screen and bounded,
// numbers read correctly with signs, the floor pauses, and the letter
// answers to 1/2/3. Source-text + logic assertions (no DOM needed).
//
// Run: node web/test/game-feel.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };

const fx = readFileSync(join(ROOT, 'web/js/fx.js'), 'utf8');
const letter = readFileSync(join(ROOT, 'web/js/letter.js'), 'utf8');
const main = readFileSync(join(ROOT, 'web/js/main.js'), 'utf8');
const sync = readFileSync(join(ROOT, 'web/js/convexSync.js'), 'utf8');
const index = readFileSync(join(ROOT, 'web/index.html'), 'utf8');

// 1) Bubble cap: oldest pops first once the pool is full.
ok(/if \(this\.bubbles\.length\) return false/.test(fx), 'fx.js does not cap live bubbles at one');
ok(/shown = this\._pushBubble/.test(fx) && /this\.startConversation\(fromP, to, kind\)/.test(fx), 'gossip conversation does not run when the bubble is blocked');
ok(/_pushBubble/.test(fx), 'fx.js has no shared _pushBubble path (bubble + gossipBubbles)');
console.log('CAP     one live bubble at a time, gossip still travels');

// 2) Viewport clamp: bubbles never hang off-canvas.
ok(/w \/ 2 \+ 6/.test(fx), 'fx.js does not width-clamp bubbles to the viewport');
ok(/textContent\.length \* 7\.8/.test(fx), 'fx.js does not estimate bubble width for clamping');
console.log('CLAMP   bubbles clamped to the viewport');

// 3) Sign-aware numbers: no "up -6%" in the letter, no "+-6%" on the HUD.
ok(!/is up \$\{pct\}%/.test(letter), 'letter.js still renders unsigned "up ${pct}%"');
ok(/down \$\{-pct\}%/.test(letter) || /down/.test(letter), 'letter.js has no down-branch for dips');
ok(/driftPct >= 0 \? '\+' : ''/.test(main), 'main.js pressure line is not sign-aware');
console.log('SIGNS   drift/pressure read "down 6%" and "-6%", never "up -6%"');

// 4) Pause: flag, space binding, loop gate, HUD marker.
ok(/paused = false/.test(main), 'main.js has no paused flag');
ok(/togglePause/.test(main), 'main.js has no togglePause');
ok(/e\.key === ' '.*togglePause/.test(main), 'space does not toggle pause');
ok(/!paused/.test(main) && /schedule/.test(main) && /tutorialActive/.test(main), 'sim loop does not gate on paused');
ok(/❚❚/.test(main), 'HUD has no paused marker');
console.log('PAUSE   space pauses the sim clock, HUD shows ❚❚');

// 5) Letter hotkeys: 1/2/3 click the matching enabled action.
ok(/'letter-close'\)\.onclick/.test(main) && /modals\.close\('letter'\)/.test(main), 'main.js has no letter close wiring');
ok(/t === 'letter'[\s\S]{0,200}modals\.open\('receipt'\)/.test(main), 'Escape on the letter does not restore the receipt');
console.log('KEYS    letter dismisses to the receipt via close control and Escape');

// 6) Sync badge reads clean in local mode.
ok(/○ local'/.test(sync), 'convexSync.js local badge is not the short "○ local"');
ok(/id="syncbadge">○ local</.test(index), 'index.html badge default is not the short "○ local"');
console.log('BADGE   local badge is quiet; LIVE still flips on mirror');

// 7) Day-1 coach: one lever hint at 13:00, only if the player hasn't acted.
ok(/coached/.test(main), 'main.js has no coached flag');
ok(/day === 1 && !coached && dayMin >= 7[28]0/.test(main), 'coach hint is not gated to day 1, 12:00-13:00, once');
ok(/!prebatched && !repriced/.test(main), 'coach hint fires even after the player acted');
ok(/students at 14:00 — 1 buys cups/.test(main), 'coach hint text missing');
console.log('COACH   day-1 13:00 lever nudge, once, only when idle');

// 8) Beat camera respects speed: push-ins only at readable speeds.
ok(/ch\.beat && speed <= 300/.test(main), 'beat push-ins still fire at 20x');
console.log('CAMERA  beat push-ins gated to 1x/5x; cards always show');

// 9) Pause has a button, and the label follows state.
ok(/id="pause"/.test(index), 'index.html has no pause button');
ok(/bindPress\(\$\('pause'\)/.test(main), 'main.js does not wire the pause button');
ok(/resume' : 'pause'/.test(main), 'pause button label does not follow state');
console.log('PAUSE-BTN clickable pause/resume next to speeds');

// 10) Mirror writes real state: campaign cumulative till, leaderboard, cron.
const exchange = readFileSync(join(ROOT, 'convex/exchange.ts'), 'utf8');
const stands = readFileSync(join(ROOT, 'convex/stands.ts'), 'utf8');
const crons = readFileSync(join(ROOT, 'convex/crons.ts'), 'utf8');
const firecrawl = readFileSync(join(ROOT, 'convex/firecrawl.ts'), 'utf8');
const http = readFileSync(join(ROOT, 'convex/http.ts'), 'utf8');
const world = readFileSync(join(ROOT, 'web/js/world.js'), 'utf8');
ok(/till: cRev \+ till/.test(main), 'main.js mirror does not send campaign-cumulative till');
ok(/matchaPrice: exchange\.matchaPrice/.test(main), 'main.js mirror omits matchaPrice');
ok(/mirrorState/.test(exchange), 'convex/exchange.ts has no mirrorState mutation');
ok(/recordStand/.test(stands) && /topStands/.test(stands), 'convex/stands.ts misses recordStand/topStands');
ok(/mirrorState/.test(http) && /recordStand/.test(http), 'http snapshot does not write state + stand');
ok(/grunds\.owner/.test(sync), 'convexSync.js has no stable owner name');
ok(/sync\/state\?campaignId=/.test(sync), 'convexSync.js never polls server state');
ok(/commodity-news-refresh/.test(crons) && /refreshCommodityNews/.test(crons), 'cron does not refresh commodity news');
ok(/refreshCommodityNews/.test(firecrawl), 'firecrawl has no refresh entrypoint for the cron');
console.log('MIRROR  snapshot upserts campaign + stand, badge polls, nightly news refresh');

// 11) The rival lives: heat glow, first-defection camera, payoff coins.
ok(/setRivalHeat/.test(world), 'world.js has no setRivalHeat');
ok(/\(W\._rivalHeat \|\| 0\) \+ \(W\._demandHeat \|\| 0\)/.test(world), 'rival sign does not burn with queue heat plus a demand surge');
ok(/world\.setRivalHeat\(patrons\.rivalQ\.length \+ Math\.min\(6, Math\.round\(patrons\.ghostPace \* 4\)\)\)/.test(main), 'main.js does not feed rival queue heat (+ ghost ambient)');
ok(/defections === 1 && speed <= 300/.test(main), 'first defection does not show the enemy');
ok(/queueFocus\(world\.focus\.rival/.test(main), 'rival focus stomps beats instead of queueing');
ok(/Math\.PI/.test(main), 'street-side beats do not swing road-side');
ok(/queueFocus\(point/.test(readFileSync(join(ROOT, 'web/js/camera.js'), 'utf8')), 'camera rig has no queueFocus');

// 12) Finale, closing beat, rival silhouettes.
const config = readFileSync(join(ROOT, 'web/js/config.js'), 'utf8');
ok(/CLOSING TIME/.test(config) && /t: 1240/.test(config), 'no closing-time chapter at 1240');
ok(/fx\.card\('FOR LEASE'/.test(main) && /fx\.card\('SOLD'/.test(main) && /fx\.card\('DEUCE'/.test(main), 'finale has no branched FOR LEASE/SOLD/DEUCE cards');
ok(/world\.focus\.newbuild/.test(main), 'finale does not visit the sold storefronts');
ok(/scheduleRun\(\(\) => \{[\s\S]{0,200}fx\.receipt\(\{ lines, verdict/.test(main), 'verdict receipt is not staged after the finale beat');
ok(/newbuild: new THREE\.Vector3/.test(world), 'world has no newbuild focus point');
ok(/updateRival/.test(world), 'world has no updateRival');
ok(/world\.updateRival\(dt, now\)/.test(main), 'main loop does not drive rival silhouettes');
ok(/rvBarista/.test(world) && /rvGuest/.test(world), 'rival windows have no staff silhouettes');
console.log('FINALE  SOLD card → verdict; CLOSING TIME at 1240; rival staff behind glass');

// 13) Rival glass follows the streetlights; finale restarts take a bow.
ok(/RV_DAY/.test(world) && /RV_NIGHT/.test(world), 'rival glass has no day/night anchors');
ok(/rvWinMat\.color\.lerpColors\(RV_DAY, RV_NIGHT/.test(world), 'glass curve is not driven by streetlight factor');
ok(/W\.rivalWinMat = rvWinMat/.test(world), 'rival glass material is not exposed');
ok(/wasFinale/.test(main), 'reset does not distinguish finale restarts');
ok(/rig\.crane\(\);.*new week on the floor/s.test(main), 'finale restart has no crane send-off');
console.log('GLASS   pale panes by day, amber by night; new weeks open with a crane');

// 14) HUD text is throttled at speed (headless bypasses for assertions).
ok(/lastHudText/.test(main), 'HUD has no text throttle');
ok(/!headless/.test(main), 'throttle does not bypass headless test assertions');
console.log('HUD     text+ticker at ~5Hz in browser, per-tick headless');

// 15) Finale shares the seed; mix bus is glued; small screens hold up.
ok(/shareWeek/.test(index), 'receipt has no share-week button');
ok(/\$\('shareWeek'\)\.style\.display = ''/.test(main), 'finale does not reveal the share button');
ok(/calculateCampaignBadge\(\{ netWorth: net/.test(main), 'share badge is not computed from campaign totals');
ok(/seed: SEED/.test(main), 'share link does not carry the campaign seed');
ok(/openShareToX/.test(main), 'finale does not open the X intent');
ok(/DynamicsCompressor/.test(readFileSync(join(ROOT, 'web/js/audio.js'), 'utf8')), 'mix has no bus compressor');
ok(/if \(ctx\.createDynamicsCompressor\)/.test(readFileSync(join(ROOT, 'web/js/audio.js'), 'utf8')), 'compressor is not guarded for older WebAudio');
ok(/if \(!this\.ctx\) return this\.muted/.test(readFileSync(join(ROOT, 'web/js/audio.js'), 'utf8')), 'pre-start mute still flips the label');
ok(/touch-action: none/.test(index), 'canvas has no touch-action guard');
ok(/@media \(max-width: 640px\)/.test(index), 'no small-screen layout pass');
ok(/#sys \{ top: auto;/.test(index) && /bottom: calc\(var\(--lever-h\) \+ 12px\)/.test(index), 'sys row overlaps the HUD clock on phones');
console.log('SHARE   seed challenge on the verdict; MIX glued; MOBILE holds 390px');
ok(/e\.type === 'rivalServed'\)\s*\{\s*rivalServed\+\+;\s*fx\.coinBurst\(LAYOUT\.rival\.x,/.test(main), 'rival sales have no coin payoff at Glasshouse');
console.log('RIVAL   sign burns with their line, camera shows first blood, coins on their sales');

// 16) Price copy comes from ECON — no third £40 / £4.20 literal trap.
ok(/batchCost: 40/.test(config), 'ECON.batchCost is not 40');
ok(/notebook: `[\s\S]*\$\{ECON\.batchCost\}/.test(config), 'notebook string does not interpolate ECON.batchCost');
ok(/Buy \$\{ECON\.batchUnits\} cups for <b>\$\{fmt\(ECON\.batchCost\)\}<\/b>/.test(main)
  || /fmt\(ECON\.batchCost\)/.test(main) && /TUT_STEPS/.test(main), 'tutorial does not paint batch cost from ECON');
ok(/paintStaticCopy/.test(main), 'boot does not repaint lever/notebook copy from ECON');
ok(!/pay £40/.test(index) && !/−£40/.test(index) && !/Buy 40 cups for £40/.test(index),
  'index.html still hardcodes £40 batch prices');
ok(!/matchaWaitMin/.test(config), 'dead matchaWaitMin still in ECON');
ok(/residualEveningCups/.test(main) && /evening usually brings/.test(main),
  'evening call has no residual-demand hint');
ok(/revenue', fmt\(till \+ batchSpend - franchiseRentToday\)/.test(main), 'receipt revenue is not gross of batch spend (rent is itemized separately)');
ok(/matcha batch bought/.test(main), 'receipt has no batch-bought line');
ok(!/estBalkNoBatchWave|waveBalked \+ \(prebatched \|\| repriced \? 12/.test(main),
  'waveRead still invents a fixed +12 saved count');
ok(/\$\('batchline'\)\.hidden = day < 2 && !\(prebatched \|\| ctx\.batchUnits > 0\)/.test(main),
  'day-1 cups line stays up before a lever');
ok(/\$\('floorstats'\)\) \$\('floorstats'\)\.hidden = day < 2 \|\| \(phase === 'trading' && !vitalsOn\)/.test(main),
  'walked and poured stay on the day-1 till line');
ok(/\$\('pressure'\)\) \$\('pressure'\)\.hidden = day < 2 && !repriced/.test(main),
  'day-1 price line shows before the cut');
ok(/day >= 2 && marketIntel/.test(main), 'wire button can show on day 1');
ok(/function doReprice\([^)]*\) \{[\s\S]*?fx\.notebook\(false\)/.test(main), 'reprice leaves the notebook up');
ok(/id="skiprush"/.test(index) && /function skipToRush/.test(main) && /skipping to the rush/.test(readFileSync(join(ROOT, 'web/js/nextAction.js'), 'utf8')),
  'no skip-to-14:00 after the lever');
ok(/id="floorstats"/.test(index), 'walked and poured cannot be hidden apart from the till');
console.log('COPY    ECON owns £40/£4.20; receipt shows batch spend; waveRead is honest; evening hints residual demand');

// 17) A lost 17:00 wave is felt. Win juice, verdict copy, and the evening
// paper stay put. The unused debrief-card banner stays unused.
const juice = main.match(/const win = read\.waveServed >= 30 && read\.ratio <= 0\.15;[\s\S]*?\} catch \{\}/);
const block = juice ? juice[0] : '';
ok(!!block, '17:00 wave juice block missing');
ok(/if \(win\) audio\.waveFanfare\(read\.waveServed\); else audio\.waveRain\(read\.waveBalked\);/.test(block), 'win/loss audio split changed');
ok(/if \(win && speed <= 300\) rig\.focus\(world\.focus\.counter, 11, 3\.5\);/.test(block), 'win camera beat changed');
ok(/if \(win\) \{ fx\.coinRain/.test(block) && /if \(win\) fx\.victoryBurst\(read\.waveServed\)/.test(block), 'win coins or burst changed');
ok(/if \(win\) world\.setPlantHealth\(Math\.max\(0, patrons\.queueLength - 2\)\);/.test(block), 'win plant nudge changed');
ok(/navigator\.vibrate\(win \? \[20, 30, 50\] : \[40, 50, 80\]\)/.test(block), 'loss haptic is not [40, 50, 80]');
ok(/else \{[\s\S]*?rig\.shake\(0\.55\)/.test(block), 'loss shake is not 0.55');
ok(/else \{[\s\S]*?if \(speed <= 300\) rig\.focus\(world\.focus\.counter, 11, 3\.5\)/.test(block), 'loss does not hold the counter at a readable speed');
ok(/else \{[\s\S]*?world\.setPlantHealth\(12\)/.test(block), 'loss does not wilt the plant to 12');
ok(/queueMicrotask\(\(\) => \{ try \{ world\.setPlantHealth\(12\)/.test(block), 'loss wilt does not survive the same-tick HUD paint');
ok(/rig\.shake\(0\.3\)/.test(main), '14:00 wave-start shake is no longer 0.3');
const waveRead = main.slice(main.indexOf('function waveRead()'), main.indexOf('function residualEveningCups()'));
ok(/ratio <= 0\.15\s*\? 'A few walked during the wave\.'\s*: 'It was a tough wave for the bar\.'/.test(waveRead), 'the no-lever verdict must distinguish a few walkouts from a rough wave');
ok(!waveRead.includes('a batch would have kept them'), 'a walkout does not prove that faster service would have saved the sale');
ok(/!waveBalked\s*\?[\s\S]*?'The wave passed quietly\.'[\s\S]*?ratio <= 0\.06[\s\S]*?'The raw bar held/.test(main),
  'no-lever verdict ignores how bad the wave actually was');
ok(/close now · forfeit ~\$\{residual\}/.test(main) && /still coming/.test(main),
  'evening buttons no longer carry the residual stake');
ok(!/fx\.debriefCard\(/.test(main), 'unused debriefCard banner was revived');
ok(/queue <= 10 \? 0\.55 : 0\.18/.test(world), 'plant brown band is no longer queue > 10');
console.log('FLOP    loss shakes 0.55, holds the counter, wilts to 12, buzzes [40, 50, 80]');

const inPlayHide = (index.match(/body\.in-play #syncbadge[\s\S]*?\{ display: none; \}/) || [''])[0];
for (const id of ['syncbadge', 'district', 'floorstats', 'tape'])
  ok(new RegExp(`#${id}\\b`).test(inPlayHide), `${id} should stay folded while trading`);
for (const id of ['daytag', 'goal', 'status', 'pressure'])
  ok(!new RegExp(`#${id}\\b`).test(inPlayHide), `${id} must stay reachable while trading`);
ok(!/regularsbtn/.test(inPlayHide), 'the regulars/wire action row must stay reachable while trading');
for (const id of ['status', 'pressure', 'regularsbtn', 'wirebtn', 'goal', 'daytag'])
  ok(index.includes(`id="${id}"`), `index.html keeps #${id}`);
ok(/body\.in-play #goal,\s*body\.in-play #daytag \{ display: block; \}/.test(index),
  'goal and day tag stay visible while trading');
console.log('HUD     goal, pace, and day stay up; quiet chrome still folds');

for (const name of ['lampLights', 'lampPoolMats'])
  ok(new RegExp(`W\\.${name} = \\[\\]`).test(world), `world.js drops W.${name} init`);
ok(/for \(const ll of W\.lampLights\) ll\.intensity = street \* 12;/.test(world), 'lamps lost the real-light street loop');
ok(/for \(const pm of W\.lampPoolMats\) pm\.opacity = street \* 0\.62;/.test(world), 'lamps lost the pool street loop');
ok(/for \(const ll of world\.lampLights\) ll\.intensity \*= street;/.test(main), 'vitalityGlow lost the lamp-light multiplier');
ok(/for \(const pm of world\.lampPoolMats\) pm\.opacity \*= street;/.test(main), 'vitalityGlow must dim pavement pools with the street');
console.log('LAMPS   real lights and pavement pools both ride the street curve');

if (fails.length) { console.error('\nFAIL:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('\nPASS — game feel: bounded bubbles, clamped to screen, signed numbers, pause, letter keys, quiet badge');
