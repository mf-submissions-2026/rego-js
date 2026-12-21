// Generator-based evaluator with unification and negation-as-failure.
import { RegoSet, isSet, deepEqual, compareValues, toJS, typeName } from './values.mjs';
import { BUILTINS, isBuiltin } from './builtins.mjs';
import { parseModule, parseQuery } from './parser.mjs';

let UID = 1;
const UNDEF = Symbol('undef');

export class EvalError extends Error {}

class Context {
  constructor(modules, input, data) {
    this.modules = modules; // parsed modules
    this.input = input;
    this.data = data ?? {};
    this.ruleIndex = new Map(); // "example.allow" -> {pkg, name, rules:[...]}
    for (const mod of modules) {
      for (const rule of mod.rules) {
        const key = [...mod.package, rule.name].join('.');
        if (!this.ruleIndex.has(key)) this.ruleIndex.set(key, []);
        this.ruleIndex.get(key).push({ mod, rule });
      }
    }
    this.depth = 0;
    this.active = new Map(); // recursion guard key -> count
  }
}

function cloneEnv(env) { return new Map(env); }
function freshName(base) { return `$${base}$${UID++}`; }

// ---------- term evaluation: yields [value, env] ----------
function* evalTerm(node, env, ctx) {
  switch (node.type) {
    case 'scalar': yield [node.value, env]; return;
    case 'wildcard': yield [undefined, env]; return; // marker handled by callers where needed
    case 'var': {
      if (node.name === 'input') { yield [ctx.input, env]; return; }
      if (node.name === 'data') { yield [ctx.data, env]; return; }
      if (env.has(node.name)) { yield [env.get(node.name), env]; return; }
      // Bare name referring to a rule (same-package reference in Rego):
      // fall back to a unique rule whose full path ends with this name.
      {
        const matches = [...ctx.ruleIndex.keys()].filter((k) => k === node.name || k.endsWith(`.${node.name}`));
        if (matches.length === 1) {
          for (const [v, e2] of evalRuleByKey(matches[0], env, ctx)) yield [v, e2];
          return;
        }
      }
      return; // unbound -> undefined
    }
    case 'array': {
      yield* evalArrayElems(node.elems, 0, [], env, ctx); return;
    }
    case 'object': {
      yield* evalObjectPairs(node.pairs, 0, {}, env, ctx); return;
    }
    case 'set': {
      // Evaluate element generators in sequence, collecting a set.
      let acc = [new RegoSet(), env];
      // iterative expansion
      let states = [[new RegoSet(), env]];
      for (const el of node.elems) {
        const next = [];
        for (const [setAcc, e1] of states) {
          for (const [v, e2] of evalTerm(el, e1, ctx)) {
            const s2 = new RegoSet([...setAcc.elems]); s2.add(v); next.push([s2, e2]);
          }
        }
        states = next;
        if (!states.length) return;
      }
      for (const s of states) yield s;
      void acc; return;
    }
    case 'ref': yield* evalRef(node, env, ctx); return;
    case 'call': yield* evalCall(node, env, ctx); return;
    case 'infix': yield* evalInfixAsValue(node, env, ctx); return;
    case 'unary': {
      for (const [v, e2] of evalTerm(node.expr, env, ctx)) {
        if (node.op === '-') yield [-v, e2];
        else if (node.op === 'not') yield [!v, e2];
      }
      return;
    }
    case 'array_comp': {
      const out = [];
      for (const e2 of evalBody(node.body, cloneEnv(env), ctx)) {
        for (const [v] of evalTerm(node.term, e2, ctx)) out.push(v);
      }
      yield [out, env]; return;
    }
    case 'set_comp': {
      const out = new RegoSet();
      for (const e2 of evalBody(node.body, cloneEnv(env), ctx)) {
        for (const [v] of evalTerm(node.term, e2, ctx)) out.add(v);
      }
      yield [out, env]; return;
    }
    case 'object_comp': {
      const out = {};
      for (const e2 of evalBody(node.body, cloneEnv(env), ctx)) {
        for (const [k, e3] of evalTerm(node.key, e2, ctx)) {
          for (const [v] of evalTerm(node.value, e3, ctx)) {
            if (k !== undefined) out[String(k)] = v;
          }
        }
      }
      yield [out, env]; return;
    }
    default: throw new EvalError(`Cannot evaluate node type ${node.type}`);
  }
}

