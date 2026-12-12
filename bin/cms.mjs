#!/usr/bin/env node
// Linha de comando do cms-neovim.
//   cms build  <pasta-do-site> [saída] [--rascunhos] [--estrito]   gera o site (saída padrão: <site>/_site)
//   cms previa [pasta-do-site]                                     gera em previa/ com rascunhos, para ver localmente
//   cms painel [pasta-do-site] [--porta=4321] [--sem-abrir]          painel de administração no navegador (só local)
// --estrito: termina com código 1 se houver erro (E) em alguma página (útil no CI).

import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construir } from '../src/build/build.js';
import { iniciarPainel } from '../src/painel/servidor.js';
import { spawn } from 'node:child_process';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const [comando, ...resto] = process.argv.slice(2);
const flags = new Set(resto.filter(a => a.startsWith('--')));
const args = resto.filter(a => !a.startsWith('--'));

const USO = `uso:
  cms build  <pasta-do-site> [saída] [--rascunhos] [--estrito]
  cms previa [pasta-do-site]
  cms painel [pasta-do-site] [--porta=4321] [--sem-abrir]`;

function relatar(r, onde) {
  for (const d of r.diagnosticos) console.log(`${d.rel}:${d.line}: ${d.sev}: ${d.msg}`);
  console.log(`${r.paginas} páginas, ${r.tags} tags → ${onde} · ${r.erros} erros, ${r.avisos} avisos`);
}

if (comando === 'build') {
  if (!args[0]) { console.error(USO); process.exit(2); }
  const site = resolve(args[0]);
  const saida = resolve(args[1] ?? join(site, '_site'));
  const r = construir(site, saida, { rascunhos: flags.has('--rascunhos') });
  relatar(r, saida);
  if (flags.has('--estrito') && r.erros) process.exit(1);
} else if (comando === 'previa') {
  const site = resolve(args[0] ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
  const saida = join(RAIZ, 'previa');
  relatar(construir(site, saida, { rascunhos: true }), saida);
  console.log('ver: python3 -m http.server -d previa 8000  →  http://localhost:8000');
} else if (comando === 'painel') {
  const site = resolve(args[0] ?? process.env.SITE ?? join(RAIZ, '..', 'portfolio'));
  const porta = Number([...flags].find(f => f.startsWith('--porta='))?.slice(8) ?? 4321);
  const p = await iniciarPainel(site, { porta });
  console.log(`painel de ${site}\n  abra: ${p.url}\n  (o endereço tem uma chave de acesso: não compartilhe) · Ctrl-C encerra`);
  if (!flags.has('--sem-abrir')) {
    const [cmd, ...a] = process.platform === 'win32' ? ['cmd', '/c', 'start', '""', p.url]
      : process.platform === 'darwin' ? ['open', p.url] : ['xdg-open', p.url];
    try { spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
  }
} else {
  console.error(USO);
  process.exit(comando ? 2 : 0);
}
