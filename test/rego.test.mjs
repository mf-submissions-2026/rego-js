import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateModule, evaluateQuery } from '../src/index.mjs';

test('complete rule with default and condition', () => {
  const src = `package ex
default allow := false
allow := true if { input.role == "admin" }`;
  assert.deepEqual(evaluateModule(src, { input: { role: 'admin' }, query: 'data.ex.allow' }), [true]);
  assert.deepEqual(evaluateModule(src, { input: { role: 'user' }, query: 'data.ex.allow' }), [false]);
});

test('old-style rule without if / := value form', () => {
  const src = `package ex
p = 42 { true }
q { input.x > 1 }`;
  assert.deepEqual(evaluateModule(src, { input: { x: 2 }, query: 'data.ex.p' }), [42]);
  assert.deepEqual(evaluateModule(src, { input: { x: 2 }, query: 'data.ex.q' }), [true]);
  assert.deepEqual(evaluateModule(src, { input: { x: 0 }, query: 'data.ex.q' }), []);
});

test('partial set with contains', () => {
  const src = `package ex
deny contains m if { input.n < 0; m := "neg" }
deny contains m if { input.n == 0; m := "zero" }`;
  assert.deepEqual(evaluateModule(src, { input: { n: 0 }, query: 'data.ex.deny' }), [['zero']]);
});

test('partial object', () => {
  const src = `package ex
scores[k] := v if { some k, v in input.m }`;
  assert.deepEqual(evaluateModule(src, { input: { m: { a: 1, b: 2 } }, query: 'data.ex.scores' }), [{ a: 1, b: 2 }]);
});

test('functions and else', () => {
  const src = `package ex
grade(x) := "pass" if { x >= 50 } else := "fail" if { true }
result := grade(input.score)`;
  assert.deepEqual(evaluateModule(src, { input: { score: 80 }, query: 'data.ex.result' }), ['pass']);
  assert.deepEqual(evaluateModule(src, { input: { score: 10 }, query: 'data.ex.result' }), ['fail']);
});

test('negation as failure', () => {
  const src = `package ex
allow if { not banned }
banned if { input.user == "eve" }`;
  assert.deepEqual(evaluateModule(src, { input: { user: 'amy' }, query: 'data.ex.allow' }), [true]);
  assert.deepEqual(evaluateModule(src, { input: { user: 'eve' }, query: 'data.ex.allow' }), []);
});

test('iteration over array with wildcard ref and unification', () => {
  const out = evaluateQuery('x := input.items[_]; x > 1', { input: { items: [0, 2, 3] } });
  assert.deepEqual(out.map((o) => o.x).sort(), [2, 3]);
});

test('membership in, some-in, every', () => {
  const src = `package ex
has_admin if { "admin" in input.roles }
all_adults if { every p in input.people { p.age >= 18 } }
some_adult if { some p in input.people; p.age >= 18 }`;
  const input = { roles: ['admin'], people: [{ age: 20 }, { age: 30 }] };
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.has_admin' }), [true]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.all_adults' }), [true]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.some_adult' }), [true]);
});

test('comprehensions', () => {
  const src = `package ex
doubled := [y | some x in input.nums; y := x * 2]
big := {x | some x in input.nums; x > 1}
by_id := {p.id: p | some p in input.people}`;
  const input = { nums: [1, 2, 3], people: [{ id: 'a', v: 1 }] };
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.doubled' }), [[2, 4, 6]]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.big' }), [[2, 3]]);
  const byId = evaluateModule(src, { input, query: 'data.ex.by_id' });
  assert.equal(byId[0].a.v, 1);
});

test('builtins', () => {
  const src = `package ex
n := count(input.items)
total := sum(input.items)
names := concat(",", sort(input.names))
greeting := sprintf("hi %v", ["there"])
first := object.get(input.cfg, "missing", "fallback")`;
  const input = { items: [1, 2, 3], names: ['b', 'a'], cfg: {} };
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.n' }), [3]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.total' }), [6]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.names' }), ['a,b']);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.greeting' }), ['hi there']);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.first' }), ['fallback']);
});

test('arithmetic, comparison, set operations', () => {
  const src = `package ex
r := (input.a + input.b) * 2`;
  // set union via infix on sets is not literal syntax; use query instead
  assert.deepEqual(evaluateModule(src, { input: { a: 2, b: 3 }, query: 'data.ex.r' }), [10]);
  const out = evaluateQuery('x := {1,2} + {2,3}', {});
  assert.deepEqual(out[0].x, [1, 2, 3]);
});

test('full document evaluation without query', () => {
  const src = `package ex.sub
p := 1
q := p + 1`;
  const doc = evaluateModule(src, {});
  assert.equal(doc.ex.sub.p, 1);
  assert.equal(doc.ex.sub.q, 2);
});

test('data documents are visible through data refs', () => {
  const src = `package ex
limit := data.config.max
ok if { input.n <= data.config.max }`;
  const data = { config: { max: 5 } };
  assert.deepEqual(evaluateModule(src, { input: { n: 3 }, data, query: 'data.ex.limit' }), [5]);
  assert.deepEqual(evaluateModule(src, { input: { n: 9 }, data, query: 'data.ex.ok' }), []);
});

test('revision: object comprehension and partial object iterate all key/value pairs', () => {
  const src = `package ex
m := {k: v * 10 | some k, v in input.scores}
picked := object.filter(input.cfg, {"a", "c"})
idx := indexof("hello world", "world")
stepped := numbers.range_step(0, 6, 2)`;
  const input = { scores: { a: 1, b: 2 }, cfg: { a: 1, b: 2, c: 3 } };
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.m' }), [{ a: 10, b: 20 }]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.picked' }), [{ a: 1, c: 3 }]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.idx' }), [6]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.stepped' }), [[0, 2, 4, 6]]);
});

test('revision: evaluation is deterministic across runs', () => {
  const src = `package ex
s := {x | some x in input.items}
o := {k: v | some k, v in input.m}`;
  const input = { items: [3, 1, 2, 2], m: { b: 2, a: 1 } };
  const first = evaluateModule(src, { input, query: 'data.ex.s' });
  const second = evaluateModule(src, { input, query: 'data.ex.s' });
  assert.deepEqual(first, second);
  assert.deepEqual(first, [[1, 2, 3]]);
  assert.deepEqual(evaluateModule(src, { input, query: 'data.ex.o' }), [{ a: 1, b: 2 }]);
});

test('string builtins and raw strings', () => {
  const src = 'package ex\ns := lower("ABC")\nt := `raw\\ntext`';
  assert.deepEqual(evaluateModule(src, { query: 'data.ex.s' }), ['abc']);
  assert.deepEqual(evaluateModule(src, { query: 'data.ex.t' }), ['raw\\ntext']);
});
