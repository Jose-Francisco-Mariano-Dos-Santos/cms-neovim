// Prévia estática: renderiza todas as páginas em previa/ com uma moldura simples
// (abas + statusline). A navegação completa vem na etapa A4; aqui é para ver o render.
// Uso: node ferramentas/previa.mjs [pasta-do-site] [--sinais]   (--sinais simula git signs para ver as cores)

import { mkdirSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregarSite } from '../motor/site.js';
import { esc } from '../motor/render.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
// pasta do site (conteudo/, gravacoes/, site.yaml): 1º argumento, $SITE ou ../portfolio
const SITE = resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
const OUT = join(RAIZ, 'previa');
const site = carregarSite(SITE);
const simularSinais = process.argv.includes('--sinais');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(join(RAIZ, 'tema'), join(OUT, 'tema'), { recursive: true });
cpSync(join(SITE, 'conteudo', 'midia'), join(OUT, 'midia'), { recursive: true });

let avisos = 0;
for (const p of site.paginas) {
  const signs = simularSinais && p.caminho === 'ajuda/sintaxe' ? { 16: 'a', 17: 'c', 18: 'c', 21: 'a' } : {};
  const r = site.renderizar(p, { signs });
  for (const d of r.diagnostics) {
    if (d.sev === 'E' || d.sev === 'W') avisos++;
    console.log(`${p.rel}:${d.line}: ${d.sev}: ${d.msg}`);
  }
  const menu = site.paginas.filter(q => q.meta.menu && q.lang === p.lang).sort((a, b) => (a.meta.ordem ?? 99) - (b.meta.ordem ?? 99));
  const abas = menu.map(q => `<a class="ab${q.caminho === p.caminho ? ' at' : ''}" href="${q.url}">${esc(q.caminho.replace(/\/_index$/, '/').split('/').pop() || q.caminho)}.md</a>`).join('');
  const outro = site.paginas.find(q => q.caminho === p.caminho && q.lang !== p.lang);
  const winbar = ['~', ...p.caminho.split('/')].map(esc).join(' <span class="mk">›</span> ');
  const html = `<!DOCTYPE html>
<html lang="${p.lang === 'en' ? 'en' : 'pt-BR'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.meta.titulo)} · ${esc(site.cfg.nome)}</title>
${r.meta.resumo ? `<meta name="description" content="${esc(r.meta.resumo)}">` : ''}
<link rel="stylesheet" href="/tema/everblush.css">
<style>
  .tabs { display: flex; background: var(--barra); position: sticky; top: 0; z-index: 2; }
  .ab { padding: .2em 1.5ch; color: var(--apagado); text-decoration: none; }
  .ab.at { background: var(--fundo); color: var(--texto); }
  .tabs .sp { flex: 1; } .tabs .lg { padding: .2em 1.5ch; color: var(--apagado); }
  .wb { padding: .1em 1ch .1em 7ch; color: var(--apagado); font-size: .9em; }
  .stl { position: sticky; bottom: 0; display: flex; gap: 2ch; background: var(--barra); }
  .stl .md { background: var(--c-green); color: var(--barra); font-weight: 700; padding: 0 1ch; }
  .stl .sp { flex: 1; } .stl span { color: var(--apagado); } .stl .pos { background: var(--cursor); color: var(--texto); padding: 0 1ch; }
</style>
</head>
<body>
<nav class="tabs">${abas}<span class="sp"></span>${outro ? `<a class="lg" href="${outro.url}">${outro.lang}</a>` : ''}</nav>
<div class="wb">${winbar}.md</div>
<main>${r.html}</main>
<footer class="stl"><b class="md">NORMAL</b><span>main</span><span>${esc(p.rel)}</span><span class="sp"></span>
<span>${r.words} ${p.lang === 'en' ? 'words' : 'palavras'} · ${r.minutos} min</span><span>utf-8</span><span class="pos">${r.linhas}L</span></footer>
</body>
</html>`;
  const dir = join(OUT, p.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}
console.log(`${site.paginas.length} páginas em previa/ · ${avisos} erros/avisos`);
console.log('ver: python3 -m http.server -d previa 8000  →  http://localhost:8000');
