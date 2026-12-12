# Proposta: motor de site/CMS no estilo Neovim (Everblush)

## Onde fica cada coisa (2026-12-05)
- Motor: `~/Projetos/cms-neovim` (este repo). Conteúdo do portfólio: `~/Projetos/portfolio` (`site.yaml`, `conteudo/`, `gravacoes/`). Currículo: `~/Documentos/Curriculo`.
- A árvore da seção 4 mostra o site montado; na prática motor e conteúdo ficam em pastas separadas.

## Decisões tomadas (2026-12-05)
- **Edição pelo painel web `/admin`** (no mesmo estilo), salvando por commit na API do GitHub. Sem servidor.
- **Ordem:** 1º migrar o portfólio → 2º blog/notas → 3º generalizar o motor para qualquer site.
- **Só Everblush.**
- **Gerador em JavaScript (Node, sem dependências)**, não Python: o mesmo `render.js` gera o site
  no GitHub Actions *e* faz a prévia ao vivo no `/admin`, então a prévia é idêntica ao publicado.
  (O gerador do currículo continua em Python.)

## Ideia central
O site é um **workspace do Neovim**: cada página é um arquivo, cada seção é uma pasta.
O conteúdo fica em **markdown com frontmatter** (compatível com o Obsidian). Um script em
**JavaScript** gera **HTML estático** (uma página real por arquivo). O JavaScript só *acrescenta*
o comportamento de editor. O mesmo motor serve portfólio, blog, documentação e CMS.

Princípio: **funciona sem JS** (links reais, Google indexa, leitor de tela lê); com JS vira o editor.

```
conteúdo (.md + frontmatter)  →  bin/cms.mjs build (usa src/nucleo/render.js)  →  saída estática (HTML por página + índices JSON)
                                                  ↑ tema Everblush (CSS)   ↑ motor do editor (JS)
```

---

## 1. Formatos de conteúdo — FEITO (etapa A1)
Definidos em `src/nucleo/tipos.js` (campos, validação, modelo do `:new`). Campos em português.

| tipo | campos próprios |
|---|---|
| `pagina` | — (início, sobre, currículo) |
| `projeto` | `resumo`* `stack`* `status` (andamento/ativo/pausado/arquivado) `repo` `demo` `periodo` `destaque` `gravacao` |
| `nota` | `data`* `serie` |

Comuns: `titulo` `tipo` `resumo` `tags` `aliases` `data` `atualizado` `rascunho` `ordem` `menu` `capa`. (* obrigatório)
Erros no frontmatter viram diagnósticos na linha do campo (E erro, W aviso, H campo desconhecido).

- **Idioma pelo nome do arquivo:** `matrizes.md` (pt) + `matrizes.en.md` (en). Sem tradução, o inglês cai no português.
- **URLs:** `index.md` → `/`, `projetos/_index.md` → `/projetos/`, `projetos/x.md` → `/projetos/x/`, inglês em `/en/…`.
- **Dados:** `conteudo/dados/*.yaml` com `campos`, `colunas: {pt, en}` e `itens`; campo `x_en` traduz `x`.
- **Não existe tipo "índice":** qualquer página lista uma pasta com `![[projetos/|titulo,stack,status]]`.

## 2. Sintaxe — FEITO (etapa A2)
Referência completa e testada: `conteudo/ajuda/sintaxe.md`. Resumo:
títulos com ` :: direita`; texto virtual ` :: nota` no fim da linha; `**` `*` `~~` `==` `<kbd>`;
hex vira amostra; `#tag`; `[[pagina]]`, `[[pagina#titulo|texto]]`, `[t](x.md)`, `[t](:e x)`;
listas, tarefas `[ ] [x] [-]`; callouts `> [!info|dica|aviso|erro|citacao]` (com `-`/`+` = dobra);
tabelas com bordas `┌─┬─┐`; código com realce (python, js, lua, c/c++, bash, json, yaml, diff);
` ```term nome ` (gravação), ` ```matriz A ` (colchetes); `![[midia/x.png|legenda]]`, `![[x.pdf]]`,
`![[pagina]]` (cartão), `![[dados/x.yaml|cols]]`, `![[pasta/|cols]]`; notas de rodapé `[^1]`;
`{{variavel}}` do site.yaml; `<!-- -->` aparece como comentário; **`%% %%` é nota privada: nunca publicada**.
Links quebrados, mídia faltando e blocos sem fechar viram diagnósticos (no /admin aparecem na linha; no build, no terminal).

