// Lexer for Rego source.

const MULTI = [':=', '==', '!=', '<=', '>='];
const SINGLE = new Set('()[]{},;:.|+-*/%<>='.split(''));

export class LexError extends Error {}

export function tokenize(src) {
  const toks = [];
  let i = 0; let line = 1;
  const push = (type, value) => toks.push({ type, value, line });
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { push('sep', '\n'); line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '"') {
      let j = i + 1; let out = '';
      // Use JSON parsing for the quoted span.
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '"') { j++; break; }
        if (src[j] === '\n') throw new LexError(`Unterminated string at line ${line}`);
        j++;
      }
      const raw = src.slice(i, j);
      try { out = JSON.parse(raw); } catch { throw new LexError(`Bad string at line ${line}`); }
      push('string', out); i = j; continue;
    }
    if (c === '`') {
      const j = src.indexOf('`', i + 1);
      if (j < 0) throw new LexError(`Unterminated raw string at line ${line}`);
      push('string', src.slice(i + 1, j)); i = j + 1; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      if (/[eE]/.test(src[j] || '')) { j++; if (/[+-]/.test(src[j] || '')) j++; while (j < src.length && /[0-9]/.test(src[j])) j++; }
      push('number', Number(src.slice(i, j))); i = j; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      push('ident', src.slice(i, j)); i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (MULTI.includes(two)) { push('sym', two); i += 2; continue; }
    if (SINGLE.has(c)) { push('sym', c); i++; continue; }
    throw new LexError(`Unexpected character ${JSON.stringify(c)} at line ${line}`);
  }
  toks.push({ type: 'eof', value: '', line });
  return toks;
}
