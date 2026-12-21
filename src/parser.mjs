// Recursive-descent parser for a practical subset of Rego (OPA v0/v1 syntax).
import { tokenize } from './lexer.mjs';

export class ParseError extends Error {}

const KEYWORDS = new Set(['package', 'import', 'default', 'else', 'not', 'some', 'every', 'in', 'as', 'with', 'true', 'false', 'null']);

class Parser {
  constructor(src) { this.toks = tokenize(src); this.pos = 0; }
  peek(k = 0) { return this.toks[Math.min(this.pos + k, this.toks.length - 1)]; }
  next() { return this.toks[this.pos++]; }
  atSep() { return this.peek().type === 'sep' || (this.peek().type === 'sym' && this.peek().value === ';'); }
  skipSeps() { while (this.atSep()) this.next(); }
  isSym(v, k = 0) { const t = this.peek(k); return t.type === 'sym' && t.value === v; }
  isIdent(v, k = 0) { const t = this.peek(k); return t.type === 'ident' && (v === undefined || t.value === v); }
  expectSym(v) { if (!this.isSym(v)) throw new ParseError(`Expected '${v}', got '${this.peek().value}' (line ${this.peek().line})`); this.next(); }
  expectIdent() { const t = this.peek(); if (t.type !== 'ident') throw new ParseError(`Expected identifier, got '${t.value}' (line ${t.line})`); this.next(); return t.value; }

  parseModule() {
    const mod = { type: 'module', package: [], imports: [], rules: [] };
    this.skipSeps();
    if (this.isIdent('package')) {
      this.next();
      mod.package = this.parseRefPath();
    }
    this.skipSeps();
    while (this.isIdent('import')) {
      this.next();
      // import rego.v1 / future.keywords.in / input.x as y : consume to end of statement
      const parts = [];
      while (!this.atSep() && this.peek().type !== 'eof') {
        const t = this.next();
        parts.push(t.value);
        if (this.isIdent('as')) { this.next(); this.expectIdent(); break; }
      }
      mod.imports.push(parts.join(''));
      this.skipSeps();
    }
    while (this.peek().type !== 'eof') {
      this.skipSeps();
      if (this.peek().type === 'eof') break;
      mod.rules.push(this.parseRule());
      this.skipSeps();
    }
    return mod;
  }

  parseRefPath() {
    const parts = [this.expectIdent()];
    while (this.isSym('.')) { this.next(); parts.push(this.expectIdent()); }
    return parts;
  }

  parseRule() {
    let isDefault = false;
    if (this.isIdent('default')) { this.next(); isDefault = true; }
    const rule = { type: 'rule', default: isDefault, else: [] };
    // Head: name, optional args (function), optional key [..], optional := / = value
    rule.name = this.expectIdent();
    if (this.isSym('(')) {
      this.next();
      rule.args = [];
      if (!this.isSym(')')) {
        for (;;) {
          rule.args.push(this.parseExpr());
          if (this.isSym(',')) { this.next(); continue; }
          break;
        }
      }
      this.expectSym(')');
    }
    if (this.isIdent('contains')) {
      this.next();
      rule.key = this.parseExpr();
    } else if (this.isSym('[')) {
      this.next();
      rule.key = this.parseExpr();
      this.expectSym(']');
    }
    if (this.isSym(':=') || this.isSym('=')) {
      this.next();
      rule.value = this.parseExpr();
    }
    if (this.isIdent('if')) this.next();
    if (this.isSym('{')) {
      this.next();
      rule.body = this.parseBody();
      this.expectSym('}');
    } else {
      rule.body = null; // e.g. `p := 1` with no body, or `default p := 1`
    }
    // else chain
    let cur = rule;
    for (;;) {
      const save = this.pos;
      this.skipSeps();
      if (!this.isIdent('else')) { this.pos = save; break; }
      this.next();
      const e = { type: 'rule', name: rule.name, args: rule.args, else: [] };
      if (this.isSym(':=') || this.isSym('=')) { this.next(); e.value = this.parseExpr(); }
      if (this.isIdent('if')) this.next();
      if (this.isSym('{')) { this.next(); e.body = this.parseBody(); this.expectSym('}'); }
      else e.body = null;
      cur.else.push(e);
      cur = e;
    }
    return rule;
  }

