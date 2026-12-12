# cms-neovim

Motor que transforma um site escrito em **markdown com frontmatter** (compatível com o
Obsidian) em **HTML estático** com a aparência de um workspace do Neovim (tema Everblush).
É o que gera o meu [portfólio](https://jose-francisco-mariano-dos-santos.github.io).

```
conteúdo (.md + frontmatter)  →  motor/render.js  →  HTML estático (uma página por arquivo)
```

- **Sem dependências:** Node puro, nada para instalar.
- **Funciona sem JavaScript no navegador:** links reais, indexável, legível por leitor de tela.
  Com JS, a página ganha os comportamentos de editor (`j`/`k`, `gg`, `G`).
- **Validação do conteúdo:** campos obrigatórios por tipo de página, com erro apontando arquivo e linha.

## Usar

```
npm test                                     # 24 testes
node ferramentas/previa.mjs <pasta-do-site>   # gera previa/
python3 -m http.server -d previa 8000
```

## Estrutura

| pasta | o que tem |
|---|---|
| `motor/` | `render.js` (markdown → HTML), `tipos.js` (esquema das páginas), `yaml.js`, `realce.js` (realce de sintaxe), `site.js` |
| `tema/` | CSS Everblush e a fonte JetBrains Mono (licença OFL) |
| `ferramentas/` | `previa.mjs`, prévia local |
| `teste/` | testes com `node --test` |

Decisões de projeto e próximas etapas: [`ARQUITETURA.md`](ARQUITETURA.md).

## Como foi feito

A implementação foi acelerada com IA. A arquitetura (separar conteúdo, motor e tema; o
mesmo `render.js` para o build e para a prévia), o formato do conteúdo e a revisão do
código são meus.
