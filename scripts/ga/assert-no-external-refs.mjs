#!/usr/bin/env node
/**
 * assert-no-external-refs.mjs — fail if an OpenAPI document contains a `$ref`
 * that is not a same-document JSON Pointer (`#/...`).
 *
 * WHY THIS EXISTS: the required `spec-lint` and `sdk-types` jobs check out PR HEAD
 * and run `@redocly/cli lint` / `openapi-typescript` over that openapi.yaml.
 * Both tools resolve remote `$ref`s by default (Redocly: "automatically resolves
 * any … public URL"; openapi-typescript bundles via the same resolver). A fork
 * PR can therefore make the GitHub-hosted runner fetch an attacker-chosen HTTP
 * URL or read a local path (CI SSRF / runner-file disclosure). Distinct from the
 * oasdiff `--allow-external-refs` hole in the `breaking-change` job (WAVE-39744).
 *
 * This check is offline: it walks the already-parsed document and never fetches.
 * It must run BEFORE redocly / openapi-typescript, or those tools fetch first.
 *
 * Usage: node scripts/ga/assert-no-external-refs.mjs openapi.yaml
 * Exit 0 = every `$ref` is an internal pointer. Exit 1 = at least one external
 * `$ref`. Exit 2 = could not read/parse, or bad usage.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Same-document JSON Pointer only. `#` alone, `file:`, `http:`, relative paths are all external. */
export function isInternalRef(ref) {
  return typeof ref === 'string' && ref.startsWith('#/');
}

/** Walk a parsed document collecting every `$ref` value and the path it was found at. */
export function collectRefs(node, where = '') {
  const found = [];
  const walk = (cur, at) => {
    if (Array.isArray(cur)) {
      cur.forEach((v, i) => walk(v, `${at}[${i}]`));
      return;
    }
    if (cur === null || typeof cur !== 'object') return;
    for (const [k, v] of Object.entries(cur)) {
      if (k === '$ref') found.push({ ref: v, where: at || '/' });
      else walk(v, `${at}/${k}`);
    }
  };
  walk(node, where);
  return found;
}

export function findExternalRefs(doc) {
  return collectRefs(doc).filter(({ ref }) => !isInternalRef(ref));
}

export async function loadSpec(specPath) {
  const raw = readFileSync(specPath, 'utf8');
  if (specPath.endsWith('.json')) return JSON.parse(raw);
  const yaml = await import('js-yaml');
  return (yaml.default ?? yaml).load(raw);
}

export async function checkSpec(specPath) {
  const doc = await loadSpec(specPath);
  return { external: findExternalRefs(doc) };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const specPath = process.argv[2];
  if (!specPath) {
    console.error('usage: assert-no-external-refs.mjs <openapi.yaml|openapi.json>');
    process.exit(2);
  }
  let result;
  try {
    result = await checkSpec(specPath);
  } catch (err) {
    console.error(`could not read/parse ${specPath}: ${err.message}`);
    process.exit(2);
  }
  if (result.external.length > 0) {
    console.error(`::error::${result.external.length} external $ref(s) in ${specPath} — CI will not fetch PR-controlled URLs or local files`);
    for (const { ref, where } of result.external) {
      const shown = typeof ref === 'string' ? ref : JSON.stringify(ref);
      console.error(`  ${shown}   (at ${where})`);
    }
    process.exit(1);
  }
  console.log(`assert-no-external-refs: ${specPath} has no external $ref`);
}