function* evalArrayElems(elems, i, acc, env, ctx) {
  if (i === elems.length) { yield [acc, env]; return; }
  for (const [v, e2] of evalTerm(elems[i], env, ctx)) {
    yield* evalArrayElems(elems, i + 1, [...acc, v], e2, ctx);
  }
}
function* evalObjectPairs(pairs, i, acc, env, ctx) {
  if (i === pairs.length) { yield [acc, env]; return; }
  const [kn, vn] = pairs[i];
  for (const [k, e2] of evalTerm(kn, env, ctx)) {
    for (const [v, e3] of evalTerm(vn, e2, ctx)) {
      yield* evalObjectPairs(pairs, i + 1, { ...acc, [String(k)]: v }, e3, ctx);
    }
  }
}

// Resolve a ref head to a base value plus the path consumed by rule lookup.
function* evalRef(node, env, ctx) {
  // Special forms: input..., data.<pkg>.<rule>...
  const head = node.head;
  if (head.type === 'var' && (head.name === 'input' || head.name === 'data')) {
    // Try virtual document (rule) resolution for data refs whose static path matches a rule.
    if (head.name === 'data') {
      const staticParts = [];
      for (const p of node.parts) {
        if (p.type === 'scalar' && typeof p.value === 'string') staticParts.push(p.value);
        else break;
      }
      // Longest rule path match.
      for (let len = staticParts.length; len > 0; len--) {
        const key = staticParts.slice(0, len).join('.');
        if (ctx.ruleIndex.has(key)) {
          const rest = node.parts.slice(len);
          for (const [rv, e2] of evalRuleByKey(key, env, ctx)) {
            if (rv === UNDEF) return;
            yield* applyRefParts(rv, rest, 0, e2, ctx);
          }
          return;
        }
      }
    }
    const base = head.name === 'input' ? ctx.input : ctx.data;
    yield* applyRefParts(base, node.parts, 0, env, ctx);
    return;
  }
  // General ref: evaluate head, then apply parts.
  for (const [base, e2] of evalTerm(head, env, ctx)) {
    yield* applyRefParts(base, node.parts, 0, e2, ctx);
  }
}

function* applyRefParts(base, parts, i, env, ctx) {
  if (base === undefined) return;
  if (i === parts.length) { yield [base, env]; return; }
  const part = parts[i];
  // Wildcard / unbound var index: iterate.
  if (part.type === 'wildcard' || (part.type === 'var' && !env.has(part.name) && part.name !== 'input' && part.name !== 'data')) {
    for (const [k, v] of iterate(base)) {
      const e2 = cloneEnv(env);
      if (part.type === 'var') e2.set(part.name, k);
      yield* applyRefParts(v, parts, i + 1, e2, ctx);
    }
    return;
  }
  for (const [idx, e2] of evalTerm(part, env, ctx)) {
    const v = indexValue(base, idx);
    if (v === undefined && !hasIndex(base, idx)) continue;
    yield* applyRefParts(v, parts, i + 1, e2, ctx);
  }
}

function iterate(coll) {
  const out = [];
  if (Array.isArray(coll)) coll.forEach((v, i) => out.push([i, v]));
  else if (isSet(coll)) coll.elems.forEach((v) => out.push([v, v]));
  else if (coll && typeof coll === 'object') Object.keys(coll).sort().forEach((k) => out.push([k, coll[k]]));
  return out;
}
function indexValue(base, idx) {
  if (Array.isArray(base)) return base[idx];
  if (isSet(base)) return base.has(idx) ? idx : undefined;
  if (base && typeof base === 'object') return base[String(idx)];
  if (typeof base === 'string' && typeof idx === 'number') return base[idx];
  return undefined;
}
function hasIndex(base, idx) {
  if (Array.isArray(base)) return idx in base;
  if (base && typeof base === 'object' && !isSet(base)) return String(idx) in base;
  return false;
}

