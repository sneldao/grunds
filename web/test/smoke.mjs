// Headless smoke test — runs the whole day in Node with stubbed DOM/GL/audio.
// Usage: node web/test/smoke.mjs   (from the repo root, schedule at out/wave_schedule.json)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const schedule = JSON.parse(readFileSync(join(ROOT, 'out', 'wave_schedule.json'), 'utf8'));

// ---- permissive proxy: pretends to be any GL/2D object ------------------------
const anyProxy = () => new Proxy(function () {}, {
  get: (t, k) => {
    if (k === Symbol.toPrimitive) return hint => hint === 'string' ? 'WebGL 2.0' : 1;
    if (k === 'then') return undefined;
    return anyProxy();
  },
  set: () => true,
  apply: () => anyProxy(),
});

// ---- DOM stubs ------------------------------------------------------------------
function makeEl(tag = 'div') {
  const el = {
    tag, children: [], style: {}, dataset: {}, textContent: '', innerHTML: '',
    disabled: false, offsetWidth: 10,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, v) { v ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    appendChild(c) { c._parent = el; el.children.push(c); return c; },
    append(...cs) { for (const c of cs) el.appendChild(typeof c === 'string' ? { tagName: '#text', textContent: c, children: [] } : c); },
    prepend(c) { c._parent = el; el.children.unshift(c); },
    remove() { const pr = el._parent; if (pr) { const i = pr.children.indexOf(el); if (i >= 0) pr.children.splice(i, 1); } },
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener() {},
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
globalThis.location = { search: '' };
globalThis.addEventListener = () => {};
let rafCb = null;
globalThis.requestAnimationFrame = cb => { rafCb = cb; };
globalThis.fetch = () => Promise.resolve({ json: () => Promise.resolve(schedule) });

// WebAudio stub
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
// Deterministic gate: seed Math.random so the full-loop run is reproducible
// (EVAL.md "same seed → same run"). See campaign.mjs for why.
let _rs = 555555555;
Math.random = () => { _rs = (_rs * 1664525 + 1013904223) >>> 0; return _rs / 4294967296; };
// silence THREE's warnings about the fake GL context (they are 99% of runtime)
const _warn = console.warn, _err = console.error;
console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.')) _warn(...a); };
console.error = (...a) => { if (!String(a[0]).startsWith('THREE.')) _err(...a); };

// ---- run the day -------------------------------------------------------------------
// frames carry headroom: ticks couple to wall-clock dt between mock frames,
// so a fast machine advances fewer game-minutes per frame. 1150 closes the
// day (1260) with margin at any observed tick rate.
async function runDay({ levers = false, query = '', frames = 1150, step = 16.7, awareness } = {}) {
  registry.clear();
  globalThis.location = { search: query };
  await import('../js/main.js?run=' + Math.random());
  const open = registry.get('open');
  if (open.disabled) throw new Error('open button still disabled — schedule fetch failed?');
  open.click();   // gesture: starts audio + crane + clock
  const G0 = globalThis.__grunds;
  G0.testState({ moments: true });
  if (G0.phase !== 'planning') throw new Error(`expected planning after open, got ${G0.phase}`);
  if (awareness != null) G0.stats().demand.awareness = awareness;
  const cr = G0.commitDayPlan();
  if (!cr.ok) throw new Error('commit failed: ' + JSON.stringify(cr));
  let acted = false;
  let now = 1000;
  for (let f = 0; f < frames; f++) {
    now += step;
    const cb = rafCb; rafCb = null;
    if (!cb) throw new Error('render loop stopped re-registering');
    cb(now);
    const G = globalThis.__grunds; if (G && G.ask && G.ask.active()) G.resolveOffer(false);
    if (f % 300 === 0) console.error(`  …frame ${f} clock=${registry.get('clock').textContent}`);
    if (levers && registry.get('clock').textContent >= '12:30') {
      // Prep OR price — never both. Keep topping up through the wave.
      if (!acted) {
        acted = true;
        if (levers === 'reprice') registry.get('reprice').click();
        else registry.get('prebatch').click();
      }
      if (levers !== 'reprice') {
        const pb = registry.get('prebatch');
        if (!pb.disabled) pb.click();
      }
    }
  }
  return {
    clock: registry.get('clock').textContent,
    till: registry.get('till').textContent,
    receipt: registry.get('receipt').classList.contains('show'),
    verdict: registry.get('r-verdict').textContent,
    stats: globalThis.__grunds.stats(),
  };
}

const t0 = Date.now();
// Keep the unknown shop and the capacity probe separate: the latter needs
// a street that knows the shop. Run the same lever comparison on both.
const first = { query: '?speed=1200' };
const busy = { ...first, awareness: 0.18 };
const cold = await runDay(first);
const coldBatch = await runDay({ ...first, levers: true });
const coldDeal = await runDay({ ...first, levers: 'reprice' });
const A = await runDay(busy);
const B = await runDay({ ...busy, levers: true });
const Br = await runDay({ ...busy, levers: 'reprice' });
const C = await runDay({ ...busy, query: '?speed=60', frames: 2900, step: 100 });

console.log('A (cold bar)  :', JSON.stringify(A.stats));
console.log('  verdict     :', A.verdict);
console.log('B (prep path) :', JSON.stringify(B.stats));
console.log('Br (price cut):', JSON.stringify(Br.stats));
console.log('C (1x walk-in) :', JSON.stringify(C.stats));
console.log('  verdict     :', B.verdict);

const fails = [];
if (!cold.receipt || cold.clock !== '21:00') fails.push('cold start did not close');
if (cold.stats.served + cold.stats.servedRetail < 180 || cold.stats.served >= A.stats.served)
  fails.push(`cold start should be viable but quieter: ${cold.stats.served} counter + ${cold.stats.servedRetail} retail vs ${A.stats.served} busy counter`);
if (cold.stats.peakQueue < 12) fails.push(`even the cold start needs a rush, saw ${cold.stats.peakQueue}`);
for (const [label, run] of [['batch', coldBatch], ['deal', coldDeal]]) {
  if (!run.receipt || run.stats.waveBalked >= cold.stats.waveBalked || run.stats.balked >= cold.stats.balked)
    fails.push(`cold ${label} should cut walks: ${cold.stats.waveBalked}/${cold.stats.balked} wave/day vs ${run.stats.waveBalked}/${run.stats.balked}`);
}
if (A.clock !== '21:00') fails.push(`A: clock should close at 21:00, got ${A.clock}`);
if (!A.receipt) fails.push('A: closing receipt never shown');
if (A.stats.served < 200) fails.push(`A: too few served (${A.stats.served}) — spawn/service broken`);
if (A.stats.peakQueue < 12) fails.push(`A: queue never built (peak ${A.stats.peakQueue}) — the scramble is missing`);
if (A.stats.balked < 1) fails.push('A: nobody balked on a cold bar — balk logic broken');
if (A.stats.defections < 1) fails.push('A: nobody crossed to the rival — defection broken');
if (!B.stats.prebatched || !Br.stats.repriced) fails.push('the lever comparison must actually apply both plans');
if (B.stats.waveBalked > A.stats.waveBalked * 1.08) fails.push(`B: prep should not increase wave balks (${B.stats.waveBalked} > ${A.stats.waveBalked}+8%)`);
if (!(B.stats.served >= A.stats.served * 0.9)) fails.push('B: prep should serve roughly as many');
if (B.stats.balked > A.stats.balked * 1.08) fails.push(`B: prep should cut balks (${B.stats.balked} !< ${A.stats.balked}+8%)`);
if (Br.stats.balked >= A.stats.balked) fails.push(`Br: price cut should cut balks (${Br.stats.balked} !< ${A.stats.balked})`);
if (Br.stats.waveBalked > A.stats.waveBalked * 1.08) fails.push(`Br: price cut should not worsen the wave (${Br.stats.waveBalked} !<= ${A.stats.waveBalked}+8%)`);
if (C.clock !== '21:00') fails.push(`C: 1x day should close at 21:00, got ${C.clock}`);
if (C.stats.served < 200) fails.push(`C: 1x served too few (${C.stats.served})`);
if (fails.length) { console.error('\nFAIL:\n - ' + fails.join('\n - ')); process.exit(1); }
console.log(`\nPASS — days simulated headless in ${Date.now() - t0}ms; prep (${A.stats.balked}→${B.stats.balked}) and price-cut (${A.stats.balked}→${Br.stats.balked}) each beat a cold bar`);
