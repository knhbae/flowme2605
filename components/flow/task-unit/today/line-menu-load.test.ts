// Codex combined r5 P2: the ⋯ menu's first open must not wait on a Suspense step (React holds a fallback ~300 ms).
// The module is fetched once and kept; TaskActions draws it directly from the kept module on both screens.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { lineMenuReady, loadLineMenu } = req('./line-menu-load') as typeof import('./line-menu-load');

test('the menu module loads once and is kept for a direct draw (both screens)', async () => {
  assert.equal(lineMenuReady(), null, 'not on the first load');
  const [a, b] = await Promise.all([loadLineMenu(), loadLineMenu()]);
  assert.equal(a, b, 'one fetch');
  assert.equal(lineMenuReady(), a, 'kept');
  assert.equal(typeof a.LineMenu, 'function');
  assert.equal(typeof a.LineMenuV4, 'function');
});

test('TaskActions draws both menus from the kept module, with no lazy menu and no Suspense around it', () => {
  const src = fs.readFileSync(path.join(__dirname, '../actions/TaskActions.tsx'), 'utf8');
  assert.match(src, /const menus=useLineMenu\(!!menu\);/);
  assert.match(src, /\{task && menus && \(preview\?<menus\.LineMenuV4 /);
  assert.match(src, /<menus\.LineMenu task=\{task\}/);
  assert.doesNotMatch(src, /lazy\(\(\) => [^)]*LineMenu/);
  assert.doesNotMatch(src, /v4Part\('LineMenuV4'\)/);
  assert.doesNotMatch(src, /^import \{[^}]*\bLineMenu\b[^}]*\} from '\.\.\/today\/LineMenu'/m, 'no value import on the first load');
});