// ---------- calls ----------
function* evalCall(node, env, ctx) {
  // Evaluate arguments (cross product).
  let states = [[[], env]];
  for (const arg of node.args) {
    const next = [];
    for (const [vals, e1] of states) {
      for (const [v, e2] of evalTerm(arg, e1, ctx)) next.push([[...vals, v], e2]);
    }
    states = next;
    if (!states.length) return;
  }
  for (const [vals, e2] of states) {
    if (isBuiltin(node.name)) {
      const fn = BUILTINS[node.name];
      let r;
      try { r = fn(...vals); } catch { r = undefined; }
      if (r !== undefined) yield [r, e2];
      continue;
    }
    // User-defined function: find rule with args matching name in any package.
    const matches = [];
    for (const [key, entries] of ctx.ruleIndex) {
      if (key === node.name || key.endsWith(`.${node.name}`)) {
        for (const en of entries) if (en.rule.args) matches.push(en);
      }
    }
    for (const { rule } of matches) {
      yield* callFunction(rule, vals, e2, ctx);
    }
  }
}

function* callFunction(rule, argVals, env, ctx) {
  if (ctx.depth > 1000) throw new EvalError('Evaluation depth exceeded (possible recursion)');
  const local = new Map();
  local.set('input', ctx.input); // not used directly; input is special-cased
  // Bind parameters via unification against arg values.
  let states = [local];
  rule.args.forEach((param, i) => {
    const next = [];
    for (const st of states) {
      for (const e2 of unifyValue(param, argVals[i], st, ctx)) next.push(e2);
    }
    states = next;
  });
  ctx.depth++;
  try {
    for (const st of states) {
      let produced = false;
      const chain = [rule, ...(rule.else || [])];
      for (const r of chain) {
        produced = false;
        const bodyEnvList = r.body ? [...evalBody(r.body, cloneEnv(st), ctx)] : [cloneEnv(st)];
        for (const be of bodyEnvList) {
          if (r.value) {
            for (const [v] of evalTerm(r.value, be, ctx)) { yield [v, env]; produced = true; }
          } else { yield [true, env]; produced = true; }
        }
        if (produced) break;
      }
    }
  } finally { ctx.depth--; }
}

// Unify a pattern term with a concrete value; yields envs.
function* unifyValue(pattern, value, env, ctx) {
  if (pattern.type === 'var') {
    if (env.has(pattern.name)) { if (deepEqual(env.get(pattern.name), value)) yield env; return; }
    const e2 = cloneEnv(env); e2.set(pattern.name, value); yield e2; return;
  }
  if (pattern.type === 'wildcard') { yield env; return; }
  // Otherwise evaluate pattern and compare.
  for (const [v, e2] of evalTerm(pattern, env, ctx)) if (deepEqual(v, value)) yield e2;
}

// ---------- infix as a value (comparisons/arithmetic return bool/number) ----------
function* evalInfixAsValue(node, env, ctx) {
  if (node.op === '=' || node.op === ':=') {
    for (const e2 of unify(node.left, node.right, env, ctx, node.op === ':=')) yield [true, e2];
    return;
  }
  if (node.op === 'in' || node.op === 'in2') {
    for (const e2 of evalMembership(node, env, ctx)) yield [true, e2];
    return;
  }
  // Arithmetic / comparison: evaluate both sides.
  for (const [l, e2] of evalTerm(node.left, env, ctx)) {
    for (const [r, e3] of evalTerm(node.right, e2, ctx)) {
      const res = applyOperator(node.op, l, r);
      if (res !== UNDEF) yield [res, e3];
    }
  }
}

function applyOperator(op, l, r) {
  switch (op) {
    case '==': return deepEqual(l, r);
    case '!=': return !deepEqual(l, r);
    case '<': return compareValues(l, r) < 0;
    case '<=': return compareValues(l, r) <= 0;
    case '>': return compareValues(l, r) > 0;
    case '>=': return compareValues(l, r) >= 0;
    case '+':
      if (typeof l === 'number' && typeof r === 'number') return l + r;
      if (isSet(l) && isSet(r)) { const s = new RegoSet([...l.elems]); for (const e of r.elems) s.add(e); return s; }
      return UNDEF;
    case '-':
      if (typeof l === 'number' && typeof r === 'number') return l - r;
      if (isSet(l) && isSet(r)) return new RegoSet([...l.elems].filter((e) => !r.has(e)));
      return UNDEF;
    case '*': return typeof l === 'number' && typeof r === 'number' ? l * r : UNDEF;
    case '/': return typeof l === 'number' && typeof r === 'number' && r !== 0 ? l / r : UNDEF;
    case '%': return typeof l === 'number' && typeof r === 'number' && r !== 0 ? l % r : UNDEF;
    default: return UNDEF;
  }
}

