import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseYAML } from '../src/nucleo/yaml.js';
import { render, headings, slugify, plain } from '../src/nucleo/render.js';
import { highlightLine } from '../src/nucleo/realce.js';
import { carregarSite, urlDe } from '../src/io/site.js';

// conteúdo real para os testes de integração: $SITE ou ../portfolio (pula se não existir)
const RAIZ = process.env.SITE ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'portfolio');
const temSite = existsSync(join(RAIZ, 'site.yaml'));
const has = (s, part) => assert.ok(s.includes(part), `esperava encontrar:\n  ${part}\nem:\n  ${s.slice(0, 600)}`);
const hasnt = (s, part) => assert.ok(!s.includes(part), `não devia ter: ${part}`);

// ---------------- yaml ----------------
test('yaml: escalares, listas, mapas aninhados, blocos', () => {
  const y = parseYAML(`
titulo: "Olá: mundo"   # comentário
n: 3
ok: true
vazio: null
tags: [a, "b, c", 2]
mapa: {x: 1, y: dois}
itens:
  - nome: A
    sub:
      - 1
      - 2
  - nome: B
lista:
- um
- dois
texto: |
  linha 1
  linha 2
dobrado: >
  junta
  tudo
url: https://x.com/a#b
`);
  assert.equal(y.titulo, 'Olá: mundo');
  assert.equal(y.n, 3);
  assert.equal(y.ok, true);
  assert.equal(y.vazio, null);
  assert.deepEqual(y.tags, ['a', 'b, c', 2]);
  assert.deepEqual(y.mapa, { x: 1, y: 'dois' });
  assert.deepEqual(y.itens, [{ nome: 'A', sub: [1, 2] }, { nome: 'B' }]);
  assert.deepEqual(y.lista, ['um', 'dois']);
  assert.equal(y.texto, 'linha 1\nlinha 2');
  assert.equal(y.dobrado, 'junta tudo');
  assert.equal(y.url, 'https://x.com/a#b');
});

test('yaml: erro aponta a linha', () => {
  assert.throws(() => parseYAML('a: 1\nisso não é chave\n'), /linha 2/);
  assert.throws(() => parseYAML('a: "aberta\n'), /aspas/);
});

// ---------------- básico ----------------
test('cada linha do arquivo vira uma linha numerada com o mesmo número', () => {
  const src = '---\ntitulo: x\n---\n\n# a\ntexto\n\n- item';
  const r = render(src);
  for (let n = 1; n <= 8; n++) has(r.html, `id="L${n}"`);
  hasnt(r.html, 'id="L9"');
  assert.equal(r.meta.titulo, 'x');
});

test('frontmatter fica dobrado como um fold', () => {
  const r = render('---\ntitulo: Teste\ntipo: pagina\n---\n# a');
  has(r.html, '<details class="fold fmf">');
  has(r.html, '+--  4 linhas: Teste');
});

test('título com texto à direita e id para âncora', () => {
  const r = render('## Seção Ação :: direita');
  has(r.html, '<h2 class="ln h2" id="L1">');
  has(r.html, 'id="secao-acao"');
  has(r.html, '<span class="rt">direita</span>');
  assert.deepEqual(headings('# A\n```\n# não\n```\n## B :: x').map(h => h.id), ['a', 'b']);
});

test('ênfase, código, kbd, hex e tags', () => {
  const r = render('**n** *i* ~~r~~ ==m== `c *x*` <kbd>espaço</kbd> #e57474 `#67b0e8` #neovim snake_case_nome');
  has(r.html, '<strong>n</strong>');
  has(r.html, '<em>i</em>');
  has(r.html, '<del>r</del>');
  has(r.html, '<mark>m</mark>');
  has(r.html, '<code>c *x*</code>');
  has(r.html, '<kbd>espaço</kbd>');
  has(r.html, 'background:#e57474');
  has(r.html, 'background:#67b0e8');
  has(r.html, 'class="tag"');
  has(r.html, 'snake_case_nome');
  assert.deepEqual(r.tags, ['neovim']);
});

test('html do usuário é escapado e links perigosos são bloqueados', () => {
  const r = render('<script>alert(1)</script> [x](javascript:alert(1)) <img src=x onerror=alert(1)>');
  hasnt(r.html, '<script>');
  hasnt(r.html, '<img src=x');
  hasnt(r.html, 'href="javascript:');
  has(r.html, '&lt;script&gt;');
  assert.ok(r.diagnostics.some(d => d.sev === 'W' && /bloqueado/.test(d.msg)));
});

