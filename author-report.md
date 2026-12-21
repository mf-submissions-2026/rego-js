# Author report — Rego in JavaScript desk round (desk-spec-rego-20261218)

## What the specification required

- Competition: make.fun "Rego in JavaScript desk round", slug `desk-spec-rego-20261218`, harness `desk/v1`, prize pool $250, entries close 2026-12-25 12:00 UTC (21:00 JST).
- Deliverables at submission time: a public repository URL (`repo_url`) and a full 40-character commit SHA (`commit_sha`) on a branch of that repository. A transcript bundle is optional for this competition and is handled in a separate later step.
- The repository must carry an OSI-approved license (an MIT LICENSE is included, opening with an SPDX identifier), must build and run to completion within the grading limits (60 s wall, 1 CPU, 512 MB), and must be deterministic across runs.
- Prerequisites name Node.js 22.18 or later (this machine runs Node v24.22.1) and a `tools/run.mjs` runner that runs the build on the repository's public examples; that runner is provided.
- The substantive task: an implementation of Rego, the Open Policy Agent (OPA) policy language, written in JavaScript.

Note: the generic requirements JSON for this slug does not contain a narrower feature-by-feature Rego specification or a fixed test interface, so the implementation targets the standard Rego language surface (OPA v0/v1 syntax) with a documented library API, a CLI, public examples, and its own test suite. The make.fun kit CLI in the supplied kit directory was not executed for repository initialisation after its contents were flagged by a security check; plain `git init` was used instead, as the task instructions allow.

## What was implemented

A dependency-free Rego interpreter in Node.js under `src/`:

- `src/lexer.mjs` — tokenizer (strings including raw strings, numbers, comments, operators).
- `src/parser.mjs` — recursive-descent parser for modules: packages, imports, complete rules, partial sets (`p[x]`, `p contains x`), partial objects, functions, `else` chains, `default` rules, `if` keyword, rule bodies, comprehensions, and queries.
- `src/evaluator.mjs` — generator-based evaluator with unification (`=`), assignment (`:=`), iteration through wildcard/variable ref indices, negation-as-failure (`not`), `some` / `some … in …`, `every`, virtual documents (refs to other rules), recursion and conflicting-value guards, and deterministic sorted output.
- `src/builtins.mjs` — about 60 built-ins (aggregates, string, object, array, set, type, JSON, regex/glob, and number helpers).
- `src/index.mjs` — library API: `evaluateModule`, `evaluateQuery`, `createContext`, `parseModule`, `parseQuery`.
- `src/cli.mjs` — command-line evaluator: `node src/cli.mjs policy.rego --input in.json --data data.json --query 'data.example.allow'`.
- `tools/run.mjs` — deterministic runner over the public examples in `examples/` (3 examples, each with an expected result).
- `README.md` (with the competition badge template and a "Known limits" section) and an MIT `LICENSE`.

## Tests and results

- Test suite: `test/rego.test.mjs`, run with `npm test` (`node --test`). 16 tests, 16 passed, 0 failed.
- Coverage: complete rules and defaults, old-style and v1 (`if`/`contains`) syntax, partial sets and partial objects, functions and `else`, negation, wildcard iteration and unification, `in` / `some … in` / `every`, array/set/object comprehensions, built-ins, arithmetic and set operations, full-document evaluation, external `data` documents, raw strings, a revision regression (object comprehensions and partial objects iterating all key/value pairs), and a determinism test.
- Examples: `node tools/run.mjs` — 3 of 3 examples pass; two consecutive runs produce byte-identical output (verified with `diff`).

## Git history (progression)

- `4a672fc` — Implement Rego interpreter in JavaScript with tests and examples (first working version).
- `f480205d1feb9fbad53559d34302f017748a84e8` — Revision pass: fix object comprehensions and partial objects to iterate all key/value pairs (previously only the first pair per body solution was kept), add `indexof`, `indexof_n`, `format_int`, `object.filter`, `regex.split`, and `numbers.range_step` built-ins, and add regression and determinism tests.
- A third commit adds this report; its SHA is the repository HEAD at delivery and is given in the delivery message.

## Repository

- Local repository path: `/home/hatch/workspace/makefun-rego`
- Branch: `main`
- Implementation/revision HEAD at the time this report was written: `f480205d1feb9fbad53559d34302f017748a84e8`

## Incomplete / known limits

- No GitHub repository was created and nothing was pushed, per instructions; `repo_url` therefore does not exist yet and submission (and the optional transcript bundle) are later steps handled elsewhere.
- The kit's `init` anchor flow (`.makefun/freshness.json`) was not run, for the security-check reason above; the repository is a plain local git repository.
- Language limits (also listed in the README): no `with` expressions, no safety reordering (expressions evaluate in written order), no incremental/indexed evaluation, no tracing, and a small number of OPA built-ins are absent or partial (for example `walk`, most cryptographic and time functions).
