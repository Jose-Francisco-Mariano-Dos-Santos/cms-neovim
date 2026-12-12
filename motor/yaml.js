// Subconjunto de YAML suficiente para frontmatter e arquivos de dados.
// Suporta: mapas, listas, listas de mapas, [a, b] e {a: 1} em linha,
// strings com ou sem aspas, números, true/false/null, blocos | e >, comentários #.
// Erros trazem o número da linha (o /admin mostra como diagnóstico).

export class YAMLError extends Error {
  constructor(msg, line) { super(`yaml, linha ${line}: ${msg}`); this.line = line; }
}

const KEY = /^("[^"]*"|'[^']*'|[^\s#'"\[{\-][^:]*?|-[^\s:][^:]*?)\s*:(?=\s|$)/;

export function parseYAML(src, lineOffset = 0) {
  const raw = String(src).replace(/\t/g, '  ').split(/\r?\n/);
  let i = 0;
  const ind = s => s.match(/^ */)[0].length;
  const blank = s => /^\s*(#.*)?$/.test(s);
  const skip = () => { while (i < raw.length && blank(raw[i])) i++; };
  const fail = msg => { throw new YAMLError(msg, i + 1 + lineOffset); };
  const isItem = t => t === '-' || t.startsWith('- ');

  function block(min) {
    skip();
    if (i >= raw.length || ind(raw[i]) < min) return null;
    return isItem(raw[i].trim()) ? list(ind(raw[i])) : map(ind(raw[i]));
  }

  function list(n) {
    const out = [];
    for (;;) {
      skip();
      if (i >= raw.length || ind(raw[i]) !== n || !isItem(raw[i].trim())) break;
      const rest = raw[i].trim().slice(1).trimStart();
      if (!rest) { i++; out.push(block(n + 1)); continue; }
      if (KEY.test(rest)) { raw[i] = ' '.repeat(n + 2) + rest; out.push(map(n + 2)); continue; }
      i++; out.push(scalar(stripComment(rest)));
    }
    return out;
  }

  function map(n) {
    const out = {};
    for (;;) {
      skip();
      if (i >= raw.length) break;
      const k = ind(raw[i]);
      if (k < n) break;
      if (k > n) fail('indentação inesperada');
      const t = raw[i].trim();
      if (isItem(t)) break;
      const m = t.match(KEY);
      if (!m) fail(`esperado "chave: valor", veio "${t}"`);
      const key = unquote(m[1].trim());
      const v = stripComment(t.slice(m[0].length)).trim();
      i++;
      if (/^[|>][-+]?$/.test(v)) out[key] = blockScalar(n, v[0]);
      else if (v === '') {
        skip();
        out[key] = i < raw.length && ind(raw[i]) === n && isItem(raw[i].trim()) ? list(n) : block(n + 1);
      } else out[key] = scalar(v);
    }
    return out;
  }

  function blockScalar(n, style) {
    const lines = [];
    while (i < raw.length && (raw[i].trim() === '' || ind(raw[i]) > n)) lines.push(raw[i++]);
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const cut = Math.min(...lines.filter(l => l.trim()).map(ind));
    const body = lines.map(l => l.slice(cut));
    if (style === '|') return body.join('\n');
    return body.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ').replace(/\n\n/g, '\n');
  }

  function scalar(v) {
    if (v[0] === '[') return splitTop(inner(v, ']')).map(scalar);
    if (v[0] === '{') {
      const o = {};
      for (const part of splitTop(inner(v, '}'))) {
        const m = part.match(KEY);
        if (!m) fail(`par inválido em {…}: "${part}"`);
        o[unquote(m[1].trim())] = scalar(part.slice(m[0].length).trim());
      }
      return o;
    }
    if (v[0] === '"' || v[0] === "'") {
      if (v[v.length - 1] !== v[0] || v.length < 2) fail('aspas não fechadas');
      return unquote(v);
    }
    if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
    if (/^(null|~)$/.test(v)) return null;
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }

  function inner(v, close) {
    if (v[v.length - 1] !== close) fail(`faltou fechar com "${close}"`);
    return v.slice(1, -1);
  }

  const root = block(0);
  skip();
  if (i < raw.length) fail('conteúdo fora da estrutura');
  return root ?? {};
}

function unquote(s) {
  if (s[0] === '"' && s.endsWith('"')) return s.slice(1, -1).replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1');
  if (s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function stripComment(s) {
  let q = null;
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '#' && (j === 0 || s[j - 1] === ' ')) return s.slice(0, j);
  }
  return s;
}

function splitTop(s) {
  const out = []; let depth = 0, q = null, cur = '';
  for (const c of s) {
    if (q) { if (c === q) q = null; cur += c; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
