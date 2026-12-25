// Builds the app into the two files that are generated rather than written by hand:
//   index.html                    everything in one file, so a phone can never run mismatched pieces
//   sw.js                         stamped with a hash of the build, which is what tells phones to update
// Run `npm run build` after changing anything in src/, and commit the result. `npm test` fails if it is stale.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const at = p => fileURLToPath(new URL(p, import.meta.url));
const read = p => readFileSync(at(p), 'utf8');

export async function render() {
  const js = await build({
    entryPoints: [at('src/main.jsx')], bundle: true, minify: true, write: false, format: 'iife', target: 'safari16',
    jsx: 'automatic', legalComments: 'none', define: { 'process.env.NODE_ENV': '"production"', __BUILD__: '"@@BUILD@@"' }
  });
  const css = await build({ entryPoints: [at('src/styles.css')], minify: true, write: false, target: 'safari16' });
  const page = read('src/index.html')
    .replace('/*STYLES*/', () => css.outputFiles[0].text.trim())
    .replace('/*SCRIPT*/', () => js.outputFiles[0].text.trim().replace(/<\/(script)/gi, '<\\/$1'));
  const sw = read('src/sw.js');
  const id = createHash('sha256').update(page).update(sw).update(read('manifest.json')).digest('hex').slice(0, 10);
  return { 'index.html': page.replaceAll('@@BUILD@@', id), 'sw.js': sw.replaceAll('@@BUILD@@', id) };
}

// Everything the published site is made of. Nothing outside this list (and the two built files) is ever deployed.
export const STATIC = ['manifest.json', 'icon-192.png', 'icon-512.png', 'data.json'];

// Writes the complete site into `dir`, starting from empty: the built files, the static ones, and .nojekyll so GitHub
// Pages serves the folder as it is. This is what the deploy workflow publishes (`npm run build:site`).
export async function site(dir) {
  const files = await render();
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  Object.entries(files).forEach(([name, text]) => writeFileSync(join(dir, name), text));
  STATIC.forEach(name => copyFileSync(at(name), join(dir, name)));
  writeFileSync(join(dir, '.nojekyll'), '');
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (out && resolve(out) === at('.')) throw new Error('The site folder cannot be the project folder');
  const files = out ? await site(resolve(out)) : await render();
  Object.entries(files).forEach(([name, text]) => {
    if (!out) writeFileSync(at(name), text);
    console.log(`${name}  ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
  });
  if (out) console.log(`Site written to ${out}`);
}
