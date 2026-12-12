// Navegação estilo Neovim. Só acrescenta comportamento: sem JS a página continua completa.
// j/k linha · gg/G topo/fim · Ctrl-d/Ctrl-u meia tela · Enter segue o link da linha
// / busca (n/N próxima/anterior) · gt/gT próxima/anterior aba · ? lista os atalhos · Esc limpa
(() => {
  'use strict';
  const en = document.documentElement.lang === 'en';
  const T = en
    ? { keys: 'j/k line · gg/G top/bottom · ^d/^u half page · enter follow link · / search · n/N next/prev · gt/gT tabs · esc clear',
        none: 'E486: Pattern not found: ', top: 'Top', bot: 'Bot', all: 'All' }
    : { keys: 'j/k linha · gg/G topo/fim · ^d/^u meia tela · enter segue link · / busca · n/N próxima/anterior · gt/gT abas · esc limpa',
        none: 'E486: Padrão não encontrado: ', top: 'Topo', bot: 'Fim', all: 'Tudo' };

  const linhas = [...document.querySelectorAll('#buf .ln[id^="L"]')];
  const cmdl = document.getElementById('cmdl');
  const pos = document.getElementById('pos');
  const dicaOriginal = cmdl ? cmdl.textContent : '';
  if (!linhas.length) return;

  let cur = 0, pendente = '', hits = [], hi = -1;

  function marcar(i, rolar = true) {
    cur = Math.max(0, Math.min(linhas.length - 1, i));
    linhas.forEach(l => l.classList.remove('cur'));
    const el = linhas[cur];
    el.classList.add('cur');
    if (rolar) el.scrollIntoView({ block: 'nearest' });
    if (pos) {
      const n = el.id.slice(1), total = linhas.length;
      const pct = cur === 0 ? T.top : cur === total - 1 ? T.bot : Math.round((cur / (total - 1)) * 100) + '%';
      pos.textContent = `${n}:1 ${total < 2 ? T.all : pct}`;
    }
  }

  function falar(msg) { if (cmdl) cmdl.textContent = msg; }

  function meiaTela() { return Math.max(1, Math.floor(window.innerHeight / 2 / (linhas[0].offsetHeight || 24))); }

  function buscar(q) {
    const s = q.toLowerCase();
    hits = linhas.map((l, i) => l.textContent.toLowerCase().includes(s) ? i : -1).filter(i => i >= 0);
    if (!hits.length) { falar(T.none + q); return; }
    hi = hits.findIndex(i => i >= cur);
    if (hi < 0) hi = 0;
    pular(0);
  }
  function pular(d) {
    if (!hits.length) return;
    hi = (hi + d + hits.length) % hits.length;
    marcar(hits[hi]);
    falar(`[${hi + 1}/${hits.length}]`);
  }

  function abrirBusca() {
    if (!cmdl) return;
    cmdl.textContent = '/';
    const inp = document.createElement('input');
    inp.setAttribute('aria-label', en ? 'search' : 'busca');
    Object.assign(inp.style, { background: 'transparent', border: 0, color: 'inherit', font: 'inherit', outline: 'none', width: '80%' });
    cmdl.appendChild(inp);
    inp.focus();
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { const q = inp.value; falar(''); if (q) buscar(q); }
      else if (e.key === 'Escape') falar(dicaOriginal);
    });
    inp.addEventListener('blur', () => { if (cmdl.contains(inp)) falar(dicaOriginal); });
  }

  function aba(d) {
    const abas = [...document.querySelectorAll('.tabs .ab')];
    const at = abas.findIndex(a => a.classList.contains('at'));
    if (abas.length) location.href = abas[(at + d + abas.length) % abas.length].href;
  }

  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select, [contenteditable]') || e.altKey || e.metaKey) return;
    const k = e.key;
    if (e.ctrlKey) {
      if (k === 'd') { marcar(cur + meiaTela()); e.preventDefault(); }
      else if (k === 'u') { marcar(cur - meiaTela()); e.preventDefault(); }
      return;
    }
    const seq = pendente + k;
    pendente = '';
    if (seq === 'g') { pendente = 'g'; return; }
    const acoes = {
      j: () => marcar(cur + 1), k: () => marcar(cur - 1),
      gg: () => marcar(0), G: () => marcar(linhas.length - 1),
      gt: () => aba(1), gT: () => aba(-1),
      n: () => pular(1), N: () => pular(-1),
      '/': abrirBusca, '?': () => falar(T.keys),
      Escape: () => { hits = []; falar(dicaOriginal); },
      Enter: () => { const a = linhas[cur].querySelector('a[href]'); if (a) a.click(); },
    };
    const f = acoes[seq];
    if (f) { f(); e.preventDefault(); }
  });

  // clique numa linha move o cursor; #L12 na URL abre na linha 12
  document.getElementById('buf')?.addEventListener('click', e => {
    const l = e.target.closest('.ln[id^="L"]');
    if (l) marcar(linhas.indexOf(l), false);
  });
  const alvo = location.hash.match(/^#L(\d+)$/);
  const i = alvo ? linhas.findIndex(l => l.id === 'L' + alvo[1]) : -1;
  marcar(i >= 0 ? i : 0, i >= 0);
})();
