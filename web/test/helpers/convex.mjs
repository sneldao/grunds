// Shared loader for convex/*.ts inside an isolated Node VM — the same seam
// district-routing used, so offline handler tests can stub fetch/env/ctx
// without a Convex runtime. `globals` seeds the VM context (fetch, process.env).
import vm from 'node:vm';
import ts from 'typescript';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

export async function convexLoader(globals = {}) {
  const context = vm.createContext({ console, URL, FormData, process: { env: {} }, ...globals });
  const vProxy = new Proxy(function () {}, { get: () => vProxy, apply: () => vProxy });
  const vMod = new vm.SyntheticModule(['v'], function () { this.setExport('v', vProxy); }, { context });
  const SERVER = ['query', 'mutation', 'action', 'internalQuery', 'internalMutation', 'internalAction', 'httpAction'];
  const serverMod = new vm.SyntheticModule(SERVER, function () { for (const n of SERVER) this.setExport(n, (d) => d); }, { context });
  const ref = new Proxy({}, { get: (_t, m) => new Proxy({}, { get: (_t2, f) => ({ __ref: `${String(m)}.${String(f)}` }) }) });
  const apiMod = new vm.SyntheticModule(['api', 'internal'], function () { this.setExport('api', ref); this.setExport('internal', ref); }, { context });
  for (const m of [vMod, serverMod, apiMod]) { await m.link(() => { throw new Error('leaf'); }); await m.evaluate(); }

  const loaded = new Map();
  async function load(abs) {
    if (loaded.has(abs)) return loaded.get(abs);
    const { outputText } = ts.transpileModule(readFileSync(abs, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 }, fileName: abs,
    });
    const m = new vm.SourceTextModule(outputText, { identifier: abs, context });
    loaded.set(abs, m);
    await m.link((spec) => {
      if (spec === 'convex/values') return vMod;
      if (/_generated\/server$/.test(spec)) return serverMod;
      if (/_generated\/api$/.test(spec)) return apiMod;
      if (spec.startsWith('.')) return load(join(dirname(abs), spec.replace(/\.js$/, '') + '.ts'));
      throw new Error(`unresolved import ${spec}`);
    });
    await m.evaluate();
    return m;
  }
  return load;
}
