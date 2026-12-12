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
- **Painel de administração:** interface gráfica no navegador para criar e editar páginas
  (formulário gerado a partir do tipo de página, barra de formatação e prévia ao vivo), enviar mídia
  e editar dados e configuração. Grava os mesmos arquivos de texto, de modo que a edição manual
  (Neovim, Obsidian) continua possível a qualquer momento.

## Uso

```
node bin/cms.mjs build exemplo         # gera exemplo/_site
python3 -m http.server -d exemplo/_site 8000
node bin/cms.mjs previa <pasta>        # prévia local, com rascunhos, em previa/
node bin/cms.mjs painel <pasta>        # painel de administração no navegador
npm test                               # 52 testes
```

### Painel de administração

`node bin/cms.mjs painel <pasta-do-site>` inicia um servidor local e abre o painel no navegador.

| seção | o que faz |
|---|---|
| Painel | resumo do site, páginas com erros ou avisos, últimas alterações e atalhos |
| Páginas | lista com busca e filtros; criar, editar, publicar/despublicar (rascunho), criar a versão em inglês, excluir |
| Editor | título, abas *Conteúdo* (barra de formatação), *Campos e publicação* (formulário do tipo de página) e *Código-fonte* (arquivo inteiro); prévia ao vivo idêntica ao site; `Ctrl+S` salva |
| Mídia | envio por arrastar e soltar, galeria, cópia do código `![[midia/...]]` |
| Dados e Configuração | edição de `dados/*.yaml` e `site.yaml` com validação antes de salvar |
| Gerar site | verifica todas as páginas e gera o site em `previa/` |
| Lixeira e backup | restaura arquivos excluídos e baixa uma cópia completa do conteúdo (`.tar.gz`) |

O painel não tem banco de dados: lê e grava os próprios arquivos `.md` e `.yaml`. Se só o texto
muda, o cabeçalho original é mantido como estava; se um arquivo for alterado por fora depois de
aberto no painel, o salvamento é recusado com um aviso, para não sobrescrever a edição manual.

Proteção contra perda de texto: o que é digitado fica guardado no navegador até ser salvo (e é
oferecido de volta ao reabrir a página); cada salvamento guarda a versão anterior em `.historico/`
(até 30 por arquivo), com comparação e restauração pelo botão *Histórico*; excluir move para
`.lixeira/`. As duas pastas ficam na pasta do site e devem ir para o `.gitignore` dela.

Segurança: o servidor escuta apenas em `127.0.0.1`, exige a chave de acesso aleatória exibida no
terminal (convertida em cookie `HttpOnly`/`SameSite=Strict`), confere o cabeçalho `Host`, exige um
cabeçalho próprio em toda escrita, envia política de segurança de conteúdo (CSP) e
`Referrer-Policy: no-referrer`, restringe caminhos e tipos de arquivo à pasta do site, confere a
assinatura real de cada arquivo enviado e abre SVG isolado (`sandbox`).

### Usuários, banco de dados e backups

Com o Node 22.13 ou mais novo, o painel usa o SQLite embutido no próprio Node (`node:sqlite`,
sem dependência) em `<site>/.cms/cms.db`. Os arquivos `.md`/`.yaml` continuam sendo a fonte da
verdade: o banco guarda usuários, sessões, o registro de auditoria e um espelho do conteúdo, que
pode ser exportado de volta para arquivos sem perda. No Node 20 o painel funciona sem banco.

- **Usuários e papéis:** sem usuários, o acesso é pela chave do terminal (uso local). Ao criar o
  primeiro administrador (tela *Usuários* ou `cms usuario criar <login> --papel=admin`), a chave
  deixa de valer e o painel passa a pedir login. Os papéis são:
  - *administrador*: tudo;
  - *editor*: publica e exclui;
  - *autor*: só cria e edita os próprios rascunhos.

  O servidor confere a permissão em cada rota.
- **Senhas e sessões:**
  - senha com `scrypt`, mínimo de 10 caracteres;
  - bloqueio progressivo após 5 tentativas erradas, além de um limite de tentativas por endereço;
  - verificação em duas etapas (TOTP, compatível com Aegis, 2FAS e Google Authenticator), que não aceita o mesmo código duas vezes;
  - sessões expiram após 2 h sem uso ou 12 h no total;
  - o banco guarda só o hash do token;
  - mudar a senha ou o papel encerra as sessões abertas.
- **Registro de auditoria:** quem fez o quê e quando, com o SHA-256 do conteúdo antes e depois (tela *Registro*, só administradores).
- **Backups:**
  - automáticos, um por dia, ao abrir o painel;
  - rotação: 7 diários e 1 por semana durante 4 semanas;
  - manifesto com o SHA-256 de cada arquivo e cópia consistente do banco;
  - cifra AES-256-GCM opcional, ativada com a variável `CMS_BACKUP_SENHA`;
  - a restauração vai sempre para uma pasta nova.
- **Retenção:** configurável em `site.yaml`, com o padrão abaixo:
  ```yaml
  painel:
    versoes: 30
    lixeira_dias: 30
    backups_diarios: 7
    backups_semanais: 4
  ```

```
cms usuario criar|listar|remover|papel|senha|desbloquear|sem-2fa ...
cms db info|importar|exportar <pasta-nova>|verificar
cms backup criar|listar|verificar <arquivo>|restaurar <arquivo> <pasta-nova>|rotacionar
```

A pasta `.cms/` tem hashes de senha e backups: ela, `.historico/` e `.lixeira/` devem ficar no
`.gitignore` do site.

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
| `src/nucleo/` | núcleo (puro) | `yaml.js`, `realce.js` (realce de sintaxe), `tipos.js` (esquema e validação das páginas), `render.js` (markdown → HTML), `frontmatter.js` (cabeçalho ↔ formulário). Sem acesso a disco: roda no Node e no navegador; um teste impede imports de fora |
| `src/io/` | entrada | `site.js`: lê a pasta do site e resolve links, mídia, dados e gravações |
| `src/build/` | aplicação | `build.js` (geração do site), `pagina.js` (moldura: abas, idioma, statusline) |
| `src/dados/` | dados | `banco.js` (SQLite opcional e migrações), `seguranca.js` (scrypt, TOTP, SHA-256, AES-GCM), `contas.js` (usuários, papéis, sessões, auditoria), `espelho.js` (arquivos ↔ banco), `backup.js` (tar.gz, manifesto, rotação, restauração) |
| `src/painel/` | interface | `servidor.js` (servidor local do painel e API) e `ui/` (página, estilo e script do painel) |
| `bin/` | interface | `cms.mjs`: linha de comando (`build`, `previa`, `painel`, `usuario`, `db`, `backup`) |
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
- [x] painel de administração local (`cms painel`)
- [x] histórico de versões, recuperação de texto não salvo, lixeira e backup
- [x] banco de dados opcional (SQLite embutido no Node), usuários com papéis e 2FA, auditoria e backups automáticos cifrados
- [ ] adaptadores para PostgreSQL/MySQL e proteção de dados de formulários (LGPD)
- [ ] painel hospedado, salvando por commit na API do GitHub
- [ ] temas selecionáveis

## Como foi feito

A implementação foi acelerada com inteligência artificial. A arquitetura (a separação entre
conteúdo, motor e tema; o mesmo `render.js` para o build e para a prévia), o formato do
conteúdo, as decisões de segurança (escape de HTML, bloqueio de esquemas de URL, notas
privadas) e a revisão do código são de minha autoria.
