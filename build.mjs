#!/usr/bin/env node
// Gera o site estático pronto para publicar (GitHub Pages ou qualquer servidor de arquivos).
// Uso: node build.mjs <pasta-do-site> [pasta-de-saída] [--rascunhos] [--estrito]
//   pasta-do-site: contém site.yaml, conteudo/ e (opcional) gravacoes/
//   saída padrão: <pasta-do-site>/_site
//   --estrito: termina com código 1 se houver erro (E) em alguma página (útil no CI)

import { construir } from './motor/build.js';
import { resolve, join } from 'node:path';

const args = process.argv.slice(2);
const pos = args.filter(a => !a.startsWith('--'));
if (!pos[0]) {
  console.error('uso: node build.mjs <pasta-do-site> [pasta-de-saída] [--rascunhos] [--estrito]');
  process.exit(2);
}
const site = resolve(pos[0]);
const saida = resolve(pos[1] ?? join(site, '_site'));
const r = construir(site, saida, { rascunhos: args.includes('--rascunhos') });

for (const d of r.diagnosticos) console.log(`${d.rel}:${d.line}: ${d.sev}: ${d.msg}`);
console.log(`${r.paginas} páginas, ${r.tags} tags → ${saida} · ${r.erros} erros, ${r.avisos} avisos`);
if (args.includes('--estrito') && r.erros) process.exit(1);