test('texto virtual com :: fora do código', () => {
  const r = render('linha :: nota\n`a :: b`');
  has(r.html, '<span class="vt">nota</span>');
  has(r.html, '<code>a :: b</code>');
});

// ---------------- comentários ----------------
test('nota privada %% nunca vai para o html nem para a busca', () => {
  const r = render('a %%segredo1%% b\n%% segredo2 %%\n%%\nsegredo3\n%%\nfim');
  for (const s of ['segredo1', 'segredo2', 'segredo3']) { hasnt(r.html, s); hasnt(r.text, s); }
  has(r.html, 'id="L6"');
  hasnt(r.html, 'id="L3"');
});

test('comentário html aparece como comentário, inclusive em várias linhas', () => {
  const r = render('<!-- um -->\n<!--\ndois\n-->');
  has(r.html, '<span class="cm">&lt;!-- um --&gt;</span>');
  has(r.html, '<span class="cm">dois</span>');
});

// ---------------- listas ----------------
test('listas, numeradas, tarefas e recuo pendurado', () => {
  const r = render('- a\n  - b\n1. c\n- [ ] d\n- [x] e');
  has(r.html, '<span class="mk">- </span>');
  has(r.html, 'style="--h:4ch"');
  has(r.html, '<span class="mk">1. </span>');
  has(r.html, '<span class="tk">☐</span>');
  has(r.html, '<span class="tk ok">☑</span>');
});

// ---------------- callouts ----------------
test('callouts viram diagnósticos com sinal; dobráveis viram fold', () => {
  const r = render('> [!aviso] cuidado\n> texto\n\n> [!erro]- fechado\n> dentro\n\n> citação');
  has(r.html, 'class="ln co cW"');
  has(r.html, '<span class="sg dW">W</span>');
  has(r.html, '<details class="fold"><summary>');
  has(r.html, '+--  2 linhas: erro: fechado');
  has(r.html, 'class="ln qt"');
});

// ---------------- tabelas ----------------
test('tabela com bordas, largura pela coluna mais larga e alinhamento', () => {
  const r = render('| a | bb |\n|---|---:|\n| **ccc** | d |');
  has(r.html, '┌─────┬─────┐');
  has(r.html, '├─────┼─────┤');
  has(r.html, '└─────┴─────┘');
  has(r.html, '<strong>ccc</strong>');
  has(r.html, '  d</span>');
  has(r.html, 'id="L3"');
});

// ---------------- código ----------------
test('realce de sintaxe com estado entre linhas', () => {
  const a = highlightLine('python', 'def f(x):  # c');
  has(a.html, '<span class="kw">def</span>');
  has(a.html, '<span class="fn">f</span>');
  has(a.html, '<span class="cm"># c</span>');
  const b = highlightLine('js', 'a /* abre', null);
  assert.ok(b.state);
  const c = highlightLine('js', 'fecha */ let', b.state);
  has(c.html, '<span class="kw">let</span>');
  has(highlightLine('diff', '+ novo').html, 'class="ad"');
});

test('bloco de código sem fechar gera aviso; matriz desenha colchetes', () => {
  assert.ok(render('```py\nx = 1').diagnostics.some(d => d.sev === 'W'));
  const m = render('```matriz A\n1 2\n3 4\n```');
  has(m.html, '⎡');
  has(m.html, '⎦');
  has(m.html, 'A = ');
});

// ---------------- links e embeds com contexto ----------------
const ctx = {
  resolve: t => t === 'projetos/x' || t === 'x' ? { url: '/projetos/x/', titulo: 'Projeto X', caminho: 'projetos/x', headings: [{ id: 'uso' }], meta: { tipo: 'projeto', resumo: 'faz x', stack: ['lua'] } } : null,
  arquivo: t => t === 'midia/a.png' ? { url: '/midia/a.png' } : t === 'midia/c.pdf' ? { url: '/midia/c.pdf', tamanho: 120000 } : null,
  dados: t => t === 'dados/d.yaml' ? { campos: ['a', 'b'], colunas: { pt: ['A', 'B'] }, itens: [{ a: 'um', b: 'dois', b_en: 'two' }] } : null,
  gravacao: n => n === 'g' ? { user: 'u', cwd: '~', steps: [['$', 'ls'], ['o', 'arquivo']] } : null,
};

