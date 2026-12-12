#!/usr/bin/env node
// Linha de comando do cms-neovim.
//   cms build  <pasta-do-site> [saída] [--rascunhos] [--estrito]   gera o site (saída padrão: <site>/_site)
//   cms previa [pasta-do-site]                                     gera em previa/ com rascunhos, para ver localmente
//   cms painel [pasta-do-site] [--porta=4321] [--sem-abrir]          painel de administração no navegador (só local)
//   cms usuario | db | backup ...                                  usuários, banco de dados e backups (ver USO)
// --estrito: termina com código 1 se houver erro (E) em alguma página (útil no CI).
// Pasta do site padrão: $SITE ou ../portfolio. Nos comandos usuario/db/backup: --site=<pasta>.

import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { construir } from '../src/build/build.js';
import { iniciarPainel } from '../src/painel/servidor.js';
import { abrirBanco, bancoDisponivel, arquivoDoBanco, versaoDoBanco } from '../src/dados/banco.js';
import { criarContas, criarRegistro, PAPEIS } from '../src/dados/contas.js';
import { importar, exportar, verificar } from '../src/dados/espelho.js';
import { criarBackup, listarBackups, verificarBackup, restaurarBackup, rotacionar } from '../src/dados/backup.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const [comando, ...resto] = process.argv.slice(2);
const flags = new Set(resto.filter(a => a.startsWith('--')));
const args = resto.filter(a => !a.startsWith('--'));
const flag = nome => [...flags].find(f => f.startsWith(`--${nome}=`))?.slice(nome.length + 3);
const sitePadrao = () => resolve(flag('site') ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));

const USO = `uso:
  cms build  <pasta-do-site> [saída] [--rascunhos] [--estrito]
  cms previa [pasta-do-site]
  cms painel [pasta-do-site] [--porta=4321] [--sem-abrir]

  cms usuario criar <login> [--papel=admin|editor|autor] [--nome="Nome"]
  cms usuario listar | remover <login> | papel <login> <papel> | senha <login> | desbloquear <login> | sem-2fa <login>

  cms db info | importar | exportar <pasta-nova> | verificar
  cms backup criar | listar | verificar <arquivo> | restaurar <arquivo> <pasta-nova> | rotacionar

  usuario/db/backup aceitam --site=<pasta> (padrão: $SITE ou ../portfolio).
  Senhas: digitadas sem eco, ou pela variável CMS_SENHA (automação). Backups cifrados: CMS_BACKUP_SENHA.`;

const sair = (msg, cod = 1) => { console.error(msg); process.exit(cod); };

function relatar(r, onde) {
  for (const d of r.diagnosticos) console.log(`${d.rel}:${d.line}: ${d.sev}: ${d.msg}`);
  console.log(`${r.paginas} páginas, ${r.tags} tags → ${onde} · ${r.erros} erros, ${r.avisos} avisos`);
}

