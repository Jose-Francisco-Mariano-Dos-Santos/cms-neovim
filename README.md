# cms-neovim

Gerador de sites estáticos que transforma páginas em **markdown com frontmatter**
(compatíveis com o Obsidian) em **HTML estático** com a aparência de um workspace do
Neovim, no tema Everblush. Foi concebido para gerar o meu
[portfólio](https://jose-francisco-mariano-dos-santos.github.io).

```
conteúdo (.md + frontmatter)  →  src/nucleo (render)  →  src/build  →  _site/ (HTML estático)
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
node bin/cms.mjs build exemplo         # gera exemplo/_site
python3 -m http.server -d exemplo/_site 8000
node bin/cms.mjs previa <pasta>        # prévia local, com rascunhos, em previa/
npm test                               # 31 testes
```

Para um site próprio, copie a pasta `exemplo/` (que contém `site.yaml` e `conteudo/`) e rode
`node bin/cms.mjs build <pasta-do-site>`. Para publicar no GitHub Pages a cada commit, copie
[`modelos/publicar.yml`](modelos/publicar.yml) para `.github/workflows/` do repositório do site
e, em *Settings → Pages*, escolha *GitHub Actions*.

A sintaxe completa (links `[[...]]`, listagem de pastas, tabelas de dados em YAML, gravações de
terminal, callouts) e as decisões de projeto estão em [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).

## Estrutura

O código é dividido em camadas; cada uma só depende das que estão acima dela na tabela.

| pasta | camada | conteúdo |
|---|---|---|
| `src/nucleo/` | núcleo (puro) | `yaml.js`, `realce.js` (realce de sintaxe), `tipos.js` (esquema e validação das páginas), `render.js` (markdown → HTML). Sem acesso a disco: roda no Node e no navegador; um teste impede imports de fora |
| `src/io/` | entrada | `site.js`: lê a pasta do site e resolve links, mídia, dados e gravações |
| `src/build/` | aplicação | `build.js` (geração do site), `pagina.js` (moldura: abas, idioma, statusline) |
| `bin/` | interface | `cms.mjs`: linha de comando (`build`, `previa`) |
| `tema/` | recursos | `everblush.css`, `moldura.css`, `nav.js` (navegação) e a fonte JetBrains Mono (licença OFL) |
| `exemplo/` | — | site mínimo de demonstração |
| `modelos/` | — | workflow do GitHub Actions para publicar um site |
| `teste/` | — | testes com `node --test` |
| `docs/` | — | `ARQUITETURA.md` (decisões e sintaxe) e `prototipo/` (protótipo original da interface) |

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
