// Backups: .tar.gz (formato ustar, sem dependências) com MANIFESTO.json (SHA-256 de cada arquivo),
// cifra opcional (AES-256-GCM), rotação (diários + semanais), verificação de integridade e restauração
// numa pasta NOVA (nunca por cima do site).

import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { sha256, cifrar, decifrar, estaCifrado } from './seguranca.js';

// ---------- tar (ustar) ----------
export function tarGz(itens) { // itens: [nome no arquivo, Buffer]
  const blocos = [];
  const campo = (cab, ini, tam, valor) => cab.write(valor, ini, tam, 'utf8');
  const octal = (n, tam) => n.toString(8).padStart(tam - 1, '0') + '\0';
  const agora = Math.floor(Date.now() / 1000);
  for (const [nome, dados] of itens) {
    let n = nome, prefixo = '';
    if (Buffer.byteLength(n) > 100) {
      const i = n.lastIndexOf('/', 155);
      if (i < 0 || Buffer.byteLength(n.slice(i + 1)) > 100) throw new Error(`nome longo demais para o backup: ${nome}`);
      prefixo = n.slice(0, i); n = n.slice(i + 1);
    }
    const cab = Buffer.alloc(512);
    campo(cab, 0, 100, n); campo(cab, 100, 8, '0000644\0'); campo(cab, 108, 8, '0000000\0'); campo(cab, 116, 8, '0000000\0');
    campo(cab, 124, 12, octal(dados.length, 12)); campo(cab, 136, 12, octal(agora, 12));
    campo(cab, 148, 8, '        '); campo(cab, 156, 1, '0'); campo(cab, 257, 6, 'ustar\0'); campo(cab, 263, 2, '00'); campo(cab, 345, 155, prefixo);
    let soma = 0; for (const b of cab) soma += b;
    campo(cab, 148, 8, soma.toString(8).padStart(6, '0') + '\0 ');
    blocos.push(cab, dados, Buffer.alloc((512 - (dados.length % 512)) % 512));
  }
  blocos.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocos));
}

export function lerTarGz(buf) {
  const tar = gunzipSync(buf);
  const out = [];
  for (let o = 0; o + 512 <= tar.length;) {
    const cab = tar.subarray(o, o + 512);
    if (!cab[0]) break;
    let soma = 0; for (let i = 0; i < 512; i++) soma += i >= 148 && i < 156 ? 32 : cab[i];
    if (soma !== parseInt(cab.subarray(148, 156).toString('latin1'), 8)) throw new Error('backup corrompido (cabeçalho tar inválido)');
    const txt = (a, b) => cab.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const nome = (txt(345, 500) ? txt(345, 500) + '/' : '') + txt(0, 100);
    const tamanho = parseInt(txt(124, 136), 8);
    if (cab[156] === 48 || cab[156] === 0) out.push({ nome, dados: Buffer.from(tar.subarray(o + 512, o + 512 + tamanho)) });
    o += 512 + Math.ceil(tamanho / 512) * 512;
  }
  return out;
}

// ---------- o que entra no backup ----------
function arquivosDe(dir, pre = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name.startsWith('.') ? []
    : e.isDirectory() ? arquivosDe(join(dir, e.name), pre + e.name + '/') : [pre + e.name]);
}