// lê uma senha sem mostrar o que é digitado
async function perguntarSenha(texto) {
  if (process.env.CMS_SENHA) return process.env.CMS_SENHA;
  const s = process.stdin;
  if (!s.isTTY) { // senha vinda por pipe: primeira linha
    let dados = ''; for await (const c of s) dados += c;
    return dados.split(/\r?\n/)[0];
  }
  process.stdout.write(texto);
  return new Promise(ok => {
    s.setRawMode(true); s.resume(); s.setEncoding('utf8');
    let v = '';
    const ler = c => {
      for (const ch of c) {
        if (ch === '\r' || ch === '\n') { s.setRawMode(false); s.pause(); s.off('data', ler); process.stdout.write('\n'); return ok(v); }
        if (ch === '\u0003') { s.setRawMode(false); process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') v = v.slice(0, -1); else v += ch;
      }
    };
    s.on('data', ler);
  });
}

async function novaSenha() {
  const a = await perguntarSenha('nova senha (mín. 10 caracteres): ');
  if (!process.env.CMS_SENHA && process.stdin.isTTY && (await perguntarSenha('repita a senha: ')) !== a) sair('as senhas não conferem');
  return a;
}

function banco(site, { criar = true } = {}) {
  if (!bancoDisponivel()) sair(`o banco de dados precisa do Node 22.13 ou mais novo (este é ${process.version})`);
  const db = abrirBanco(site, { criar });
  if (!db) sair(`não há banco em ${arquivoDoBanco(site)}`);
  return db;
}

if (comando === 'build') {
  if (!args[0]) sair(USO, 2);
  const site = resolve(args[0]);
  const saida = resolve(args[1] ?? join(site, '_site'));
  const r = construir(site, saida, { rascunhos: flags.has('--rascunhos') });
  relatar(r, saida);
  if (flags.has('--estrito') && r.erros) process.exit(1);
} else if (comando === 'previa') {
  const site = resolve(args[0] ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
  const saida = join(RAIZ, 'previa');
  relatar(construir(site, saida, { rascunhos: true }), saida);
  console.log('ver: python3 -m http.server -d previa 8000  →  http://localhost:8000');
} else if (comando === 'painel') {
  const site = resolve(args[0] ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
  const porta = Number(flag('porta') ?? 4321);
  const p = await iniciarPainel(site, { porta });
  console.log(`painel de ${site}`);
  for (const a of p.avisos) console.log('  ' + a);
  if (!p.banco) console.log(`  sem banco de dados (Node ${process.version}): usuários e auditoria no banco precisam do Node 22.13+`);
  console.log(p.modo === 'usuarios'
    ? `  abra: ${p.url}  (entre com seu usuário) · Ctrl-C encerra`
    : `  abra: ${p.url}\n  (o endereço tem uma chave de acesso: não compartilhe) · Ctrl-C encerra`);
  if (!flags.has('--sem-abrir')) {
    const [cmd, ...a] = process.platform === 'win32' ? ['cmd', '/c', 'start', '""', p.url]
      : process.platform === 'darwin' ? ['open', p.url] : ['xdg-open', p.url];
    try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
  }
} else if (comando === 'usuario') {
  const site = sitePadrao();
  const db = banco(site);
  const contas = criarContas(db), reg = criarRegistro(site, db);
  const [acao, login, extra] = args;
  try {
    if (acao === 'listar') {
      const us = contas.listar();
      if (!us.length) console.log('nenhum usuário (o painel usa a chave local). Crie um: cms usuario criar <login> --papel=admin');
      for (const u of us) console.log(`${u.login.padEnd(20)} ${PAPEIS[u.papel].nome.padEnd(14)} ${u.tem2fa ? '2FA' : '   '} ${u.bloqueado ? 'BLOQUEADO' : ''}`);
    } else if (acao === 'criar' && login) {
      const papel = flag('papel') ?? (contas.temUsuarios() ? 'autor' : 'admin');
      if (!contas.temUsuarios() && papel !== 'admin') sair('o primeiro usuário precisa ser administrador (--papel=admin)');
      const u = contas.criar({ login, nome: flag('nome'), papel, senha: await novaSenha() });
      reg.registrar('terminal', 'usuario-criado', u.login, { detalhe: u.papel });
      console.log(`criado: ${u.login} (${PAPEIS[u.papel].nome}). O painel agora pede login e senha.`);
    } else if (acao === 'remover' && login) { contas.remover(login); reg.registrar('terminal', 'usuario-removido', login); console.log('removido: ' + login); }
    else if (acao === 'papel' && login && extra) { contas.mudarPapel(login, extra); reg.registrar('terminal', 'papel-alterado', login, { detalhe: extra }); console.log(`${login}: ${PAPEIS[extra].nome}`); }
    else if (acao === 'senha' && login) { contas.mudarSenha(login, await novaSenha(), { conferirAtual: false }); reg.registrar('terminal', 'senha-redefinida', login); console.log('senha alterada; sessões abertas foram encerradas'); }
    else if (acao === 'desbloquear' && login) { contas.desbloquear(login); reg.registrar('terminal', 'usuario-desbloqueado', login); console.log('desbloqueado: ' + login); }
    else if (acao === 'sem-2fa' && login) { contas.desativar2fa(login, null, { conferir: false }); reg.registrar('terminal', '2fa-desativado', login); console.log('verificação em duas etapas desativada para ' + login); }
    else sair(USO, 2);
  } catch (e) { sair('erro: ' + e.message); }
  db.close();
} else if (comando === 'db') {
  const site = sitePadrao();
  const [acao, destino] = args;
  if (acao === 'info') {
    if (!bancoDisponivel()) sair(`node:sqlite indisponível (Node ${process.version}); o painel funciona sem banco`, 0);
    const db = banco(site);
    const n = t => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
    console.log(`${arquivoDoBanco(site)} · versão do esquema ${versaoDoBanco(db)}\n  usuários: ${n('usuarios')} · sessões: ${n('sessoes')} · auditoria: ${n('auditoria')} · conteúdo espelhado: ${n('paginas')}`);
    db.close();
  } else if (acao === 'importar') { const db = banco(site); const r = importar(db, site); console.log(`importados ${r.importados} arquivos; removidos do banco ${r.removidos}`); db.close(); }
  else if (acao === 'exportar' && destino) { const db = banco(site, { criar: false }); const r = exportar(db, resolve(destino)); console.log(`exportados ${r.exportados} arquivos para ${resolve(destino)}/conteudo`); db.close(); }
  else if (acao === 'verificar') {
    const db = banco(site, { criar: false });
    const r = verificar(db, site);
    console.log(`iguais: ${r.iguais}`);
    for (const [k, rot] of [['soArquivo', 'só no disco'], ['soBanco', 'só no banco'], ['diferentes', 'diferentes'], ['corrompidos', 'CORROMPIDOS no banco']])
      for (const rel of r[k]) console.log(`${rot}: ${rel}`);
    db.close();
    if (r.corrompidos.length) process.exit(1);
  } else sair(USO, 2);
} else if (comando === 'backup') {
  const site = sitePadrao();
  const senha = process.env.CMS_BACKUP_SENHA || null;
  const [acao, arq, destino] = args;
  try {
    if (acao === 'criar') {
      const db = bancoDisponivel() ? abrirBanco(site, { criar: false }) : null;
      const r = criarBackup(site, { db, senha, tipo: 'manual' });
      db?.close();
      console.log(`${r.arquivo} · ${r.arquivos} arquivos · ${(r.tamanho / 1024).toFixed(0)} KB${r.cifrado ? ' · cifrado' : ' · SEM cifra (defina CMS_BACKUP_SENHA)'}`);
    } else if (acao === 'listar') {
      const bs = listarBackups(site);
      if (!bs.length) console.log('nenhum backup em .cms/backups/');
      for (const b of bs) console.log(`${b.nome}  ${(b.tamanho / 1024).toFixed(0).padStart(6)} KB  ${b.tipo}${b.cifrado ? ' · cifrado' : ''}`);
    } else if (acao === 'verificar' && arq) {
      const r = verificarBackup(readFileSync(resolve(arq)), senha);
      console.log(`${r.ok ? 'íntegro' : 'COM PROBLEMAS'} · ${r.arquivos} arquivos · criado em ${r.criado}`);
      for (const p of r.problemas) console.log('  ' + p);
      if (!r.ok) process.exit(1);
    } else if (acao === 'restaurar' && arq && destino) {
      const r = restaurarBackup(readFileSync(resolve(arq)), destino, senha);
      console.log(`${r.restaurados} arquivos restaurados em ${r.destino} (confira e copie o que precisar para o site)`);
    } else if (acao === 'rotacionar') { const a = rotacionar(site); console.log(a.length ? 'apagados: ' + a.join(', ') : 'nada a apagar'); }
    else sair(USO, 2);
  } catch (e) { sair('erro: ' + e.message); }
} else {
  console.error(USO);
  process.exit(comando ? 2 : 0);
}
