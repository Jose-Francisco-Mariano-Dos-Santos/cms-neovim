// Build do site: páginas, páginas de tag, 404, sitemap.xml, robots.txt, índice de busca e cópia de tema/mídia.
// A saída é só arquivo estático; funciona em qualquer hospedagem (GitHub Pages, Netlify, nginx…).

import { mkdirSync, writeFileSync, cpSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregarSite } from '../io/site.js';
import { render, esc, slugify } from '../nucleo/render.js';
import { moldura } from './pagina.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const TXT = {
  pt: { tag: t => `# #${t}\nPáginas marcadas com \`#${t}\`:\n`, nf: '# 404 :: página não encontrada\nE37: Nenhum arquivo neste endereço.\n\n- [[index|voltar ao início]]\n' },
  en: { tag: t => `# #${t}\nPages tagged \`#${t}\`:\n`, nf: '# 404 :: page not found\nE37: No file at this address.\n\n- [[index|back to home]]\n' },
};

export function construir(pastaSite, saida, { rascunhos = false } = {}) {
  const site = carregarSite(pastaSite, { rascunhos });
  const base = site.cfg.base ?? '/';
  const url = (site.cfg.url ?? '').replace(/\/$/, '');
  const idiomas = site.cfg.idiomas ?? ['pt'];

  // a saída pode estar dentro da pasta do site; nunca apague a própria pasta do site
  // a saída é apagada antes do build: recuse pastas que não sejam uma saída anterior
  if (saida === pastaSite || pastaSite.startsWith(saida + sep)) throw new Error('a pasta de saída não pode conter a pasta do site');
  if (existsSync(saida) && readdirSync(saida).length && !existsSync(join(saida, '.nojekyll')))
    throw new Error(`${saida} não está vazia e não parece uma saída deste build; apague-a ou escolha outra`);
  rmSync(saida, { recursive: true, force: true });
  mkdirSync(saida, { recursive: true });
  cpSync(join(RAIZ, 'tema'), join(saida, 'tema'), { recursive: true });
  const midia = join(pastaSite, 'conteudo', 'midia');
  if (existsSync(midia)) cpSync(midia, join(saida, 'midia'), { recursive: true });

  const diagnosticos = [...site.erros];
  const busca = { pt: [], en: [] };
  const tags = {}; // lang → tag → [páginas]
  const escrever = (rel, html) => {
    const f = join(saida, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, html);
  };

  for (const p of site.paginas) {
    const r = site.renderizar(p, { diagnosticos: false });
    for (const d of site.renderizar(p).diagnostics) diagnosticos.push({ rel: p.rel, ...d });
    escrever(join(p.url.slice(base.length), 'index.html'), moldura(site, p, r));
    (busca[p.lang] ??= []).push({ url: p.url, titulo: r.meta.titulo, resumo: r.meta.resumo ?? '', texto: r.text.slice(0, 2000) });
    for (const t of r.tags) ((tags[p.lang] ??= {})[t] ??= []).push(p);
  }

  // páginas de tag: geradas como markdown e passadas pelo mesmo render
  let nTags = 0;
  for (const [lang, porTag] of Object.entries(tags)) {
    for (const [t, ps] of Object.entries(porTag)) {
      const src = TXT[lang].tag(t) + ps.map(p => `- [${p.titulo}](${p.url})`).join('\n') + '\n';
      const caminho = `tags/${slugify(t)}`;
      const p = { rel: caminho + '.md', caminho, lang, src, meta: {}, url: `${base}${lang === 'en' ? 'en/' : ''}${caminho}/` };
      const r = render(src, { lang, diagnosticos: false, frontmatter: 'hide' });
      escrever(join(p.url.slice(base.length), 'index.html'), moldura(site, p, r));
      nTags++;
    }
  }

  // 404 (GitHub Pages serve /404.html para qualquer endereço inexistente)
  {
    const lang = idiomas[0] === 'en' ? 'en' : 'pt';
    const src = TXT[lang].nf;
    const ctx = { lang, diagnosticos: false, resolve: alvo => site.resolve(alvo, { lang }) };
    const r = render(src, ctx);
    const p = { rel: '404.md', caminho: '404', lang, src, meta: {}, url: base + '404.html' };
    writeFileSync(join(saida, '404.html'), moldura(site, p, r));
  }

  // sitemap, robots e busca
  if (url) {
    const itens = site.paginas.map(p => `  <url><loc>${esc(url + p.url)}</loc></url>`).join('\n');
    writeFileSync(join(saida, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${itens}\n</urlset>\n`);
    writeFileSync(join(saida, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${url}${base}sitemap.xml\n`);
  }
  writeFileSync(join(saida, 'busca.json'), JSON.stringify(busca));
  writeFileSync(join(saida, '.nojekyll'), ''); // GitHub Pages: servir pastas que começam com _ sem Jekyll

  const erros = diagnosticos.filter(d => d.sev === 'E').length;
  const avisos = diagnosticos.filter(d => d.sev === 'W').length;
  return { paginas: site.paginas.length, tags: nTags, erros, avisos, diagnosticos: diagnosticos.filter(d => d.sev === 'E' || d.sev === 'W') };
}
