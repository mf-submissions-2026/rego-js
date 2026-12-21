#!/usr/bin/env node
// Runner used on this repository's public examples.
// Reads every examples/*.json file (sorted by name), evaluates its policy
// with its input/data/query, compares against "expect" when present, and
// prints one deterministic JSON line per example. Exit code 1 on a mismatch.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateModule } from '../src/evaluator.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'examples');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
let failed = 0;
for (const f of files) {
  const ex = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  let result; let error = null;
  try {
    result = evaluateModule(ex.policy, { input: ex.input, data: ex.data, query: ex.query });
  } catch (e) { error = String(e && e.message || e); }
  const ok = !error && (ex.expect === undefined || JSON.stringify(result) === JSON.stringify(ex.expect));
  if (!ok) failed++;
  console.log(JSON.stringify({ example: ex.name || f, ok, result: error ? undefined : result, error }));
}
if (failed) process.exit(1);
