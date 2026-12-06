#!/usr/bin/env node
/**
 * assert-no-redocly-plugins.mjs — fail if redocly.yaml would load a JavaScript module.
 *
 * WHY THIS EXISTS: the required `spec-lint` and `sdk-types` jobs check out PR HEAD and
 * run `@redocly/cli lint` / `openapi-typescript`. Both load `redocly.yaml` from the
 * working tree and `require()` every `plugins:` entry as a Node module BEFORE they
 * validate the plugin shape. A fork PR can add `plugins: ['./evil.js']` plus that
 * file and get arbitrary JS on the GitHub-hosted runner. Distinct from WAVE-43646
 * (HTTP `$ref` fetch): a clean openapi.yaml still RCE's if redocly.yaml names a plugin.
 *
 * This check is offline: it parses the config and never executes plugins. It must run
 * BEFORE redocly / openapi-typescript, or those tools load the plugin first.
 *
 * Usage: node scripts/ga/assert-no-redocly-plugins.mjs redocly.yaml
 * Exit 0 = no code-loading keys. Exit 1 = at least one. Exit 2 = could not read/parse.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const JS_EXT = /\.(cjs|cts|js|mjs|mts|ts)$/i;

/** True when an `extends` entry would be loaded as a JS module rather than a named preset. */
export function isJsExtend(entry) {
  if (typeof entry !== 'string') return false;
  const pathPart = entry.split('#')[0].split('?')[0];
  return JS_EXT.test(pathPart);
}

/**
 * Collect code-loading surfaces in a parsed Redocly config.
 * `plugins` is the demonstrated RCE sink. Local `.js` `extends` is refused as the same class.
 */
export function findCodeLoaders(doc) {
  const hits = [];
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return hits;
  }
  if (Object.prototype.hasOwnProperty.call(doc, 'plugins')) {
    hits.push({ where: 'plugins', value: doc.plugins });
  }
  const extendsList = doc.extends;
  if (Array.isArray(extendsList)) {
    extendsList.forEach((entry, i) => {
      if (isJsExtend(entry)) hits.push({ where: `extends[${i}]`, value: entry });
    });
  } else if (typeof extendsList === 'string' && isJsExtend(extendsList)) {
    hits.push({ where: 'extends', value: extendsList });
  }
  return hits;
}

export async function loadConfig(configPath) {
  const raw = readFileSync(configPath, 'utf8');
  if (configPath.endsWith('.json')) return JSON.parse(raw);
  const yaml = await import('js-yaml');
  return (yaml.default ?? yaml).load(raw);
}

export async function checkConfig(configPath) {
  const doc = await loadConfig(configPath);
  return { hits: findCodeLoaders(doc ?? {}) };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const configPath = process.argv[2];
  if (!configPath) {
    console.error('usage: assert-no-redocly-plugins.mjs <redocly.yaml|redocly.json>');
    process.exit(2);
  }
  let result;
  try {
    result = await checkConfig(configPath);
  } catch (err) {
    console.error(`could not read/parse ${configPath}: ${err.message}`);
    process.exit(2);
  }
  if (result.hits.length > 0) {
    console.error(
      `::error::${result.hits.length} Redocly code-load(s) in ${configPath} — CI will not execute PR-controlled plugins`,
    );
    for (const { where, value } of result.hits) {
      console.error(`  ${where}: ${JSON.stringify(value)}`);
    }
    process.exit(1);
  }
  console.log(`assert-no-redocly-plugins: ${configPath} does not load plugins or JS extends`);
}
