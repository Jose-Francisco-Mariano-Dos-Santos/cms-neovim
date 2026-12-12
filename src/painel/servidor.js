// Painel de administração local (cms painel): servidor HTTP só no 127.0.0.1, sem dependências.
// Edita os MESMOS arquivos .md/.yaml que o Neovim/Obsidian: nada fica num banco de dados,
// então dá para alternar entre o painel e a edição à mão a qualquer momento.
//
// Segurança: só escuta no 127.0.0.1; exige um token aleatório (vira cookie HttpOnly/SameSite=Strict);
// confere o cabeçalho Host (contra DNS rebinding); escrita exige o cabeçalho X-CMS (bloqueia
// formulários de outros sites); todo caminho é validado para não sair da pasta do site;
// "excluir" move para <site>/.lixeira/ em vez de apagar.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, renameSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { abrirBanco, bancoDisponivel } from '../dados/banco.js';
import { criarContas, criarRegistro, pode, PAPEIS } from '../dados/contas.js';
import { espelhar, desespelhar, importar } from '../dados/espelho.js';
import { montarBackup, criarBackup, listarBackups, caminhoBackup, verificarBackup, restaurarBackup, backupAutomatico } from '../dados/backup.js';
import { splitFrontmatter } from '../nucleo/render.js';
import { join, resolve, dirname, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { carregarSite } from '../io/site.js';
import { construir } from '../build/build.js';
import { moldura } from '../build/pagina.js';
import { parseYAML } from '../nucleo/yaml.js';
import { TIPOS } from '../nucleo/tipos.js';
import { nomeDeArquivo } from '../nucleo/frontmatter.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = join(RAIZ, 'src', 'painel', 'ui');
const NUCLEO = join(RAIZ, 'src', 'nucleo');
const TEMA = join(RAIZ, 'tema');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.zip': 'application/zip',
};
const EXT_MIDIA = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.pdf', '.mp4', '.webm', '.mp3', '.zip', '.txt']);
// Assinatura (primeiros bytes) de cada tipo aceito: o envio precisa ser o que a extensão diz.
const ASSINATURA = {
  '.png': b => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  '.jpg': b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.gif': b => b.subarray(0, 3).toString('latin1') === 'GIF',
  '.webp': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  '.avif': b => b.subarray(4, 8).toString('latin1') === 'ftyp',
  '.pdf': b => b.subarray(0, 4).toString('latin1') === '%PDF',
  '.zip': b => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
  '.mp4': b => b.subarray(4, 8).toString('latin1') === 'ftyp',
  '.webm': b => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  '.mp3': b => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  '.svg': b => /<svg[\s>]/i.test(b.subarray(0, 4096).toString('utf8')),
  '.txt': b => !b.subarray(0, 4096).includes(0),
};
ASSINATURA['.jpeg'] = ASSINATURA['.jpg'];

// Política de segurança das páginas servidas pelo painel (o HTML gerado não usa script embutido).
const CSP = "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";
const SEGURANCA = { 'content-security-policy': CSP, 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };

const MAX_VERSOES = 30;
const CARIMBO = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
const carimbo = () => new Date().toISOString().replace(/[:.]/g, '-');

// página marcada como rascunho (autores só criam e editam rascunhos)
const ehRascunho = src => splitFrontmatter(src).meta.rascunho === true;
function comoRascunho(src) {
  if (ehRascunho(src)) return src;
  const linhas = String(src).split('\n');
  const fim = linhas[0] === '---' ? linhas.indexOf('---', 1) : -1;
  if (fim < 0) return `---\nrascunho: true\n---\n\n${src}`;
  const sem = linhas.filter((l, i) => !(i > 0 && i < fim && /^rascunho\s*:/.test(l)));
  sem.splice(sem.indexOf('---', 1), 0, 'rascunho: true');
  return sem.join('\n');
}

// tentativas de login por endereço (além do bloqueio por conta)
function limitador(max, janela) {
  const mapa = new Map();
  return chave => {
    const agora = Date.now();
    const lista = (mapa.get(chave) ?? []).filter(t => agora - t < janela);
    lista.push(agora); mapa.set(chave, lista);
    return lista.length <= max;
  };
}

function arquivosDe(dir, pre = '') {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name.startsWith('.') ? []
    : e.isDirectory() ? arquivosDe(join(dir, e.name), pre + e.name + '/') : [pre + e.name]);
}

const LIMITE_JSON = 2 * 1024 * 1024;
const LIMITE_MIDIA = 25 * 1024 * 1024;