  // Parse a rule/query body: a list of statements, stopping at '}' or eof.
  parseBody() {
    const stmts = [];
    this.skipSeps();
    while (!this.isSym('}') && !this.isSym(']') && this.peek().type !== 'eof') {
      stmts.push(this.parseStatement());
      this.skipSeps();
    }
    return stmts;
  }

  parseStatement() {
    if (this.isIdent('some')) {
      this.next();
      // some x / some x, y / some x in xs / some k, v in xs
      const vars = [this.expectIdent()];
      let domain = null;
      if (this.isSym(',')) {
        // could be `some a, b` (declarations) or `some k, v in xs`
        // Look ahead: if pattern is ident , ident in -> domain form; else declaration list.
        if (this.peek(1).type === 'ident' && this.peek(2).type === 'ident' && this.peek(2).value === 'in') {
          this.next(); vars.push(this.expectIdent());
        } else {
          while (this.isSym(',')) { this.next(); vars.push(this.expectIdent()); }
          return { type: 'some', vars };
        }
      }
      if (this.isIdent('in')) { this.next(); domain = this.parseExpr(); return { type: 'some_in', vars, domain }; }
      return { type: 'some', vars };
    }
    if (this.isIdent('every')) {
      this.next();
      const vars = [this.expectIdent()];
      if (this.isSym(',')) { this.next(); vars.push(this.expectIdent()); }
      if (!this.isIdent('in')) throw new ParseError(`Expected 'in' in every (line ${this.peek().line})`);
      this.next();
      const domain = this.parseExpr();
      this.expectSym('{');
      const body = this.parseBody();
      this.expectSym('}');
      return { type: 'every', vars, domain, body };
    }
    if (this.isIdent('not')) {
      this.next();
      const expr = this.parseExpr();
      return { type: 'not', expr };
    }
    const expr = this.parseExpr();
    return { type: 'expr', expr };
  }

  parseExpr() { return this.parseIn(); }

  parseIn() {
    let left = this.parseCompare();
    // `x in xs`, `k, v in xs`
    if (this.isIdent('in')) {
      this.next();
      const right = this.parseCompare();
      return { type: 'infix', op: 'in', left, right };
    }
    if (this.isSym(',')) {
      // membership with key,value: left , second in coll
      // Only treat as `in` if a following `in` exists after the second term.
      const save = this.pos;
      this.next();
      const second = this.parseCompare();
      if (this.isIdent('in')) {
        this.next();
        const right = this.parseCompare();
        return { type: 'infix', op: 'in2', left, mid: second, right };
      }
      this.pos = save;
    }
    return left;
  }

  parseCompare() {
    let left = this.parseAdd();
    for (;;) {
      const t = this.peek();
      if (t.type === 'sym' && ['==', '!=', '<', '<=', '>', '>=', '=', ':='].includes(t.value)) {
        this.next();
        const right = this.parseAdd();
        left = { type: 'infix', op: t.value, left, right };
        continue;
      }
      break;
    }
    return left;
  }

  parseAdd() {
    let left = this.parseMul();
    for (;;) {
      if (this.isSym('+') || this.isSym('-')) {
        const op = this.next().value;
        const right = this.parseMul();
        left = { type: 'infix', op, left, right };
        continue;
      }
      break;
    }
    return left;
  }

  parseMul() {
    let left = this.parseUnary();
    for (;;) {
      if (this.isSym('*') || this.isSym('/') || this.isSym('%')) {
        const op = this.next().value;
        const right = this.parseUnary();
        left = { type: 'infix', op, left, right };
        continue;
      }
      break;
    }
    return left;
  }

  parseUnary() {
    if (this.isSym('-')) { this.next(); return { type: 'unary', op: '-', expr: this.parseUnary() }; }
    if (this.isIdent('not')) { this.next(); return { type: 'unary', op: 'not', expr: this.parseUnary() }; }
    return this.parsePostfix();
  }

