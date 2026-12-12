// Formatos de página: campos do frontmatter (o painel gera o formulário a partir daqui), validação e modelo de página nova.
// Tipos de campo: texto, lista, data (AAAA-MM-DD ou AAAA-MM), bool, numero, url, opcao.

const comuns = {
  titulo:     { tipo: 'texto', obrigatorio: true, desc: 'título da página (aba, busca, links)' },
  tipo:       { tipo: 'opcao', valores: ['pagina', 'projeto', 'nota'], desc: 'formato da página' },
  resumo:     { tipo: 'texto', desc: 'uma frase; aparece em listagens, cartões e na busca' },
  tags:       { tipo: 'lista', desc: 'etiquetas; também valem #tags no texto' },
  aliases:    { tipo: 'lista', desc: 'outros nomes para [[links]] (como no Obsidian)' },
  data:       { tipo: 'data', desc: 'data de criação/publicação' },
  atualizado: { tipo: 'data', desc: 'preenchido pelo git se faltar' },
  rascunho:   { tipo: 'bool', desc: 'fica só no painel e na prévia; não vai para o site publicado' },
  ordem:      { tipo: 'numero', desc: 'posição em listagens e menus (menor primeiro)' },
  menu:       { tipo: 'bool', desc: 'aparece na barra de abas do site' },
  capa:       { tipo: 'texto', desc: 'imagem usada nos cartões de prévia' },
};

export const TIPOS = {
  pagina: {
    desc: 'página fixa: início, sobre, contato, currículo',
    campos: { ...comuns },
    modelo: t => `---\ntitulo: ${t}\ntipo: pagina\nresumo:\n---\n\n# ${t.toLowerCase()}\n\n`,
  },
  projeto: {
    desc: 'projeto do portfólio',
    campos: {
      ...comuns,
      resumo:    { ...comuns.resumo, obrigatorio: true },
      stack:     { tipo: 'lista', obrigatorio: true, desc: 'tecnologias, ex.: [python, json]' },
      status:    { tipo: 'opcao', valores: ['andamento', 'ativo', 'pausado', 'arquivado'], desc: 'situação do projeto' },
      repo:      { tipo: 'url', desc: 'repositório do código' },
      demo:      { tipo: 'url', desc: 'versão rodando' },
      periodo:   { tipo: 'texto', desc: 'ex.: 2025–2026' },
      destaque:  { tipo: 'bool', desc: 'aparece primeiro nas listagens' },
      gravacao:  { tipo: 'texto', desc: 'nome de um arquivo em gravacoes/ (sem .json)' },
    },
    modelo: t => `---\ntitulo: ${t}\ntipo: projeto\nresumo:\nstack: []\nstatus: andamento\nrepo:\ntags: []\n---\n\n# ${t.toLowerCase()} :: stack\n\n## o problema\n\n## como fiz\n\n## o que aprendi\n`,
  },
  nota: {
    desc: 'texto datado: blog, diário, tutorial',
    campos: { ...comuns, data: { ...comuns.data, obrigatorio: true }, serie: { tipo: 'texto', desc: 'agrupa notas em sequência' } },
    modelo: (t, hoje) => `---\ntitulo: ${t}\ntipo: nota\ndata: ${hoje}\ntags: []\nrascunho: true\n---\n\n# ${t.toLowerCase()}\n\n`,
  },
};

const isData = v => /^\d{4}-\d{2}(-\d{2})?$/.test(String(v));
const isUrl = v => /^(https?:\/\/|mailto:|\/)/.test(String(v));

// Devolve [{campo, sev, msg}] — sev: E erro, W aviso, H dica.
export function validar(meta, msgs) {
  const out = [];
  const tipo = meta.tipo ?? 'pagina';
  const def = TIPOS[tipo];
  if (!def) return [{ campo: 'tipo', sev: 'E', msg: msgs.tipoDesconhecido(tipo, Object.keys(TIPOS)) }];
  for (const [nome, c] of Object.entries(def.campos)) {
    const v = meta[nome];
    const vazio = v == null || v === '' || (Array.isArray(v) && !v.length);
    if (vazio) { if (c.obrigatorio) out.push({ campo: nome, sev: 'E', msg: msgs.faltaCampo(nome, tipo) }); continue; }
    const ok = {
      texto: typeof v === 'string' || typeof v === 'number',
      lista: Array.isArray(v),
      data: isData(v),
      bool: typeof v === 'boolean',
      numero: typeof v === 'number',
      url: isUrl(v),
      opcao: c.valores?.includes(v),
    }[c.tipo];
    if (!ok) out.push({ campo: nome, sev: c.tipo === 'opcao' ? 'E' : 'W', msg: msgs.campoInvalido(nome, c) });
  }
  for (const nome of Object.keys(meta)) {
    if (!def.campos[nome]) out.push({ campo: nome, sev: 'H', msg: msgs.campoExtra(nome, tipo) });
  }
  return out;
}
