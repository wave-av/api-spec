#!/usr/bin/env node
/**
 * assert-no-redocly-plugins.test.mjs — hermetic checks that redocly.yaml may not
 * name plugins or JS extends. No network.
 *
 * Run: node --test scripts/ga/assert-no-redocly-plugins.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findCodeLoaders, isJsExtend } from './assert-no-redocly-plugins.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'assert-no-redocly-plugins.mjs');

test('isJsExtend: only path-like JS modules, not named presets', () => {
  assert.equal(isJsExtend('./evil.js'), true);
  assert.equal(isJsExtend('../plugin.mjs'), true);
  assert.equal(isJsExtend('/abs/plugin.cjs'), true);
  assert.equal(isJsExtend('recommended'), false);
  assert.equal(isJsExtend('my-plugin/recommended'), false);
  assert.equal(isJsExtend(null), false);
});

test('findCodeLoaders: plugins key is always a hit, even when empty', () => {
  assert.deepEqual(findCodeLoaders({ extends: ['recommended'] }), []);
  const emptyPlugins = findCodeLoaders({ plugins: [] });
  assert.equal(emptyPlugins.length, 1);
  assert.equal(emptyPlugins[0].where, 'plugins');
  const named = findCodeLoaders({ plugins: ['./evil.js'] });
  assert.equal(named.length, 1);
  assert.deepEqual(named[0].value, ['./evil.js']);
});

test('findCodeLoaders: JS extends are hits; named presets are not', () => {
  const hits = findCodeLoaders({ extends: ['recommended', './local.js'] });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].where, 'extends[1]');
  assert.equal(hits[0].value, './local.js');
});

test('CLI: plugins config exits 1; committed-shape config exits 0; missing argv exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'no-redocly-plugin-'));
  try {
    const bad = join(dir, 'bad.yaml');
    writeFileSync(bad, 'extends:\n  - recommended\nplugins:\n  - ./evil.js\n');
    const good = join(dir, 'good.yaml');
    writeFileSync(
      good,
      [
        'extends:',
        '  - recommended',
        'rules:',
        '  operation-summary:',
        '    severity: error',
        '',
      ].join('\n'),
    );
    const badRun = spawnSync(process.execPath, [SCRIPT, bad], { encoding: 'utf8' });
    assert.equal(badRun.status, 1, badRun.stderr);
    assert.match(badRun.stderr, /code-load/);
    const goodRun = spawnSync(process.execPath, [SCRIPT, good], { encoding: 'utf8' });
    assert.equal(goodRun.status, 0, goodRun.stderr + goodRun.stdout);
    const usage = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(usage.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: committed redocly.yaml is clean', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const run = spawnSync(process.execPath, [SCRIPT, join(repoRoot, 'redocly.yaml')], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
});