  parsePostfix() {
    let term = this.parsePrimary();
    for (;;) {
      if (this.isSym('.')) {
        this.next();
        const name = this.expectIdent();
        term = makeRef(term, { type: 'scalar', value: name });
        continue;
      }
      if (this.isSym('[')) {
        this.next();
        const idx = this.parseExpr();
        this.expectSym(']');
        term = makeRef(term, idx);
        continue;
      }
      if (this.isSym('(') && term.type === 'var') {
        // plain call f(...)
        this.next();
        const args = [];
        if (!this.isSym(')')) {
          for (;;) { args.push(this.parseExpr()); if (this.isSym(',')) { this.next(); continue; } break; }
        }
        this.expectSym(')');
        term = { type: 'call', name: term.name, args };
        continue;
      }
      if (this.isSym('(') && term.type === 'ref') {
        // namespaced call e.g. object.get(...)
        this.next();
        const args = [];
        if (!this.isSym(')')) {
          for (;;) { args.push(this.parseExpr()); if (this.isSym(',')) { this.next(); continue; } break; }
        }
        this.expectSym(')');
        term = { type: 'call', name: refToName(term), args };
        continue;
      }
      break;
    }
    return term;
  }

  parsePrimary() {
    const t = this.peek();
    if (t.type === 'number') { this.next(); return { type: 'scalar', value: t.value }; }
    if (t.type === 'string') { this.next(); return { type: 'scalar', value: t.value }; }
    if (t.type === 'ident') {
      if (t.value === 'true') { this.next(); return { type: 'scalar', value: true }; }
      if (t.value === 'false') { this.next(); return { type: 'scalar', value: false }; }
      if (t.value === 'null') { this.next(); return { type: 'scalar', value: null }; }
      if (t.value === '_') { this.next(); return { type: 'wildcard' }; }
      this.next();
      return { type: 'var', name: t.value };
    }
    if (this.isSym('(')) {
      this.next();
      const e = this.parseExpr();
      this.expectSym(')');
      return e;
    }
    if (this.isSym('[')) {
      this.next();
      const elems = [];
      let comp = null;
      if (!this.isSym(']')) {
        const first = this.parseExpr();
        if (this.isSym('|')) {
          this.next();
          const body = this.parseBody();
          comp = { type: 'array_comp', term: first, body };
        } else {
          elems.push(first);
          while (this.isSym(',')) { this.next(); if (this.isSym(']')) break; elems.push(this.parseExpr()); }
        }
      }
      this.expectSym(']');
      if (comp) return comp;
      return { type: 'array', elems };
    }
    if (this.isSym('{')) {
      this.next();
      // object literal, set literal, object/set comprehension
      if (this.isSym('}')) { this.next(); return { type: 'object', pairs: [] }; }
      const first = this.parseExpr();
      if (this.isSym(':')) {
        this.next();
        const v = this.parseExpr();
        if (this.isSym('|')) {
          this.next();
          const body = this.parseBody();
          this.expectSym('}');
          return { type: 'object_comp', key: first, value: v, body };
        }
        const pairs = [[first, v]];
        while (this.isSym(',')) { this.next(); if (this.isSym('}')) break; const k = this.parseExpr(); this.expectSym(':'); pairs.push([k, this.parseExpr()]); }
        this.expectSym('}');
        return { type: 'object', pairs };
      }
      if (this.isSym('|')) {
        this.next();
        const body = this.parseBody();
        this.expectSym('}');
        return { type: 'set_comp', term: first, body };
      }
      const elems = [first];
      while (this.isSym(',')) { this.next(); if (this.isSym('}')) break; elems.push(this.parseExpr()); }
      this.expectSym('}');
      return { type: 'set', elems };
    }
    throw new ParseError(`Unexpected token '${t.value}' (line ${t.line})`);
  }
}

function makeRef(head, index) {
  if (head.type === 'ref') return { type: 'ref', head: head.head, parts: [...head.parts, index] };
  return { type: 'ref', head, parts: [index] };
}
function refToName(ref) {
  const parts = [];
  if (ref.head.type === 'var') parts.push(ref.head.name);
  for (const p of ref.parts) if (p.type === 'scalar') parts.push(p.value);
  return parts.join('.');
}

export function parseModule(src) { return new Parser(src).parseModule(); }
export function parseQuery(src) {
  const p = new Parser(src);
  const body = [];
  p.skipSeps();
  while (p.peek().type !== 'eof') { body.push(p.parseStatement()); p.skipSeps(); }
  return body;
}
export function parseTerm(src) {
  const p = new Parser(src);
  return p.parseExpr();
}
export { KEYWORDS };
