// Moldura de uma página publicada: abas (menu), troca de idioma, winbar, buffer e statusline.
// Usada pelo build e pela prévia, para que as duas saiam idênticas.

import { esc } from '../nucleo/render.js';

const T = {
  pt: { palavras: 'palavras', dica: 'j/k rola · gg topo · G fim · / busca · ? atalhos', ir: 'ir para' },
  en: { palavras: 'words', dica: 'j/k scroll · gg top · G bottom · / search · ? keys', ir: 'go to' },
};

export function menuDe(site, lang) {
  return site.paginas
    .filter(q => q.meta.menu && q.lang === lang)
    .sort((a, b) => (a.meta.ordem ?? 99) - (b.meta.ordem ?? 99));
}

const nomeAba = q => (q.caminho.replace(/\/_index$/, '').split('/').pop() || q.caminho) + '.md';

export function moldura(site, p, r, { relPath = p.rel } = {}) {
  const base = site.cfg.base ?? '/';
  const t = T[p.lang] ?? T.pt;
  const abas = menuDe(site, p.lang)
    .map(q => `<a class="ab${q.caminho === p.caminho ? ' at' : ''}" href="${q.url}">${esc(nomeAba(q))}</a>`).join('');
  const outro = site.paginas.find(q => q.caminho === p.caminho && q.lang !== p.lang);
  const idioma = outro
    ? `<a class="lg" href="${outro.url}" hreflang="${outro.lang}" title="${outro.lang === 'en' ? 'English' : 'Português'}">${p.lang} <b>→ ${outro.lang}</b></a>`
    : '';
  const winbar = ['~', ...p.caminho.split('/')].map(esc).join(' <span class="mk">›</span> ');
  const url = (site.cfg.url ?? '').replace(/\/$/, '') + p.url;
  const alternates = outro
    ? `<link rel="alternate" hreflang="${p.lang === 'en' ? 'en' : 'pt-BR'}" href="${esc(url)}">\n<link rel="alternate" hreflang="${outro.lang === 'en' ? 'en' : 'pt-BR'}" href="${esc((site.cfg.url ?? '').replace(/\/$/, '') + outro.url)}">`
    : '';
  return `<!DOCTYPE html>
<html lang="${p.lang === 'en' ? 'en' : 'pt-BR'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.meta.titulo)} · ${esc(site.cfg.nome ?? '')}</title>
${r.meta.resumo ? `<meta name="description" content="${esc(r.meta.resumo)}">` : ''}
${site.cfg.url ? `<link rel="canonical" href="${esc(url)}">` : ''}
${alternates}
<meta property="og:title" content="${esc(r.meta.titulo)}">
${r.meta.resumo ? `<meta property="og:description" content="${esc(r.meta.resumo)}">` : ''}
<link rel="stylesheet" href="${base}tema/everblush.css">
<link rel="stylesheet" href="${base}tema/moldura.css">
<script src="${base}tema/nav.js" defer></script>
</head>
<body>
<nav class="tabs" aria-label="menu">${abas}<span class="sp"></span>${idioma}</nav>
<div class="wb">${winbar}.md</div>
<main id="buf">${r.html}</main>
<footer class="stl"><b class="md">NORMAL</b><span class="br">main</span><span>${esc(relPath)}</span><span class="sp"></span>
<span>${r.words} ${t.palavras} · ${r.minutos} min</span><span>utf-8</span><span class="pos" id="pos">${r.linhas}L</span></footer>
<div class="cmdl" id="cmdl">${t.dica}</div>
</body>
</html>
`;
}
