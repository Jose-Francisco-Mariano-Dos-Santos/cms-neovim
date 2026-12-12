import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { construir } from '../src/build/build.js';

const EXEMPLO = join(dirname(fileURLToPath(import.meta.url)), '..', 'exemplo');
const novaSaida = () => join(mkdtempSync(join(tmpdir(), 'cms-')), 'saida');

function htmls(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith('.html')).map(f => join(dir, f));
}

test('build do exemplo: páginas, idiomas, 404, sitemap, robots, busca e tags', () => {
  const out = novaSaida();
  const r = construir(EXEMPLO, out);
  assert.equal(r.erros, 0);
  for (const f of ['index.html', 'en/index.html', 'notas/index.html', 'notas/primeira/index.html', '404.html',
    'sitemap.xml', 'robots.txt', 'busca.json', '.nojekyll', 'tags/exemplo/index.html', 'tema/everblush.css', 'tema/nav.js'])
    assert.ok(existsSync(join(out, f)), `faltou ${f}`);
  assert.match(readFileSync(join(out, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/usuario\.github\.io\/notas\/primeira\/<\/loc>/);
  const busca = JSON.parse(readFileSync(join(out, 'busca.json'), 'utf8'));
  assert.ok(busca.pt.some(p => p.titulo === 'Primeira nota'));
});

test('build: nota privada %% %% nunca chega ao HTML publicado', () => {
  const out = novaSaida();
  construir(EXEMPLO, out);
  for (const f of htmls(out)) assert.ok(!readFileSync(f, 'utf8').includes('nota privada'), f);
  assert.ok(!readFileSync(join(out, 'busca.json'), 'utf8').includes('nota privada'));
});

test('build: todo link interno aponta para um arquivo que existe', () => {
  const out = novaSaida();
  construir(EXEMPLO, out);
  const quebrados = [];
  for (const f of htmls(out)) {
    for (const [, h] of readFileSync(f, 'utf8').matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|tel:|#)/.test(h)) continue;
      const p = decodeURIComponent(h.split('#')[0]);
      const alvo = p.startsWith('/') ? join(out, p) : normalize(join(dirname(f), p));
      const ok = (existsSync(alvo) && statSync(alvo).isFile()) || existsSync(join(alvo, 'index.html'));
      if (!ok) quebrados.push(`${f.slice(out.length)} → ${h}`);
    }
  }
  assert.deepEqual(quebrados, []);
});

test('build: página tem troca de idioma, canonical e o script de navegação', () => {
  const out = novaSaida();
  construir(EXEMPLO, out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, /<a class="lg" href="\/en\/"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/usuario\.github\.io\/">/);
  assert.match(html, /<script src="\/tema\/nav\.js" defer>/);
  assert.match(html, /<html lang="pt-BR">/);
  assert.match(readFileSync(join(out, 'en/index.html'), 'utf8'), /<html lang="en">/);
});

test('build: recusa apagar uma pasta que não é saída do build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-'));
  writeFileSync(join(dir, 'importante.txt'), 'não apague');
  assert.throws(() => construir(EXEMPLO, dir), /não parece uma saída/);
  assert.ok(existsSync(join(dir, 'importante.txt')));
  assert.throws(() => construir(EXEMPLO, dirname(EXEMPLO)), /não pode conter/);
});

test('build: rodar duas vezes na mesma saída funciona', () => {
  const out = novaSaida();
  construir(EXEMPLO, out);
  mkdirSync(join(out, 'sobra'), { recursive: true });
  construir(EXEMPLO, out);
  assert.ok(!existsSync(join(out, 'sobra')), 'a saída anterior devia ser limpa');
});

test('arquitetura: o núcleo é puro (sem node:* nem imports de fora de src/nucleo)', () => {
  const nucleo = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'nucleo');
  for (const f of readdirSync(nucleo).filter(f => f.endsWith('.js'))) {
    const src = readFileSync(join(nucleo, f), 'utf8');
    for (const [, alvo] of src.matchAll(/^\s*import\b[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.ok(alvo.startsWith('./'), `src/nucleo/${f} importa '${alvo}': o núcleo roda no navegador, só pode importar de ./`);
    }
  }
});
