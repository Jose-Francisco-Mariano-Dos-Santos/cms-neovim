// Interface do painel. Sem framework: DOM montado com h() (nunca innerHTML com dados do usuário).
// O cabeçalho/corpo dos .md é tratado com o mesmo núcleo do motor (frontmatter.js, yaml.js).
import { separar, juntar } from '/_painel/nucleo/frontmatter.js';
import { parseYAML } from '/_painel/nucleo/yaml.js';

const $app = document.getElementById('app');
const mostrar = (...els) => $app.replaceChildren(...els.filter(Boolean));
let E = null;          // estado do site (GET /estado)
let EU = null;         // sessão: modo (local | usuarios), usuário, permissões (GET /eu)
const podeFazer = acao => !!EU?.permissoes?.includes(acao);
let sair = null;       // função de limpeza da tela atual
let guardaSujo = null; // () => true se há alterações não salvas

// ---------- utilidades ----------
function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat(Infinity)) if (f != null && f !== false) el.append(f instanceof Node ? f : String(f));
  return el;
}

async function api(rota, { method = 'GET', body, raw } = {}) {
  const opt = { method, headers: {} };
  if (method !== 'GET') opt.headers['X-CMS'] = '1';
  if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
  if (raw) opt.body = raw;
  const r = await fetch('/_painel/api/' + rota, opt);
  const j = await r.json().catch(() => ({ erro: 'resposta inválida do servidor' }));
  if (r.status === 401 && EU?.modo === 'usuarios' && rota !== 'entrar') { telaLogin('Sua sessão terminou. Entre de novo.'); }
  if (!r.ok) throw Object.assign(new Error(j.erro || r.statusText), { cod: r.status });
  return j;
}

function avisar(msg, erro = false) {
  const el = h('div', { class: 'toast' + (erro ? ' erro' : ''), role: erro ? 'alert' : 'status' }, msg);
  const caixa = document.getElementById('avisos');
  caixa.append(el);
  while (caixa.children.length > 3) caixa.firstElementChild.remove();
  setTimeout(() => el.remove(), erro ? 8000 : 3500);
}
const falhou = e => avisar(e.message, true);

function dialogo(titulo, conteudo, botoes) {
  const d = document.getElementById('dialogo');
  return new Promise(ok => {
    d.replaceChildren(h('h2', {}, titulo), conteudo,
      h('div', { class: 'botoes' }, botoes.map(([rotulo, valor, cls]) =>
        h('button', { class: 'bt ' + (cls ?? ''), type: 'button', onclick: () => { d.close(); ok(valor); } }, rotulo))));
    d.onclose = () => ok(null);
    d.showModal();
  });
}
const confirmar = (titulo, texto, sim = 'Confirmar', cls = 'prim') =>
  dialogo(titulo, h('p', {}, texto), [['Cancelar', false], [sim, true, cls]]);

const tam = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
const quando = ms => {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return 'agora'; if (d < 3600) return `há ${Math.floor(d / 60)} min`;
  if (d < 86400) return `há ${Math.floor(d / 3600)} h`; return new Date(ms).toLocaleDateString('pt-BR');
};
const NOME_TIPO = { pagina: 'Página', projeto: 'Projeto', nota: 'Nota' };
const ESSENCIAIS = new Set(['tipo', 'resumo', 'stack', 'status', 'repo', 'demo', 'tags', 'data', 'rascunho', 'menu']);
const rotuloCampo = k => ({ titulo: 'Título', resumo: 'Resumo', stack: 'Tecnologias (stack)', status: 'Situação do projeto', repo: 'Repositório',
  demo: 'Demonstração', periodo: 'Período', destaque: 'Destaque', gravacao: 'Gravação de terminal', tags: 'Etiquetas (tags)', aliases: 'Outros nomes (aliases)',
  data: 'Data', atualizado: 'Atualizado em', rascunho: 'Rascunho (não publicar)', ordem: 'Ordem', menu: 'Aparece no menu', capa: 'Imagem de capa',
  serie: 'Série', tipo: 'Tipo' }[k] ?? k);

async function recarregarEstado() {
  E = await api('estado');
  document.getElementById('nome-site').textContent = E.nome;
  return E;
}

// ---------- roteador ----------
const ROTAS = { '': telaInicio, paginas: telaPaginas, editar: telaEditor, midia: telaMidia, dados: telaDados, config: telaConfig, gerar: telaGerar,
  lixeira: telaLixeira, usuarios: telaUsuarios, conta: telaConta, registro: telaRegistro, ajuda: telaAjuda };
let hashAtual = location.hash;

