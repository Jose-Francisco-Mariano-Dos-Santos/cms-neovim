// Banco de dados opcional (SQLite embutido no Node ≥ 22.13, módulo node:sqlite; sem dependência).
// Fica em <site>/.cms/cms.db. Guarda o que não cabe bem em arquivo: usuários, sessões, registro de
// auditoria e um espelho do conteúdo (índice). Os arquivos .md/.yaml continuam sendo a fonte da verdade.
// Sem node:sqlite (Node 20), abrirBanco devolve null e o painel funciona como antes (modo local).

import { existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

let sqlite = null;
try {
  // o aviso "SQLite is an experimental feature" não interessa a quem usa o painel
  const emitir = process.emitWarning;
  process.emitWarning = (w, ...r) => (String(w).includes('SQLite') ? undefined : emitir.call(process, w, ...r));
  sqlite = await import('node:sqlite');
  process.emitWarning = emitir;
} catch { sqlite = null; }

export const bancoDisponivel = () => !!sqlite;
export const arquivoDoBanco = site => join(site, '.cms', 'cms.db');

// Cada item é uma migração; a posição é a versão (PRAGMA user_version). Nunca editar uma já publicada.
const MIGRACOES = [
  `CREATE TABLE usuarios (
     id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE, nome TEXT,
     senha TEXT NOT NULL, papel TEXT NOT NULL CHECK (papel IN ('admin', 'editor', 'autor')),
     totp TEXT, totp_pendente TEXT, totp_passo INTEGER NOT NULL DEFAULT 0,
     falhas INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0,
     criado INTEGER NOT NULL, ultimo_login INTEGER);
   CREATE TABLE sessoes (
     id TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     criada INTEGER NOT NULL, uso INTEGER NOT NULL, expira INTEGER NOT NULL);
   CREATE TABLE auditoria (
     id INTEGER PRIMARY KEY, quando INTEGER NOT NULL, usuario TEXT NOT NULL, acao TEXT NOT NULL,
     alvo TEXT, antes TEXT, depois TEXT, detalhe TEXT);
   CREATE INDEX auditoria_quando ON auditoria(quando);
   CREATE TABLE paginas (
     rel TEXT PRIMARY KEY, src TEXT NOT NULL, hash TEXT NOT NULL,
     titulo TEXT, tipo TEXT, lang TEXT, atualizado INTEGER NOT NULL);`,
];

export function abrirBanco(site, { criar = true } = {}) {
  if (!sqlite) return null;
  const arq = arquivoDoBanco(site);
  if (!existsSync(arq) && !criar) return null;
  mkdirSync(join(site, '.cms'), { recursive: true });
  const db = new sqlite.DatabaseSync(arq);
  try { chmodSync(arq, 0o600); } catch {} // tem hashes de senha: só o dono lê
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  for (; v < MIGRACOES.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRACOES[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}

export const versaoDoBanco = db => db.prepare('PRAGMA user_version').get().user_version;

// executa fn dentro de uma transação (tudo ou nada)
export function transacao(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
