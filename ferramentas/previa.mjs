// Prévia local: o mesmo build de produção, escrito em previa/ (ignorada pelo git).
// Uso: node ferramentas/previa.mjs [pasta-do-site]   (padrão: $SITE ou ../portfolio)
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construir } from '../motor/build.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = resolve(process.argv[2] ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
const r = construir(SITE, join(RAIZ, 'previa'), { rascunhos: true });
for (const d of r.diagnosticos) console.log(`${d.rel}:${d.line}: ${d.sev}: ${d.msg}`);
console.log(`${r.paginas} páginas em previa/ · ${r.erros + r.avisos} erros/avisos`);
console.log('ver: python3 -m http.server -d previa 8000  →  http://localhost:8000');
