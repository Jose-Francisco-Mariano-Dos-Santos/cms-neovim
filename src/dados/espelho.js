// Espelho do conteúdo no banco: arquivos → banco (importar), banco → arquivos (exportar) e comparação.
// Ida e volta sem perda: o texto é guardado byte a byte e conferido por SHA-256.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { splitFrontmatter } from '../nucleo/render.js';
import { sha256 } from './seguranca.js';
import { transacao } from './banco.js';

const TEXTO = /\.(md|ya?ml)$/;

function arquivosTexto(dir, pre = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name.startsWith('.') ? []
    : e.isDirectory() ? arquivosTexto(join(dir, e.name), pre + e.name + '/') : TEXTO.test(e.name) ? [pre + e.name] : []);
}

function linha(rel, src) {
  const meta = rel.endsWith('.md') ? splitFrontmatter(src).meta : {};
  return { rel, src, hash: sha256(src), titulo: meta.titulo ?? null, tipo: meta.tipo ?? (rel.endsWith('.md') ? 'pagina' : 'dados'),
    lang: /\.en\.md$/.test(rel) ? 'en' : rel.endsWith('.md') ? 'pt' : null };
}

export function espelhar(db, rel, src) {
  if (!db || !TEXTO.test(rel)) return;
  const l = linha(rel, src);
  db.prepare(`INSERT INTO paginas (rel, src, hash, titulo, tipo, lang, atualizado) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(rel) DO UPDATE SET src = excluded.src, hash = excluded.hash, titulo = excluded.titulo, tipo = excluded.tipo, lang = excluded.lang, atualizado = excluded.atualizado`)
    .run(l.rel, l.src, l.hash, l.titulo, l.tipo, l.lang, Date.now());
}
export const desespelhar = (db, rel) => db?.prepare('DELETE FROM paginas WHERE rel = ?').run(rel);

// arquivos → banco; com limpar, remove do banco o que não existe mais em disco
export function importar(db, site, { limpar = true } = {}) {
  const pasta = join(site, 'conteudo');
  const rels = arquivosTexto(pasta);
  return transacao(db, () => {
    for (const rel of rels) espelhar(db, rel, readFileSync(join(pasta, rel), 'utf8'));
    let removidos = 0;
    if (limpar) {
      const existe = new Set(rels);
      for (const { rel } of db.prepare('SELECT rel FROM paginas').all()) if (!existe.has(rel)) { desespelhar(db, rel); removidos++; }
    }
    return { importados: rels.length, removidos };
  });
}

// banco → arquivos, numa pasta nova (nunca sobrescreve o site)
export function exportar(db, destino) {
  if (existsSync(destino) && readdirSync(destino).length) throw new Error(`${destino} já existe e não está vazia`);
  const linhas = db.prepare('SELECT rel, src, hash FROM paginas ORDER BY rel').all();
  for (const { rel, src, hash } of linhas) {
    if (rel.split('/').some(p => !p || p === '..' || p.startsWith('.'))) continue;
    if (sha256(src) !== hash) throw new Error(`${rel}: conteúdo no banco não confere com o hash (corrompido)`);
    const f = join(destino, 'conteudo', rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, src);
  }
  return { exportados: linhas.length };
}

// compara arquivos e banco: { soArquivo, soBanco, diferentes, iguais }
export function verificar(db, site) {
  const pasta = join(site, 'conteudo');
  const disco = new Map(arquivosTexto(pasta).map(rel => [rel, sha256(readFileSync(join(pasta, rel), 'utf8'))]));
  const banco = new Map(db.prepare('SELECT rel, hash, src FROM paginas').all().map(l => [l.rel, l]));
  const r = { soArquivo: [], soBanco: [], diferentes: [], corrompidos: [], iguais: 0 };
  for (const [rel, h] of disco) {
    const b = banco.get(rel);
    if (!b) r.soArquivo.push(rel); else if (b.hash !== h) r.diferentes.push(rel); else r.iguais++;
  }
  for (const [rel, b] of banco) {
    if (!disco.has(rel)) r.soBanco.push(rel);
    if (sha256(b.src) !== b.hash) r.corrompidos.push(rel);
  }
  return r;
}