async function rotear() {
  if (guardaSujo?.() && !(await confirmar('Alterações não salvas', 'Sair desta tela e perder as alterações?', 'Sair sem salvar', 'perigo'))) {
    history.replaceState(null, '', hashAtual);
    return;
  }
  hashAtual = location.hash;
  sair?.(); sair = null; guardaSujo = null;
  const [secao, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const q = new URLSearchParams(qs ?? '');
  document.querySelectorAll('.lateral a').forEach(a => a.classList.toggle('at', a.dataset.secao === (secao === 'editar' ? 'paginas' : secao)));
  mostrar(h('p', { class: 'apagado' }, 'carregando…'));
  try { await (ROTAS[secao] ?? telaInicio)(q); } catch (e) { mostrar(h('p', { class: 'erro-campo' }, e.message)); }
  $app.focus({ preventScroll: true });
}
const ir = hash => { location.hash = hash; };

// ---------- painel inicial ----------
async function telaInicio() {
  await recarregarEstado();
  const ps = E.paginas;
  const problemas = ps.filter(p => p.erros || p.avisos);
  const recentes = [...ps].sort((a, b) => b.modificado - a.modificado).slice(0, 6);
  mostrar(
    h('h1', {}, 'Painel'),
    h('div', { class: 'cartoes' },
      cartao(ps.filter(p => p.lang === 'pt').length, 'páginas em português'),
      cartao(ps.filter(p => p.lang === 'en').length, 'páginas em inglês'),
      cartao(new Set(ps.filter(p => p.tipo === 'projeto').map(p => p.caminho)).size, 'projetos'),
      cartao(ps.filter(p => p.rascunho).length, 'rascunhos'),
      cartao(E.midia.length, 'arquivos de mídia'),
      cartao(problemas.reduce((n, p) => n + p.erros, 0), 'erros a corrigir')),
    h('h2', {}, 'Ações rápidas'),
    h('div', { class: 'barra-acoes' },
      h('button', { class: 'bt prim', onclick: () => novaPagina('pagina') }, '+ Nova página'),
      h('button', { class: 'bt prim', onclick: () => novaPagina('projeto') }, '+ Novo projeto'),
      h('button', { class: 'bt', onclick: () => novaPagina('nota') }, '+ Nova nota'),
      h('a', { class: 'bt', href: '#/midia' }, 'Enviar arquivo'),
      h('a', { class: 'bt', href: '#/gerar' }, 'Gerar site'),
      podeFazer('backup') ? h('a', { class: 'bt', href: '/_painel/api/backup', download: '', title: 'Baixa site.yaml, conteudo/ e gravacoes/ num arquivo .tar.gz' }, 'Baixar backup') : null),
    h('div', { class: 'duas' },
      h('div', {},
        h('h2', {}, 'Precisam de atenção'),
        problemas.length ? h('ul', { class: 'diags caixa' }, problemas.flatMap(p => p.diagnosticos.map(d =>
          h('li', { class: d.sev, onclick: () => ir(`#/editar?rel=${encodeURIComponent(p.rel)}&linha=${d.line}`) }, `${p.rel}:${d.line}  ${d.msg}`))))
          : h('p', { class: 'caixa ok-campo' }, 'Nenhum erro ou aviso nas páginas.')),
      h('div', {},
        h('h2', {}, 'Alterados recentemente'),
        h('table', {}, h('tbody', {}, recentes.map(p => h('tr', {},
          h('td', {}, h('a', { class: 'tit', href: `#/editar?rel=${encodeURIComponent(p.rel)}` }, p.titulo), h('span', { class: 'rel' }, p.rel)),
          h('td', { class: 'apagado' }, quando(p.modificado)))))))),
    h('h2', {}, 'Editar sem o painel'),
    h('div', { class: 'caixa info' },
      h('p', { style: 'margin-top:0' }, 'O painel não usa banco de dados: tudo fica em arquivos de texto na pasta ', h('code', {}, E.pasta + '/conteudo'), '.'),
      h('p', { style: 'margin-bottom:0' }, 'Você pode abrir esses arquivos no Neovim, no Obsidian ou em qualquer editor a qualquer momento. O painel sempre lê o que está no disco, e avisa se um arquivo aberto aqui for alterado por fora antes de salvar.')),
  );
}
const cartao = (n, r) => h('div', { class: 'cartao' }, h('div', { class: 'n' }, String(n)), h('div', { class: 'r' }, r));

// ---------- nova página ----------
async function novaPagina(tipo = 'pagina') {
  if (!E) await recarregarEstado();
  const fTipo = h('select', {}, Object.entries(E.tipos).map(([k, t]) => h('option', { value: k, selected: k === tipo }, `${NOME_TIPO[k] ?? k} — ${t.desc}`)));
  const fTitulo = h('input', { type: 'text', required: true, placeholder: 'ex.: Calculadora de matrizes' });
  const pastaPadrao = { projeto: 'projetos', nota: 'notas' };
  const fPasta = h('select', {}, h('option', { value: '' }, '(pasta principal)'), E.pastas.filter(Boolean).map(p => h('option', { value: p }, p + '/')), h('option', { value: '*' }, 'nova pasta…'));
  const fNovaPasta = h('input', { type: 'text', placeholder: 'nome-da-pasta', hidden: true });
  const fLang = h('select', {}, h('option', { value: 'pt' }, 'Português'), (E.idiomas.includes('en') ? h('option', { value: 'en' }, 'Inglês') : null));
  const ajustarPasta = () => { const v = pastaPadrao[fTipo.value]; if (v && E.pastas.includes(v)) fPasta.value = v; };
  fTipo.onchange = ajustarPasta; ajustarPasta();
  fPasta.onchange = () => { fNovaPasta.hidden = fPasta.value !== '*'; };
  const corpo = h('div', {},
    h('label', { class: 'campo' }, h('span', {}, 'Tipo'), fTipo),
    h('label', { class: 'campo' }, h('span', {}, 'Título'), fTitulo),
    h('label', { class: 'campo' }, h('span', {}, 'Pasta'), fPasta, fNovaPasta, h('small', {}, 'A pasta vira parte do endereço: projetos/x → /projetos/x/')),
    h('label', { class: 'campo' }, h('span', {}, 'Idioma'), fLang));
  setTimeout(() => fTitulo.focus(), 50);
  if (!(await dialogo('Novo conteúdo', corpo, [['Cancelar', false], ['Criar e editar', true, 'prim']]))) return;
  const pasta = fPasta.value === '*' ? fNovaPasta.value.trim().replace(/^\/+|\/+$/g, '') : fPasta.value;
  try {
    const r = await api('novo', { method: 'POST', body: { tipo: fTipo.value, titulo: fTitulo.value.trim(), pasta, lang: fLang.value } });
    avisar(`Criado: ${r.rel}`);
    ir(`#/editar?rel=${encodeURIComponent(r.rel)}`);
  } catch (e) { falhou(e); }
}

// ---------- lista de páginas ----------
async function telaPaginas(q) {
  await recarregarEstado();
  const busca = h('input', { type: 'search', placeholder: 'Buscar por título ou arquivo…', value: q.get('q') ?? '' });
  const fTipo = h('select', {}, h('option', { value: '' }, 'Todos os tipos'), Object.keys(E.tipos).map(k => h('option', { value: k }, NOME_TIPO[k] ?? k)));
  const fLang = h('select', {}, h('option', { value: '' }, 'Todos os idiomas'), E.idiomas.map(l => h('option', { value: l }, l === 'en' ? 'Inglês' : 'Português')));
  const fSit = h('select', {}, h('option', { value: '' }, 'Publicadas e rascunhos'), h('option', { value: 'pub' }, 'Só publicadas'), h('option', { value: 'ras' }, 'Só rascunhos'));
  const corpoTab = h('tbody');
  const tem = new Set(E.paginas.map(p => p.rel));

  function desenhar() {
    const t = busca.value.toLowerCase();
    const ps = E.paginas.filter(p => (!t || p.titulo.toLowerCase().includes(t) || p.rel.includes(t))
      && (!fTipo.value || p.tipo === fTipo.value) && (!fLang.value || p.lang === fLang.value)
      && (!fSit.value || (fSit.value === 'ras') === p.rascunho))
      .sort((a, b) => a.caminho.localeCompare(b.caminho) || (a.lang !== 'pt') - (b.lang !== 'pt'));
    corpoTab.replaceChildren(...ps.map(linha));
    if (!ps.length) corpoTab.append(h('tr', {}, h('td', { colspan: 7, class: 'apagado' }, 'Nada encontrado.')));
  }

  function linha(p) {
    const editar = `#/editar?rel=${encodeURIComponent(p.rel)}`;
    const relEn = p.rel.replace(/\.md$/, '.en.md');
    const traducao = p.lang === 'pt' && E.idiomas.includes('en') && !tem.has(relEn)
      ? h('button', { class: 'bt peq', title: 'Criar a versão em inglês (copia o texto atual para traduzir)', onclick: () => traduzir(p.rel) }, '+ inglês') : null;
    return h('tr', {},
      h('td', {}, h('button', { class: 'selo ' + (p.rascunho ? 'ras' : 'pub'), title: podeFazer('publicar') ? 'Clique para alternar' : 'Só editores publicam', disabled: !podeFazer('publicar'), onclick: () => alternarRascunho(p) }, p.rascunho ? 'Rascunho' : 'Publicada')),
      h('td', {}, h('a', { class: 'tit', href: editar }, p.titulo), h('span', { class: 'rel' }, p.rel)),
      h('td', {}, NOME_TIPO[p.tipo] ?? p.tipo, p.status ? h('span', { class: 'rel' }, p.status) : null),
      h('td', {}, p.lang.toUpperCase(), ' ', traducao),
      h('td', {}, p.erros ? h('span', { class: 'selo erro' }, `${p.erros} erro(s)`) : null, ' ', p.avisos ? h('span', { class: 'selo aviso' }, `${p.avisos} aviso(s)`) : null),
      h('td', { class: 'apagado' }, quando(p.modificado)),
      h('td', {}, h('div', { class: 'barra-acoes', style: 'margin:0;flex-wrap:nowrap' },
        h('a', { class: 'bt peq', href: editar }, 'Editar'),
        h('a', { class: 'bt peq', href: p.url, target: '_blank', rel: 'noopener' }, 'Ver'),
        podeFazer('excluir') ? h('button', { class: 'bt peq perigo', onclick: () => excluir(p.rel, p.titulo) }, 'Excluir') : null)));
  }

  async function traduzir(rel) {
    try { const r = await api('traduzir', { method: 'POST', body: { rel } }); avisar('Versão em inglês criada; traduza o texto.'); ir(`#/editar?rel=${encodeURIComponent(r.rel)}`); }
    catch (e) { falhou(e); }
  }
  async function excluir(rel, titulo) {
    if (!(await confirmar('Excluir', `Mover "${titulo}" (${rel}) para a lixeira? O arquivo vai para a pasta .lixeira do site e pode ser recuperado de lá.`, 'Mover para a lixeira', 'perigo'))) return;
    try { await api('excluir', { method: 'POST', body: { rel } }); avisar('Movido para a lixeira.'); await telaPaginas(q); } catch (e) { falhou(e); }
  }
  async function alternarRascunho(p) {
    try {
      const a = await api('arquivo?rel=' + encodeURIComponent(p.rel));
      const s = separar(a.src);
      if (!s.editavel) return avisar('Este cabeçalho tem formatação avançada; altere "rascunho" pelo editor (aba Código-fonte).', true);
      const meta = { ...s.meta, rascunho: !p.rascunho || undefined };
      await api('arquivo', { method: 'PUT', body: { rel: p.rel, versao: a.versao, src: s.tem || meta.rascunho ? juntar({ meta, corpo: s.corpo, espaco: s.tem ? s.espaco : true }) : s.corpo } });
      avisar(p.rascunho ? 'Página publicada (aparece no próximo build).' : 'Página marcada como rascunho.');
      await telaPaginas(q);
    } catch (e) { falhou(e); }
  }

  for (const el of [busca, fTipo, fLang, fSit]) el.addEventListener('input', desenhar);
  mostrar(
    h('h1', {}, 'Páginas'),
    h('div', { class: 'barra-acoes' }, h('button', { class: 'bt prim', onclick: () => novaPagina() }, '+ Novo'), h('span', { class: 'sp' }), h('div', { class: 'filtros' }, busca, fTipo, fLang, fSit)),
    h('table', {}, h('thead', {}, h('tr', {}, ['Situação', 'Título', 'Tipo', 'Idioma', 'Problemas', 'Alterada', ''].map(t => h('th', {}, t)))), corpoTab));
  desenhar();
}

// ---------- editor ----------
async function telaEditor(q) {
  const rel = q.get('rel');
  if (!E) await recarregarEstado();
  const a = await api('arquivo?rel=' + encodeURIComponent(rel));
  const pag = E.paginas.find(p => p.rel === rel);
  const st = { versao: a.versao, modo: 'conteudo', metaMudou: false, sujo: false, ...separar(a.src) };
  let ordemOriginal = Object.keys(st.meta);

  const campos = () => E.tipos[st.meta.tipo ?? 'pagina']?.campos ?? E.tipos.pagina.campos;
  const fonte = () => {
    if (st.modo === 'codigo') return taCodigo.value;
    if (st.metaMudou && st.editavel) return juntar({ meta: st.meta, corpo: st.corpo, espaco: st.tem ? st.espaco : true, ordem: [...ordemOriginal, ...Object.keys(campos())] });
    return st.tem ? juntar({ bruto: st.bruto, corpo: st.corpo, espaco: st.espaco }) : st.corpo;
  };
  // rascunho automático no navegador: protege contra fechar a aba, queda de energia ou travamento
  const chaveRascunho = 'cms-rascunho:' + rel;
  let tRascunho = null;
  const guardarRascunho = () => { clearTimeout(tRascunho); tRascunho = setTimeout(() => {
    try { localStorage.setItem(chaveRascunho, JSON.stringify({ src: fonte(), base: st.versao, quando: Date.now() })); } catch {}
  }, 800); };
  const apagarRascunho = () => { clearTimeout(tRascunho); try { localStorage.removeItem(chaveRascunho); } catch {} };
  const marcarSujo = () => { st.sujo = true; estadoEl.textContent = '● alterações não salvas'; estadoEl.className = 'sujo'; agendarPrevia(); guardarRascunho(); };
  guardaSujo = () => st.sujo;

  // título (campo grande, como em painéis de CMS)
  const fTitulo = h('input', { type: 'text', class: 'ed-titulo', value: st.meta.titulo ?? '', placeholder: 'Título', disabled: !st.editavel,
    oninput: () => { st.meta.titulo = fTitulo.value; st.metaMudou = true; marcarSujo(); } });

  // aba conteúdo
  const taCorpo = h('textarea', { class: 'codigo ed-texto quebra', spellcheck: 'true', lang: rel.endsWith('.en.md') ? 'en' : 'pt-BR',
    oninput: () => { st.corpo = taCorpo.value; marcarSujo(); } });
  taCorpo.value = st.corpo;
  const envolver = (antes, depois = antes, exemplo = 'texto') => () => {
    const { selectionStart: i, selectionEnd: f, value: v } = taCorpo;
    const sel = v.slice(i, f) || exemplo;
    taCorpo.setRangeText(antes + sel + depois, i, f, 'end');
    taCorpo.selectionStart = i + antes.length; taCorpo.selectionEnd = i + antes.length + sel.length;
    taCorpo.focus(); taCorpo.dispatchEvent(new Event('input'));
  };
  const inicioLinha = prefixo => () => {
    const { selectionStart: i, value: v } = taCorpo;
    const ini = v.lastIndexOf('\n', i - 1) + 1;
    taCorpo.setRangeText(prefixo, ini, ini, 'end'); taCorpo.focus(); taCorpo.dispatchEvent(new Event('input'));
  };
  const inserir = t => { taCorpo.setRangeText(t, taCorpo.selectionStart, taCorpo.selectionEnd, 'end'); taCorpo.focus(); taCorpo.dispatchEvent(new Event('input')); };
  const ferr = h('div', { class: 'ferr' },
    h('button', { class: 'bt', title: 'Negrito', onclick: envolver('**') }, h('b', {}, 'N')),
    h('button', { class: 'bt', title: 'Itálico', onclick: envolver('*') }, h('i', {}, 'I')),
    h('button', { class: 'bt', title: 'Título de seção', onclick: inicioLinha('## ') }, 'Título'),
    h('button', { class: 'bt', title: 'Subtítulo', onclick: inicioLinha('### ') }, 'Subtítulo'),
    h('button', { class: 'bt', title: 'Item de lista', onclick: inicioLinha('- ') }, '• Lista'),
    h('button', { class: 'bt', title: 'Link para outro site', onclick: envolver('[', '](https://)', 'texto do link') }, 'Link'),
    h('button', { class: 'bt', title: 'Link para outra página do site', onclick: escolherPagina }, 'Link interno'),
    h('button', { class: 'bt', title: 'Código', onclick: envolver('`') }, '</>'),
    h('button', { class: 'bt', title: 'Caixa de destaque', onclick: () => inserir('\n> [!dica] Título\n> Texto da caixa.\n') }, 'Destaque'),
    h('button', { class: 'bt', title: 'Imagem ou arquivo da mídia', onclick: escolherMidia }, 'Mídia'),
    h('button', { class: 'bt', title: 'Tabela a partir de dados/*.yaml', onclick: escolherDados }, 'Tabela'),
    h('button', { class: 'bt', title: 'Nota privada: fica no arquivo, nunca é publicada', onclick: envolver('%% ', ' %%', 'anotação só para mim') }, 'Nota privada'));

  async function escolherPagina() {
    const sel = h('select', { size: 10 }, E.paginas.filter(p => p.lang === 'pt').map(p => h('option', { value: p.caminho }, `${p.titulo} — ${p.caminho}`)));
    if (await dialogo('Link para outra página', h('label', { class: 'campo' }, h('span', {}, 'Página'), sel), [['Cancelar', false], ['Inserir', true, 'prim']]) && sel.value) {
      const p = E.paginas.find(x => x.caminho === sel.value);
      inserir(`[[${sel.value}|${taCorpo.value.slice(taCorpo.selectionStart, taCorpo.selectionEnd) || p.titulo}]]`);
    }
  }
  async function escolherMidia() {
    if (!E.midia.length) return avisar('Nenhum arquivo em mídia ainda. Envie em "Mídia".', true);
    const sel = h('select', { size: 10 }, E.midia.map(m => h('option', { value: m.rel }, m.rel)));
    const legenda = h('input', { type: 'text', placeholder: 'legenda ou texto do link (opcional)' });
    if (await dialogo('Inserir mídia', h('div', {}, h('label', { class: 'campo' }, h('span', {}, 'Arquivo'), sel), h('label', { class: 'campo' }, h('span', {}, 'Legenda'), legenda)), [['Cancelar', false], ['Inserir', true, 'prim']]) && sel.value)
      inserir(`![[${sel.value}${legenda.value.trim() ? '|' + legenda.value.trim() : ''}]]`);
  }
  async function escolherDados() {
    if (!E.dados.length) return avisar('Nenhum arquivo em dados/.', true);
    const sel = h('select', { size: 8 }, E.dados.map(d => h('option', { value: d }, d)));
    if (await dialogo('Inserir tabela de dados', h('label', { class: 'campo' }, h('span', {}, 'Arquivo'), sel), [['Cancelar', false], ['Inserir', true, 'prim']]) && sel.value)
      inserir(`![[${sel.value}]]`);
  }

  // aba campos (gerada a partir dos tipos do motor)
  const painelCampos = h('div');
  function desenharCampos() {
    if (!st.editavel) {
      painelCampos.replaceChildren(h('p', { class: 'caixa info' }, 'O cabeçalho deste arquivo usa formatação que o formulário não consegue reescrever sem perder nada (comentários, listas em várias linhas ou blocos). Edite pela aba Código-fonte.',
        st.erro ? h('span', { class: 'erro-campo', style: 'display:block' }, st.erro) : null));
      return;
    }
    const cs = campos();
    const set = (k, v) => { if (v === '' || v == null || (Array.isArray(v) && !v.length)) delete st.meta[k]; else st.meta[k] = v; st.metaMudou = true; marcarSujo(); };
    const itens = Object.entries(cs).filter(([k]) => k !== 'titulo').map(([k, c]) => {
      const v = st.meta[k];
      let el;
      if (c.tipo === 'opcao') el = h('select', { onchange: e => { set(k, e.target.value); if (k === 'tipo') desenharCampos(); } },
        h('option', { value: '' }, '—'), c.valores.map(x => h('option', { value: x, selected: v === x }, k === 'tipo' ? (NOME_TIPO[x] ?? x) : x)));
      else if (c.tipo === 'bool') return h('div', { class: 'campo-bool' }, h('label', { class: 'check', style: 'margin:0' }, h('input', { type: 'checkbox', checked: v === true, onchange: e => set(k, e.target.checked || undefined) }), rotuloCampo(k)), h('small', {}, c.desc));
      else if (c.tipo === 'lista') el = h('input', { type: 'text', value: Array.isArray(v) ? v.join(', ') : (v ?? ''), placeholder: 'separe por vírgula',
        oninput: e => set(k, e.target.value.split(',').map(s => s.trim()).filter(Boolean)) });
      else if (c.tipo === 'numero') el = h('input', { type: 'number', value: v ?? '', oninput: e => set(k, e.target.value === '' ? undefined : Number(e.target.value)) });
      else el = h('input', { type: 'text', value: v ?? '', placeholder: c.tipo === 'data' ? 'AAAA-MM-DD' : c.tipo === 'url' ? 'https://' : '',
        oninput: e => set(k, e.target.value.trim()) });
      return h('label', { class: 'campo' }, h('span', {}, rotuloCampo(k), c.obrigatorio ? h('b', { style: 'color:var(--verm)' }, ' *') : null), el, h('small', {}, c.desc));
    });
    // campos essenciais à vista; os demais recolhidos em "Mais opções" (evita o excesso de opções dos painéis tradicionais)
    const nomes = Object.keys(cs).filter(k => k !== 'titulo');
    const essencial = k => ESSENCIAIS.has(k) || cs[k].obrigatorio || (st.meta[k] != null && st.meta[k] !== '');
    const principais = [], outros = [];
    nomes.forEach((k, i) => (essencial(k) ? principais : outros).push(itens[i]));
    const extras = Object.keys(st.meta).filter(k => !cs[k]);
    painelCampos.replaceChildren(h('div', { class: 'grade-campos' }, principais),
      outros.length ? h('details', { class: 'mais' }, h('summary', {}, `Mais opções (${outros.length})`), h('div', { class: 'grade-campos' }, outros)) : null,
      extras.length ? h('p', { class: 'apagado' }, 'Outros campos neste arquivo (mantidos como estão): ', extras.join(', ')) : null);
  }

  // aba código-fonte
  const taCodigo = h('textarea', { class: 'codigo ed-texto', spellcheck: 'false', oninput: marcarSujo });

  const abaBts = {};
  const conteudoAba = h('div');
  function trocarAba(modo) {
    if (st.modo === modo) return;
    if (modo === 'codigo') taCodigo.value = fonte();
    if (st.modo === 'codigo') {
      Object.assign(st, separar(taCodigo.value), { metaMudou: false });
      ordemOriginal = Object.keys(st.meta);
      taCorpo.value = st.corpo; fTitulo.value = st.meta.titulo ?? ''; fTitulo.disabled = !st.editavel;
    }
    st.modo = modo;
    for (const [k, b] of Object.entries(abaBts)) b.classList.toggle('at', k === modo);
    if (modo === 'campos') desenharCampos();
    conteudoAba.replaceChildren(modo === 'conteudo' ? h('div', {}, ferr, taCorpo) : modo === 'campos' ? painelCampos : taCodigo);
  }
  const abas = h('div', { class: 'abas', role: 'tablist' }, [['conteudo', 'Conteúdo'], ['campos', 'Campos e publicação'], ['codigo', 'Código-fonte']]
    .map(([k, t]) => (abaBts[k] = h('button', { type: 'button', role: 'tab', class: k === 'conteudo' ? 'at' : '', onclick: () => trocarAba(k) }, t))));

  // prévia ao vivo
  const iframe = h('iframe', { title: 'Prévia da página', sandbox: 'allow-scripts allow-same-origin' });
  const listaDiag = h('ul', { class: 'diags' });
  let tPrevia = null;
  const agendarPrevia = () => { clearTimeout(tPrevia); tPrevia = setTimeout(atualizarPrevia, 450); };
  async function atualizarPrevia() {
    try {
      const r = await api('previa', { method: 'POST', body: { rel, src: fonte() } });
      iframe.srcdoc = r.html;
      mostrarDiags(r.diagnosticos);
    } catch (e) { listaDiag.replaceChildren(h('li', { class: 'E' }, e.message)); }
  }
  function mostrarDiags(ds) {
    listaDiag.replaceChildren(...ds.map(d => h('li', { class: d.sev, title: 'Ir para a linha', onclick: () => irLinha(d.line) }, `linha ${d.line}: ${d.msg}`)));
  }
  function irLinha(n) {
    trocarAba('codigo');
    const linhas = taCodigo.value.split('\n');
    const i = linhas.slice(0, n - 1).reduce((s, l) => s + l.length + 1, 0);
    taCodigo.focus(); taCodigo.setSelectionRange(i, i + (linhas[n - 1]?.length ?? 0));
    taCodigo.scrollTop = Math.max(0, (n - 5) * 20.9);
  }
  const grade = h('div', { class: 'ed-grade' },
    h('div', {}, conteudoAba, listaDiag),
    h('div', { class: 'previa' }, h('div', { class: 'cab' }, 'Prévia (atualiza enquanto você digita)', h('span', { class: 'sp' }), pag ? h('a', { href: pag.url, target: '_blank', rel: 'noopener' }, 'abrir em nova aba ↗') : null), iframe));

  // salvar
  const estadoEl = h('span', { class: 'apagado' }, 'sem alterações');
  async function salvar(fechar = false, forcar = false) {
    const src = fonte();
    try {
      const r = await api('arquivo', { method: 'PUT', body: { rel, src, versao: forcar ? undefined : st.versao } });
      Object.assign(st, separar(src), { versao: r.versao, metaMudou: false, sujo: false });
      ordemOriginal = Object.keys(st.meta);
      apagarRascunho();
      if (st.modo === 'codigo') taCodigo.value = src;
      estadoEl.textContent = '✓ salvo'; estadoEl.className = 'salvo';
      if (r.diagnosticos) mostrarDiags(r.diagnosticos);
      avisar('Salvo em ' + rel);
      if (fechar) ir('#/paginas');
    } catch (e) {
      if (e.cod !== 409) return falhou(e);
      const escolha = await dialogo('Arquivo alterado por fora', h('p', {}, e.message),
        [['Cancelar', null], ['Recarregar (descarta o que fiz aqui)', 'recarregar', 'perigo'], ['Salvar por cima', 'forcar', 'prim']]);
      if (escolha === 'forcar') return salvar(fechar, true);
      if (escolha === 'recarregar') { st.sujo = false; rotear(); }
    }
  }
  const atalho = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); salvar(); } };
  document.addEventListener('keydown', atalho);
  const antesDeSair = e => { if (st.sujo) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', antesDeSair);
  sair = () => {
    document.removeEventListener('keydown', atalho); window.removeEventListener('beforeunload', antesDeSair); clearTimeout(tPrevia);
    // saiu sem salvar: o texto fica guardado no navegador e é oferecido ao reabrir a página
    if (!st.sujo) apagarRascunho();
    else { clearTimeout(tRascunho); try { localStorage.setItem(chaveRascunho, JSON.stringify({ src: fonte(), base: st.versao, quando: Date.now() })); } catch {} }
  };

  // coloca um texto no editor como alteração não salva (recuperação e histórico)
  function carregarFonte(src) {
    Object.assign(st, separar(src), { metaMudou: false });
    ordemOriginal = Object.keys(st.meta);
    taCorpo.value = st.corpo; taCodigo.value = src; fTitulo.value = st.meta.titulo ?? ''; fTitulo.disabled = !st.editavel;
    if (st.modo === 'campos') desenharCampos();
    marcarSujo();
  }

  async function abrirHistorico() {
    let versoes;
    try { versoes = (await api('historico?rel=' + encodeURIComponent(rel))).versoes; } catch (e) { return falhou(e); }
    if (!versoes.length) return avisar('Ainda não há versões anteriores: elas são guardadas a cada salvamento.');
    const sel = h('select', { size: Math.min(8, versoes.length) }, versoes.map((v, i) =>
      h('option', { value: v.id, selected: i === 0 }, `${new Date(v.quando).toLocaleString('pt-BR')} · ${tam(v.tamanho)}`)));
    const area = h('div', { class: 'diff' }, 'carregando…');
    let escolhida = '';
    const mostrarVersao = async () => {
      try {
        escolhida = (await api(`historico/ver?rel=${encodeURIComponent(rel)}&id=${encodeURIComponent(sel.value)}`)).src;
        area.replaceChildren(...diffLinhas(escolhida, fonte()));
      } catch (e) { area.replaceChildren(h('p', { class: 'erro-campo' }, e.message)); }
    };
    sel.onchange = mostrarVersao; mostrarVersao();
    const corpo = h('div', {}, h('label', { class: 'campo' }, h('span', {}, 'Versões salvas (mais recente primeiro)'), sel),
      h('p', { class: 'apagado', style: 'font-size:.82rem;margin:.2rem 0' }, h('span', { class: 'del' }, '− só na versão antiga'), '   ', h('span', { class: 'add' }, '+ só no texto atual')), area);
    const d = document.getElementById('dialogo');
    d.classList.add('largo');
    const r = await dialogo('Histórico de versões', corpo, [['Fechar', false], ['Restaurar esta versão no editor', true, 'prim']]);
    d.classList.remove('largo');
    if (r && escolhida) { carregarFonte(escolhida); avisar('Versão restaurada no editor. Confira e salve para confirmar.'); }
  }

  const chkPrevia = h('label', { class: 'check', style: 'margin:0' }, h('input', { type: 'checkbox', checked: true, onchange: e => grade.classList.toggle('sem-previa', !e.target.checked) }), 'Prévia');
  mostrar(
    h('div', { class: 'ed-barra barra-acoes' },
      h('button', { class: 'bt prim', onclick: () => salvar(), title: 'Ctrl+S' }, 'Salvar'),
      h('button', { class: 'bt', onclick: () => salvar(true) }, 'Salvar e fechar'),
      h('a', { class: 'bt fantasma', href: '#/paginas' }, 'Fechar'),
      h('button', { class: 'bt fantasma', onclick: abrirHistorico, title: 'Versões anteriores deste arquivo' }, 'Histórico'),
      h('span', { class: 'apagado', style: 'font-family:var(--mono);font-size:.82rem' }, rel), estadoEl,
      h('span', { class: 'sp' }), chkPrevia),
    fTitulo,
    !st.editavel ? h('p', { class: 'apagado', style: 'font-size:.85rem' }, 'Título e campos: use a aba Código-fonte neste arquivo.') : null,
    abas, grade);
  trocarAba('conteudo');
  st.modo = 'conteudo'; conteudoAba.replaceChildren(h('div', {}, ferr, taCorpo));
  if (q.get('linha')) irLinha(Number(q.get('linha')));
  atualizarPrevia();

  // havia texto não salvo desta página no navegador?
  let guardado = null;
  try { guardado = JSON.parse(localStorage.getItem(chaveRascunho) ?? 'null'); } catch {}
  if (guardado?.src && guardado.src !== a.src) {
    const mudou = guardado.base !== a.versao;
    const ok = await dialogo('Texto não salvo encontrado', h('div', {},
      h('p', {}, `Há alterações desta página que não foram salvas (${new Date(guardado.quando).toLocaleString('pt-BR')}).`),
      mudou ? h('p', { class: 'sujo' }, 'Atenção: o arquivo foi alterado depois disso. Ao recuperar, confira com o Histórico antes de salvar.') : null),
      [['Descartar', false, 'perigo'], ['Recuperar', true, 'prim']]);
    if (ok) { carregarFonte(guardado.src); avisar('Texto recuperado. Salve para gravar no arquivo.'); }
    else apagarRascunho();
  } else if (guardado) apagarRascunho();
}

