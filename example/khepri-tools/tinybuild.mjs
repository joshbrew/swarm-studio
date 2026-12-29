// Trusted host check for Studio's partial Khepri worktree. Keep a trusted
// Tinybuild checkout with installed dependencies beside the Studio checkout.
// Never resolve the compiler, plugins or a config from the worker worktree.
import { bundle } from '../../../tinybuild/tinybuild.js';
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

const files = new Map();
const extensions = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'];
function collect(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.name === 'node_modules') continue;
    const path = posix.join(dir, item.name);
    if (item.isDirectory()) collect(path);
    else if (item.isFile() && extensions.includes(posix.extname(path))) {
      files.set(path, readFileSync(path, 'utf8'));
    }
  }
}
collect('.');
if (!files.size) throw new Error('No snapshot modules to check.');

// Use a virtual namespace: an import string can only reference a key in
// this snapshot, never an arbitrary file, package, remote URL or config.
const snapshot = {
  name: 'khepri-snapshot',
  setup(build) {
    build.onResolve({ filter: /.*/ }, ({ kind, importer, path }) => {
      if (kind === 'entry-point') return { path: posix.normalize(path), namespace: 'snapshot' };
      if (/^\.\.?\//.test(path)) {
        const base = posix.join(posix.dirname(importer), path);
        const match = files.has(base) ? base :
          extensions.map(ext => base + ext).find(key => files.has(key)) ??
          extensions.map(ext => base + '/index' + ext).find(key => files.has(key));
        if (match) return { path: match, namespace: 'snapshot' };
      }
      return { path, external: true };
    });
    build.onLoad({ filter: /.*/, namespace: 'snapshot' }, ({ path }) => ({
      contents: files.get(path),
      loader: posix.extname(path).slice(1).replace(/^[mc]/, ''),
    }));
  },
};

const [{ esm }] = await bundle({
  entryPoints: [...files.keys()].map((input, i) => ({ in: input, out: String(i) })),
  bundleESM: true,
  // Most entry points share the same game modules. Emit their code once.
  splitting: true,
  platform: 'neutral',
  write: false,
  outdir: 'out',
  logLevel: 'silent',
  tsconfigRaw: {},
  autoInstall: false,
  includeDefaultPlugins: false,
  plugins: [snapshot],
});
const entries = Object.values(esm.metafile.outputs).filter(output => output.entryPoint);
if (esm.errors.length || entries.length !== files.size) {
  throw new Error('Incomplete snapshot build.');
}
console.log('Tinybuild checked %d snapshot modules.', files.size);
