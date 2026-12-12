# cms-neovim — motor de site/CMS no estilo Neovim (Everblush)

Gerador de sites estáticos sem dependências (Node ≥ 20). Markdown + frontmatter (compatível com Obsidian) → HTML que imita um buffer do Neovim. Só a paleta **Everblush**.
Plano completo e decisões: `ARQUITETURA.md`. Grafo do código: `graphify-out/GRAPH_REPORT.md` (Obsidian: `Projetos/cms-neovim`).

## Separação
- **Este repo = motor** (código, tema, testes). Não guarda conteúdo.
- **Conteúdo do portfólio** fica em `~/Projetos/portfolio/` (`site.yaml`, `conteudo/`, `gravacoes/`). Ferramentas recebem a pasta do site como argumento (padrão `../portfolio`, ou `$SITE`).
- Currículo (docx/pdf) fica em `~/Documentos/Curriculo/`.

## Mapa
- `motor/render.js` — markdown → HTML (linhas numeradas = linhas do arquivo; diagnósticos E/W/I/H). Roda no Node e no navegador (prévia do /admin).
- `motor/yaml.js` (subconjunto YAML), `realce.js` (sintaxe por linha com estado), `tipos.js` (tipos pagina/projeto/nota: campos, validação, modelo do `:new`), `site.js` (lê a pasta do site, resolve links/mídia/dados/gravações, URLs).
- `tema/everblush.css` — tokens por função + fontes locais JetBrains Mono.
- `ferramentas/previa.mjs` — prévia estática em `previa/` (ignorada pelo git).
- `teste/render.test.js` — 24 testes (`npm test`); 2 deles usam o conteúdo real de `../portfolio`.
- `demo/` — demo antiga de uma página (cmdline, telescope, which-key, terminal, temas). Fonte de ideias para a navegação (A4).

## Comandos
- `npm test` · `npm run previa` → `python3 -m http.server -d previa 8000`

## Regras da sintaxe (resumo; referência completa em `../portfolio/conteudo/ajuda/sintaxe.md`)
- Campos do frontmatter em **português** (`titulo`, `resumo`, `stack`, `status`…). Idioma pelo arquivo: `x.md` / `x.en.md`.
- `%% %%` = nota privada, **nunca publicada** (tem teste). `<!-- -->` aparece como comentário.
- ` :: ` = texto à direita (títulos) / texto virtual (outras linhas). `![[pasta/|cols]]` lista pasta; `![[dados/x.yaml]]` vira tabela.
- HTML do usuário é escapado; esquemas de URL fora de http/https/mailto/tel são bloqueados.

## Estado (2026-12-12)
- [x] A1 formatos · [x] A2 render + testes
- [x] A3 parcial: `build.mjs`/`motor/build.js` (páginas, tags, 404, sitemap, robots, busca.json, .nojekyll), `motor/pagina.js` (moldura), `tema/nav.js` (j/k, gg/G, ^d/^u, /, n/N, gt/gT, #L12), `exemplo/`, CI 3 SOs, `modelos/publicar.yml`. 30 testes.
- [ ] telescope sobre busca.json, neo-tree, `:` · [ ] A5 `/admin` · [ ] A6 trocar o portfólio publicado (usar modelos/publicar.yml)
- Repo: github.com/Jose-Francisco-Mariano-Dos-Santos/cms-neovim (push via `git@github-gmail:`).