// diferença por linha (LCS), mostrando só as mudanças e 2 linhas de contexto
function diffLinhas(antes, depois) {
  const a = antes.split('\n'), b = depois.split('\n');
  if (a.length * b.length > 4e6) return [h('p', { class: 'apagado' }, 'Arquivo grande demais para comparar aqui.')];
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push([' ', a[i]]); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) ops.push(['+', b[j++]]);
    else ops.push(['−', a[i++]]);
  }
  if (!ops.some(o => o[0] !== ' ')) return [h('p', { class: 'ok-campo' }, 'Igual ao texto atual.')];
  const mostrar = ops.map((o, k) => o[0] !== ' ' || ops.slice(Math.max(0, k - 2), k + 3).some(x => x[0] !== ' '));
  const out = [];
  ops.forEach((o, k) => {
    if (mostrar[k]) out.push(h('div', { class: o[0] === '+' ? 'add' : o[0] === '−' ? 'del' : 'ctx' }, `${o[0]} ${o[1]}`));
    else if (mostrar[k - 1]) out.push(h('div', { class: 'sep' }, '⋯'));
  });
  return out;
}

// ---------- mídia ----------
async function telaMidia() {
  await recarregarEstado();
  const entrada = h('input', { type: 'file', multiple: true, hidden: true, onchange: e => enviar([...e.target.files]) });
  const zona = h('div', { class: 'envio' }, 'Arraste arquivos para cá ou ', h('button', { class: 'bt', onclick: () => entrada.click() }, 'escolha no computador'),
    h('div', { style: 'font-size:.8rem;margin-top:.4rem' }, 'Imagens (png, jpg, webp, svg, gif), PDF, vídeo (mp4, webm), áudio (mp3), zip · até 25 MB'), entrada);
  zona.addEventListener('dragover', e => { e.preventDefault(); zona.classList.add('sobre'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
  zona.addEventListener('drop', e => { e.preventDefault(); zona.classList.remove('sobre'); enviar([...e.dataTransfer.files]); });

  async function enviar(arqs) {
    for (const f of arqs) {
      const tentar = substituir => api(`midia?nome=${encodeURIComponent(f.name)}${substituir ? '&substituir=1' : ''}`, { method: 'POST', raw: f });
      try { const r = await tentar(false); avisar('Enviado: ' + r.rel); }
      catch (e) {
        if (e.cod === 409 && await confirmar('Arquivo já existe', `${e.message}. Substituir pelo novo?`, 'Substituir', 'perigo')) {
          try { await tentar(true); avisar('Substituído: ' + f.name); } catch (e2) { falhou(e2); }
        } else if (e.cod !== 409) falhou(e);
      }
    }
    telaMidia();
  }
  const ehImagem = r => /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(r);
  const galeria = h('div', { class: 'galeria' }, E.midia.map(m => h('div', { class: 'item-midia' },
    h('div', { class: 'mini' }, ehImagem(m.rel) ? h('img', { src: m.url, alt: '', loading: 'lazy' }) : m.rel.split('.').pop().toUpperCase()),
    h('div', { class: 'info' }, m.rel, h('div', { class: 'apagado' }, tam(m.tamanho))),
    h('div', { class: 'acoes' },
      h('button', { class: 'bt peq', title: 'Copia o código para colar numa página', onclick: () => navigator.clipboard.writeText(`![[${m.rel}]]`).then(() => avisar('Código copiado: ![[' + m.rel + ']]')) }, 'Copiar código'),
      h('a', { class: 'bt peq', href: m.url, target: '_blank', rel: 'noopener' }, 'Abrir'),
      !podeFazer('excluir') ? null : h('button', { class: 'bt peq perigo', onclick: async () => {
        if (!(await confirmar('Excluir arquivo', `Mover ${m.rel} para a lixeira?`, 'Mover para a lixeira', 'perigo'))) return;
        try { await api('excluir', { method: 'POST', body: { rel: m.rel } }); avisar('Movido para a lixeira.'); telaMidia(); } catch (e) { falhou(e); }
      } }, 'Excluir')))));
  mostrar(h('h1', {}, 'Mídia'), zona,
    E.midia.length ? galeria : h('p', { class: 'apagado' }, 'Nenhum arquivo ainda.'),
    h('p', { class: 'apagado', style: 'margin-top:1rem' }, 'Para usar numa página: botão "Mídia" no editor, ou cole o código ', h('code', {}, '![[midia/arquivo.png]]'), '.'));
}

// ---------- editor de YAML (dados e configuração) ----------
function editorYAML({ titulo, ajuda, carregar, gravar }) {
  return async () => {
    const a = await carregar();
    let versao = a.versao, sujo = false;
    const ta = h('textarea', { class: 'codigo', rows: 26, spellcheck: 'false' });
    ta.value = a.src;
    const status = h('div', { class: 'ok-campo' }, 'formato válido');
    const validar = () => {
      try { parseYAML(ta.value); status.className = 'ok-campo'; status.textContent = 'formato válido'; return true; }
      catch (e) { status.className = 'erro-campo'; status.textContent = e.message; return false; }
    };
    ta.addEventListener('input', () => { sujo = true; validar(); });
    guardaSujo = () => sujo;
    const salvar = async forcar => {
      if (!validar()) return avisar('Corrija o erro de formato antes de salvar.', true);
      try { versao = (await gravar(ta.value, forcar ? undefined : versao)).versao; sujo = false; avisar('Salvo.'); }
      catch (e) {
        if (e.cod === 409 && await confirmar('Arquivo alterado por fora', e.message, 'Salvar por cima', 'perigo')) return salvar(true);
        if (e.cod !== 409) falhou(e);
      }
    };
    const atalho = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); salvar(); } };
    document.addEventListener('keydown', atalho);
    const ant = sair; sair = () => { ant?.(); document.removeEventListener('keydown', atalho); };
    return h('div', {}, h('div', { class: 'barra-acoes' }, h('button', { class: 'bt prim', onclick: () => salvar() }, 'Salvar'),
      h('span', { class: 'apagado', style: 'font-family:var(--mono);font-size:.85rem' }, titulo)), ajuda, ta, status);
  };
}

