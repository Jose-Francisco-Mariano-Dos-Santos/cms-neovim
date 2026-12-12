# cms-neovim

Gerador de sites estáticos que transforma páginas em **markdown com frontmatter**
(compatíveis com o Obsidian) em **HTML estático** com a aparência de um workspace do
Neovim, no tema Everblush. Foi concebido para gerar o meu
[portfólio](https://jose-francisco-mariano-dos-santos.github.io).

```
conteúdo (.md + frontmatter)  →  motor/render.js  →  build.mjs  →  _site/ (HTML estático)
```

## Características

- **Sem dependências:** apenas Node.js 20 ou superior; nada a instalar.
- **HTML completo sem JavaScript:** links reais, conteúdo indexável e legível por leitores de tela.
  O script de navegação apenas acrescenta os atalhos do editor.
- **Navegação estilo Neovim:** `j`/`k` movem o cursor de linha, `gg`/`G` vão ao topo ou ao fim,
  `Ctrl-d`/`Ctrl-u` rolam meia tela, `/` busca (`n`/`N` alternam os resultados), `Enter` segue
  o link da linha, `gt`/`gT` trocam de aba e `#L12` no endereço abre na linha 12.
- **Bilíngue:** `pagina.md` e `pagina.en.md` geram `/pagina/` e `/en/pagina/`, com troca de idioma e `hreflang`.
- **Validação do conteúdo:** campos obrigatórios por tipo de página, com o erro indicando arquivo e linha;
  `--estrito` faz o build falhar no CI.
- **Publicação:** 404, `sitemap.xml`, `robots.txt`, páginas de tag e índice de busca (`busca.json`) gerados automaticamente.
- **Notas privadas:** trechos entre `%% %%` nunca chegam ao HTML publicado (há teste para isso).

## Uso

```
node build.mjs exemplo                 # gera exemplo/_site
python3 -m http.server -d exemplo/_site 8000
npm test                               # 30 testes
```

Para um site próprio, copie a pasta `exemplo/` (que contém `site.yaml` e `conteudo/`) e rode
`node build.mjs <pasta-do-site>`. Para publicar no GitHub Pages a cada commit, copie
[`modelos/publicar.yml`](modelos/publicar.yml) para `.github/workflows/` do repositório do site
e, em *Settings → Pages*, escolha *GitHub Actions*.

A sintaxe completa (links `[[...]]`, listagem de pastas, tabelas de dados em YAML, gravações de
terminal, callouts) e as decisões de projeto estão em [`ARQUITETURA.md`](ARQUITETURA.md).

## Estrutura

| pasta | conteúdo |
|---|---|
| `motor/` | `render.js` (markdown → HTML), `build.js` (geração do site), `pagina.js` (moldura da página), `site.js` (leitura do conteúdo), `tipos.js` (esquema das páginas), `yaml.js`, `realce.js` (realce de sintaxe) |
| `tema/` | `everblush.css`, `moldura.css`, `nav.js` (navegação) e a fonte JetBrains Mono (licença OFL) |
| `exemplo/` | site mínimo de demonstração |
| `modelos/` | workflow do GitHub Actions para publicar um site |
| `ferramentas/` | `previa.mjs`, prévia local |
| `teste/` | testes com `node --test` |
| `demo/` | protótipo original da interface |

## Estado

- [x] formatos de conteúdo, render e validação
- [x] build de produção (páginas, tags, 404, sitemap, busca) e navegação por teclado
- [x] CI em Linux, Windows e macOS
- [ ] busca visual sobre `busca.json` (telescope), árvore de arquivos e linha de comando `:`
- [ ] painel `/admin` para editar pelo navegador, salvando por commit

## Como foi feito

A implementação foi acelerada com inteligência artificial. A arquitetura (a separação entre
conteúdo, motor e tema; o mesmo `render.js` para o build e para a prévia), o formato do
conteúdo, as decisões de segurança (escape de HTML, bloqueio de esquemas de URL, notas
privadas) e a revisão do código são de minha autoria.