function* evalMembership(node, env, ctx) {
  if (node.op === 'in') {
    // member in collection; member may be unbound var -> iterate
    for (const [coll, e1] of evalTerm(node.right, env, ctx)) {
      if (node.left.type === 'var' && !e1.has(node.left.name)) {
        for (const [k, v] of iterate(coll)) {
          void k;
          const e2 = cloneEnv(e1); e2.set(node.left.name, v); yield e2;
        }
      } else if (node.left.type === 'wildcard') {
        for (const [,] of iterate(coll)) yield e1;
      } else {
        for (const [m, e2] of evalTerm(node.left, e1, ctx)) {
          if (containsValue(coll, m)) yield e2;
        }
      }
    }
    return;
  }
  // in2: key, value in collection
  for (const [coll, e1] of evalTerm(node.right, env, ctx)) {
    for (const [k, v] of iterate(coll)) {
      let states = [e1];
      const bindOne = (term, val, st) => {
        if (term.type === 'var') {
          if (st.has(term.name)) return deepEqual(st.get(term.name), val) ? [st] : [];
          const e2 = cloneEnv(st); e2.set(term.name, val); return [e2];
        }
        if (term.type === 'wildcard') return [st];
        const out = [];
        for (const [tv, e2] of evalTerm(term, st, ctx)) if (deepEqual(tv, val)) out.push(e2);
        return out;
      };
      for (const st of states) states = bindOne(node.left, k, st);
      let states2 = [];
      for (const st of states) states2 = states2.concat(bindOne(node.mid, v, st));
      for (const st of states2) yield st;
    }
  }
}

function containsValue(coll, m) {
  if (Array.isArray(coll)) return coll.some((e) => deepEqual(e, m));
  if (isSet(coll)) return coll.has(m);
  if (coll && typeof coll === 'object') return Object.values(coll).some((e) => deepEqual(e, m));
  if (typeof coll === 'string' && typeof m === 'string') return coll.includes(m);
  return false;
}

// ---------- unification ----------
function* unify(a, b, env, ctx, assign = false) {
  // Assignment: RHS evaluated, LHS var bound (or checked).
  if (assign) {
    for (const [v, e2] of evalTerm(b, env, ctx)) {
      if (a.type === 'var') {
        if (e2.has(a.name)) { if (deepEqual(e2.get(a.name), v)) yield e2; }
        else { const e3 = cloneEnv(e2); e3.set(a.name, v); yield e3; }
      } else if (a.type === 'wildcard') yield e2;
      else for (const e3 of unifyValue(a, v, e2, ctx)) yield e3;
    }
    return;
  }
  // One side unbound var.
  if (a.type === 'var' && !env.has(a.name) && a.name !== 'input' && a.name !== 'data') {
    for (const [v, e2] of evalTerm(b, env, ctx)) { const e3 = cloneEnv(e2); e3.set(a.name, v); yield e3; }
    return;
  }
  if (b.type === 'var' && !env.has(b.name) && b.name !== 'input' && b.name !== 'data') {
    for (const [v, e2] of evalTerm(a, env, ctx)) { const e3 = cloneEnv(e2); e3.set(b.name, v); yield e3; }
    return;
  }
  if (a.type === 'wildcard' || b.type === 'wildcard') {
    // Evaluate the other side to force iteration bindings.
    const other = a.type === 'wildcard' ? b : a;
    for (const [, e2] of evalTerm(other, env, ctx)) yield e2;
    return;
  }
  // Composite literals: unify elementwise.
  if (a.type === 'array' && b.type === 'array' && a.elems.length === b.elems.length) {
    let states = [env];
    for (let i = 0; i < a.elems.length; i++) {
      const next = [];
      for (const st of states) for (const e2 of unify(a.elems[i], b.elems[i], st, ctx)) next.push(e2);
      states = next;
    }
    for (const st of states) yield st;
    return;
  }
  // General: evaluate both and compare.
  for (const [va, e2] of evalTerm(a, env, ctx)) {
    for (const [vb, e3] of evalTerm(b, e2, ctx)) {
      if (deepEqual(va, vb)) yield e3;
    }
  }
}

