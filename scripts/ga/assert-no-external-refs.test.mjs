#!/usr/bin/env node
/**
 * assert-no-external-refs.test.mjs — hermetic checks that only same-document
 * JSON Pointer `$ref`s are accepted. No network.
 *
 * Run: node --test scripts/ga/assert-no-external-refs.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectRefs, findExternalRefs, isInternalRef } from './assert-no-external-refs.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'assert-no-external-refs.mjs');

test('isInternalRef: only #/ JSON Pointers are internal', () => {
  assert.equal(isInternalRef('#/components/schemas/Error'), true);
  assert.equal(isInternalRef('#'), false);
  assert.equal(isInternalRef('#components'), false);
  assert.equal(isInternalRef('http://127.0.0.1/stolen.json'), false);
  assert.equal(isInternalRef('https://evil.example/spec.yaml'), false);
  assert.equal(isInternalRef('file:///etc/passwd'), false);
  assert.equal(isInternalRef('./schemas/foo.yaml'), false);
  assert.equal(isInternalRef('/etc/passwd'), false);
  assert.equal(isInternalRef(''), false);
  assert.equal(isInternalRef(null), false);
});

test('findExternalRefs: walks nested paths and reports where the $ref sat', () => {
  const doc = {
    paths: {
      '/x': {
        get: {
          responses: {
            200: {
              content: {
                'application/json': {
                  schema: { $ref: 'http://127.0.0.1/stolen.json' },
                },
              },
            },
          },
        },
      },
    },
    components: { schemas: { Error: { $ref: '#/components/schemas/Error' } } },
  };
  const external = findExternalRefs(doc);
  assert.equal(external.length, 1);
  assert.equal(external[0].ref, 'http://127.0.0.1/stolen.json');
  assert.match(external[0].where, /schema$/);
  assert.equal(collectRefs(doc).length, 2);
});

test('CLI: HTTP $ref exits 1; internal-only spec exits 0; missing argv exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'no-ext-ref-'));
  try {
    const bad = join(dir, 'bad.yaml');
    writeFileSync(
      bad,
      [
        'openapi: 3.1.0',
        'info: { title: t, version: "1.0.0" }',
        'paths:',
        '  /x:',
        '    get:',
        '      responses:',
        '        "200":',
        '          description: ok',
        '          content:',
        '            application/json:',
        '              schema:',
        "                $ref: 'http://127.0.0.1/stolen.json'",
        '',
      ].join('\n'),
    );
    const good = join(dir, 'good.yaml');
    writeFileSync(
      good,
      [
        'openapi: 3.1.0',
        'info: { title: t, version: "1.0.0" }',
        'paths:',
        '  /x:',
        '    get:',
        '      responses:',
        '        "200":',
        '          description: ok',
        '          content:',
        '            application/json:',
        '              schema:',
        "                $ref: '#/components/schemas/Ok'",
        'components:',
        '  schemas:',
        '    Ok: { type: object }',
        '',
      ].join('\n'),
    );
    const badRun = spawnSync(process.execPath, [SCRIPT, bad], { encoding: 'utf8' });
    assert.equal(badRun.status, 1, badRun.stderr);
    assert.match(badRun.stderr, /external \$ref/);
    const goodRun = spawnSync(process.execPath, [SCRIPT, good], { encoding: 'utf8' });
    assert.equal(goodRun.status, 0, goodRun.stderr);
    const usage = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(usage.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
