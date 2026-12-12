// Destaque de sintaxe por linha, com estado (comentários e strings de várias linhas).
// Classes: kw palavra-chave, st string, nu número, cm comentário, fn função, ty tipo/embutido,
// op operador, pr propriedade/chave, va variável, ad/rm linhas de diff.

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const words = s => new Set(s.split(' '));

const LANGS = {
  python: {
    kw: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'),
    ty: words('True False None int float str list dict set tuple bool len range print open self super isinstance enumerate zip map filter sorted min max sum abs input type object Exception ValueError'),
    line: '#', triple: true, str: `"'`,
  },
  js: {
    kw: words('async await break case catch class const continue default delete do else export extends finally for from function if import in instanceof let new of return static switch this throw try typeof var void while yield'),
    ty: words('true false null undefined NaN Infinity console document window Math JSON Object Array String Number Promise Map Set Error'),
    line: '//', block: ['/*', '*/'], str: '"\'`',
  },
  lua: {
    kw: words('and break do else elseif end for function goto if in local not or repeat return then until while'),
    ty: words('true false nil vim require pairs ipairs print table string math type tostring tonumber'),
    line: '--', block: ['--[[', ']]'], str: `"'`,
  },
  c: {
    kw: words('auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while class namespace public private protected template typename using new delete virtual override try catch throw constexpr nullptr'),
    ty: words('void char short int long float double signed unsigned bool size_t uint8_t uint32_t int32_t int64_t FILE std string vector true false NULL printf scanf malloc free main'),
    line: '//', block: ['/*', '*/'], str: `"'`, pre: true,
  },
  bash: {
    kw: words('if then else elif fi for while until do done case esac in function return local export source exit set'),
    ty: words('echo cd ls cat grep sed awk git sudo apt python3 node npm make cp mv rm mkdir curl ssh systemctl'),
    line: '#', str: `"'`, vars: true,
  },
  json: { kw: words(''), ty: words('true false null'), str: '"', keys: true },
  yaml: { yaml: true },
  diff: { diff: true },
};
const ALIAS = { py: 'python', javascript: 'js', ts: 'js', typescript: 'js', mjs: 'js', cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', sh: 'bash', shell: 'bash', zsh: 'bash', yml: 'yaml' };

export function langOf(name) {
  const n = String(name || '').toLowerCase();
  return LANGS[n] ? n : ALIAS[n] && LANGS[ALIAS[n]] ? ALIAS[n] : null;
}

const span = (c, t) => `<span class="${c}">${esc(t)}</span>`;

// Devolve { html, state }. state carrega o fim esperado de um comentário/string aberto.
export function highlightLine(lang, line, state = null) {
  const L = LANGS[langOf(lang)];
  if (!L) return { html: esc(line), state: null };
  if (L.diff) {
    const c = line[0] === '+' ? 'ad' : line[0] === '-' ? 'rm' : line.startsWith('@@') ? 'ty' : '';
    return { html: c ? span(c, line) : esc(line), state: null };
  }
  if (L.yaml) return { html: yamlLine(line), state: null };

  let out = '', i = 0;
  if (state) {
    const end = line.indexOf(state.close);
    if (end < 0) return { html: span(state.cls, line), state };
    out += span(state.cls, line.slice(0, end + state.close.length));
    i = end + state.close.length;
    state = null;
  }
  if (L.pre && /^\s*#/.test(line)) return { html: span('kw', line), state: null };

  while (i < line.length) {
    const rest = line.slice(i);
    if (L.block && rest.startsWith(L.block[0])) {
      const end = rest.indexOf(L.block[1], L.block[0].length);
      if (end < 0) return { html: out + span('cm', rest), state: { close: L.block[1], cls: 'cm' } };
      out += span('cm', rest.slice(0, end + L.block[1].length)); i += end + L.block[1].length; continue;
    }
    if (L.line && rest.startsWith(L.line)) { out += span('cm', rest); break; }
    if (L.triple && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const q = rest.slice(0, 3), end = rest.indexOf(q, 3);
      if (end < 0) return { html: out + span('st', rest), state: { close: q, cls: 'st' } };
      out += span('st', rest.slice(0, end + 3)); i += end + 3; continue;
    }
    const c = line[i];
    if (L.str.includes(c)) {
      let j = i + 1;
      while (j < line.length && line[j] !== c) j += line[j] === '\\' ? 2 : 1;
      const s = line.slice(i, j + 1);
      const isKey = L.keys && /^\s*:/.test(line.slice(j + 1));
      out += span(isKey ? 'pr' : 'st', s); i = j + 1; continue;
    }
    if (L.vars && c === '$') {
      const m = rest.match(/^\$(\{[^}]*\}|\w+|.)/);
      out += span('va', m[0]); i += m[0].length; continue;
    }
    const num = rest.match(/^(0x[\da-f]+|\d+(\.\d+)?(e[+-]?\d+)?)\b/i);
    if (num && !/\w/.test(line[i - 1] || '')) { out += span('nu', num[0]); i += num[0].length; continue; }
    const id = rest.match(/^[A-Za-z_][\w]*/);
    if (id) {
      const w = id[0];
      const cls = L.kw.has(w) ? 'kw' : L.ty.has(w) ? 'ty' : /^\s*\(/.test(rest.slice(w.length)) ? 'fn' : '';
      out += cls ? span(cls, w) : esc(w); i += w.length; continue;
    }
    if ('=+-*/%<>!&|^~?:'.includes(c)) { out += span('op', c); i++; continue; }
    out += esc(c); i++;
  }
  return { html: out, state };
}

function yamlLine(line) {
  const m = line.match(/^(\s*)(- )?([^\s#:][^:]*?)(\s*:)(\s.*|$)/);
  if (/^\s*#/.test(line)) return span('cm', line);
  if (!m) {
    const it = line.match(/^(\s*)(- )(.*)$/);
    return it ? esc(it[1]) + span('op', it[2]) + yamlValue(it[3]) : esc(line);
  }
  return esc(m[1]) + (m[2] ? span('op', m[2]) : '') + span('pr', m[3]) + span('op', m[4]) + yamlValue(m[5]);
}

function yamlValue(v) {
  const cm = v.search(/\s#/);
  const val = cm >= 0 ? v.slice(0, cm) : v, tail = cm >= 0 ? span('cm', v.slice(cm)) : '';
  const t = val.trim();
  const cls = /^["']/.test(t) ? 'st' : /^-?\d+(\.\d+)?$/.test(t) ? 'nu' : /^(true|false|null)$/.test(t) ? 'ty' : /^[\[{|>]/.test(t) ? 'op' : 'st';
  return (t ? val.replace(t, () => span(cls, t)) : esc(val)) + tail;
}
