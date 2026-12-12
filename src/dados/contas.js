// Usuários, papéis, sessões, bloqueio por tentativas erradas, 2FA e registro de auditoria.
// Sem banco (Node 20): não há usuários (o painel usa a chave local) e a auditoria vai para .cms/auditoria.jsonl.

import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { hashSenha, conferirSenha, conferirFalso, validarSenha, novoSegredoTotp, conferirTotp, uriTotp, sha256, novoToken } from './seguranca.js';
import { transacao } from './banco.js';

export const PAPEIS = {
  admin:  { nome: 'Administrador', desc: 'tudo, inclusive usuários, configuração, registro e backups' },
  editor: { nome: 'Editor', desc: 'cria, edita, publica e exclui páginas, mídia e dados' },
  autor:  { nome: 'Autor', desc: 'cria e edita apenas rascunhos; não publica nem exclui' },
};

// o que cada papel pode fazer (o servidor confere em toda rota)
const PERMISSOES = {
  admin:  new Set(['ler', 'editar', 'publicar', 'excluir', 'midia', 'dados', 'config', 'usuarios', 'registro', 'backup']),
  editor: new Set(['ler', 'editar', 'publicar', 'excluir', 'midia', 'dados', 'backup']),
  autor:  new Set(['ler', 'editar', 'midia']),
};
export const pode = (papel, acao) => PERMISSOES[papel]?.has(acao) ?? false;

const MAX_FALHAS = 5;                 // a partir daqui, bloqueio progressivo
const OCIOSA = 2 * 60 * 60 * 1000;    // sessão expira após 2 h sem uso
const ABSOLUTA = 12 * 60 * 60 * 1000; // e no máximo 12 h depois do login

class ErroConta extends Error { constructor(msg, cod = 400) { super(msg); this.cod = cod; } }

const publico = u => u && ({ id: u.id, login: u.login, nome: u.nome ?? u.login, papel: u.papel, tem2fa: !!u.totp,
  bloqueado: u.bloqueado_ate > Date.now(), ultimo_login: u.ultimo_login, criado: u.criado });