export function itensDoSite(site, db = null) {
  const itens = [['site.yaml', readFileSync(join(site, 'site.yaml'))]];
  for (const pasta of ['conteudo', 'gravacoes'])
    for (const rel of arquivosDe(join(site, pasta))) itens.push([`${pasta}/${rel}`, readFileSync(join(site, pasta, rel))]);
  if (db) { // cópia consistente do banco (usuários, auditoria), mesmo com o painel aberto
    const tmp = join(tmpdir(), `cms-db-${process.pid}-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    itens.push(['.cms/cms.db', readFileSync(tmp)]);
    rmSync(tmp, { force: true });
  }
  return itens;
}

// ---------- criar, listar, rotacionar ----------
const PASTA = site => join(site, '.cms', 'backups');
const NOME = /^(auto|manual)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})Z\.tar\.gz(\.cms)?$/;

export function montarBackup(site, { db = null, senha = null } = {}) {
  const itens = itensDoSite(site, db);
  const manifesto = { criado: new Date().toISOString(), formato: 1, arquivos: Object.fromEntries(itens.map(([n, d]) => [n, { sha256: sha256(d), tamanho: d.length }])) };
  const tgz = tarGz([['MANIFESTO.json', Buffer.from(JSON.stringify(manifesto, null, 1))], ...itens]);
  return { dados: senha ? cifrar(tgz, senha) : tgz, arquivos: itens.length, cifrado: !!senha };
}

export function criarBackup(site, { db = null, senha = null, tipo = 'manual' } = {}) {
  const dir = PASTA(site);
  mkdirSync(dir, { recursive: true });
  const { dados, arquivos, cifrado } = montarBackup(site, { db, senha });
  const nome = `${tipo}-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}Z.tar.gz${cifrado ? '.cms' : ''}`;
  const f = join(dir, nome);
  writeFileSync(f, dados);
  try { chmodSync(f, 0o600); } catch {}
  return { nome, arquivo: f, arquivos, cifrado, tamanho: dados.length };
}

export function listarBackups(site) {
  const dir = PASTA(site);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map(nome => ({ nome, m: nome.match(NOME) })).filter(x => x.m)
    .map(({ nome, m }) => ({ nome, tipo: m[1], quando: Date.parse(m[2].replace(/T(\d{2})-(\d{2})-(\d{2})$/, 'T$1:$2:$3Z')),
      cifrado: !!m[3], tamanho: statSync(join(dir, nome)).size }))
    .sort((a, b) => b.quando - a.quando);
}

export const caminhoBackup = (site, nome) => {
  if (!NOME.test(nome ?? '')) throw new Error('nome de backup inválido');
  return join(PASTA(site), nome);
};

// mantém os `diarios` automáticos mais recentes e mais um por semana, por `semanais` semanas; manuais nunca são apagados
export function rotacionar(site, { diarios = 7, semanais = 4 } = {}) {
  const autos = listarBackups(site).filter(b => b.tipo === 'auto');
  const manter = new Set(autos.slice(0, diarios).map(b => b.nome));
  const semanas = new Set();
  for (const b of autos.slice(diarios)) {
    const s = Math.floor(b.quando / (7 * 864e5));
    if (semanas.size < semanais && !semanas.has(s)) { semanas.add(s); manter.add(b.nome); }
  }
  const apagados = autos.filter(b => !manter.has(b.nome)).map(b => b.nome);
  for (const nome of apagados) rmSync(join(PASTA(site), nome));
  return apagados;
}

// backup automático: no máximo um por dia
export function backupAutomatico(site, { db = null, senha = null, diarios, semanais } = {}) {
  const ultimo = listarBackups(site).find(b => b.tipo === 'auto');
  if (ultimo && Date.now() - ultimo.quando < 864e5) return null;
  const r = criarBackup(site, { db, senha, tipo: 'auto' });
  rotacionar(site, { diarios, semanais });
  return r;
}

// ---------- verificar e restaurar ----------
export function abrirBackup(buf, senha = null) {
  const tgz = estaCifrado(buf) ? decifrar(buf, senha) : buf;
  const itens = lerTarGz(tgz);
  const man = itens.find(i => i.nome === 'MANIFESTO.json');
  if (!man) throw new Error('backup sem MANIFESTO.json');
  return { manifesto: JSON.parse(man.dados.toString('utf8')), itens: itens.filter(i => i !== man) };
}

export function verificarBackup(buf, senha = null) {
  const { manifesto, itens } = abrirBackup(buf, senha);
  const problemas = [];
  const vistos = new Set();
  for (const { nome, dados } of itens) {
    vistos.add(nome);
    const m = manifesto.arquivos[nome];
    if (!m) problemas.push(`${nome}: não consta no manifesto`);
    else if (m.sha256 !== sha256(dados)) problemas.push(`${nome}: conteúdo alterado ou corrompido`);
  }
  for (const nome of Object.keys(manifesto.arquivos)) if (!vistos.has(nome)) problemas.push(`${nome}: falta no backup`);
  return { ok: !problemas.length, arquivos: itens.length, criado: manifesto.criado, problemas };
}

export function restaurarBackup(buf, destino, senha = null) {
  const v = verificarBackup(buf, senha);
  if (!v.ok) throw new Error('backup com problemas; nada foi restaurado:\n' + v.problemas.join('\n'));
  const base = resolve(destino);
  if (existsSync(base) && readdirSync(base).length) throw new Error(`${base} já existe e não está vazia; escolha uma pasta nova`);
  const { itens } = abrirBackup(buf, senha);
  for (const { nome, dados } of itens) {
    const f = resolve(base, nome);
    if (!f.startsWith(base + sep) || nome.split('/').some(p => p === '..')) throw new Error(`caminho perigoso no backup: ${nome}`);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, dados);
  }
  return { restaurados: itens.length, destino: base };
}