async function telaDados(q) {
  await recarregarEstado();
  const atual = q.get('rel') ?? E.dados[0];
  const lista = h('ul', {}, E.dados.map(d => h('li', {}, h('a', { href: `#/dados?rel=${encodeURIComponent(d)}`, class: d === atual ? 'at' : '' }, d))));
  const direita = atual ? await editorYAML({
    titulo: atual,
    ajuda: h('p', { class: 'apagado' }, 'Listas usadas como tabelas nas páginas, com ', h('code', {}, `![[${atual}]]`), '. Cada item começa com "- " e os campos seguem a mesma indentação.'),
    carregar: () => api('arquivo?rel=' + encodeURIComponent(atual)),
    gravar: (src, versao) => api('arquivo', { method: 'PUT', body: { rel: atual, src, versao } }),
  })() : h('p', { class: 'apagado' }, 'Nenhum arquivo em conteudo/dados/.');
  mostrar(h('h1', {}, 'Dados'), h('div', { class: 'lista-lado' }, lista, direita));
}

async function telaConfig() {
  const ed = await editorYAML({
    titulo: 'site.yaml',
    ajuda: h('p', { class: 'apagado' }, 'Nome do site, endereço, idiomas e links. As alterações valem no próximo build.'),
    carregar: () => api('config'),
    gravar: (src, versao) => api('config', { method: 'PUT', body: { src, versao } }),
  })();
  mostrar(h('h1', {}, 'Configuração'), ed);
}

