import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, site, STATIC } from '../build.mjs';

test('the committed page and service worker match src/ (if this fails, run: npm run build)', async () => {
  const files = await render();
  for (const [name, text] of Object.entries(files)) {
    assert.ok(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8') === text, `${name} is out of date`);
  }
  assert.ok(!files['index.html'].includes('@@BUILD@@') && !files['index.html'].includes('/*SCRIPT*/'), 'everything was filled in');
});

test('the published site holds only the app: no source, tests, maps or configuration', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-site-'));
  try {
    const files = await site(dir);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['.nojekyll', ...Object.keys(files), ...STATIC].sort());
    assert.ok(!files['index.html'].includes('sourceMappingURL'), 'no source map is referenced');
    // Every path the page and the service worker ask for is relative, so the app works under /<repository>/.
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    for (const url of [manifest.start_url, ...manifest.icons.map(i => i.src)]) assert.ok(!url.startsWith('/'), `${url} is relative`);
    assert.ok(!/(href|src)="\//.test(files['index.html']), 'the page links nothing from the domain root');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
