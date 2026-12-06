#!/usr/bin/env node
/**
 * foundation-gate-redocly-plugin-rce.test.mjs — mutation proof that the required
 * `spec-lint` and `sdk-types` jobs refuse PR-controlled Redocly plugins BEFORE
 * they invoke redocly / openapi-typescript.
 *
 * Both tools `require()` `redocly.yaml` `plugins:` entries at process start.
 * Local reproduction on the scanned commit: `@redocly/cli@2.40.0 lint` and
 * `openapi-typescript@7.13.0` each executed a throwaway `plugins: ['./evil.js']`
 * module (wrote a marker file) before later failing plugin-shape validation.
 * Distinct from WAVE-43646 (HTTP `$ref` fetch): this sink is the config file.
 *
 * Offline: reads the workflow file. No network, no redocly binary.
 *
 * Run: node --test scripts/ga/foundation-gate-redocly-plugin-rce.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW = readFileSync(join(REPO_ROOT, '.github/workflows/foundation-gate.yml'), 'utf8');

function jobBody(name) {
  const start = WORKFLOW.indexOf(`\n  ${name}:`);
  assert.ok(start >= 0, `foundation-gate.yml must declare a ${name} job`);
  const rest = WORKFLOW.slice(start + 1);
  const next = rest.slice(1).search(/^\s{2}\S[^\n]*:\s*$/m);
  return next > 0 ? rest.slice(0, next + 1) : rest;
}

const PREFLIGHT = 'scripts/ga/assert-no-redocly-plugins.mjs';

test('spec-lint runs assert-no-redocly-plugins.mjs before redocly lint', () => {
  const job = jobBody('spec-lint');
  const pre = job.indexOf(PREFLIGHT);
  const lint = job.search(/@redocly\/cli@[^\s]+ lint openapi\.yaml/);
  assert.ok(pre >= 0, 'spec-lint must invoke scripts/ga/assert-no-redocly-plugins.mjs');
  assert.ok(lint >= 0, 'spec-lint must still invoke redocly lint openapi.yaml');
  assert.ok(
    pre < lint,
    'the plugin refusal must run BEFORE redocly, or redocly require()s the plugin first',
  );
});

test('sdk-types runs assert-no-redocly-plugins.mjs before openapi-typescript', () => {
  const job = jobBody('sdk-types');
  const pre = job.indexOf(PREFLIGHT);
  const gen = job.search(/openapi-typescript openapi\.yaml/);
  assert.ok(pre >= 0, 'sdk-types must invoke scripts/ga/assert-no-redocly-plugins.mjs');
  assert.ok(gen >= 0, 'sdk-types must still invoke openapi-typescript openapi.yaml');
  assert.ok(
    pre < gen,
    'the plugin refusal must run BEFORE openapi-typescript, or the generator require()s the plugin first',
  );
});
