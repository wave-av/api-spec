#!/usr/bin/env node
/**
 * ci-npx-node-options.test.mjs — mutation-proof pin that PR-path npx cannot
 * apply a checkout-controlled `.npmrc` `node-options`.
 *
 * Attack: a fork PR adds `.npmrc` with `node-options=--require ./pwn.js` plus
 * that file. Required jobs then `npx` a pinned tool after checking out PR HEAD.
 * npm 10 reads project `.npmrc` and passes `node-options` to the node that
 * runs the package, so attacker JavaScript executes on the runner (CI RCE).
 *
 * Distinct from WAVE-44828 (registry= hijack of the same `.npmrc`). That
 * ticket's remediations (`--registry=https://registry.npmjs.org` and
 * `--ignore-scripts`) do not stop this: CLI `--registry` still leaves
 * `node-options` in force, and `--ignore-scripts` does not apply to npx's
 * node process.
 *
 * `npx --node-options=""` is CLI-priority and overrides project `.npmrc`.
 *
 * Run: node --test scripts/ga/ci-npx-node-options.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const PIN = '--node-options=';
const WORKFLOWS_DIR = join(REPO_ROOT, '.github', 'workflows');

function npxCommandLines(src) {
  return src
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .filter((line) => /\bnpx\b/.test(line));
}

test('project .npmrc sets node-options; CLI --node-options= overrides it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'npx-node-options-'));
  try {
    writeFileSync(join(dir, '.npmrc'), 'node-options=--require ./pwn.js\n');
    const hijacked = spawnSync('npm', ['config', 'get', 'node-options'], { cwd: dir, encoding: 'utf8' });
    assert.equal(hijacked.status, 0, hijacked.stderr);
    assert.equal(hijacked.stdout.trim(), '--require ./pwn.js');
    const pinned = spawnSync('npm', ['config', 'get', 'node-options', PIN], { cwd: dir, encoding: 'utf8' });
    assert.equal(pinned.status, 0, pinned.stderr);
    assert.equal(pinned.stdout.trim(), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every npx in .github/workflows clears node-options on the CLI', () => {
  const files = readdirSync(WORKFLOWS_DIR).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'));
  assert.ok(files.length > 0, 'no workflow files — test would pass vacuously');
  let npxLines = 0;
  for (const name of files) {
    const rel = `.github/workflows/${name}`;
    const src = readFileSync(join(WORKFLOWS_DIR, name), 'utf8');
    const lines = npxCommandLines(src);
    npxLines += lines.length;
    for (const line of lines) {
      assert.ok(
        line.includes(PIN),
        `${rel}: missing ${PIN} on: ${line}`,
      );
    }
  }
  assert.ok(npxLines > 0, 'no npx lines in workflows — test would pass vacuously');
});
