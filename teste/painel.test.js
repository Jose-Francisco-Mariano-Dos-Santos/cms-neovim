import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { iniciarPainel, caminhoSeguro } from '../src/painel/servidor.js';
import { separar, juntar, montarCabecalho, nomeDeArquivo } from '../src/nucleo/frontmatter.js';
import { parseYAML } from '../src/nucleo/yaml.js';

const EXEMPLO = join(dirname(fileURLToPath(import.meta.url)), '..', 'exemplo');
let P, SITE;

before(async () => {
  SITE = join(mkdtempSync(join(tmpdir(), 'cms-painel-')), 'site');
  cpSync(EXEMPLO, SITE, { recursive: true });
  P = await iniciarPainel(SITE, { porta: 0, saidaPrevia: join(SITE, '..', 'previa') });
});
after(() => P.server.close());

const cookie = () => `cms_painel=${P.token}`;
const req = (rota, { method = 'GET', body, raw, auth = true, xcms = true, headers = {} } = {}) => fetch(P.endereco + rota, {
  method, redirect: 'manual',
  headers: { ...(auth ? { cookie: cookie() } : {}), ...(xcms && method !== 'GET' ? { 'x-cms': '1' } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body ? JSON.stringify(body) : raw,
});

test('frontmatter: campos ↔ cabeçalho sem perder valores', () => {
  const meta = { titulo: 'Olá: mundo', tipo: 'projeto', stack: ['python', 'c, c++', 'node'], ordem: 2, rascunho: true, resumo: '#não é comentário', status: 'ativo', versao: '1.0', data: '2026-12' };
  const volta = parseYAML(montarCabecalho(meta));
  assert.deepEqual(volta, meta);
  const src = juntar({ meta, corpo: '# texto\n' });
  const s = separar(src);
  assert.equal(s.editavel, true);
  assert.deepEqual(s.meta, meta);
  assert.equal(s.corpo, '# texto\n');
});

test('frontmatter: cabeçalho com comentário ou lista em bloco não é reescrito pelo formulário', () => {
  assert.equal(separar('---\ntitulo: x # comentário\n---\ntexto').editavel, true); // comentário no fim da linha some no parse, mas…
  assert.equal(separar('---\n# só um comentário\ntitulo: x\n---\ntexto').editavel, false);
  assert.equal(separar('---\ntitulo: x\nitens:\n  - a: 1\n---\ntexto').editavel, false);
  // sem mudança no formulário, o cabeçalho original volta intacto
  for (const arq of ['---\ntitulo:   x   \ntags: [a,b]\n---\noi\n', '---\ntitulo: x\n---\n\n# oi\n']) {
    const s = separar(arq);
    assert.equal(juntar({ bruto: s.bruto, corpo: s.corpo, espaco: s.espaco }), arq);
  }
  assert.equal(nomeDeArquivo('Gerador de Sites (cms) — versão 2'), 'gerador-de-sites-cms-versao-2');
});

test('painel: caminhos fora da pasta do site são recusados', () => {
  for (const ruim of ['../site.yaml', '/etc/passwd', 'a/../../x', '.lixeira/x.md', 'a\\b.md', 'notas//x.md', ''])
    assert.throws(() => caminhoSeguro(join(SITE, 'conteudo'), ruim), /caminho/);
  assert.ok(caminhoSeguro(join(SITE, 'conteudo'), 'notas/x.md').endsWith(join('notas', 'x.md')));
});

test('painel: sem token não entra; com ?t= vira cookie; Host estranho é recusado', async () => {
  assert.equal((await req('/_painel/', { auth: false })).status, 401);
  assert.equal((await req('/_painel/api/estado', { auth: false })).status, 401);
  assert.equal((await req('/_painel/?t=errado', { auth: false })).status, 401);
  const r = await req(`/_painel/?t=${P.token}`, { auth: false });
  assert.equal(r.status, 303);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const status = await new Promise((ok, erro) => http.get(P.endereco + '/_painel/api/estado', { headers: { host: 'evil.example', cookie: cookie() } }, r => { r.resume(); ok(r.statusCode); }).on('error', erro));
  assert.equal(status, 403);
});

test('painel: escrita sem o cabeçalho X-CMS é recusada (formulário de outro site)', async () => {
  const r = await req('/_painel/api/novo', { method: 'POST', body: { titulo: 'x' }, xcms: false });
  assert.equal(r.status, 403);
});

test('painel: estado lista páginas, tipos, mídia e dados', async () => {
  const e = await (await req('/_painel/api/estado')).json();
  assert.ok(e.paginas.some(p => p.rel === 'notas/primeira.md'));
  assert.ok(e.tipos.projeto.campos.stack);
  assert.ok(Array.isArray(e.midia) && Array.isArray(e.dados));
});

test('painel: criar, editar, detectar edição externa (conflito) e mandar para a lixeira', async () => {
  let r = await req('/_painel/api/novo', { method: 'POST', body: { tipo: 'nota', titulo: 'Teste do Painel', pasta: 'notas' } });
  assert.equal(r.status, 201);
  const { rel } = await r.json();
  assert.equal(rel, 'notas/teste-do-painel.md');
  assert.equal((await req('/_painel/api/novo', { method: 'POST', body: { tipo: 'nota', titulo: 'Teste do Painel', pasta: 'notas' } })).status, 409);

  const a = await (await req('/_painel/api/arquivo?rel=' + rel)).json();
  assert.match(a.src, /tipo: nota/);
  r = await req('/_painel/api/arquivo', { method: 'PUT', body: { rel, src: a.src + '\nnovo parágrafo\n', versao: a.versao } });
  assert.equal(r.status, 200);
  const v2 = (await r.json()).versao;
  assert.match(readFileSync(join(SITE, 'conteudo', rel), 'utf8'), /novo parágrafo/);

  // alguém edita o arquivo no Neovim: o painel não pode sobrescrever sem avisar
  const abs = join(SITE, 'conteudo', rel);
  writeFileSync(abs, readFileSync(abs, 'utf8') + '\neditado à mão\n');
  utimesSync(abs, new Date(), new Date(Date.now() + 5000));
  r = await req('/_painel/api/arquivo', { method: 'PUT', body: { rel, src: 'sobrescreveria', versao: v2 } });
  assert.equal(r.status, 409);
  assert.match(readFileSync(abs, 'utf8'), /editado à mão/);

  r = await req('/_painel/api/excluir', { method: 'POST', body: { rel } });
  assert.equal(r.status, 200);
  assert.ok(!existsSync(abs));
  assert.ok(existsSync(join(SITE, (await r.json()).lixeira)));
});

test('painel: yaml inválido não é salvo; tipo de arquivo fora da lista é recusado', async () => {
  const r = await req('/_painel/api/config', { method: 'PUT', body: { src: 'nome: [aberto' } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /linha/);
  assert.equal((await req('/_painel/api/arquivo', { method: 'PUT', body: { rel: 'x.js', src: 'alert(1)' } })).status, 400);
  assert.equal((await req('/_painel/api/midia?nome=script.html', { method: 'POST', raw: 'x' })).status, 400);
});

test('painel: envio de mídia, prévia ao vivo e página renderizada na hora', async () => {
  let r = await req('/_painel/api/midia?nome=' + encodeURIComponent('Foto Nova.PNG'), { method: 'POST', raw: Buffer.from([137, 80, 78, 71]) });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).rel, 'midia/foto-nova.png');
  assert.equal((await req('/midia/foto-nova.png')).status, 200);

  r = await req('/_painel/api/previa', { method: 'POST', body: { rel: 'notas/primeira.md', src: '---\ntitulo: Prévia\ntipo: nota\ndata: 2026-01-01\n---\n# prévia ao vivo\n[[nao-existe]]\n' } });
  const p = await r.json();
  assert.match(p.html, /prévia ao vivo/);
  assert.ok(p.diagnosticos.some(d => d.sev === 'E' || d.sev === 'W'));

  r = await req('/notas/primeira/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<main id="buf">/);
  assert.equal((await req('/tema/everblush.css')).status, 200);
});

test('painel: histórico guarda a versão anterior a cada salvamento (sem duplicar salvamento idêntico)', async () => {
  const rel = 'notas/primeira.md';
  const ler = async () => (await req('/_painel/api/arquivo?rel=' + rel)).json();
  const lista = async () => (await (await req('/_painel/api/historico?rel=' + rel)).json()).versoes;
  const a = await ler();
  const n0 = (await lista()).length;
  let r = await req('/_painel/api/arquivo', { method: 'PUT', body: { rel, src: a.src + '\nversão nova\n', versao: a.versao } });
  assert.equal(r.status, 200);
  const vs = await lista();
  assert.equal(vs.length, n0 + 1);
  const velha = await (await req(`/_painel/api/historico/ver?rel=${rel}&id=${vs[0].id}`)).json();
  assert.equal(velha.src, a.src);
  const b = await ler();
  await req('/_painel/api/arquivo', { method: 'PUT', body: { rel, src: b.src, versao: b.versao } });
  assert.equal((await lista()).length, n0 + 1, 'salvar sem mudança não cria versão');
  assert.equal((await req(`/_painel/api/historico/ver?rel=${rel}&id=../../site.yaml`)).status, 400);
});

test('painel: lixeira lista e restaura; restaurar não sobrescreve arquivo existente', async () => {
  const { rel } = await (await req('/_painel/api/novo', { method: 'POST', body: { tipo: 'pagina', titulo: 'Para Restaurar' } })).json();
  await req('/_painel/api/excluir', { method: 'POST', body: { rel } });
  const { itens } = await (await req('/_painel/api/lixeira')).json();
  const it = itens.find(x => x.rel === rel);
  assert.ok(it);
  await req('/_painel/api/novo', { method: 'POST', body: { tipo: 'pagina', titulo: 'Para Restaurar' } });
  assert.equal((await req('/_painel/api/restaurar', { method: 'POST', body: { id: it.id } })).status, 409);
  await req('/_painel/api/excluir', { method: 'POST', body: { rel } });
  const r = await req('/_painel/api/restaurar', { method: 'POST', body: { id: it.id } });
  assert.equal(r.status, 200);
  assert.ok(existsSync(join(SITE, 'conteudo', rel)));
  assert.equal((await req('/_painel/api/restaurar', { method: 'POST', body: { id: 'x/../../site.yaml' } })).status, 400);
});

test('painel: backup .tar.gz contém site.yaml e o conteúdo', async () => {
  const r = await req('/_painel/api/backup');
  assert.equal(r.status, 200);
  const tar = gunzipSync(Buffer.from(await r.arrayBuffer()));
  const nomes = [];
  for (let o = 0; o + 512 <= tar.length; ) {
    const cab = tar.subarray(o, o + 512);
    if (!cab[0]) break;
    assert.equal(cab.subarray(257, 262).toString(), 'ustar');
    const nome = cab.subarray(0, 100).toString().replace(/\0.*$/s, '');
    const pre = cab.subarray(345, 500).toString().replace(/\0.*$/s, '');
    nomes.push(pre ? pre + '/' + nome : nome);
    const tamanho = parseInt(cab.subarray(124, 136).toString(), 8);
    o += 512 + Math.ceil(tamanho / 512) * 512;
  }
  assert.ok(nomes.includes('site.yaml'));
  assert.ok(nomes.includes('conteudo/notas/primeira.md'));
});

test('painel: envio com conteúdo diferente da extensão é recusado; cabeçalhos de segurança', async () => {
  const r = await req('/_painel/api/midia?nome=falso.png', { method: 'POST', raw: '<script>alert(1)</script>' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /não é PNG/);
  const ui = await req('/_painel/');
  assert.match(ui.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(ui.headers.get('referrer-policy'), 'no-referrer');
  await req('/_painel/api/midia?nome=d.svg', { method: 'POST', raw: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' });
  assert.match((await req('/midia/d.svg')).headers.get('content-security-policy'), /^sandbox/);
});