// ---------- body / statements ----------
export function* evalBody(stmts, env, ctx) {
  if (!stmts || stmts.length === 0) { yield env; return; }
  const [first, ...rest] = stmts;
  for (const e2 of evalStatement(first, env, ctx)) {
    yield* evalBody(rest, e2, ctx);
  }
}

function* evalStatement(stmt, env, ctx) {
  switch (stmt.type) {
    case 'some': {
      // Declaration only: introduce fresh unbound names (no-op in this env model).
      yield env; return;
    }
    case 'some_in': {
      const domainStmt = { type: 'expr', expr: { type: 'infix', op: stmt.vars.length > 1 ? 'in2' : 'in', left: { type: 'var', name: stmt.vars[0] }, ...(stmt.vars.length > 1 ? { mid: { type: 'var', name: stmt.vars[1] } } : {}), right: stmt.domain } };
      yield* evalStatement(domainStmt, env, ctx); return;
    }
    case 'every': {
      // Collect domain values first.
      let ok = true;
      const domains = [];
      for (const [coll] of evalTerm(stmt.domain, cloneEnv(env), ctx)) domains.push(coll);
      if (!domains.length) return; // domain undefined -> every is undefined
      for (const coll of domains) {
        for (const [k, v] of iterate(coll)) {
          const local = cloneEnv(env);
          if (stmt.vars.length === 1) local.set(stmt.vars[0], v);
          else { local.set(stmt.vars[0], k); local.set(stmt.vars[1], v); }
          let any = false;
          for (const _ of evalBody(stmt.body, local, ctx)) { any = true; break; }
          if (!any) { ok = false; break; }
        }
        if (!ok) break;
      }
      if (ok) yield env;
      return;
    }
    case 'not': {
      let any = false;
      for (const _ of evalExprStatement(stmt.expr, cloneEnv(env), ctx)) { any = true; break; }
      if (!any) yield env;
      return;
    }
    case 'expr': yield* evalExprStatement(stmt.expr, env, ctx); return;
    default: throw new EvalError(`Unknown statement ${stmt.type}`);
  }
}

function* evalExprStatement(expr, env, ctx) {
  if (expr.type === 'infix' && (expr.op === '=' || expr.op === ':=')) {
    for (const e2 of unify(expr.left, expr.right, env, ctx, expr.op === ':=')) yield e2;
    return;
  }
  if (expr.type === 'infix' && (expr.op === 'in' || expr.op === 'in2')) {
    for (const e2 of evalMembership(expr, env, ctx)) yield e2;
    return;
  }
  if (expr.type === 'infix' && ['==', '!=', '<', '<=', '>', '>='].includes(expr.op)) {
    for (const [v, e2] of evalTerm(expr, env, ctx)) if (v === true) yield e2;
    return;
  }
  // Plain term/call/arithmetic statement: succeeds when defined and not false.
  for (const [v, e2] of evalTerm(expr, env, ctx)) {
    if (v !== false && v !== undefined) yield e2;
  }
}