// ---------- gerar site ----------
async function telaGerar() {
  if (!E) await recarregarEstado();
  const saida = h('div');
  const bt = h('button', { class: 'bt prim', onclick: async () => {
    bt.disabled = true; saida.replaceChildren(h('p', { class: 'apagado' }, 'gerando…'));
    try {
      const r = await api('gerar', { method: 'POST' });
      saida.replaceChildren(
        h('div', { class: 'cartoes' }, cartao(r.paginas, 'páginas'), cartao(r.tags, 'páginas de etiqueta'), cartao(r.erros, 'erros'), cartao(r.avisos, 'avisos')),
        h('p', {}, 'Gerado em ', h('code', {}, r.saida), ' (inclui rascunhos).'),
        r.diagnosticos.length ? h('ul', { class: 'diags caixa' }, r.diagnosticos.map(d =>
          h('li', { class: d.sev, onclick: () => ir(`#/editar?rel=${encodeURIComponent(d.rel)}&linha=${d.line}`) }, `${d.rel}:${d.line}  ${d.msg}`))) : h('p', { class: 'ok-campo' }, 'Nenhum problema encontrado.'));
    } catch (e) { saida.replaceChildren(h('p', { class: 'erro-campo' }, e.message)); }
    bt.disabled = false;
  } }, 'Verificar e gerar o site');
  mostrar(h('h1', {}, 'Gerar site'),
    h('p', {}, 'Confere todas as páginas (links quebrados, campos obrigatórios, mídia faltando) e gera o site completo numa pasta local.'),
    h('div', { class: 'barra-acoes' }, bt, h('a', { class: 'bt', href: '/', target: '_blank', rel: 'noopener' }, 'Ver o site ao vivo ↗')), saida,
    h('h2', {}, 'Publicar'),
    h('div', { class: 'caixa info' },
      h('p', { style: 'margin-top:0' }, 'O site no ar é gerado pelo GitHub Actions a cada envio (push) da pasta do site. Depois de editar aqui, no terminal:'),
      h('pre', { style: 'margin:0', class: 'codigo' }, h('code', {}, `cd ${E?.pasta ?? '<pasta-do-site>'}\ngit add conteudo site.yaml\ngit commit -m "Atualiza conteúdo"\ngit push`))));
}

