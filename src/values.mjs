// Value helpers: canonical encoding, deep equality, Rego sets.

export class RegoSet {
  constructor(elems = []) {
    this.elems = [];
    const seen = new Set();
    for (const e of elems) {
      const k = canonical(e);
      if (!seen.has(k)) { seen.add(k); this.elems.push(e); }
    }
  }
  has(v) { const k = canonical(v); return this.elems.some((e) => canonical(e) === k); }
  add(v) { if (!this.has(v)) this.elems.push(v); return this; }
  get size() { return this.elems.length; }
  [Symbol.iterator]() { return this.elems[Symbol.iterator](); }
}

export function isSet(v) { return v instanceof RegoSet; }

export function canonical(v) {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return `n:${v}`;
  if (typeof v === 'string') return `s:${JSON.stringify(v)}`;
  if (typeof v === 'boolean') return `b:${v}`;
  if (isSet(v)) {
    const parts = [...v.elems].map(canonical).sort();
    return `set:{${parts.join(',')}}`;
  }
  if (Array.isArray(v)) return `a:[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    const keys = Object.keys(v).sort();
    return `o:{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return String(v);
}

export function deepEqual(a, b) { return canonical(a) === canonical(b); }

export function toJS(v) {
  if (isSet(v)) {
    return [...v.elems].map(toJS).sort((x, y) => (canonical(x) < canonical(y) ? -1 : 1));
  }
  if (Array.isArray(v)) return v.map(toJS);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = toJS(v[k]);
    return out;
  }
  return v;
}

export function typeName(v) {
  if (v === null) return 'null';
  if (isSet(v)) return 'set';
  if (Array.isArray(v)) return 'array';
  return typeof v === 'object' ? 'object' : typeof v;
}

// Total ordering used by sort/min/max: numbers < strings < bools < null < arrays < objects < sets (OPA-like, simplified).
function rank(v) {
  if (v === null) return 3;
  if (typeof v === 'number') return 0;
  if (typeof v === 'string') return 1;
  if (typeof v === 'boolean') return 2;
  if (Array.isArray(v)) return 4;
  if (isSet(v)) return 6;
  return 5;
}
export function compareValues(a, b) {
  const ra = rank(a); const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === 'number') return a - b;
  if (typeof a === 'string') return a < b ? -1 : a > b ? 1 : 0;
  const ca = canonical(a); const cb = canonical(b);
  return ca < cb ? -1 : ca > cb ? 1 : 0;
}

export function truthy(v) { return v !== undefined && v !== false; }