// ---------- rules ----------
function* evalRuleByKey(key, env, ctx) {
  const entries = ctx.ruleIndex.get(key);
  if (!entries) return;
  const guardKey = key;
  const count = (ctx.active.get(guardKey) || 0);
  if (count > 50) return; // break unbounded recursion
  ctx.active.set(guardKey, count + 1);
  try {
    // Defaults
    const defaults = entries.filter((e) => e.rule.default);
    const normal = entries.filter((e) => !e.rule.default);
    const isFunction = normal.length && normal[0].rule.args;
    if (isFunction) return; // functions are not documents
    const isPartialSet = normal.length && normal[0].rule.key && !normal[0].rule.value;
    const isPartialObject = normal.length && normal[0].rule.key && normal[0].rule.value;
    let result = UNDEF;
    if (isPartialSet) {
      const set = new RegoSet();
      for (const { rule } of normal) {
        for (const chainRule of [rule]) {
          for (const be of chainRule.body ? evalBody(chainRule.body, new Map(), ctx) : [new Map()]) {
            for (const [kv] of evalTerm(chainRule.key, be, ctx)) set.add(kv);
          }
        }
      }
      if (set.size) result = set;
    } else if (isPartialObject) {
      const obj = {};
      let any = false;
      for (const { rule } of normal) {
        for (const be of rule.body ? evalBody(rule.body, new Map(), ctx) : [new Map()]) {
          for (const [k, e2] of evalTerm(rule.key, be, ctx)) {
            for (const [v] of evalTerm(rule.value, e2, ctx)) {
              if (k !== undefined) { obj[String(k)] = v; any = true; }
            }
          }
        }
      }
      if (any) result = obj;
    } else {
      // Complete rules, with else chains.
      outer: for (const { rule } of normal) {
        const chain = [rule, ...(rule.else || [])];
        for (const r of chain) {
          let found = UNDEF;
          for (const be of r.body ? evalBody(r.body, new Map(), ctx) : [new Map()]) {
            if (r.value) {
              for (const [v] of evalTerm(r.value, be, ctx)) { found = v; break; }
            } else found = true;
            if (found !== UNDEF) break;
          }
          if (found !== UNDEF) {
            if (result !== UNDEF && !deepEqual(result, found)) throw new EvalError(`Complete rule '${key}' produced conflicting values`);
            result = found;
            break outer;
          }
        }
      }
    }
    if (result === UNDEF && defaults.length) {
      const d = defaults[0].rule;
      if (d.value) {
        for (const [v] of evalTerm(d.value, new Map(), ctx)) { result = v; break; }
      } else result = true;
    }
    if (result !== UNDEF) yield [result, env];
  } finally {
    ctx.active.set(guardKey, count);
  }
}

// ---------- public API ----------
export function createContext(sources, { input, data } = {}) {
  const mods = (Array.isArray(sources) ? sources : [sources]).map((s) => (typeof s === 'string' ? parseModule(s) : s));
  return new Context(mods, input, data);
}

export function evaluateQuery(querySrc, { input, data, modules = [] } = {}) {
  const ctx = createContext(modules, { input, data });
  const body = typeof querySrc === 'string' ? parseQuery(querySrc) : querySrc;
  const results = [];
  for (const env of evalBody(body, new Map(), ctx)) {
    const bindings = {};
    for (const [k, v] of env) if (!k.startsWith('$')) bindings[k] = toJS(v);
    results.push(bindings);
  }
  return results;
}

export function evaluateModule(source, { input, data, query } = {}) {
  const ctx = createContext([source], { input, data });
  if (query) {
    const body = parseQuery(query);
    const out = [];
    for (const env of evalBody(body, new Map(), ctx)) {
      const bindings = {};
      for (const [k, v] of env) if (!k.startsWith('$')) bindings[k] = toJS(v);
      out.push(bindings);
    }
    // If the query is a single ref term, return its values directly.
    if (body.length === 1 && body[0].type === 'expr') {
      const vals = [];
      for (const [v] of evalTerm(body[0].expr, new Map(), ctx)) vals.push(toJS(v));
      return vals;
    }
    return out;
  }
  // No query: evaluate every rule in the module and build the document.
  const mod = ctx.modules[0];
  const doc = {};
  const names = [...new Set(mod.rules.filter((r) => !r.args).map((r) => r.name))];
  for (const name of names) {
    const key = [...mod.package, name].join('.');
    for (const [v] of evalRuleByKey(key, new Map(), ctx)) {
      // place into doc at package path
      let cur = doc;
      for (const p of mod.package) { cur[p] = cur[p] || {}; cur = cur[p]; }
      cur[name] = toJS(v);
    }
  }
  return doc;
}

export { parseModule, parseQuery, toJS, typeName };
