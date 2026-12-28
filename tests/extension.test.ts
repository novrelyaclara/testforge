import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

// The manifest and the code must agree, or a button silently does nothing.
const REPO = path.resolve(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(REPO, file), 'utf8');
const manifest = JSON.parse(read('package.json'));
const extension = read('src/extension.ts');
const registered = new Set([...extension.matchAll(/command\('(\w+)'/g)].map((m) => m[1]));

test('every contributed command is implemented', () => {
  for (const { command } of manifest.contributes.commands) assert.ok(registered.has(command.replace('testforge.', '')), command);
});

test('every webview button triggers an allowed, implemented command', () => {
  const allowed = new Set([...read('src/ui/webview.ts').matchAll(/'(\w+)'/g)].map((m) => m[1]));
  const used = [...read('media/main.js').matchAll(/run\('(\w+)'/g)].map((m) => m[1]);
  assert.ok(used.length > 10);
  for (const command of used) assert.ok(allowed.has(command) && registered.has(command), command);
});

test('every setting the code reads has a default in the manifest', () => {
  const properties = manifest.contributes.configuration.properties;
  const used = [...read('src/utils/configuration.ts').matchAll(/get(?:<\w+>)?\('(\w+)'\)/g)].map((m) => m[1]);
  assert.equal(used.length, Object.keys(properties).length);
  for (const key of used) assert.notEqual(properties[`testforge.${key}`]?.default, undefined, key);
});

test('files named in the manifest exist, and the views use no inline code', () => {
  for (const file of [manifest.icon, manifest.contributes.viewsContainers.activitybar[0].icon, 'LICENSE', 'CHANGELOG.md']) {
    assert.ok(fs.existsSync(path.join(REPO, file)), file);
  }
  assert.doesNotMatch(read('media/main.js'), /innerHTML|outerHTML|insertAdjacentHTML|eval\(/);
});
