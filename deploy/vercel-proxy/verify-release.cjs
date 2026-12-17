const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Check the actual upload, not the source tree: a config-only deploy also reaches Vercel.
const read = rel => readFileSync(join(__dirname, rel));
const manifest = JSON.parse(read('release.json'));
const { version, files } = manifest;
const expected = process.argv[2];
if (!/^[0-9a-f]{7,40}$/.test(version) || version !== manifest['source commit'] || (expected && version !== expected)) {
  throw new Error(`Unexpected or dirty release: ${version} (expected ${expected || 'clean commit'})`);
}
for (const rel of ['index.html', 'streets.html', 'js/main.js', 'vendor/three.module.js', 'api/schedule.json']) {
  if (!Object.hasOwn(files, rel)) throw new Error(`Not in release: ${rel}`);
}
if (!Object.keys(files).some(rel => rel.startsWith('assets/polyfork/') && rel.endsWith('.glb'))) throw new Error('Missing street assets');
for (const [rel, hash] of Object.entries(files)) {
  const bytes = read(rel);
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error(`Release checksum mismatch: ${rel}`);
}
const html = read('index.html').toString();
if (!html.includes('id="brief"') || !html.includes(`./js/main.js?v=${version}`)) throw new Error('Game entry point is missing or stale');
const { waves } = JSON.parse(read('api/schedule.json'));
if (!Array.isArray(waves) || !waves.length) throw new Error('Empty schedule');
console.log(`Verified Grunds ${version} (${Object.keys(files).length} files)`);
