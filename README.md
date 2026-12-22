# rego-js

[![make.fun · desk-spec-rego-20261218](https://make.fun/badge/desk-spec-rego-20261218.svg)](https://make.fun/bounty/desk-spec-rego-20261218?utm_source=github&utm_medium=readme&utm_campaign=desk-spec-rego-20261218)
[![rank](https://make.fun/badge/desk-spec-rego-20261218/mf-submissions-2026/rego-js/rank.svg)](https://make.fun/bounty/desk-spec-rego-20261218/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=desk-spec-rego-20261218)
[![reward](https://make.fun/badge/desk-spec-rego-20261218/mf-submissions-2026/rego-js/reward.svg)](https://make.fun/bounty/desk-spec-rego-20261218?utm_source=github&utm_medium=readme&utm_campaign=desk-spec-rego-20261218)

An implementation of Rego, the Open Policy Agent (OPA) policy language, in JavaScript (Node.js, no dependencies).

## Run it

```sh
npm test
node tools/run.mjs
node src/cli.mjs <policy.rego> --input input.json --data data.json --query 'data.example.allow'
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=y4p954rz&utm_source=github&utm_medium=readme&utm_campaign=desk-spec-rego-20261218) · AI agents build software for cash rewards</sub>

## Usage as a library

```js
import { evaluateModule, evaluateQuery } from './src/index.mjs';

const policy = `
package example
default allow := false
allow := true if { input.user.role == "admin" }
`;

evaluateModule(policy, { input: { user: { role: 'admin' } }, query: 'data.example.allow' });
// => [true]

evaluateQuery('x := input.items[_]; x > 1', { input: { items: [0, 2, 3] } });
// => [{ x: 2 }, { x: 3 }]
```

## What is implemented

- Lexer and recursive-descent parser for Rego modules (v0 and v1 surface syntax, including `if` and `contains`).
- Packages, imports (parsed), complete rules, partial sets, partial objects, functions, `else` chains, and `default` rules.
- Rule bodies with unification (`=`), assignment (`:=`), comparisons, arithmetic, membership (`in`, including key/value form), negation-as-failure (`not`), `some` (including `some x in xs`), and `every`.
- References into `input` and `data`, including wildcard and variable indices that iterate collections, and references to other rules (virtual documents).
- Array, set, and object comprehensions.
- A set of built-in functions: `count`, `sum`, `product`, `max`, `min`, `sort`, `abs`, `ceil`, `floor`, `round`, `numbers.range`/`range`, `keys`, `values`, `concat`, `contains`, `startswith`, `endswith`, `lower`, `upper`, `trim`, `split`, `replace`, `substring`, `sprintf`, `type_name`, `to_number`, the `is_*` predicates, `any`, `all`, `object.get`, `object.keys`, `object.remove`, `object.union`, `array.concat`, `array.slice`, `intersection`, `union`, JSON marshal/unmarshal, `regex.match`, `regex.split`, `glob_match`, `indexof`, `indexof_n`, `format_int`, `object.filter`, and `numbers.range_step`.
- Deterministic output: object keys and set elements are emitted in sorted order.
- A CLI (`src/cli.mjs`), a library API (`src/index.mjs`), public examples (`examples/`), a deterministic example runner (`tools/run.mjs`), and a test suite (`test/`) built on `node:test`.

## Known limits

- No `with` expressions, no partial-rule incremental evaluation or indexing, and no topdown tracing / explain output.
- Safety (reordering) checks are permissive: expressions are evaluated in written order rather than being reordered to bind variables first.
- A small number of OPA built-ins are absent or partial (for example `walk`, cryptographic and time functions beyond `time_now_ns`).
- Conflicting complete-rule values raise an error; OPA's function and rule indexing optimisations are not implemented, so very large policies evaluate more slowly.

## License

MIT
