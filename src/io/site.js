// Lê a pasta do site (Node) e monta o contexto que o render.js usa para resolver
// [[links]], mídia, dados/*.yaml, gravações e listagens de pasta.
// Regras de URL: index.md → /   projetos/_index.md → /projetos/   projetos/x.md → /projetos/x/
//                x.en.md → mesma URL com /en/ na frente.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseYAML } from '../nucleo/yaml.js';
import { splitFrontmatter, headings, render, slugify } from '../nucleo/render.js';

function walk(dir, pre = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.name.startsWith('.') ? [] : e.isDirectory() ? walk(join(dir, e.name), pre + e.name + '/') : [pre + e.name]);
}

export function urlDe(caminho, lang, base = '/') {
  const p = caminho === 'index' ? '' : caminho.replace(/(^|\/)_index$/, '').replace(/\/?$/, '/');
  return base + (lang === 'en' ? 'en/' : '') + (p === '/' ? '' : p);
}

export function carregarSite(raiz, { rascunhos = false } = {}) {
  const cfg = parseYAML(readFileSync(join(raiz, 'site.yaml'), 'utf8'));
  const base = cfg.base ?? '/';
  const pasta = join(raiz, 'conteudo');
  const paginas = [], dados = {}, midia = {}, erros = [];

  for (const rel of walk(pasta)) {
    const abs = join(pasta, rel);
    if (rel.endsWith('.md')) {
      const src = readFileSync(abs, 'utf8');
      const lang = /\.en\.md$/.test(rel) ? 'en' : 'pt';
      const caminho = rel.replace(/(\.en)?\.md$/, '');
      const { meta } = splitFrontmatter(src);
      const hs = headings(src);
      paginas.push({
        rel, caminho, lang, src, meta, headings: hs,
        url: urlDe(caminho, lang, base),
        titulo: meta.titulo ?? hs.find(h => h.level === 1)?.text ?? caminho.split('/').pop(),
      });
    } else if (/\.ya?ml$/.test(rel)) {
      try { dados[rel] = parseYAML(readFileSync(abs, 'utf8')); }
      catch (e) { erros.push({ rel, line: e.line, sev: 'E', msg: e.message }); }
    } else midia[rel] = { url: base + rel, tamanho: statSync(abs).size };
  }

  const visiveis = paginas.filter(p => rascunhos || !p.meta.rascunho);
  const norm = t => t.replace(/^(\.\.?\/)+|^\//, '').replace(/\.md$/, '').replace(/\/$/, '');

  function resolve(alvo, { lang = 'pt' } = {}) {
    const t = norm(alvo);
    const achar = l => {
      const ps = visiveis.filter(p => p.lang === l);
      return ps.find(p => p.caminho === t) ?? ps.find(p => p.caminho === t + '/_index')
        ?? ps.find(p => p.caminho.endsWith('/' + t))
        ?? ps.find(p => (p.meta.aliases ?? []).some(a => slugify(a) === slugify(t)));
    };
    return achar(lang) ?? (lang !== 'pt' ? achar('pt') : null) ?? null;
  }

  function arquivo(alvo) {
    const t = norm(alvo);
    if (midia[t]) return midia[t];
    const k = Object.keys(midia).find(r => r.endsWith('/' + t));
    return k ? midia[k] : null;
  }

  function lerDados(alvo) {
    const t = norm(alvo);
    return dados[t] ?? dados['dados/' + t] ?? null;
  }

  function gravacao(nome) {
    const f = join(raiz, 'gravacoes', nome + '.json');
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  }

  function listarPasta(dir, { lang = 'pt' } = {}) {
    const d = norm(dir) + '/';
    const filhos = c => c.startsWith(d) && !c.slice(d.length).includes('/') && !c.endsWith('/_index');
    let ps = visiveis.filter(p => p.lang === lang && filhos(p.caminho));
    const pt = visiveis.filter(p => p.lang === 'pt' && filhos(p.caminho) && !ps.some(q => q.caminho === p.caminho));
    ps = [...ps, ...pt];
    return ps.sort((a, b) =>
      (b.meta.destaque === true) - (a.meta.destaque === true)
      || (a.meta.ordem ?? 999) - (b.meta.ordem ?? 999)
      || String(b.meta.data ?? '').localeCompare(String(a.meta.data ?? ''))
      || a.titulo.localeCompare(b.titulo));
  }

  const ctxDe = p => ({
    lang: p.lang, resolve, arquivo, dados: lerDados, gravacao, pasta: listarPasta,
    tagUrl: t => `${base}${p.lang === 'en' ? 'en/' : ''}tags/${slugify(t)}/`,
    vars: { nome: cfg.nome, ano: new Date().getFullYear(), ...(cfg.vars ?? {}) },
  });

  return {
    cfg, paginas: visiveis, todas: paginas, dados, midia, erros, resolve,
    renderizar: (p, extra = {}) => render(p.src, { ...ctxDe(p), ...extra }),
  };
}
