// Markdown + frontmatter → HTML no estilo buffer do Neovim.
// Cada linha do arquivo vira uma linha numerada (o número é o da linha no arquivo,
// então #L12 e os erros do /admin batem com o que está escrito).
// Roda igual no Node (build) e no navegador (prévia do /admin): sem dependências.

import { parseYAML } from './yaml.js';
import { highlightLine, langOf } from './realce.js';
import { validar } from './tipos.js';

const MSG = {
  pt: {
    linhas: 'linhas', baixar: 'baixar', naoAchou: 'não encontrado', semTitulo: 'sem título',
    linkQuebrado: t => `link quebrado: [[${t}]] não existe`,
    ancoraQuebrada: (t, h) => `[[${t}]] não tem o título "#${h}"`,
    arquivoFalta: t => `arquivo não encontrado: ${t}`,
    dadosFalta: t => `dados não encontrados: ${t}`,
    gravacaoFalta: t => `gravação não encontrada: gravacoes/${t}.json`,
    pastaFalta: t => `pasta sem páginas: ${t}`,
    urlBloqueada: u => `link bloqueado (esquema inseguro): ${u}`,
    semFechar: 'bloco de código sem ``` de fechamento',
    comentarioSemFechar: 'comentário <!-- sem --> de fechamento',
    privadoSemFechar: 'nota privada %% sem %% de fechamento',
    varFalta: v => `variável {{${v}}} não definida`,
    notaFalta: id => `nota de rodapé [^${id}] sem definição`,
    tipoDesconhecido: (t, ok) => `tipo "${t}" não existe (use: ${ok.join(', ')})`,
    faltaCampo: (c, t) => `campo obrigatório "${c}" faltando (tipo ${t})`,
    campoInvalido: (c, d) => `campo "${c}" deveria ser ${d.tipo}${d.valores ? ': ' + d.valores.join(' | ') : ''}`,
    campoExtra: (c, t) => `campo "${c}" não é usado pelo tipo ${t}`,
    callout: { I: 'info', H: 'dica', W: 'aviso', E: 'erro', Q: 'citação' },
    cols: { titulo: 'nome', resumo: 'resumo', stack: 'stack', status: 'status', data: 'data', tags: 'tags', tipo: 'tipo' },
  },
  en: {
    linhas: 'lines', baixar: 'download', naoAchou: 'not found', semTitulo: 'untitled',
    linkQuebrado: t => `broken link: [[${t}]] does not exist`,
    ancoraQuebrada: (t, h) => `[[${t}]] has no heading "#${h}"`,
    arquivoFalta: t => `file not found: ${t}`,
    dadosFalta: t => `data not found: ${t}`,
    gravacaoFalta: t => `recording not found: gravacoes/${t}.json`,
    pastaFalta: t => `folder has no pages: ${t}`,
    urlBloqueada: u => `blocked link (unsafe scheme): ${u}`,
    semFechar: 'code block missing closing ```',
    comentarioSemFechar: 'comment <!-- missing closing -->',
    privadoSemFechar: 'private note %% missing closing %%',
    varFalta: v => `variable {{${v}}} is not defined`,
    notaFalta: id => `footnote [^${id}] has no definition`,
    tipoDesconhecido: (t, ok) => `type "${t}" does not exist (use: ${ok.join(', ')})`,
    faltaCampo: (c, t) => `required field "${c}" missing (type ${t})`,
    campoInvalido: (c, d) => `field "${c}" should be ${d.tipo}${d.valores ? ': ' + d.valores.join(' | ') : ''}`,
    campoExtra: (c, t) => `field "${c}" is not used by type ${t}`,
    callout: { I: 'info', H: 'tip', W: 'warning', E: 'error', Q: 'quote' },
    cols: { titulo: 'name', resumo: 'summary', stack: 'stack', status: 'status', data: 'date', tags: 'tags', tipo: 'type' },
  },
};

const CALLOUT = {
  info: 'I', nota: 'I', note: 'I', todo: 'I', abstract: 'I', resumo: 'I',
  dica: 'H', tip: 'H', hint: 'H', sucesso: 'H', success: 'H', ok: 'H',
  aviso: 'W', warning: 'W', atencao: 'W', cuidado: 'W', caution: 'W', question: 'W', pergunta: 'W',
  erro: 'E', error: 'E', perigo: 'E', danger: 'E', bug: 'E', falha: 'E',
  citacao: 'Q', quote: 'Q', exemplo: 'Q', example: 'Q',
};
const IMG = /\.(png|jpe?g|gif|webp|avif|svg)$/i, VIDEO = /\.(mp4|webm|ogv)$/i, AUDIO = /\.(mp3|ogg|wav|m4a|flac)$/i;

