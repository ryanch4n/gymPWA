// Builds the app into the files GitHub Pages serves from the repo root:
//   index.html                    everything in one file, so a phone can never run mismatched pieces
//   sw.js                         stamped with a hash of the build, which is what tells phones to update
//   archivo.woff2                 the typeface
// Run `npm run build` after changing anything in src/, and commit the result. `npm test` fails if it is stale.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await render();
  Object.entries(files).forEach(([name, text]) => {
    writeFileSync(at(name), text);
    console.log(`${name}  ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
  });
  copyFileSync(at('node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2'), at('archivo.woff2'));
}
