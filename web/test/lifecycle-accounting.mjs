// Headless lifecycle + accounting test — drives the real planning/commit loop:
// boot → planning (no roll) → stage → commit (charges once, then rolls) →
// trading → closeDay → review → explicit continue. No hidden day advances.
// Run: node web/test/lifecycle-accounting.mjs   (from the repo root)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CAMPAIGN, ECON } from '../js/config.js';
import { Exchange } from '../js/exchange.js';
import { PatronSystem } from '../js/patrons.js';
import { salePrice, operatingCosts, hedgeTerms, campaignVerdict } from '../js/economy.js';
import { priceForDay } from '../js/gentrification.js';
import { profileView } from '../js/cast.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const schedule = JSON.parse(readFileSync(join(ROOT, 'out', 'wave_schedule.json'), 'utf8'));
function deepText(el) {
  if (!el) return '';
  let t = el.textContent || '';
  for (const c of el.children || []) t += deepText(c);
  return t;
}

const anyProxy = () => new Proxy(function () {}, {
  get: (t, k) => {
    if (k === Symbol.toPrimitive) return hint => hint === 'string' ? 'WebGL 2.0' : 1;
    if (k === 'then') return undefined;
    return anyProxy();
  },
  set: () => true,
  apply: () => anyProxy(),
});

function makeEl(tag = 'div') {
  const el = {
    tag, tagName: String(tag).toUpperCase(), children: [], style: {}, dataset: {}, textContent: '', innerHTML: '',
    disabled: false, offsetWidth: 10, value: '',
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, v) { v ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { if (typeof c === 'string') c = { tagName: '#text', textContent: c, children: [] }; c._parent = el; el.children.push(c); return c; },
    append(...cs) { for (const c of cs) el.appendChild(c); },
    prepend(c) { c._parent = el; el.children.unshift(c); },
    remove() { const pr = el._parent; if (pr) { const i = pr.children.indexOf(el); if (i >= 0) pr.children.splice(i, 1); } },
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener() {},
    setAttribute(k, v) { (el._attrs = el._attrs || {})[k] = String(v); },
    getAttribute(k) { return el._attrs && el._attrs[k]; },
    hasAttribute(k) { return !!(el._attrs && k in el._attrs); },
    removeAttribute(k) { if (el._attrs) delete el._attrs[k]; },
    matches() { return false; },
    getContext: () => anyProxy(),
    focus() {},
    get lastChild() { return el.children[el.children.length - 1] || null; },
    click() { el.onclick && el.onclick(); },
    onclick: null,
  };
  return el;
}
const registry = new Map();
const canvasStub = () => ({ width: 0, height: 0, getContext: () => anyProxy(), style: {}, addEventListener() {} });