export function criarContas(db) {
  const q = sql => db.prepare(sql);
  const porLogin = login => q('SELECT * FROM usuarios WHERE login = ?').get(String(login ?? ''));
  const admins = () => q("SELECT COUNT(*) n FROM usuarios WHERE papel = 'admin'").get().n;

  function exigir(login) { const u = porLogin(login); if (!u) throw new ErroConta('usuário não encontrado', 404); return u; }

  return {
    temUsuarios: () => q('SELECT COUNT(*) n FROM usuarios').get().n > 0,
    listar: () => q('SELECT * FROM usuarios ORDER BY login').all().map(publico),
    obter: login => publico(porLogin(login)),

    criar({ login, nome, senha, papel = 'autor' }) {
      if (!/^[a-z0-9._-]{3,40}$/i.test(login ?? '')) throw new ErroConta('login: 3 a 40 caracteres (letras, números, . _ -)');
      if (!PAPEIS[papel]) throw new ErroConta('papel inválido');
      const e = validarSenha(senha); if (e) throw new ErroConta(e);
      if (porLogin(login)) throw new ErroConta('já existe um usuário com esse login', 409);
      q('INSERT INTO usuarios (login, nome, senha, papel, criado) VALUES (?, ?, ?, ?, ?)')
        .run(login, String(nome ?? '').slice(0, 80) || null, hashSenha(senha), papel, Date.now());
      return publico(porLogin(login));
    },

    remover(login) {
      const u = exigir(login);
      if (u.papel === 'admin' && admins() <= 1) throw new ErroConta('não é possível remover o último administrador');
      q('DELETE FROM usuarios WHERE id = ?').run(u.id);
    },

    mudarPapel(login, papel) {
      const u = exigir(login);
      if (!PAPEIS[papel]) throw new ErroConta('papel inválido');
      if (u.papel === 'admin' && papel !== 'admin' && admins() <= 1) throw new ErroConta('é preciso manter pelo menos um administrador');
      transacao(db, () => {
        q('UPDATE usuarios SET papel = ? WHERE id = ?').run(papel, u.id);
        q('DELETE FROM sessoes WHERE usuario_id = ?').run(u.id); // permissões mudaram: entrar de novo
      });
    },

    mudarSenha(login, nova, { atual, conferirAtual = true } = {}) {
      const u = exigir(login);
      if (conferirAtual && !conferirSenha(atual ?? '', u.senha)) throw new ErroConta('senha atual incorreta', 403);
      const e = validarSenha(nova); if (e) throw new ErroConta(e);
      transacao(db, () => {
        q('UPDATE usuarios SET senha = ?, falhas = 0, bloqueado_ate = 0 WHERE id = ?').run(hashSenha(nova), u.id);
        q('DELETE FROM sessoes WHERE usuario_id = ?').run(u.id); // encerra as sessões abertas em outros lugares
      });
    },

    desbloquear: login => { const u = exigir(login); q('UPDATE usuarios SET falhas = 0, bloqueado_ate = 0 WHERE id = ?').run(u.id); },

    // { ok, usuario, token } | { erro } | { precisa2fa: true }
    entrar(login, senha, codigo) {
      const u = porLogin(login);
      const agora = Date.now();
      if (!u) { conferirFalso(senha ?? ''); return { erro: 'login ou senha incorretos' }; }
      if (u.bloqueado_ate > agora) return { erro: `muitas tentativas erradas: conta bloqueada por mais ${Math.ceil((u.bloqueado_ate - agora) / 60000)} min` };
      const falhar = () => {
        const f = u.falhas + 1;
        const bloqueio = f >= MAX_FALHAS ? agora + Math.min(60, 2 ** (f - MAX_FALHAS)) * 60000 : 0;
        q('UPDATE usuarios SET falhas = ?, bloqueado_ate = ? WHERE id = ?').run(f, bloqueio, u.id);
        return { erro: bloqueio ? 'muitas tentativas erradas: conta bloqueada temporariamente' : 'login ou senha incorretos' };
      };
      if (!conferirSenha(senha ?? '', u.senha)) return falhar();
      if (u.totp) {
        if (!codigo) return { precisa2fa: true };
        const passo = conferirTotp(u.totp, codigo, u.totp_passo);
        if (!passo) return { ...falhar(), precisa2fa: true, erro: 'código de verificação incorreto' };
        q('UPDATE usuarios SET totp_passo = ? WHERE id = ?').run(passo, u.id);
      }
      const token = novoToken();
      transacao(db, () => {
        q('UPDATE usuarios SET falhas = 0, bloqueado_ate = 0, ultimo_login = ? WHERE id = ?').run(agora, u.id);
        q('DELETE FROM sessoes WHERE expira < ?').run(agora);
        q('INSERT INTO sessoes (id, usuario_id, criada, uso, expira) VALUES (?, ?, ?, ?, ?)').run(sha256(token), u.id, agora, agora, agora + ABSOLUTA);
      });
      return { ok: true, usuario: publico(porLogin(login)), token };
    },

    // usuário da sessão (o banco guarda só o hash do token) ou null
    sessao(token) {
      if (!/^[0-9a-f]{64}$/.test(token ?? '')) return null;
      const agora = Date.now();
      const s = q('SELECT * FROM sessoes WHERE id = ?').get(sha256(token));
      if (!s) return null;
      if (s.expira < agora || s.uso + OCIOSA < agora) { q('DELETE FROM sessoes WHERE id = ?').run(s.id); return null; }
      q('UPDATE sessoes SET uso = ? WHERE id = ?').run(agora, s.id);
      return publico(q('SELECT * FROM usuarios WHERE id = ?').get(s.usuario_id));
    },

    sair: token => { if (token) q('DELETE FROM sessoes WHERE id = ?').run(sha256(token)); },

    iniciar2fa(login) {
      const u = exigir(login);
      const segredo = novoSegredoTotp();
      q('UPDATE usuarios SET totp_pendente = ? WHERE id = ?').run(segredo, u.id);
      return { segredo, uri: uriTotp(segredo, u.login) };
    },
    confirmar2fa(login, codigo) {
      const u = exigir(login);
      if (!u.totp_pendente) throw new ErroConta('comece a ativação da verificação em duas etapas de novo');
      const passo = conferirTotp(u.totp_pendente, codigo, 0);
      if (!passo) throw new ErroConta('código incorreto: confira o relógio do celular e tente de novo');
      q('UPDATE usuarios SET totp = totp_pendente, totp_pendente = NULL, totp_passo = ? WHERE id = ?').run(passo, u.id);
    },
    desativar2fa(login, senha, { conferir = true } = {}) {
      const u = exigir(login);
      if (conferir && !conferirSenha(senha ?? '', u.senha)) throw new ErroConta('senha incorreta', 403);
      q('UPDATE usuarios SET totp = NULL, totp_pendente = NULL, totp_passo = 0 WHERE id = ?').run(u.id);
    },
  };
}

// Registro de auditoria: quem fez o quê, quando, e o hash do conteúdo antes e depois.
export function criarRegistro(site, db) {
  const arq = join(site, '.cms', 'auditoria.jsonl');
  return {
    registrar(usuario, acao, alvo = null, { antes = null, depois = null, detalhe = null } = {}) {
      const h = x => (x == null ? null : sha256(x));
      const item = { quando: Date.now(), usuario: usuario ?? 'local', acao, alvo, antes: h(antes), depois: h(depois), detalhe };
      if (db) db.prepare('INSERT INTO auditoria (quando, usuario, acao, alvo, antes, depois, detalhe) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(item.quando, item.usuario, item.acao, item.alvo, item.antes, item.depois, item.detalhe);
      else { mkdirSync(join(site, '.cms'), { recursive: true }); appendFileSync(arq, JSON.stringify(item) + '\n'); }
    },
    listar(limite = 200) {
      if (db) return db.prepare('SELECT quando, usuario, acao, alvo, antes, depois, detalhe FROM auditoria ORDER BY id DESC LIMIT ?').all(limite);
      if (!existsSync(arq)) return [];
      return readFileSync(arq, 'utf8').trim().split('\n').filter(Boolean).slice(-limite).reverse().map(l => JSON.parse(l));
    },
  };
}