class Falha extends Error { constructor(cod, msg) { super(msg); this.cod = cod; } }

// Caminho relativo seguro dentro de `base`: sem absolutos, sem .., sem arquivos ocultos.
export function caminhoSeguro(base, rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 300 || /[\\\0]/.test(rel) || rel.startsWith('/'))
    throw new Falha(400, 'caminho inválido');
  const partes = rel.split('/');
  if (partes.some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) throw new Falha(400, 'caminho inválido');
  const abs = resolve(base, rel);
  if (!abs.startsWith(resolve(base) + sep)) throw new Falha(400, 'caminho fora da pasta do site');
  return abs;
}

const versao = abs => { const s = statSync(abs); return `${Math.floor(s.mtimeMs)}-${s.size}`; };

function lerCorpo(req, limite) {
  return new Promise((ok, erro) => {
    const partes = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limite) { erro(new Falha(413, 'arquivo grande demais')); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', erro);
  });
}

export function iniciarPainel(pastaSite, { porta = 4321, host = '127.0.0.1', token = randomBytes(24).toString('hex'), saidaPrevia = join(RAIZ, 'previa'),
  banco = true, backupAuto = true, senhaBackup = process.env.CMS_BACKUP_SENHA || null } = {}) {
  const site0 = resolve(pastaSite);
  const CONTEUDO = join(site0, 'conteudo');
  const LIXEIRA = join(site0, '.lixeira');
  const HISTORICO = join(site0, '.historico');
  if (!existsSync(join(site0, 'site.yaml'))) throw new Error(`${site0} não tem site.yaml`);
  const tok = Buffer.from(token);
  let portaReal = porta;

  // dados: banco (se o Node tiver node:sqlite), contas, auditoria, retenção
  const db = banco ? abrirBanco(site0) : null;
  const contas = db ? criarContas(db) : null;
  const registro = criarRegistro(site0, db);
  const cfgPainel = (() => { try { return parseYAML(readFileSync(join(site0, 'site.yaml'), 'utf8')).painel ?? {}; } catch { return {}; } })();
  const MAX_V = Number(cfgPainel.versoes ?? MAX_VERSOES);
  const avisosInicio = [];
  if (db) importar(db, site0);
  // lixeira: itens mais velhos que painel.lixeira_dias (padrão 30) são apagados de vez
  if (existsSync(LIXEIRA)) {
    const limite = Date.now() - Number(cfgPainel.lixeira_dias ?? 30) * 864e5;
    for (const c of readdirSync(LIXEIRA).filter(c => CARIMBO.test(c)))
      if (statSync(join(LIXEIRA, c)).mtimeMs < limite) rmSync(join(LIXEIRA, c), { recursive: true, force: true });
  }
  if (backupAuto) {
    try {
      const b = backupAutomatico(site0, { db, senha: senhaBackup, diarios: cfgPainel.backups_diarios ?? 7, semanais: cfgPainel.backups_semanais ?? 4 });
      if (b) avisosInicio.push(`backup automático: .cms/backups/${b.nome}${b.cifrado ? '' : ' (sem cifra: defina CMS_BACKUP_SENHA para cifrar)'}`);
    } catch (e) { avisosInicio.push('backup automático falhou: ' + e.message); }
  }
  const modoUsuarios = () => !!contas?.temUsuarios();
  const tentativas = limitador(20, 5 * 60000);

  const cookie = (req, nome) => (req.headers.cookie ?? '').match(new RegExp(`(?:^|;\\s*)${nome}=([0-9a-f]+)`))?.[1];
  const LOCAL = { login: 'local', nome: 'Uso local', papel: 'admin', local: true };
  // quem está fazendo a requisição: usuário da sessão (modo com usuários) ou o dono da chave local
  function quem(req) {
    if (modoUsuarios()) return contas.sessao(cookie(req, 'cms_sessao'));
    const c = cookie(req, 'cms_painel');
    return c && c.length === token.length && timingSafeEqual(Buffer.from(c), tok) ? LOCAL : null;
  }
  const hostOk = req => [`127.0.0.1:${portaReal}`, `localhost:${portaReal}`, `[::1]:${portaReal}`].includes(req.headers.host);

  const json = (res, cod, obj) => { res.writeHead(cod, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const arquivo = (res, abs) => {
    if (!existsSync(abs) || !statSync(abs).isFile()) return json(res, 404, { erro: 'não encontrado' });
    const ext = extname(abs).toLowerCase();
    res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', ...SEGURANCA,
      // SVG pode conter script: aberto direto, roda isolado (sem acesso ao painel)
      ...(ext === '.svg' ? { 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'" } : {}) });
    res.end(readFileSync(abs));
  };

  const carregar = () => carregarSite(site0, { rascunhos: true });

  function diagnosticosDe(site, p) {
    try { return site.renderizar(p).diagnostics.filter(d => d.sev === 'E' || d.sev === 'W'); }
    catch (e) { return [{ line: 1, sev: 'E', msg: e.message }]; }
  }

  function estado() {
    const site = carregar();
    const paginas = site.todas.map(p => {
      const d = diagnosticosDe(site, p);
      const s = statSync(join(CONTEUDO, p.rel));
      return {
        rel: p.rel, caminho: p.caminho, lang: p.lang, titulo: p.titulo, url: p.url,
        tipo: p.meta.tipo ?? 'pagina', status: p.meta.status ?? null, rascunho: p.meta.rascunho === true,
        menu: p.meta.menu === true, resumo: p.meta.resumo ?? '', modificado: s.mtimeMs,
        erros: d.filter(x => x.sev === 'E').length, avisos: d.filter(x => x.sev === 'W').length,
        diagnosticos: d.slice(0, 20),
      };
    });
    const pastas = [...new Set(site.todas.map(p => p.caminho.includes('/') ? p.caminho.slice(0, p.caminho.lastIndexOf('/')) : ''))]
      .filter(p => !p.startsWith('midia') && !p.startsWith('dados')).sort();
    return {
      nome: site.cfg.nome ?? '', url: site.cfg.url ?? '', idiomas: site.cfg.idiomas ?? ['pt'], pasta: site0,
      tipos: Object.fromEntries(Object.entries(TIPOS).map(([k, t]) => [k, { desc: t.desc, campos: t.campos }])),
      paginas, pastas,
      midia: Object.entries(site.midia).map(([rel, m]) => ({ rel, url: m.url, tamanho: m.tamanho })).sort((a, b) => a.rel.localeCompare(b.rel)),
      dados: Object.keys(site.dados).sort(),
      errosDados: site.erros,
    };
  }

  function previa(rel, src) {
    const site = carregar();
    const lang = /\.en\.md$/.test(rel) ? 'en' : 'pt';
    const caminho = rel.replace(/(\.en)?\.md$/, '');
    let p = site.todas.find(q => q.rel === rel);
    p = p ? { ...p, src } : { rel, caminho, lang, src, meta: {}, url: '/', titulo: caminho };
    const r = site.renderizar(p, { diagnosticos: false });
    return { html: moldura(site, { ...p, meta: r.meta }, r), diagnosticos: diagnosticosDe(site, p) };
  }

  // chave do histórico: caminho relativo à pasta do site (conteudo/x.md ou site.yaml)
  const chaveHist = abs => abs.slice(site0.length + 1).split(sep).join('/');

  function guardarVersao(abs) {
    if (!existsSync(abs)) return;
    const dir = join(HISTORICO, chaveHist(abs));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, carimbo()), readFileSync(abs));
    const todas = readdirSync(dir).filter(n => CARIMBO.test(n)).sort();
    for (const velha of todas.slice(0, Math.max(0, todas.length - MAX_V))) rmSync(join(dir, velha));
  }

  // grava, guardando a versão anterior, registrando na auditoria e atualizando o espelho no banco
  function salvar(abs, texto, versaoEsperada, u = null, acao = 'salvar') {
    if (existsSync(abs) && versaoEsperada && versao(abs) !== versaoEsperada)
      throw new Falha(409, 'o arquivo foi alterado fora do painel (talvez no Neovim ou no Obsidian) desde que você o abriu. Recarregue para ver a versão atual.');
    const antes = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    if (antes === texto) return versao(abs); // nada mudou: sem versão nova
    guardarVersao(abs);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, texto);
    const chave = chaveHist(abs);
    registro.registrar(u?.login, acao, chave, { antes, depois: texto });
    if (chave.startsWith('conteudo/')) espelhar(db, chave.slice(9), texto);
    return versao(abs);
  }

  // autor: só mexe em rascunhos que ele mesmo criou
  function autorPodeEditar(u, rel, srcNovo) {
    if (u.papel !== 'autor') return;
    if (!ehRascunho(srcNovo)) throw new Falha(403, 'autores só podem salvar rascunhos; peça a um editor para publicar');
    const abs = caminhoSeguro(CONTEUDO, rel);
    if (!existsSync(abs)) return;
    if (!ehRascunho(readFileSync(abs, 'utf8'))) throw new Falha(403, 'esta página já está publicada; só editores podem alterá-la');
    const criou = db?.prepare("SELECT 1 FROM auditoria WHERE acao IN ('criar', 'traduzir') AND alvo = ? AND usuario = ? LIMIT 1").get('conteudo/' + rel, u.login);
    if (!criou) throw new Falha(403, 'autores só editam os rascunhos que criaram');
  }

  const absDeChave = rel => rel === 'site.yaml' ? join(site0, 'site.yaml') : caminhoSeguro(CONTEUDO, rel);

  function listarLixeira() {
    if (!existsSync(LIXEIRA)) return [];
    return readdirSync(LIXEIRA).filter(c => CARIMBO.test(c)).sort().reverse()
      .flatMap(c => arquivosDe(join(LIXEIRA, c)).map(rel => ({ id: `${c}/${rel}`, rel, quando: statSync(join(LIXEIRA, c)).mtimeMs })));
  }

  function limparVazias(dir, ate) {
    while (dir.startsWith(ate + sep) && existsSync(dir) && !readdirSync(dir).length) { rmdirSync(dir); dir = dirname(dir); }
  }

  function paraLixeira(abs, rel) {
    const destino = join(LIXEIRA, carimbo(), rel);
    mkdirSync(dirname(destino), { recursive: true });
    renameSync(abs, destino);
    return destino;
  }

  const setCookie = (nome, valor, maxAge = null) => `${nome}=${valor}; HttpOnly; SameSite=Strict; Path=/${maxAge != null ? `; Max-Age=${maxAge}` : ''}`;

  async function api(req, res, rota, q, u) {
    const metodo = req.method;
    const escrita = metodo !== 'GET';
    if (escrita && req.headers['x-cms'] !== '1') throw new Falha(403, 'requisição recusada');
    const corpoJSON = async () => { try { return JSON.parse((await lerCorpo(req, LIMITE_JSON)).toString('utf8') || '{}'); } catch (e) { if (e instanceof Falha) throw e; throw new Falha(400, 'JSON inválido'); } };
    const exigir = acao => { if (!u) throw new Falha(401, 'entre com seu usuário'); if (!pode(u.papel, acao)) throw new Falha(403, 'seu papel não permite esta ação'); };
    const conta = fn => { try { return fn(); } catch (e) { throw new Falha(e.cod ?? 400, e.message); } };

    // ----- sessão (públicas no modo com usuários) -----
    if (rota === 'eu' && metodo === 'GET') return json(res, 200, {
      modo: modoUsuarios() ? 'usuarios' : 'local', banco: !!db, bancoDisponivel: bancoDisponivel(), usuario: u,
      permissoes: u ? ['ler', 'editar', 'publicar', 'excluir', 'midia', 'dados', 'config', 'usuarios', 'registro', 'backup'].filter(a => pode(u.papel, a)) : [],
      papeis: PAPEIS, avisos: u ? avisosInicio : [] });

    if (rota === 'entrar' && metodo === 'POST') {
      if (!modoUsuarios()) throw new Falha(400, 'não há usuários cadastrados');
      if (!tentativas(req.socket.remoteAddress)) throw new Falha(429, 'muitas tentativas; espere alguns minutos');
      const { login, senha, codigo } = await corpoJSON();
      const r = contas.entrar(login, senha, codigo);
      if (!r.ok) {
        if (r.erro) registro.registrar(String(login ?? '').slice(0, 40), 'login-falhou', null, { detalhe: r.erro });
        return json(res, r.precisa2fa && !r.erro ? 200 : 401, { erro: r.erro, precisa2fa: !!r.precisa2fa });
      }
      registro.registrar(r.usuario.login, 'login');
      res.setHeader('set-cookie', setCookie('cms_sessao', r.token));
      return json(res, 200, { usuario: r.usuario });
    }

    if (rota === 'sair' && metodo === 'POST') {
      if (modoUsuarios()) { contas.sair(cookie(req, 'cms_sessao')); if (u) registro.registrar(u.login, 'logout'); }
      res.setHeader('set-cookie', [setCookie('cms_sessao', '0', 0), setCookie('cms_painel', '0', 0)]);
      return json(res, 200, {});
    }

    if (!u) throw new Falha(401, 'entre com seu usuário');

    // ----- conta própria -----
    if (rota.startsWith('conta/')) {
      if (u.local) throw new Falha(400, 'crie usuários para usar senhas e verificação em duas etapas');
      const b = await corpoJSON();
      if (rota === 'conta/senha') { conta(() => contas.mudarSenha(u.login, b.nova, { atual: b.atual })); registro.registrar(u.login, 'senha-alterada', u.login);
        res.setHeader('set-cookie', setCookie('cms_sessao', '0', 0)); return json(res, 200, { sair: true }); }
      if (rota === 'conta/2fa/iniciar') return json(res, 200, conta(() => contas.iniciar2fa(u.login)));
      if (rota === 'conta/2fa/confirmar') { conta(() => contas.confirmar2fa(u.login, b.codigo)); registro.registrar(u.login, '2fa-ativado', u.login); return json(res, 200, {}); }
      if (rota === 'conta/2fa/desativar') { conta(() => contas.desativar2fa(u.login, b.senha)); registro.registrar(u.login, '2fa-desativado', u.login); return json(res, 200, {}); }
    }

    // ----- usuários (admin; no modo local, cria o primeiro administrador) -----
    if (rota.startsWith('usuarios')) {
      exigir('usuarios');
      if (!contas) throw new Falha(400, 'usuários precisam do banco de dados (Node 22.13 ou mais novo)');
      if (rota === 'usuarios' && metodo === 'GET') return json(res, 200, { usuarios: contas.listar(), papeis: PAPEIS });
      const b = await corpoJSON();
      if (u.local && rota !== 'usuarios') throw new Falha(403, 'no modo local só é possível criar o primeiro administrador');
      if (rota === 'usuarios' && metodo === 'POST') {
        if (u.local && b.papel !== 'admin') throw new Falha(400, 'o primeiro usuário precisa ser administrador');
        const novo = conta(() => contas.criar(b));
        registro.registrar(u.login, 'usuario-criado', novo.login, { detalhe: novo.papel });
        return json(res, 201, { usuario: novo, entrar: u.local });
      }
      if (b.login === u.login && rota !== 'usuarios/desbloquear') throw new Falha(400, 'altere a sua própria conta em "Minha conta"');
      if (rota === 'usuarios/papel') { conta(() => contas.mudarPapel(b.login, b.papel)); registro.registrar(u.login, 'papel-alterado', b.login, { detalhe: b.papel }); return json(res, 200, {}); }
      if (rota === 'usuarios/remover') { conta(() => contas.remover(b.login)); registro.registrar(u.login, 'usuario-removido', b.login); return json(res, 200, {}); }
      if (rota === 'usuarios/desbloquear') { conta(() => contas.desbloquear(b.login)); registro.registrar(u.login, 'usuario-desbloqueado', b.login); return json(res, 200, {}); }
      if (rota === 'usuarios/senha') { conta(() => contas.mudarSenha(b.login, b.nova, { conferirAtual: false })); registro.registrar(u.login, 'senha-redefinida', b.login); return json(res, 200, {}); }
      if (rota === 'usuarios/2fa-desativar') { conta(() => contas.desativar2fa(b.login, null, { conferir: false })); registro.registrar(u.login, '2fa-desativado', b.login); return json(res, 200, {}); }
    }

    if (rota === 'registro' && metodo === 'GET') { exigir('registro'); return json(res, 200, { itens: registro.listar(Math.min(1000, Number(q.get('limite') ?? 300))) }); }

    // ----- backups -----
    if (rota === 'backups' && metodo === 'GET') { exigir('backup'); return json(res, 200, { backups: listarBackups(site0), cifra: !!senhaBackup }); }
    if (rota === 'backups' && metodo === 'POST') {
      exigir('backup');
      const r = criarBackup(site0, { db, senha: senhaBackup, tipo: 'manual' });
      registro.registrar(u.login, 'backup-criado', r.nome);
      return json(res, 201, r);
    }
    if (rota === 'backups/verificar' && metodo === 'POST') {
      exigir('backup');
      const { nome } = await corpoJSON();
      const f = conta(() => caminhoBackup(site0, nome));
      if (!existsSync(f)) throw new Falha(404, 'backup não encontrado');
      return json(res, 200, conta(() => verificarBackup(readFileSync(f), senhaBackup)));
    }
    if (rota === 'backups/restaurar' && metodo === 'POST') {
      exigir('config'); // só administrador
      const { nome } = await corpoJSON();
      const f = conta(() => caminhoBackup(site0, nome));
      if (!existsSync(f)) throw new Falha(404, 'backup não encontrado');
      const destino = `${site0}-restaurado-${carimbo().slice(0, 19)}`;
      const r = conta(() => restaurarBackup(readFileSync(f), destino, senhaBackup));
      registro.registrar(u.login, 'backup-restaurado', nome, { detalhe: destino });
      return json(res, 200, r);
    }
    if (rota === 'backups/baixar' && metodo === 'GET') {
      exigir('backup');
      const nome = q.get('nome');
      const f = conta(() => caminhoBackup(site0, nome));
      if (!existsSync(f)) throw new Falha(404, 'backup não encontrado');
      registro.registrar(u.login, 'backup-baixado', nome);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${nome}"`, 'cache-control': 'no-store' });
      return res.end(readFileSync(f));
    }

    if (rota === 'estado' && metodo === 'GET') { exigir('ler'); return json(res, 200, estado()); }

    if (rota === 'arquivo') {
      if (metodo === 'GET') {
        exigir('ler');
        const rel = q.get('rel'); const abs = caminhoSeguro(CONTEUDO, rel);
        if (!existsSync(abs)) throw new Falha(404, 'arquivo não encontrado');
        return json(res, 200, { rel, src: readFileSync(abs, 'utf8'), versao: versao(abs) });
      }
      if (metodo === 'PUT') {
        const { rel, src, versao: v } = await corpoJSON();
        if (typeof src !== 'string') throw new Falha(400, 'conteúdo ausente');
        if (!/\.(md|ya?ml)$/.test(rel ?? '')) throw new Falha(400, 'só arquivos .md ou .yaml são editáveis aqui');
        const abs = caminhoSeguro(CONTEUDO, rel);
        if (/\.ya?ml$/.test(rel)) { exigir('dados'); try { parseYAML(src); } catch (e) { throw new Falha(400, e.message); } }
        else {
          exigir('editar');
          autorPodeEditar(u, rel, src);
          if (!pode(u.papel, 'publicar') && existsSync(abs) && ehRascunho(readFileSync(abs, 'utf8')) && !ehRascunho(src)) throw new Falha(403, 'seu papel não permite publicar');
        }
        const nova = salvar(abs, src, v, u);
        return json(res, 200, { versao: nova, ...(rel.endsWith('.md') ? { diagnosticos: previa(rel, src).diagnosticos } : {}) });
      }
    }

    if (rota === 'config') {
      exigir('config');
      const abs = join(site0, 'site.yaml');
      if (metodo === 'GET') return json(res, 200, { rel: 'site.yaml', src: readFileSync(abs, 'utf8'), versao: versao(abs) });
      if (metodo === 'PUT') {
        const { src, versao: v } = await corpoJSON();
        try { parseYAML(src); } catch (e) { throw new Falha(400, e.message); }
        return json(res, 200, { versao: salvar(abs, src, v, u, 'configurar') });
      }
    }

    if (rota === 'novo' && metodo === 'POST') {
      exigir('editar');
      const { tipo = 'pagina', titulo, pasta = '', lang = 'pt', nome } = await corpoJSON();
      if (!TIPOS[tipo]) throw new Falha(400, 'tipo desconhecido');
      if (!titulo || typeof titulo !== 'string') throw new Falha(400, 'informe o título');
      const arq = nomeDeArquivo(nome || titulo) + (lang === 'en' ? '.en.md' : '.md');
      const rel = (pasta ? pasta.replace(/\/+$/, '') + '/' : '') + arq;
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (existsSync(abs)) throw new Falha(409, `já existe ${rel}`);
      const hoje = new Date().toISOString().slice(0, 10);
      const src = TIPOS[tipo].modelo(titulo.replace(/[\r\n]/g, ' ').trim(), hoje);
      salvar(abs, pode(u.papel, 'publicar') ? src : comoRascunho(src), null, u, 'criar');
      return json(res, 201, { rel });
    }

    if (rota === 'traduzir' && metodo === 'POST') {
      exigir('editar');
      const { rel } = await corpoJSON();
      if (!/\.md$/.test(rel ?? '') || /\.en\.md$/.test(rel)) throw new Falha(400, 'escolha a página em português');
      const abs = caminhoSeguro(CONTEUDO, rel);
      const relEn = rel.replace(/\.md$/, '.en.md');
      const absEn = caminhoSeguro(CONTEUDO, relEn);
      if (existsSync(absEn)) throw new Falha(409, `já existe ${relEn}`);
      if (!existsSync(abs)) throw new Falha(404, 'arquivo não encontrado');
      const src = readFileSync(abs, 'utf8');
      salvar(absEn, pode(u.papel, 'publicar') ? src : comoRascunho(src), null, u, 'traduzir');
      return json(res, 201, { rel: relEn });
    }

    if (rota === 'excluir' && metodo === 'POST') {
      exigir('excluir');
      const { rel } = await corpoJSON();
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new Falha(404, 'arquivo não encontrado');
      const antes = readFileSync(abs);
      const destino = paraLixeira(abs, rel);
      registro.registrar(u.login, 'excluir', 'conteudo/' + rel, { antes });
      desespelhar(db, rel);
      return json(res, 200, { lixeira: destino.slice(site0.length + 1) });
    }

    if (rota === 'midia' && metodo === 'POST') {
      exigir('midia');
      const original = q.get('nome') ?? '';
      const ext = extname(original).toLowerCase();
      if (!EXT_MIDIA.has(ext)) throw new Falha(400, `tipo de arquivo não aceito (${ext || 'sem extensão'})`);
      const nome = nomeDeArquivo(original.slice(0, -ext.length)) + ext;
      const rel = 'midia/' + nome;
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (existsSync(abs) && q.get('substituir') !== '1') throw new Falha(409, `já existe ${rel}`);
      const dados = await lerCorpo(req, LIMITE_MIDIA);
      if (!ASSINATURA[ext]?.(dados)) throw new Falha(400, `o conteúdo do arquivo não é ${ext.slice(1).toUpperCase()} (a extensão não corresponde ao tipo real)`);
      if (existsSync(abs)) { if (!pode(u.papel, 'excluir')) throw new Falha(403, 'seu papel não permite substituir arquivos'); guardarVersao(abs); }
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, dados);
      registro.registrar(u.login, 'midia', 'conteudo/' + rel, { depois: dados });
      return json(res, 201, { rel });
    }

    if (rota === 'previa' && metodo === 'POST') {
      exigir('ler');
      const { rel, src } = await corpoJSON();
      if (!/\.md$/.test(rel ?? '') || typeof src !== 'string') throw new Falha(400, 'prévia só de páginas .md');
      caminhoSeguro(CONTEUDO, rel);
      return json(res, 200, previa(rel, src));
    }

    if (rota === 'gerar' && metodo === 'POST') {
      exigir('ler');
      const r = construir(site0, saidaPrevia, { rascunhos: true });
      return json(res, 200, { ...r, saida: saidaPrevia });
    }

    if (rota === 'lixeira' && metodo === 'GET') { exigir('ler'); return json(res, 200, { pasta: LIXEIRA, itens: listarLixeira() }); }

    if (rota === 'restaurar' && metodo === 'POST') {
      exigir('excluir');
      const { id } = await corpoJSON();
      const [c, ...resto] = String(id ?? '').split('/');
      const rel = resto.join('/');
      if (!CARIMBO.test(c)) throw new Falha(400, 'item inválido');
      const origem = caminhoSeguro(join(LIXEIRA, c), rel);
      const destino = caminhoSeguro(CONTEUDO, rel);
      if (!existsSync(origem)) throw new Falha(404, 'item não está na lixeira');
      if (existsSync(destino)) throw new Falha(409, `já existe ${rel}; renomeie ou exclua o atual antes de restaurar`);
      mkdirSync(dirname(destino), { recursive: true });
      renameSync(origem, destino);
      limparVazias(dirname(origem), LIXEIRA);
      const dados = readFileSync(destino);
      registro.registrar(u.login, 'restaurar', 'conteudo/' + rel, { depois: dados });
      espelhar(db, rel, dados.toString('utf8'));
      return json(res, 200, { rel });
    }

    if (rota === 'historico' && metodo === 'GET') {
      exigir('ler');
      const abs = absDeChave(q.get('rel'));
      const dir = join(HISTORICO, chaveHist(abs));
      const ids = existsSync(dir) ? readdirSync(dir).filter(n => CARIMBO.test(n)).sort().reverse() : [];
      return json(res, 200, { versoes: ids.map(id => ({ id, tamanho: statSync(join(dir, id)).size,
        quando: Date.parse(id.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z')) })) });
    }

    if (rota === 'historico/ver' && metodo === 'GET') {
      exigir('ler');
      const abs = absDeChave(q.get('rel'));
      const id = q.get('id') ?? '';
      if (!CARIMBO.test(id)) throw new Falha(400, 'versão inválida');
      const f = join(HISTORICO, chaveHist(abs), id);
      if (!existsSync(f)) throw new Falha(404, 'versão não encontrada');
      return json(res, 200, { src: readFileSync(f, 'utf8') });
    }

    // cópia imediata para baixar (não fica guardada no servidor); cifrada se CMS_BACKUP_SENHA estiver definida
    if (rota === 'backup' && metodo === 'GET') {
      exigir('backup');
      const { dados, cifrado } = montarBackup(site0, { db: u.papel === 'admin' ? db : null, senha: senhaBackup });
      const nome = `backup-${carimbo().slice(0, 19)}.tar.gz${cifrado ? '.cms' : ''}`;
      registro.registrar(u.login, 'backup-baixado', nome);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${nome}"`, 'cache-control': 'no-store' });
      return res.end(dados);
    }

    throw new Falha(404, 'rota desconhecida');
  }

  // Páginas do site renderizadas na hora (com rascunhos): a prévia é o mesmo HTML do build.
  function sitePorUrl(res, caminho) {
    if (caminho.startsWith('/tema/')) return arquivo(res, caminhoSeguro(TEMA, caminho.slice(6)));
    if (caminho.startsWith('/midia/')) return arquivo(res, caminhoSeguro(join(CONTEUDO, 'midia'), decodeURIComponent(caminho.slice(7))));
    if (caminho === '/busca.json') {
      const site = carregar();
      const busca = {};
      for (const p of site.paginas) (busca[p.lang] ??= []).push({ url: p.url, titulo: p.titulo, resumo: p.meta.resumo ?? '', texto: '' });
      return json(res, 200, busca);
    }
    const site = carregar();
    let alvo = decodeURIComponent(caminho);
    if (!alvo.endsWith('/')) alvo += '/';
    const p = site.paginas.find(q => q.url === alvo);
    if (!p) { res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<p>Página não encontrada. <a href="/_painel/">Voltar ao painel</a></p>'); }
    const r = site.renderizar(p, { diagnosticos: false });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...SEGURANCA });
    res.end(moldura(site, p, r));
  }

  const server = createServer(async (req, res) => {
    try {
      if (!hostOk(req)) { res.writeHead(403); return res.end('host recusado'); }
      const u = new URL(req.url, 'http://local');
      const caminho = u.pathname;

      const comUsuarios = modoUsuarios();
      // modo local: /_painel/?t=CHAVE vira cookie e redireciona (a chave some da barra de endereço).
      // Com usuários cadastrados, a chave deixa de valer: entra-se com login e senha.
      if (u.searchParams.has('t')) {
        const t = u.searchParams.get('t');
        if (!comUsuarios && t.length === token.length && timingSafeEqual(Buffer.from(t), tok)) {
          res.writeHead(303, { 'set-cookie': setCookie('cms_painel', token), location: '/_painel/', 'referrer-policy': 'no-referrer' });
          return res.end();
        }
        if (comUsuarios) { res.writeHead(303, { location: '/_painel/', 'referrer-policy': 'no-referrer' }); return res.end(); }
      }
      const quemE = quem(req);
      const publico = caminho === '/_painel' || caminho === '/_painel/' || caminho.startsWith('/_painel/ui/') || caminho.startsWith('/_painel/nucleo/')
        || caminho === '/_painel/api/eu' || caminho === '/_painel/api/entrar' || caminho === '/_painel/api/sair';
      if (!quemE && !(comUsuarios && publico)) {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', ...SEGURANCA });
        return res.end(comUsuarios ? '<p>Entre pelo <a href="/_painel/">painel</a>.</p>'
          : '<p>Acesso negado. Abra o endereço completo (com <code>?t=…</code>) que o comando <code>cms painel</code> mostrou no terminal.</p>');
      }

      if (caminho === '/_painel' || caminho === '/_painel/') return arquivo(res, join(UI, 'index.html'));
      if (caminho.startsWith('/_painel/ui/')) return arquivo(res, caminhoSeguro(UI, caminho.slice(12)));
      if (caminho.startsWith('/_painel/nucleo/')) return arquivo(res, caminhoSeguro(NUCLEO, caminho.slice(16)));
      if (caminho.startsWith('/_painel/api/')) return await api(req, res, caminho.slice(13), u.searchParams, quemE);
      if (req.method !== 'GET') throw new Falha(405, 'método não permitido');
      return sitePorUrl(res, caminho);
    } catch (e) {
      if (!res.headersSent) json(res, e.cod ?? 500, { erro: e.cod ? e.message : `erro interno: ${e.message}` });
      else res.end();
    }
  });

  server.on('close', () => { try { db?.close(); } catch {} });

  return new Promise((ok, erro) => {
    server.once('error', e => { try { db?.close(); } catch {} erro(e); });
    server.listen(porta, host, () => {
      portaReal = server.address().port;
      const endereco = `http://127.0.0.1:${portaReal}`;
      ok({ server, token, porta: portaReal, endereco, url: modoUsuarios() ? `${endereco}/_painel/` : `${endereco}/_painel/?t=${token}`,
        modo: modoUsuarios() ? 'usuarios' : 'local', banco: !!db, avisos: avisosInicio });
    });
  });
}