test('[[links]] resolvidos, quebrados, com âncora e relativos .md', () => {
  const r = render('[[x]] [[projetos/x|texto]] [[nada]] [[x#uso]] [[x#falta]] [l](x.md) [[#t]]\n# t', ctx);
  has(r.html, '<a class="il" href="/projetos/x/">Projeto X</a>');
  has(r.html, '>texto</a>');
  has(r.html, 'class="il broken"');
  has(r.html, 'href="/projetos/x/#uso"');
  has(r.html, '<a class="il" href="#t">');
  const sev = r.diagnostics.map(d => d.sev).join('');
  assert.ok(sev.includes('E') && sev.includes('W'));
  has(r.html, '<span class="sg dE">E</span>');
  assert.equal(r.links.filter(l => l.target === 'projetos/x').length, 5);
});

test('links externos, e-mail e comando', () => {
  const r = render('[a](https://a.com) <mailto:x@y.z> https://b.com/c. [e](:e x)', ctx);
  has(r.html, '<a class="ext" href="https://a.com" rel="noopener">a</a>');
  has(r.html, 'class="mail"');
  has(r.html, 'href="https://b.com/c"');
  has(r.html, 'data-cmd=":e x"');
  has(r.html, 'href="/projetos/x/" data-cmd');
});

test('embeds: imagem, pdf, página, dados (com idioma), terminal, faltando', () => {
  const r = render('![[midia/a.png|legenda]]\n![[midia/c.pdf]]\n![[x]]\n![[dados/d.yaml]]\n```term g\n```\n![[midia/sumiu.png]]', { ...ctx, lang: 'en' });
  has(r.html, '<img src="/midia/a.png" alt="legenda" loading="lazy">');
  has(r.html, '120 KB');
  has(r.html, 'class="win card"');
  has(r.html, 'faz x');
  has(r.html, 'two');
  has(r.html, 'data-gravacao="g"');
  has(r.html, '<b>ls</b>');
  assert.ok(r.diagnostics.some(d => d.sev === 'E' && /sumiu/.test(d.msg)));
});

test('notas de rodapé e variáveis', () => {
  const r = render('a[^1] b[^2] {{v}} {{falta}}\n[^1]: nota', { vars: { v: 'valor' } });
  has(r.html, 'href="#fn-1"');
  has(r.html, 'id="fn-1"');
  has(r.html, 'valor');
  assert.equal(r.diagnostics.filter(d => d.sev === 'W').length, 2);
});

test('validação do frontmatter por tipo', () => {
  const r = render('---\ntitulo: x\ntipo: projeto\nstatus: talvez\ninventado: 1\n---\n');
  const msgs = r.diagnostics.map(d => `${d.sev}:${d.line}`);
  assert.ok(msgs.includes('E:1'), 'falta resumo/stack');
  assert.ok(msgs.includes('E:4'), 'status inválido na linha 4');
  assert.ok(msgs.includes('H:5'), 'campo extra na linha 5');
  assert.ok(render('---\ntipo: blog\n---').diagnostics.some(d => /não existe/.test(d.msg)));
});

test('diagnósticos podem ser escondidos (site publicado)', () => {
  const r = render('[[nada]]', { diagnosticos: false });
  hasnt(r.html, 'class="dg');
  assert.equal(r.diagnostics.length, 1);
});

test('utilitários', () => {
  assert.equal(slugify('Por que não WARP?'), 'por-que-nao-warp');
  assert.equal(plain('**a** [[x|b]] [c](u) `d`'), 'a b c d');
  assert.equal(urlDe('index', 'pt'), '/');
  assert.equal(urlDe('projetos/_index', 'en'), '/en/projetos/');
  assert.equal(urlDe('projetos/x', 'pt'), '/projetos/x/');
});

// ---------------- conteúdo real ----------------
test('conteúdo do site: todas as páginas renderizam sem erros nem avisos', { skip: !temSite && 'sem pasta do site' }, () => {
  const site = carregarSite(RAIZ);
  assert.deepEqual(site.erros, []);
  assert.ok(site.paginas.length >= 13);
  const problemas = [];
  for (const p of site.paginas) {
    const r = site.renderizar(p);
    for (const d of r.diagnostics) if (d.sev === 'E' || d.sev === 'W') problemas.push(`${p.rel}:${d.line} ${d.sev} ${d.msg}`);
  }
  assert.deepEqual(problemas, []);
});

test('conteúdo do site: página em inglês cai no português quando não há tradução', { skip: !temSite && 'sem pasta do site' }, () => {
  const site = carregarSite(RAIZ);
  assert.equal(site.resolve('ajuda/sintaxe', { lang: 'en' }).lang, 'pt');
  assert.equal(site.resolve('matrizes', { lang: 'en' }).url, '/en/projetos/matrizes/');
});