// ---------- lixeira e backup ----------
async function telaLixeira() {
  const { pasta, itens } = await api('lixeira');
  if (!podeFazer('excluir')) return mostrar(h('h1', {}, 'Lixeira e backup'), h('h2', {}, 'Cópias de segurança'), await secaoBackups());
  const restaurar = async it => {
    try { const r = await api('restaurar', { method: 'POST', body: { id: it.id } }); avisar('Restaurado: ' + r.rel); telaLixeira(); }
    catch (e) { falhou(e); }
  };
  mostrar(h('h1', {}, 'Lixeira'),
    h('p', {}, 'Arquivos excluídos pelo painel ficam aqui até você apagá-los na pasta ', h('code', {}, pasta), '.'),
    itens.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Arquivo', 'Excluído', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, itens.map(it => h('tr', {},
        h('td', {}, h('span', { style: 'font-family:var(--mono);font-size:.88rem' }, it.rel)),
        h('td', { class: 'apagado' }, quando(it.quando)),
        h('td', {}, h('button', { class: 'bt peq', onclick: () => restaurar(it) }, 'Restaurar'))))))
      : h('p', { class: 'apagado' }, 'A lixeira está vazia.'),
    h('h2', {}, 'Cópias de segurança'),
    await secaoBackups());
}

async function secaoBackups() {
  const { backups, cifra } = await api('backups');
  const caixa = h('div');
  const verificar = async b => {
    try {
      const r = await api('backups/verificar', { method: 'POST', body: { nome: b.nome } });
      r.ok ? avisar(`${b.nome}: íntegro (${r.arquivos} arquivos).`) : avisar(`${b.nome}: problemas — ${r.problemas.join('; ')}`, true);
    } catch (e) { falhou(e); }
  };
  const restaurar = async b => {
    if (!(await confirmar('Restaurar backup', `Os arquivos de ${b.nome} serão extraídos numa pasta NOVA ao lado do site (o site atual não é alterado). Depois, copie o que precisar.`, 'Restaurar em pasta nova'))) return;
    try { const r = await api('backups/restaurar', { method: 'POST', body: { nome: b.nome } }); avisar(`${r.restaurados} arquivos em ${r.destino}`); } catch (e) { falhou(e); }
  };
  caixa.append(
    h('div', { class: 'caixa info' },
      h('p', { style: 'margin-top:0' }, 'O painel faz um backup automático por dia ao ser aberto (mantém 7 diários e 1 por semana durante 4 semanas) em ',
        h('code', {}, '.cms/backups/'), '. Cada backup tem um manifesto com a impressão (SHA-256) de cada arquivo, para conferir a integridade.'),
      h('p', {}, cifra ? h('span', { class: 'ok-campo' }, 'Os backups são cifrados (AES-256-GCM) com a senha de CMS_BACKUP_SENHA.')
        : h('span', { class: 'sujo' }, 'Os backups não estão cifrados. Para cifrar, abra o painel com a variável CMS_BACKUP_SENHA definida.')),
      h('div', { class: 'barra-acoes', style: 'margin:0' },
        h('button', { class: 'bt prim', onclick: async () => { try { const r = await api('backups', { method: 'POST', body: {} }); avisar('Backup criado: ' + r.nome); rotear(); } catch (e) { falhou(e); } } }, 'Criar backup agora'),
        h('a', { class: 'bt', href: '/_painel/api/backup', download: '' }, 'Baixar cópia imediata'))),
    backups.length ? h('table', { style: 'margin-top:1rem' }, h('thead', {}, h('tr', {}, ['Backup', 'Tipo', 'Tamanho', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, backups.map(b => h('tr', {},
        h('td', {}, DATA(b.quando), h('span', { class: 'rel' }, b.nome)),
        h('td', {}, b.tipo === 'auto' ? 'automático' : 'manual', b.cifrado ? h('span', { class: 'rel' }, 'cifrado') : null),
        h('td', { class: 'apagado' }, tam(b.tamanho)),
        h('td', {}, h('div', { class: 'barra-acoes', style: 'margin:0' },
          h('button', { class: 'bt peq', onclick: () => verificar(b) }, 'Verificar'),
          h('a', { class: 'bt peq', href: '/_painel/api/backups/baixar?nome=' + encodeURIComponent(b.nome), download: '' }, 'Baixar'),
          podeFazer('config') ? h('button', { class: 'bt peq', onclick: () => restaurar(b) }, 'Restaurar') : null))))))
      : h('p', { class: 'apagado' }, 'Nenhum backup guardado ainda.'),
    h('p', { class: 'apagado' }, 'Guarde cópias também fora deste computador. Cada arquivo salvo pelo painel ainda mantém até 30 versões anteriores (botão Histórico no editor).'));
  return caixa;
}

// ---------- ajuda ----------
function telaAjuda() {
  const linhas = [
    ['# Título', 'título principal (um por página)'], ['## Seção', 'título de seção'], ['**negrito**  *itálico*', 'ênfase'],
    ['- item', 'lista'], ['[texto](https://…)', 'link para outro site'], ['[[projetos/tunel|texto]]', 'link para outra página do site'],
    ['![[midia/foto.png|legenda]]', 'imagem ou arquivo da pasta mídia'], ['![[dados/habilidades.yaml]]', 'tabela a partir de um arquivo de dados'],
    ['![[projetos/|titulo,stack,status]]', 'lista automática das páginas de uma pasta'], ['> [!dica] Título', 'caixa de destaque (dica, aviso, erro, info)'],
    ['%% texto %%', 'nota privada: fica no arquivo, nunca vai para o site'], ['# título :: texto', 'texto à direita do título'], ['#etiqueta', 'etiqueta (tag) no meio do texto'],
  ];
  mostrar(h('div', { class: 'ajuda' },
    h('h1', {}, 'Ajuda'),
    h('p', {}, 'Cada página é um arquivo de texto (.md) com um cabeçalho de campos e o texto em markdown. O painel edita esses arquivos; o Neovim e o Obsidian também. Os dois caminhos convivem.'),
    h('h2', {}, 'Como os arquivos viram endereços'),
    h('table', {}, h('tbody', {}, [['index.md', '/'], ['curriculo.md', '/curriculo/'], ['projetos/tunel.md', '/projetos/tunel/'], ['projetos/tunel.en.md', '/en/projetos/tunel/']]
      .map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))))),
    h('h2', {}, 'Sintaxe do texto'),
    h('table', {}, h('tbody', {}, linhas.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', {}, b))))),
    h('h2', {}, 'Exemplo de arquivo'),
    h('pre', {}, '---\ntitulo: Calculadora de matrizes\ntipo: projeto\nresumo: Operações com matrizes no terminal.\nstack: [python]\nstatus: andamento\n---\n\n# calculadora de matrizes :: python\n\nTexto da página…\n'),
    h('h2', {}, 'Atalhos'),
    h('p', {}, h('kbd', {}, 'Ctrl+S'), ' salva no editor.')));
}

// ---------- sessão: login, usuários, conta, registro ----------
function telaLogin(msg = '') {
  sair?.(); sair = null; guardaSujo = null;
  document.body.classList.add('sem-sessao');
  document.getElementById('avisos').replaceChildren();
  const fLogin = h('input', { type: 'text', autocomplete: 'username', required: true, autocapitalize: 'none' });
  const fSenha = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const fCodigo = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '\\d{6}', maxlength: 6 });
  const campoCodigo = h('label', { class: 'campo', hidden: true }, h('span', {}, 'Código de verificação (aplicativo autenticador)'), fCodigo);
  const erro = h('p', { class: 'erro-campo', role: 'alert' }, msg);
  const bt = h('button', { class: 'bt prim', type: 'submit' }, 'Entrar');
  const form = h('form', { class: 'caixa login', onsubmit: async e => {
    e.preventDefault(); bt.disabled = true; erro.textContent = '';
    try {
      const r = await fetch('/_painel/api/entrar', { method: 'POST', headers: { 'X-CMS': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ login: fLogin.value.trim(), senha: fSenha.value, codigo: fCodigo.value.trim() || undefined }) });
      const j = await r.json();
      if (j.precisa2fa) { campoCodigo.hidden = false; fCodigo.focus(); erro.textContent = j.erro ?? ''; }
      else if (!r.ok) erro.textContent = j.erro ?? 'não foi possível entrar';
      else { document.body.classList.remove('sem-sessao'); fSenha.value = ''; await iniciar(); return; }
    } catch (e2) { erro.textContent = e2.message; }
    bt.disabled = false;
  } },
    h('h1', {}, 'Entrar no painel'),
    h('label', { class: 'campo' }, h('span', {}, 'Login'), fLogin),
    h('label', { class: 'campo' }, h('span', {}, 'Senha'), fSenha),
    campoCodigo, erro, bt,
    h('p', { class: 'apagado', style: 'font-size:.82rem;margin-bottom:0' }, 'Esqueceu a senha? Quem tem acesso ao computador do site redefine com ', h('code', {}, 'cms usuario senha <login>'), '.'));
  mostrar(form);
  document.getElementById('usuario').replaceChildren();
  setTimeout(() => fLogin.focus(), 30);
}