## 3. Navegação: mapa Neovim → site

| no Neovim | no site | teclado | sem teclado |
|---|---|---|---|
| neo-tree | mapa do site = árvore de pastas | `espaço e` | botão ☰ |
| winbar | caminho clicável: `~ › projetos › matrizes.md` | — | clique |
| abas/buffers | páginas abertas na visita | `gt` `gT` | clique |
| telescope (arquivos) | busca por título | `espaço f` | ícone de busca |
| live grep | busca no texto de todas as páginas | `espaço /` | mesmo ícone |
| quickfix | lista de resultados (busca, tag) navegável | `]q` `[q` | lista clicável |
| `:tag` | `:tag python` → páginas com a tag | `:tag` | links `#python` |
| jumplist | voltar/avançar = histórico do navegador | `Ctrl-o` `Ctrl-i` | botões do navegador |
| marks | favoritos do visitante (salvos no navegador) | `m` / `'` | estrela |
| oil/netrw | página de pasta como listagem com colunas (nome, tags, data) | `-` sobe pasta | link `..` |
| aerial/outline | sumário dos títulos da página | `espaço o` | painel lateral |
| backlinks | "citado por" no fim da página | — | lista |
| `:help` + which-key | ajuda e atalhos | `?` / `espaço` | botão ? |
| `E32` | página 404 com sugestões parecidas | — | — |

**Rotas:** URLs reais (`/projetos/matrizes/`), não `#hash`. Inglês em `/en/...`.
**Link para linha:** `/projetos/matrizes/#L12` abre com o cursor na linha 12 (como no GitHub).

## 4. Estrutura de pastas

O motor e o conteúdo ficam em repositórios separados.

**Motor (este repositório)**, em camadas; cada uma só depende das anteriores:
```
cms-neovim/
├── src/
│   ├── nucleo/            ← puro, sem disco: roda no Node e no navegador (/admin)
│   │   ├── yaml.js, realce.js, tipos.js
│   │   └── render.js      ← markdown + frontmatter → HTML
│   ├── io/site.js         ← lê a pasta do site; resolve links, mídia, dados, gravações
│   └── build/             ← build.js (páginas, tags, 404, sitemap, busca) e pagina.js (moldura)
├── bin/cms.mjs            ← linha de comando: build, previa
├── tema/                  ← everblush.css, moldura.css, nav.js, fontes
├── exemplo/  modelos/  teste/
└── docs/                  ← este documento e prototipo/ (a demo antiga)
```
Previstos: `src/nucleo/` ganha telescope/cmdline/terminal no navegador. O painel local está em `src/painel/`.

**Site (repositório do conteúdo):**
```
site/
├── conteudo/              ← pode ser aberto como vault do Obsidian ou no Neovim
│   ├── index.md, projetos/_index.md, projetos/x.md, notas/
│   ├── dados/*.yaml       ← tabelas (conquistas, certificados, habilidades)
│   └── midia/
├── gravacoes/*.json       ← sessões de terminal
├── site.yaml              ← nome, idiomas, links
└── .github/workflows/publicar.yml   ← cópia de modelos/publicar.yml: build + GitHub Pages
(a pasta de saída _site/ não vai para o git: o Actions gera e publica direto)
```

## 5. Como editar: o painel `/admin`

> **Implementado (2026-12-12) como painel local:** `cms painel <site>` (servidor em 127.0.0.1, ver README).
> Lista de páginas, editor com formulário gerado de `tipos.js`, prévia ao vivo, mídia, dados e configuração.
> O plano abaixo (painel hospedado que salva por commit na API do GitHub) continua como próxima etapa.
Layout igual ao site: árvore de `conteudo/` à esquerda, **buffer editável** no meio, **prévia ao vivo** à direita.

