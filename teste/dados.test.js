import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashSenha, conferirSenha, base32, deBase32, codigoTotp, conferirTotp, cifrar, decifrar, validarSenha } from '../src/dados/seguranca.js';
import { tarGz, lerTarGz, criarBackup, listarBackups, verificarBackup, restaurarBackup, rotacionar, montarBackup } from '../src/dados/backup.js';
import { abrirBanco, bancoDisponivel } from '../src/dados/banco.js';
import { criarContas, criarRegistro, pode } from '../src/dados/contas.js';
import { importar, exportar, verificar } from '../src/dados/espelho.js';

const EXEMPLO = join(dirname(fileURLToPath(import.meta.url)), '..', 'exemplo');
const novoSite = () => { const s = join(mkdtempSync(join(tmpdir(), 'cms-dados-')), 'site'); cpSync(EXEMPLO, s, { recursive: true }); return s; };
const semBanco = !bancoDisponivel() && `node:sqlite indisponível no Node ${process.version}`;

test('senhas: scrypt confere a certa e recusa a errada; regras mínimas', () => {
  const h = hashSenha('uma senha comprida');
  assert.match(h, /^scrypt\$/);
  assert.ok(conferirSenha('uma senha comprida', h));
  assert.ok(!conferirSenha('outra senha qualquer', h));
  assert.ok(validarSenha('curta'));
  assert.ok(validarSenha('aaaaaaaaaaaa'));
  assert.equal(validarSenha('frase longa o bastante'), null);
});