function ajustarMenu() {
  document.querySelectorAll('.lateral a[data-perm]').forEach(a => { a.hidden = !podeFazer(a.dataset.perm); });
  const caixa = document.getElementById('usuario');
  const u = EU.usuario;
  if (EU.modo === 'usuarios' && u) {
    caixa.replaceChildren(
      h('a', { class: 'bt fantasma', href: '#/conta', title: 'Minha conta' }, `${u.nome} · ${EU.papeis[u.papel]?.nome ?? u.papel}`),
      h('button', { class: 'bt fantasma', onclick: async () => { await api('sair', { method: 'POST' }).catch(() => {}); EU.usuario = null; telaLogin('Você saiu.'); } }, 'Sair'));
  } else caixa.replaceChildren(h('span', { class: 'apagado', title: 'Sem usuários cadastrados: o acesso é pela chave mostrada no terminal' }, 'uso local'));
}

const DATA = ms => new Date(ms).toLocaleString('pt-BR');

async function telaUsuarios() {
  if (!EU.banco) return mostrar(h('h1', {}, 'Usuários'), h('p', { class: 'caixa info' }, 'Usuários precisam do banco de dados embutido do Node 22.13 ou mais novo. Atualize o Node para ativar.'));
  const { usuarios, papeis } = await api('usuarios');
  const local = EU.modo === 'local';
  const fLogin = h('input', { type: 'text', autocomplete: 'off', placeholder: 'ex.: jose' });
  const fNome = h('input', { type: 'text', placeholder: 'nome exibido (opcional)' });
  const fSenha = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'mínimo 10 caracteres' });
  const fPapel = h('select', { disabled: local }, Object.entries(papeis).map(([k, p]) => h('option', { value: k, selected: k === (local ? 'admin' : 'autor') }, `${p.nome} — ${p.desc}`)));
  const criar = h('form', { class: 'caixa', onsubmit: async e => {
    e.preventDefault();
    try {
      const r = await api('usuarios', { method: 'POST', body: { login: fLogin.value.trim(), nome: fNome.value.trim(), senha: fSenha.value, papel: local ? 'admin' : fPapel.value } });
      fSenha.value = '';
      if (r.entrar) { avisar('Administrador criado. Agora o painel pede login e senha.'); EU = await api('eu'); return telaLogin(); }
      avisar('Usuário criado: ' + r.usuario.login); telaUsuarios();
    } catch (e2) { falhou(e2); }
  } },
    h('div', { class: 'grade-campos' },
      h('label', { class: 'campo' }, h('span', {}, 'Login'), fLogin),
      h('label', { class: 'campo' }, h('span', {}, 'Nome'), fNome),
      h('label', { class: 'campo' }, h('span', {}, 'Senha inicial'), fSenha),
      h('label', { class: 'campo' }, h('span', {}, 'Papel'), fPapel)),
    h('button', { class: 'bt prim', type: 'submit' }, local ? 'Criar administrador e ativar o login' : 'Criar usuário'));
  const acao = (rota, body, msg) => async () => { try { await api(rota, { method: 'POST', body }); avisar(msg); telaUsuarios(); } catch (e) { falhou(e); } };
  const linha = u => {
    const eu = u.login === EU.usuario?.login;
    const papel = h('select', { disabled: eu, onchange: e => acao('usuarios/papel', { login: u.login, papel: e.target.value }, 'Papel alterado; a pessoa precisa entrar de novo.')() },
      Object.entries(papeis).map(([k, p]) => h('option', { value: k, selected: k === u.papel }, p.nome)));
    return h('tr', {},
      h('td', {}, h('b', {}, u.nome), h('span', { class: 'rel' }, u.login)),
      h('td', {}, papel),
      h('td', {}, u.tem2fa ? h('span', { class: 'selo pub' }, '2FA ativa') : h('span', { class: 'selo aviso' }, 'sem 2FA'), ' ', u.bloqueado ? h('span', { class: 'selo erro' }, 'bloqueado') : null),
      h('td', { class: 'apagado' }, u.ultimo_login ? quando(u.ultimo_login) : 'nunca'),
      h('td', {}, eu ? h('a', { class: 'bt peq', href: '#/conta' }, 'Minha conta') : h('div', { class: 'barra-acoes', style: 'margin:0' },
        u.bloqueado ? h('button', { class: 'bt peq', onclick: acao('usuarios/desbloquear', { login: u.login }, 'Desbloqueado.') }, 'Desbloquear') : null,
        h('button', { class: 'bt peq', onclick: async () => {
          const f = h('input', { type: 'password', autocomplete: 'new-password' });
          if (await dialogo('Redefinir senha de ' + u.login, h('label', { class: 'campo' }, h('span', {}, 'Nova senha (mín. 10)'), f), [['Cancelar', false], ['Redefinir', true, 'prim']]))
            acao('usuarios/senha', { login: u.login, nova: f.value }, 'Senha redefinida; sessões dessa pessoa foram encerradas.')();
        } }, 'Redefinir senha'),
        u.tem2fa ? h('button', { class: 'bt peq', onclick: acao('usuarios/2fa-desativar', { login: u.login }, '2FA desativada.') }, 'Tirar 2FA') : null,
        h('button', { class: 'bt peq perigo', onclick: async () => { if (await confirmar('Remover usuário', `Remover ${u.login}? O histórico de ações dessa pessoa continua no registro.`, 'Remover', 'perigo')) acao('usuarios/remover', { login: u.login }, 'Usuário removido.')(); } }, 'Remover'))));
  };
  mostrar(h('h1', {}, 'Usuários'),
    local ? h('div', { class: 'caixa info' },
      h('p', { style: 'margin-top:0' }, 'Hoje o painel é usado só neste computador, com a chave mostrada no terminal. Para que outras pessoas editem com segurança, crie usuários: cada um entra com login e senha, tem um papel (o que pode fazer) e tudo fica registrado.'),
      h('p', { style: 'margin-bottom:0' }, 'Comece pelo administrador. Depois de criado, a chave do terminal deixa de valer e o painel passa a pedir login.')) : null,
    usuarios.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Usuário', 'Papel', 'Segurança', 'Último acesso', ''].map(t => h('th', {}, t)))), h('tbody', {}, usuarios.map(linha))) : null,
    h('h2', {}, local ? 'Criar o administrador' : 'Novo usuário'), criar,
    h('h2', {}, 'Papéis'),
    h('table', {}, h('tbody', {}, Object.values(papeis).map(p => h('tr', {}, h('td', {}, h('b', {}, p.nome)), h('td', {}, p.desc))))));
}