globalThis.document = {
  getElementById: id => { if (!registry.has(id)) registry.set(id, makeEl()); return registry.get(id); },
  createElement: tag => tag === 'canvas' ? canvasStub() : makeEl(tag),
  createElementNS: () => canvasStub(),
  querySelectorAll: () => [],
  body: makeEl('body'),
};
globalThis.window = globalThis;
globalThis.innerWidth = 1600; globalThis.innerHeight = 900;
globalThis.devicePixelRatio = 1;
globalThis.location = { search: '?speed=1200' };
const keyHandlers = [];
globalThis.addEventListener = (t, f) => { if (t === 'keydown') keyHandlers.push(f); };
const fireKey = (key, opts = {}) => { for (const h of keyHandlers) h({ key, target: null, preventDefault() {}, ...opts }); };
let rafCb = null;
globalThis.requestAnimationFrame = cb => { rafCb = cb; };
globalThis.fetch = () => Promise.resolve({ json: () => Promise.resolve(schedule) });
class AudioContextStub {
  constructor() { this.currentTime = 0; this.state = 'running'; this.sampleRate = 44100; this.destination = {}; }
  createGain() { return { gain: { value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  createOscillator() { return { type: '', frequency: { value: 0, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, setValueAtTime() {} }, detune: { value: 0 }, connect() {}, start() {}, stop() {} }; }
  createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {} }; }
  createBufferSource() { return { buffer: null, loop: false, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {} }; }
  createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
  resume() {}
}
globalThis.AudioContext = AudioContextStub;
globalThis.__headless = true;
let _rs = 424242;
Math.random = () => { _rs = (_rs * 1664525 + 1013904223) >>> 0; return _rs / 4294967296; };
const _w = console.warn, _e = console.error;
console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.')) _w(...a); };
console.error = (...a) => { if (!String(a[0]).startsWith('THREE.')) _e(...a); };

let now = 1000;
globalThis.performance = { now: () => now };   // input debounce rides the fake RAF clock — two sim days must not land as 250ms of wall time
function runFrames(n, answerAsks = true) { for (let f = 0; f < n; f++) { now += 100; const cb = rafCb; rafCb = null; if (!cb) throw new Error('loop stopped'); cb(now); if (answerAsks && G.ask && G.ask.active()) G.resolveOffer(false); } }

await import('../js/main.js');
await new Promise(r => setTimeout(r, 40));
const G = globalThis.__grunds;
G.testState && G.testState({ moments: true });   // ask cards ride the moment card now
const fails = [];
const near = (a, b, eps = 0.001) => Math.abs(a - b) < eps;
function stageLifecycleSupplies() {
  const st = G.stats();
  if (st.day < 2) return;
  if (!G.stageCellar({ lot: 'cerrado', topup: 'restock' })) fails.push('lifecycle supplies rejected');
  if (!G.stageDayPlan({ hedge: st.debt > 0 ? 'settle' : 'hold' })) fails.push('lifecycle supplier payment rejected');
}

if (G.phase !== 'onboarding') fails.push(`boot phase should be onboarding, got ${G.phase}`);
registry.get('open').click();
await new Promise(r => setTimeout(r, 10));
let s = G.stats();
if (G.phase !== 'planning') fails.push(`after open phase should be planning, got ${G.phase}`);
if (s.dayMin !== 360) fails.push(`planning clock should park at 06:00 (360), got ${s.dayMin}`);
if (s.index !== 1.0 || G.exc.history.length !== 0) fails.push(`planning rolled the market early: index ${s.index} hist ${G.exc.history.length}`);
if (!G.paused) fails.push('planning should hold the clock paused');
runFrames(30);
s = G.stats();
if (s.dayMin !== 360) fails.push(`clock leaked during planning: ${s.dayMin}`);

if (!G.stageDayPlan({ hedge: 'contract_light' })) fails.push('stageDayPlan(contract_light) rejected in planning');
if (G.stats().debt !== 0) fails.push('staging charged the fee early');
if (!G.plan || G.plan.hedge !== 'contract_light') fails.push('plan snapshot does not reflect the staged hedge');
if (G.stageDayPlan({ hedge: 'nonsense' })) fails.push('invalid hedge staged');
if (G.stageDayPlan({ staffing: 'intern' })) fails.push('invalid staffing staged');

const draftBefore = JSON.stringify(G.plan);
if (G.stageDayPlan({ hedge: 'contract', staffing: 'intern' })) fails.push('compound patch with a bad key staged');
if (JSON.stringify(G.plan) !== draftBefore) fails.push('invalid compound patch left a partial draft');
if (G.stageDayPlan({ marketing: { sample: 'yes' } })) fails.push('non-boolean marketing staged');
if (G.stageDayPlan({ bogusKey: 1 })) fails.push('unknown plan key staged');
if (!G.stageDayPlan({ marketing: { sample: true } })) fails.push('sample staging rejected');
if (G.stats().sampleSpend !== 0 || G.stats().debt !== 0) fails.push('staging charged money');
if (!G.quote || !near(G.quote.sampling, CAMPAIGN.demand.sampleCost)) fails.push('quote getter out of sync with staged sample');
if (!G.stageDayPlan({ marketing: { sample: false } })) fails.push('unstaging sample rejected');
if (G.quote.sampling !== 0) fails.push('quote did not drop the unstaged sample');

const c1 = G.commitDayPlan();
if (!c1.ok) fails.push('commit rejected: ' + JSON.stringify(c1));
s = G.stats();
if (G.phase !== 'trading') fails.push(`post-commit phase should be trading, got ${G.phase}`);
if (!near(s.debt, hedgeTerms('contract_light').fee)) fails.push(`light contract fee should be ${hedgeTerms('contract_light').fee}, got ${s.debt}`);
if (!near(s.contract, 1.0)) fails.push(`contract should lock the pre-roll board 1.00, got ${s.contract}`);
if (G.exc.day !== 1 || G.exc.history.length !== 1) fails.push(`commit should roll day 1 exactly once: day ${G.exc.day} hist ${G.exc.history.length}`);
if (near(s.index, 1.0)) fails.push('commit should roll the market (index still 1.0)');
const c2 = G.commitDayPlan();
if (c2.ok || c2.why !== 'not planning') fails.push('second commit should fail as not planning: ' + JSON.stringify(c2));
if (!near(G.stats().debt, hedgeTerms('contract_light').fee)) fails.push('duplicate commit double-charged');
G.exc.contract.units = 3;
runFrames(220);
s = G.stats();
if (G.phase !== 'review') fails.push(`after close phase should be review, got ${G.phase}`);
if (!registry.get('receipt').classList.contains('show')) fails.push('receipt not shown at review');
if (!(s.hedgedCups > 0 && s.hedgeSavings !== 0)) fails.push(`hedge accounting missing: ${s.hedgedCups} cups / ${s.hedgeSavings}`);
const rc = G.lastDayReceipt;
if (!rc || !rc.lines.some(l => l[0] === 'hedge benefit (before fees)')) fails.push('receipt dropped the realized hedge line');
if (!rc.lines.some(l => l[0] === 'contract fee')) fails.push('receipt dropped the contract-fee line');
if (!rc.lines.some(l => l[0] === 'operations')) fails.push('receipt dropped the operations subtotal');
if (typeof rc.netToday !== 'number' || typeof rc.operatingNet !== 'number' || !rc.ops || typeof rc.hedgeSavings !== 'number' || typeof rc.fees !== 'number')
  fails.push('receipt missing numeric accounting fields (netToday/operatingNet/ops/hedgeSavings/fees)');
if (!near(rc.netToday, rc.operatingNet - s.feeToday - s.interestToday)) fails.push('netToday should be operatingNet minus fee+interest');
let sumNet = rc.netToday - (s.sackSpend || 0);
if (G.exc.contract) fails.push('tiny contract should have exhausted to null');
if (G.applyReply('hold')) fails.push('applyReply should be inert outside planning');
if (G.commitDayPlan().ok) fails.push('commit should fail in review');

for (let d = 2; d <= CAMPAIGN.days; d++) {
  if (!G.continueFromReview()) fails.push(`day ${d}: continueFromReview rejected`);
  if (G.phase !== 'planning' || G.stats().day !== d) fails.push(`day ${d}: continue should land in planning, got ${G.phase}/${G.stats().day}`);
  if (d === 2) {
    // (the shim's textContent='' doesn't clear children — wipe before render
    // so the assertions read this render only)
    for (const id of ['brief-actions', 'brief-demand']) { const e = registry.get(id); if (e) e.children.length = 0; }
    G.renderBrief();
    const dem = registry.get('brief-demand');
    if (dem.style.display === 'none') fails.push('day-2 brief hid the street-work row');
    if (!dem.children.some(c => c.id === 'brief-demand-details')) fails.push('day-2 street work lost its compact row');
    if (registry.get('brief-actions').children.some(c => c.id === 'brief-hedge-details')) fails.push('day-2 brief still folds the contracts');
    const flat2 = registry.get('brief-actions').children.filter(c => c.tagName === 'BUTTON').map(c => c.dataset.id);
    if (!flat2.includes('settle')) fails.push('day-2 brief hid the settle move with a live tab');
    if (!deepText(registry.get('brief-nut')).includes('campaign net position'))
      fails.push('day-2 quote dropped the net position line');
  }
  if (G.exc.day !== d - 1) fails.push(`day ${d}: exchange.day ran ahead before commit (${G.exc.day})`);
  G.stageDayPlan({ hedge: 'hold' });
  stageLifecycleSupplies();
  const r = G.commitDayPlan();
  if (!r.ok) fails.push(`day ${d}: commit failed ${JSON.stringify(r)}`);
  if (G.exc.day !== d) fails.push(`day ${d}: exchange.day should align after commit (${G.exc.day})`);
  runFrames(220);
  if (G.phase !== 'review') fails.push(`day ${d}: expected review after close, got ${G.phase}`);
  const rcD = G.lastDayReceipt;
  sumNet += rcD.netToday - (G.stats().sackSpend || 0);
  if (d >= 3 && !rcD.lines.some(l => l[0].includes('reval'))) fails.push(`day ${d}: receipt missing the pitch reval surcharge line`);
  if (d >= 4 && !rcD.lines.some(l => l[0].includes('oat surcharge'))) fails.push(`day ${d}: receipt missing the dairy surcharge line`);
}
s = G.stats();
if (!near(sumNet, s.netWorth, 0.01)) fails.push(`daily netToday sum ${sumNet} should reconcile to netWorth ${s.netWorth}`);
if (s.campaignDone) fails.push('day-5 close auto-finished the campaign');
if (!G.continueFromReview()) fails.push('final continueFromReview rejected');
if (!G.stats().campaignDone) fails.push('explicit continue on day 5 did not reach finale');
if (G.phase !== 'finale') fails.push(`post-campaign phase should be finale, got ${G.phase}`);

G.reset();
await new Promise(r => setTimeout(r, 5400));
s = G.stats();
if (s.campaignDone) fails.push('reset did not clear campaignDone');
if (G.phase !== 'planning' || s.day !== 1) fails.push(`reset should land in day-1 planning, got ${G.phase}/${s.day}`);
if (s.index !== 1.0 || G.exc.history.length !== 0 || s.debt !== 0) fails.push('reset did not restore the pre-roll baseline');
if (s.till !== 0 || s.cogs !== 0 || s.hedgedCups !== 0 || s.hedgeSavings !== 0) fails.push('reset left stale counters');
if (registry.get('receipt').classList.contains('show')) fails.push('a stale finale receipt printed after reset');
if (!G.plan || G.plan.hedge !== 'hold' || G.plan.staffing !== 'work') fails.push('reset did not build the default draft');

G.renderBrief();
{
  const planSnap = JSON.stringify(G.plan);
  for (const k of ['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) fireKey(k);
  fireKey('Tab', { shiftKey: true });
  if (JSON.stringify(G.plan) !== planSnap || G.phase !== 'planning' || G.stats().debt !== 0)
    fails.push('focus keys caused gameplay side effects');
  if (!registry.get('brief').classList.contains('show')) fails.push('renderBrief did not open the brief');
}

// ---- progressive disclosure: day 1 teaches open/price/serve first --------
{
  for (const id of ['brief-actions', 'brief-demand']) { const e = registry.get(id); if (e) e.children.length = 0; }
  G.renderBrief();
  const acts = registry.get('brief-actions');
  const flatIds = acts.children.filter(c => c.tagName === 'BUTTON').map(c => c.dataset.id);
  if (!flatIds.includes('hold')) fails.push('day-1 brief must keep hold visible');
  if (!flatIds.some(id => id && id.startsWith('contract'))) fails.push('unlocked day-1 brief should render the contract moves flat');
  if (flatIds.includes('settle')) fails.push('dead settle pill rendered with no tab to settle');
  if (registry.get('brief-demand').style.display === 'none') fails.push('unlocked day-1 brief hid the street-work row');
  if (deepText(registry.get('brief-nut')).includes('campaign net position'))
    fails.push('day-1 quote printed a net position with no history behind it');
  const savedEvent = G.exc.event;
  G.exc.event = { id: 'rumour_frost', tier: 'warn', head: 'H', line: 'l', day: 1 };
  { const e = registry.get('brief-actions'); if (e) e.children.length = 0; }
  G.renderBrief();
  if (!registry.get('brief-actions').children.some(c => c.tagName === 'BUTTON' && c.dataset.id && c.dataset.id.startsWith('contract')))
    fails.push('a warn-tier board lost the day-1 contract moves');
  G.exc.event = savedEvent;
}

const exFix = new Exchange(9);
exFix.contractBeans(1, 0);
const cup1 = exFix.purchaseCup();
exFix.beanIndex = 1.8;
const cup2 = exFix.purchaseCup();
if (!near(cup1.beanCost, 1.30) || !near(cup1.spotCost, 1.30) || !cup1.hedged) fails.push(`hedged cup wrong: ${JSON.stringify(cup1)}`);
if (!near(cup2.beanCost, 2.34) || !near(cup2.spotCost, 2.34) || cup2.hedged) fails.push(`spot cup wrong: ${JSON.stringify(cup2)}`);

{
  const pex = new Exchange(9);
  pex.day = CAMPAIGN.days;
  pex.matchaPrice = priceForDay(CAMPAIGN.days);
  pex.beanIndex = 1.0;
  pex.contractBeans(1, 0);
  pex.beanIndex = 1.8;
  const ps = new PatronSystem({ add() {} }, { seats: [] }, null, pex, null, { random: () => 0.99 });
  const ctx = { prebatched: false, repriced: false, batchUnits: 0 };
  const p1 = ps.spawn('commuters', 'counter', true);
  const p2 = ps.spawn('commuters', 'counter', true);
  for (const p of [p1, p2]) { p.state = 'inQueue'; p.wantsMatcha = true; p.waitMin = 0; }
  const ev1 = ps.tick(500, ctx).filter(e => e.type === 'served');
  if (ev1.length !== 2) fails.push(`patron fixture should serve 2 cups, got ${ev1.length}`);
  else {
    if (!near(ev1[0].price, 5.40)) fails.push(`day-5 patron price should be 5.40, got ${ev1[0].price}`);
    if (!near(ev1[0].beanCost, 1.30) || !ev1[0].hedged) fails.push(`first cup should ride the lock at 1.30, got ${JSON.stringify(ev1[0])}`);
    if (!near(ev1[1].beanCost, 2.34) || ev1[1].hedged) fails.push(`second cup should pay spot 2.34, got ${JSON.stringify(ev1[1])}`);
  }
  const p3 = ps.spawn('commuters', 'counter', true);
  p3.state = 'inQueue'; p3.wantsMatcha = true; p3.waitMin = 0;
  ctx.repriced = true; ps.repriced = true;
  const ev2 = ps.tick(501, ctx).filter(e => e.type === 'served');
  if (!ev2.length || !near(ev2[0].price, ECON.matchaDeal)) fails.push(`repriced cup should charge ${ECON.matchaDeal}, got ${ev2[0] && ev2[0].price}`);
  if (pex.contract) fails.push('the 1-unit contract should have exhausted');
}

const d5 = { day: CAMPAIGN.days, matchaPrice: priceForDay(CAMPAIGN.days) };
if (!near(salePrice(d5), 5.40)) fails.push(`day-5 price should be 5.40, got ${salePrice(d5)}`);
if (!near(salePrice(d5, true), ECON.matchaDeal)) fails.push(`repriced day-5 should be ${ECON.matchaDeal}, got ${salePrice(d5, true)}`);
if (!near(salePrice({ day: 1 }), priceForDay(1))) fails.push('day-1 fallback price wrong');

const opsHome = operatingCosts({ served: 10, staffing: 'home' });
const opsApp = operatingCosts({ served: 10, staffing: 'apprentice' });
const opsWork = operatingCosts({ served: 10, staffing: 'work' });
if (!near(opsHome.staff, 10 * CAMPAIGN.staffPerCup)) fails.push(`home staffing should drop the wage: ${opsHome.staff}`);
if (!near(opsApp.staff, CAMPAIGN.staff.apprenticeDayRate + 10 * CAMPAIGN.staffPerCup)) fails.push(`apprentice wage wrong: ${opsApp.staff}`);
if (!near(opsWork.staff, CAMPAIGN.staffDayRate + 10 * CAMPAIGN.staffPerCup)) fails.push(`work wage wrong: ${opsWork.staff}`);
if (!near(opsApp.supplies - opsWork.supplies, 10 * CAMPAIGN.staff.apprenticeWasteExtra)) fails.push('apprentice waste extra missing');
if (!near(opsWork.training + opsWork.sampling, 0)) fails.push('default ops should carry no training/sampling');
const opsTrain = operatingCosts({ served: 0, staffing: 'apprentice', training: 12, sampling: 8 });
if (!near(opsTrain.training, 12) || !near(opsTrain.sampling, 8)) fails.push('training/sampling ops params not itemized');
if (!near(opsTrain.total, opsTrain.staff + opsTrain.supplies + opsTrain.pitch + opsTrain.fees + opsTrain.sundries + opsTrain.power + opsTrain.wifi + opsTrain.marketing + opsTrain.training + opsTrain.sampling)) fails.push('ops total does not sum its line items');
const nut = operatingCosts({ served: 0 });
const nutBills = CAMPAIGN.sundries + CAMPAIGN.utilities.powerStanding + CAMPAIGN.utilities.wifi;   // no cups → power is the standing charge
if (!near(nut.total, CAMPAIGN.staffDayRate + CAMPAIGN.pitchMin + nutBills)) fails.push(`the nut should be ${CAMPAIGN.staffDayRate + CAMPAIGN.pitchMin + nutBills}, got ${nut.total}`);
const ht = hedgeTerms('contract_light', 18);
if (!ht || !near(ht.fee, hedgeTerms('contract_light').fee + 18) || ht.units !== CAMPAIGN.contractUnits / 2) fails.push('hedgeTerms light+extraFee wrong');
if (hedgeTerms('hold')) fails.push('hedgeTerms should return null for non-contracts');

{
  G.stageDayPlan({ hedge: 'hold' });
  if (!G.commitDayPlan().ok) fails.push('post-reset day-1 commit failed');
  runFrames(220);
  if (G.phase !== 'review') fails.push('post-reset day never closed');
  if (G.stats().cogs <= 0) fails.push('post-reset day has no COGS — purchaseCup not wired');
  G.continueFromReview(); await new Promise(r => setTimeout(r, 10));
  G.stageDayPlan({ hedge: 'hold' }); stageLifecycleSupplies(); G.commitDayPlan(); runFrames(220);
  G.continueFromReview(); await new Promise(r => setTimeout(r, 10));
  G.stageDayPlan({ hedge: 'hold' }); stageLifecycleSupplies(); G.commitDayPlan(); runFrames(220);
  G.continueFromReview(); await new Promise(r => setTimeout(r, 10));
  if (G.stats().day !== 4 || G.phase !== 'planning') fails.push(`expected day-4 planning, got ${G.stats().day}/${G.phase}`);
  G.testState({ baristaCondition: 0.15 });
  const condBefore = G.stats().staffCondition;
  if (!G.stageDayPlan({ staffing: 'apprentice' })) fails.push('tired-day apprentice staging rejected');
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('day-4 apprentice commit failed');
  runFrames(220);
  const condAfter = G.stats().staffCondition;
  if (!near(condAfter, Math.min(1, condBefore + (CAMPAIGN.staff.ruthApprenticeRest || 0.25)), 1e-9)) fails.push(`apprentice day should rest Ruth +0.25: ${condBefore} -> ${condAfter}`);
  if (G.stats().baristaCrisis) fails.push('apprentice day must not trigger a barista crisis');
  if (G.stats().trainingSpend !== CAMPAIGN.staff.apprenticeTrainingFee) fails.push(`training spend should be ${CAMPAIGN.staff.apprenticeTrainingFee}, got ${G.stats().trainingSpend}`);
  const rc4 = G.lastDayReceipt;
  if (!rc4.lines.some(l => l[0] === 'apprentice training')) fails.push('day-4 receipt missing the apprentice training line');
  if (G.phase !== 'review') fails.push('day-4 apprentice run did not reach review');
  if (!G.continueFromReview()) fails.push('day-5 continue rejected');
  G.testState({ baristaCondition: 0.15 });
  if (!G.stageDayPlan({ staffing: 'work' })) fails.push('day-5 push-on staging rejected');
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('day-5 pushed commit failed');
  runFrames(220);
  if (G.stats().baristaCrisis !== true) fails.push('pushed day at 0.15 condition should trigger the barista crisis');
}

// Insolvency — mid-campaign, the supplier calls the tab. Inflate the debt past
// net worth at a day-1 review; the campaign must end 'lost' on the spot.
G.reset();
await new Promise(r => setTimeout(r, 5400));
{
  G.stageDayPlan({ hedge: 'hold' });
  if (!G.commitDayPlan().ok) fails.push('insolvency-fixture commit failed');
  runFrames(220);
  if (G.phase !== 'review') fails.push(`insolvency fixture expected review, got ${G.phase}`);
  G.exc.debt = 99999;
  if (G.stats().netWorth >= 0) fails.push(`fixture should be insolvent, netWorth ${G.stats().netWorth}`);
  if (!G.continueFromReview()) fails.push('insolvent continueFromReview rejected');
  if (G.phase !== 'finale' || !G.stats().campaignDone) fails.push(`insolvency should end the campaign early, got ${G.phase}`);
  if (campaignVerdict(G.stats().netWorth, G.stats().rep) !== 'lost') fails.push('insolvent campaign should verdict lost');
  if (G.stats().day !== 1) fails.push('insolvency ran past the failed day');
}

// Evening call — the three choices are real and the prep gate holds.
// resolveEvening is exposed for headless coverage. Each branch runs the day
// past the rush first — closing at dawn is (correctly) insolvency.
const runTo = (min, cap = 900) => { let g = 0; while (G.phase === 'trading' && G.stats().dayMin < min && g++ < cap) runFrames(1); };
G.reset();
await new Promise(r => setTimeout(r, 5400));
{
  G.stageDayPlan({ hedge: 'hold' });
  if (!G.commitDayPlan().ok) fails.push('evening-fixture commit failed');
  if (!registry.get('pressure').hidden) fails.push('day 1 should hide the price line before a cut');
  if (!registry.get('batchline').hidden) fails.push('day 1 should hide cups before a lever');
  if (!registry.get('floorstats').hidden) fails.push('day 1 should hide walked and poured');
  if (G.skipToRush()) fails.push('skip before a lever should refuse');
  registry.get('prebatch').click();
  if (registry.get('batchline').hidden) fails.push('prep should show the cups line');
  if (!registry.get('pressure').hidden) fails.push('a prep day should keep the price line hidden');
  if (G.skipToRush()) fails.push('skip before the 11:00 ask should refuse');
  runTo(700);
  if (!G.skipToRush()) fails.push('skipToRush should arm after the ask');
  { let g = 0; while (G.stats().dayMin < 840 && G.phase === 'trading' && g++ < 80) runFrames(1); }
  if (G.stats().dayMin < 840) fails.push(`skip should reach 14:00, got ${G.stats().dayMin}`);
  if (G.phase !== 'trading') fails.push(`skip should still be trading, got ${G.phase}`);
  if (G.stats().eveningFast) fails.push('skip to the rush set eveningFast');
  if (G.stats().rushFast) fails.push('rushFast should clear once 14:00 lands');
  runTo(1025);
  if (G.phase !== 'trading') fails.push(`evening fixture expected trading past the rush, got ${G.phase}@${G.stats().dayMin}`);
  G.resolveEvening('close');
  if (G.phase !== 'review') fails.push(`evening close should land on the review, got ${G.phase}`);
}
{
  // 'hold' fast-forwards to close; on a price-cut day 'topup' coerces to hold
  G.continueFromReview(); await new Promise(r => setTimeout(r, 10));
  G.stageDayPlan({ hedge: 'hold' }); G.commitDayPlan();
  runFrames(5);
  registry.get('reprice').click();
  if (!G.patrons.repriced) fails.push('day-2 reprice click did not reprice');
  runTo(1025);
  G.resolveEvening('topup');
  if (G.stats().batchUnits !== 0) fails.push(`topup on a price-cut day should coerce to hold, got ${G.stats().batchUnits} cups`);
  if (G.stats().batchSpend !== 0) fails.push('coerced topup should not charge');
  runFrames(220);
  if (G.phase !== 'review') fails.push(`evening fast-forward should still close the day, got ${G.phase}`);
}
{
  // a prep day can top up — it charges, adds cups, and the day still closes
  G.continueFromReview(); await new Promise(r => setTimeout(r, 10));
  G.stageDayPlan({ hedge: 'hold' }); G.commitDayPlan();
  runFrames(5);
  if (G.phase !== 'trading' || G.stats().day !== 3) fails.push(`day-3 prep click needs trading day 3, got ${G.phase}/${G.stats().day}`);
  registry.get('prebatch').click();
  const before = G.stats().batchUnits;
  if (before !== ECON.batchUnits) fails.push(`prep should buy ${ECON.batchUnits} cups, got ${before}`);
  runTo(1025);
  const atEvening = G.stats().batchUnits;   // the rush may have drunk the first batch
  G.resolveEvening('topup');
  if (G.stats().batchUnits !== atEvening + ECON.batchUnits) fails.push(`evening topup should add ${ECON.batchUnits} cups, got ${G.stats().batchUnits}`);
  if (!near(G.stats().batchSpend, ECON.batchCost * 2)) fails.push(`two batches should spend ${ECON.batchCost * 2}, got ${G.stats().batchSpend}`);
  G.resolveEvening('hold');   // second call is a no-op — the evening is already resolving
  if (G.stats().batchUnits !== atEvening + ECON.batchUnits) fails.push('repeat evening call should be idempotent');
  runFrames(220);
  if (G.phase !== 'review') fails.push(`topped-up evening should still close, got ${G.phase}`);
  const rcE = G.lastDayReceipt;
  if (!rcE || !rcE.lines.some(l => l[0] === 'matcha batch bought')) fails.push('receipt missing the batch-bought line');
  const revLine = rcE && rcE.lines.find(l => l[0] === 'revenue');
  const stE = G.stats();
  const wantRev = '£' + (stE.till + stE.batchSpend).toFixed(2);
  if (!revLine || revLine[1] !== wantRev) fails.push(`revenue should be gross of batch spend: got ${revLine && revLine[1]}, want ${wantRev}`);
}

// Step 2 — consequences through people: attendance state machine, Who's
// coming in, walkout receipt lines, incident copy == charged amount.
G.reset();
await new Promise(r => setTimeout(r, 5400));
{
  const mara = G.reg.regulars[0];
  if (mara.name !== 'Mara') fails.push(`fixture expected Mara at idx 0, got ${mara.name}`);
  if (mara.events.length !== 0 || mara.visits !== 5 || mara.stage !== 'regular')
    fails.push(`reset left prior-campaign history on the roster: ${mara.events.length} events, ${mara.visits} visits, ${mara.stage}`);
  if (mara.drink !== 'flat white') fails.push(`reset lost Mara's canon drink: ${mara.drink}`);
  const heads = G.patrons.walkins?.heads || [];
  if (heads.some(h => h.visits > 0 || (h.events || []).length)) fails.push('reset carried prior-campaign walk-in faces into day 1');
  const mv = profileView(mara, { isCast: true, op: mara.op });
  if (mv.lastBetween !== 'You haven’t met properly yet.') fails.push(`fresh-campaign profile should have no history: ${mv.lastBetween}`);

  G.stageDayPlan({ hedge: 'hold' });
  if (!G.commitDayPlan().ok) fails.push('step2 day-1 commit failed');
  runFrames(220);
  if (G.phase !== 'review') fails.push('step2 day-1 did not close');
  G.reg.noteWalkout(0, { day: 1, outcome: 'balked' });   // Mara walked out on day 1 — personal experience trigger

  // dawn 2 — unhappy present → away, and the brief says so
  if (!G.continueFromReview()) fails.push('step2 day-2 continue rejected');
  if (mara.absence !== 'away') fails.push(`Mara should be away on day 2, got ${mara.absence}`);
  if (mara.absentReason !== 'still annoyed about walking out of a long line') fails.push(`Mara reason wrong: ${mara.absentReason}`);
  {
    const seen = new Set();
    for (let i = 0; i < 12; i++) { const m = G.reg.markSeen('commuters'); if (m.found) seen.add(m.name); }
    if (seen.has('Mara')) fails.push('markSeen spawned an away regular');
    G.reg.regulars.forEach(r => { r.seen = false; r._spawned = false; });
    registry.get('brief-people').children.length = 0;
    G.renderBrief();
    const pt = deepText(registry.get('brief-people'));
    if (!pt.includes('Who’s coming in')) fails.push('day-2 brief missing the people header');
    if (!pt.includes('Mara isn’t coming in today — still annoyed about walking out of a long line.')) fails.push(`day-2 people line wrong: ${pt}`);
    try { mkdirSync('/tmp/grunds-step2-logs', { recursive: true }); writeFileSync('/tmp/grunds-step2-logs/brief-people-away.txt', pt); } catch {}
  }

  G.stageDayPlan({ hedge: 'hold' });
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('step2 day-2 commit failed');
  if (G.phase !== 'trading') fails.push(`step2 day-2 should be trading, got ${G.phase}`);

  // a real cast walkout records once per day and lands on the receipt
  const dev = G.reg.regulars.find(r => r.name === 'Dev');
  const devOp = dev.op;
  if (!G.reg.noteWalkout(G.reg.regulars.indexOf(dev), { day: 2, outcome: 'balked' })) fails.push('noteWalkout returned falsy on first balk');
  if (!near(dev.op, Math.max(-1, Math.min(1, devOp - 0.08)))) fails.push(`balk op delta wrong: ${devOp} -> ${dev.op}`);
  const devEvents = dev.events.length;
  if (G.reg.noteWalkout(G.reg.regulars.indexOf(dev), { day: 2, outcome: 'balked' })) fails.push('noteWalkout double-counted a same-day balk');
  if (dev.events.length !== devEvents) fails.push('same-day second balk appended an event');

  // incident copy == charged amount: force one open and read the ask card
  for (let idx = 0; idx < 7 && !G.ask.active(); idx++) {
    G.showIncident(idx);   // an already-fired index dedupes — try the next
    for (let i = 0; i < 200 && !G.ask.active(); i++) runFrames(1, false);
  }
  if (!G.ask.active()) fails.push('forced incident never reached the ask card');
  const tillBefore = G.stats().till;
  const effectTxt = (() => { let t = ''; const walk = (el) => { if (!el) return; t += el.textContent || ''; for (const c of el.children || []) walk(c); }; walk(registry.get('moment-body')); return t; })();
  const mAmt = effectTxt.match(/£(\d+)/);
  if (!mAmt) fails.push(`incident effect has no £ amount: ${effectTxt}`);
  const want = Number(mAmt[1]);
  if (!(want >= 18)) fails.push(`incident scaled below the smallest base: ${want}`);
  G.resolveOffer(true);
  const charged = tillBefore - G.stats().till;
  if (mAmt && !near(charged, want)) fails.push(`incident copy £${want} but charged £${charged}`);

  runFrames(220);
  if (G.phase !== 'review') fails.push('step2 day-2 did not close');
  const rc2 = G.lastDayReceipt;
  if (!rc2 || !rc2.lessons.some(l => l === 'Dev walked out of the line.')) fails.push(`day-2 receipt missing the walkout lesson: ${JSON.stringify(rc2 && rc2.lessons)}`);
  try { writeFileSync('/tmp/grunds-step2-logs/receipt-lessons-walkout.txt', (rc2 ? rc2.lessons : []).join('\n')); } catch {}

  // dawn 3 — the day after a walkout she comes back for one more chance
  if (!G.continueFromReview()) fails.push('step2 day-3 continue rejected');
  if (mara.absence !== 'returning') fails.push(`Mara should be returning on day 3, got ${mara.absence}`);
  {
    registry.get('brief-people').children.length = 0;
    G.renderBrief();
    const pt = deepText(registry.get('brief-people'));
    if (!pt.includes('Mara is giving you another chance today. Say hello if you see them.')) fails.push(`day-3 returning line wrong: ${pt}`);
    try { writeFileSync('/tmp/grunds-step2-logs/brief-people-returning.txt', pt); } catch {}
    // returning means she can spawn again
    const seen = new Set();
    for (let i = 0; i < 12; i++) { const m = G.reg.markSeen('commuters'); if (m.found) seen.add(m.name); }
    if (!seen.has('Mara')) fails.push('returning Mara was skipped by markSeen');
    G.reg.regulars.forEach(r => { r.seen = false; r._spawned = false; });
  }
  G.stageDayPlan({ hedge: 'hold' });
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('step2 day-3 commit failed');
  runFrames(220);
  if (G.phase !== 'review') fails.push('step2 day-3 did not close');

  // dawn 4 — she walked out again on her second-chance day → lost, and the
  // street shows her crossing to Glasshouse without touching her opinion
  G.reg.noteWalkout(0, { day: 3, outcome: 'balked' });
  if (!G.continueFromReview()) fails.push('step2 day-4 continue rejected');
  if (mara.absence !== 'lost') fails.push(`Mara should be lost on day 4, got ${mara.absence}`);
  if (!mara.justLost) fails.push('justLost should be set on the day she goes');
  {
    registry.get('brief-people').children.length = 0;
    G.renderBrief();
    const pt = deepText(registry.get('brief-people'));
    if (!pt.includes('Mara has started going to Glasshouse.')) fails.push(`day-4 lost line missing: ${pt}`);
    try { writeFileSync('/tmp/grunds-step2-logs/brief-people-lost.txt', pt); } catch {}
  }
  G.stageDayPlan({ hedge: 'hold' });
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('step2 day-4 commit failed');
  runFrames(3);
  {
    const origRandom = G.patrons.random, origPull = G.patrons._rivalPull, opBefore = mara.op;
    G.patrons.random = () => 0.001;
    G.patrons._rivalPull = () => 0.9;   // pr can be 0 at high rep — pin the choice, not the odds
    let glimpse = null;
    for (let i = 0; i < 60 && !glimpse; i++) {
      const p = G.patrons.spawn('commuters', 'counter', true);
      if (p && p.lostGlimpse) glimpse = p;
    }
    G.patrons.random = origRandom; G.patrons._rivalPull = origPull;
    if (!glimpse) fails.push('lost Mara never glimpsed crossing to Glasshouse');
    else {
      if (glimpse.regularName !== 'Mara' || !glimpse.hasHat || glimpse.pname !== 'Mara') fails.push('lost glimpse patron not tagged as Mara');
      if (mara.seen || mara._spawned) fails.push('a lost glimpse marked Mara seen');
      if (!near(mara.op, opBefore)) fails.push(`lost glimpse changed opinion: ${mara.op}`);
      if (mara.events.some(e => e.day === 4)) fails.push(`lost glimpse wrote a day-4 event: ${JSON.stringify(mara.events.filter(e => e.day === 4))}`);
    }
  }
  runFrames(220);

  // dawn 5 — lost stays lost, no repeat line
  if (G.phase !== 'review') fails.push('step2 day-4 did not reach review');
  if (!G.continueFromReview()) fails.push('step2 day-5 continue rejected');
  if (mara.absence !== 'lost' || mara.justLost) fails.push(`lost should persist without re-firing: ${mara.absence}/${mara.justLost}`);
  {
    registry.get('brief-people').children.length = 0;
    G.renderBrief();
    const pt = deepText(registry.get('brief-people'));
    if (pt.includes('Mara has started going to Glasshouse.')) fails.push('justLost line repeated on day 5');
    if (!pt.includes('Mara’s seat is empty — they go to Glasshouse now.')) fails.push(`day-5 empty-seat line missing: ${pt}`);
  }
  const pipIdx = G.reg.regulars.findIndex(r => r.name === 'Pip');
  if (pipIdx < 0) fails.push('Pip missing from the roster');
  else {
    G.reg.noteWalkout(pipIdx, { day: 4, outcome: 'defected' });
    G.reg.noteVisit(pipIdx, { day: 5, drink: G.reg.regulars[pipIdx].drink });
  }
  G.stageDayPlan({ hedge: 'hold' });
  stageLifecycleSupplies();
  if (!G.commitDayPlan().ok) fails.push('finale day-5 commit failed');
  runFrames(220);
  if (G.phase !== 'review') fails.push(`finale day-5 did not close, got ${G.phase}`);
  else {
    if (!G.continueFromReview()) fails.push('campaign close rejected');
    await new Promise(r => setTimeout(r, 5300));
    const summary = registry.get('r-summary').textContent || '';
    if (!summary.includes('Mara goes to Glasshouse now.')) fails.push(`finale memory omitted lost Mara: ${summary}`);
    if (!summary.includes('Pip crossed to Glasshouse, then came back.')) fails.push(`finale memory omitted Pip's reconciliation: ${summary}`);
  }
}

// Emergency pours bill the till even when the sale dies at the counter.
// Isolated: a dry cellar makes every purchaseCup an emergency sack, and one
// fabricated serve event per tick removes wave/offer overlap.
G.reset();
{
  G.stageDayPlan({ hedge: 'hold' });
  if (!G.commitDayPlan().ok) fails.push('emergency-fixture commit failed');
  for (const e of Object.values(G.exc.lots.lots)) e.stock = 0;
  G.showIncident(2);   // the dead card reader — decline it for a cash-only day
  { let g = 0; while (!G.ask.active() && g++ < 30) runFrames(1, false); }
  if (G.ask.active()?.o?.id !== 'reader') fails.push(`cash-only fixture expected the reader, got ${G.ask.active()?.o?.id}`);
  G.resolveOffer(false);
  const buys = [];
  const origTick = G.patrons.tick;
  const start = G.stats();
  try {
    G.patrons.tick = () => {
      const cup = G.exc.purchaseCup('other');
      buys.push(cup);
      return [{ type: 'served', p: { regularIdx: -1 }, isMatcha: false, price: 4, stance: 'steady', ...cup }];
    };
    runFrames(40, false);
  } finally {
    G.patrons.tick = origTick;
  }
  const end = G.stats();
  const failed = end.balked - start.balked, paid = end.served - start.served;
  const spotSum = buys.reduce((n, c) => n + c.spotCost, 0);
  if (!failed || !paid || paid + failed !== buys.length) fails.push(`cash-only fixture: ${paid} paid / ${failed} failed in ${buys.length} pours`);
  if (buys.some(c => !c.emergency) || end.emergencyCups - start.emergencyCups !== buys.length) fails.push('every pour must count as an emergency cup');
  if (!near(end.emergencySpend - start.emergencySpend, spotSum)) fails.push('emergency spend should include the failed payments');
  if (!near(end.till - start.till, paid * 4 - spotSum)) fails.push('till should take only paid tickets less every emergency pour');
}

if (fails.length) { console.error('\nFAIL:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('\nPASS — lifecycle gates hold, commit charges once, hedge accounting is realized, reset kills stale timers');
