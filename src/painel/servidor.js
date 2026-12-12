// Painel de administração local (cms painel): servidor HTTP só no 127.0.0.1, sem dependências.
// Edita os MESMOS arquivos .md/.yaml que o Neovim/Obsidian: nada fica num banco de dados,
// então dá para alternar entre o painel e a edição à mão a qualquer momento.
//
// Segurança: só escuta no 127.0.0.1; exige um token aleatório (vira cookie HttpOnly/SameSite=Strict);
// confere o cabeçalho Host (contra DNS rebinding); escrita exige o cabeçalho X-CMS (bloqueia
// formulários de outros sites); todo caminho é validado para não sair da pasta do site;
// "excluir" move para <site>/.lixeira/ em vez de apagar.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync, renameSync, readdirSync } from 'node:fs';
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

export function iniciarPainel(pastaSite, { porta = 4321, host = '127.0.0.1', token = randomBytes(24).toString('hex'), saidaPrevia = join(RAIZ, 'previa') } = {}) {
  const site0 = resolve(pastaSite);
  const CONTEUDO = join(site0, 'conteudo');
  const LIXEIRA = join(site0, '.lixeira');
  if (!existsSync(join(site0, 'site.yaml'))) throw new Error(`${site0} não tem site.yaml`);
  const tok = Buffer.from(token);
  let portaReal = porta;

  const autenticado = req => {
    const m = (req.headers.cookie ?? '').match(/(?:^|;\s*)cms_painel=([0-9a-f]+)/);
    return m && m[1].length === token.length && timingSafeEqual(Buffer.from(m[1]), tok);
  };
  const hostOk = req => [`127.0.0.1:${portaReal}`, `localhost:${portaReal}`, `[::1]:${portaReal}`].includes(req.headers.host);

  const json = (res, cod, obj) => { res.writeHead(cod, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const arquivo = (res, abs) => {
    if (!existsSync(abs) || !statSync(abs).isFile()) return json(res, 404, { erro: 'não encontrado' });
    res.writeHead(200, { 'content-type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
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

  function salvar(abs, texto, versaoEsperada) {
    if (existsSync(abs) && versaoEsperada && versao(abs) !== versaoEsperada)
      throw new Falha(409, 'o arquivo foi alterado fora do painel (talvez no Neovim ou no Obsidian) desde que você o abriu. Recarregue para ver a versão atual.');
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, texto);
    return versao(abs);
  }

  function paraLixeira(abs, rel) {
    const destino = join(LIXEIRA, new Date().toISOString().replace(/[:.]/g, '-'), rel);
    mkdirSync(dirname(destino), { recursive: true });
    renameSync(abs, destino);
    return destino;
  }

  async function api(req, res, rota, q) {
    const metodo = req.method;
    const escrita = metodo !== 'GET';
    if (escrita && req.headers['x-cms'] !== '1') throw new Falha(403, 'requisição recusada');
    const corpoJSON = async () => { try { return JSON.parse((await lerCorpo(req, LIMITE_JSON)).toString('utf8') || '{}'); } catch (e) { if (e instanceof Falha) throw e; throw new Falha(400, 'JSON inválido'); } };

    if (rota === 'estado' && metodo === 'GET') return json(res, 200, estado());

    if (rota === 'arquivo') {
      if (metodo === 'GET') {
        const rel = q.get('rel'); const abs = caminhoSeguro(CONTEUDO, rel);
        if (!existsSync(abs)) throw new Falha(404, 'arquivo não encontrado');
        return json(res, 200, { rel, src: readFileSync(abs, 'utf8'), versao: versao(abs) });
      }
      if (metodo === 'PUT') {
        const { rel, src, versao: v } = await corpoJSON();
        if (typeof src !== 'string') throw new Falha(400, 'conteúdo ausente');
        if (!/\.(md|ya?ml)$/.test(rel ?? '')) throw new Falha(400, 'só arquivos .md ou .yaml são editáveis aqui');
        if (/\.ya?ml$/.test(rel)) { try { parseYAML(src); } catch (e) { throw new Falha(400, e.message); } }
        const abs = caminhoSeguro(CONTEUDO, rel);
        const nova = salvar(abs, src, v);
        return json(res, 200, { versao: nova, ...(rel.endsWith('.md') ? { diagnosticos: previa(rel, src).diagnosticos } : {}) });
      }
    }

    if (rota === 'config') {
      const abs = join(site0, 'site.yaml');
      if (metodo === 'GET') return json(res, 200, { rel: 'site.yaml', src: readFileSync(abs, 'utf8'), versao: versao(abs) });
      if (metodo === 'PUT') {
        const { src, versao: v } = await corpoJSON();
        try { parseYAML(src); } catch (e) { throw new Falha(400, e.message); }
        return json(res, 200, { versao: salvar(abs, src, v) });
      }
    }

    if (rota === 'novo' && metodo === 'POST') {
      const { tipo = 'pagina', titulo, pasta = '', lang = 'pt', nome } = await corpoJSON();
      if (!TIPOS[tipo]) throw new Falha(400, 'tipo desconhecido');
      if (!titulo || typeof titulo !== 'string') throw new Falha(400, 'informe o título');
      const arq = nomeDeArquivo(nome || titulo) + (lang === 'en' ? '.en.md' : '.md');
      const rel = (pasta ? pasta.replace(/\/+$/, '') + '/' : '') + arq;
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (existsSync(abs)) throw new Falha(409, `já existe ${rel}`);
      const hoje = new Date().toISOString().slice(0, 10);
      salvar(abs, TIPOS[tipo].modelo(titulo.replace(/[\r\n]/g, ' ').trim(), hoje));
      return json(res, 201, { rel });
    }

    if (rota === 'traduzir' && metodo === 'POST') {
      const { rel } = await corpoJSON();
      if (!/\.md$/.test(rel ?? '') || /\.en\.md$/.test(rel)) throw new Falha(400, 'escolha a página em português');
      const abs = caminhoSeguro(CONTEUDO, rel);
      const relEn = rel.replace(/\.md$/, '.en.md');
      const absEn = caminhoSeguro(CONTEUDO, relEn);
      if (existsSync(absEn)) throw new Falha(409, `já existe ${relEn}`);
      salvar(absEn, readFileSync(abs, 'utf8'));
      return json(res, 201, { rel: relEn });
    }

    if (rota === 'excluir' && metodo === 'POST') {
      const { rel } = await corpoJSON();
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new Falha(404, 'arquivo não encontrado');
      const destino = paraLixeira(abs, rel);
      return json(res, 200, { lixeira: destino.slice(site0.length + 1) });
    }

    if (rota === 'midia' && metodo === 'POST') {
      const original = q.get('nome') ?? '';
      const ext = extname(original).toLowerCase();
      if (!EXT_MIDIA.has(ext)) throw new Falha(400, `tipo de arquivo não aceito (${ext || 'sem extensão'})`);
      const nome = nomeDeArquivo(original.slice(0, -ext.length)) + ext;
      const rel = 'midia/' + nome;
      const abs = caminhoSeguro(CONTEUDO, rel);
      if (existsSync(abs) && q.get('substituir') !== '1') throw new Falha(409, `já existe ${rel}`);
      const dados = await lerCorpo(req, LIMITE_MIDIA);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, dados);
      return json(res, 201, { rel });
    }

    if (rota === 'previa' && metodo === 'POST') {
      const { rel, src } = await corpoJSON();
      if (!/\.md$/.test(rel ?? '') || typeof src !== 'string') throw new Falha(400, 'prévia só de páginas .md');
      caminhoSeguro(CONTEUDO, rel);
      return json(res, 200, previa(rel, src));
    }

    if (rota === 'gerar' && metodo === 'POST') {
      const r = construir(site0, saidaPrevia, { rascunhos: true });
      return json(res, 200, { ...r, saida: saidaPrevia });
    }

    if (rota === 'lixeira' && metodo === 'GET') {
      const itens = existsSync(LIXEIRA) ? readdirSync(LIXEIRA).sort().reverse() : [];
      return json(res, 200, { pasta: LIXEIRA, itens });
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
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(moldura(site, p, r));
  }

  const server = createServer(async (req, res) => {
    try {
      if (!hostOk(req)) { res.writeHead(403); return res.end('host recusado'); }
      const u = new URL(req.url, 'http://local');
      const caminho = u.pathname;

      // entrada: /_painel/?t=TOKEN vira cookie e redireciona (o token some da barra de endereço)
      if (u.searchParams.has('t')) {
        const t = u.searchParams.get('t');
        if (t.length === token.length && timingSafeEqual(Buffer.from(t), tok)) {
          res.writeHead(303, { 'set-cookie': `cms_painel=${token}; HttpOnly; SameSite=Strict; Path=/`, location: '/_painel/' });
          return res.end();
        }
      }
      if (!autenticado(req)) {
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
        return res.end('<p>Acesso negado. Abra o endereço completo (com <code>?t=…</code>) que o comando <code>cms painel</code> mostrou no terminal.</p>');
      }

      if (caminho === '/_painel' || caminho === '/_painel/') return arquivo(res, join(UI, 'index.html'));
      if (caminho.startsWith('/_painel/ui/')) return arquivo(res, caminhoSeguro(UI, caminho.slice(12)));
      if (caminho.startsWith('/_painel/nucleo/')) return arquivo(res, caminhoSeguro(NUCLEO, caminho.slice(16)));
      if (caminho.startsWith('/_painel/api/')) return await api(req, res, caminho.slice(13), u.searchParams);
      if (req.method !== 'GET') throw new Falha(405, 'método não permitido');
      return sitePorUrl(res, caminho);
    } catch (e) {
      if (!res.headersSent) json(res, e.cod ?? 500, { erro: e.cod ? e.message : `erro interno: ${e.message}` });
      else res.end();
    }
  });

  return new Promise((ok, erro) => {
    server.once('error', erro);
    server.listen(porta, host, () => {
      portaReal = server.address().port;
      const endereco = `http://127.0.0.1:${portaReal}`;
      ok({ server, token, porta: portaReal, endereco, url: `${endereco}/_painel/?t=${token}` });
    });
  });
}
