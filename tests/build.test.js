import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { render } from '../build.mjs';

test('the committed page and service worker match src/ (if this fails, run: npm run build)', async () => {
  const files = await render();
  for (const [name, text] of Object.entries(files)) {
    assert.ok(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8') === text, `${name} is out of date`);
  }
  assert.ok(!files['index.html'].includes('@@BUILD@@') && !files['index.html'].includes('/*SCRIPT*/'), 'everything was filled in');
});
