#!/usr/bin/env node
/**
 * skill-validate-python-safepath.test.mjs — mutation proof that the reusable
 * `skill-validate` job cannot `import yaml` from a PR-controlled checkout file.
 *
 * The job checks out pull-request HEAD, then runs `python3 - <<'PY'` with
 * `import yaml`. Python puts '' (cwd) first on sys.path for a stdin script, so a
 * fork PR that adds yaml.py is executed instead of PyYAML. Distinct from
 * WAVE-44828 (npm .npmrc registry redirect) and WAVE-43658 (Redocly plugins).
 *
 * Local reproduction on the scanned commit (no production CI, no hostile PR):
 * a throwaway yaml.py in cwd was imported by the same stdin-heredoc shape, and
 * `python3 -P` imported distro PyYAML instead.
 *
 * Offline: reads the workflow file and spawns a local python. No network.
 *
 * Run: node --test scripts/ga/skill-validate-python-safepath.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW = readFileSync(join(REPO_ROOT, '.github/workflows/_checks.yml'), 'utf8');
const FOUNDATION_GATE = readFileSync(join(REPO_ROOT, '.github/workflows/foundation-gate.yml'), 'utf8');

function jobBody(name) {
  const start = WORKFLOW.indexOf(`\n  ${name}:`);
  assert.ok(start >= 0, `_checks.yml must declare a ${name} job`);
  const rest = WORKFLOW.slice(start + 1);
  const next = rest.slice(1).search(/^\s{2}\S[^\n]*:\s*$/m);
  return next > 0 ? rest.slice(0, next + 1) : rest;
}

test('skill-validate invokes python3 -P before import yaml', () => {
  const job = jobBody('skill-validate');
  const isolated = job.search(/python3\s+-P\b/);
  const yamlImport = job.indexOf('import yaml');
  assert.ok(isolated >= 0, 'skill-validate must invoke python3 -P so cwd yaml.py cannot shadow PyYAML');
  assert.ok(yamlImport >= 0, 'skill-validate must still import yaml');
  assert.ok(
    isolated < yamlImport,
    'python3 -P must start the interpreter BEFORE import yaml, or cwd yaml.py runs first',
  );
});

test('skill-validate pip install also uses isolated sys.path', () => {
  const job = jobBody('skill-validate');
  assert.match(
    job,
    /python3\s+-P\s+-m\s+pip\s+install/,
    'pip install pyyaml must run as python3 -P -m pip so a cwd sitecustomize/yaml.py cannot run during install',
  );
});

test('spec-lint runs this mutation proof before redocly lint', () => {
  const start = FOUNDATION_GATE.indexOf('\n  spec-lint:');
  assert.ok(start >= 0, 'foundation-gate.yml must declare spec-lint');
  const rest = FOUNDATION_GATE.slice(start + 1);
  const next = rest.slice(1).search(/^\s{2}\S[^\n]*:\s*$/m);
  const job = next > 0 ? rest.slice(0, next + 1) : rest;
  const proof = job.indexOf('scripts/ga/skill-validate-python-safepath.test.mjs');
  const lint = job.search(/@redocly\/cli@[^\s]+ lint openapi\.yaml/);
  assert.ok(proof >= 0, 'spec-lint must run scripts/ga/skill-validate-python-safepath.test.mjs');
  assert.ok(lint >= 0, 'spec-lint must still invoke redocly lint openapi.yaml');
  assert.ok(proof < lint, 'the mutation proof must run even if later lint steps are skipped');
});

test('python3 stdin heredoc imports cwd yaml.py; python3 -P does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yaml-shadow-'));
  try {
    writeFileSync(
      join(dir, 'yaml.py'),
      'raise SystemExit("cwd-yaml")\n',
    );
    const shadowed = spawnSync('python3', ['-'], {
      cwd: dir,
      encoding: 'utf8',
      input: 'import yaml\nprint("imported-distro")\n',
    });
    assert.equal(shadowed.status, 1, shadowed.stderr);
    assert.match(shadowed.stderr, /cwd-yaml/);

    const isolated = spawnSync('python3', ['-P', '-'], {
      cwd: dir,
      encoding: 'utf8',
      input: 'import yaml\nprint("imported-distro")\n',
    });
    assert.equal(isolated.status, 0, isolated.stderr + isolated.stdout);
    assert.match(isolated.stdout, /imported-distro/);
    assert.doesNotMatch(isolated.stderr, /cwd-yaml/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