| ação | no painel |
|---|---|
| entrar | colar um token fine-grained do GitHub (só este repositório, só *Contents*). Fica na sessão do navegador, nunca no repositório |
| abrir | árvore, `espaço f` (telescope) ou `:e projetos/matrizes.md` |
| novo | `:new projeto matrizes` → arquivo já vem com o frontmatter do tipo |
| salvar | `:w` → pede a mensagem e faz o commit; statusline mostra `[+]` quando há mudança não salva |
| publicar | automático: o commit dispara o build; a statusline mostra `build: rodando / ok / falhou` |
| mídia | arrastar imagem para o buffer → sobe para `midia/` e insere o link |
| rascunho | `draft: true` no frontmatter → aparece no painel, não no site |
| apagar / renomear | `:delete`, `:rename` (com confirmação) |
| desfazer | `u` / `Ctrl-r` no buffer; histórico de versões = commits do GitHub |

Também dá para editar pelo Neovim/Obsidian + `git push`: os dois caminhos geram o mesmo commit.
O painel é público, mas sem um token válido não consegue gravar nada.

### Prioridades do painel (2026-12-12; detalhes no plano local `implementation_plan.md`)
Baseadas em reclamações recorrentes de outros CMS: perda de texto e excesso de revisões (WordPress),
painel carregado de opções (Joomla), falhas de segurança no plugin de administração (Grav),
fluxo editorial instável (Decap), configuração pesada (Strapi).
- **Máxima — dados e segurança:**
  - feito:
    - histórico de versões, recuperação de texto não salvo, lixeira, backup, CSP, conferência do tipo real dos envios;
    - banco opcional em `src/dados/` (`node:sqlite`; os arquivos continuam sendo a fonte da verdade, com importação/exportação sem perda);
    - usuários com papéis, senha `scrypt`, 2FA TOTP e bloqueio progressivo;
    - registro de auditoria;
    - backups automáticos com rotação, cifra AES-256-GCM e manifesto SHA-256;
    - retenção configurável em `site.yaml`;
  - a fazer:
    - adaptadores PostgreSQL/MySQL pela mesma interface;
    - LGPD para formulários de contato (quando existirem);
    - expor o painel fora do `127.0.0.1` (HTTPS obrigatório, só com usuários).
- **Média:**
  - renomear/mover atualizando links;
  - commit pelo painel;
  - agendamento de publicação;
  - painel hospedado;
  - verificação de acessibilidade.
- **Baixa — temas selecionáveis, como no Joomla:**
  - `temas/<nome>/` com `tema.yaml` e tokens de cor;
  - escolha em `site.yaml` e tela *Aparência* com prévia;
  - Everblush continua o padrão.

## 6. Funcionalidades extras possíveis
- **Currículo gerado do mesmo conteúdo**: `dados/*.yaml` alimentam o portfólio *e* o PDF/DOCX do currículo (uma fonte só, nunca desatualiza).
- RSS e sitemap automáticos.
- Statusline com `linhas · palavras · 3 min de leitura`.
- Modo zen (só o texto).
- Página `/agora` e changelog gerado dos commits.
- Selecionar trecho (visual mode) copia o texto com link para as linhas.

## 7. Tema
**Everblush como identidade única.** Os outros 4 temas da demo saem. As cores viram tokens
nomeados por função (`--titulo`, `--link`, `--aviso`…), para dar manutenção fácil e, se um dia
precisar, uma variante clara só por acessibilidade.

## 8. Fases de implementação

**Etapa A — portfólio**
1. **Formatos:** `site.yaml` + conteúdo real do portfólio em `conteudo/` (sobre, 4 projetos, contato, PT/EN) e `dados/*.yaml` (conquistas, certificados, habilidades).
2. **`render.js`:** markdown + frontmatter → HTML com todos os blocos da seção 2, com testes.
3. **`cms build` + Actions:** páginas, índices de pasta, JSON de busca, backlinks, sitemap, 404; publicação automática.
4. **Motor de navegação** (seção 3), reaproveitando a demo.
5. **`/admin`:** login por token, árvore, editor, prévia ao vivo, `:w` = commit, `:new` por tipo, mídia, status do build.
6. **Troca:** o repositório do portfólio passa a usar o motor (mesmo endereço).

**Etapa B — blog/notas:** tipo `nota`, tags, RSS, rascunhos, `/agora`, tempo de leitura.

**Etapa C — genérico:** `site.yaml` controla tudo (tipos, menus, idiomas); documentação para criar um site novo copiando o modelo; currículo gerado de `dados/`.
