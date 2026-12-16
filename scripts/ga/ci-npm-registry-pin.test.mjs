#!/usr/bin/env node
/**
 * ci-npm-registry-pin.test.mjs — mutation-proof pin that PR-path npm/npx cannot
 * follow a checkout-controlled `.npmrc` registry.
 *
 * Attack: a fork PR adds `.npmrc` with `registry=https://<attacker>/`. Required
 * jobs then `npm install` / `npx` a pinned tool name after checking out PR HEAD.
 * npm reads project `.npmrc`, so the fetch goes to the attacker host; a package
 * of that name with a postinstall (or the next `import('js-yaml')`) is CI RCE.
 * Distinct from WAVE-43658 (Redocly `plugins:` require()).
 *
 * `--registry=https://registry.npmjs.org` is CLI-priority and overrides project
 * `.npmrc`. `--ignore-scripts` on `npm install` stops a postinstall even if the
 * tarball were swapped some other way.
 *
 * Run: node --test scripts/ga/ci-npm-registry-pin.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const PIN = '--registry=https://registry.npmjs.org';
const WORKFLOWS = [
  '.github/workflows/foundation-gate.yml',
  '.github/workflows/published-contract-drift.yml',
  '.github/workflows/ga-evidence.yml',
  '.github/workflows/live-route-drift.yml',
];

function commandLines(src) {
  return src
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .filter((line) => /^(?:-\s+)?(?:run:\s*)?(?:npx\b|npm install\b)/.test(line) || /^(?:npx\b|npm install\b)/.test(line));
}

function isNpmInstall(line) {
  return /\bnpm install\b/.test(line);
}

function isNpx(line) {
  return /\bnpx\b/.test(line);
}

test('project .npmrc redirects npm registry; CLI --registry overrides it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'npmrc-pin-'));
  try {
    writeFileSync(join(dir, '.npmrc'), 'registry=https://npm.invalid.example/\n');
    writeFileSync(join(dir, 'package.json'), '{"name":"npmrc-pin","private":true}\n');
    const hijacked = spawnSync('npm', ['config', 'get', 'registry'], { cwd: dir, encoding: 'utf8' });
    assert.equal(hijacked.status, 0, hijacked.stderr);
    assert.equal(hijacked.stdout.trim(), 'https://npm.invalid.example/');
    const pinned = spawnSync('npm', ['config', 'get', 'registry', PIN], { cwd: dir, encoding: 'utf8' });
    assert.equal(pinned.status, 0, pinned.stderr);
    assert.equal(pinned.stdout.trim().replace(/\/$/, ''), 'https://registry.npmjs.org');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const rel of WORKFLOWS) {
  test(`${rel}: every npm install / npx invocation pins registry.npmjs.org`, () => {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const lines = commandLines(src).filter((line) => isNpmInstall(line) || isNpx(line));
    assert.ok(lines.length > 0, `${rel} has no npm install / npx lines — test would pass vacuously`);
    for (const line of lines) {
      assert.ok(
        line.includes(PIN),
        `${rel}: missing ${PIN} on: ${line}`,
      );
      if (isNpmInstall(line)) {
        assert.ok(
          line.includes('--ignore-scripts'),
          `${rel}: missing --ignore-scripts on: ${line}`,
        );
      }
    }
  });
}