export const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slugify(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'secao';
}

// Texto visível de um trecho de markdown (larguras de tabela, busca, contagem de palavras).
export function plain(s) {
  return String(s)
    .replace(/%%.*?%%/g, '').replace(/<!--.*?-->/g, '').replace(/<\/?kbd>/g, '')
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(`+)(.*?)\1/g, '$2')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/(\*\*|__|~~|==)(?=\S)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)(.+?)\*(?!\w)/g, '$1$2');
}

export function splitFrontmatter(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  if (lines[0] !== '---') return { lines, meta: {}, fim: 0, erro: null };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { lines, meta: {}, fim: 0, erro: { line: 1, msg: 'frontmatter sem --- de fechamento' } };
  try {
    const meta = parseYAML(lines.slice(1, end).join('\n'), 1);
    return { lines, meta: meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}, fim: end + 1, erro: null };
  } catch (e) {
    return { lines, meta: {}, fim: end + 1, erro: { line: e.line ?? 1, msg: e.message } };
  }
}

// Títulos de um arquivo, sem renderizar (o build usa para validar [[pagina#titulo]]).
export function headings(src) {
  const { lines, fim } = splitFrontmatter(src);
  const out = [], seen = {};
  let fence = null;
  for (let i = fim; i < lines.length; i++) {
    const f = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (f) { fence = fence ? (lines[i].trim().startsWith(fence) ? null : fence) : f[1]; continue; }
    if (fence) continue;
    const m = lines[i].match(/^(#{1,6})\s+(.*?)\s*$/);
    if (!m) continue;
    const text = plain(m[2].split(' :: ')[0]).trim();
    let id = slugify(text);
    if (seen[id]) id += '-' + seen[id]++; else seen[id] = 1;
    out.push({ level: m[1].length, text, id, line: i + 1 });
  }
  return out;
}

export function render(src, ctx = {}) {
  const C = {
    lang: 'pt', resolve: () => null, arquivo: () => null, dados: () => null, gravacao: () => null,
    pasta: () => [], signs: {}, vars: {}, diagnosticos: true, frontmatter: 'fold', ...ctx,
  };
  const M = MSG[C.lang] ?? MSG.pt;
  const { lines: L, meta, fim, erro } = splitFrontmatter(src);
  const diags = [], links = [], tags = new Set(Array.isArray(meta.tags) ? meta.tags.map(String) : []);
  const toc = headings(src), text = [], footDefs = new Set(), footRefs = [];
  const diag = (line, sev, msg) => diags.push({ line, sev, msg });
  const out = [];

  if (erro) diag(erro.line, 'E', erro.msg);
  if (fim) {
    const at = campo => { const k = L.slice(1, fim - 1).findIndex(l => l.startsWith(campo + ':')); return k < 0 ? 1 : k + 2; };
    for (const v of validar(meta, M)) diag(at(v.campo), v.sev, v.msg);
  }
  {
    let fence = false;
    const refs = [];
    for (let i = fim; i < L.length; i++) {
      if (/^\s*(`{3,}|~{3,})/.test(L[i])) { fence = !fence; continue; }
      if (fence) continue;
      const f = L[i].match(/^\[\^([^\]]+)\]:/);
      if (f) footDefs.add(f[1]);
      for (const m of L[i].replace(/`[^`]*`/g, '').matchAll(/\[\^([^\]\s]+)\](?!:)/g)) refs.push([m[1], i + 1]);
    }
    for (const [id, n] of refs) if (!footDefs.has(id)) diag(n, 'W', M.notaFalta(id));
  }

  // ---------- linha ----------
  function line(n, html, o = {}) {
    const d = diags.filter(x => x.line === n);
    const sev = d.length ? ['E', 'W', 'I', 'H'].find(s => d.some(x => x.sev === s)) : null;
    const git = C.signs[n];
    const sg = sev ? `<span class="sg d${sev}">${sev}</span>`
      : o.sign ? `<span class="sg d${o.sign}">${o.sign === 'Q' ? '▍' : o.sign}</span>`
      : git ? `<span class="sg g${git}">${git === 'd' ? '▁' : '┃'}</span>` : '<span class="sg"></span>';
    const dv = C.diagnosticos && d.length ? d.map(x => `<span class="dg d${x.sev}">■ ${esc(x.msg)}</span>`).join('') : '';
    const tag = o.tag ?? 'div';
    return `<${tag} class="ln${o.cls ? ' ' + o.cls : ''}${git ? ' gs' + git : ''}" id="L${n}"${o.attrs ?? ''}>${sg}`
      + `<a class="nr" href="#L${n}" tabindex="-1" aria-hidden="true">${n}</a>`
      + `<span class="tx"${o.txAttrs ?? ''}>${html}${o.vt ?? ''}${dv}</span></${tag}>`;
  }
  const vline = (html, cls = '') => `<div class="ln vl${cls ? ' ' + cls : ''}" aria-hidden="true"><span class="sg"></span><span class="nr"></span><span class="tx">${html}</span></div>`;
  const foldText = (k, t) => `<span class="fo-c">+--${String(k).padStart(3, ' ')} ${M.linhas}: ${t}</span>`;

  // ---------- inline ----------
  function inline(s, n) {
    const toks = [];
    const put = h => `\u0001${toks.push(h) - 1}\u0002`;
    s = s.replace(/\{\{(\w+)\}\}/g, (m, v) => {
      if (C.vars[v] == null) { diag(n, 'W', M.varFalta(v)); return m; }
      return String(C.vars[v]);
    });
    s = s.replace(/(`+)(.*?[^`])\1(?!`)/g, (_, b, code) => {
      const c = code.trim();
      return put(/^#[0-9a-f]{6}$|^#[0-9a-f]{3}$/i.test(c) ? swatch(c) + `<code>${esc(c)}</code>` : `<code>${esc(c)}</code>`);
    });
    s = s.replace(/%%.*?%%/g, '');
    s = s.replace(/<!--.*?-->/g, m => put(`<span class="cm">${esc(m)}</span>`));
    s = s.replace(/<kbd>(.*?)<\/kbd>/g, (_, k) => put(`<kbd>${esc(k)}</kbd>`));
    s = s.replace(/\[\^([^\]\s]+)\](?!:)/g, (_, id) => {
      footRefs.push({ id, n });
      return put(`<sup class="fr" id="fnref-${slugify(id)}"><a href="#fn-${slugify(id)}">[${esc(id)}]</a></sup>`);
    });
    s = s.replace(/!?\[\[([^\]]+)\]\]/g, (_, body) => put(wiki(body, n)));
    s = s.replace(/\\\|/g, '|');
    s = s.replace(/!?\[([^\]]+)\]\((:[^)]+|[^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, t, u, ti) => put(link(u.trim(), t, n, ti)));
    s = s.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, u) => put(link(u, u.replace(/^mailto:/, ''), n)));
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)\]'"])/g, (_, p, u) => p + put(link(u, u.replace(/^https?:\/\//, ''), n)));
    s = emphasis(esc(s));
    s = s.replace(/(^|[\s(])#([0-9a-fA-F]{6})\b/g, (_, p, h) => p + swatch('#' + h) + `<span class="hex">#${h}</span>`);
    s = s.replace(/(^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu, (_, p, t) => {
      tags.add(t);
      return p + `<a class="tag" href="${esc(C.tagUrl ? C.tagUrl(t) : '#tag-' + slugify(t))}">#${esc(t)}</a>`;
    });
    for (let k = 0; k < 4 && s.includes('\u0001'); k++) s = s.replace(/\u0001(\d+)\u0002/g, (_, j) => toks[j]);
    return s;
  }

  function emphasis(s) {
    return s
      .replace(/\*\*(?=\S)(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__(?=\S)(.+?)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w*])\*(?=\S)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w])_(?=\S)(.+?)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~(?=\S)(.+?)~~/g, '<del>$1</del>')
      .replace(/==(?=\S)(.+?)==/g, '<mark>$1</mark>');
  }

  const swatch = c => `<span class="sw" style="background:${esc(c)}" aria-hidden="true"></span>`;

  function safeUrl(u, n) {
    const scheme = u.match(/^([a-z][a-z0-9+.-]*):/i);
    if (scheme && !/^(https?|mailto|tel)$/i.test(scheme[1])) { diag(n, 'W', M.urlBloqueada(u)); return null; }
    return u;
  }

  function wiki(body, n) {
    const [ref, alias] = body.replace(/\\\|/g, '|').split('|');
    const [target, head] = ref.split('#');
    const label = alias?.trim();
    if (!target.trim()) {
      const h = toc.find(x => x.id === slugify(head));
      if (!h) diag(n, 'W', M.ancoraQuebrada('#' + head, head));
      return `<a class="il" href="#${esc(slugify(head))}">${emphasis(esc(label || head))}</a>`;
    }
    const pg = C.resolve(target.trim(), { lang: C.lang });
    if (!pg) {
      diag(n, 'E', M.linkQuebrado(target.trim()));
      return `<a class="il broken" href="#L${n}">${emphasis(esc(label || target))}</a>`;
    }
    links.push({ target: pg.caminho ?? target.trim(), line: n });
    let url = pg.url;
    if (head) {
      const id = slugify(head);
      if (pg.headings && !pg.headings.some(h => h.id === id)) diag(n, 'W', M.ancoraQuebrada(target, head));
      url += '#' + id;
    }
    return `<a class="il" href="${esc(url)}">${emphasis(esc(label || pg.titulo || target))}</a>`;
  }

  function link(u, t, n, title) {
    const label = emphasis(esc(t));
    const ti = title ? ` title="${esc(title)}"` : '';
    if (u.startsWith(':')) {
      const e = u.match(/^:e\s+(.+)$/);
      const pg = e && C.resolve(e[1].trim(), { lang: C.lang });
      return `<a class="cmd" href="${esc(pg ? pg.url : '#')}" data-cmd="${esc(u)}"${ti}>${label}</a>`;
    }
    if (!/^[a-z][a-z0-9+.-]*:|^\/|^#/i.test(u) && /\.md(#|$)/.test(u)) {
      return wiki(u.replace(/\.md(?=#|$)/, '') + '|' + t, n);
    }
    const ok = safeUrl(u, n);
    if (!ok) return `<span class="broken">${label}</span>`;
    const cls = /^https?:/i.test(u) ? 'ext' : /^mailto:/i.test(u) ? 'mail' : 'il';
    const rel = cls === 'ext' ? ' rel="noopener"' : '';
    return `<a class="${cls}" href="${esc(ok)}"${rel}${ti}>${label}</a>`;
  }

  // ---------- tabelas com bordas ┌─┬─┐ ----------
  function cells(row) {
    const parts = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/);
    return parts.map(c => c.trim());
  }
  function boxRows(head, rows, align, n0) {
    const ncol = head.length;
    const w = Array.from({ length: ncol }, (_, j) => Math.max(3, ...[head, ...rows].map(r => [...plain(r[j] ?? '').replace(/\\\|/g, '|')].length)));
    const pad = (html, raw, j) => {
      const gap = w[j] - [...plain(raw).replace(/\\\|/g, '|')].length;
      const a = align[j];
      const l = a === 'r' ? gap : a === 'c' ? gap >> 1 : 0;
      return ' '.repeat(l) + html + ' '.repeat(gap - l);
    };
    const rowHtml = (r, th, n) => '<span class="bx">│</span> ' + w.map((_, j) =>
      `<span class="${th ? 'th' : 'td'}" role="${th ? 'columnheader' : 'cell'}">${pad(inline(r[j] ?? '', n), r[j] ?? '', j)}</span>`
    ).join(' <span class="bx">│</span> ') + ' <span class="bx">│</span>';
    const rule = (a, b, c) => `<span class="bx">${a}${w.map(x => '─'.repeat(x + 2)).join(b)}${c}</span>`;
    return { rowHtml, rule };
  }

  function dadosTable(alvo, opt, n) {
    const d = C.dados(alvo);
    if (!d) { diag(n, 'E', M.dadosFalta(alvo)); return null; }
    const itens = Array.isArray(d) ? d : d.itens ?? [];
    const campos = opt ? opt.split(',').map(s => s.trim()) : d.campos ?? Object.keys(itens[0] ?? {}).filter(k => !/_en$/.test(k));
    const nomes = campos.map((c, j) => d.colunas?.[C.lang]?.[(d.campos ?? campos).indexOf(c)] ?? d.colunas?.[C.lang]?.[j] ?? c);
    const val = (it, c) => { const v = it[`${c}_${C.lang}`] ?? it[c]; return Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v); };
    return { head: nomes, rows: itens.map(it => campos.map(c => val(it, c))) };
  }

  function pastaTable(pasta, opt, n) {
    const pgs = C.pasta(pasta, { lang: C.lang }) ?? [];
    if (!pgs.length) { diag(n, 'W', M.pastaFalta(pasta)); return null; }
    const campos = opt ? opt.split(',').map(s => s.trim()) : ['titulo', 'resumo'];
    const val = (p, c) => {
      const v = c === 'titulo' ? `[[${p.caminho}|${p.titulo}]]` : p.meta?.[c] ?? p[c];
      return Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v);
    };
    pgs.forEach(p => links.push({ target: p.caminho, line: n }));
    return { head: campos.map(c => M.cols[c] ?? c), rows: pgs.map(p => campos.map(c => val(p, c))) };
  }

  function virtualTable(t, n) {
    const { rowHtml, rule } = boxRows(t.head, t.rows, [], n);
    return `<div class="vtbl" role="table">${[
      rule('┌', '┬', '┐'),
      `<span role="row">${rowHtml(t.head, true, n)}</span>`,
      rule('├', '┼', '┤'),
      ...t.rows.map(r => `<span role="row">${rowHtml(r, false, n)}</span>`),
      rule('└', '┴', '┘'),
    ].join('\n')}</div>`;
  }

  // ---------- embeds ![[...]] e ![](...) ----------
  function embed(alvo, opt, n, alt) {
    const nome = alvo.split('/').pop();
    if (/\/$/.test(alvo)) {
      const t = pastaTable(alvo, opt, n);
      return t ? virtualTable(t, n) : `<span class="broken">${esc(alvo)}</span>`;
    }
    if (/\.ya?ml$/i.test(alvo)) {
      const t = dadosTable(alvo, opt, n);
      return t ? virtualTable(t, n) : `<span class="broken">${esc(alvo)}</span>`;
    }
    const remoto = /^https?:\/\//i.test(alvo);
    if (IMG.test(alvo) || VIDEO.test(alvo) || AUDIO.test(alvo) || /\.[a-z0-9]{2,5}$/i.test(alvo) && !/\.md$/i.test(alvo)) {
      const f = remoto ? { url: alvo } : C.arquivo(alvo);
      if (!f) { diag(n, 'E', M.arquivoFalta(alvo)); return `<span class="broken">${esc(alvo)}</span>`; }
      const u = esc(f.url);
      const size = opt && /^\d+(x\d+)?$/.test(opt) ? opt.split('x') : null;
      const legenda = alt ?? (opt && !size ? opt : '');
      const dim = size ? ` width="${size[0]}"${size[1] ? ` height="${size[1]}"` : ''}` : '';
      const cap = legenda ? `<figcaption>${emphasis(esc(legenda))}</figcaption>` : '';
      if (IMG.test(alvo)) return `<figure class="win im"><span class="wt">${esc(nome)}</span><a href="${u}"><img src="${u}" alt="${esc(legenda)}" loading="lazy"${dim}></a>${cap}</figure>`;
      if (VIDEO.test(alvo)) return `<figure class="win im"><span class="wt">${esc(nome)}</span><video src="${u}" controls preload="metadata"${dim}></video>${cap}</figure>`;
      if (AUDIO.test(alvo)) return `<figure class="win au"><span class="wt">${esc(nome)}</span><audio src="${u}" controls preload="metadata"></audio>${cap}</figure>`;
      const ext = (alvo.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
      const kb = f.tamanho ? ` · ${f.tamanho > 1e6 ? (f.tamanho / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(f.tamanho / 1e3)) + ' KB'}` : '';
      return `<a class="win fl" href="${u}" download><span class="wt">${esc(ext)}</span><span class="fn">${esc(legenda || nome)}</span><span class="fm">${esc(ext)}${kb}</span><span class="dl">↓ ${M.baixar}</span></a>`;
    }
    const pg = C.resolve(alvo.replace(/\.md$/, ''), { lang: C.lang });
    if (!pg) { diag(n, 'E', M.linkQuebrado(alvo)); return `<span class="broken">${esc(alvo)}</span>`; }
    links.push({ target: pg.caminho ?? alvo, line: n });
    const m = pg.meta ?? {};
    const tg = [...(m.stack ?? []), ...(m.tags ?? [])].slice(0, 6).map(t => `<span class="k">${esc(t)}</span>`).join(' ');
    return `<a class="win card" href="${esc(pg.url)}"><span class="wt">${esc(m.tipo ?? 'pagina')}</span>`
      + `<span class="ct">${esc(pg.titulo)}</span>${m.resumo ? `<span class="cr">${esc(m.resumo)}</span>` : ''}${tg ? `<span class="cg">${tg}</span>` : ''}</a>`;
  }

  // ---------- gravação de terminal (versão estática; o JS anima) ----------
  function terminal(nome, n) {
    const g = C.gravacao(nome);
    if (!g) { diag(n, 'E', M.gravacaoFalta(nome)); return ''; }
    const ps = `<span class="tp">${esc(g.user ?? 'user')}:${esc(g.cwd ?? '~')}$</span> `;
    const rows = []; let cur = null;
    for (const [k, v] of g.steps ?? []) {
      if (k === '$') { cur = null; rows.push(ps + `<b>${esc(v)}</b>`); }
      else if (k === 'p') { cur = rows.push(esc(v)) - 1; }
      else if (k === 'i') { if (cur != null) { rows[cur] += `<span class="ti">${esc(v)}</span>`; cur = null; } else rows.push(`<span class="ti">${esc(v)}</span>`); }
      else if (k === 'c') { cur = null; rows.push(`<span class="cm">${esc(v)}</span>`); }
      else if (k === 'o') { cur = null; rows.push(esc(v)); }
    }
    rows.push(ps);
    return `<figure class="term" data-gravacao="${esc(nome)}"><figcaption class="wt">term://${esc(g.cwd ?? '~')}</figcaption><pre>${rows.join('\n')}</pre></figure>`;
  }

  // ---------- matriz com colchetes ⎡ ⎤ ----------
  function matriz(rows, nome) {
    const m = rows.map(r => r.trim().split(/[\s,;]+/).filter(Boolean));
    const nc = Math.max(...m.map(r => r.length));
    const w = Array.from({ length: nc }, (_, j) => Math.max(...m.map(r => (r[j] ?? '').length)));
    const R = m.length, mid = (R - 1) >> 1, pre = nome ? nome + ' = ' : '';
    return m.map((r, i) => {
      const [a, b] = R === 1 ? ['[', ']'] : i === 0 ? ['⎡', '⎤'] : i === R - 1 ? ['⎣', '⎦'] : ['⎢', '⎥'];
      const body = w.map((x, j) => `<span class="nu">${esc((r[j] ?? '0').padStart(x))}</span>`).join('  ');
      return `${i === mid ? `<span class="pr">${esc(pre)}</span>` : ' '.repeat(pre.length)}<span class="bx">${a}</span> ${body} <span class="bx">${b}</span>`;
    });
  }

  // ---------- frontmatter dobrado ----------
  if (fim && C.frontmatter !== 'hide') {
    const inner = [];
    for (let i = 1; i < fim - 1; i++) inner.push(line(i + 1, `<span class="code">${highlightLine('yaml', L[i]).html}</span>`, { cls: 'cb fm' }));
    inner.push(line(fim, '<span class="mk">---</span>', { cls: 'cb fm' }));
    out.push(`<details class="fold fmf"><summary>${line(1, foldText(fim, esc(meta.titulo ?? 'frontmatter')) + '<span class="fo-o"><span class="mk">---</span></span>', { tag: 'span', cls: 'cb fm' })}</summary>${inner.join('')}</details>`);
  }

  // ---------- corpo ----------
  let i = fim;
  while (i < L.length) {
    const s = L[i], n = i + 1, t = s.trim();

    // nota privada %% ... %% (nunca publicada)
    if (t.startsWith('%%')) {
      if (/^%%.*%%$/.test(t) && t.length >= 4) { i++; continue; }
      if (!t.slice(2).includes('%%')) {
        let j = i + 1;
        while (j < L.length && !L[j].includes('%%')) j++;
        if (j >= L.length) diag(n, 'W', M.privadoSemFechar);
        i = j + 1; continue;
      }
    }

    // comentário html (aparece como comentário do editor)
    if (t.startsWith('<!--') && !t.includes('-->')) {
      let j = i;
      while (j < L.length && !L[j].includes('-->')) j++;
      if (j >= L.length) { diag(n, 'W', M.comentarioSemFechar); j = L.length - 1; }
      for (let k = i; k <= j; k++) out.push(line(k + 1, `<span class="cm">${esc(L[k])}</span>`));
      i = j + 1; continue;
    }

    // bloco de código
    const f = s.match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*(.*)$/);
    if (f) {
      const fence = f[2], lang = f[3].toLowerCase(), arg = f[4].trim();
      let j = i + 1;
      while (j < L.length && !(L[j].trim().startsWith(fence) && /^[`~]+$/.test(L[j].trim()))) j++;
      if (j >= L.length) diag(n, 'W', M.semFechar);
      const body = L.slice(i + 1, j);
      const head = `<span class="mk">${esc(fence)}</span>${lang ? `<span class="lg">${esc(lang)}${arg ? ' ' + esc(arg) : ''}</span>` : ''}`;
      if (lang === 'term') {
        out.push(line(n, head, { cls: 'cb ch' }) + terminal(arg, n));
        body.forEach((b, k) => out.push(line(i + 2 + k, `<span class="code">${esc(b)}</span>`, { cls: 'cb' })));
      } else if (lang === 'matriz' || lang === 'matrix') {
        out.push(line(n, head, { cls: 'cb ch' }));
        const rows = body.filter(b => b.trim());
        const mm = rows.length ? matriz(rows, arg) : [];
        let r = 0;
        body.forEach((b, k) => out.push(line(i + 2 + k, b.trim() ? `<span class="code">${mm[r++]}</span>` : '', { cls: 'cb' })));
      } else {
        out.push(line(n, head, { cls: 'cb ch' }));
        let st = null;
        body.forEach((b, k) => {
          const h = langOf(lang) ? highlightLine(lang, b, st) : { html: esc(b), state: null };
          st = h.state;
          out.push(line(i + 2 + k, `<span class="code">${h.html}</span>`, { cls: 'cb' }));
          text.push(b);
        });
      }
      if (j < L.length) out.push(line(j + 1, `<span class="mk">${esc(L[j].trim())}</span>`, { cls: 'cb cf' }));
      i = j + 1; continue;
    }

    // callout / citação
    if (/^\s*>/.test(s)) {
      let j = i;
      while (j < L.length && /^\s*>/.test(L[j])) j++;
      const blk = L.slice(i, j);
      const c = blk[0].match(/^\s*>\s*\[!([\w-]+)\]([-+]?)\s*(.*)$/);
      if (c) {
        const sev = CALLOUT[c[1].toLowerCase()] ?? 'I';
        const titulo = c[3] || M.callout[sev];
        const first = line(n, `<span class="bar">▍</span><span class="co-t">${esc(M.callout[sev])}</span> ${inline(c[3], n)}`, { cls: `co c${sev}`, sign: sev, tag: c[2] ? 'span' : 'div' });
        const rest = blk.slice(1).map((b, k) => {
          const raw = b.replace(/^\s*>\s?/, '');
          text.push(plain(raw));
          return line(n + 1 + k, `<span class="bar">▍</span>${inline(raw, n + 1 + k)}`, { cls: `co c${sev}` });
        });
        text.push(plain(titulo));
        if (c[2]) {
          const fold = foldText(blk.length, esc(M.callout[sev] + ': ' + plain(titulo)));
          const sum = first.replace('<span class="tx">', `<span class="tx">${fold}<span class="fo-o">`).replace(/<\/span><\/span>$/, '</span></span></span>');
          out.push(`<details class="fold"${c[2] === '+' ? ' open' : ''}><summary>${sum}</summary>${rest.join('')}</details>`);
        } else out.push(first.replace(/^<div/, '<div role="note"'), ...rest);
      } else {
        blk.forEach((b, k) => {
          const raw = b.replace(/^\s*>\s?/, '');
          text.push(plain(raw));
          out.push(line(n + k, `<span class="bar">▍</span>${inline(raw, n + k)}`, { cls: 'qt', sign: 'Q' }));
        });
      }
      i = j; continue;
    }

    // tabela
    if (/^\s*\|/.test(s) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(L[i + 1] ?? '')) {
      let j = i + 2;
      while (j < L.length && /^\s*\|/.test(L[j])) j++;
      const head = cells(s), align = cells(L[i + 1]).map(a => /^:-+:$/.test(a) ? 'c' : /-:$/.test(a) ? 'r' : 'l');
      const rows = L.slice(i + 2, j).map(cells).map(r => head.map((_, k) => r[k] ?? ''));
      const { rowHtml, rule } = boxRows(head, rows, align, n);
      const parts = [vline(rule('┌', '┬', '┐'), 'bt'), line(n, rowHtml(head, true, n), { cls: 'tb', attrs: ' role="row"' }),
        line(n + 1, rule('├', '┼', '┤'), { cls: 'tb' })];
      rows.forEach((r, k) => parts.push(line(n + 2 + k, rowHtml(r, false, n + 2 + k), { cls: 'tb', attrs: ' role="row"' })));
      parts.push(vline(rule('└', '┴', '┘'), 'bt'));
      [head, ...rows].forEach(r => text.push(r.map(plain).join(' ')));
      out.push(`<div class="tbl" role="table">${parts.join('')}</div>`);
      i = j; continue;
    }

    // embed sozinho na linha
    const ew = t.match(/^!\[\[([^\]]+)\]\]$/), em = t.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
    if (ew || em) {
      let html;
      if (ew) { const [alvo, opt] = ew[1].split('|'); html = embed(alvo.trim(), opt?.trim(), n); }
      else {
        const [alt, opt] = em[1].split('|');
        const ok = /^[a-z][a-z0-9+.-]*:/i.test(em[2]) && !/^https?:/i.test(em[2]) ? safeUrl(em[2], n) : em[2];
        html = ok ? embed(ok, opt?.trim(), n, alt) : `<span class="broken">${esc(alt)}</span>`;
        if (alt) text.push(alt);
      }
      out.push(line(n, html, { cls: 'emb' }));
      i++; continue;
    }

    // texto virtual " :: " (fora de crases)
    let raw = s, vt = '';
    const cut = (() => { let q = false; for (let k = 0; k < s.length; k++) { if (s[k] === '`') q = !q; else if (!q && s.startsWith(' :: ', k)) return k; } return -1; })();
    if (cut >= 0) { raw = s.slice(0, cut); vt = s.slice(cut + 4); }

    // título
    const h = raw.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (h) {
      const lv = h[1].length, info = toc.find(x => x.line === n);
      text.push(plain(h[2]));
      const right = vt ? `<span class="rt">${inline(vt, n)}</span>` : '';
      out.push(line(n, `<span class="hl"><span class="mk">${h[1]} </span>${inline(h[2], n)}</span>${right}`,
        { tag: 'h' + lv, cls: 'h' + lv, txAttrs: ` id="${esc(info?.id ?? slugify(h[2]))}"` }));
      i++; continue;
    }

    const vth = vt ? `<span class="vt">${inline(vt, n)}</span>` : '';

    // linha horizontal
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) { out.push(line(n, '<span class="hr" role="separator"></span>', { cls: 'hrl' })); i++; continue; }

    // definição de nota de rodapé
    const fd = raw.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
    if (fd) {
      text.push(plain(fd[2]));
      out.push(line(n, `<span class="mk">[^${esc(fd[1])}]:</span> ${inline(fd[2], n)} <a class="bk" href="#fnref-${slugify(fd[1])}" aria-label="voltar">↩</a>`,
        { cls: 'fn', txAttrs: ` id="fn-${slugify(fd[1])}"`, vt: vth }));
      i++; continue;
    }

    // lista / tarefa
    const li = raw.match(/^(\s*)([-*+]|\d+[.)])(\s+)(?:\[([ xX-])\]\s+)?(.*)$/);
    if (li) {
      const [, ind, mk, sp, task, body] = li;
      const box = task == null ? '' : task === ' ' ? '<span class="tk">☐</span> ' : task === '-' ? '<span class="tk tx-">☒</span> ' : '<span class="tk ok">☑</span> ';
      const hang = ind.length + mk.length + sp.length + (task == null ? 0 : 2);
      text.push(plain(body));
      out.push(line(n, `${ind}<span class="mk">${esc(mk)}${sp}</span>${box}${task === 'x' || task === 'X' ? `<span class="dn">${inline(body, n)}</span>` : inline(body, n)}`,
        { cls: 'li', txAttrs: ` style="--h:${hang}ch"`, vt: vth }));
      i++; continue;
    }

    // parágrafo / linha vazia
    if (raw.trim()) text.push(plain(raw));
    const ind = raw.match(/^\s*/)[0].length;
    out.push(line(n, inline(raw, n), { tag: raw.trim() ? 'p' : 'div', vt: vth, txAttrs: ind ? ` style="--h:${ind}ch"` : '' }));
    i++;
  }

  const html = out.join('');
  const plainText = text.join('\n');
  const words = plainText.split(/\s+/).filter(Boolean).length;
  const h1 = toc.find(x => x.level === 1);
  return {
    meta: { tipo: 'pagina', ...meta, titulo: meta.titulo ?? h1?.text ?? M.semTitulo },
    html: `<div class="buf" lang="${esc(C.lang)}">${html}</div>`,
    toc, links, tags: [...tags], diagnostics: diags.sort((a, b) => a.line - b.line),
    text: plainText, words, minutos: Math.max(1, Math.round(words / 200)), linhas: L.length,
  };
}
