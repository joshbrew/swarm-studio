import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as studio from '../src/index.mjs';
const json = (f) => JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
const manifest = json('package.json'),
  lock = json('package-lock.json'),
  schema = json('swarm.schema.json');
for (const field of ['name', 'version', 'dependencies', 'devDependencies', 'engines'])
  assert.deepEqual(lock.packages[''][field], manifest[field]);
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path) continue;
  const registry = new URL(entry.resolved);
  assert.equal(registry.origin, 'https://registry.npmjs.org', path);
  assert.equal(registry.username + registry.password, '');
  assert.match(entry.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/, path);
}
for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies }))
  assert.equal(lock.packages['node_modules/' + name].version, version);
for (const key of [
  'credentialStore',
  'runAnalysis',
  'Manager',
  'workspace',
  'projectConfig',
  'forecast',
  'completion',
  'consoleServer',
  'pendingReviews',
])
  assert.equal(typeof studio[key], 'function', key);
const project = json('example/swarm.config.json');
assert.equal(project.schemaVersion, schema.properties.schemaVersion.const);
for (const key of Object.keys(project)) assert.ok(Object.hasOwn(schema.properties, key), key);
for (const key of Object.keys(project.rollout))
  assert.ok(Object.hasOwn(schema.properties.rollout.properties, key), key);
console.log(
  'Pinned dependencies, registry, integrity metadata, public exports and example options passed.',
);