async function telaConta() {
  const u = EU.usuario;
  if (EU.modo !== 'usuarios') return mostrar(h('h1', {}, 'Minha conta'), h('p', { class: 'caixa info' }, 'No uso local não há conta. Crie usuários em ', h('a', { href: '#/usuarios' }, 'Usuários'), ' para ter senha e verificação em duas etapas.'));
  const atual = h('input', { type: 'password', autocomplete: 'current-password' });
  const nova = h('input', { type: 'password', autocomplete: 'new-password' });
  const senha = h('form', { class: 'caixa', onsubmit: async e => {
    e.preventDefault();
    try { await api('conta/senha', { method: 'POST', body: { atual: atual.value, nova: nova.value } }); EU.usuario = null; telaLogin('Senha alterada. Entre com a nova senha.'); }
    catch (e2) { falhou(e2); }
  } }, h('div', { class: 'grade-campos' }, h('label', { class: 'campo' }, h('span', {}, 'Senha atual'), atual), h('label', { class: 'campo' }, h('span', {}, 'Nova senha (mín. 10)'), nova)),
    h('button', { class: 'bt prim', type: 'submit' }, 'Trocar senha'));
  const area2fa = h('div', { class: 'caixa' });
  const desenhar2fa = () => {
    if (u.tem2fa) {
      const s = h('input', { type: 'password', autocomplete: 'current-password' });
      area2fa.replaceChildren(h('p', { class: 'ok-campo', style: 'margin-top:0' }, 'Verificação em duas etapas ativa: além da senha, o login pede o código do aplicativo.'),
        h('label', { class: 'campo' }, h('span', {}, 'Para desativar, confirme a senha'), s),
        h('button', { class: 'bt perigo', onclick: async () => { try { await api('conta/2fa/desativar', { method: 'POST', body: { senha: s.value } }); u.tem2fa = false; avisar('Desativada.'); desenhar2fa(); } catch (e) { falhou(e); } } }, 'Desativar'));
      return;
    }
    area2fa.replaceChildren(h('p', { style: 'margin-top:0' }, 'Protege a conta mesmo se a senha vazar. Use um aplicativo autenticador (Aegis, 2FAS, Google Authenticator, Microsoft Authenticator…).'),
      h('button', { class: 'bt prim', onclick: async () => {
        try {
          const { segredo, uri } = await api('conta/2fa/iniciar', { method: 'POST', body: {} });
          const cod = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code' });
          area2fa.replaceChildren(
            h('p', { style: 'margin-top:0' }, '1. No aplicativo, escolha adicionar conta e "digitar a chave". Chave:'),
            h('pre', { class: 'diff', style: 'padding:.6rem;font-size:1rem;letter-spacing:.08em' }, segredo.match(/.{1,4}/g).join(' ')),
            h('p', { class: 'apagado', style: 'font-size:.8rem;word-break:break-all' }, 'Ou use o endereço: ', uri),
            h('label', { class: 'campo' }, h('span', {}, '2. Digite o código de 6 dígitos que o aplicativo mostra'), cod),
            h('button', { class: 'bt prim', onclick: async () => { try { await api('conta/2fa/confirmar', { method: 'POST', body: { codigo: cod.value } }); u.tem2fa = true; avisar('Verificação em duas etapas ativada.'); desenhar2fa(); } catch (e) { falhou(e); } } }, 'Confirmar e ativar'));
          cod.focus();
        } catch (e) { falhou(e); }
      } }, 'Ativar verificação em duas etapas'));
  };
  desenhar2fa();
  mostrar(h('h1', {}, 'Minha conta'),
    h('p', {}, h('b', {}, u.nome), ` (${u.login}) · ${EU.papeis[u.papel]?.nome}: ${EU.papeis[u.papel]?.desc}`),
    h('h2', {}, 'Senha'), senha, h('h2', {}, 'Verificação em duas etapas'), area2fa);
}

const NOME_ACAO = { salvar: 'salvou', criar: 'criou', traduzir: 'criou tradução', excluir: 'excluiu', restaurar: 'restaurou', midia: 'enviou mídia', configurar: 'alterou a configuração',
  login: 'entrou', logout: 'saiu', 'login-falhou': 'login recusado', 'usuario-criado': 'criou usuário', 'usuario-removido': 'removeu usuário', 'papel-alterado': 'mudou papel',
  'senha-alterada': 'trocou a senha', 'senha-redefinida': 'redefiniu senha', 'usuario-desbloqueado': 'desbloqueou', '2fa-ativado': 'ativou 2FA', '2fa-desativado': 'desativou 2FA',
  'backup-criado': 'criou backup', 'backup-baixado': 'baixou backup', 'backup-restaurado': 'restaurou backup' };

async function telaRegistro() {
  const { itens } = await api('registro?limite=500');
  const busca = h('input', { type: 'search', placeholder: 'Filtrar por usuário, ação ou arquivo…' });
  const corpo = h('tbody');
  const desenhar = () => {
    const t = busca.value.toLowerCase();
    corpo.replaceChildren(...itens.filter(i => !t || [i.usuario, i.acao, NOME_ACAO[i.acao], i.alvo, i.detalhe].join(' ').toLowerCase().includes(t)).map(i => h('tr', {},
      h('td', { class: 'apagado', style: 'white-space:nowrap' }, DATA(i.quando)),
      h('td', {}, i.usuario),
      h('td', { style: i.acao === 'login-falhou' ? 'color:var(--verm)' : null }, NOME_ACAO[i.acao] ?? i.acao),
      h('td', {}, h('span', { style: 'font-family:var(--mono);font-size:.82rem' }, i.alvo ?? ''), i.detalhe ? h('span', { class: 'rel' }, i.detalhe) : null),
      h('td', { class: 'apagado', style: 'font-family:var(--mono);font-size:.75rem', title: 'SHA-256 do conteúdo antes → depois' }, [i.antes, i.depois].map(x => x ? x.slice(0, 8) : '—').join(' → ')))));
  };
  busca.addEventListener('input', desenhar);
  mostrar(h('h1', {}, 'Registro de atividades'),
    h('p', { class: 'apagado' }, 'Quem fez o quê e quando. A impressão (hash) do conteúdo antes e depois permite conferir que um arquivo não foi alterado por fora.'),
    h('div', { class: 'barra-acoes' }, h('div', { class: 'filtros' }, busca)),
    h('table', {}, h('thead', {}, h('tr', {}, ['Quando', 'Usuário', 'Ação', 'Alvo', 'Conteúdo'].map(t => h('th', {}, t)))), corpo));
  desenhar();
}

async function iniciar() {
  try { EU = await api('eu'); } catch (e) { return mostrar(h('p', { class: 'erro-campo' }, e.message)); }
  if (EU.modo === 'usuarios' && !EU.usuario) return telaLogin();
  document.body.classList.remove('sem-sessao');
  ajustarMenu();
  for (const a of EU.avisos ?? []) avisar(a);
  await rotear();
}

window.addEventListener('hashchange', () => { if (EU && (EU.modo !== 'usuarios' || EU.usuario)) rotear(); });
iniciar();
