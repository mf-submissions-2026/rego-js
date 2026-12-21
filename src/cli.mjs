#!/usr/bin/env node
// CLI: node src/cli.mjs <policy.rego> [--input file.json] [--data file.json] [--query 'data.example.allow']
import { readFileSync } from 'node:fs';
import { evaluateModule } from './evaluator.mjs';

const args = process.argv.slice(2);
if (!args.length || args.includes('--help')) {
  console.log('Usage: rego-js <policy.rego> [--input file.json] [--data file.json] [--query <query>]');
  process.exit(args.length ? 0 : 1);
}
const policyFile = args[0];
let input; let data; let query;
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--input') input = JSON.parse(readFileSync(args[++i], 'utf8'));
  else if (args[i] === '--data') data = JSON.parse(readFileSync(args[++i], 'utf8'));
  else if (args[i] === '--query') query = args[++i];
  else throw new Error(`Unknown argument ${args[i]}`);
}
const source = readFileSync(policyFile, 'utf8');
const result = evaluateModule(source, { input, data, query });
console.log(JSON.stringify(result, null, 2));