test('2FA: TOTP confere com o vetor da RFC 6238 e não aceita reuso do mesmo código', () => {
  const segredo = base32(Buffer.from('12345678901234567890'));
  assert.equal(segredo, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(deBase32(segredo), Buffer.from('12345678901234567890'));
  assert.equal(codigoTotp(segredo, 1, 8), '94287082');        // T = 59 s
  assert.equal(codigoTotp(segredo, 37037036, 8), '07081804'); // T = 1111111109 s
  const agora = 1111111109 * 1000;
  const c = codigoTotp(segredo, Math.floor(agora / 30000));
  const passo = conferirTotp(segredo, c, 0, agora);
  assert.ok(passo);
  assert.equal(conferirTotp(segredo, c, passo, agora), 0, 'o mesmo código não vale duas vezes');
  assert.equal(conferirTotp(segredo, '000000', 0, agora) && codigoTotp(segredo, Math.floor(agora / 30000)) !== '000000', 0);
});

test('cifra de backup: AES-256-GCM volta igual; senha errada ou byte alterado são detectados', () => {
  const dados = Buffer.from('conteúdo secreto'.repeat(50));
  const c = cifrar(dados, 'senha do backup');
  assert.deepEqual(decifrar(c, 'senha do backup'), dados);
  assert.throws(() => decifrar(c, 'senha errada'), /senha errada|corrompido/);
  c[c.length - 3] ^= 1;
  assert.throws(() => decifrar(c, 'senha do backup'), /senha errada|corrompido/);
});

test('backup: tar ida e volta, manifesto, alteração detectada, restauração só em pasta nova', () => {
  const itens = lerTarGz(tarGz([['a.txt', Buffer.from('a')], ['pasta/' + 'x'.repeat(120) + '/b.md', Buffer.from('b'.repeat(700))]]));
  assert.equal(itens.length, 2);
  assert.equal(itens[1].dados.toString(), 'b'.repeat(700));

  const site = novoSite();
  const b = criarBackup(site, { senha: 'senha do backup' });
  assert.ok(b.cifrado && b.nome.endsWith('.tar.gz.cms'));
  const buf = readFileSync(b.arquivo);
  assert.throws(() => verificarBackup(buf), /cifrado/);
  const v = verificarBackup(buf, 'senha do backup');
  assert.ok(v.ok, v.problemas.join());
  assert.ok(v.arquivos > 3);

  // alterar um arquivo dentro do backup (sem cifra) é detectado pelo manifesto
  const { dados } = montarBackup(site);
  const its = lerTarGz(dados);
  const alvo = its.find(i => i.nome === 'site.yaml');
  alvo.dados = Buffer.concat([alvo.dados, Buffer.from('\n# alterado')]);
  const adulterado = tarGz(its.map(i => [i.nome, i.dados]));
  const v2 = verificarBackup(adulterado);
  assert.ok(!v2.ok);
  assert.match(v2.problemas.join(), /site\.yaml/);
  assert.throws(() => restaurarBackup(adulterado, join(site, '..', 'r1')), /problemas/);

  const r = restaurarBackup(buf, join(site, '..', 'restaurado'), 'senha do backup');
  assert.equal(readFileSync(join(r.destino, 'site.yaml'), 'utf8'), readFileSync(join(site, 'site.yaml'), 'utf8'));
  assert.throws(() => restaurarBackup(buf, join(site, '..', 'restaurado'), 'senha do backup'), /não está vazia/);
});

test('backup: rotação mantém os diários recentes, um por semana e nunca apaga os manuais', () => {
  const site = novoSite();
  const dir = join(site, '.cms', 'backups');
  criarBackup(site, { tipo: 'manual' });
  const { dados } = montarBackup(site);
  for (let d = 0; d < 40; d++) {
    const t = new Date(Date.now() - d * 864e5).toISOString().slice(0, 19).replace(/:/g, '-');
    writeFileSync(join(dir, `auto-${t}Z.tar.gz`), dados);
  }
  rotacionar(site, { diarios: 7, semanais: 4 });
  const ficaram = listarBackups(site);
  assert.equal(ficaram.filter(b => b.tipo === 'manual').length, 1);
  assert.equal(ficaram.filter(b => b.tipo === 'auto').length, 11);
});

test('contas: criar, papéis, bloqueio progressivo, sessão, 2FA e último administrador', { skip: semBanco }, () => {
  const site = novoSite();
  const db = abrirBanco(site);
  const c = criarContas(db);
  assert.equal(c.temUsuarios(), false);
  c.criar({ login: 'ana', senha: 'senha da ana 123', papel: 'admin' });
  c.criar({ login: 'beto', senha: 'senha do beto 123', papel: 'autor' });
  assert.throws(() => c.criar({ login: 'ANA', senha: 'outra senha longa', papel: 'editor' }), /já existe/);
  assert.throws(() => c.remover('ana'), /último administrador/);
  assert.throws(() => c.mudarPapel('ana', 'editor'), /pelo menos um administrador/);
  assert.ok(pode('admin', 'usuarios') && !pode('editor', 'usuarios') && !pode('autor', 'publicar'));

  for (let i = 0; i < 4; i++) assert.match(c.entrar('beto', 'errada errada', null).erro, /incorretos/);
  assert.match(c.entrar('beto', 'errada errada', null).erro, /bloqueada/);
  assert.match(c.entrar('beto', 'senha do beto 123', null).erro, /bloqueada/, 'nem a senha certa entra durante o bloqueio');
  c.desbloquear('beto');
  const r = c.entrar('beto', 'senha do beto 123', null);
  assert.ok(r.ok);
  assert.equal(c.sessao(r.token).login, 'beto');
  assert.equal(c.sessao('0'.repeat(64)), null);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM sessoes').all()).includes(r.token), 'o banco guarda só o hash do token');
  c.mudarPapel('beto', 'editor');
  assert.equal(c.sessao(r.token), null, 'mudar o papel encerra as sessões');

  const { segredo } = c.iniciar2fa('ana');
  assert.throws(() => c.confirmar2fa('ana', '000000'), /incorreto/);
  c.confirmar2fa('ana', codigoTotp(segredo, Math.floor(Date.now() / 30000)));
  assert.equal(c.entrar('ana', 'senha da ana 123', null).precisa2fa, true);
  assert.equal(c.entrar('ana', 'senha da ana 123', '123456').ok, undefined);
  const passoSeguinte = Math.floor(Date.now() / 30000) + 1; // o código atual já foi usado na confirmação
  assert.ok(c.entrar('ana', 'senha da ana 123', codigoTotp(segredo, passoSeguinte)).ok);

  const reg = criarRegistro(site, db);
  reg.registrar('ana', 'salvar', 'conteudo/x.md', { antes: 'a', depois: 'b' });
  const [item] = reg.listar(1);
  assert.equal(item.acao, 'salvar');
  assert.equal(item.antes.length, 64);
  db.close();
});

test('espelho no banco: importar, exportar byte a byte e acusar diferenças', { skip: semBanco }, () => {
  const site = novoSite();
  const db = abrirBanco(site);
  const r = importar(db, site);
  assert.ok(r.importados >= 2);
  const destino = join(site, '..', 'exportado');
  exportar(db, destino);
  for (const rel of ['index.md', 'notas/primeira.md'])
    assert.equal(readFileSync(join(destino, 'conteudo', rel), 'utf8'), readFileSync(join(site, 'conteudo', rel), 'utf8'));
  assert.throws(() => exportar(db, destino), /não está vazia/);
  writeFileSync(join(site, 'conteudo', 'index.md'), readFileSync(join(site, 'conteudo', 'index.md'), 'utf8') + '\nmudou\n');
  writeFileSync(join(site, 'conteudo', 'nova.md'), '# nova\n');
  const v = verificar(db, site);
  assert.deepEqual(v.diferentes, ['index.md']);
  assert.deepEqual(v.soArquivo, ['nova.md']);
  db.prepare("UPDATE paginas SET src = 'adulterado' WHERE rel = 'notas/primeira.md'").run();
  assert.deepEqual(verificar(db, site).corrompidos, ['notas/primeira.md']);
  db.close();
});
