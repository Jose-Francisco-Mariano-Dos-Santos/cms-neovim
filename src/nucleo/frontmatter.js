// Cabeçalho (frontmatter) ↔ campos de formulário. PURO: roda no Node e no navegador (painel).
// O painel só reescreve o cabeçalho quando um campo do formulário mudou; se só o texto mudou,
// o cabeçalho original vai intacto (preserva a formatação de quem editou o arquivo à mão).

import { parseYAML } from './yaml.js';

const RESERVADO = /^(true|false|null|~|-?\d+(\.\d+)?)$/i;

function precisaAspas(s, emLista) {
  return s === '' || RESERVADO.test(s) || /^[\s\-?:,\[\]{}#&*!|>'"%@`]/.test(s) || /\s$/.test(s)
    || /: |:$| #/.test(s) || (emLista && /[,\[\]{}"']/.test(s));
}

function escalar(v, emLista = false) {
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v).replace(/\r?\n/g, ' ');
  return precisaAspas(s, emLista) ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : s;
}

const simples = v => v == null || ['string', 'number', 'boolean'].includes(typeof v);
const vazio = v => v == null || v === '' || (Array.isArray(v) && !v.length);

// meta → texto YAML do cabeçalho (sem os ---). Chaves na ordem dada; valores vazios saem.
export function montarCabecalho(meta, ordem = []) {
  const chaves = [...new Set([...ordem.filter(k => k in meta), ...Object.keys(meta)])];
  const linhas = [];
  for (const k of chaves) {
    const v = meta[k];
    if (vazio(v)) continue;
    linhas.push(Array.isArray(v) ? `${k}: [${v.map(x => escalar(x, true)).join(', ')}]` : `${k}: ${escalar(v)}`);
  }
  return linhas.join('\n');
}

const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Separa um arquivo .md em cabeçalho bruto, campos e corpo.
// editavel = false quando o formulário não consegue reescrever o cabeçalho sem perder nada
// (comentários, mapas aninhados, blocos | >, erro de sintaxe): aí o painel só deixa editar pelo código-fonte.
export function separar(src) {
  const texto = String(src).replace(/\r\n?/g, '\n');
  const linhas = texto.split('\n');
  if (linhas[0] !== '---') return { tem: false, bruto: '', meta: {}, corpo: texto, espaco: false, editavel: true, erro: null };
  const fim = linhas.indexOf('---', 1);
  if (fim < 0) return { tem: false, bruto: '', meta: {}, corpo: texto, espaco: false, editavel: false, erro: 'cabeçalho sem --- de fechamento' };
  const bruto = linhas.slice(1, fim).join('\n');
  const resto = linhas.slice(fim + 1).join('\n');
  const espaco = resto.startsWith('\n'); // linha em branco depois do ---: devolvida igual ao salvar
  const corpo = espaco ? resto.slice(1) : resto;
  let meta;
  try { meta = parseYAML(bruto) ?? {}; } catch (e) { return { tem: true, bruto, meta: {}, corpo, espaco, editavel: false, erro: e.message }; }
  if (typeof meta !== 'object' || Array.isArray(meta)) return { tem: true, bruto, meta: {}, corpo, espaco, editavel: false, erro: 'o cabeçalho precisa ser "chave: valor"' };
  let editavel = !/^\s*#/m.test(bruto) && Object.values(meta).every(v => simples(v) || (Array.isArray(v) && v.every(simples)));
  if (editavel) {
    try { editavel = igual(parseYAML(montarCabecalho(meta)) ?? {}, Object.fromEntries(Object.entries(meta).filter(([, v]) => !vazio(v)))); }
    catch { editavel = false; }
  }
  return { tem: true, bruto, meta, corpo, espaco, editavel, erro: null };
}

// Junta cabeçalho e corpo. Se `meta` vier, o cabeçalho é refeito a partir dele; senão usa `bruto`.
export function juntar({ bruto = '', meta = null, corpo = '', ordem = [], espaco = true }) {
  const cab = meta ? montarCabecalho(meta, ordem) : bruto;
  return `---\n${cab}\n---\n${espaco ? '\n' : ''}${corpo}`;
}

// Nome de arquivo a partir de um título: "Gerador de Sites (cms)" → "gerador-de-sites-cms"
export function nomeDeArquivo(titulo) {
  return String(titulo).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pagina';
}
