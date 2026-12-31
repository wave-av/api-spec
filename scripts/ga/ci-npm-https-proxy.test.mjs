#!/usr/bin/env node
/**
 * ci-npm-https-proxy.test.mjs — mutation-proof gate for PR-path npm/npx honoring a checkout
 * `.npmrc` `https-proxy=` / `proxy=` (CI RCE via MITM of registry.npmjs.org).
 *
 * Distinct from WAVE-44828 (`registry=`) and WAVE-46524 (`node-options=`): `--registry` and
 * `--node-options=""` do not clear a project-level proxy. The CLI-priority override is
 * `--https-proxy=false --proxy=false`.
 *
 * Run: node --test scripts/ga/ci-npm-https-proxy.test.mjs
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

const WORKFLOWS = [
  '.github/workflows/foundation-gate.yml',
  '.github/workflows/published-contract-drift.yml',
  '.github/workflows/ga-evidence.yml',
  '.github/workflows/live-route-drift.yml',
];

const ATTACKER_PROXY = 'http://npm-proxy-hijack.example.invalid:8080';

function collectNpmCommands(text) {
  const cmds = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/\bnpx\b/.test(line) || /\bnpm install\b/.test(line)) cmds.push(line);
  }
  return cmds;
}

test('every workflow npm install / npx pins --https-proxy=false --proxy=false', () => {
  const missing = [];
  for (const rel of WORKFLOWS) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const cmds = collectNpmCommands(text);
    assert.ok(cmds.length > 0, `${rel} has no npm install / npx commands to pin`);
    for (const cmd of cmds) {
      if (!cmd.includes('--https-proxy=false') || !cmd.includes('--proxy=false')) {
        missing.push(`${rel}: ${cmd}`);
      }
    }
  }
  assert.equal(
    missing.length,
    0,
    `PR-path npm/npx must pass --https-proxy=false --proxy=false so a checkout .npmrc cannot MITM the install:\n${missing.join('\n')}`,
  );
});

test('WAVE-44828/WAVE-46524 flags do not clear a project .npmrc https-proxy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'npm-proxy-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"name":"t","version":"1.0.0","private":true}\n');
    writeFileSync(join(dir, '.npmrc'), `https-proxy=${ATTACKER_PROXY}\nproxy=${ATTACKER_PROXY}\n`);
    const res = spawnSync(
      'npm',
      [
        'config',
        'get',
        'https-proxy',
        '--registry=https://registry.npmjs.org',
        '--ignore-scripts',
        '--node-options=',
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stdout.trim(), ATTACKER_PROXY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--https-proxy=false --proxy=false overrides a project .npmrc proxy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'npm-proxy-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"name":"t","version":"1.0.0","private":true}\n');
    writeFileSync(join(dir, '.npmrc'), `https-proxy=${ATTACKER_PROXY}\nproxy=${ATTACKER_PROXY}\n`);
    const httpsProxy = spawnSync(
      'npm',
      ['config', 'get', 'https-proxy', '--https-proxy=false', '--proxy=false'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(httpsProxy.status, 0, httpsProxy.stderr);
    assert.notEqual(httpsProxy.stdout.trim(), ATTACKER_PROXY);
    const proxy = spawnSync(
      'npm',
      ['config', 'get', 'proxy', '--https-proxy=false', '--proxy=false'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(proxy.status, 0, proxy.stderr);
    assert.notEqual(proxy.stdout.trim(), ATTACKER_PROXY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
