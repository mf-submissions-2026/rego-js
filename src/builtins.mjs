// Built-in functions. Each returns a value, or undefined for "undefined".
import { RegoSet, isSet, deepEqual, compareValues, typeName, canonical } from './values.mjs';

function coll(v) {
  if (Array.isArray(v)) return v;
  if (isSet(v)) return [...v.elems];
  if (v && typeof v === 'object') return Object.values(v);
  return undefined;
}
function keysOf(v) {
  if (Array.isArray(v)) return v.map((_, i) => i);
  if (isSet(v)) return [...v.elems];
  if (v && typeof v === 'object') return Object.keys(v);
  return undefined;
}

export const BUILTINS = {
  count: (x) => { const c = coll(x); if (c) return c.length; if (typeof x === 'string') return [...x].length; if (x && typeof x === 'object') return Object.keys(x).length; return undefined; },
  sum: (x) => { const c = coll(x); return c ? c.reduce((a, b) => a + b, 0) : undefined; },
  product: (x) => { const c = coll(x); return c ? c.reduce((a, b) => a * b, 1) : undefined; },
  max: (x) => { const c = coll(x); if (!c || !c.length) return undefined; return c.reduce((a, b) => (compareValues(a, b) >= 0 ? a : b)); },
  min: (x) => { const c = coll(x); if (!c || !c.length) return undefined; return c.reduce((a, b) => (compareValues(a, b) <= 0 ? a : b)); },
  sort: (x) => {
    if (isSet(x)) return [...x.elems].sort(compareValues);
    if (Array.isArray(x)) return [...x].sort(compareValues);
    return undefined;
  },
  'sort_by': (fnPlaceholder, x) => BUILTINS.sort(x),
  abs: (x) => (typeof x === 'number' ? Math.abs(x) : undefined),
  ceil: (x) => Math.ceil(x),
  floor: (x) => Math.floor(x),
  round: (x) => Math.round(x),
  numbers_range: (a, b) => { const out = []; if (a <= b) for (let i = a; i <= b; i++) out.push(i); else for (let i = a; i >= b; i--) out.push(i); return out; },
  'numbers.range': (a, b) => BUILTINS.numbers_range(a, b),
  range: (a, b) => BUILTINS.numbers_range(a, b),
  keys: (x) => { const k = keysOf(x); return k ? new RegoSet(k) : undefined; },
  values: (x) => { const c = coll(x); return c ? new RegoSet(c) : undefined; },
  concat: (sep, arr) => (Array.isArray(arr) ? arr.join(sep) : undefined),
  join: (arr, sep) => (Array.isArray(arr) ? arr.join(sep) : undefined),
  contains: (s, sub) => (typeof s === 'string' ? s.includes(sub) : undefined),
  startswith: (s, p) => (typeof s === 'string' ? s.startsWith(p) : undefined),
  endswith: (s, p) => (typeof s === 'string' ? s.endsWith(p) : undefined),
  lower: (s) => (typeof s === 'string' ? s.toLowerCase() : undefined),
  upper: (s) => (typeof s === 'string' ? s.toUpperCase() : undefined),
  trim: (s, cut) => { if (typeof s !== 'string') return undefined; const set = new Set([...(cut ?? ' \t\n\r')]); let a = [...s]; while (a.length && set.has(a[0])) a.shift(); while (a.length && set.has(a[a.length - 1])) a.pop(); return a.join(''); },
  trim_prefix: (s, p) => (typeof s === 'string' && s.startsWith(p) ? s.slice(p.length) : s),
  trim_suffix: (s, p) => (typeof s === 'string' && s.endsWith(p) ? s.slice(0, -p.length) : s),
  split: (s, sep) => (typeof s === 'string' ? s.split(sep) : undefined),
  replace: (s, oldV, newV) => (typeof s === 'string' ? s.split(oldV).join(newV) : undefined),
  substring: (s, start, len) => { if (typeof s !== 'string') return undefined; return len < 0 ? s.slice(start) : s.slice(start, start + len); },
  sprintf: (fmt, args) => {
    if (typeof fmt !== 'string' || !Array.isArray(args)) return undefined;
    let i = 0;
    return fmt.replace(/%[%vdsqf]/g, (m) => {
      if (m === '%%') return '%';
      const v = args[i++];
      if (m === '%v') return typeof v === 'object' ? JSON.stringify(v) : String(v);
      if (m === '%d' || m === '%q') return m === '%q' ? JSON.stringify(v) : String(Math.trunc(v));
      return String(v);
    });
  },
  type_name: (x) => typeName(x),
  type_of: (x) => typeName(x),
  to_number: (x) => { const n = Number(x); return Number.isNaN(n) ? undefined : n; },
  is_number: (x) => typeof x === 'number',
  is_string: (x) => typeof x === 'string',
  is_boolean: (x) => typeof x === 'boolean',
  is_array: (x) => Array.isArray(x),
  is_set: (x) => isSet(x),
  is_object: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && !isSet(x),
  is_null: (x) => x === null,
  any: (x) => { const c = coll(x); return c ? c.some(Boolean) : undefined; },
  all: (x) => { const c = coll(x); return c ? c.every(Boolean) : undefined; },
  'object.get': (obj, key, def) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || isSet(obj)) return undefined;
    return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : def;
  },
  'object.keys': (x) => BUILTINS.keys(x),
  'object.remove': (obj, ks) => {
    if (!obj || typeof obj !== 'object') return undefined;
    const drop = new Set(isSet(ks) ? [...ks.elems].map(String) : (Array.isArray(ks) ? ks.map(String) : [String(ks)]));
    const out = {}; for (const k of Object.keys(obj)) if (!drop.has(k)) out[k] = obj[k]; return out;
  },
  'object.union': (a, b) => ({ ...a, ...b }),
  'array.concat': (a, b) => [...a, ...b],
  'array.slice': (a, i, j) => (Array.isArray(a) ? a.slice(i, j) : undefined),
  'array.reverse': (a) => (Array.isArray(a) ? [...a].reverse() : undefined),
  'set_diff': (a, b) => new RegoSet([...a.elems].filter((e) => !b.has(e))),
  intersection: (a, b) => {
    if (isSet(a) && isSet(b)) return new RegoSet([...a.elems].filter((e) => b.has(e)));
    if (Array.isArray(a) && Array.isArray(b)) return new RegoSet(a.filter((e) => b.some((x) => deepEqual(x, e))));
    return undefined;
  },
  union: (sets) => { const out = new RegoSet(); for (const s of coll(sets) || []) for (const e of coll(s) || []) out.add(e); return out; },
  walk: () => undefined,
  encode_json: (x) => JSON.stringify(x),
  'json.marshal': (x) => JSON.stringify(x),
  'json.unmarshal': (s) => { try { return JSON.parse(s); } catch { return undefined; } },
  'crypto.md5': () => undefined,
  regex_match: (pat, s) => { try { return new RegExp(pat).test(s); } catch { return undefined; } },
  'regex.match': (pat, s) => BUILTINS.regex_match(pat, s),
  glob_match: (pat, delims, s) => {
    const esc = pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(`^${esc}$`).test(s);
  },
  time_now_ns: () => Date.now() * 1e6,
  indexof: (s, sub) => (typeof s === 'string' ? s.indexOf(sub) : undefined),
  indexof_n: (s, sub) => { if (typeof s !== 'string') return undefined; const out = []; let i = s.indexOf(sub); while (i >= 0) { out.push(i); i = s.indexOf(sub, i + 1); } return out; },
  format_int: (n, base) => (typeof n === 'number' ? Math.trunc(n).toString(base) : undefined),
  'object.filter': (obj, ks) => {
    if (!obj || typeof obj !== 'object') return undefined;
    const keep = new Set(isSet(ks) ? [...ks.elems].map(String) : (Array.isArray(ks) ? ks.map(String) : [String(ks)]));
    const out = {}; for (const k of Object.keys(obj)) if (keep.has(k)) out[k] = obj[k]; return out;
  },
  'regex.split': (pat, s) => { try { return s.split(new RegExp(pat)); } catch { return undefined; } },
  'numbers.range_step': (a, b, step) => { const out = []; if (!step) return undefined; if (step > 0) for (let i = a; i <= b; i += step) out.push(i); else for (let i = a; i >= b; i += step) out.push(i); return out; },
};

export function isBuiltin(name) {
  return Object.prototype.hasOwnProperty.call(BUILTINS, name);
}
export { canonical };
